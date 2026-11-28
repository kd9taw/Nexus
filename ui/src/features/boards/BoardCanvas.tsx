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
import { useEffect, useLayoutEffect, useMemo, useState, type CSSProperties, type KeyboardEvent, type ReactNode, type RefObject } from 'react'
import { t } from '../../i18n'
import { CockpitPaneFrame, paneRoleStyle } from '../../components/panes/CockpitPaneFrame'
import { HEAD_FILL_ROW, cellStyle, gridStyle, itemPaneRole, resolveLayout, type BoardTier, type BoardWindow, type ResolvedCell, type ResolvedItem } from './boardGrid'
import { HEAD_FILL_MAX_EM, HEAD_FILL_MIN_EM, coerceBoard, headFillEm, sizingOf, type Board, type BoardCatalog, type BoardSettings } from './boardSchema'
import { PaneSeam } from '../../components/PaneSeam'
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

/** One cell's stack: for a tabbed cell the tab list, then every widget of its stack, the one not shown hidden;
 *  for a stack, its widgets. ONE component and one tree for both shapes, the tab list's place held empty in a
 *  stack, so a tier switch between a tabbed cell and a stack of the same widgets keeps every widget mounted. */
function CellStack({
  boardId,
  cell,
  label,
  children,
}: {
  boardId: string
  cell: ResolvedCell
  label: (item: ResolvedItem) => ReactNode
  children: (item: ResolvedItem, panel?: { id: string; tab: string; shown: boolean }) => ReactNode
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

/** Every cell of a resolved region, each a stack of widget frames (a tabbed cell under its tab list). */
function Cells({ resolved, safe, renderWidget, tabLabel }: { resolved: ReturnType<typeof resolveLayout>; safe: Board | null; renderWidget: (ctx: BoardItemContext) => ReactNode; tabLabel: (item: ResolvedItem) => ReactNode }) {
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
            style={panel && !panel.shown ? { ...itemStyle(item), display: 'none' } : itemStyle(item)}
            {...(panel ? { id: panel.id, role: 'tabpanel', 'aria-labelledby': panel.tab, hidden: !panel.shown } : {})}
          >
            {renderWidget({ item, cell, settings: safe?.settings?.[item.key] })}
          </div>
        )
        return (
          <div className="board-cell" key={cell.key} data-cell={cell.key} data-rigid={cell.rigid || undefined} data-tabs={cell.tabs || undefined} style={cellStyle(cell)}>
            <CellStack boardId={safe?.id ?? ''} cell={cell} label={tabLabel}>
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
  /** Told the width class whose layout the canvas draws, whenever it changes: a host whose menu says what stands
   *  on the board at the width on screen reads it here. */
  onTier?: (tier: BoardTier | null) => void
  /** Hold the layout to the window's width class (see `BoardWindow.hold`). */
  windowTier?: boolean
}) {
  const { ref, win: own } = useBoardWindow<HTMLDivElement>()
  const win = useHeldWindow(own, windowTier)
  const safe = useSafeBoard(board, catalog, frame, factory)
  const resolved = useMemo(() => resolveLayout(safe?.layouts ?? {}, win, sizingOf(catalog)), [safe, win, catalog])
  useEffect(() => {
    onTier?.(resolved.tier)
  }, [onTier, resolved.tier])
  return (
    <div className="board-canvas" ref={ref} role="group" aria-label={safe?.name || undefined} data-board={safe?.id} data-board-cols={resolved.cols} style={gridStyle(resolved)}>
      <Cells resolved={resolved} safe={safe} renderWidget={renderWidget} tabLabel={tabLabel} />
    </div>
  )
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

/** The head divider's range and where it stands, in CSS px: at least the 5em floor; at most the cap's share of the
 *  window (and the gate's own em bound, so a drag never paints what its release cannot store) and, for a head that
 *  yields, the ROOM the layout honours (`room`, `headRoom`; null where nothing is
 *  measured), so the divider stops where the canvas's floor does and a
 *  stored height past that is announced where it is drawn. The floor wins a disagreement, as the sheet's clamp does. */
export function headFillRange({ em, fontPx, cap, vh, room }: { em: number; fontPx: number; cap: number; vh: number; room: number | null }): { min: number; max: number; value: number } {
  const min = HEAD_FILL_MIN_EM * fontPx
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
 * Its divider (`onHeadFill`) is the frame's seam under the head: it drags the fill height, writes it
 * live as `--board-head-fill`, and hands the host the em to store for this tier (null: the factory
 * value back). Without `onHeadFill`, or with no sharing row, there is no divider.
 */
export function BoardHead({
  frame,
  board,
  factory = false,
  catalog,
  renderWidget,
  tabLabel = defaultTabLabel,
  onHeadFill,
  windowTier = false,
}: {
  frame: FrameId
  board: Board
  factory?: boolean
  catalog: BoardCatalog
  renderWidget: (ctx: BoardItemContext) => ReactNode
  tabLabel?: (item: ResolvedItem) => ReactNode
  onHeadFill?: (tier: BoardTier, em: number | null) => void
  windowTier?: boolean
}) {
  const { ref, win: own } = useBoardWindow<HTMLDivElement>()
  const win = useHeldWindow(own, windowTier)
  const safe = useSafeBoard(board, catalog, frame, factory)
  const resolved = useMemo(() => resolveLayout(safe?.head ?? {}, win, sizingOf(catalog), HEAD_FILL_ROW), [safe, win, catalog])
  const tier = resolved.tier
  const em = safe ? headFillEm(safe, tier) : 0
  const cap = headFillCap(tier, frame)
  const room = useHeadRoom(ref, headYields(frame), resolved.rowTemplate)
  if (!safe?.head || resolved.cells.length === 0) return null
  // A head that yields is drawn at the room the frame leaves it where its stored height is more (the sheet's clamp
  // still holds it to its 5em floor and its cap); the stored height is the operator's and is never written back, so
  // a taller window gives it back.
  const drawnEm = room == null ? em : Math.min(em, Math.round((room / win.fontPx) * 100) / 100)
  const style = { ...gridStyle(resolved), '--board-head-fill': `${drawnEm}em`, '--board-head-fill-cap': String(cap) } as CSSProperties
  const fills = resolved.rowTemplate.includes(HEAD_FILL_ROW)
  return (
    <>
      <div className="board-head" ref={ref} role="group" aria-label={t('board.head.aria')} data-board-cols={resolved.cols} style={style}>
        <Cells resolved={resolved} safe={safe} renderWidget={renderWidget} tabLabel={tabLabel} />
      </div>
      {onHeadFill && fills && tier ? <HeadSeam head={ref} em={em} cap={cap} fontPx={win.fontPx} room={room} onCommit={(v) => onHeadFill(tier, v)} /> : null}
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

/** The divider under the head: the head's fill height, in px on screen, stored in em. */
function HeadSeam({ head, em, cap, fontPx, room, onCommit }: { head: RefObject<HTMLDivElement>; em: number; cap: number; fontPx: number; room: number | null; onCommit: (em: number | null) => void }) {
  const { min, max, value } = headFillRange({ em, fontPx, cap, vh: vhEff(), room })
  const paint = (px: number) => head.current?.style.setProperty('--board-head-fill', `${Math.round((px / fontPx) * 100) / 100}em`)
  return (
    <PaneSeam
      axis="y"
      className="horizontal board-head-seam"
      value={value}
      min={min}
      max={max}
      grows={1}
      onPaint={paint}
      onCommit={(px: number) => onCommit(Math.round((px / fontPx) * 100) / 100)}
      onReset={() => onCommit(null)}
      onCancel={() => paint(value)}
      label={t('board.head.seam.label')}
    />
  )
}
