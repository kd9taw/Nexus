// @vitest-environment jsdom
//
// THE WINDOW'S BOARDS, LIVE (features/widgets/boardHost): one library for every window, a change applied to what
// is on disk now, another window's save heard, a newer build's library never written over, and a place that
// always shows a board of its own home.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, renderHook } from '@testing-library/react'

vi.mock('../../api', async (importOriginal) =>
  (await import('./widgets.api.testkit')).widgetApi(await importOriginal<Record<string, unknown>>()))

import { BOARD_LIBRARY_KEY, BOARD_PLACES_KEY, emptyBoardLibrary, type BoardLibrary } from '../boards/boardStore'
import { copyOf, createBlank, removeBoard } from '../boards/boardLibrary'
import { OPERATING_FRAME_IDS } from '../boards/frames'
import { __resetDurableForTest } from '../durableStore'
import { __resetBoardHostForTests, boardLibraryState, changeBoardLibrary, showBoard, useBoardInUse, useBoardLibrary } from './boardHost'
import { factoryBoards, factoryIdsOf } from './factoryBoards'
import { FT_CLASSIC_BOARD, FT_ROSTER_BOARD } from './ft/ftBoards'

beforeEach(() => {
  window.localStorage.clear()
  __resetDurableForTest()
  __resetBoardHostForTests()
  window.history.replaceState(null, '', '/')
})
afterEach(cleanup)

const add = (name: string, from = FT_ROSTER_BOARD) => (l: BoardLibrary) => {
  const res = copyOf(l, 'ft', from, name, factoryBoards('ft'))
  return res.ok ? res.library : null
}
const onDisk = () => JSON.parse(window.localStorage.getItem(BOARD_LIBRARY_KEY) ?? 'null')
/** Another window saved: its write lands in the shared storage, and this window is told. */
function otherWindowSaves(library: unknown) {
  window.localStorage.setItem(BOARD_LIBRARY_KEY, JSON.stringify(library))
  __resetDurableForTest()
  act(() => {
    window.dispatchEvent(new StorageEvent('storage', { key: BOARD_LIBRARY_KEY }))
  })
}

describe('the factory boards, by home', () => {
  it('every operating home has one, each of its own frame; FT’s stock board is Roster, Classic next', () => {
    for (const home of OPERATING_FRAME_IDS) {
      const boards = factoryBoards(home)
      expect(boards.length, home).toBeGreaterThan(0)
      for (const b of boards) expect(b.frame, b.id).toBe(home)
      expect(factoryIdsOf(home)).toEqual(boards.map((b) => b.id))
    }
    // …and the Simple layout's board after them (features/layout): listed in both layouts, stock in Simple only; then Guided and EME.
    expect(factoryBoards('ft').map((b) => b.id)).toEqual(['factory:ft-roster', 'factory:ft-classic', 'factory:ft-simple', 'factory:ft-guided', 'factory:ft-eme'])
    expect(factoryBoards('free')).toEqual([])
  })
})

describe('a place shows a board of its own home, the factory board until one is picked', () => {
  it('with nothing stored FT shows Roster; a pick is remembered for this window; a stale pick falls back', () => {
    const { result } = renderHook(() => useBoardInUse('ft'))
    expect(result.current!.id).toBe('factory:ft-roster')
    act(() => showBoard('ft', 'factory:ft-classic'))
    expect(result.current).toBe(FT_CLASSIC_BOARD)
    expect(JSON.parse(window.localStorage.getItem(BOARD_PLACES_KEY)!).places).toEqual({ ft: 'factory:ft-classic' })
    act(() => showBoard('ft', 'gone'))
    expect(result.current!.id).toBe('factory:ft-roster')
    // Another home's factory board is never FT's, even where the pick names it.
    act(() => showBoard('ft', 'factory:phone'))
    expect(result.current!.id).toBe('factory:ft-roster')
    act(() => showBoard('no-such-place', 'x'))
    expect(JSON.parse(window.localStorage.getItem(BOARD_PLACES_KEY)!).places).toEqual({ ft: 'factory:phone' })
  })

  it('a board the operator made is shown where it is picked, by every reader, and the factory board comes back when it is deleted', () => {
    const a = renderHook(() => useBoardInUse('ft'))
    const b = renderHook(() => useBoardInUse('ft'))
    act(() => {
      expect(changeBoardLibrary(add('My Roster'))).toBe(true)
      showBoard('ft', 'my-roster')
    })
    expect(a.result.current).toMatchObject({ id: 'my-roster', name: 'My Roster', base: 'factory:ft-roster', frame: 'ft' })
    expect(b.result.current).toBe(a.result.current)
    act(() => {
      changeBoardLibrary((l) => {
        const res = removeBoard(l, 'ft', 'my-roster')
        return res.ok ? res.library : null
      })
    })
    expect(a.result.current!.id).toBe('factory:ft-roster')
  })
})

