// @vitest-environment jsdom
//
// THE KEYBOARD PASS FOR FT'S BOARD FRAME (components/ftKeys, OperateCockpit `framed`): one row per binding.
//   · each key does what its control's click does, once: the handler the click calls, or the click itself (a
//     click event on that very control), and no other transmit handler;
//   · a key whose control is disabled does nothing (Log QSO with nothing to log, a Tx row with no DX call, QRZ
//     with no call);
//   · in a text field only the keys that type nothing act;
//   · with another screen on screen (FT kept alive but hidden) no key does anything; the old cockpit (the
//     pop-out) has none of the new keys;
//   · Ctrl+1…9 recalls no memory (the recall moved to Ctrl+Shift: features/memories).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render } from '@testing-library/react'

vi.mock('../api', async (importOriginal) =>
  (await import('./stop-line.api.testkit')).stopLineApi(await importOriginal<Record<string, unknown>>()),
)
vi.mock('../toast', () => ({
  pushToast: vi.fn(),
  withErrorToast: vi.fn(async (action: () => Promise<unknown>) => action()),
}))
// The waterfall's title bar is drawn (headerExtra): on a narrow frame it is where the board puts the Rx / Tx boxes.
vi.mock('./Waterfall', () => ({ Waterfall: (p: { headerExtra?: React.ReactNode }) => <div className="waterfall-wrap">{p.headerExtra}</div> }))
vi.mock('./SpotDialog', () => ({ SpotDialog: () => null }))

import * as api from '../api'
import { t } from '../i18n'
import { OperateCockpit } from './OperateCockpit'
import { panelsWith } from './stop-line.testkit'
import { FULL_FEEDS, FULL_FT, FULL_LENT, resetWidgetStores } from '../features/widgets/widgets.testkit'
import { publishFtSlices } from '../features/selfFed/ft'
import { hotkeyRecallTarget } from '../features/memories'
import type { AppSnapshot } from '../types'
import { OPERATE_PANELS, type OperatePanelId } from '../features/panelState'

vi.setConfig({ testTimeout: 20_000 })

beforeEach(() => {
  localStorage.clear()
  globalThis.ResizeObserver = class {
    observe() {}
    disconnect() {}
    unobserve() {}
  } as unknown as typeof ResizeObserver
  HTMLCanvasElement.prototype.getContext = (() => null) as unknown as HTMLCanvasElement['getContext']
  resetWidgetStores(FULL_LENT, FULL_FEEDS, FULL_FT)
})
afterEach(() => {
  cleanup()
  resetWidgetStores(null)
  vi.clearAllMocks()
})

const radio = {
  dialMhz: 14.074,
  band: '20m',
  catOk: true,
  sideband: 'USB',
  rigMode: 'USB',
  slot: 0,
  source: 'native',
  sourceLabel: 'Native',
  nextSlotMs: 5000,
  rxOffsetHz: 1500,
  txOffsetHz: 1500,
  txLevel: 0.5,
  txEven: true,
  txCycleAuto: true,
  txEnabled: false,
  txAllowed: true,
  transmitting: false,
  tuning: false,
  atu: true,
  decodeDepth: 2,
}
const snapOf = (over: Record<string, unknown> = {}) =>
  ({
    mycall: 'KD9TAW',
    mygrid: 'EN61',
    stations: [],
    recentDecodes: [],
    conversations: [],
    highlights: [],
    harqRescues: 0,
    clearTick: 0,
    qso: null,
    link: { tier: 'FT8', periodSecs: 15 },
    radio,
    ...over,
  }) as unknown as AppSnapshot

function spies() {
  return {
    onSetTxEnabled: vi.fn(),
    onHaltTx: vi.fn(),
    onSetTune: vi.fn(),
    onSetTxEven: vi.fn(),
    onSetTxCycleAuto: vi.fn(),
    onTune: vi.fn(),
    onLog: vi.fn(),
    onOverrideTx: vi.fn(),
    onCall: vi.fn(),
    onFreetext: vi.fn(),
    onResend: vi.fn(),
    onSetHoldTxFreq: vi.fn(),
    onSetMode: vi.fn(),
    onTierChange: vi.fn(),
    onSetFrequency: vi.fn(),
  }
}
type Spies = ReturnType<typeof spies>

