// @vitest-environment jsdom
//
// A FREE BOARD'S OWN WINDOW, FROM THE WINDOW'S ROOT (DetachedPanel with a board window's name).
//
// The board's panels are self-fed: they draw from what the window that holds them stages (features/selfFed,
// features/widgets/appLent). So the window's root must stage it, or every panel on the board is an empty box. And the
// window's root is what says the radio is on the air, which pauses the board's editor. Both are driven here through
// the REAL root with only the backend stubbed: the snapshot the window subscribes to is the one thing pushed.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { AppSnapshot } from './types'

const radio = {
  dialMhz: 14.074, band: '20m', catOk: true, sideband: 'USB', mode: 'USB', transmitting: false, txEnabled: false, txAllowed: true,
  sMeter: 7, alc: 0.2, swr: 1.3, powerW: 50, comp: 4, slot: 0,
}
const snapshot = {
  mycall: 'KD9TAW', mygrid: 'EN52', mode: 'Normal', activePeer: null, hunt: null, logTick: 1,
  radio, link: { tier: 'FT8' }, stations: [], recentDecodes: [],
} as unknown as AppSnapshot

const feed = vi.hoisted(() => ({ subs: [] as Array<(s: unknown) => void> }))
/** The backend's next snapshot, to every subscriber of this window. */
const push = (over: Record<string, unknown>) => act(() => feed.subs.forEach((f) => f({ ...snapshot, radio: { ...radio, ...over } })))

vi.mock('./api', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  const auto: Record<string, unknown> = {}
  for (const k of Object.keys(actual)) auto[k] = typeof actual[k] === 'function' ? vi.fn(async () => null) : actual[k]
  return {
    ...auto,
    subscribeSnapshot: vi.fn((cb: (s: unknown) => void) => {
      feed.subs.push(cb)
      cb(snapshot)
      return () => void feed.subs.splice(feed.subs.indexOf(cb), 1)
    }),
    getBandPlan: vi.fn(async () => []),
    getNeedAlerts: vi.fn(async () => []),
    getWindowBehind: vi.fn(async () => ({ supported: false, on: false })),
    haltTx: vi.fn(async () => null),
    getSettings: vi.fn(async () => ({ rotatorModel: 1 })),
    pointRotatorAtCall: vi.fn(async () => null),
  }
})
vi.mock('./toast', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  pushToast: vi.fn(),
}))

import { DetachedPanel } from './DetachedPanel'
import * as api from './api'
import { pushToast } from './toast'
import { appLentWidgetData } from './features/widgets/appLent'
import { __resetBoardEditForTests, boardEditPlace } from './components/boardEditSession'
import { resetBoards } from './components/ownBoard.testkit'
import { copyOf } from './features/boards/boardLibrary'
import type { Board } from './features/boards/boardSchema'
import { windowPlace } from './features/boards/boardStore'
import { boardWindowPanel } from './features/boards/boardWindowName'
import { changeBoardLibrary } from './features/widgets/boardHost'
import { __resetPlaceLocksForTests } from './features/widgets/boardLocks'
import { factoryBoards } from './features/widgets/factoryBoards'

vi.setConfig({ testTimeout: 15_000 })

/** A free board of the operator's own holding display panels that read the radio, and the clock. */
const DISPLAYS = ['meterBars', 'txMetersPane', 'clock']
const SOURCE: Board = {
  v: 1, id: 'factory:conditions-dx', name: 'DX', frame: 'free',
  layouts: { lg: { cols: 3, cells: DISPLAYS.map((w, x) => ({ x, y: 0, w: 1, h: 1, items: [{ key: w, widget: w }] })) } },
} as unknown as Board
function made(): string {
  let id = ''
  act(
    () =>
      void changeBoardLibrary((l) => {
        const res = copyOf(l, 'free', SOURCE, 'Mine', factoryBoards('free'))
        if (!res.ok) throw new Error(res.reason)
        id = res.board.id
        return res.library
      }),
  )
  return id
}
/** How much a panel draws inside its frame: an empty shell is a node or two. */
const drawn = (root: HTMLElement, widget: string) => root.querySelector(`.board-widget[data-widget="${widget}"]`)?.querySelectorAll('*').length ?? -1

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  resetBoards()
  __resetBoardEditForTests()
  __resetPlaceLocksForTests()
  feed.subs.length = 0
  document.documentElement.dataset.viewport = 'lg'
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver
})
afterEach(() => {
  cleanup()
  __resetBoardEditForTests()
  delete document.documentElement.dataset.viewport
})

