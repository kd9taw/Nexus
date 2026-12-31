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
//     tabindex), arrows move and wrap, Home and End jump, and the shown tab follows the focus. A cell
//     tabbed at one width class and stacked at another is the same tree with the tab list's place held
//     empty, so the switch between the two remounts none of its widgets.
//   · OUTSIDE EDIT MODE, A BOARD OF THE OPERATOR'S OWN TAKES A PANEL'S MOVE AND ITS EDGES' DRAGS ON THE CANVAS (`live`,
//     features/boards/boardEditMode `PanelGestures`), and nothing of the board is drawn differently for it: no cap, no
//     veil, the panels' own content live as ever. THE GUARDS AGAINST A SLIP OF THE HAND: a move begins only from a
//     panel's own title bar, never from a control in it, and only past a few pixels (BoardDrag); the handles are the
//     gap between two panels and a few pixels of each; a press on the air or under a contest's lock is refused where
//     it is made, with the lock's own line; and the owner says every change in one line with Undo. The HEAD is never
//     offered them: `BoardHead` takes no `live`, so what stands over the transmit strip changes in edit mode alone.
//     A double-click on a title bar's empty space asks for edit mode (the owner decides).
//   · EDIT MODE ADDS A CAP TO EACH WIDGET FRAME AND REMOUNTS NOTHING (`edit`, features/boards/BoardEditLayer): the
//     cap is one more child after the widget, so the widget is the same element in the same place in both states.
//     ONE EXCEPTION TO "THE SAME PLACE": a panel that draws nothing just now (features/boards/boardItemEmpty) is no
//     height, so in edit mode its frame is given one cap line's height (`EMPTY_IN_EDIT`) and its cap its grip, its
//     name and its ✕ like every other panel's (#598); outside edit mode it is no height again.
//   · THE CANVAS CLOSES UP ROUND A PANEL THAT HAS NOTHING TO SHOW, OUTSIDE EDIT MODE (`closeUp`, #596): a cell every
//     widget of which says it draws nothing (features/boards/boardItemEmpty) and that is
//     no tab group is taken out of the arrangement the canvas draws, so its column or row goes and its neighbours
//     share the room; in a stack with other panels that panel's frame alone goes, and the feeds of the stack share
//     its room. It is the arrangement DRAWN,
//     never the board: nothing is written, the panel keeps its saved place and comes back there, at its width, the
//     moment it has something to show. The closed cell stays MOUNTED, hidden and out of the layout, and every cell
//     keeps its place in the canvas's children, so a close or a return remounts nothing and moves no DOM node (a
//     feed's scroll stands). In edit mode nothing closes up: every panel is drawn, named and removable. The head
//     never closes up (its height must not move with a contact: Stop TX stands under it).
//     WHILE A CELL IS CLOSED UP THE CANVAS TAKES NO LIVE GESTURE (`live`): the arrangement on screen is not the board's,
//     and an edge dragged or a panel carried there would land on the board's own, beside a panel the operator cannot
//     see (the edge between two panels drawn side by side is, on the board, an edge with the hidden card). So no
//     handle is drawn and no place is offered until the panel is back; a title bar's double-click still asks for edit
//     mode, where nothing closes up and every panel is drawn where the board has it.
//   · THE HEAD'S HEIGHT CHANGES ONLY IN EDIT MODE, ON THE DROP, AND NEVER ON THE AIR. The divider under the head is
//     a divider only while the board is being edited and nothing is paused; at every other time the same box
//     stands there and does nothing, so the transmit strip is at the same place in both states. A drag moves
//     the divider alone, as a preview: the height is asked for once, on release, and the owner of edit mode
//     decides (boardEditMode).
//     ONE NAMED EXCEPTION, TEMPO'S WATERFALL (`onHeadFill`, the operator's ruling of 2026-11-28 on #549): Tempo's
//     factory board keeps the drag it had before boards could be edited, outside edit mode, off the air. It is the
//     same divider in the same box, previewed the same way and applied once on release, so the strip still stands
//     still through the drag; the height is the window's record (components/ftScreen `useHeadFill`), not the board's.
//     A SECOND NAMED EXCEPTION, FT'S POPPED-OUT WATERFALL (#604, the operator's ruling "free the space, never while
//     transmitting"): while FT's waterfall is out in its own window the board is DRAWN without it in the head, so the
//     head closes up to what is left and the canvas takes the room, and re-docked it is drawn back. The owner of the
//     screen decides it (components/OperateCockpit), never this canvas, and holds the head as it stands while transmit
//     is armed, so the strip moves only with transmit off, or at the operator's own pop-out or re-dock with TX On and
//     nothing on the air. Nothing is written: the board keeps its waterfall. While it
//     is drawn so, the canvas takes no live gesture (BoardFrame `drawnNotSaved`), for the reason a closed-up one takes none.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode, type RefObject, type SyntheticEvent } from 'react'
import { t } from '../../i18n'
import { CockpitPaneFrame, paneRoleStyle } from '../../components/panes/CockpitPaneFrame'
import { HEAD_FILL_ROW, cellKey, cellStyle, gridStyle, itemPaneRole, normalizeLayout, resolveLayout, rowCount, type BoardLayout, type BoardTier, type BoardWindow, type ResolvedCell, type ResolvedItem, type SizingOf } from './boardGrid'
import { HEAD_FILL_MAX_EM, HEAD_FILL_MIN_EM, coerceBoard, headFillEm, sizingOf, type Board, type BoardCatalog, type BoardSettings, settingsOf } from './boardSchema'
import { PaneSeam } from '../../components/PaneSeam'
import type { FrameId } from './frames'
import { useBoardWindow } from './useBoardWindow'
import { useShownTab } from './boardTabs'
import { BoardEditCap, BoardEditGuide, type RegionEdit } from './BoardEditLayer'
import { requestArrange, type BoardEditApi, type BoardEditAt, type PanelGestures } from './boardEditMode'
import { BoardPalette } from './BoardPalette'
import { BoardHandles, CAP_LINE_PX } from './BoardHandles'
import { BoardItemEmptyContext, type ReportEmpty } from './boardItemEmpty'
import { PANE_TITLE_BARS, watchBoardDrag } from './BoardDrag'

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

