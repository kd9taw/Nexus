// @vitest-environment jsdom
//
// PHONE AND CW IN THEIR BOARD FRAMES: WHERE THE TRANSMIT CONTROLS STAND. The frame is the screen's `<main>`; its
// parts stand in the order the frames table fixes (head, strip, canvas, dock); and every control that keys the rig,
// stops it, or decides what or where it transmits stands in the strip or the dock, never in a board region and
// never inside a widget: PTT, Lock, Stop TX, Tune, VOX, Split, the voice keyer, the CW keys, the send row, the
// keyer back-end and the log form. The board regions hold the head's radio controls and the panes, each drawn by
// the cockpit's own element (radioFrame), and the voice keyer's fold is the dock's own key (features/keyerFold).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, renderHook, screen, within } from '@testing-library/react'
import { cwFramed, panelsWith, phoneFramed, settle, snap, stopsOnScreen, type Case } from './stop-line.testkit'
import { pushToast } from '../toast'
import { t } from '../i18n'
import { __resetBoardHostForTests, boardLibraryState, changeBoardLibrary, showBoard } from '../features/widgets/boardHost'
import { factoryBoards } from '../features/widgets/factoryBoards'
import { WIDGET_CATALOG } from '../features/widgets/registry'
import { removeWidget } from '../features/boards/boardEdit'
import { copyOf, replaceBoard } from '../features/boards/boardLibrary'
import { widgetsOf } from '../features/boards/boardSchema'
import { __resetDurableForTest } from '../features/durableStore'
import { PhoneCockpit } from './PhoneCockpit'
import { ShellSlotHost } from '../shell/shellSlots'
import { CwCockpit } from './CwCockpit'
import { useRadioReadouts } from './radioScreen'
import { PHONE_PANEL_IDS, type PanelLayoutApi } from '../features/panelState'
import { loadKeyerFold, saveKeyerFold } from '../features/keyerFold'
import { setAddedBandsMirror } from '../features/myBands'

vi.setConfig({ testTimeout: 15_000 })

vi.mock('../api', async (importOriginal) => (await import('./stop-line.api.testkit')).stopLineApi(await importOriginal<Record<string, unknown>>()))
vi.mock('../toast', () => ({
  pushToast: vi.fn(),
  withErrorToast: vi.fn(async (action: () => Promise<unknown>) => action()),
}))
vi.mock('./PhoneScope', () => ({ PhoneScope: () => <div data-testid="scope-stub" /> }))
vi.mock('./BandStrip', () => ({ BandStrip: () => <div data-testid="bandstrip-stub" /> }))
vi.mock('./LogEntry', () => ({ LogEntry: () => <div data-testid="log-stub" /> }))
vi.mock('./SpotDialog', () => ({ SpotDialog: () => null }))
vi.mock('./panes/BoxBody', () => ({ BoxBody: () => <div data-testid="box-body-stub" /> }))

beforeEach(() => {
  globalThis.ResizeObserver = class {
    observe() {}
    disconnect() {}
    unobserve() {}
  } as unknown as typeof ResizeObserver
})
afterEach(cleanup)

const frame = (id: string) => document.querySelector<HTMLElement>(`main.board-frame[data-frame="${id}"]`)
/** Where an element stands: the frame part it is in. */
function partOf(el: Element): string {
  if (el.closest('.board-head')) return 'head'
  if (el.closest('.board-canvas')) return 'canvas'
  if (el.closest('.cockpit-txstrip')) return 'strip'
  if (el.closest('.cockpit-txdock')) return 'dock'
  return 'elsewhere'
}

describe('the frame’s parts, in the order the frames table fixes', () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  for (const [view, c] of [['phone', phoneFramed], ['cw', cwFramed]] as Array<[string, Case<any>]>) {
    it(`${view}: the screen is its board frame, head, strip, canvas, dock`, async () => {
      c.render(panelsWith<string>([]))
      await settle()
      const f = frame(view)
      expect(f, `${view}: no board frame`).not.toBeNull()
      expect(f!.tagName).toBe('MAIN')
      expect([...f!.children].map((e) => e.className.split(' ')[0])).toEqual(['board-head', 'cockpit-txstrip', 'board-canvas', 'cockpit-txdock'])
      // The head opens with the band control, and the mode is the next widget: the band grid then the mode
      // buttons, or (a narrow frame) the dial, whose first control is the band menu, then the mode buttons.
      const widgets = [...f!.querySelectorAll('.board-head [data-widget]')].map((e) => e.getAttribute('data-widget'))
      expect(['bandGrid', 'vfoA'], 'the head opens with the band control').toContain(widgets[0])
      expect(widgets[1], 'the mode is next').toBe('modeGrid')
      const dial = f!.querySelector('.board-head [data-widget="vfoA"]')!
      expect(dial.querySelector('button, input, select, [tabindex]')!.closest('.band-picker'), 'the dial opens with the band menu').not.toBeNull()
    })
  }
})

