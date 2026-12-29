// @vitest-environment jsdom
//
// THE KEYBOARD AND IMAGE SCREENS DRAW THE OPERATOR'S OWN BOARD ONCE ONE IS PICKED, AND NO BOARD HOLDS A TRANSMIT
// CONTROL (components/digitalScreen `useDigitalBoardInUse`; RTTY, PSK, JTTY, JS8 and SSTV, each the real cockpit in
// its board frame).
//   · With EVERY widget taken off the board, the head's too, every stop control of the screen (the stop-line sweeps'
//     own lists) is on screen, in the strip or the dock, as many and as operable as on the factory board.
//   · The first change to the factory board (a pane's close button) makes a board of the operator's own without that
//     pane, shows it and says so; the window's panel record is not written for it; the stop controls do not move.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent } from '@testing-library/react'

vi.mock('../api', async (importOriginal) => (await import('./stop-line.api.testkit')).stopLineApi(await importOriginal<Record<string, unknown>>()))
vi.mock('../toast', () => ({
  pushToast: vi.fn(),
  withErrorToast: vi.fn(async (action: () => Promise<unknown>) => action()),
}))
vi.mock('./LogEntry', () => ({ LogEntry: () => <div data-testid="log-stub" /> }))
vi.mock('./SpotDialog', () => ({ SpotDialog: () => null }))
vi.mock('./Waterfall', () => ({ Waterfall: () => <div className="waterfall-wrap" /> }))
vi.mock('./panes/BoxBody', () => ({ BoxBody: () => <div data-testid="box-body-stub" /> }))

import { js8Framed, jttyFramed, panelsWith, pskFramed, rttyFramed, settle, sstvFramed, stopsOnScreen, type Case } from './stop-line.testkit'
import { pushToast } from '../toast'
import { t } from '../i18n'
import { __resetBoardHostForTests, boardLibraryState, changeBoardLibrary, showBoard } from '../features/widgets/boardHost'
import { factoryBoards } from '../features/widgets/factoryBoards'
import { requiredOn, EVERYTHING_GOES } from './ownBoard.testkit'
import { removeWidget } from '../features/boards/boardEdit'
import { copyOf, replaceBoard } from '../features/boards/boardLibrary'
import { widgetsOf } from '../features/boards/boardSchema'
import type { OperatingFrameId } from '../features/boards/frames'
import { __resetDurableForTest } from '../features/durableStore'

vi.setConfig({ testTimeout: 30_000 })

beforeEach(() => {
  localStorage.clear()
  __resetDurableForTest()
  __resetBoardHostForTests()
  vi.mocked(pushToast).mockClear()
  globalThis.ResizeObserver = class {
    observe() {}
    disconnect() {}
    unobserve() {}
  } as unknown as typeof ResizeObserver
  HTMLCanvasElement.prototype.getContext = (() => null) as unknown as HTMLCanvasElement['getContext']
})
afterEach(cleanup)

const frame = (id: string) => document.querySelector<HTMLElement>(`main.board-frame[data-frame="${id}"]`)!
const widgets = (id: string) => [...frame(id).querySelectorAll<HTMLElement>('.board-widget')].map((w) => w.dataset.widget)
/** Where an element stands: the frame part it is in. */
function partOf(el: Element): string {
  if (el.closest('.board-head')) return 'head'
  if (el.closest('.board-canvas')) return 'canvas'
  if (el.closest('.cockpit-txdock')) return 'dock'
  if (el.closest('main.board-frame')) return 'strip'
  return 'elsewhere'
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const stops = (c: Case<any>) =>
  Object.fromEntries([...stopsOnScreen(c.stopControls)].map(([label, els]) => [label, els.map((e) => `${partOf(e)}${e.disabled ? ' (off)' : ''}`).join(',')]))
/** The dock as the frame draws it: its own child, and every button in it by name and whether it is disabled (the
 *  keys, the send line, the dock's own stops). A stop list that holds no dock control would not see the dock go.
 *  `aria-disabled` is off too: SSTV's Send is off that way while no composer is on the board. */
const off = (b: HTMLButtonElement) => b.disabled || b.getAttribute('aria-disabled') === 'true'
const dockOf = (id: string) => {
  // The dock is the frame's last part (features/boards/frames), whatever class the screen gives it.
  const last = document.querySelector(`main.board-frame[data-frame="${id}"]`)?.lastElementChild
  const dock = last && !last.classList.contains('board-canvas') && !last.classList.contains('board-head') ? last : null
  return dock ? [...dock.querySelectorAll('button')].map((b) => `${(b.getAttribute('aria-label') ?? b.textContent ?? '').trim()}${off(b) ? ' (off)' : ''}`) : null
}
const own = (home: OperatingFrameId) => boardLibraryState().library.homes[home]?.boards ?? []

// Each screen, the pane whose close button the second case presses (a pane of the canvas), and that pane's widget.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const SCREENS: Array<[home: OperatingFrameId, c: Case<any>, pane: string, widget: string]> = [
  ['rtty', rttyFramed, 'stream', 'rttyStream'],
  ['psk', pskFramed, 'stream', 'pskStream'],
  ['jtty', jttyFramed, 'all', 'jttyAll'],
  ['js8', js8Framed, 'activity', 'js8Rx'],
  ['sstv', sstvFramed, 'gallery', 'sstvGallery'],
]