describe('one library on disk for every window', () => {
  it('a change is applied to the library as it is on disk now: another window’s board saved since is kept', () => {
    const { result } = renderHook(() => useBoardLibrary())
    expect(result.current).toEqual(emptyBoardLibrary())
    act(() => void changeBoardLibrary(add('Mine')))
    // Another window adds its own board; this window has NOT heard (no event), and changes the library again.
    const theirs = createBlank(onDisk(), 'cw', 'Theirs')
    if (!theirs.ok) throw new Error(theirs.reason)
    window.localStorage.setItem(BOARD_LIBRARY_KEY, JSON.stringify(theirs.library))
    __resetDurableForTest()
    act(() => void changeBoardLibrary(add('Second')))
    expect(result.current.homes.ft!.boards.map((b) => b.id)).toEqual(['mine', 'second'])
    expect(result.current.homes.cw!.boards.map((b) => b.id), 'the other window’s board was written over').toEqual(['theirs'])
    expect(onDisk().homes.cw.boards.map((b: { id: string }) => b.id)).toEqual(['theirs'])
  })

  it('another window’s save is heard, and readers draw it', () => {
    const { result } = renderHook(() => useBoardInUse('ft'))
    const made = copyOf(emptyBoardLibrary(), 'ft', FT_CLASSIC_BOARD, 'From the other window', factoryBoards('ft'))
    if (!made.ok) throw new Error(made.reason)
    act(() => showBoard('ft', made.board.id))
    expect(result.current!.id, 'not there yet').toBe('factory:ft-roster')
    otherWindowSaves(made.library)
    expect(result.current!.id).toBe(made.board.id)
  })

  it('a change that changes nothing saves nothing', () => {
    expect(changeBoardLibrary(() => null)).toBe(false)
    expect(window.localStorage.getItem(BOARD_LIBRARY_KEY)).toBeNull()
  })

  it('a library a newer build wrote is not read and is never written over', () => {
    const future = JSON.stringify({ v: 9, homes: { ft: { boards: [{ shape: 'unknown' }] } } })
    window.localStorage.setItem(BOARD_LIBRARY_KEY, future)
    expect(boardLibraryState()).toMatchObject({ library: emptyBoardLibrary(), newer: true })
    expect(changeBoardLibrary(add('Mine'))).toBe(false)
    expect(window.localStorage.getItem(BOARD_LIBRARY_KEY)).toBe(future)
  })

  it('what is on disk is read through the gate: a board that names a transmit control is not there, and what was lost is said', () => {
    window.localStorage.setItem(
      BOARD_LIBRARY_KEY,
      JSON.stringify({
        v: 2,
        homes: {
          ft: {
            boards: [
              { v: 1, id: 'bad', name: 'bad', frame: 'ft', layouts: { lg: { cols: 1, cells: [{ x: 0, y: 0, items: [{ widget: 'stopTx' }] }] } } },
              { v: 1, id: 'ok', name: 'ok', frame: 'ft', base: 'factory:phone', layouts: { lg: { cols: 1, cells: [{ x: 0, y: 0, items: [{ widget: 'callRoster' }, { widget: 'js8Stations' }, { widget: 'satPass' }] }] } } },
            ],
          },
        },
      }),
    )
    const { library, lost } = boardLibraryState()
    expect(library.homes.ft!.boards.map((b) => b.id)).toEqual(['ok'])
    // Another frame's factory board is not this board's base; another mode's sender and another home's part are gone.
    expect(library.homes.ft!.boards[0].base).toBeUndefined()
    expect(lost.ft).toEqual({ dropped: ['js8Stations', 'satPass'], droppedKeys: [], boards: 1 })
    expect(JSON.stringify(library)).not.toContain('stopTx')
  })
})