describe('every transmit control stands in the strip or the dock, never in a board region or a widget', () => {
  const phoneControls: Array<[string, () => Element[], 'strip' | 'dock']> = [
    ['PTT', () => screen.queryAllByRole('button', { name: /push to talk|on air — release to stop|on air — press again to stop|tx locked|tx off — click to enable/i }), 'dock'],
    ['Lock', () => [...document.querySelectorAll('.ph-lock')], 'dock'],
    ['Stop TX', () => screen.queryAllByRole('button', { name: /^stop tx$/i }), 'strip'],
    ['Tune', () => screen.queryAllByRole('button', { name: /^tune$/i }), 'strip'],
    ['Split', () => [...document.querySelectorAll('.ph-split')], 'strip'],
    ['the voice keyer', () => [...document.querySelectorAll('.ph-keyer-dock')], 'dock'],
    ['the log form', () => screen.queryAllByTestId('log-stub'), 'dock'],
  ]
  const cwControls: Array<[string, () => Element[], 'strip' | 'dock']> = [
    ['Stop TX', () => screen.queryAllByRole('button', { name: /^stop tx$/i }), 'strip'],
    ['Tune', () => screen.queryAllByRole('button', { name: /^tune$/i }), 'strip'],
    ['Split', () => [...document.querySelectorAll('.ph-split')], 'strip'],
    ['the F-keys', () => [...document.querySelectorAll('.cw-macros button')], 'dock'],
    ['the send row', () => [...document.querySelectorAll('.cw-send')], 'dock'],
    ['the keyer back-end', () => [...document.querySelectorAll('.cw-keyer-select')], 'dock'],
    ['the log form', () => screen.queryAllByTestId('log-stub'), 'dock'],
  ]
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  for (const [view, c, controls] of [['phone', phoneFramed, phoneControls], ['cw', cwFramed, cwControls]] as Array<[string, Case<any>, typeof phoneControls]>) {
    it(`${view}: each one, once, where it belongs`, async () => {
      c.render(panelsWith<string>([]))
      await settle()
      for (const [label, find, part] of controls) {
        const els = find()
        expect(els.length, `${view}: ${label} is not on screen`).toBeGreaterThan(0)
        for (const el of els) {
          expect(partOf(el), `${view}: ${label}`).toBe(part)
          expect(el.closest('[data-widget]'), `${view}: ${label} is inside a widget`).toBeNull()
        }
      }
    })

    it(`${view}: hiding every pane leaves each of them where it was`, async () => {
      c.render(panelsWith<string>([...c.ids]))
      await settle()
      for (const [label, find, part] of controls) {
        const els = find()
        expect(els.length, `${view}: ${label} went with the panes`).toBeGreaterThan(0)
        for (const el of els) expect(partOf(el), `${view}: ${label}`).toBe(part)
      }
    })
  }
})

describe('VOX, where the radio reports it, is the strip’s and never a pane’s', () => {
  it('one VOX, in the strip, with the transmit levels on screen beside it', async () => {
    const vox = { ...snap, radio: { ...snap.radio, vox: false } } as typeof snap
    render(<PhoneCockpit snap={vox} theme="dark" onWorkSpot={() => {}} spots={[]} panels={panelsWith<string>([]) as never} framed />)
    await settle()
    expect(document.querySelector('[data-pane="levels"] [data-chain="RFPOWER"]'), 'the transmit levels are on screen').not.toBeNull()
    const els = [...document.querySelectorAll('[data-chain="VOX"]')]
    expect(els).toHaveLength(1)
    expect(partOf(els[0])).toBe('strip')
    expect(els[0].querySelector('button')?.textContent).toBe('VOX')
  })
})

describe('the voice keyer folds in the dock, on the dock’s own key and never the Panels record', () => {
  it('folded where the key says so, open otherwise; its button flips the key, writes nothing to the Panels record, and PTT stays in the dock', async () => {
    const calls: Array<[string, string]> = []
    const mount = () => {
      const panels = panelsWith<string>([]) as PanelLayoutApi<string>
      const spy = { ...panels, setPanelState: (id: string, st: 'docked' | 'removed') => calls.push([id, st]) }
      phoneFramed.render(spy as never)
    }
    localStorage.clear()
    saveKeyerFold('folded')
    mount()
    await settle()
    const fold = () => document.querySelector<HTMLButtonElement>('.ph-keyer-fold')!
    expect(fold().getAttribute('aria-expanded')).toBe('false')
    expect(document.querySelector('.ph-keyer-dock')!.querySelectorAll('button').length, 'folded: the one button').toBe(1)
    await act(async () => fireEvent.click(fold()))
    expect(fold().getAttribute('aria-expanded')).toBe('true')
    expect(loadKeyerFold()).toBe('open')
    cleanup()
    mount()
    await settle()
    expect(fold().getAttribute('aria-expanded'), 'the key was not read back').toBe('true')
    expect(document.querySelector('.ph-keyer-dock')!.querySelectorAll('button').length, 'open: the keyer’s own keys too').toBeGreaterThan(1)
    await act(async () => fireEvent.click(fold()))
    expect(loadKeyerFold()).toBe('folded')
    expect(calls, 'the fold wrote to the Panels record').toEqual([])
    expect(partOf(screen.getAllByRole('button', { name: /push to talk|tx locked|tx off — click to enable/i })[0])).toBe('dock')
    localStorage.clear()
  })

  it('a Panels record that hides every pane id leaves the keyer open: no pane id is the keyer’s', async () => {
    localStorage.clear()
    phoneFramed.render(panelsWith<string>([...PHONE_PANEL_IDS]) as never)
    await settle()
    expect(document.querySelector('.ph-keyer-fold')!.getAttribute('aria-expanded')).toBe('true')
    expect((PHONE_PANEL_IDS as readonly string[]).includes('voiceKeyer')).toBe(false)
  })
})