describe('a digital screen on a board of the operator’s own', () => {
  for (const [home, c, pane, widget] of SCREENS) {
    it(`${home}: with EVERY widget taken off its board, every stop control is where it was and as operable`, async () => {
      c.render(panelsWith<string>([]))
      await settle()
      const before = stops(c)
      const dockBefore = dockOf(home)
      expect(dockBefore?.length, `${home}: no dock with keys on the factory screen`).toBeGreaterThan(0)
      for (const [label, where] of Object.entries(before)) {
        expect(where, `${home}: ${label} is not on the factory screen: the case is vacuous`).not.toBe('')
        expect(where, `${home}: ${label} stands on the board`).not.toMatch(/head|canvas/)
      }
      cleanup()
      changeBoardLibrary((l) => {
        const made = copyOf(l, home, factoryBoards(home)[0], 'Mine', factoryBoards(home))
        if (!made.ok) throw new Error(made.reason)
        const empty = widgetsOf(made.board).reduce((b, k) => {
          // (Nothing is held to the board: the radio line goes too, as a stored board may lack it.)
          const res = removeWidget(b, k, { catalog: EVERYTHING_GOES, home })
          if (!res.ok) throw new Error(`${k}: ${res.reason}`)
          return res.board
        }, made.board)
        const saved = replaceBoard(made.library, home, empty)
        if (!saved.ok) throw new Error(saved.reason)
        return saved.library
      })
      showBoard(home, 'mine')
      c.render(panelsWith<string>([]))
      await settle()
      expect(widgets(home), 'the board on screen is not the emptiest one').toEqual(requiredOn(home))
      expect(stops(c)).toEqual(before)
      expect(dockOf(home), `${home}: the dock or one of its keys went with the board`).toEqual(dockBefore)
      for (const els of stopsOnScreen(c.stopControls).values()) for (const el of els) expect(el.closest('[data-widget]')).toBeNull()
    })

    it(`${home}: the first close of a pane on the factory board makes "My board" without it; the record is not written; no stop control moves`, async () => {
      const set = vi.fn()
      c.render({ ...panelsWith<string>([]), setPanelState: set })
      await settle()
      expect(widgets(home)).toContain(widget)
      const before = stops(c)
      const close = frame(home).querySelector<HTMLElement>(`[data-pane="${pane}"] button[aria-label^="Hide"]`)
      expect(close, `${home}: the pane has no close button`).not.toBeNull()
      await act(async () => void fireEvent.click(close!))
      expect(own(home).map((b) => [b.name, b.base, b.frame])).toEqual([[t('boards.name.blank'), factoryBoards(home)[0].id, home]])
      expect(widgetsOf(own(home)[0])).not.toContain(widget)
      expect(widgets(home)).not.toContain(widget)
      expect(set.mock.calls.filter(([id]) => id === pane), 'the window’s record was written for a board pane').toEqual([])
      expect(vi.mocked(pushToast).mock.calls.map((x) => x[0])).toContain(t('boards.toast.copied', { name: t('boards.name.blank'), from: t('boards.factory.name') }))
      expect(stops(c)).toEqual(before)
    })
  }
})
