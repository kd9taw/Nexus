// THE BOARD GRID — the pure half of the snap-grid engine. A board's canvas is a grid of column and
// row TRACKS; a widget stands in a CELL, a rectangle of whole tracks. Everything here is arithmetic
// on that record, so every rule is unit-tested without React and without a browser.
//
// WHAT THIS MODULE GUARANTEES
//   · A LAYOUT IS ALWAYS VALID. `normalizeLayout` takes any cells and returns a layout in which
//     every cell lies inside the grid, no two cells overlap, there is no empty column or row, a
//     strip is one row tall, and the cells stand in reading order. It is idempotent, so a layout
//     written back and read again is the layout that was written.
//   · THE TWO SIZING ROLES ARE THE PANE FRAME'S (components/panes/CockpitPaneFrame). A widget is
//     `content` (a strip: exactly its own height, it cannot use surplus) or `fill` (a feed: it
//     shares the surplus). The role is the WIDGET'S, read from the catalogue, never stored in a
//     board, so a board cannot turn a strip into a grower. Here the roles decide the ROW TRACKS:
//     a row that holds a strip is content height (`max-content`), every other row shares the
//     canvas's surplus by weight (`minmax(floor, <w>fr)`), and a feed always reaches at least one
//     sharing row (`rowKinds`). Weights live on the TRACKS, so a divider between two tracks writes two
//     numbers, the way a divider between two panes does (features/panelState `seamShares`).
//   · THE WINDOW CLAMPS THE LAYOUT, AND THE RECORD IS NEVER REWRITTEN FOR IT. `resolveLayout`
//     picks the layout authored for the window's tier (or the nearest one), then merges column
//     tracks until every cell is at least its widget's useful minimum width on this window. The
//     stored board is untouched: a bigger window gets the wider layout back.
//   · A REFLOW NEVER CHANGES A CELL'S PARENT. The grid is flat (every cell is a child of the
//     canvas), so going from three columns to one moves boxes and remounts nothing.
//
// The numbers a browser needs come out as two track templates and one placement per cell
// (`gridStyle`, `cellStyle`): custom properties the flat structural sheet reads
// (cockpit-panes.css, THE BOARD GRID). No size is declared by a widget and none lives in a board.
//
// WHY A STRIP'S ROW IS `max-content` AND NOT `auto` (measured in Chrome, not assumed). A cell is a
// scroller, and an `auto` track takes a scroller's MINIMUM as its base, which is zero: on a canvas
// too short for its rows the strips' rows were squeezed under their content and the strips painted
// over the feeds beneath them. A `max-content` track's base is the content's own height whatever
// the item's overflow is, so a strip's row is rigid, and the deficit goes where it belongs: to the
// canvas's scrollbar.
import type { CSSProperties } from 'react'
import type { ViewportClass } from '../../useViewport'
import { MIN_SHARE } from '../panelState'

/** The tiers a board may carry a layout for: the size classes `useViewport` publishes. */
export type BoardTier = ViewportClass
/** Narrowest first. */
export const BOARD_TIERS: readonly BoardTier[] = ['xs', 'sm', 'md', 'lg', 'xl']

export type WidgetRole = 'content' | 'fill'

/** The most column tracks a layout may have. */
export const MAX_COLS = 12
/** The most cells a layout may hold. */
export const MAX_CELLS = 48
/** The tallest a feed's cell may be, in row tracks. */
export const MAX_SPAN = 12
/** A track's weight range. The floor is the dividers' own (a pane's share never goes under it); the
 *  ceiling keeps one track from starving the rest. */
export const TRACK_WEIGHT_MIN = MIN_SHARE
export const TRACK_WEIGHT_MAX = 8
/** A cell's useful minimum width where its widget names none, in the canvas's em: the pane
 *  region's own feed-column floor (cockpit-panes.css, three columns). */
export const CELL_MIN_EM = 16
/** The gap between cells in CSS px. The sheet's `--board-gap` is the same number; the engine needs
 *  it to say how wide a cell is on a given window. */
