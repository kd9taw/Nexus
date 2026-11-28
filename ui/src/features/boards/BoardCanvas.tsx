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
//   · EDIT MODE ADDS A CAP TO EACH WIDGET FRAME AND REMOUNTS NOTHING (`edit`, features/boards/BoardEditLayer): the
//     cap is one more child after the widget, so the widget is the same element in the same place in both states.
//   · THE HEAD'S HEIGHT CHANGES ONLY IN EDIT MODE, ON THE DROP, AND NEVER ON THE AIR. The divider under the head is
//     a divider only while the board is being edited and nothing is paused; at every other time the same box
//     stands there and does nothing, so the transmit strip is at the same place in both states. A drag moves
//     the divider alone, as a preview: the height is asked for once, on release, and the owner of edit mode
//     decides (boardEditMode).
import { useEffect, useLayoutEffect, useMemo, useRef, type CSSProperties, type KeyboardEvent, type ReactNode, type RefObject } from 'react'
import { t } from '../../i18n'
import { CockpitPaneFrame, paneRoleStyle } from '../../components/panes/CockpitPaneFrame'
import { HEAD_FILL_ROW, cellStyle, gridStyle, itemPaneRole, resolveLayout, type BoardTier, type BoardWindow, type ResolvedCell, type ResolvedItem } from './boardGrid'
import { HEAD_FILL_MIN_EM, coerceBoard, headFillEm, sizingOf, type Board, type BoardCatalog, type BoardSettings, settingsOf } from './boardSchema'
import { PaneSeam } from '../../components/PaneSeam'
import type { FrameId } from './frames'
import { useBoardWindow } from './useBoardWindow'
import { useShownTab } from './boardTabs'
import { BoardEditCap, BoardEditGuide, type RegionEdit } from './BoardEditLayer'
import type { BoardEditApi } from './boardEditMode'
import { BoardPalette } from './BoardPalette'
import { BoardDividers } from './BoardDividers'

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

/** Where the screen's own table stands in the canvas's stacking order while the board is edited: above every layer the
 *  editor draws there (cockpit-panes.css, THE EDIT LAYER: the guide, the dividers, the ghost, the palette). The canvas
 *  is a stacking context of its own, so this lifts the table over the editor and over nothing outside the canvas. A
 *  test holds it above the sheet's highest layer (boardSheet.test). */
export const ABOVE_THE_EDITOR = 4

/** THE PALETTE BESIDE THE BOARD, on a screen with a table of its own. The table stands above the palette's drawer
 *  (above), so a drawer over the board would lie UNDER the table wherever the two met, out of reach. There the board
 *  gives way instead: while the palette is open the canvas has one more column track at its right, this wide, that no
 *  cell stands in, and the palette is told to be exactly as wide (`--board-palette-width`, cockpit-panes.css). Never
 *  more than half the canvas, so the table keeps at least the other half.
 *  KNOWN: a divider dragged meanwhile snaps by the 24 units of the WHOLE canvas, the palette's column included, so its
 *  steps are coarser than the columns it moves until the palette is shut. The widths it leaves are still whole units
 *  of the board, and nothing is clipped; adding and resizing are seldom done at once. */
export const PALETTE_BESIDE = 'min(22em, 50%)'