/** One cell's stack: for a tabbed cell the tab list, then every widget of its stack, the one not shown hidden;
 *  for a stack, its widgets. ONE component and one tree for both shapes, the tab list's place held empty in a
 *  stack, so a tier switch between a tabbed cell and a stack of the same widgets keeps every widget mounted. */
function CellStack({
  boardId,
  cell,
  label,
  reveal,
  children,
}: {
  boardId: string
  cell: ResolvedCell
  /** A widget edit mode asks to bring into view (boardEditMode `reveal`): where it is a tab of this cell that is not
   *  shown, its tab is shown, so a panel just added or found is on screen. */
  reveal?: { key: string; n: number } | null
  label: (item: ResolvedItem) => ReactNode
  children: (item: ResolvedItem, panel?: { id: string; tab: string; shown: boolean }) => ReactNode
}) {
  const keys = useMemo(() => cell.items.map((i) => i.key), [cell.items])
  const [shown, show] = useShownTab(boardId, cell.key, keys)
  const asked = reveal && cell.tabs && keys.includes(reveal.key) ? reveal : null
  useEffect(() => {
    if (asked) show(asked.key)
    // Once for each request (its count), not on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asked?.key, asked?.n])
  const onKey = (e: KeyboardEvent<HTMLButtonElement>) => {
    const i = keys.indexOf(shown)
    const n = keys.length
    const to = e.key === 'ArrowRight' ? (i + 1) % n : e.key === 'ArrowLeft' ? (i - 1 + n) % n : e.key === 'Home' ? 0 : e.key === 'End' ? n - 1 : -1
    if (to < 0) return
    e.preventDefault()
    show(keys[to])
    const next = e.currentTarget.parentElement?.children[to] as HTMLElement | undefined
    // The layout contract's programmatic focus: no scroll jump, then just enough to bring the tab into view.
    next?.focus({ preventScroll: true })
    next?.scrollIntoView?.({ block: 'nearest' })
  }
  return (
    <>
      {cell.tabs ? (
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
      ) : null}
      {cell.items.map((item) =>
        children(item, cell.tabs ? { id: tabDomId(boardId, item.key, 'panel'), tab: tabDomId(boardId, item.key, 'tab'), shown: item.key === shown } : undefined),
      )}
    </>
  )
}

/** What in a title bar is a control of its own: a press on one is that control's, never the start of a move. */
const LIVE_CONTROL = 'button, a, input, select, textarea, label, summary, [role="button"], [role="tab"], [role="menuitem"], [role="slider"], [role="switch"], [role="checkbox"], [role="combobox"], [contenteditable=""], [contenteditable="true"], [tabindex]:not([tabindex="-1"])'

/** The panel a title bar belongs to, where the event began on the bar's own empty space (not on a control in it). */
function titleBarOf(target: EventTarget | null, canvas: HTMLElement | null): string | null {
  if (!(target instanceof Element) || !canvas) return null
  const bar = target.closest(PANE_TITLE_BARS)
  if (!bar || !canvas.contains(bar)) return null
  const control = target.closest(LIVE_CONTROL)
  if (control && bar.contains(control)) return null
  return bar.closest<HTMLElement>('.board-widget')?.dataset.item ?? null
}

/** Where the screen's own table stands in the canvas's stacking order while the board is edited: above every layer the
 *  editor draws there (cockpit-panes.css, THE EDIT LAYER: the guide, the handles, the ghost, the palette). The canvas
 *  is a stacking context of its own, so this lifts the table over the editor and over nothing outside the canvas. A
 *  test holds it above the sheet's highest layer (boardSheet.test). */
export const ABOVE_THE_EDITOR = 4

/** THE PALETTE BESIDE THE BOARD, on every board. A drawer laid over the board's right edge hid what stood there: on a
 *  screen with a table of its own the drawer lay UNDER the table (above), out of reach, and on every other board it
 *  covered the ✕ of the panel at the right edge, so that panel could not be taken off while the palette was open
 *  (#717). So the board gives way instead: while the palette is open the canvas has one more column track at its
 *  right, this wide, that no cell stands in, and the palette is told to be exactly as wide (`--board-palette-width`,
 *  cockpit-panes.css). Never more than half the canvas, so the board keeps at least the other half.
 *  KNOWN: a divider dragged meanwhile snaps by the 24 units of the WHOLE canvas, the palette's column included, so its
 *  steps are coarser than the columns it moves until the palette is shut. The widths it leaves are still whole units
 *  of the board, and nothing is clipped; adding and resizing are seldom done at once. */
export const PALETTE_BESIDE = 'min(22em, 50%)'

/** The height an empty panel's frame is given in edit mode (see the header): one cap line, its ✕ a whole target,
 *  grown with the operator's text size (`--text-scale` is 1 or more). Inline, as `display` is below: the sheet has
 *  no state variants. */
export const EMPTY_IN_EDIT = `calc(${CAP_LINE_PX}px * var(--text-scale, 1))`

const NO_KEYS: ReadonlySet<string> = new Set()

/** The panels of one region that say they draw nothing just now (boardItemEmpty), and the reporter each widget
 *  frame hands its widget: one function per key for the region's life, so a widget's word re-renders nothing it
 *  did not change. */
function useEmptyItems(): { empty: ReadonlySet<string>; reporter: (key: string) => ReportEmpty } {
  const [empty, setEmpty] = useState<ReadonlySet<string>>(NO_KEYS)
  const reporters = useRef(new Map<string, ReportEmpty>())
  const reporter = useCallback((key: string) => {
    let r = reporters.current.get(key)
    if (!r) {
      r = (is: boolean) =>
        setEmpty((was) => {
          if (was.has(key) === is) return was
          const next = new Set(was)
          if (is) next.add(key)
          else next.delete(key)
          return next
        })
      reporters.current.set(key, r)
    }
    return r
  }, [])
  return { empty, reporter }
}

/**
 * THE ARRANGEMENT THE CANVAS DRAWS, CLOSED UP ROUND THE PANELS THAT HAVE NOTHING TO SHOW (see the header): every
 * cell whose widgets ALL say they draw nothing, and that is no tab group (a tab group is a feed's cell, whatever
 * tab it shows), is left out, and the engine's own `normalizeLayout` closes the gap as it closes any (an empty
 * column track is dropped, a hole goes to the neighbour that can take it whole). The cells left keep their rows' own
 * weights: the engine lets a cell RISE into the room left above it, so each row drawn takes the weight of the row
 * the narrowest panel in it came from (a feed that rose takes its own; a column standing the whole height beside it
 * names no row of its own), a row nothing came into its weight of one, and a row track nothing stands in any more
 * goes with its weight. A tier whose every cell would go is drawn as it is: the canvas never draws nothing for a
 * blank card. The same object back when nothing closes, so the canvas resolves once. Pure; the board is never
 * touched.
 */
export function closeUp(layouts: Partial<Record<BoardTier, BoardLayout>>, empty: ReadonlySet<string>, sizing: SizingOf): Partial<Record<BoardTier, BoardLayout>> {
  if (empty.size === 0) return layouts
  let changed = false
  const out: Partial<Record<BoardTier, BoardLayout>> = {}
  for (const [tier, l] of Object.entries(layouts) as [BoardTier, BoardLayout][]) {
    const cells = l.cells.filter((c) => c.tabs === true || !c.items.every((i) => empty.has(i.key)))
    if (cells.length === l.cells.length || cells.length === 0) {
      out[tier] = l
      continue
    }
    changed = true
    const before = normalizeLayout(l, sizing)
    const { rowWeights, ...rest } = l
    const next = normalizeLayout({ ...rest, cells }, sizing)
    if (rowWeights && before.rowWeights) {
      const was = new Map(before.cells.map((c) => [cellKey(c), c]))
      next.rowWeights = Array.from({ length: rowCount(next) }, (_, y) => {
        let from: { h: number; row: number } | null = null
        for (const c of next.cells) {
          const o = was.get(cellKey(c))
          const k = y - c.y
          if (!o || k < 0 || k >= c.h || k >= o.h) continue
          if (!from || c.h < from.h) from = { h: c.h, row: o.y + k }
        }
        return from ? (before.rowWeights![from.row] ?? 1) : 1
      })
    }
    out[tier] = next
  }
  return changed ? out : layouts
}

/** Every cell of a resolved region, each a stack of widget frames (a tabbed cell under its tab list). `all` is
 *  every cell of the arrangement before it was closed up (`closeUp`), in its order: a cell of it the region does
 *  not draw stays mounted, hidden and out of the layout, in its place among the others. */
function Cells({
  resolved,
  all = resolved.cells,
  safe,
  renderWidget,
  tabLabel,
  edit,
  empty = NO_KEYS,
  gone = NO_KEYS,
  reporter,
}: {
  resolved: ReturnType<typeof resolveLayout>
  all?: readonly ResolvedCell[]
  safe: Board | null
  renderWidget: (ctx: BoardItemContext) => ReactNode
  tabLabel: (item: ResolvedItem) => ReactNode
  edit?: RegionEdit | null
  empty?: ReadonlySet<string>
  /** The empty panels the region closes up round (`closeUp`): in a stack that has another panel to show, the frame goes. */
  gone?: ReadonlySet<string>
  reporter?: (key: string) => ReportEmpty
}) {
  const drawn = new Map(resolved.cells.map((c) => [c.key, c]))
  return (
    <>
      {all.map((whole) => {
        const cell = drawn.get(whole.key) ?? whole
        const closed = !drawn.has(whole.key)
        const goes = (item: ResolvedItem) => !cell.tabs && gone.has(item.key) && !cell.items.every((i) => gone.has(i.key))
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
            // The screen's own table, while the board is edited, stands above everything the editor draws over the
            // canvas (the guide's lines, the dividers, a drag's ghost and the palette's drawer, the highest of them): it
            // has no cap, what is in it stays live, and nothing may lie over it (inline for the same reason as `display`).
            // An empty panel in edit mode is one cap line tall, so its cap has its grip, its name and its ✕ (see the header).
            style={(panel && !panel.shown) || goes(item) ? { ...itemStyle(item), display: 'none' } : edit?.fixed(item.widget) ? { ...itemStyle(item), zIndex: ABOVE_THE_EDITOR } : edit && empty.has(item.key) ? { ...itemStyle(item), minHeight: EMPTY_IN_EDIT } : itemStyle(item)}
            data-empty={empty.has(item.key) || undefined}
            {...(panel ? { id: panel.id, role: 'tabpanel', 'aria-labelledby': panel.tab, hidden: !panel.shown } : goes(item) ? { hidden: true } : {})}
          >
            {reporter ? (
              <BoardItemEmptyContext.Provider value={reporter(item.key)}>{renderWidget({ item, cell, settings: settingsOf(safe, item.key) })}</BoardItemEmptyContext.Provider>
            ) : (
              renderWidget({ item, cell, settings: settingsOf(safe, item.key) })
            )}
            {/* The screen's own table gets no cap: it does not move, and what is in it stays live (boardSchema `fixed`). */}
            {edit && !edit.fixed(item.widget) ? <BoardEditCap item={item} cell={cell} edit={edit} /> : null}
          </div>
        )
        return (
          // A closed cell (`closeUp`) is out of the layout, `display` inline for the reason the widget frame's is.
          <div className="board-cell" key={cell.key} data-cell={cell.key} data-rigid={cell.rigid || undefined} data-tabs={cell.tabs || undefined} data-closed={closed || undefined} hidden={closed || undefined} style={closed ? { ...cellStyle(cell), display: 'none' } : cellStyle(cell)}>
            <CellStack boardId={safe?.id ?? ''} cell={cell} label={tabLabel} reveal={edit?.api.reveal}>
              {widget}
            </CellStack>
          </div>
        )
      })}
    </>
  )
}

/** The board as the gate reads it, or null for one the gate refuses or one made for another frame. */
function useSafeBoard(board: Board, catalog: BoardCatalog, frame: FrameId, factory: boolean): Board | null {
  return useMemo(() => {
    const res = coerceBoard(board, catalog, { factory })
    return res.ok && res.board.frame === frame ? res.board : null
  }, [board, catalog, frame, factory])
}

const defaultTabLabel = (item: ResolvedItem) => item.key

/** What a region hands its caps while its board is edited (BoardEditLayer `RegionEdit`), or null. */
function useRegionEdit(edit: BoardEditApi | null | undefined, region: 'head' | 'canvas', resolved: ReturnType<typeof resolveLayout>, win: BoardWindow, catalog: BoardCatalog): RegionEdit | null {
  return useMemo(() => {
    if (!edit || !resolved.tier) return null
    // The region's own measured width, the head's as the canvas's: the engine holds every panel a push reaches at its
    // minimum only on the window in hand, and the head (VFO B widened beside VFO A, #587) is pushed like the canvas.
    const canvas = win.width != null ? { widthPx: win.width, fontPx: win.fontPx } : undefined
    return { api: edit, at: { region, tier: resolved.tier, canvas }, resolved, permanent: (w: string) => catalog.get(w)?.permanent === true, fixed: (w: string) => catalog.get(w)?.fixed === true }
  }, [edit, region, resolved, win.width, win.fontPx, catalog])
}

/** A region's window with its tier held to the window's class, where the frame asks (`BoardWindow.hold`). */
function useHeldWindow(win: BoardWindow, hold: boolean): BoardWindow {
  return useMemo(() => (hold && win.tier ? { ...win, hold: win.tier } : win), [win, hold])
}

export function BoardCanvas({
  frame,
  board,
  factory = false,
  catalog,
  renderWidget,
  tabLabel = defaultTabLabel,
  onTier,
  windowTier = false,
  edit = null,
  live = null,
  place = null,
}: {
  /** The board is being edited (features/boards/boardEditMode): each widget gets its cap, the canvas its guide. */
  edit?: BoardEditApi | null
  /** What the board's panels take outside edit mode (see the header): a board of the operator's own. Null: nothing. */
  live?: PanelGestures | null
  /** The place this canvas shows a board of, where it has one: what a title bar's double-click asks edit mode for. */
  place?: string | null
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
  /** Told the width class whose layout the canvas draws, whenever it changes: a host whose menu says what stands
   *  on the board at the width on screen reads it here. */
  onTier?: (tier: BoardTier | null) => void
  /** Hold the layout to the window's width class (see `BoardWindow.hold`). */
  windowTier?: boolean
}) {
  const { ref, win: own } = useBoardWindow<HTMLDivElement>()
  const win = useHeldWindow(own, windowTier)
  const safe = useSafeBoard(board, catalog, frame, factory)
  const sizing = useMemo(() => sizingOf(catalog), [catalog])
  const whole = useMemo(() => resolveLayout(safe?.layouts ?? {}, win, sizing), [safe, win, sizing])
  // Closed up round the panels that have nothing to show, outside edit mode only (see the header).
  const { empty, reporter } = useEmptyItems()
  const closing = edit ? NO_KEYS : empty
  const shownLayouts = useMemo(() => (safe ? closeUp(safe.layouts, closing, sizing) : null), [safe, closing, sizing])
  const resolved = useMemo(() => (shownLayouts == null || shownLayouts === safe?.layouts ? whole : resolveLayout(shownLayouts, win, sizing)), [shownLayouts, safe, whole, win, sizing])
  useEffect(() => {
    onTier?.(resolved.tier)
  }, [onTier, resolved.tier])
  const region = useRegionEdit(edit, 'canvas', resolved, win, catalog)
  // The owner is told which size is drawn, and where the window draws it merged (it then offers to keep what is shown).
  const arranging = edit?.arranging
  const narrowed = resolved.reflowed && region ? region.at : null
  const narrowedKey = JSON.stringify(narrowed)
  useEffect(() => {
    arranging?.(resolved.tier, narrowed)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [arranging, resolved.tier, narrowedKey])
  // OUTSIDE EDIT MODE (see the header): where the canvas is, for the requests made there, and the panel the pointer or
  // the keyboard is on, whose handles are drawn. None while a cell is closed up: the board on screen is not the board.
  const closedUp = resolved.cells.length < whole.cells.length
  const liveAt = useMemo<BoardEditAt | null>(() => (!edit && live && !closedUp && resolved.tier ? { region: 'canvas', tier: resolved.tier, ...(win.width != null ? { canvas: { widthPx: win.width, fontPx: win.fontPx } } : {}) } : null), [edit, live, closedUp, resolved.tier, win.width, win.fontPx])
  const [hot, setHot] = useState<string | null>(null)
  // A handle's drag in flight keeps its panel hot: the pointer passes over the neighbour on every "make this panel
  // bigger" drag, and a new hot panel would take the handle, and the drag with it, away (as `onPointerLeave` below).
  const onHot = (e: SyntheticEvent) => {
    if (!liveAt || !(e.target instanceof Element) || e.target.closest('.board-edit-handle') || document.body.classList.contains('resizing')) return
    const w = e.target.closest<HTMLElement>('.board-widget')
    const key = w && catalog.get(w.dataset.widget ?? '')?.fixed !== true ? (w.dataset.item ?? null) : null
    setHot((was) => (was === key ? was : key))
  }
  const onLivePress = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!liveAt || !live) return
    const key = titleBarOf(e.target, ref.current)
    if (key == null) return
    if (live.paused) return void live.sayPaused?.()
    watchBoardDrag(e, { kind: 'panel', key }, ref.current?.closest<HTMLElement>('.board-frame') ?? null, live.place)
  }
  // The open palette stands beside the board, never over it (PALETTE_BESIDE).
  const beside = edit?.palette.open === true && region != null
  // The board's columns yield to the room the palette's column leaves them (`--board-room`, boardGrid), so on a narrow
  // canvas they never add up to more than it and push the palette's column out of sight.
  const style = beside ? ({ ...gridStyle(resolved), '--board-cols': `${resolved.colTemplate} ${PALETTE_BESIDE}`, '--board-palette-width': PALETTE_BESIDE, '--board-room': `calc(100% - ${PALETTE_BESIDE} - var(--board-gap, 0px))` } as CSSProperties) : gridStyle(resolved)
  return (
    <div
      className="board-canvas"
      ref={ref}
      role="group"
      aria-label={safe?.name || undefined}
      data-board={safe?.id}
      data-board-cols={resolved.cols}
      data-edit-tier={region?.at.tier ?? liveAt?.tier}
      data-board-live={liveAt ? '' : undefined}
      style={style}
      onPointerDown={liveAt ? onLivePress : undefined}
      onPointerOver={liveAt ? onHot : undefined}
      onFocus={liveAt ? onHot : undefined}
      // (A handle's drag holds the pointer: the pointer leaving the canvas under it does not take the handle away.)
      onPointerLeave={liveAt ? () => !document.body.classList.contains('resizing') && setHot(null) : undefined}
      // A double-click on a title bar's empty space asks for edit mode (see the header); never while it is on.
      onDoubleClick={!edit && place != null ? (e) => titleBarOf(e.target, ref.current) != null && requestArrange(place) : undefined}
    >
      <Cells resolved={resolved} all={whole.cells} safe={safe} renderWidget={renderWidget} tabLabel={tabLabel} edit={region} empty={empty} gone={closing} reporter={reporter} />
      {/* The guide's 24 units are the canvas's whole width, which the columns are not while the palette stands beside them. */}
      {region && !beside ? <BoardEditGuide /> : null}
      {region && edit ? <BoardHandles region={ref} gestures={edit} at={region.at} active={selectedIn(resolved, edit.selected)} /> : null}
      {liveAt && live ? <BoardHandles region={ref} gestures={live} at={liveAt} active={selectedIn(resolved, hot)} live /> : null}
      {edit?.palette.open ? <BoardPalette palette={edit.palette} unitEm={win.width != null && win.fontPx > 0 ? win.width / 24 / win.fontPx : null} /> : null}
    </div>
  )
}