function screenOf(s: Spies, opts: { framed?: boolean; active?: boolean; snap?: Record<string, unknown>; tier?: 'FT8' | 'FT4' | 'WSPR' | 'FST4W'; alternateErase?: boolean } = {}) {
  return render(
    <OperateCockpit
      snap={snapOf(opts.snap)}
      theme="dark"
      tier={opts.tier ?? 'FT8'}
      bandPlan={[]}
      onSourceChange={() => {}}
      onSetTxLevel={() => {}}
      roster={<div />}
      needByCall={new Map()}
      selectedCall={null}
      onSelect={() => {}}
      layoutMode="roster"
      onLayoutMode={() => {}}
      panels={panelsWith<OperatePanelId>([...(OPERATE_PANELS.defaultRemoved ?? [])])}
      active={opts.active ?? true}
      framed={opts.framed ?? true}
      {...(opts.alternateErase === undefined ? {} : { alternateErase: opts.alternateErase })}
      {...s}
    />,
  )
}

const press = async (code: string, mods: { alt?: boolean; ctrl?: boolean; shift?: boolean } = {}, target: Window | Element = window) => {
  await act(async () => {
    fireEvent.keyDown(target, { code, key: code.replace(/^Key|^Digit/, ''), altKey: !!mods.alt, ctrlKey: !!mods.ctrl, shiftKey: !!mods.shift, bubbles: true })
  })
}

/** Every transmit-side handler and api call, as `name: count`, for the ones that were called. */
function called(s: Spies): Record<string, number> {
  const out: Record<string, number> = {}
  for (const [k, f] of Object.entries(s)) if (f.mock.calls.length) out[k] = f.mock.calls.length
  const a = api as unknown as Record<string, ReturnType<typeof vi.fn>>
  for (const k of ['startCq', 'startRunning', 'redecode', 'notifyErase', 'openQrzPage', 'setTxEnabled', 'haltTx', 'callStation'])
    if (a[k]?.mock?.calls.length) out[k] = a[k].mock.calls.length
  return out
}

/** Counts click events on the control a selector names. */
function clicks(container: HTMLElement, selector: string) {
  const el = container.querySelector<HTMLElement>(selector)!
  expect(el, selector).not.toBeNull()
  const n = { count: 0 }
  el.addEventListener('click', () => n.count++)
  return n
}

const CQ = 'CQ K1CW FN42'
const rowsOf = (r: ReturnType<typeof render>, widget: string) =>
  r.container.querySelector(`[data-widget="${widget}"]`)?.textContent ?? ''
const erases = () => (api.notifyErase as ReturnType<typeof vi.fn>).mock.calls

