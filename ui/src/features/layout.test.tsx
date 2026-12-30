// @vitest-environment jsdom
//
// THE LAYOUT, Full or Simple (features/layout): one key per computer, one attribute, refused on the air, and each
// layout's own records. THE ROUND TRIP is the promise this file holds: switching writes the one key and nothing
// else, nothing of Full's is written while Simple is on, and Full comes back exactly.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, renderHook } from '@testing-library/react'

vi.mock('../api', async (importOriginal) =>
  (await import('./widgets/widgets.api.testkit')).widgetApi(await importOriginal<Record<string, unknown>>()))

import { LAYOUT_KEY, __resetLayoutForTests, currentLayout, layoutKey, layoutLock, setLayout, suggestedLayout, switchLayout, useLayout } from './layout'
import { BOARD_PLACES_KEY, boardPlacesKey } from './boards/boardStore'
import { __resetDurableForTest } from './durableStore'
import { __resetBoardHostForTests, changeBoardLibrary, showBoard, useBoardInUse } from './widgets/boardHost'
import { __resetPlaceLocksForTests, setRadioOnAir, usePlaceLock } from './widgets/boardLocks'
import { copyOf } from './boards/boardLibrary'
import { factoryBoards, factoryBoardsFor } from './widgets/factoryBoards'
import { FT_CLASSIC_BOARD, FT_ROSTER_BOARD, FT_SIMPLE_BOARD } from './widgets/ft/ftBoards'
import { readSimpleLogColumns, writeSimpleLogColumns, SIMPLE_LOG_COLUMNS_KEY } from './simpleLogColumns'
import { useScale } from '../useScale'

function setWin(w: number, h: number) {
  Object.defineProperty(window, 'innerWidth', { value: w, configurable: true, writable: true })
  Object.defineProperty(window, 'innerHeight', { value: h, configurable: true, writable: true })
}
const stored = (): Record<string, string> => Object.fromEntries(Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!).sort().map((k) => [k, localStorage.getItem(k)!]))

beforeEach(() => {
  localStorage.clear()
  __resetDurableForTest()
  __resetBoardHostForTests()
  __resetPlaceLocksForTests()
  __resetLayoutForTests()
  window.history.replaceState(null, '', '/')
  setWin(1920, 1080)
})
afterEach(cleanup)

describe('the key and the attribute', () => {
  it('nothing stored, or anything but "simple", is Full; the attribute says which', () => {
    expect(currentLayout()).toBe('full')
    expect(document.documentElement.getAttribute('data-layout')).toBe('full')
    for (const junk of ['', 'Simple', 'compact', '1']) {
      localStorage.setItem(LAYOUT_KEY, junk)
      __resetLayoutForTests()
      expect(currentLayout(), junk).toBe('full')
    }
    localStorage.setItem(LAYOUT_KEY, 'simple')
    __resetLayoutForTests()
    expect(currentLayout()).toBe('simple')
    expect(document.documentElement.getAttribute('data-layout')).toBe('simple')
  })

  it('a switch writes the key, paints the attribute and tells every reader', () => {
    const { result } = renderHook(() => useLayout())
    expect(result.current).toBe('full')
    act(() => void switchLayout('simple'))
    expect(result.current).toBe('simple')
    expect(localStorage.getItem(LAYOUT_KEY)).toBe('simple')
    expect(document.documentElement.getAttribute('data-layout')).toBe('simple')
  })

  it('another window of this computer switched: this one follows', () => {
    const { result } = renderHook(() => useLayout())
    localStorage.setItem(LAYOUT_KEY, 'simple')
    act(() => void window.dispatchEvent(new StorageEvent('storage', { key: LAYOUT_KEY })))
    expect(result.current).toBe('simple')
  })

  it('ANOTHER WINDOW’S SWITCH IS NOT FOLLOWED WHILE THIS WINDOW IS ON THE AIR: it lands when the transmission ends', () => {
    const { result } = renderHook(() => useLayout())
    expect(result.current).toBe('full')
    setRadioOnAir(true)
    localStorage.setItem(LAYOUT_KEY, 'simple')
    act(() => void window.dispatchEvent(new StorageEvent('storage', { key: LAYOUT_KEY })))
    expect(result.current, 'the screen under a transmission changed layout').toBe('full')
    expect(document.documentElement.getAttribute('data-layout')).not.toBe('simple')
    act(() => setRadioOnAir(false))
    expect(result.current).toBe('simple')
    expect(document.documentElement.getAttribute('data-layout')).toBe('simple')
  })

  it('…and a switch taken back before the lock lifts leaves this window as it was', () => {
    const { result } = renderHook(() => useLayout())
    setRadioOnAir(true)
    localStorage.setItem(LAYOUT_KEY, 'simple')
    act(() => void window.dispatchEvent(new StorageEvent('storage', { key: LAYOUT_KEY })))
    localStorage.removeItem(LAYOUT_KEY)
    act(() => void window.dispatchEvent(new StorageEvent('storage', { key: LAYOUT_KEY })))
    act(() => setRadioOnAir(false))
    expect(result.current).toBe('full')
  })

  it('Full’s copy of a per-layout record is the key as it always was; Simple’s is its own', () => {
    expect(layoutKey('nexus-ui-scale-mode', 'full')).toBe('nexus-ui-scale-mode')
    expect(layoutKey('nexus-ui-scale-mode', 'simple')).toBe('nexus-ui-scale-mode-simple')
    expect(boardPlacesKey('full')).toBe(BOARD_PLACES_KEY)
    expect(boardPlacesKey('full')).toBe('nexus.boards.place')
    expect(boardPlacesKey('simple')).toBe('nexus.boards.place-simple')
  })
})