describe('the band grid picks through the band menu’s own licensed gate', () => {
  it('a band of the licensed plan names the band to the engine for this mode; a band outside it is no button', async () => {
    const api = await import('../api')
    vi.mocked(api.getLicensedBandPlan).mockResolvedValue([{ band: '40m' }, { band: '20m' }] as never)
    vi.mocked(api.pickBand).mockClear()
    phoneFramed.render(panelsWith<string>([]) as never)
    await settle()
    const grid = frame('phone')!.querySelector('.board-head .rw-bands, .board-canvas .rw-bands')!
    expect(grid.querySelector('[data-band="60m"]')!.tagName, 'outside the plan: a plain cell').toBe('SPAN')
    const forty = grid.querySelector<HTMLElement>('button[data-band="40m"]')!
    await act(async () => {
      fireEvent.click(forty)
    })
    expect(vi.mocked(api.pickBand).mock.calls).toEqual([['40m', 'phone']])
  })
})

describe('the band grid offers the station’s own bands (Settings ▸ My bands)', () => {
  afterEach(() => setAddedBandsMirror([]))

  it('a band ticked beyond 2 m (1.25 m, 70 cm, 23 cm) is a button on CW’s grid, in band order; unticked, it is not', async () => {
    const api = await import('../api')
    const plan = ['40m', '20m', '2m', '1.25m', '70cm', '23cm'].map((band) => ({ band }))
    vi.mocked(api.getLicensedBandPlan).mockResolvedValue(plan as never)
    const grid = () => frame('cw')!.querySelector('.board-head .rw-bands, .board-canvas .rw-bands')!
    const bands = () => [...grid().querySelectorAll<HTMLElement>('.rw-band')].map((c) => c.dataset.band)
    cwFramed.render(panelsWith<string>([]) as never)
    await settle()
    // As it ships: 160 m to 6 m and 2 m, nothing above.
    expect(bands()).toEqual(['160m', '80m', '60m', '40m', '30m', '20m', '17m', '15m', '12m', '10m', '6m', '2m'])
    await act(async () => setAddedBandsMirror(['70cm', '23cm', '1.25m']))
    expect(bands()).toEqual(['160m', '80m', '60m', '40m', '30m', '20m', '17m', '15m', '12m', '10m', '6m', '2m', '1.25m', '70cm', '23cm'])
    for (const band of ['1.25m', '70cm', '23cm']) expect(grid().querySelector(`[data-band="${band}"]`)!.tagName, band).toBe('BUTTON')
  })
})