export const BOARD_GAP_PX = 6

/** One widget's place: `x`,`y` its first column and row track (0-based), `w`,`h` how many it spans. */
export interface BoardCell {
  /** The cell's name in its layout: unique there, stable across tiers, the React key. */
  key: string
  /** The widget's catalogue id. */
  widget: string
  x: number
  y: number
  w: number
  h: number
}

export interface BoardLayout {
  /** How many column tracks. */
  cols: number
  /** In reading order: by row, then by column. */
  cells: BoardCell[]
  /** Each column track's share of the width; absent, or a track absent, is 1. */
  colWeights?: number[]
  /** Each sharing row track's share of the surplus height; absent is 1. A content-height row
   *  ignores its entry. */
  rowWeights?: number[]
}

/** A widget's role and useful minimum width, as the engine needs them. */
export interface CellSizing {
  role: WidgetRole
  /** Em. Absent is CELL_MIN_EM. */
  minWidthEm?: number
}
export type SizingOf = (widget: string) => CellSizing

const int = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Math.round(v)))

/** A track weight from any input, or null for one no writer could have produced. */
export function trackWeight(v: unknown): number | null {
  if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) return null
  return Math.min(TRACK_WEIGHT_MAX, Math.max(TRACK_WEIGHT_MIN, v))
}

function weights(raw: readonly unknown[] | undefined, n: number): number[] | undefined {
  if (!raw) return undefined
  const out: number[] = []
  for (let i = 0; i < n; i++) out.push(trackWeight(raw[i]) ?? 1)
  return out.some((w) => w !== 1) ? out : undefined
}

const overlaps = (a: BoardCell, b: BoardCell) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h

const readingOrder = (a: BoardCell, b: BoardCell) => a.y - b.y || a.x - b.x

/** How many row tracks a layout has. */
export function rowCount(layout: BoardLayout): number {
  return layout.cells.reduce((n, c) => Math.max(n, c.y + c.h), 0)
}

/** One pass: clamp every cell into the grid, let each rise until something stops it (so nothing
 *  overlaps and no row is empty), drop the column tracks nothing stands in. */
function settle(layout: BoardLayout, sizing: SizingOf): BoardLayout {
  const cols = int(layout.cols, 1, MAX_COLS)
  const wanted = layout.cells.slice(0, MAX_CELLS).map((c, i) => {
    const w = int(c.w, 1, cols)
    return {
      i,
      cell: {
        key: c.key,
        widget: c.widget,
        x: int(c.x, 0, cols - w),
        y: int(c.y, 0, MAX_CELLS * MAX_SPAN),
        w,
        // A strip is one row: it cannot use a second.
        h: sizing(c.widget).role === 'content' ? 1 : int(c.h, 1, MAX_SPAN),
      },
    }
  })
  wanted.sort((a, b) => readingOrder(a.cell, b.cell) || a.i - b.i)
  const placed: BoardCell[] = []
  for (const { cell } of wanted) {
    let y = 0
    // Rise to the lowest row where it fits. The stored `y` only orders the cells.
    while (placed.some((p) => overlaps({ ...cell, y }, p))) y++
    placed.push({ ...cell, y })
  }
  const used: boolean[] = Array.from({ length: cols }, () => false)
  for (const c of placed) for (let x = c.x; x < c.x + c.w; x++) used[x] = true
  const kept = used.flatMap((u, x) => (u ? [x] : []))
  const remap = new Map(kept.map((x, i) => [x, i]))
  const cells = placed.map((c) => ({ ...c, x: remap.get(c.x)! })).sort(readingOrder)
  const out: BoardLayout = { cols: Math.max(1, kept.length), cells }
  const colW = weights(layout.colWeights && kept.map((x) => layout.colWeights![x]), out.cols)
  if (colW) out.colWeights = colW
  const rowW = weights(layout.rowWeights, rowCount(out))
  if (rowW) out.rowWeights = rowW
  return out
}

