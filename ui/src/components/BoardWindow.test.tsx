// @vitest-environment jsdom
//
// A FREE BOARD IN A WINDOW OF ITS OWN (components/BoardWindow): it draws the library's FREE board named by the window
// and nothing else; it has no transmit strip, no dock and no transmit control; a board that is gone says so; it is
// edited at its own place, and not on the air.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { BoardWindow } from './BoardWindow'
import { __resetBoardEditForTests, boardEditPlace } from './boardEditSession'
import { resetBoards } from './ownBoard.testkit'
import { copyOf, removeBoard } from '../features/boards/boardLibrary'
import type { Board } from '../features/boards/boardSchema'
import { windowPlace } from '../features/boards/boardStore'
import { __resetBoardHostForTests, boardLibraryState, boardWindowNamesNow, changeBoardLibrary } from '../features/widgets/boardHost'
import { BOARD_LIBRARY_KEY, BOARD_STORE_VERSION } from '../features/boards/boardStore'
import { __resetDurableForTest } from '../features/durableStore'
import { boardWindowPanel } from '../features/boards/boardWindowName'
import { __resetPlaceLocksForTests, setRadioOnAir } from '../features/widgets/boardLocks'
import { factoryBoards } from '../features/widgets/factoryBoards'

const STOCK: Board = { v: 1, id: 'factory:conditions-dx', name: 'DX', frame: 'free', layouts: { lg: { cols: 2, cells: [{ x: 0, y: 0, w: 1, h: 1, items: [{ key: 'clock', widget: 'clock' }] }, { x: 1, y: 0, w: 1, h: 1, items: [{ key: 'recall', widget: 'recall' }] }] } } }
const made = (home: 'free' | 'ft', source: Board, name: string): string => {
  let id = ''
  act(
    () =>
      void changeBoardLibrary((l) => {
        const res = copyOf(l, home, source, name, factoryBoards(home))
        if (!res.ok) throw new Error(res.reason)
        id = res.board.id
        return res.library
      }),
  )
  return id
}

beforeEach(() => {
  resetBoards()
  __resetBoardEditForTests()
  __resetPlaceLocksForTests()
  document.documentElement.dataset.viewport = 'lg'
})
afterEach(() => {
  cleanup()
  __resetBoardEditForTests()
  delete document.documentElement.dataset.viewport
})