/** A key, where a panel of that key is drawn in this region (the selection is one for the whole board). */
function selectedIn(resolved: ReturnType<typeof resolveLayout>, key: string | null): string | null {
  return key != null && resolved.cells.some((c) => c.items.some((i) => i.key === key)) ? key : null
}

/** Frames whose head may be dragged TALL: Tempo, whose waterfall the three-pane screen let take 65 % of the window
 *  while the panes under it kept a floor. Its head's cap is 65 % at every width class, and the head YIELDS to the
 *  canvas's floor: its fill height is drawn at most at the ROOM the frame leaves it (`headRoom`, measured on every
 *  resize), so the waterfall grows only into room the canvas does not need and the frame does not scroll, however tall
 *  the stored height. Every other frame's head is its own height under the cap below. */
const TALL_HEAD_FRAMES: ReadonlySet<FrameId> = new Set<FrameId>(['tempo'])
const TALL_HEAD_CAP = 0.65

/** Whether a frame's head gives way before its canvas goes under its floor (see `TALL_HEAD_FRAMES`). */
export function headYields(frame: FrameId): boolean {
  return TALL_HEAD_FRAMES.has(frame)
}

/** The head's fill height's window cap, a share of the window's height: tighter on a narrow frame; a tall head's
 *  (`TALL_HEAD_FRAMES`) 65 % wherever it stands, the canvas's floor holding it on a short or narrow window. */
