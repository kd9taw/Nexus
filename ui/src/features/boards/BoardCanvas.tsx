// THE BOARD CANVAS — the one region of a frame a board arranges, and the three boxes it is made
// of: the canvas (a grid), a cell (one widget's rectangle of tracks) and the widget frame (the box
// a widget is drawn in). One class each, sized only by the structural sheet (cockpit-panes.css,
// THE BOARD GRID) from the numbers the engine writes inline (features/boards/boardGrid).
//
// WHAT THIS COMPONENT GUARANTEES
//   · IT DRAWS ONLY WHAT THE CATALOGUE HAS. The board is coerced against the injected catalogue
//     before anything is laid out, so a board handed in raw is held to the same gate as a stored
//     one, and a cell whose widget the catalogue lacks is never rendered.
//   · A WIDGET CANNOT SIZE ITSELF. The cell and the widget frame take no class and no style from
//     the widget. A widget's role (strip or feed) reaches its box as the pane frame's own inline
//     placement (components/panes/CockpitPaneFrame `paneRoleStyle`), from the catalogue.
//   · A REFLOW REMOUNTS NOTHING. Every cell is a direct child of the canvas, keyed by its cell key,
//     so a tier change moves boxes; no widget changes parent, and none loses what it holds.
//   · NOTHING HERE TRANSMITS OR STOPS A TRANSMISSION. The canvas holds widgets; the transmit strip
//     and the dock are the frame's (features/boards/BoardFrame), outside it.
import { useMemo, type ReactNode } from 'react'
import { CockpitPaneFrame, paneRoleStyle } from '../../components/panes/CockpitPaneFrame'
import { cellStyle, gridStyle, resolveLayout, type ResolvedCell } from './boardGrid'
import { coerceBoard, sizingOf, type Board, type BoardCatalog, type BoardSettings } from './boardSchema'
import type { FrameId } from './frames'
import { useBoardWindow } from './useBoardWindow'

/** What a widget is handed: where it stands and its own settings. Never a size. */
export interface BoardCellContext {
  cell: ResolvedCell
  settings: BoardSettings | undefined
}

/** The frame-role props a widget's `CockpitPaneFrame` takes for the cell it stands in. */
export function cellPaneRole(cell: ResolvedCell): { fit?: 'content'; weight?: number } {
  return cell.role === 'content' ? { fit: 'content' } : { weight: 1 }
}

/**
 * A widget drawn in the shared pane frame (title bar, scrolling body), in its cell's role. The
 * usual way a `renderWidget` draws one; a widget that draws its own head returns its own node.
 */
export function BoardPane({ cell, title, actions, children }: { cell: ResolvedCell; title: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <CockpitPaneFrame title={title} paneId={cell.key} actions={actions} {...cellPaneRole(cell)}>
      {children}
    </CockpitPaneFrame>
  )
}

export function BoardCanvas({
  frame,
  board,
  catalog,
  renderWidget,
}: {
  /** The frame this canvas stands in. A board made for another frame is not drawn: the canvas is
   *  empty, so a sender's board can never be shown where its senders may not stand. */
  frame: FrameId
  board: Board
  /** The widgets a board may hold here. Injected: the canvas imports no registry. */
  catalog: BoardCatalog
  /** Draw one widget's content for its cell (usually a `BoardPane`). */
  renderWidget: (ctx: BoardCellContext) => ReactNode
}) {
  const { ref, win } = useBoardWindow<HTMLDivElement>()
  const safe = useMemo(() => {
    const res = coerceBoard(board, catalog, { factory: board.id.startsWith('factory:') })
    return res.ok && res.board.frame === frame ? res.board : null
  }, [board, catalog, frame])
  const resolved = useMemo(() => resolveLayout(safe?.layouts ?? {}, win, sizingOf(catalog)), [safe, win, catalog])
  return (
    <div className="board-canvas" ref={ref} role="group" aria-label={safe?.name || undefined} data-board={safe?.id} data-board-cols={resolved.cols} style={gridStyle(resolved)}>
      {resolved.cells.map((cell) => (
        <div className="board-cell" key={cell.key} data-cell={cell.key} data-rigid={cell.rigid || undefined} style={cellStyle(cell)}>
          <div className="board-widget" data-widget={cell.widget} data-fit={cell.role} style={paneRoleStyle(cellPaneRole(cell))}>
            {renderWidget({ cell, settings: safe?.settings?.[cell.key] })}
          </div>
        </div>
      ))}
    </div>
  )
}
