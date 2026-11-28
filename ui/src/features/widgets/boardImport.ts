// A BOARD FROM A FILE, AND WHERE IT MAY GO — what an import reads before anything is added.
//
// WHAT IT GUARANTEES
//   · THE SAME GATE AS A STORED BOARD (features/boards/boardSchema `importBoard`, which is `coerceBoard`), read for
//     the home the board would be added to. So a file can put nothing on a board that storage could not: no sender on
//     a free board, no panel of another screen, no transmit control as a panel (that file is refused whole), nothing
//     of a newer build.
//   · A SCREEN'S OWN TABLE IS HELD TO ITS RULE. A screen that has a table of its own (Satellites) draws its whole
//     view, the stop of a running track included, where the table stands. A file's board is offered for that screen
//     only if it holds the table alone in its cell at every size it has a layout for (`standsAloneAtEverySize`, the
//     rule the screen draws a stored board by). Otherwise it is not that screen's board: it is offered for the free
//     boards, read for THAT home, where the table cannot stand at all and is named as left out.
//   · A FILE FOR ANOTHER SCREEN IS NEVER THIS SCREEN'S. The file's frame decides the home: an operating mode's board
//     is that mode's; a free board read on an operating screen is the free boards'. `here` says whether the home it
//     may be added to is the one the import was asked from, which is the only case it may be shown at once.
//   · NOTHING IS ADDED HERE. This is the reading; the dialog adds, through the library (`addImported`).
import { importBoard, standsAloneAtEverySize, type Board, type BoardCatalog, type LeftOutReason } from '../boards/boardSchema'
import type { BoardTier } from '../boards/boardGrid'
import { OPERATING_FRAME_IDS } from '../boards/frames'
import { FREE_HOME_ID, homeFrame, type HomeId } from '../boards/homes'
import { factoryIdsOf } from './factoryBoards'

/** Why a file is refused whole: nothing of it is imported. */
export type ImportRefusal =
  /** Not a board file at all (not JSON, not marked as one, no board in it, or of a frame this build has not). */
  | 'not-a-board'
  /** Made by a newer Nexus. */
  | 'newer'
  /** It names a transmit control as a panel. */
  | 'tx-control'

export type BoardImportPlan =
  | {
      ok: true
      /** The home the board may be added to. */
      home: HomeId
      /** That home is the one the import was asked from: the board may be shown there at once. */
      here: boolean
      /** Where it is not: the file was made for another kind of screen (`screen`), or it is a free board that does
       *  not hold, alone and at every size, the table of the screen it was opened on (`table`). */
      elsewhere?: 'screen' | 'table'
      /** The board as it would be added, through the gate for `home`. */
      board: Board
      /** The Nexus version that wrote the file, where it says. */
      app?: string
      /** The panels on it, each once. */
      placed: string[]
      /** Every panel left out, and why. */
      left: Array<{ widget: string; why: LeftOutReason }>
      /** Panels moved out of the head, which may not hold them. */
      moved: string[]
      /** The sizes whose arrangement was not kept as written. */
      adjusted: BoardTier[]
    }
  | { ok: false; reason: ImportRefusal }

/** The tables of its own a home's screen has: the panels bound to it that stay put (`fixed`). */
function ownTables(home: HomeId, catalog: BoardCatalog): string[] {
  return catalog.ids.filter((id) => {
    const spec = catalog.get(id)
    return spec?.fixed === true && spec.homes?.includes(home) === true
  })
}

/** Read a file's text for an import asked from `asked` (the home of the screen whose Boards menu it was). */
export function planBoardImport(text: string, asked: HomeId, catalog: BoardCatalog): BoardImportPlan {
  const read = (home: HomeId) => importBoard(text, catalog, { home, factoryIds: factoryIdsOf })
  const refusal = (reason: string): BoardImportPlan => ({ ok: false, reason: reason === 'version' ? 'newer' : reason === 'names-tx-control' ? 'tx-control' : 'not-a-board' })
  // First with no home held against it: what the file is, and the frame it was made for.
  const bare = importBoard(text, catalog, { factoryIds: factoryIdsOf })
  if (!bare.ok) return refusal(bare.reason)
  const frame = bare.board.frame
  const plan = (home: HomeId, elsewhere?: 'screen' | 'table'): BoardImportPlan => {
    const res = read(home)
    if (!res.ok) return refusal(res.reason)
    return { ok: true, home, here: home === asked, ...(home !== asked && elsewhere ? { elsewhere } : {}), board: res.board, ...(res.app ? { app: res.app } : {}), placed: res.placed ?? [], left: res.left, moved: res.moved, adjusted: res.adjusted }
  }
  // An operating mode's board is that mode's, wherever the file was opened.
  if ((OPERATING_FRAME_IDS as readonly string[]).includes(frame)) return plan(frame as HomeId, 'screen')
  // A free board. For the screen it was opened on, where that screen keeps free boards AND the board holds that
  // screen's own table as the screen requires; else for the free boards.
  if (homeFrame(asked) === frame) {
    const mine = plan(asked)
    if (mine.ok && ownTables(asked, catalog).every((table) => standsAloneAtEverySize(mine.board, table))) return mine
    if (!mine.ok) return mine
    return plan(FREE_HOME_ID, 'table')
  }
  return plan(FREE_HOME_ID, 'screen')
}