describe('the log form is one element in the dock, one line or the whole form behind Form', () => {
  it('Form opens and closes it without remounting the form', async () => {
    render(<PhoneCockpit snap={snap} theme="dark" onWorkSpot={() => {}} spots={[]} panels={panelsWith<string>([]) as never} framed />)
    await settle()
    const log = frame('phone')!.querySelector<HTMLElement>(':scope > .cockpit-txdock .radio-dock-log')!
    expect(log, 'the log is in the dock').not.toBeNull()
    const form = log.querySelector('[data-testid="log-stub"]')
    expect(log.getAttribute('data-form')).toBe('line')
    const btn = log.querySelector<HTMLButtonElement>('.radio-dock-formbtn')!
    expect(btn.getAttribute('aria-expanded')).toBe('false')
    fireEvent.click(btn)
    expect(log.getAttribute('data-form')).toBe('open')
    expect(btn.getAttribute('aria-expanded')).toBe('true')
    expect(log.querySelector('[data-testid="log-stub"]'), 'the same form node').toBe(form)
    fireEvent.click(btn)
    expect(log.getAttribute('data-form')).toBe('line')
    expect(log.querySelector('[data-testid="log-stub"]')).toBe(form)
  })

  // A form left open is open again after a restart or a screen change, on the screen it was left open on.
  const mountScreen = (view: 'phone' | 'cw') => {
    const props = { snap, theme: 'dark' as const, onWorkSpot: () => {}, spots: [], panels: panelsWith<string>([]) as never, framed: true }
    render(view === 'phone' ? <PhoneCockpit {...props} /> : <CwCockpit {...props} />)
  }
  const dockLog = (view: string) => frame(view)!.querySelector<HTMLElement>(':scope > .cockpit-txdock .radio-dock-log')!
  for (const [view, other] of [['phone', 'cw'], ['cw', 'phone']] as const) {
    it(`${view}: opened, it is open on the next mount; folded, it is folded again; the other screen is not told`, async () => {
      localStorage.clear()
      mountScreen(view)
      await settle()
      expect(dockLog(view).getAttribute('data-form'), 'folded until the operator opens it').toBe('line')
      fireEvent.click(dockLog(view).querySelector('.radio-dock-formbtn')!)
      cleanup()
      mountScreen(other)
      await settle()
      expect(dockLog(other).getAttribute('data-form'), `${other} opened for ${view}'s press`).toBe('line')
      cleanup()
      mountScreen(view)
      await settle()
      expect(dockLog(view).getAttribute('data-form'), 'the open form was forgotten').toBe('open')
      fireEvent.click(dockLog(view).querySelector('.radio-dock-formbtn')!)
      cleanup()
      mountScreen(view)
      await settle()
      expect(dockLog(view).getAttribute('data-form'), 'the fold was forgotten').toBe('line')
      localStorage.clear()
    })
  }

  it('junk where the form’s state is kept is the one line', async () => {
    localStorage.clear()
    localStorage.setItem('nexus.phone.dock.logForm', 'sideways')
    mountScreen('phone')
    await settle()
    expect(dockLog('phone').getAttribute('data-form')).toBe('line')
    localStorage.clear()
  })

  it('a contest holding the form open leaves nothing behind: it folds again when the contest ends', async () => {
    localStorage.clear()
    phoneFramed.render(panelsWith<string>([]) as never)
    await settle()
    expect(dockLog('phone').getAttribute('data-form')).toBe('open')
    cleanup()
    mountScreen('phone')
    await settle()
    expect(dockLog('phone').getAttribute('data-form')).toBe('line')
  })

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  for (const [view, c] of [['phone', phoneFramed], ['cw', cwFramed]] as Array<[string, Case<any>]>) {
    it(`${view}: while a contest runs the form stays open, and Form says so instead of closing it`, async () => {
      c.render(panelsWith<string>([]))
      await settle()
      const log = frame(view)!.querySelector<HTMLElement>(':scope > .cockpit-txdock .radio-dock-log')!
      expect(log.getAttribute('data-form')).toBe('open')
      expect(log.querySelector<HTMLButtonElement>('.radio-dock-formbtn')!.disabled).toBe(true)
    })
  }
})

describe('what goes out, and where the antenna points, stand in the strip', () => {
  it('phone: the transmit contract is the strip’s readout, the PTT row holds none, and the rotator is the strip’s last group', async () => {
    phoneFramed.render(panelsWith<string>([]) as never)
    await settle()
    const f = frame('phone')!
    expect(f.querySelectorAll('.ph-txcontract')).toHaveLength(1)
    expect(f.querySelector(':scope > .cockpit-txstrip > .cockpit-txstrip-readout .ph-txcontract')).not.toBeNull()
    expect(f.querySelector('.ph-ptt-row .ph-txcontract')).toBeNull()
    // The strip's order: the controls first (Stop TX among them), then the settings, the readout, the tail.
    const order = [...f.querySelector(':scope > .cockpit-txstrip')!.children].map((e) => e.className.split(' ').pop())
    expect(order[0]).toBe('cq-txctl')
    expect(order.indexOf('cockpit-txstrip-readout')).toBeGreaterThan(order.indexOf('cockpit-txstrip-extras'))
    expect(order[order.length - 1] === 'cockpit-txstrip-tail' || order.indexOf('cockpit-txstrip-tail') > order.indexOf('cockpit-txstrip-readout')).toBe(true)
  })
})

describe('the readouts ⊞ Panels can hide', () => {
  it('a tick hides one and keeps it per window; a pane’s id is not its to take; an unknown stored id is dropped; Reset brings all back', () => {
    localStorage.clear()
    localStorage.setItem('nexus.phone.readouts', JSON.stringify(['vfoB', 'ptt', 7]))
    const { result } = renderHook(() => useRadioReadouts('phone'))
    expect(result.current.hidden).toEqual(['vfoB'])
    expect(result.current.items.map((i) => [i.id, i.state])).toEqual([
      ['readout:meterNeedle', 'docked'],
      ['readout:meterBars', 'docked'],
      ['readout:vfoB', 'removed'],
      ['readout:contact', 'docked'],
    ])
    let taken = true
    act(() => {
      taken = result.current.toggle('spots', false)
    })
    expect(taken, 'a pane’s tick is the panel record’s').toBe(false)
    act(() => {
      result.current.toggle('readout:meterNeedle', false)
    })
    expect([...result.current.hidden].sort()).toEqual(['meterNeedle', 'vfoB'])
    expect(JSON.parse(localStorage.getItem('nexus.phone.readouts')!).sort()).toEqual(['meterNeedle', 'vfoB'])
    act(() => {
      result.current.toggle('readout:vfoB', true)
    })
    expect(result.current.hidden).toEqual(['meterNeedle'])
    act(() => result.current.reset())
    expect(result.current.hidden).toEqual([])
  })
})

