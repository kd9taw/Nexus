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
import { OperateCockpit } from './OperateCockpit'
import { panelsWith } from './stop-line.testkit'
import { FULL_FEEDS, FULL_FT, FULL_LENT, resetWidgetStores } from '../features/widgets/widgets.testkit'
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

function screenOf(s: Spies, opts: { framed?: boolean; active?: boolean; snap?: Record<string, unknown>; tier?: 'FT8' | 'FT4' | 'WSPR' | 'FST4W' } = {}) {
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

  it('Alt+E: once the Rx Frequency window, twice quickly Band Activity too (the panes’ own Erase)', async () => {
    const s = spies()
    screenOf(s)
    await act(async () => {})
    await press('KeyE', { alt: true })
    expect((api.notifyErase as ReturnType<typeof vi.fn>).mock.calls).toEqual([[1]])
    await press('KeyE', { alt: true })
    expect((api.notifyErase as ReturnType<typeof vi.fn>).mock.calls).toEqual([[1], [0]])
    expect(called(s)).toEqual({ notifyErase: 2 })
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
