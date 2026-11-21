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
//   · A TABBED CELL SHOWS ONE WIDGET AND KEEPS THEM ALL. Its head is a tab list (the Conditions
//     slots' own tab look, `.pane-tabs` / `.pane-tab`: ink over a thin accent rule on the shown one);
//     every widget of its stack stays mounted in its widget frame, the ones not shown `hidden` and
//     out of the layout, so a feed keeps its rows and its scroll and a tab switch remounts nothing.
//     The tab shown is the window's (features/boards/boardTabs). Keyboard: one tab stop (roving
//     tabindex), arrows move and wrap, Home and End jump, and the shown tab follows the focus.
import { useMemo, type CSSProperties, type KeyboardEvent, type ReactNode } from 'react'
import { t } from '../../i18n'
import { CockpitPaneFrame, paneRoleStyle } from '../../components/panes/CockpitPaneFrame'
import { cellStyle, gridStyle, itemPaneRole, resolveLayout, type ResolvedCell, type ResolvedItem } from './boardGrid'
import { coerceBoard, sizingOf, type Board, type BoardCatalog, type BoardSettings } from './boardSchema'
import type { FrameId } from './frames'
import { useBoardWindow } from './useBoardWindow'
import { useShownTab } from './boardTabs'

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

/** A tab id and its panel's, unique on the page for one board's cell. */
const tabDomId = (board: string, key: string, part: 'tab' | 'panel') => `board-${part}-${board.replace(/[^A-Za-z0-9_-]/g, '_')}-${key}`

/** One tabbed cell: the tab list, then every widget of its stack, the one not shown hidden. */
function TabbedCell({
  boardId,
  cell,
  label,
  children,
}: {
  boardId: string
  cell: ResolvedCell
  label: (item: ResolvedItem) => ReactNode
  children: (item: ResolvedItem, panel: { id: string; tab: string; shown: boolean }) => ReactNode
}) {
  const keys = useMemo(() => cell.items.map((i) => i.key), [cell.items])
  const [shown, show] = useShownTab(boardId, cell.key, keys)
  const onKey = (e: KeyboardEvent<HTMLButtonElement>) => {
    const i = keys.indexOf(shown)
    const n = keys.length
    const to = e.key === 'ArrowRight' ? (i + 1) % n : e.key === 'ArrowLeft' ? (i - 1 + n) % n : e.key === 'Home' ? 0 : e.key === 'End' ? n - 1 : -1
    if (to < 0) return
    e.preventDefault()
    show(keys[to])
    ;(e.currentTarget.parentElement?.children[to] as HTMLElement | undefined)?.focus({ preventScroll: true })
  }
  return (
    <>
      <div className="pane-tabs" role="tablist" aria-label={t('connect.box.tabs.aria')}>
        {cell.items.map((item) => {
          const on = item.key === shown
          return (
            <button
              key={item.key}
              type="button"
              role="tab"
              id={tabDomId(boardId, item.key, 'tab')}
              className={`pane-tab${on ? ' active' : ''}`}
              aria-selected={on}
              aria-controls={tabDomId(boardId, item.key, 'panel')}
              tabIndex={on ? 0 : -1}
              onClick={() => show(item.key)}
              onKeyDown={onKey}
            >
              {label(item)}
            </button>
          )
        })}
      </div>
      {cell.items.map((item) => children(item, { id: tabDomId(boardId, item.key, 'panel'), tab: tabDomId(boardId, item.key, 'tab'), shown: item.key === shown }))}
    </>
  )
}

export function BoardCanvas({
  frame,
  board,
  factory = false,
  catalog,
  renderWidget,
  tabLabel = (item) => item.key,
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
  /** A tabbed cell's tab for one widget: its title and, where it has one, its count. The host's, as
   *  the widgets are; the widget's key where none is given. */
  tabLabel?: (item: ResolvedItem) => ReactNode
}) {
  const { ref, win } = useBoardWindow<HTMLDivElement>()
  const safe = useMemo(() => {
    const res = coerceBoard(board, catalog, { factory })
    return res.ok && res.board.frame === frame ? res.board : null
  }, [board, catalog, frame, factory])
  const resolved = useMemo(() => resolveLayout(safe?.layouts ?? {}, win, sizingOf(catalog)), [safe, win, catalog])
  return (
    <div className="board-canvas" ref={ref} role="group" aria-label={safe?.name || undefined} data-board={safe?.id} data-board-cols={resolved.cols} style={gridStyle(resolved)}>
      {resolved.cells.map((cell) => {
        const widget = (item: ResolvedItem, panel?: { id: string; tab: string; shown: boolean }) => (
          <div
            className="board-widget"
            key={item.key}
            data-item={item.key}
            data-widget={item.widget}
            data-fit={item.role}
            // A tab not shown stays mounted, hidden from assistive technology and out of the layout. The
            // `display` is inline because the sheet's one `.board-widget` rule (a flex box) outranks the
            // browser's own `[hidden]`, and the sheet has no state variants (cockpit-panes.css, THE BOARD GRID).
            style={panel && !panel.shown ? { ...itemStyle(item), display: 'none' } : itemStyle(item)}
            {...(panel ? { id: panel.id, role: 'tabpanel', 'aria-labelledby': panel.tab, hidden: !panel.shown } : {})}
          >
            {renderWidget({ item, cell, settings: safe?.settings?.[item.key] })}
          </div>
        )
        return (
          <div className="board-cell" key={cell.key} data-cell={cell.key} data-rigid={cell.rigid || undefined} data-tabs={cell.tabs || undefined} style={cellStyle(cell)}>
            {cell.tabs ? (
              <TabbedCell boardId={safe?.id ?? ''} cell={cell} label={tabLabel}>
                {widget}
              </TabbedCell>
            ) : (
              cell.items.map((item) => widget(item))
            )}
          </div>
        )
      })}
    </div>
  )
}
