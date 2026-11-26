// @vitest-environment jsdom
//
// PHONE AND CW IN THEIR BOARD FRAMES: WHERE THE TRANSMIT CONTROLS STAND. The frame is the screen's `<main>`; its
// parts stand in the order the frames table fixes (head, strip, canvas, dock); and every control that keys the rig,
// stops it, or decides what or where it transmits stands in the strip or the dock, never in a board region and
// never inside a widget: PTT, Lock, Stop TX, Tune, VOX, the voice keyer, the CW keys, the send row, the
// keyer back-end and the log form. The board regions hold the head's radio controls and the panes, each drawn by
// the cockpit's own element (radioFrame), and the voice keyer's fold is the Panels record's one state.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react'
import { cwFramed, panelsWith, phoneFramed, settle, snap, type Case } from './stop-line.testkit'
import { PhoneCockpit } from './PhoneCockpit'
import { RADIO_READOUTS, useRadioReadouts } from './radioScreen'
import { BOARD_TIERS, layoutForTier } from '../features/boards/boardGrid'
import { CW_BOARD, PHONE_BOARD, RADIO_ARRANGEMENTS, radioBoardArranged } from '../features/widgets/radio/radioBoards'
import type { PanelLayoutApi } from '../features/panelState'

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
    ['PTT', () => screen.queryAllByRole('button', { name: /push to talk|on air — release to stop|tx locked|tx off — click to enable/i }), 'dock'],
    ['Lock', () => [...document.querySelectorAll('.ph-lock')], 'dock'],
    ['Stop TX', () => screen.queryAllByRole('button', { name: /^stop tx$/i }), 'strip'],
    ['Tune', () => screen.queryAllByRole('button', { name: /^tune$/i }), 'strip'],
    ['the voice keyer', () => [...document.querySelectorAll('.ph-keyer-dock')], 'dock'],
    ['the log form', () => screen.queryAllByTestId('log-stub'), 'dock'],
  ]
  const cwControls: Array<[string, () => Element[], 'strip' | 'dock']> = [
    ['Stop TX', () => screen.queryAllByRole('button', { name: /^stop tx$/i }), 'strip'],
    ['Tune', () => screen.queryAllByRole('button', { name: /^tune$/i }), 'strip'],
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

// SPLIT IS THE ONE TRANSMIT-PATH CONTROL THAT STANDS IN THE HEAD (the operator's ruling, 2026-11-25: beside the
// tuning step and XIT, where the hand already is when the dial is being set). It decides where the rig
// transmits; it keys nothing and stops nothing. What keeps it from being moved or hidden: it is no widget and
// has no id of its own; it rides in the tuning row, which no ⊞ Panels tick hides and which every factory head
// holds at every width class and in every arrangement, so it is drawn exactly once on every Phone and CW frame.
describe('Split stands in the tuning row, right after the tuning strip, once, and nothing hides it', () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  for (const [view, c] of [['phone', phoneFramed], ['cw', cwFramed]] as Array<[string, Case<any>]>) {
    it(`${view}: once, in the head’s tuning row, the next thing after the tuning strip; none in the strip`, async () => {
      for (const hidden of [[], [...c.ids]]) {
        c.render(panelsWith<string>(hidden))
        await settle()
        const f = frame(view)!
        const splits = [...f.querySelectorAll('.ph-split')]
        expect(splits, `${view}: one Split (${hidden.length} panes hidden)`).toHaveLength(1)
        expect(partOf(splits[0])).toBe('head')
        expect(splits[0].closest('[data-widget]')?.getAttribute('data-widget')).toBe('tuning')
        expect(splits[0].previousElementSibling?.classList.contains('tuning-strip'), 'right after the tuning strip (its last group is XIT)').toBe(true)
        expect(f.querySelector(':scope > .cockpit-txstrip .ph-split'), 'not in the strip as well').toBeNull()
        // Its three controls, each a button a click reaches.
        expect(splits[0].querySelectorAll('button')).toHaveLength(3)
        cleanup()
      }
    })

    it(`${view}: every factory head holds the tuning row, at every width class and in every arrangement, and no ⊞ Panels tick names it`, () => {
      const base = view === 'phone' ? PHONE_BOARD : CW_BOARD
      for (const arrangement of RADIO_ARRANGEMENTS)
        for (const tier of BOARD_TIERS) {
          const head = layoutForTier(radioBoardArranged(base, arrangement).head!, tier)!
          expect(head.cells.some((cell) => cell.items.some((i) => i.widget === 'tuning')), `${arrangement} ${tier}`).toBe(true)
        }
      expect([...c.ids, ...RADIO_READOUTS] as string[]).not.toContain('tuning')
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

describe('the voice keyer folds in the dock, on the Panels record’s one state', () => {
  it('folded with its tick off, open with it on; its button flips the record, and PTT stays in the dock', async () => {
    const calls: Array<[string, string]> = []
    const mount = (removed: string[]) => {
      const panels = panelsWith<string>(removed) as PanelLayoutApi<string>
      const spy = { ...panels, setPanelState: (id: string, st: 'docked' | 'removed') => calls.push([id, st]) }
      phoneFramed.render(spy as never)
    }
    mount(['voiceKeyer'])
    await settle()
    const fold = () => document.querySelector<HTMLButtonElement>('.ph-keyer-fold')!
    expect(fold().getAttribute('aria-expanded')).toBe('false')
    expect(document.querySelector('.ph-keyer-dock')!.querySelectorAll('button').length, 'folded: the one button').toBe(1)
    await act(async () => fireEvent.click(fold()))
    expect(calls).toContainEqual(['voiceKeyer', 'docked'])
    cleanup()
    calls.length = 0
    mount([])
    await settle()
    expect(fold().getAttribute('aria-expanded')).toBe('true')
    expect(document.querySelector('.ph-keyer-dock')!.querySelectorAll('button').length, 'open: the keyer’s own keys too').toBeGreaterThan(1)
    await act(async () => fireEvent.click(fold()))
    expect(calls).toContainEqual(['voiceKeyer', 'removed'])
    expect(partOf(screen.getAllByRole('button', { name: /push to talk|tx locked|tx off — click to enable/i })[0])).toBe('dock')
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
