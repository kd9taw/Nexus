// THE BOARD CANVAS — the one region of a frame a board arranges, and the three boxes it is made
// of: the canvas (a grid), a cell (a rectangle of tracks holding a stack of widgets) and the widget
// frame (the box one widget is drawn in). One class each, sized only by the structural sheet (cockpit-panes.css,
// THE BOARD GRID) from the numbers the engine writes inline (features/boards/boardGrid).
//
// WHAT THIS COMPONENT GUARANTEES
//   · IT DRAWS ONLY WHAT THE CATALOGUE HAS. The board is coerced against the injected catalogue
//     before anything is laid out, so a board handed in raw is held to the same gate as a stored
//     one, and a cell whose widget the catalogue lacks is never rendered.
//   · A WIDGET CANNOT SIZE ITSELF. The cell and the widget frame take no class and no style from
//     the widget. A widget's role (strip or feed) reaches its box as the pane frame's own inline
//     placement (components/panes/CockpitPaneFrame `paneRoleStyle`), from the catalogue.
//   · A REFLOW REMOUNTS NOTHING. Every cell is a direct child of the canvas, keyed by its first
//     widget's key, and a reflow moves cells whole, so no widget changes parent and none loses what
//     it holds. (Two tiers AUTHORED with different stacks are different arrangements, and a widget
//     that changes stack between them is remounted, as a pane that changes column is today.)
//   · NOTHING HERE TRANSMITS OR STOPS A TRANSMISSION. The canvas holds widgets; the transmit strip
//     and the dock are the frame's (features/boards/BoardFrame), outside it.
import { useMemo, type CSSProperties, type ReactNode } from 'react'
import { CockpitPaneFrame, paneRoleStyle } from '../../components/panes/CockpitPaneFrame'
import { cellStyle, gridStyle, itemPaneRole, resolveLayout, type ResolvedCell, type ResolvedItem } from './boardGrid'
import { coerceBoard, sizingOf, type Board, type BoardCatalog, type BoardSettings } from './boardSchema'
import type { FrameId } from './frames'
import { useBoardWindow } from './useBoardWindow'

/** What a widget is handed: itself in its stack, the cell it stands in, and its own settings. Never
 *  a size. */
export interface BoardItemContext {
  item: ResolvedItem
  cell: ResolvedCell
  settings: BoardSettings | undefined
}

/**
 * A widget frame's placement in its stack: the pane frame's own inline role (`paneRoleStyle`), from
 * the catalogue. A strip is its own height (or, the last strip of a cell of strips, its own height
 * and the cell's spare); a feed shares the stack's surplus by weight and floors at its own minimum,
 * handed over as a named knob the way a pane names one. A placement input from the engine; a
 * widget still declares no size.
 */
export function itemStyle(item: ResolvedItem): CSSProperties {
  if (item.role === 'content') return paneRoleStyle(itemPaneRole(item))
  return { '--board-item-min': item.floor, ...paneRoleStyle({ weight: item.weight, floor: '--board-item-min' }) } as CSSProperties
}

/**
 * A widget drawn in the shared pane frame (title bar, scrolling body), in its role. The usual way a
 * `renderWidget` draws one; a widget that draws its own head returns its own node. The pane fills
 * its widget frame, which is what carries the widget's share of the stack.
 */
export function BoardPane({ item, title, actions, children }: { item: ResolvedItem; title: string; actions?: ReactNode; children: ReactNode }) {
  const role = item.role === 'content' ? ({ fit: 'content', stretch: true } as const) : {}
  return (
    <CockpitPaneFrame title={title} paneId={item.key} actions={actions} {...role}>
      {children}
    </CockpitPaneFrame>
  )
}

export function BoardCanvas({
  frame,
  board,
  factory = false,
  catalog,
  renderWidget,
}: {
  /** The frame this canvas stands in. A board made for another frame is not drawn: the canvas is
   *  empty, so a sender's board can never be shown where its senders may not stand. */
  frame: FrameId
  board: Board
  /** The board ships in code. Said by the host that holds the factory boards, never read off the
   *  board's id, which is data. */
  factory?: boolean
  /** The widgets a board may hold here. Injected: the canvas imports no registry. */
  catalog: BoardCatalog
  /** Draw one widget's content (usually a `BoardPane`). */
  renderWidget: (ctx: BoardItemContext) => ReactNode
}) {
  const { ref, win } = useBoardWindow<HTMLDivElement>()
  const safe = useMemo(() => {
    const res = coerceBoard(board, catalog, { factory })
    return res.ok && res.board.frame === frame ? res.board : null
  }, [board, catalog, frame, factory])
  const resolved = useMemo(() => resolveLayout(safe?.layouts ?? {}, win, sizingOf(catalog)), [safe, win, catalog])
  return (
    <div className="board-canvas" ref={ref} role="group" aria-label={safe?.name || undefined} data-board={safe?.id} data-board-cols={resolved.cols} style={gridStyle(resolved)}>
      {resolved.cells.map((cell) => (
        <div className="board-cell" key={cell.key} data-cell={cell.key} data-rigid={cell.rigid || undefined} style={cellStyle(cell)}>
          {cell.items.map((item) => (
            <div className="board-widget" key={item.key} data-item={item.key} data-widget={item.widget} data-fit={item.role} style={itemStyle(item)}>
              {renderWidget({ item, cell, settings: safe?.settings?.[item.key] })}
            </div>
          ))}
        </div>
      ))}
    </div>
  )
}