describe('each key is its control’s click, once, and nothing else', () => {
  it('Alt+N: TX On (the strip’s button, its own handler)', async () => {
    const s = spies()
    const r = screenOf(s)
    await act(async () => {})
    const c = clicks(r.container, '[data-cell="arm"] .op-btn.monitor')
    await press('KeyN', { alt: true })
    expect(c.count).toBe(1)
    expect(called(s)).toEqual({ onSetTxEnabled: 1 })
    expect(s.onSetTxEnabled).toHaveBeenCalledWith(true)
  })

  // Alt+H calls Stop TX's handler itself (all its click does), heard in the capture phase so no control can keep
  // the stop from hearing it: the stop happens exactly once, and nothing else is called.
  it('Alt+H: Stop TX', async () => {
    const s = spies()
    screenOf(s)
    await act(async () => {})
    await press('KeyH', { alt: true })
    expect(called(s)).toEqual({ onHaltTx: 1 })
  })

  it('Alt+T: Tune', async () => {
    const s = spies()
    screenOf(s)
    await act(async () => {})
    await press('KeyT', { alt: true })
    expect(called(s)).toEqual({ onSetTune: 1 })
    expect(s.onSetTune).toHaveBeenCalledWith(true)
  })

  it('Alt+D: decode again (F6’s handler)', async () => {
    const s = spies()
    screenOf(s)
    await act(async () => {})
    await press('KeyD', { alt: true })
    expect(called(s)).toEqual({ redecode: 1 })
  })

  // WSJT-X 3.0.2's Erase (widgets/mainwindow.cpp:7612-7631; Alt+E is its button's mnemonic): with "Alternate Erase
  // button behavior" on, its default (Configuration.cpp:2580), a press empties Band Activity and a second within
  // 500 ms both; off, a press empties Rx Frequency and a second both. The loggers hear a Clear only when Band
  // Activity is emptied (band_activity_cleared, 7633-7638; Rx Frequency's, 7640-7644, sends none).
  it('Alt+E, alternate (the default): once Band Activity and a Clear, twice quickly both, a third quick one both again', async () => {
    const s = spies()
    const r = screenOf(s)
    await act(async () => {})
    expect(rowsOf(r, 'rxfreq')).toContain(CQ)
    expect(rowsOf(r, 'bandActivity')).toContain(CQ)
    await press('KeyE', { alt: true })
    expect(rowsOf(r, 'bandActivity')).not.toContain(CQ)
    expect(rowsOf(r, 'rxfreq'), 'one press leaves Rx Frequency').toContain(CQ)
    expect(erases()).toEqual([[0]])
    await press('KeyE', { alt: true })
    expect(rowsOf(r, 'rxfreq')).not.toContain(CQ)
    expect(erases()).toEqual([[0], [0]])
    await press('KeyE', { alt: true })
    expect(erases(), 'a third quick press is both again: Band Activity, so a Clear').toEqual([[0], [0], [0]])
    expect(called(s)).toEqual({ notifyErase: 3 })
  })

  it('Alt+E, classic: once Rx Frequency and no Clear, twice quickly both and one Clear', async () => {
    const s = spies()
    const r = screenOf(s, { alternateErase: false })
    await act(async () => {})
    await press('KeyE', { alt: true })
    expect(rowsOf(r, 'rxfreq')).not.toContain(CQ)
    expect(rowsOf(r, 'bandActivity'), 'one press leaves Band Activity').toContain(CQ)
    expect(erases(), 'erasing Rx Frequency tells the loggers nothing').toEqual([])
    await press('KeyE', { alt: true })
    expect(rowsOf(r, 'bandActivity')).not.toContain(CQ)
    expect(erases()).toEqual([[0]])
  })

  it('Alt+E, a second press 500 ms or more later is a first press again', async () => {
    const now = vi.spyOn(Date, 'now')
    try {
      const s = spies()
      const r = screenOf(s, { alternateErase: false })
      await act(async () => {})
      now.mockReturnValue(10_000)
      await press('KeyE', { alt: true })
      now.mockReturnValue(10_500)
      await press('KeyE', { alt: true })
      expect(rowsOf(r, 'bandActivity')).toContain(CQ)
      expect(erases()).toEqual([])
    } finally {
      now.mockRestore()
    }
  })

  // The next poll re-offers the period's whole list with a later pass's decode added: the erased row stays gone and
  // the new one shows, in both windows.
  it('an erase sticks: the next poll re-offering the same period does not paint it back', async () => {
    const s = spies()
    const r = screenOf(s)
    await act(async () => {})
    await press('KeyE', { alt: true })
    await press('KeyE', { alt: true })
    const later = { ...FULL_FT.decodes.decodes[0], from: 'W1AW', message: 'CQ W1AW FN31', grid: 'FN31' }
    await act(async () => publishFtSlices({ ...FULL_FT, decodes: { ...FULL_FT.decodes, decodes: [...FULL_FT.decodes.decodes, later] } }))
    expect(rowsOf(r, 'bandActivity')).toContain('CQ W1AW FN31')
    expect(rowsOf(r, 'rxfreq')).toContain('CQ W1AW FN31')
    expect(rowsOf(r, 'bandActivity')).not.toContain(CQ)
    expect(rowsOf(r, 'rxfreq')).not.toContain(CQ)
  })

  it('Alt+G: Generate (the dock’s button)', async () => {
    const s = spies()
    const r = screenOf(s)
    await act(async () => {})
    const c = clicks(r.container, '.ft-dock .ftdock-keys .ftdock-key')
    await press('KeyG', { alt: true })
    expect(c.count).toBe(1)
    expect(called(s)).toEqual({})
  })

  it('Alt+Q: Log QSO, only where the button is live', async () => {
    const s = spies()
    screenOf(s)
    await act(async () => {})
    await press('KeyQ', { alt: true })
    expect(called(s), 'nothing to log: the button is disabled, and so is the key').toEqual({})
    cleanup()
    const t = spies()
    screenOf(t, { snap: { logQsoWaiting: 1 } })
    await act(async () => {})
    await press('KeyQ', { alt: true })
    expect(called(t)).toEqual({ onLog: 1 })
  })

  it('Ctrl+L: the DX call’s QRZ page, only with a call', async () => {
    const s = spies()
    const r = screenOf(s)
    await act(async () => {})
    await press('KeyL', { ctrl: true })
    expect(called(s)).toEqual({})
    await act(async () => void fireEvent.change(r.container.querySelector('.ftdock-call')!, { target: { value: 'K1CW' } }))
    await press('KeyL', { ctrl: true })
    expect(called(s)).toEqual({ openQrzPage: 1 })
  })

  it('Ctrl+E / Shift+E: the 1st / the 2nd period, the strip’s own handler; Shift+E types an E in a field', async () => {
    const s = spies()
    const r = screenOf(s)
    await act(async () => {})
    await press('KeyE', { ctrl: true })
    await press('KeyE', { shift: true })
    expect(s.onSetTxEven.mock.calls).toEqual([[true], [false]])
    await press('KeyE', { shift: true }, r.container.querySelector('[data-cell="free"] input')!)
    expect(called(s)).toEqual({ onSetTxEven: 2 })
  })

  it('Ctrl+F: the cursor in the free-text box', async () => {
    const s = spies()
    const r = screenOf(s)
    await act(async () => {})
    await press('KeyF', { ctrl: true })
    expect(document.activeElement).toBe(r.container.querySelector('[data-cell="free"] input'))
    expect(called(s)).toEqual({})
  })

  it('F11 / F12: the Rx offset down / up by 1 Hz, in a field too', async () => {
    const s = spies()
    const r = screenOf(s)
    await act(async () => {})
    await press('F11')
    await press('F12', {}, r.container.querySelector('[data-cell="free"] input')!)
    expect(s.onTune.mock.calls).toEqual([
      [1499, 'rx'],
      [1501, 'rx'],
    ])
    expect(called(s)).toEqual({ onTune: 2 })
  })

  // WSJT-X 3.0.2 (widgets/mainwindow.cpp, keyPressEvent): Shift+F11/F12 set the Tx box 60 Hz down/up, 90 in FT4;
  // Ctrl+F11/F12 move Rx 1 Hz and Tx with it when the two were equal (bumpFqso).
  const radioAt = (rxOffsetHz: number, txOffsetHz: number, more: Record<string, unknown> = {}) => ({ radio: { ...radio, rxOffsetHz, txOffsetHz, ...more } })

  it('Shift+F11 / F12: the Tx offset down / up by 60 Hz in FT8, in a field too, and nothing else', async () => {
    const s = spies()
    const r = screenOf(s, { snap: radioAt(1500, 1200) })
    await act(async () => {})
    await press('F11', { shift: true })
    await press('F12', { shift: true }, r.container.querySelector('[data-cell="free"] input')!)
    expect(s.onTune.mock.calls).toEqual([
      [1140, 'tx'],
      [1260, 'tx'],
    ])
    expect(called(s)).toEqual({ onTune: 2 })
  })

  it('Shift+F11 / F12: by 90 Hz in FT4', async () => {
    const s = spies()
    screenOf(s, { tier: 'FT4', snap: { link: { tier: 'FT4', periodSecs: 7.5 }, ...radioAt(1500, 1200) } })
    await act(async () => {})
    await press('F11', { shift: true })
    await press('F12', { shift: true })
    expect(s.onTune.mock.calls).toEqual([
      [1110, 'tx'],
      [1290, 'tx'],
    ])
  })

  it('Shift+F11 / F12 stop at the Tx box’s own edges, 200 and 4000 Hz; at an edge they do nothing, as the box does', async () => {
    for (const [tx, code, want] of [
      [230, 'F11', [200, 'tx']],
      [200, 'F11', null],
      [3970, 'F12', [4000, 'tx']],
      [4000, 'F12', null],
    ] as const) {
      const s = spies()
      screenOf(s, { snap: radioAt(1500, tx) })
      await act(async () => {})
      await press(code, { shift: true })
      expect(s.onTune.mock.calls, `${code} from ${tx}`).toEqual(want ? [want] : [])
      cleanup()
    }
  })

  it('Ctrl+F11 / F12: Rx 1 Hz, and Tx with it when the two are the same', async () => {
    const s = spies()
    screenOf(s, { snap: radioAt(1500, 1500) })
    await act(async () => {})
    await press('F11', { ctrl: true })
    await press('F12', { ctrl: true })
    expect(s.onTune.mock.calls).toEqual([
      [1499, 'both'],
      [1501, 'both'],
    ])
    cleanup()
    const t = spies()
    screenOf(t, { snap: radioAt(1500, 1200) })
    await act(async () => {})
    await press('F11', { ctrl: true })
    await press('F12', { ctrl: true })
    expect(t.onTune.mock.calls).toEqual([
      [1499, 'rx'],
      [1501, 'rx'],
    ])
    expect(called(t)).toEqual({ onTune: 2 })
  })

  // On WSPR and FST4W the Tx box is the beacon's own transmit frequency, which WSJT-X's Shift/Ctrl+F11/F12 never
  // move (there its Tx box is hidden and is not the WSPR one), so here those four keys do nothing. Bare F11/F12
  // still move Rx; FT8 is the control.
  it('Shift+F11 / F12 and Ctrl+F11 / F12 do nothing on WSPR and FST4W; bare F11 / F12 still move Rx', async () => {
    for (const tier of ['WSPR', 'FST4W', 'FT8'] as const) {
      const s = spies()
      screenOf(s, { tier, snap: { link: { tier, periodSecs: tier === 'FT8' ? 15 : 120 }, ...radioAt(1500, 1500) } })
      await act(async () => {})
      await press('F11', { shift: true })
      await press('F12', { shift: true })
      await press('F11', { ctrl: true })
      await press('F12', { ctrl: true })
      if (tier === 'FT8') {
        expect(s.onTune.mock.calls, tier).toEqual([
          [1440, 'tx'],
          [1560, 'tx'],
          [1499, 'both'],
          [1501, 'both'],
        ])
      } else {
        expect(called(s), tier).toEqual({})
        await press('F11')
        await press('F12')
        expect(s.onTune.mock.calls, tier).toEqual([
          [1499, 'rx'],
          [1501, 'rx'],
        ])
        expect(called(s), tier).toEqual({ onTune: 2 })
      }
      cleanup()
    }
  })

  it('Shift+F12 on the air with Hold Tx Freq on does what the Tx box does: the same move, through the same call', async () => {
    const s = spies()
    const r = screenOf(s, { snap: radioAt(1500, 1200, { holdTxFreq: true, txEnabled: true, transmitting: true }) })
    await act(async () => {})
    await press('F12', { shift: true })
    const box = r.container.querySelector<HTMLInputElement>('input[aria-label="Tx offset in Hz"]')!
    expect(box, 'the Tx box').not.toBeNull()
    expect(box.disabled).toBe(false)
    await act(async () => {
      fireEvent.focus(box)
      fireEvent.change(box, { target: { value: '1260' } })
      fireEvent.blur(box)
    })
    expect(s.onTune.mock.calls).toEqual([
      [1260, 'tx'],
      [1260, 'tx'],
    ])
    expect(called(s)).toEqual({ onTune: 2 })
  })

  it('Ctrl+1…6: the dock’s Tx row, exactly as clicking it (a row with nothing to send does nothing)', async () => {
    const s = spies()
    const r = screenOf(s)
    await act(async () => {})
    await press('Digit1', { ctrl: true })
    expect(called(s), 'Tx1 with no DX call is disabled').toEqual({})
    await press('Digit6', { ctrl: true })
    expect(called(s)).toEqual({ startCq: 1 })
    await act(async () => void fireEvent.change(r.container.querySelector('.ftdock-call')!, { target: { value: 'K1CW' } }))
    const row1 = clicks(r.container, '.ft-dock .ftdock-fire')
    await press('Digit1', { ctrl: true })
    expect(row1.count).toBe(1)
    expect(called(s)).toEqual({ startCq: 1, onOverrideTx: 1 })
    // Clicking Tx1 itself calls the same handler with the same arguments.
    const viaKey = s.onOverrideTx.mock.calls[0]
    await act(async () => void fireEvent.click(r.container.querySelector('.ft-dock .ftdock-fire')!))
    expect(s.onOverrideTx.mock.calls[1]).toEqual(viaKey)
    // In a field a digit is typed, not sent.
    await press('Digit1', { ctrl: true }, r.container.querySelector('[data-cell="free"] input')!)
    expect(s.onOverrideTx).toHaveBeenCalledTimes(2)
  })

  it('in a text field the Alt and Ctrl letter keys act (off macOS); Ctrl+digit does not', async () => {
    const s = spies()
    const r = screenOf(s)
    await act(async () => {})
    const field = r.container.querySelector('[data-cell="free"] input')!
    await press('KeyH', { alt: true }, field)
    await press('KeyN', { alt: true }, field)
    await press('Digit6', { ctrl: true }, field)
    expect(called(s)).toEqual({ onHaltTx: 1, onSetTxEnabled: 1 })
  })
})