export function headFillCap(tier: BoardTier | null, frame?: FrameId): number {
  if (frame && headYields(frame)) return TALL_HEAD_CAP
  return tier === 'xs' || tier === 'sm' ? 0.22 : 0.3
}

/** The room the frame leaves ONE fill row of a head that yields, in CSS px: the row as drawn (`drawn`), plus what the
 *  canvas stands above its floor (`spare`), less what the frame overflows by (`overflow`), shared among the head's
 *  fill rows (`fills`, which are one height). Null where nothing is laid out (jsdom, a hidden box). Stable under its
 *  own clamp: drawn at the room, the canvas stands at its floor and the frame fits, so the room reads the same. */
export function headRoom({ drawn, spare, overflow, fills }: { drawn: number; spare: number; overflow: number; fills: number }): number | null {
  if (!(drawn > 0) || !(fills > 0) || !Number.isFinite(spare) || !Number.isFinite(overflow)) return null
  return drawn + (Math.max(0, spare) - Math.max(0, overflow)) / fills
}

/** The head divider's range and where it stands, in CSS px: at least the 5em floor, or the row's measured picture floor
 *  where that is more (`floor`, `useHeadFloor`; null where nothing is measured); at most the cap's share of the
 *  window (and the gate's own em bound, so a drag never paints what its release cannot store) and, for a head that
 *  yields, the ROOM the layout honours (`room`, `headRoom`; null where nothing is
 *  measured), so the divider stops where the canvas's floor does and a
 *  stored height past that is announced where it is drawn. The floor wins a disagreement, as the sheet's clamp does. */
