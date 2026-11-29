// @vitest-environment jsdom
//
// WHAT A FRAMED COCKPIT HANDS ITS BOARD DOES NOT DEPEND ON THE ⊞ PANELS TICKS.
//
// A board names widgets, and a framed cockpit hands the board its own element for each pane it builds
// (features/widgets/radio/radioFrame, features/widgets/digital/digitalFrame). Which panes are ON THE BOARD is the
// board's alone: until a stored board holds it, the cockpit's ticks are applied to the factory board (a tick takes
// the pane's cell off the board), never to what the cockpit builds. If a tick also took the element away, a pane
// a board places would draw nothing wherever its tick happened to be off.
//
// So, for every framed cockpit: with every id of its vocabulary ticked off, each pane it handed over with nothing
// ticked off is still handed over. The real cockpit is mounted; the board frame is replaced by one that draws
// every frame pane's id through the cockpit's own renderer, whatever the board says, so what is read is the
// hand-over itself.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup } from '@testing-library/react'
import type { ReactNode } from 'react'

vi.mock('../api', async (importOriginal) => (await import('./stop-line.api.testkit')).stopLineApi(await importOriginal<Record<string, unknown>>()))
vi.mock('../toast', () => ({
  pushToast: vi.fn(),
  withErrorToast: vi.fn(async (action: () => Promise<unknown>) => action()),
}))
vi.mock('./PhoneScope', () => ({ PhoneScope: () => <div data-testid="scope-stub" /> }))
vi.mock('./BandStrip', () => ({ BandStrip: () => <div data-testid="bandstrip-stub" /> }))
vi.mock('./LogEntry', () => ({ LogEntry: () => <div data-testid="log-stub" /> }))
vi.mock('./SpotDialog', () => ({ SpotDialog: () => null }))
vi.mock('./Waterfall', () => ({ Waterfall: () => <div className="waterfall-wrap" /> }))
vi.mock('./panes/BoxBody', () => ({ BoxBody: () => <div data-testid="box-body-stub" /> }))
// The board frame, replaced: every frame pane's id drawn through the cockpit's renderer, each in a box that says
// which id it is. The strip and the dock are drawn as given, so the cockpit is otherwise whole.
vi.mock('../features/boards/BoardFrame', async (importOriginal) => {
  const { RADIO_FRAME_PANES } = await import('../features/widgets/radio/radioFrame')
  const { DIGITAL_FRAME_PANES, FRAME_ONLY } = await import('../features/widgets/digital/digitalFrame')
  const ids = [...new Set<string>([...RADIO_FRAME_PANES, ...DIGITAL_FRAME_PANES, ...FRAME_ONLY])]
  return {
    ...(await importOriginal<object>()),
    BoardFrame: (p: { frame: string; strip: ReactNode; dock: ReactNode; renderWidget: (ctx: never) => ReactNode }) => (
      <main className="board-frame" data-frame={p.frame}>
        {p.strip}
        {ids.map((id) => (
          <div key={id} data-handed={id}>
            {p.renderWidget({ item: { key: id, widget: id, role: 'content', weight: 1, stretch: false, floor: null }, cell: {}, settings: undefined } as never)}
          </div>
        ))}
        {p.dock}
      </main>
    ),
  }
})

import { isBoxId } from '../features/panelState'
import { cwFramed, js8Framed, jttyFramed, panelsWith, phoneFramed, pskFramed, rttyFramed, settle, sstvFramed, type Case } from './stop-line.testkit'

vi.setConfig({ testTimeout: 30_000 })

beforeEach(() => {
  localStorage.clear()
  globalThis.ResizeObserver = class {
    observe() {}
    disconnect() {}
    unobserve() {}
  } as unknown as typeof ResizeObserver
  HTMLCanvasElement.prototype.getContext = (() => null) as unknown as HTMLCanvasElement['getContext']
})
afterEach(cleanup)

/** The ids the cockpit handed an element for: the boxes that are not empty. */
const handed = () => [...document.querySelectorAll('[data-handed]')].filter((el) => el.childNodes.length > 0).map((el) => el.getAttribute('data-handed')!)

/** Ticks that are not a board pane's. JS8's `log` is the dock's log box, and JS8's Stats pane follows the call in
 *  that box, so with the box put away there is no Stats pane to build. And a cockpit's boxes (box1 to box6) exist by
 *  their own record: with none placed there is no box stack to hand over. Every other id is ticked off. */
const NOT_A_PANE: Readonly<Record<string, readonly string[]>> = { JS8: ['log'] }
const tickedOff = (name: string, ids: readonly string[]) => ids.filter((id) => !isBoxId(id) && !(NOT_A_PANE[name] ?? []).includes(id))

// eslint-disable-next-line @typescript-eslint/no-explicit-any
// Band activity is no Phone or CW pane any more: its stations stand on the VFOs' band displays.
const CASES: Array<[name: string, c: Case<any>, atLeast: readonly string[]]> = [
  ['Phone', phoneFramed, ['radioScope', 'spots', 'needed', 'contact', 'lastContacts', 'stats', 'txMetersPane']],
  ['CW', cwFramed, ['radioScope', 'decode', 'copilot', 'spots', 'needed', 'contact', 'lastContacts', 'stats', 'txMetersPane']],
  ['RTTY', rttyFramed, ['rttyStream', 'rttyTuning', 'waterfall', 'recent', 'stats']],
  ['PSK', pskFramed, ['pskStream', 'waterfall', 'recent', 'stats']],
  ['JTTY', jttyFramed, ['jttyAll', 'jttyQso', 'waterfall']],
  ['JS8', js8Framed, ['js8Rx', 'js8Band', 'js8Stations', 'js8Inbox', 'waterfall', 'stats', 'recent']],
  ['SSTV', sstvFramed, ['sstvReceive', 'sstvGallery', 'sstvComposer', 'waterfall']],
]

describe('a framed cockpit hands over every pane it builds, whatever is ticked', () => {
  for (const [name, c, atLeast] of CASES) {
    it(`${name}: every pane handed over with nothing ticked off is handed over with everything ticked off`, async () => {
      c.render(panelsWith<string>([]))
      await settle()
      const all = handed()
      // The reading reads something: the panes this cockpit is known to build are among them.
      for (const id of atLeast) expect(all, `${name}: "${id}" is not handed over even with every tick on`).toContain(id)
      cleanup()
      c.render(panelsWith<string>(tickedOff(name, c.ids)))
      await settle()
      const withAllOff = handed()
      expect(all.filter((id) => !withAllOff.includes(id)).join(' '), `${name}: these panes go with their tick, so a board that places one would draw nothing`).toBe('')
    })
  }
})