/**
 * A valid layout from any cells (see the header): clamped, overlap-free, compact, in reading order,
 * weights in range. Idempotent. The cells' `key`s and `widget`s are the caller's to vouch for
 * (features/boards/boardSchema checks them against the catalogue first).
 */
export function normalizeLayout(layout: BoardLayout, sizing: SizingOf): BoardLayout {
  let cur = settle(layout, sizing)
  // Dropping a column can open room for a cell to rise, which can empty another column: settle
  // until nothing moves. Each pass only ever lowers a `y` or the column count, so it ends.
  for (let i = 0; i < MAX_CELLS; i++) {
    const next = settle(cur, sizing)
    if (JSON.stringify(next) === JSON.stringify(cur)) break
    cur = next
  }
  return cur
}

/**
 * Each row track's kind, and which cells are rigid.
 *   · A row that holds a strip is `auto` here, written `max-content`: content height, rigid.
 *   · Every other row is `fr`: it shares the canvas's surplus.
 *   · A feed must reach a sharing row, or it would be a grower with nothing to grow into. Where
 *     every row a feed stands in holds a strip, its LAST row shares, and the strips in that row
 *     stand in a cell of the row's height instead of their own.
 * A strip in such a row is RIGID: its row is at least its content, always (and exactly the tallest
 * strip in it). Every other cell is bounded by its tracks and scrolls inside itself.
 */
export function rowKinds(layout: BoardLayout, sizing: SizingOf): { kinds: Array<'auto' | 'fr'>; rigid: Set<string> } {
  const kinds: Array<'auto' | 'fr'> = Array.from({ length: rowCount(layout) }, () => 'fr')
  const isStrip = (c: BoardCell) => sizing(c.widget).role === 'content'
  for (const c of layout.cells) if (isStrip(c)) kinds[c.y] = 'auto'
  for (const c of layout.cells) {
    if (isStrip(c)) continue
    let shares = false
    for (let y = c.y; y < c.y + c.h; y++) shares ||= kinds[y] === 'fr'
    if (!shares) kinds[c.y + c.h - 1] = 'fr'
  }
  const rigid = new Set(layout.cells.filter((c) => isStrip(c) && kinds[c.y] === 'auto').map((c) => c.key))
  return { kinds, rigid }
}

/**
 * The column tracks whose LAST cell is a strip. A column that ends in a strip leaves whatever is
 * under it to no widget (the dead-space rule: every column ends in a feed). The engine lays such a
 * board out all the same; this is what a factory board's test, and later the editor, asks.
 */
export function columnsEndingInStrip(layout: BoardLayout, sizing: SizingOf): number[] {
  const out: number[] = []
  for (let x = 0; x < layout.cols; x++) {
    const inCol = layout.cells.filter((c) => c.x <= x && x < c.x + c.w)
    const last = inCol.reduce<BoardCell | null>((l, c) => (!l || c.y + c.h > l.y + l.h ? c : l), null)
    if (last && sizing(last.widget).role === 'content') out.push(x)
  }
  return out
}

/**
 * The same board on `n` column tracks, for a window that cannot hold all of them. Neighbouring
 * tracks merge (track `c` of `cols` goes to `floor(c·n/cols)`), and the cells that now share a
 * track stack in it: the left track's cells first, then the next track's, as a pane region's
 * columns do at its narrower tiers (features/panelPlace). A cell that spanned the whole board
 * keeps its place between what stood above and below it.
 */