export function headFillRange({ em, fontPx, cap, vh, room, floor = null }: { em: number; fontPx: number; cap: number; vh: number; room: number | null; floor?: number | null }): { min: number; max: number; value: number } {
  const min = Math.max(HEAD_FILL_MIN_EM * fontPx, floor ?? 0)
  const max = Math.max(min, Math.min(cap * vh, room ?? Infinity, HEAD_FILL_MAX_EM * fontPx))
  return { min, max, value: Math.min(max, Math.max(min, em * fontPx)) }
}

/**
 * AN OPERATING FRAME'S HEAD — the board's second region, above the transmit strip: the radio line,
 * the waterfall, a scope. The same engine and the same boxes as the canvas, with two differences:
 * it is its own height (cockpit-panes.css `.board-head`, `flex: 0 0 auto`), and every sharing row is
 * one height for the whole head, the board's fill height for this tier (`headFillEm`), clamped by
 * the sheet against the window on every resize, and for a head that yields (`headYields`, Tempo) to
 * the room the frame leaves it (`headRoom`). An empty head draws nothing, so the strip stands
 * at the top of the frame. NOTHING IN IT IS DRAWN BY STATE: its height must not move with the radio
 * or a contact, because Stop TX stands right under it; a widget in the head keeps its height fixed
 * for a given width.
 *
 * Its divider is the frame's seam under the head (see the header: live in edit mode only, applied on the drop; Tempo's, outside it too).
 * With no sharing row there is none.
 */