describe('where the keys do nothing', () => {
  const ALL: [string, { alt?: boolean; ctrl?: boolean; shift?: boolean }][] = [
    ['KeyN', { alt: true }],
    ['KeyH', { alt: true }],
    ['KeyT', { alt: true }],
    ['KeyD', { alt: true }],
    ['KeyE', { alt: true }],
    ['KeyG', { alt: true }],
    ['KeyQ', { alt: true }],
    ['KeyL', { ctrl: true }],
    ['KeyE', { ctrl: true }],
    ['KeyE', { shift: true }],
    ['KeyF', { ctrl: true }],
    ['F11', {}],
    ['F12', {}],
    ['F11', { shift: true }],
    ['F12', { shift: true }],
    ['F11', { ctrl: true }],
    ['F12', { ctrl: true }],
    ...[1, 2, 3, 4, 5, 6].map((n) => [`Digit${n}`, { ctrl: true }] as [string, { ctrl: boolean }]),
  ]

  it('with another screen on screen, none of them does anything', async () => {
    const s = spies()
    screenOf(s, { active: false, snap: { logQsoWaiting: 1 } })
    await act(async () => {})
    for (const [code, mods] of ALL) await press(code, mods)
    expect(called(s)).toEqual({})
  })

  it('the old cockpit (the pop-out) answers none of the new keys', async () => {
    const s = spies()
    screenOf(s, { framed: false, snap: { logQsoWaiting: 1 } })
    await act(async () => {})
    for (const [code, mods] of ALL) await press(code, mods)
    expect(called(s)).toEqual({})
  })

  it('Ctrl+1…9 recall no memory; Ctrl+Shift+1…9 do', () => {
    const bank = { version: 2 as const, groups: [], memories: [{ id: 'a', favorite: true } as never] }
    for (let n = 1; n <= 9; n++) expect(hotkeyRecallTarget({ ctrlKey: true, altKey: false, metaKey: false, shiftKey: false, code: `Digit${n}` }, bank)).toBeNull()
    expect(hotkeyRecallTarget({ ctrlKey: true, altKey: false, metaKey: false, shiftKey: true, code: 'Digit1' }, bank)).not.toBeNull()
  })
})

