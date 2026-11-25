// TEST KIT — a board of the operator's own with EVERY widget taken off it (the head's too), saved in the library and
// picked for a home's own screen: the emptiest board a sequence of ticks can leave. The stop-line tests mount a
// screen on it and hold every transmit control to where it stands on the factory board.
import { removeWidget } from '../features/boards/boardEdit'
import { copyOf, replaceBoard } from '../features/boards/boardLibrary'
import { widgetsOf } from '../features/boards/boardSchema'
import type { OperatingFrameId } from '../features/boards/frames'
import { __resetDurableForTest } from '../features/durableStore'
import { __resetBoardHostForTests, changeBoardLibrary, showBoard } from '../features/widgets/boardHost'
import { factoryBoards } from '../features/widgets/factoryBoards'
import { WIDGET_CATALOG } from '../features/widgets/registry'

/** Forget every board and every pick (between tests). */
export function resetBoards(): void {
  localStorage.clear()
  __resetDurableForTest()
  __resetBoardHostForTests()
}

/** Save "Mine", the home's factory board with every widget removed, and show it on the home's own screen. */
export function showEmptyOwnBoard(home: OperatingFrameId): void {
  const saved = changeBoardLibrary((l) => {
    const made = copyOf(l, home, factoryBoards(home)[0], 'Mine', factoryBoards(home))
    if (!made.ok) throw new Error(made.reason)
    const empty = widgetsOf(made.board).reduce((b, k) => {
      const res = removeWidget(b, k, { catalog: WIDGET_CATALOG, home })
      if (!res.ok) throw new Error(`${k}: ${res.reason}`)
      return res.board
    }, made.board)
    const out = replaceBoard(made.library, home, empty)
    if (!out.ok) throw new Error(out.reason)
    return out.library
  })
  if (!saved) throw new Error('the empty board was not saved')
  showBoard(home, 'mine')
}