describe('a side column opening beside the frame re-arranges nothing: the arrangement is the window’s', () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  for (const [view, c] of [['phone', phoneFramed], ['cw', cwFramed]] as Array<[string, Case<any>]>) {
    it(`${view}: on a 1920-class window the frame keeps the Console at its own 1620 px and at 1300 px`, async () => {
      const html = document.documentElement
      html.setAttribute('data-viewport', 'lg')
      html.style.setProperty('--vh-eff', '1080px')
      html.style.setProperty('--vw-eff', '1920px')
      const width = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get')
      try {
        for (const own of [1620, 1300]) {
          width.mockReturnValue(own)
          c.render(panelsWith<string>([]) as never)
          await settle()
          const f = frame(view)!
          expect(f.getAttribute('data-frame-tier'), `${own} px`).toBe('lg')
          const head = [...f.querySelectorAll('.board-head [data-widget]')].map((e) => e.getAttribute('data-widget'))
          // The Console: the needle and the two side columns stand in the head.
          for (const w of ['meterNeedle', 'filterDsp', 'levels']) expect(head, `${own} px: ${w}`).toContain(w)
          expect(f.querySelector('.board-canvas [data-widget="levels"]'), `${own} px: Levels is not the canvas’s`).toBeNull()
          cleanup()
        }
        // The window itself narrower (a real resize) is what switches it.
        html.setAttribute('data-viewport', 'md')
        width.mockReturnValue(1300)
        c.render(panelsWith<string>([]) as never)
        await settle()
        expect(frame(view)!.getAttribute('data-frame-tier')).toBe('md')
        expect(frame(view)!.querySelector('.board-head [data-widget="levels"]'), 'the Strip: Levels leaves the head').toBeNull()
      } finally {
        width.mockRestore()
        html.removeAttribute('data-viewport')
        html.style.removeProperty('--vh-eff')
        html.style.removeProperty('--vw-eff')
      }
    })
  }
})

/** The dock as the frame draws it: its own child, and every button in it by name and whether it is disabled (the
 *  keys, the send line, the dock's own stops). A stop list that holds no dock control would not see the dock go. */
const dockOf = (id: string) => {
  // The dock is the frame's last part (features/boards/frames), whatever class the screen gives it.
  const last = document.querySelector(`main.board-frame[data-frame="${id}"]`)?.lastElementChild
  const dock = last && !last.classList.contains('board-canvas') && !last.classList.contains('board-head') ? last : null
  return dock ? [...dock.querySelectorAll('button')].map((b) => `${(b.getAttribute('aria-label') ?? b.textContent ?? '').trim()}${(b as HTMLButtonElement).disabled ? ' (off)' : ''}`) : null
}

