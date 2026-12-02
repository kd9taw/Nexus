// WHAT A SCREEN DOES TO THE BOARD IT SHOWS, the same way on every screen: change the operator's own board in
// place, make the first copy of a factory board, and say why a board cannot change now. The board control
// (components/BoardControl) switches boards; this is what a pane's tick in ⊞ Panels and its close button call.
//
// WHAT IT GUARANTEES
//   · A FACTORY BOARD IS NEVER CHANGED. Its first change is a board of the operator's own, made from the board
//     the screen hands over (the board on screen with that change in it), named after the factory board, shown
//     at once and said in one line with Undo, which takes the copy away and shows the factory board again.
//   · AN OWN BOARD IS CHANGED AS THE LIBRARY HOLDS IT NOW (features/widgets/boardHost `changeBoardLibrary`), by
//     an edit that has been through the gate (features/boards/boardEdit): nothing here can name the transmit
//     strip or the dock, put a sender on a free board, or move a board to another home.
//   · THE FIRST CHANGE MAY BE MADE ON THE AIR AND UNDER A CONTEST'S LOCK WHERE THE HEAD DOES NOT CHANGE (the operator's
//     ruling): a pane of the canvas comes and goes as it always did, the copy has the head of the board on screen,
//     and the callers refuse a change that would alter the head on the air before they come here. The copy's UNDO,
//     which switches back and deletes, reads the lock when it is pressed.
//   · THE CALLER SAYS WHEN A BOARD IS LOCKED (on the air, a running contest): `lockedReason` is the one line both
//     the control and a refused tick show.
import { t } from '../i18n'
import { pushToast } from '../toast'
import type { EditContext, EditResult } from '../features/boards/boardEdit'
import { copyOf, removeBoard, replaceBoard } from '../features/boards/boardLibrary'
import type { Board } from '../features/boards/boardSchema'
import type { HomeId } from '../features/boards/homes'
import { boardLibraryState, changeBoardLibrary, showBoard } from '../features/widgets/boardHost'
import { factoryBoards, factoryIdsOf, factoryPlaces } from '../features/widgets/factoryBoards'
import { WIDGET_CATALOG } from '../features/widgets/registry'
import type { GestureLock } from '../features/widgets/boardLocks'
import type { BoardLock } from './BoardControl'

/** How long a board just made, or just deleted, can be undone from its line. */
export const BOARD_UNDO_MS = 10_000

/** Why boards cannot be switched or changed now, or (TX armed) why a gesture cannot move a panel, in the operator's
 *  words. */
export function lockedReason(lock: Exclude<GestureLock, null>): string {
  return lock === 'air' ? t('boards.lock.air') : lock === 'armed' ? t('boards.lock.armed') : t('boards.lock.contest')
}

/** Say that a change was refused because the boards are locked. */
export function refuseLocked(lock: Exclude<GestureLock, null>): void {
  pushToast(lockedReason(lock), 'info')
}

/** What an edit of a home's board is read with: the real catalogue, the home, the factory boards a `base` may name,
 *  and the factory boards that say where a panel put back goes. */
export function boardEditContext(home: HomeId): EditContext {
  return { catalog: WIDGET_CATALOG, home, factoryIds: factoryIdsOf, factory: factoryPlaces(home) }
}

/** Whether two boards have the same head: the same widgets in the same cells at every size, and the same heights.
 *  The transmit strip stands right under the head, so this is what must not change under a transmission. */
export function sameHead(a: Pick<Board, 'head' | 'headFill'>, b: Pick<Board, 'head' | 'headFill'>): boolean {
  return JSON.stringify([a.head ?? {}, a.headFill ?? {}]) === JSON.stringify([b.head ?? {}, b.headFill ?? {}])
}

/** An edit of one of a home's own boards, applied to the board as the library holds it now, and saved. False
 *  where nothing changed (the board is gone, the edit was refused, a newer build's library). */
export function editOwnBoard(home: HomeId, boardId: string, edit: (board: Board, ctx: EditContext) => EditResult): boolean {
  return changeBoardLibrary((library) => {
    const now = library.homes[home]?.boards.find((b) => b.id === boardId)
    if (!now) return null
    const edited = edit(now, boardEditContext(home))
    if (!edited.ok) return null
    const saved = replaceBoard(library, home, edited.board)
    return saved.ok ? saved.library : null
  })
}

/**
 * The first change to a factory board (see the header). `changed`: the board on screen with the change in it,
 * still under the factory board's id. `from`: the factory board's name on screen. `name`: the copy's name, where
 * "My <from>" would not read (a screen with one factory board). Returns the board made, or null
 * where none was (the home is full, a newer build's library), having said why.
 */
export function makeOwnBoard(opts: { place: string; home: HomeId; changed: Board; from: string; name?: string; lock: () => BoardLock; onShow?: (id: string) => void }): Board | null {
  const { place, home, changed, from } = opts
  const factoryId = changed.id
  let made: Board | null = null
  let why: string | null = null
  const saved = changeBoardLibrary((library) => {
    const res = copyOf(library, home, changed, opts.name ?? t('boards.name.my', { name: from }), factoryBoards(home))
    if (!res.ok) {
      why = res.reason
      return null
    }
    made = res.board
    return res.library
  })
  const copy = made as Board | null
  if (!saved || !copy) {
    if (boardLibraryState().newer) pushToast(t('boards.toast.newer'), 'error')
    else if (why === 'full') pushToast(t('boards.toast.full'), 'info')
    return null
  }
  showBoard(place, copy.id)
  opts.onShow?.(copy.id)
  pushToast(t('boards.toast.copied', { name: copy.name, from }), 'info', BOARD_UNDO_MS, {
    actionLabel: t('boards.toast.undo'),
    action: () => {
      // THE LOCK IS READ WHEN UNDO IS PRESSED, not when the line was shown: the line outlives the moment it was made
      // in, and its Undo is a switch of boards and a delete. On the air, or under a contest's lock, it is refused.
      const lock = opts.lock()
      if (lock) return refuseLocked(lock)
      changeBoardLibrary((library) => {
        const res = removeBoard(library, home, copy.id)
        return res.ok ? res.library : null
      })
      showBoard(place, factoryId)
      opts.onShow?.(factoryId)
    },
  })
  return copy
}