export function reflowLayout(layout: BoardLayout, n: number, sizing: SizingOf): BoardLayout {
  const cols = layout.cols
  const to = int(n, 1, cols)
  if (to === cols) return layout
  const g = (c: number) => Math.floor((c * to) / cols)
  const fullAbove = (c: BoardCell) => layout.cells.filter((f) => f.w === cols && f.y < c.y).length
  const band = (c: BoardCell) => (c.w === cols ? 2 * fullAbove(c) + 1 : 2 * fullAbove(c))
  const moved = layout.cells
    .map((c) => ({ src: c, band: band(c), x: g(c.x), w: g(c.x + c.w - 1) - g(c.x) + 1 }))
    .sort((a, b) => a.band - b.band || a.x - b.x || a.src.x - b.src.x || a.src.y - b.src.y)
  const skyline: number[] = Array.from({ length: to }, () => 0)
  const cells: BoardCell[] = []
  for (const m of moved) {
    let y = 0
    for (let x = m.x; x < m.x + m.w; x++) y = Math.max(y, skyline[x])
    for (let x = m.x; x < m.x + m.w; x++) skyline[x] = y + m.src.h
    cells.push({ ...m.src, x: m.x, y, w: m.w })
  }
  // A merged track keeps the mean of the weights it was made of, so the proportions survive.
  const colWeights = Array.from({ length: to }, (_, t) => {
    const src = Array.from({ length: cols }, (_, c) => c).filter((c) => g(c) === t)
    return src.reduce((s, c) => s + (layout.colWeights?.[c] ?? 1), 0) / Math.max(1, src.length)
  })
  return normalizeLayout({ cols: to, cells, colWeights }, sizing)
}

/** The window a board is laid out for. */
export interface BoardWindow {
  /** The published size class, or null where none is published yet. */
  tier: BoardTier | null
  /** The canvas's width in effective CSS px, or null where it has not been measured: then nothing
   *  is merged, and the canvas's own scrolling is what keeps every cell reachable. */
  width: number | null
  /** The canvas's font size in CSS px (what an em is there). */
  fontPx: number
}

/** A cell's width in CSS px on a canvas `width` px wide. */
function cellWidthPx(layout: BoardLayout, cell: BoardCell, width: number): number {
  const w = (x: number) => layout.colWeights?.[x] ?? 1
  let total = 0
  for (let x = 0; x < layout.cols; x++) total += w(x)
  let own = 0
  for (let x = cell.x; x < cell.x + cell.w; x++) own += w(x)
  const tracks = Math.max(0, width - (layout.cols - 1) * BOARD_GAP_PX)
  return (tracks * own) / total + (cell.w - 1) * BOARD_GAP_PX
}

/** Whether every cell is at least its widget's useful minimum width on this canvas. */
export function layoutFits(layout: BoardLayout, width: number, fontPx: number, sizing: SizingOf): boolean {
  return layout.cells.every((c) => cellWidthPx(layout, c, width) + 0.5 >= (sizing(c.widget).minWidthEm ?? CELL_MIN_EM) * fontPx)
}

/** The layout a board carries for a tier: that tier's own; else the nearest NARROWER one (it fits
 *  as it is); else the nearest wider one (which `resolveLayout` then merges down). */
export function layoutForTier(layouts: Partial<Record<BoardTier, BoardLayout>>, tier: BoardTier | null): BoardLayout | null {
  const at = tier ? BOARD_TIERS.indexOf(tier) : BOARD_TIERS.length - 1
  for (let i = at; i >= 0; i--) if (layouts[BOARD_TIERS[i]]) return layouts[BOARD_TIERS[i]]!
  for (let i = at + 1; i < BOARD_TIERS.length; i++) if (layouts[BOARD_TIERS[i]]) return layouts[BOARD_TIERS[i]]!
  return null
}

/** One cell as it stands on this window. */
export interface ResolvedCell extends BoardCell {
  role: WidgetRole
  /** A strip in a content-height row: its cell is exactly its content (see `rowKinds`). */
  rigid: boolean
}

export interface ResolvedLayout {
  /** The valid layout this window shows: the authored one, or it merged down. Its weights are the
   *  ones a divider would move. */
  layout: BoardLayout
  cols: number
  rows: number
  cells: ResolvedCell[]
  /** `grid-template-columns` and `grid-template-rows` for the canvas. */
  colTemplate: string
  rowTemplate: string
  /** True where the window made the engine merge column tracks. */
  reflowed: boolean
}