describe('Phone and CW draw the operator’s own board once one is picked, and no board holds a transmit control', () => {
  const widgets = (view: string) => [...frame(view)!.querySelectorAll<HTMLElement>('.board-widget')].map((w) => w.dataset.widget)
  const own = (view: 'phone' | 'cw') => boardLibraryState().library.homes[view]?.boards ?? []
  /** What stops and what keys on the screen, by label: how many, where each stands, and whether each is disabled. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const stops = (c: Case<any>) =>
    Object.fromEntries([...stopsOnScreen(c.stopControls)].map(([label, els]) => [label, els.map((e) => `${partOf(e)}${e.disabled ? ' (off)' : ''}`).join(',')]))

  beforeEach(() => {
    localStorage.clear()
    __resetDurableForTest()
    __resetBoardHostForTests()
    vi.mocked(pushToast).mockClear()
  })

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  for (const [view, c, pane, widget] of [['phone', phoneFramed, 'stats', 'stats'], ['cw', cwFramed, 'decode', 'decode']] as Array<['phone' | 'cw', Case<any>, string, string]>) {
    it(`${view}: with EVERY widget taken off its own board, every stop control is where it was and as operable, in the strip and the dock`, async () => {
      c.render(panelsWith<string>([]))
      await settle()
      const before = stops(c)
      const dockBefore = dockOf(view)
      expect(dockBefore?.length, `${view}: no dock with keys on the factory screen`).toBeGreaterThan(0)
      for (const [label, where] of Object.entries(before)) expect(where, `${view}: ${label} is not on the factory screen: the case is vacuous`).not.toBe('')
      cleanup()
      // "Mine": a copy of the factory board with every widget removed, the head's too, picked for this screen.
      changeBoardLibrary((l) => {
        const made = copyOf(l, view, factoryBoards(view)[0], 'Mine', factoryBoards(view))
        if (!made.ok) throw new Error(made.reason)
        const empty = widgetsOf(made.board).reduce((b, k) => {
          const res = removeWidget(b, k, { catalog: WIDGET_CATALOG, home: view })
          if (!res.ok) throw new Error(`${k}: ${res.reason}`)
          return res.board
        }, made.board)
        const saved = replaceBoard(made.library, view, empty)
        if (!saved.ok) throw new Error(saved.reason)
        return saved.library
      })
      showBoard(view, 'mine')
      c.render(panelsWith<string>([]))
      await settle()
      expect(widgets(view), 'the board on screen is not the empty one').toEqual([])
      expect(stops(c)).toEqual(before)
      expect(dockOf(view), `${view}: the dock or one of its keys went with the board`).toEqual(dockBefore)
      for (const els of stopsOnScreen(c.stopControls).values()) for (const el of els) expect(el.closest('[data-widget]')).toBeNull()
    })

    it(`${view}: the first untick of a pane on the factory board makes "My board" without it; the record is not written; the next one writes that board`, async () => {
      const set = vi.fn()
      // No contest runs here (the cases' fixture has one running, which locks the board: the test after this one).
      const panels = { ...panelsWith<string>([]), setPanelState: set } as never
      render(view === 'phone' ? <PhoneCockpit snap={snap} theme="dark" onWorkSpot={() => {}} spots={[]} panels={panels} framed /> : <CwCockpit snap={snap} theme="dark" onWorkSpot={() => {}} spots={[]} panels={panels} framed />)
      await settle()
      expect(widgets(view)).toContain(widget)
      const before = stops(c)
      await act(async () => void fireEvent.click(document.querySelector<HTMLElement>(`[data-pane="${pane}"] .pane-close, [data-pane="${pane}"] button[aria-label^="Hide"]`)!))
      expect(own(view).map((b) => [b.name, b.base, b.frame])).toEqual([[t('boards.name.blank'), `factory:${view}`, view]])
      expect(widgetsOf(own(view)[0])).not.toContain(widget)
      expect(widgets(view)).not.toContain(widget)
      expect(set.mock.calls.filter(([id]) => id === pane), 'the window’s record was written for a board pane').toEqual([])
      expect(vi.mocked(pushToast).mock.calls.map((x) => x[0])).toEqual([t('boards.toast.copied', { name: t('boards.name.blank'), from: t('boards.factory.name') })])
      expect(stops(c)).toEqual(before)
      // The next change writes that board: no second copy, and still nothing in the record.
      const next = view === 'phone' ? 'needed' : 'copilot'
      const close = document.querySelector<HTMLElement>(`[data-pane="${next}"] button[aria-label^="Hide"]`)
      if (close) {
        await act(async () => void fireEvent.click(close))
        expect(own(view).length).toBe(1)
        expect(set.mock.calls.filter(([id]) => id === next)).toEqual([])
      }
    })

    it(`${view}: a running contest does not lock the panes (it locks the SWITCH of boards): a pane’s close button applies`, async () => {
      c.render(panelsWith<string>([]))
      await settle()
      expect(widgets(view)).toContain(widget)
      await act(async () => void fireEvent.click(document.querySelector<HTMLElement>(`[data-pane="${pane}"] button[aria-label^="Hide"]`)!))
      expect(widgets(view)).not.toContain(widget)
      expect(own(view).length).toBe(1)
    })
  }

  it('NOTHING ABOVE THE TRANSMIT STRIP CHANGES ON THE AIR: the scope’s tick and a readout’s are refused with the reason; a pane of the canvas still comes and goes', async () => {
    const set = vi.fn()
    const onAir = { ...snap, radio: { ...snap.radio, transmitting: true } } as typeof snap
    render(
      <>
        <ShellSlotHost name="boardTools" className="shell-group board-tools" />
        <PhoneCockpit snap={onAir} theme="dark" onWorkSpot={() => {}} spots={[]} panels={{ ...panelsWith<string>([]), setPanelState: set } as never} framed />
      </>,
    )
    await settle()
    const head = () => [...frame('phone')!.querySelectorAll<HTMLElement>('.board-head .board-widget')].map((w) => w.dataset.widget)
    const headBefore = head()
    const before = widgets('phone')
    const where = stops(phoneFramed)
    fireEvent.click(screen.getByRole('button', { name: /^⊞ panels/i }))
    for (const name of [t('phone.panel.scope'), t('radioWidgets.meters.title')]) {
      await act(async () => void fireEvent.click(screen.getByRole('checkbox', { name })))
    }
    expect(widgets('phone')).toEqual(before)
    expect(own('phone')).toEqual([])
    expect(set).not.toHaveBeenCalled()
    expect(vi.mocked(pushToast).mock.calls.map((x) => x[0])).toEqual([t('boards.lock.air'), t('boards.lock.air')])
    // A pane of the canvas: its close button applies on the air, as it always did; the head and every stop control stay.
    await act(async () => void fireEvent.click(document.querySelector<HTMLElement>('[data-pane="stats"] button[aria-label^="Hide"]')!))
    expect(widgets('phone')).toEqual(before.filter((w) => w !== 'stats'))
    expect(head()).toEqual(headBefore)
    expect(stops(phoneFramed)).toEqual(where)
  })
})

describe('Phone on the air: no route changes the head', () => {
  const head = () => [...frame('phone')!.querySelectorAll<HTMLElement>('.board-head .board-widget')].map((w) => w.dataset.widget)
  beforeEach(() => {
    localStorage.clear()
    __resetDurableForTest()
    __resetBoardHostForTests()
    vi.mocked(pushToast).mockClear()
  })
  const onAir = { ...snap, radio: { ...snap.radio, transmitting: true } } as typeof snap
  const view = (s: typeof snap, panels: unknown) => (
    <>
      <ShellSlotHost name="boardTools" className="shell-group board-tools" />
      <PhoneCockpit snap={s} theme="dark" onWorkSpot={() => {}} spots={[]} panels={panels as never} framed />
    </>
  )

  it('the arrangement pick on the air is refused with the reason: the head stays', async () => {
    const panels = panelsWith<string>([])
    const r = render(view(snap, panels))
    await settle()
    r.rerender(view(onAir, panels))
    await settle()
    const ARR: Record<string, string> = { auto: t('radio.arrangement.auto.label'), console: t('radio.arrangement.console.label'), strip: t('radio.arrangement.strip.label') }
    for (const a of ['console', 'strip']) {
      await act(async () => void fireEvent.click(within(screen.getByRole('group', { name: t('radio.arrangement.aria') })).getByRole('button', { name: ARR[a] })))
      await settle()
    }
    const heads = new Set<string>()
    for (const a of ['auto', 'console', 'strip']) {
      await act(async () => void fireEvent.click(within(screen.getByRole('group', { name: t('radio.arrangement.aria') })).getByRole('button', { name: ARR[a] })))
      await settle()
      heads.add(JSON.stringify(head()))
    }
    expect(heads.size, 'head differs by arrangement on the air').toBe(1)
    expect(vi.mocked(pushToast).mock.calls.map((c) => c[0])).toContain(t('boards.lock.air'))
  })

  it('in Console, on the air: the Receiver’s tick (Filter and DSP stands in the head) is refused with the reason; the Transmitter’s, which changes no pane of the head while the Receiver’s levels stand, applies; the head is the same throughout', async () => {
    const set = vi.fn()
    let removed: string[] = []
    const mk = () => ({ ...panelsWith<string>(removed), setPanelState: (id: string, s: string) => { set(id, s); removed = s === 'removed' ? [...removed, id] : removed.filter((x) => x !== id) } })
    const r = render(view(snap, mk()))
    await settle()
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: t('radio.arrangement.console.label') })))
    await settle()
    r.rerender(view(onAir, mk()))
    await settle()
    const before = head()
    fireEvent.click(screen.getByRole('button', { name: /^⊞ panels/i }))
    for (const name of [t('phone.panel.receiver'), t('phone.panel.transmitter')]) {
      const box = screen.queryByRole('checkbox', { name })
      if (box) await act(async () => void fireEvent.click(box))
      r.rerender(view(onAir, mk()))
      await settle()
    }
    expect(head()).toEqual(before)
    expect(before).toEqual(expect.arrayContaining(['filterDsp', 'levels']))
    expect(set.mock.calls).toEqual([['transmitter', 'removed']])
    expect(vi.mocked(pushToast).mock.calls.map((c) => c[0])).toEqual([t('boards.lock.air')])
    // …and with the Transmitter's levels gone, the Receiver's tick would now take Levels out of the head too: refused.
    await act(async () => void fireEvent.click(screen.getByRole('checkbox', { name: t('phone.panel.receiver') })))
    expect(set.mock.calls).toEqual([['transmitter', 'removed']])
    expect(head()).toEqual(before)
  })
})

describe('on the air, Band activity’s ⊞ entry is refused, and no entry but the operator’s allowed ones changes the head', () => {
  beforeEach(() => {
    localStorage.clear()
    __resetDurableForTest()
    __resetBoardHostForTests()
    vi.mocked(pushToast).mockClear()
  })
  const onAir = { ...snap, radio: { ...snap.radio, transmitting: true } } as typeof snap
  /** THE ENTRIES THE OPERATOR ALLOWED TO CHANGE THE HEAD ON THE AIR (ruling of 2026-11-29: "Allow those, refuse only
   *  Band activity"): each changes a group inside a pane of the head (the Levels, the rig's DSP). Any other entry that
   *  changes the head on the air, a new one included, fails the sweep. */
  const ALLOWED_ON_AIR: Record<'phone' | 'cw', string[]> = {
    phone: [t('phone.panel.receiver'), t('phone.panel.transmitter')],
    cw: [t('cw.panel.dsp'), t('cw.panel.rxdsp')],
  }
  /** The head as drawn: every element and attribute in it, so a widget's own content counts as well as which widgets. */
  const headHtml = (view: string) => frame(view)!.querySelector('.board-head')!.outerHTML
  const mkPanels = () => {
    const set = vi.fn()
    let removed: string[] = []
    const mk = () => ({ ...panelsWith<string>(removed), setPanelState: (id: string, s: string) => { set(id, s); removed = s === 'removed' ? [...removed, id] : removed.filter((x) => x !== id) } })
    return { set, mk }
  }
  const viewOf = (v: 'phone' | 'cw', s: typeof snap, panels: unknown) => (
    <>
      <ShellSlotHost name="boardTools" className="shell-group board-tools" />
      {v === 'phone' ? <PhoneCockpit snap={s} theme="dark" onWorkSpot={() => {}} spots={[]} panels={panels as never} framed /> : <CwCockpit snap={s} theme="dark" onWorkSpot={() => {}} spots={[]} panels={panels as never} framed />}
    </>
  )

  for (const v of ['phone', 'cw'] as const) {
    it(`${v}: the Band activity tick (the markers on the VFOs' band displays, in the head) is refused with the reason, and nothing is written`, async () => {
      const { set, mk } = mkPanels()
      const r = render(viewOf(v, snap, mk()))
      await settle()
      r.rerender(viewOf(v, onAir, mk()))
      await settle()
      const before = headHtml(v)
      fireEvent.click(screen.getByRole('button', { name: /^⊞ panels/i }))
      await act(async () => void fireEvent.click(screen.getByRole('checkbox', { name: t(`${v}.panel.bandActivity`) })))
      r.rerender(viewOf(v, onAir, mk()))
      await settle()
      expect(set).not.toHaveBeenCalled()
      expect(vi.mocked(pushToast).mock.calls.map((c) => c[0])).toEqual([t('boards.lock.air')])
      expect(headHtml(v)).toBe(before)
    })

    it(`${v}: ⊞ Undo on the air is refused with the reason where it flips Band activity, and is the record's Undo where it flips another entry`, async () => {
      const undo = vi.fn()
      const mk = (flips: string[]) => ({ ...panelsWith<string>(['bandActivity']), undo, canUndo: true, undoFlips: flips })
      const r = render(viewOf(v, snap, mk(['bandActivity'])))
      await settle()
      r.rerender(viewOf(v, onAir, mk(['bandActivity'])))
      await settle()
      fireEvent.click(screen.getByRole('button', { name: /^⊞ panels/i }))
      await act(async () => void fireEvent.click(screen.getByRole('button', { name: /undo/i })))
      expect(undo).not.toHaveBeenCalled()
      expect(vi.mocked(pushToast).mock.calls.map((c) => c[0])).toEqual([t('boards.lock.air')])
      // Another entry's change: Undo applies on the air, as it always did.
      r.rerender(viewOf(v, onAir, mk([v === 'phone' ? 'transmitter' : 'dsp'])))
      await settle()
      await act(async () => void fireEvent.click(screen.getByRole('button', { name: /undo/i })))
      expect(undo).toHaveBeenCalledTimes(1)
      // Off the air Band activity's Undo is the record's, as ever.
      r.rerender(viewOf(v, snap, mk(['bandActivity'])))
      await settle()
      await act(async () => void fireEvent.click(screen.getByRole('button', { name: /undo/i })))
      expect(undo).toHaveBeenCalledTimes(2)
    })

    for (const arrangement of ['auto', 'console', 'strip'] as const) {
      it(`${v}, ${arrangement}: EVERY entry of ⊞ Panels, ticked on the air, is refused with the reason or leaves the head exactly as drawn`, async () => {
        const { mk } = mkPanels()
        const r = render(viewOf(v, snap, mk()))
        await settle()
        await act(async () => void fireEvent.click(within(screen.getByRole('group', { name: t('radio.arrangement.aria') })).getByRole('button', { name: t(`radio.arrangement.${arrangement}.label`) })))
        await settle()
        r.rerender(viewOf(v, onAir, mk()))
        await settle()
        fireEvent.click(screen.getByRole('button', { name: /^⊞ panels/i }))
        const names = screen.getAllByRole('checkbox').map((b) => b.getAttribute('aria-label') ?? b.closest('label')?.textContent ?? '')
        expect(names.length, 'no ⊞ entries: the sweep is vacuous').toBeGreaterThan(4)
        const offenders: string[] = []
        const allowed = new Set(ALLOWED_ON_AIR[v])
        for (const [i] of names.entries()) {
          for (const pass of [0, 1]) {
            r.rerender(viewOf(v, onAir, mk()))
            await settle()
            const before = headHtml(v)
            vi.mocked(pushToast).mockClear()
            await act(async () => void fireEvent.click(screen.getAllByRole('checkbox')[i]))
            r.rerender(viewOf(v, onAir, mk()))
            await settle()
            const refused = vi.mocked(pushToast).mock.calls.some((c) => c[0] === t('boards.lock.air'))
            if (!refused && headHtml(v) !== before && !allowed.has(names[i])) offenders.push(`${names[i]} (${pass === 0 ? 'first' : 'second'} press)`)
          }
        }
        expect(offenders).toEqual([])
      })
    }
  }
})