describe('⛔ the switch is refused on the air and under a contest’s lock', () => {
  it('on the air nothing changes, and the reason is handed back; off the air it switches', () => {
    setRadioOnAir(true)
    expect(layoutLock()).toBe('air')
    expect(switchLayout('simple')).toEqual({ ok: false, lock: 'air' })
    expect(currentLayout()).toBe('full')
    expect(localStorage.getItem(LAYOUT_KEY)).toBeNull()
    expect(document.documentElement.getAttribute('data-layout')).toBe('full')
    setRadioOnAir(false)
    expect(switchLayout('simple')).toEqual({ ok: true })
    // And back to Full is a switch too: refused on the air the same way.
    setRadioOnAir(true)
    expect(switchLayout('full')).toEqual({ ok: false, lock: 'air' })
    expect(currentLayout()).toBe('simple')
  })

  it('a running contest that holds any screen’s boards holds the layout', () => {
    const { unmount } = renderHook(() => usePlaceLock('ft', 'contest'))
    expect(switchLayout('simple')).toEqual({ ok: false, lock: 'contest' })
    expect(currentLayout()).toBe('full')
    unmount()
    expect(switchLayout('simple')).toEqual({ ok: true })
  })

  it('the lock is read when the switch is pressed: one offered before the transmission is refused once it began', () => {
    const press = () => switchLayout('simple')
    setRadioOnAir(true)
    expect(press().ok).toBe(false)
  })
})

describe('which layout a new install is offered', () => {
  it('Simple where the working area is under 1600 px wide or 900 px tall, else Full', () => {
    expect(suggestedLayout(1366, 728)).toBe('simple')
    expect(suggestedLayout(1280, 680)).toBe('simple')
    expect(suggestedLayout(1536, 824)).toBe('simple') // 1920×1080 at 125 %
    expect(suggestedLayout(1920, 860)).toBe('simple')
    expect(suggestedLayout(1920, 1040)).toBe('full')
    expect(suggestedLayout(3440, 1400)).toBe('full')
  })

  it('a screen that cannot be measured is Full', () => {
    for (const [w, h] of [[0, 0], [NaN, 800], [-1, 900]]) expect(suggestedLayout(w, h)).toBe('full')
  })
})