describe('a free board’s own window, from the window’s root', () => {
  it('draws what is in each panel, from this window’s own snapshot: no panel is an empty box', async () => {
    const id = made()
    const { container } = render(<DetachedPanel panel={boardWindowPanel(id)!} />)
    await waitFor(() => expect(container.querySelector('.board-window .board-frame')).not.toBeNull())
    expect([...container.querySelectorAll<HTMLElement>('.board-widget')].map((w) => w.dataset.widget)).toEqual(DISPLAYS)
    await waitFor(() => {
      for (const w of DISPLAYS) expect(drawn(container, w), `the ${w} panel draws nothing in the board's window`).toBeGreaterThan(4)
    })
  })

  it('pauses the board’s editor while this window’s radio is on the air, and lets it go on after', async () => {
    const id = made()
    const { container } = render(<DetachedPanel panel={boardWindowPanel(id)!} />)
    await waitFor(() => expect(container.querySelector('.board-window .board-frame')).not.toBeNull())
    // On the air: Edit begins nothing.
    push({ transmitting: true })
    act(() => void fireEvent.click(screen.getByRole('button', { name: 'Edit board' })))
    expect(boardEditPlace(), 'edit mode began with the radio on the air').toBeNull()
    // Off the air it begins; keyed again by the rig itself, the editor is paused and offers no ✕.
    push({ transmitting: false })
    act(() => void fireEvent.click(screen.getByRole('button', { name: 'Edit board' })))
    expect(boardEditPlace()).toBe(windowPlace(id))
    expect(container.querySelectorAll('.board-edit-cap .be-x:not(.be-gear)').length).toBe(DISPLAYS.length)
    push({ rigKeyed: true })
    expect(container.querySelector('.board-window-head .shell-edit')?.hasAttribute('data-paused')).toBe(true)
    expect(container.querySelectorAll('.board-edit-cap .be-x:not(.be-gear)').length).toBe(0)
    push({ rigKeyed: false })
    expect(container.querySelector('.board-window-head .shell-edit')?.hasAttribute('data-paused')).toBe(false)
    expect(container.querySelectorAll('.board-edit-cap .be-x:not(.be-gear)').length).toBe(DISPLAYS.length)
  })

  it('a Point from a panel in the window that fails says so, as the main window does: the station’s words, or the app’s', async () => {
    const id = made()
    const { container } = render(<DetachedPanel panel={boardWindowPanel(id)!} />)
    await waitFor(() => expect(container.querySelector('.board-window .board-frame')).not.toBeNull())
    await waitFor(() => expect(appLentWidgetData()?.onPoint, 'the window lends Point once a rotator is set up').toBeTypeOf('function'))
    vi.mocked(pushToast).mockClear()
    vi.mocked(api.pointRotatorAtCall).mockRejectedValueOnce('The rotator did not answer')
    await act(async () => void appLentWidgetData()!.onPoint!('K1ABC'))
    await waitFor(() => expect(vi.mocked(pushToast).mock.calls).toEqual([['The rotator did not answer', 'error', 4000]]))
    vi.mocked(pushToast).mockClear()
    vi.mocked(api.pointRotatorAtCall).mockRejectedValueOnce(new Error('ipc'))
    await act(async () => void appLentWidgetData()!.onPoint!('K1ABC'))
    await waitFor(() => expect(vi.mocked(pushToast).mock.calls).toEqual([["Couldn't point the antenna at K1ABC", 'error', 4000]]))
    // One that works says nothing here: the rotator's own box shows where it went.
    vi.mocked(pushToast).mockClear()
    await act(async () => void appLentWidgetData()!.onPoint!('K1ABC'))
    expect(vi.mocked(pushToast)).not.toHaveBeenCalled()
  })

  it('Esc typed in the window stops the transmitter, once a press, in edit mode and out of it, wherever the keyboard is', async () => {
    const id = made()
    const { container } = render(<DetachedPanel panel={boardWindowPanel(id)!} />)
    await waitFor(() => expect(container.querySelector('.board-window .board-frame')).not.toBeNull())
    const halts = () => vi.mocked(api.haltTx).mock.calls.length
    const esc = (on: Element) => act(() => void fireEvent.keyDown(on, { key: 'Escape' }))
    vi.mocked(api.haltTx).mockClear()
    // Keyed, not editing: on the page and on the window's own button.
    push({ transmitting: true })
    esc(document.body)
    expect(halts(), 'Esc on the page, keyed').toBe(1)
    esc(screen.getByRole('button', { name: 'Edit board' }))
    expect(halts(), 'Esc on the Edit button, keyed').toBe(2)
    // In edit mode, on a panel's cap and on the edit bar; then keyed again with the editor paused.
    push({ transmitting: false })
    act(() => void fireEvent.click(screen.getByRole('button', { name: 'Edit board' })))
    expect(boardEditPlace()).toBe(windowPlace(id))
    esc(container.querySelector('.board-edit-cap')!)
    expect(halts(), 'Esc on a panel being edited').toBe(3)
    esc(container.querySelector('.board-window-head .shell-edit')!)
    expect(halts(), 'Esc on the edit bar').toBe(4)
    push({ transmitting: true })
    esc(container.querySelector('.board-edit-cap')!)
    expect(halts(), 'Esc on a panel, keyed, the editor paused').toBe(5)
    // Any other key stops nothing.
    act(() => void fireEvent.keyDown(document.body, { key: 'Enter' }))
    expect(halts()).toBe(5)
  })
})