const fr = (w: number) => `${Number(w.toFixed(4))}fr`

function templates(layout: BoardLayout, kinds: ReadonlyArray<'auto' | 'fr'>): { colTemplate: string; rowTemplate: string } {
  const n = layout.cols
  // The column floor YIELDS: the useful minimum, or the track's even share of the canvas where
  // that is less, so the tracks can never add up to more than the canvas.
  const floor = n === 1 ? '0' : `min(var(--board-col-min, 0px), calc((100% - ${n - 1} * var(--board-gap, 0px)) / ${n}))`
  const colTemplate = Array.from({ length: n }, (_, x) => `minmax(${floor}, ${fr(layout.colWeights?.[x] ?? 1)})`).join(' ')
  // A sharing row floors at the sheet's feed minimum. The canvas scrolls, so the floor is safe.
  const rowTemplate = kinds.map((k, y) => (k === 'auto' ? 'max-content' : `minmax(var(--board-row-min, 0px), ${fr(layout.rowWeights?.[y] ?? 1)})`)).join(' ')
  return { colTemplate, rowTemplate: rowTemplate || 'none' }
}

/**
 * A board's layout for THIS window (see the header). Total: any layouts and any window give a
 * layout whose every cell is inside its grid. With no layout at all it is the empty canvas.
 */
export function resolveLayout(layouts: Partial<Record<BoardTier, BoardLayout>>, win: BoardWindow, sizing: SizingOf): ResolvedLayout {
  const picked = layoutForTier(layouts, win.tier)
  let layout = normalizeLayout(picked ?? { cols: 1, cells: [] }, sizing)
  const authored = layout.cols
  if (win.width != null && win.width > 0 && win.fontPx > 0) {
    const source = layout
    let n = source.cols
    while (n > 1 && !layoutFits(layout, win.width, win.fontPx, sizing)) {
      n--
      layout = reflowLayout(source, n, sizing)
    }
  }
  const { kinds, rigid } = rowKinds(layout, sizing)
  return {
    layout,
    cols: layout.cols,
    rows: kinds.length,
    cells: layout.cells.map((c) => ({ ...c, role: sizing(c.widget).role, rigid: rigid.has(c.key) })),
    ...templates(layout, kinds),
    reflowed: layout.cols !== authored,
  }
}

/** The canvas's two track templates, as the custom properties the structural sheet reads. */
export function gridStyle(resolved: ResolvedLayout): CSSProperties {
  return { '--board-cols': resolved.colTemplate, '--board-rows': resolved.rowTemplate } as CSSProperties
}

/** One cell's placement, as the two custom properties the structural sheet reads, and nothing else:
 *  a cell carries no size. */
export function cellStyle(cell: ResolvedCell): CSSProperties {
  return {
    '--board-cell-col': `${cell.x + 1} / span ${cell.w}`,
    '--board-cell-row': `${cell.y + 1} / span ${cell.h}`,
  } as CSSProperties
}

/**
 * A layout from columns of stacked widgets, top to bottom: what a pane region's grouping is today
 * (features/panelPlace `placedColumns`), so a stored arrangement or a stock grouping can be put on
 * a board. Each widget takes one row and the last one in a column takes the rows that are left,
 * which is where a column's feed stands. `key` is each widget's id: a widget appears once.
 */
export function layoutFromColumns(columns: ReadonlyArray<readonly string[]>, sizing: SizingOf): BoardLayout {
  const stacks = columns.filter((c) => c.length > 0)
  const rows = stacks.reduce((n, c) => Math.max(n, c.length), 0)
  const cells: BoardCell[] = []
  stacks.forEach((stack, x) =>
    stack.forEach((widget, y) => {
      const last = y === stack.length - 1
      cells.push({ key: widget, widget, x, y, w: 1, h: last ? rows - y : 1 })
    }),
  )
  return normalizeLayout({ cols: Math.max(1, stacks.length), cells }, sizing)
}