export function BoardHead({
  frame,
  board,
  factory = false,
  catalog,
  renderWidget,
  tabLabel = defaultTabLabel,
  windowTier = false,
  edit = null,
  divider = false,
  onHeadFill,
}: {
  frame: FrameId
  board: Board
  factory?: boolean
  catalog: BoardCatalog
  renderWidget: (ctx: BoardItemContext) => ReactNode
  tabLabel?: (item: ResolvedItem) => ReactNode
  windowTier?: boolean
  /** The board is being edited (see the header): the widgets get their caps and the divider is live. */
  edit?: BoardEditApi | null
  /** The head has its divider's box (see the header). */
  divider?: boolean
  /** Tempo's live drag outside edit mode (see the header's one exception): the divider's box is a divider while the
   *  board is not being edited, and the height it asks for on release goes here. Absent: the box does nothing. */
  onHeadFill?: (tier: BoardTier, em: number | null) => void
}) {
  const { ref, win: own } = useBoardWindow<HTMLDivElement>()
  const win = useHeldWindow(own, windowTier)
  const safe = useSafeBoard(board, catalog, frame, factory)
  const resolved = useMemo(() => resolveLayout(safe?.head ?? {}, win, sizingOf(catalog), HEAD_FILL_ROW), [safe, win, catalog])
  const tier = resolved.tier
  const em = safe ? headFillEm(safe, tier) : 0
  const cap = headFillCap(tier, frame)
  const room = useHeadRoom(ref, headYields(frame), resolved.rowTemplate)
  const floor = useHeadFloor(ref, resolved.cells, resolved.rowTemplate)
  const region = useRegionEdit(edit, 'head', resolved, win, catalog)
  // The head never closes up (see the header); an empty panel in it still gets its cap's room in edit mode.
  const { empty, reporter } = useEmptyItems()
  if (!safe?.head || resolved.cells.length === 0) return null
  // A head that yields is drawn at the room the frame leaves it where its stored height is more (the sheet's clamp
  // still holds it to its 5em floor and its cap); the stored height is the operator's and is never written back, so
  // a taller window gives it back.
  const drawnEm = room == null ? em : Math.min(em, Math.round((room / win.fontPx) * 100) / 100)
  const style = { ...gridStyle(resolved), '--board-head-fill': `${drawnEm}em`, '--board-head-fill-cap': String(cap), ...(floor != null ? { '--board-head-floor': `${floor}px` } : {}) } as CSSProperties
  const fills = resolved.rowTemplate.includes(HEAD_FILL_ROW)
  return (
    <>
      <div className="board-head" ref={ref} role="group" aria-label={t('board.head.aria')} data-board-cols={resolved.cols} data-edit-tier={region?.at.tier} style={style}>
        <Cells resolved={resolved} safe={safe} renderWidget={renderWidget} tabLabel={tabLabel} edit={region} empty={empty} reporter={reporter} />
        {/* A panel's handles, in edit mode only: the head changes in no other state (see the header). */}
        {region && edit ? <BoardHandles region={ref} gestures={edit} at={region.at} active={selectedIn(resolved, edit.selected)} /> : null}
      </div>
      {divider && fills && tier ? (
        edit && !edit.paused ? (
          <HeadSeam head={ref} em={em} cap={cap} fontPx={win.fontPx} room={room} floor={floor} onCommit={(v) => edit.headFill(tier, v)} />
        ) : onHeadFill && !edit ? (
          // Tempo's waterfall drag, live outside edit mode (see the header): the same divider, its height the window's.
          <HeadSeam head={ref} em={em} cap={cap} fontPx={win.fontPx} room={room} floor={floor} onCommit={(v) => onHeadFill(tier, v)} />
        ) : (
          // The divider's own box, doing nothing (see the header): the strip under it stands where it does in edit mode.
          <div className="pane-splitter horizontal board-head-seam" aria-hidden="true" data-rest="" style={{ cursor: 'default', pointerEvents: 'none' }} />
        )
      ) : null}
    </>
  )
}

