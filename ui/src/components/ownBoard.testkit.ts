// TEST KIT — a board of the operator's own with EVERY widget taken off it (the head's too), saved in the library and
// picked for a home's own screen: emptier than any sequence of edits can leave (the editor never takes the radio
// line off a board; a stored or imported board may still lack it). The stop-line tests mount a screen on it and hold
// every transmit control to where it stands on the factory board.
import { removeWidget } from '../features/boards/boardEdit'
import { copyOf, replaceBoard } from '../features/boards/boardLibrary'
import { widgetsOf, type BoardCatalog } from '../features/boards/boardSchema'
import type { OperatingFrameId } from '../features/boards/frames'
import { __resetDurableForTest } from '../features/durableStore'
import { __resetBoardHostForTests, changeBoardLibrary, showBoard } from '../features/widgets/boardHost'
import { factoryBoards } from '../features/widgets/factoryBoards'
import { WIDGET_CATALOG } from '../features/widgets/registry'

/** The catalogue with nothing held to its board, so a fixture can take off what the editor never would (the radio
 *  line): a stored or imported board may lack it, and the stop line must hold on that board too. */
export const EVERYTHING_GOES: BoardCatalog = {
  ...WIDGET_CATALOG,
  get: (id) => {
    const spec = WIDGET_CATALOG.get(id)
    return spec ? { ...spec, permanent: false } : spec
  },
}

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
      const res = removeWidget(b, k, { catalog: EVERYTHING_GOES, home })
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