describe('a free board in its own window', () => {
  it('draws the library’s free board named by the window, in a bare free frame: no transmit strip, no dock, no head, no transmit control', () => {
    const id = made('free', STOCK, 'My DX')
    const { container } = render(<BoardWindow boardId={id} />)
    const frame = container.querySelector('.board-frame')!
    expect([frame.getAttribute('data-frame'), frame.getAttribute('data-frame-kind')]).toEqual(['free', 'free'])
    expect([...frame.children].map((k) => k.className.split(' ')[0])).toEqual(['board-canvas'])
    expect([...container.querySelectorAll<HTMLElement>('.board-widget')].map((w) => w.dataset.widget)).toEqual(['clock', 'recall'])
    expect(container.querySelector('.cockpit-txstrip, .cockpit-txdock, .board-head, .op-btn, [data-stop-control]')).toBeNull()
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['Edit board'])
    expect(container.textContent).toContain('My DX')
    expect(container.textContent).toContain('A free board cannot transmit')
  })

  it('never draws a board of an operating screen, a factory board or another board in place of one that is gone: it says the board was deleted', () => {
    const ft = made('ft', factoryBoards('ft')[0], 'My FT')
    for (const id of [ft, 'factory:ft-roster', 'no-such-board']) {
      const { container, unmount } = render(<BoardWindow boardId={id} />)
      expect(container.querySelector('.board-frame'), `a frame was drawn for "${id}"`).toBeNull()
      expect(container.textContent).toContain('This board was deleted')
      unmount()
    }
    // Deleted in another window while this one is open.
    const id = made('free', STOCK, 'Mine')
    const { container } = render(<BoardWindow boardId={id} />)
    expect(container.querySelector('.board-frame')).not.toBeNull()
    act(
      () =>
        void changeBoardLibrary((l) => {
          const res = removeBoard(l, 'free', id)
          return res.ok ? res.library : null
        }),
    )
    expect(container.querySelector('.board-frame')).toBeNull()
    expect(container.textContent).toContain('This board was deleted')
  })

  it('the window names the shell is told to keep are the free boards’, and a board that is deleted drops out', () => {
    expect(boardWindowNamesNow()).toEqual([])
    const a = made('free', STOCK, 'One')
    const b = made('free', STOCK, 'Two')
    made('ft', factoryBoards('ft')[0], 'My FT')
    expect(boardWindowNamesNow()).toEqual([boardWindowPanel(a), boardWindowPanel(b)])
    act(
      () =>
        void changeBoardLibrary((l) => {
          const res = removeBoard(l, 'free', a)
          return res.ok ? res.library : null
        }),
    )
    expect(boardWindowNamesNow()).toEqual([boardWindowPanel(b)])
  })

  it('a board still on disk keeps its window’s place even if it was not read; and no names are answered, so nothing is swept, for a library that cannot be listed whole', () => {
    const a = made('free', STOCK, 'One')
    expect(boardWindowNamesNow()).toEqual([boardWindowPanel(a)])
    const stored = localStorage.getItem(BOARD_LIBRARY_KEY)!
    const reread = (text: string) => {
      localStorage.setItem(BOARD_LIBRARY_KEY, text)
      __resetDurableForTest()
      __resetBoardHostForTests()
      return boardWindowNamesNow()
    }
    expect(reread(stored), 'control: the same library read again').toEqual([boardWindowPanel(a)])
    // A newer build's library.
    expect(reread(JSON.stringify({ ...JSON.parse(stored), v: BOARD_STORE_VERSION + 1 }))).toBeNull()
    // Not a library at all: cut short, not an object, or of no version this build knows.
    for (const text of [stored.slice(0, 40), '[]', '"x"', JSON.stringify({ v: 0, homes: {} }), JSON.stringify({ v: BOARD_STORE_VERSION, homes: 7 })]) expect(reread(text), text).toBeNull()
    // A board still on disk is not gone, whether or not this build could read it: one the read left out (malformed, of
    // another frame) and one a newer build wrote and this one carries each keep their window's place.
    const withBad = JSON.parse(stored)
    withBad.homes.free.boards.push({ v: 1, id: 'bad', name: 'Bad', frame: 'ft', layouts: {} }, { id: 'broken', layouts: 7 })
    withBad.homes.free.kept = [{ v: 99, id: 'later', name: 'Later', frame: 'free', layouts: {} }]
    expect(reread(JSON.stringify(withBad))).toEqual([boardWindowPanel(a), 'boardbad', 'boardbroken', 'boardlater'])
    // A list that cannot be listed whole answers no names: boards that is not a list, an entry with no id.
    const noList = JSON.parse(stored)
    noList.homes.free.boards = { 0: noList.homes.free.boards[0] }
    expect(reread(JSON.stringify(noList))).toBeNull()
    const noId = JSON.parse(stored)
    noId.homes.free.boards.push({ v: 1, name: 'Nameless', frame: 'free', layouts: {} })
    expect(reread(JSON.stringify(noId))).toBeNull()
    // Nothing stored at all (a new profile) is a library read whole, with no board in it.
    localStorage.removeItem(BOARD_LIBRARY_KEY)
    __resetDurableForTest()
    __resetBoardHostForTests()
    expect(boardWindowNamesNow()).toEqual([])
  })

  it('is edited at its own place, with the edit bar in the window’s head; not on the air', () => {
    const id = made('free', STOCK, 'Mine')
    const { container } = render(<BoardWindow boardId={id} />)
    act(() => setRadioOnAir(true))
    act(() => void fireEvent.click(screen.getByRole('button', { name: 'Edit board' })))
    expect(boardEditPlace(), 'edit mode began on the air').toBeNull()
    act(() => setRadioOnAir(false))
    act(() => void fireEvent.click(screen.getByRole('button', { name: 'Edit board' })))
    expect(boardEditPlace()).toBe(windowPlace(id))
    expect(container.querySelector('.board-window-head .shell-edit')).not.toBeNull()
    expect(container.querySelectorAll('.board-edit-cap').length).toBe(2)
    // What it changes is the library's board.
    act(() => void fireEvent.click(container.querySelector<HTMLButtonElement>('.board-edit-cap[data-edit-item="recall"] button.be-x:not(.be-gear)')!))
    expect((boardLibraryState().library.homes.free?.boards ?? []).find((b) => b.id === id)!.layouts.lg!.cells.flatMap((c) => c.items.map((i) => i.widget))).toEqual(['clock'])
    act(() => void fireEvent.click(screen.getByRole('button', { name: 'Done' })))
    expect([boardEditPlace(), container.querySelector('.board-edit-cap')]).toEqual([null, null])
  })
})