/** The window's effective height in CSS px (`--vh-eff`, the zoom-aware height the app publishes). */
function vhEff(): number {
  const v = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--vh-eff'))
  return Number.isFinite(v) && v > 0 ? v : window.innerHeight
}

/** `headRoom` for a head that yields, measured whenever the head, the canvas under it or the frame resizes; null for a
 *  head that does not yield, or where nothing lays out. The row and the canvas are read from computed values, the
 *  frame's overflow from its scroll and client heights. Drawn at the room, the room reads the same (see `headRoom`),
 *  and a change under half a pixel is not taken, so the observer settles. */
function useHeadRoom(head: RefObject<HTMLDivElement>, yields: boolean, rows: string): number | null {
  const [room, setRoom] = useState<number | null>(null)
  useLayoutEffect(() => {
    const h = head.current
    const frame = h?.parentElement
    const canvas = frame?.querySelector<HTMLElement>(':scope > .board-canvas')
    if (!yields || !h || !frame || !canvas) {
      setRoom(null)
      return
    }
    const fill = rows.split(' ').map((r, i) => (r === HEAD_FILL_ROW ? i : -1)).filter((i) => i >= 0)
    const read = () => {
      const tracks = getComputedStyle(h).gridTemplateRows.split(' ').map(parseFloat)
      const c = getComputedStyle(canvas)
      const next = headRoom({
        drawn: fill.length > 0 ? tracks[fill[0]] : NaN,
        spare: parseFloat(c.height) - (parseFloat(c.minHeight) || 0),
        overflow: frame.scrollHeight - frame.clientHeight,
        fills: fill.length,
      })
      setRoom((r) => (r != null && next != null && Math.abs(r - next) < 0.5 ? r : next))
    }
    read()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(read)
    ro.observe(h)
    ro.observe(canvas)
    ro.observe(frame)
    return () => ro.disconnect()
  }, [head, yields, rows])
  return room
}

/** THE PICTURE'S FLOOR: a head widget's picture (the waterfall's, under its header) is never under this many layout px. */
export const HEAD_PICTURE_MIN_PX = 40

/** THE HEAD ROW'S MEASURED FLOOR, in layout px (cockpit-panes.css `.board-head`, `--board-head-floor`): the least fill
 *  row height that leaves every picture in it `HEAD_PICTURE_MIN_PX`. The old RTTY cockpit's waterfall row had this
 *  floor (styles.css `.rtty-wf-row`: its header's measured height and 40 px); the fill row is a stored em clamped to
 *  the window, and at sm, where the app hides the divider and the waterfall's header wraps to two lines, the factory
 *  6em left an 11.5 px picture (the operator's ruling: never a waterfall with no picture). A widget marks its picture
 *  `data-board-picture`; what of its cell is not picture (the header, the box's border) is the row's height less the
 *  room from the picture's top to its parent's content foot, so the floor is that and 40 px. Linear in the row's
 *  height, so the same at whatever height the row is drawn: written, it reads back the same, and the observer settles
 *  (a change under half a pixel is not taken). A cell spanning a row that is not a fill row, or none, is not read;
 *  one spanning k fill rows asks each for a k-th. Null where there is no picture or nothing lays out. */
