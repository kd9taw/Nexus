// A FREE BOARD IN A WINDOW OF ITS OWN — what a board's own window draws (DetachedPanel, a panel name of
// features/boards/boardWindowName): the board's name, Edit, and the board in a free frame.
//
// WHAT IT GUARANTEES
//   · THE WINDOW SHOWS A FREE BOARD AND NOTHING THAT TRANSMITS. The board is looked up by its id in the library's FREE
//     home and nowhere else, and drawn in a free frame: no transmit strip, no dock, no head, and every widget in its
//     shared form, with no cockpit behind it (features/widgets/renderBoardWidget). A sender has no handler here and
//     the gate keeps it off a free board in the first place. The window has no transmit button of its own.
//   · A BOARD THAT IS GONE SAYS SO. Deleted in another window, the window says the board was deleted; it never draws
//     another board in its place.
//   · IT IS EDITED IN PLACE, under the same rules as anywhere: the window's place is the board's own
//     (features/boards/boardStore `windowPlace`), the edit bar stands in the window's head, and nothing is applied
//     while the radio is on the air (the window's root says when it is: features/widgets/boardLocks).
//   · ESC IN THE WINDOW STOPS THE TRANSMITTER, as on every screen: the window's root listens (DetachedPanel,
//     useEscStop), in edit mode and out of it. Nothing here takes the key away from it.
//   · THE WINDOW'S PLACE AND SIZE ARE THE SHELL'S: kept under the window's name and put back on a monitor that is
//     present when it opens. Nothing of them is in the board.
import { useEffect, useRef } from 'react'
import { t } from '../i18n'
import { BoardFrame } from '../features/boards/BoardFrame'
import { windowPlace } from '../features/boards/boardStore'
import { FREE_HOME_ID } from '../features/boards/homes'
import { useBoardLibrary } from '../features/widgets/boardHost'
import { usePlaceLockOf } from '../features/widgets/boardLocks'
import { WIDGET_CATALOG } from '../features/widgets/registry'
import { renderBoardWidget } from '../features/widgets/renderBoardWidget'
import { lockedReason } from './boardActions'
import { BoardEditBar } from './BoardEditBar'
import { clearBoardEditHost, enterBoardEdit, mountBoardEditBar, setBoardEditHost, useBoardEditSession, type BoardEditHost } from './boardEditSession'

export function BoardWindow({ boardId }: { boardId: string }) {
  const place = windowPlace(boardId)
  const library = useBoardLibrary()
  const board = (library.homes[FREE_HOME_ID]?.boards ?? []).find((b) => b.id === boardId && b.frame === 'free') ?? null
  const lock = usePlaceLockOf(place)
  const editing = useBoardEditSession()?.place === place
  const editBtn = useRef<HTMLButtonElement>(null)
  // The window has a head the edit bar can stand in, and is edit mode's host for its own place.
  useEffect(() => mountBoardEditBar(), [])
  const host = useRef<BoardEditHost | null>(null)
  useEffect(() => {
    if (!board) return
    const next: BoardEditHost = { place, home: FREE_HOME_ID, current: board, from: board.name }
    host.current = next
    setBoardEditHost(next)
  })
  const gone = board == null
  useEffect(
    () => () => {
      if (host.current) clearBoardEditHost(place, host.current)
      host.current = null
    },
    [place, gone],
  )
  if (!board) {
    return (
      <div className="board-window">
        <p className="board-window-gone" role="status">
          {t('boardWindow.gone')}
        </p>
      </div>
    )
  }
  return (
    <div className="board-window">
      <div className="board-window-head">
        {editing ? (
          <BoardEditBar inline place={place} />
        ) : (
          <>
            <span className="board-window-name" title={board.name}>
              {board.name}
            </span>
            <span className="board-window-note">{t('boardWindow.note')}</span>
            <button
              type="button"
              ref={editBtn}
              className="theme-chip"
              aria-disabled={lock != null || undefined}
              title={lock ? lockedReason(lock) : t('boards.menu.edit.hint')}
              onClick={() => void enterBoardEdit(place, editBtn.current)}
            >
              {t('boardWindow.edit')}
            </button>
          </>
        )}
      </div>
      <BoardFrame frame="free" nested place={place} board={board} catalog={WIDGET_CATALOG} renderWidget={(ctx) => renderBoardWidget('free', ctx, place)} />
    </div>
  )
}