// Each window's own Erase is WSJT-X 3.0.2's per-window Erase, the "Erase" on each decode window's right-click menu
// (widgets/displaytext.cpp:52, 63-78): it empties that window alone, every time, in either mode, and is never half of
// a double press (it never touches `m_msErase`). Only Band Activity's sends the loggers a Clear, as its `erased` is
// the one connected to `band_activity_cleared` (widgets/mainwindow.cpp:833). Nexus draws it as a chip in the
// window's header, with no right-click of its own. The double press is Alt+E's alone (WSJT-X's Erase button).
describe('each window’s Erase empties that window alone', () => {
  const chip = (r: ReturnType<typeof render>, widget: string) => {
    const el = r.container.querySelector<HTMLButtonElement>(`[data-widget="${widget}"] .od-clear`)
    expect(el, `${widget}'s Erase`).not.toBeNull()
    return el!
  }
  const rightClick = async (el: Element) => {
    let prevented = false
    await act(async () => {
      prevented = !fireEvent.contextMenu(el)
    })
    return prevented
  }

  for (const alternateErase of [true, false]) {
    const mode = alternateErase ? 'alternate' : 'classic'

    it(`${mode}: Band Activity’s Erase, clicked twice quickly, empties Band Activity alone, with a Clear each time`, async () => {
      const r = screenOf(spies(), { alternateErase })
      await act(async () => {})
      await act(async () => fireEvent.click(chip(r, 'bandActivity')))
      expect(rowsOf(r, 'bandActivity')).not.toContain(CQ)
      expect(rowsOf(r, 'rxfreq')).toContain(CQ)
      await act(async () => fireEvent.click(chip(r, 'bandActivity')))
      expect(rowsOf(r, 'rxfreq'), 'a second quick click is no double press').toContain(CQ)
      expect(erases()).toEqual([[0], [0]])
    })

    it(`${mode}: Rx Frequency’s Erase, clicked twice quickly, empties Rx Frequency alone, and sends no Clear`, async () => {
      const r = screenOf(spies(), { alternateErase })
      await act(async () => {})
      await act(async () => fireEvent.click(chip(r, 'rxfreq')))
      expect(rowsOf(r, 'rxfreq')).not.toContain(CQ)
      expect(rowsOf(r, 'bandActivity')).toContain(CQ)
      await act(async () => fireEvent.click(chip(r, 'rxfreq')))
      expect(rowsOf(r, 'bandActivity'), 'a second quick click is no double press').toContain(CQ)
      expect(erases()).toEqual([])
    })

    it(`${mode}: a window’s Erase is no first press: Alt+E straight after it empties only what its first press empties`, async () => {
      // Clicked on the window Alt+E does NOT empty first, so a double press would show in that window.
      const other = alternateErase ? 'rxfreq' : 'bandActivity'
      const first = alternateErase ? 'bandActivity' : 'rxfreq'
      const r = screenOf(spies(), { alternateErase })
      await act(async () => {})
      await act(async () => fireEvent.click(chip(r, first)))
      // Refill the window the click emptied, with a decode of a later pass, so Alt+E's own first press shows.
      const later = { ...FULL_FT.decodes.decodes[0], from: 'W1AW', message: 'CQ W1AW FN31', grid: 'FN31' }
      await act(async () => publishFtSlices({ ...FULL_FT, decodes: { ...FULL_FT.decodes, decodes: [...FULL_FT.decodes.decodes, later] } }))
      expect(rowsOf(r, other)).toContain(CQ)
      expect(rowsOf(r, first)).toContain('CQ W1AW FN31')
      await press('KeyE', { alt: true })
      expect(rowsOf(r, first)).not.toContain('CQ W1AW FN31')
      expect(rowsOf(r, other), 'Alt+E’s first press leaves the other window').toContain(CQ)
    })

    it(`${mode}: a right-click on either window’s Erase does nothing and is left to the page`, async () => {
      const r = screenOf(spies(), { alternateErase })
      await act(async () => {})
      expect(await rightClick(chip(r, 'bandActivity'))).toBe(false)
      expect(await rightClick(chip(r, 'rxfreq'))).toBe(false)
      expect(rowsOf(r, 'rxfreq')).toContain(CQ)
      expect(rowsOf(r, 'bandActivity')).toContain(CQ)
      expect(erases()).toEqual([])
    })

    it(`${mode}: the tooltip says the window’s Erase empties that window alone`, async () => {
      const r = screenOf(spies(), { alternateErase })
      await act(async () => {})
      expect(chip(r, 'bandActivity').title).toBe(t('operate.decodes.erase.title.band'))
      expect(chip(r, 'rxfreq').title).toBe(t('operate.decodes.erase.title.rx'))
    })
  }
})