/** Every cell of a resolved region, each a stack of widget frames (a tabbed cell under its tab list). */
function Cells({ resolved, safe, renderWidget, tabLabel, edit }: { resolved: ReturnType<typeof resolveLayout>; safe: Board | null; renderWidget: (ctx: BoardItemContext) => ReactNode; tabLabel: (item: ResolvedItem) => ReactNode; edit?: RegionEdit | null }) {
  return (
    <>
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
            // The screen's own table, while the board is edited, stands above everything the editor draws over the
            // canvas (the guide's lines, the dividers, a drag's ghost and the palette's drawer, the highest of them): it
            // has no cap, what is in it stays live, and nothing may lie over it (inline for the same reason as `display`).
            style={panel && !panel.shown ? { ...itemStyle(item), display: 'none' } : edit?.fixed(item.widget) ? { ...itemStyle(item), zIndex: ABOVE_THE_EDITOR } : itemStyle(item)}
            {...(panel ? { id: panel.id, role: 'tabpanel', 'aria-labelledby': panel.tab, hidden: !panel.shown } : {})}
          >
            {renderWidget({ item, cell, settings: settingsOf(safe, item.key) })}
            {/* The screen's own table gets no cap: it does not move, and what is in it stays live (boardSchema `fixed`). */}
            {edit && !edit.fixed(item.widget) ? <BoardEditCap item={item} cell={cell} edit={edit} /> : null}
          </div>
        )
        return (
          <div className="board-cell" key={cell.key} data-cell={cell.key} data-rigid={cell.rigid || undefined} data-tabs={cell.tabs || undefined} style={cellStyle(cell)}>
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
    const canvas = region === 'canvas' && win.width != null ? { widthPx: win.width, fontPx: win.fontPx } : undefined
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
}: {
  /** The board is being edited (features/boards/boardEditMode): each widget gets its cap, the canvas its guide. */
  edit?: BoardEditApi | null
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
  const resolved = useMemo(() => resolveLayout(safe?.layouts ?? {}, win, sizing), [safe, win, sizing])
  useEffect(() => {
    onTier?.(resolved.tier)
  }, [onTier, resolved.tier])
  const arranging = edit?.arranging
  useEffect(() => {
    arranging?.(resolved.tier)
  }, [arranging, resolved.tier])
  const region = useRegionEdit(edit, 'canvas', resolved, win, catalog)
  // The open palette stands beside a board that holds its screen's own table, never over it (PALETTE_BESIDE).
  const beside = edit?.palette.open === true && region != null && resolved.cells.some((c) => c.items.some((i) => region.fixed(i.widget)))
  const style = beside ? ({ ...gridStyle(resolved), '--board-cols': `${resolved.colTemplate} ${PALETTE_BESIDE}`, '--board-palette-width': PALETTE_BESIDE } as CSSProperties) : gridStyle(resolved)
  return (
    <div className="board-canvas" ref={ref} role="group" aria-label={safe?.name || undefined} data-board={safe?.id} data-board-cols={resolved.cols} data-edit-tier={region?.at.tier} style={style}>
      <Cells resolved={resolved} safe={safe} renderWidget={renderWidget} tabLabel={tabLabel} edit={region} />
      {/* The guide's 24 units are the canvas's whole width, which the columns are not while the palette stands beside them. */}
      {region && !beside ? <BoardEditGuide /> : null}
      {region && edit && !edit.paused ? <BoardDividers canvas={ref} edit={edit} at={region.at} resolved={resolved} sizing={sizing} /> : null}
      {edit?.palette.open ? <BoardPalette palette={edit.palette} unitEm={win.width != null && win.fontPx > 0 ? win.width / 24 / win.fontPx : null} /> : null}
    </div>
  )
}

/** The head's fill height's window cap, a share of the window's height: tighter on a narrow frame. */
export function headFillCap(tier: BoardTier | null): number {
  return tier === 'xs' || tier === 'sm' ? 0.22 : 0.3
}

/**
 * AN OPERATING FRAME'S HEAD — the board's second region, above the transmit strip: the radio line,
 * the waterfall, a scope. The same engine and the same boxes as the canvas, with two differences:
 * it is its own height (cockpit-panes.css `.board-head`, `flex: 0 0 auto`), and every sharing row is
 * one height for the whole head, the board's fill height for this tier (`headFillEm`), clamped by
 * the sheet against the window on every resize. An empty head draws nothing, so the strip stands
 * at the top of the frame. NOTHING IN IT IS DRAWN BY STATE: its height must not move with the radio
 * or a contact, because Stop TX stands right under it; a widget in the head keeps its height fixed
 * for a given width.
 *
 * Its divider is the frame's seam under the head (see the header: live in edit mode only, applied on the drop).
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
}) {
  const { ref, win: own } = useBoardWindow<HTMLDivElement>()
  const win = useHeldWindow(own, windowTier)
  const safe = useSafeBoard(board, catalog, frame, factory)
  const resolved = useMemo(() => resolveLayout(safe?.head ?? {}, win, sizingOf(catalog), HEAD_FILL_ROW), [safe, win, catalog])
  const tier = resolved.tier
  const em = safe ? headFillEm(safe, tier) : 0
  const cap = headFillCap(tier)
  const region = useRegionEdit(edit, 'head', resolved, win, catalog)
  if (!safe?.head || resolved.cells.length === 0) return null
  const style = { ...gridStyle(resolved), '--board-head-fill': `${em}em`, '--board-head-fill-cap': String(cap) } as CSSProperties
  const fills = resolved.rowTemplate.includes(HEAD_FILL_ROW)
  return (
    <>
      <div className="board-head" ref={ref} role="group" aria-label={t('board.head.aria')} data-board-cols={resolved.cols} data-edit-tier={region?.at.tier} style={style}>
        <Cells resolved={resolved} safe={safe} renderWidget={renderWidget} tabLabel={tabLabel} edit={region} />
      </div>
      {divider && fills && tier ? (
        edit && !edit.paused ? (
          <HeadSeam head={ref} em={em} cap={cap} fontPx={win.fontPx} onCommit={(v) => edit.headFill(tier, v)} />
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

/** The divider under the head, in edit mode: the head's fill height, in px on screen, asked for in em on release.
 *  WHILE IT IS DRAGGED IT FOLLOWS THE POINTER AS A PREVIEW AND NOTHING ELSE MOVES: the divider itself is shifted by a
 *  transform, which changes no layout, so the head and the transmit strip under it stand still until the drop and
 *  move once. The divider is under the strip in the frame's stacking (cockpit-panes.css), so dragged down it passes
 *  behind the strip and covers nothing of it. Esc cancels a drag in flight (and still halts): the preview goes back
 *  and the release after it asks for nothing. */
function HeadSeam({ head, em, cap, fontPx, onCommit }: { head: RefObject<HTMLDivElement>; em: number; cap: number; fontPx: number; onCommit: (em: number | null) => void }) {
  const min = HEAD_FILL_MIN_EM * fontPx
  const max = Math.max(min, cap * vhEff())
  const value = Math.min(max, Math.max(min, em * fontPx))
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
