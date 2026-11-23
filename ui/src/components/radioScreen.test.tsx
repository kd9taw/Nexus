// @vitest-environment jsdom
//
// PHONE AND CW IN THEIR BOARD FRAMES: WHERE THE TRANSMIT CONTROLS STAND. The frame is the screen's `<main>`; its
// parts stand in the order the frames table fixes (head, strip, canvas, dock); and every control that keys the rig,
// stops it, or decides what or where it transmits stands in the strip or the dock, never in a board region and
// never inside a widget: PTT, Lock, Stop TX, Tune, VOX, Split, the voice keyer, the CW keys, the send row, the
// keyer back-end and the log form. The board regions hold the head's radio controls and the panes, each drawn by
// the cockpit's own element (radioFrame), and the voice keyer's fold is the Panels record's one state.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { cwFramed, panelsWith, phoneFramed, settle, snap, type Case } from './stop-line.testkit'
import { PhoneCockpit } from './PhoneCockpit'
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