function useHeadFloor(head: RefObject<HTMLDivElement>, cells: ResolvedCell[], rows: string): number | null {
  const [floor, setFloor] = useState<number | null>(null)
  useLayoutEffect(() => {
    const h = head.current
    if (!h) return
    const tracks = rows.split(' ')
    // Only a cell whose every row is a fill row: its height is k rows and the gaps between them.
    const spans = new Map(cells.map((c) => [c.key, tracks.slice(c.y, c.y + c.h).every((r) => r === HEAD_FILL_ROW) ? c.h : 0]))
    const pictures = () => [...h.querySelectorAll<HTMLElement>(':scope > .board-cell [data-board-picture]')].filter((p) => p.closest<HTMLElement>('.board-widget')?.style.display !== 'none')
    const read = () => {
      let need: number | null = null
      for (const pic of pictures()) {
        const cell = pic.closest<HTMLElement>('.board-cell')
        const wrap = pic.parentElement
        const k = (cell && spans.get(cell.dataset.cell ?? '')) || 0
        if (!cell || !wrap || k === 0 || cell.offsetHeight === 0) continue
        const r = cell.getBoundingClientRect()
        const zoom = (cell as HTMLElement & { currentCSSZoom?: number }).currentCSSZoom
        const z = typeof zoom === 'number' && zoom > 0 ? zoom : r.height / cell.offsetHeight
        const w = getComputedStyle(wrap)
        const room = (wrap.getBoundingClientRect().bottom - pic.getBoundingClientRect().top) / z - (parseFloat(w.borderBottomWidth) || 0) - (parseFloat(w.paddingBottom) || 0)
        const gap = parseFloat(getComputedStyle(h).rowGap) || 0
        const row = (r.height / z - (k - 1) * gap) / k
        need = Math.max(need ?? 0, row + (HEAD_PICTURE_MIN_PX - room) / k)
      }
      const next = need == null ? null : Math.ceil(need * 100) / 100
      setFloor((f) => (f != null && next != null && Math.abs(f - next) < 0.5 ? f : next))
    }
    read()
    // A picture can land after the head mounted (a digital cockpit hands its panes in on a later render, into the same
    // cells): the head's subtree changing is read again, and a new picture observed.
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(read)
    const seen = new Set<HTMLElement>()
    const watch = () => {
      let added = false
      for (const pic of pictures()) if (!seen.has(pic)) (seen.add(pic), ro?.observe(pic), (added = true))
      return added
    }
    ro?.observe(h)
    watch()
    // Only a NEW picture is read (a ResizeObserver reads what it starts observing): the waterfall's own tags and
    // markers change its subtree all the time, and a layout read on each would cost every frame.
    const mo = typeof MutationObserver === 'undefined' ? null : new MutationObserver(() => {
      if (watch() && !ro) read()
    })
    mo?.observe(h, { childList: true, subtree: true })
    return () => {
      ro?.disconnect()
      mo?.disconnect()
    }
  }, [head, cells, rows])
  return floor
}

/** The divider under the head, in edit mode: the head's fill height, in px on screen, asked for in em on release.
 *  WHILE IT IS DRAGGED IT FOLLOWS THE POINTER AS A PREVIEW AND NOTHING ELSE MOVES: the divider itself is shifted by a
 *  transform, which changes no layout, so the head and the transmit strip under it stand still until the drop and
 *  move once. The divider is under the strip in the frame's stacking (cockpit-panes.css), so dragged down it passes
 *  behind the strip and covers nothing of it. Esc cancels a drag in flight (and still halts): the preview goes back
 *  and the release after it asks for nothing. */
function HeadSeam({ head, em, cap, fontPx, room, floor, onCommit }: { head: RefObject<HTMLDivElement>; em: number; cap: number; fontPx: number; room: number | null; floor: number | null; onCommit: (em: number | null) => void }) {
  const { min, max, value } = headFillRange({ em, fontPx, cap, vh: vhEff(), room, floor })
  // The divider's own element: the head's next sibling in the frame.
  const seam = () => head.current?.nextElementSibling as HTMLElement | null | undefined
  // The timer that takes a preview off where a drop changed nothing: one at a time, and none left over a new drag.
  const settle = useRef<ReturnType<typeof setTimeout> | null>(null)
  const preview = (px: number | null) => {
    if (settle.current != null) clearTimeout(settle.current)
    settle.current = null
    const el = seam()
    if (!el) return
    if (px == null) el.style.removeProperty('transform')
    else el.style.setProperty('transform', `translateY(${Math.round((px - value) * 100) / 100}px)`)
  }
  // A preview left by a drop is taken off as the new height lands (with it, before the paint, so the divider does not
  // jump back and forth), never by a render in between: the screen draws again many times during a drag.
  useLayoutEffect(() => preview(null), [value])
  useEffect(() => () => void (settle.current != null && clearTimeout(settle.current)), [])
  return (
    <PaneSeam
      axis="y"
      className="horizontal board-head-seam"
      value={value}
      min={min}
      max={max}
      grows={1}
      onPaint={preview}
      onCommit={(px: number) => {
        onCommit(Math.round((px / fontPx) * 100) / 100)
        // Where the height did not change (refused on the air, or already there) nothing lands: the preview goes back.
        settle.current = setTimeout(() => preview(null), 80)
      }}
      onReset={() => onCommit(null)}
      onCancel={() => preview(null)}
      escCancels
      label={t('board.head.seam.label')}
    />
  )
}