describe('each layout shows its own boards; the library is one', () => {
  it('with nothing remembered Full shows FT’s Roster and Simple its Simple board', () => {
    const { result } = renderHook(() => useBoardInUse('ft'))
    expect(result.current!.id).toBe(FT_ROSTER_BOARD.id)
    act(() => setLayout('simple'))
    expect(result.current!.id).toBe(FT_SIMPLE_BOARD.id)
    act(() => setLayout('full'))
    expect(result.current!.id).toBe(FT_ROSTER_BOARD.id)
  })

  it('the Simple board is one of FT’s factory boards in both layouts, and the stock one only in Simple', () => {
    // Guided (stations first), then EME (moonbounce), are listed after them in both layouts.
    expect(factoryBoardsFor('ft', 'full').map((b) => b.id)).toEqual(['factory:ft-roster', 'factory:ft-classic', 'factory:ft-simple', 'factory:ft-guided', 'factory:ft-eme'])
    expect(factoryBoardsFor('ft', 'simple').map((b) => b.id)).toEqual(['factory:ft-simple', 'factory:ft-roster', 'factory:ft-classic', 'factory:ft-guided', 'factory:ft-eme'])
    // CW and Phone have one too; a home with no Simple board yet (the keyboard modes) shows its stock board in both.
    expect(factoryBoardsFor('cw', 'simple').map((b) => b.id)).toEqual(['factory:cw-simple', 'factory:cw'])
    expect(factoryBoardsFor('phone', 'simple').map((b) => b.id)).toEqual(['factory:phone-simple', 'factory:phone'])
    expect(factoryBoardsFor('rtty', 'simple')).toEqual(factoryBoardsFor('rtty', 'full'))
    // Its head is the same two rows as Roster's and Classic's (the radio line, then the waterfall alone in its cell),
    // and SHORTER than theirs: Roster and Classic stand under one head, the Simple board under its own, so a switch
    // to or from it is a real board switch.
    expect(FT_SIMPLE_BOARD.head).toEqual(FT_ROSTER_BOARD.head)
    expect(FT_CLASSIC_BOARD.headFill).toEqual(FT_ROSTER_BOARD.headFill)
    expect(FT_SIMPLE_BOARD.headFill!.md!).toBeLessThan(FT_ROSTER_BOARD.headFill!.md!)
  })

  it('a board picked in one layout is that layout’s: the other still shows what it showed', () => {
    let mine = ''
    changeBoardLibrary((l) => {
      const res = copyOf(l, 'ft', FT_ROSTER_BOARD, 'My Roster', factoryBoards('ft'))
      if (!res.ok) return null
      mine = res.board.id
      return res.library
    })
    const { result } = renderHook(() => useBoardInUse('ft'))
    act(() => showBoard('ft', mine))
    expect(result.current!.id).toBe(mine)
    act(() => setLayout('simple'))
    expect(result.current!.id).toBe(FT_SIMPLE_BOARD.id)
    // The library is shared: the board made in Full can be shown in Simple, and Full is not told.
    act(() => showBoard('ft', 'factory:ft-classic'))
    expect(result.current!.id).toBe('factory:ft-classic')
    act(() => setLayout('full'))
    expect(result.current!.id).toBe(mine)
  })
})

describe('⭐ the round trip: switching writes one key, and Full comes back exactly', () => {
  /** A station that has used Full: its boards picked, its scale pinned. */
  function seedFull() {
    let mine = ''
    changeBoardLibrary((l) => {
      const res = copyOf(l, 'ft', FT_ROSTER_BOARD, 'My Roster', factoryBoards('ft'))
      if (!res.ok) return null
      mine = res.board.id
      return res.library
    })
    showBoard('ft', mine)
    showBoard('cw', 'factory:cw')
    localStorage.setItem('nexus-ui-scale-mode', '90')
    localStorage.setItem('nexus-density', 'dense')
    return mine
  }

  it('Simple and straight back: every stored record is byte for byte what it was, but the one key', () => {
    seedFull()
    const before = stored()
    const boards = renderHook(() => useBoardInUse('ft'))
    const scale = renderHook(() => useScale())
    act(() => void switchLayout('simple'))
    const inSimple = stored()
    expect(Object.keys(inSimple).filter((k) => inSimple[k] !== before[k])).toEqual([LAYOUT_KEY])
    act(() => void switchLayout('full'))
    const after = stored()
    expect({ ...after, [LAYOUT_KEY]: undefined }).toEqual({ ...before, [LAYOUT_KEY]: undefined })
    expect(after[LAYOUT_KEY]).toBe('full')
    boards.unmount()
    scale.unmount()
  })

  it('Simple, USED (a board picked, the scale pinned, the Logbook’s columns changed), then back: nothing of Full’s was written', () => {
    const mine = seedFull()
    const before = stored()
    const boards = renderHook(() => useBoardInUse('ft'))
    const scale = renderHook(() => useScale())
    expect(boards.result.current!.id).toBe(mine)
    expect(scale.result.current.mode).toBe(90)

    act(() => void switchLayout('simple'))
    expect(scale.result.current.mode, 'Simple starts on its own choice, not Full’s pin').toBe('auto')
    act(() => showBoard('ft', 'factory:ft-classic'))
    act(() => scale.result.current.setMode(125))
    writeSimpleLogColumns({ shown: [], hidden: ['notes'], widths: {} })
    expect(scale.result.current.mode).toBe(125)

    act(() => void switchLayout('full'))
    const after = stored()
    const mineOnly = [LAYOUT_KEY, 'nexus.boards.place-simple', 'nexus-ui-scale-mode-simple', SIMPLE_LOG_COLUMNS_KEY]
    expect(Object.keys(after).filter((k) => after[k] !== before[k]).sort()).toEqual([...mineOnly].sort())
    for (const k of Object.keys(before)) expect(after[k], k).toBe(before[k])
    expect(boards.result.current!.id).toBe(mine)
    expect(scale.result.current.mode).toBe(90)

    // And Simple kept what it was left with.
    act(() => void switchLayout('simple'))
    expect(boards.result.current!.id).toBe('factory:ft-classic')
    expect(scale.result.current.mode).toBe(125)
    expect(readSimpleLogColumns().hidden).toEqual(['notes'])
  })
})
