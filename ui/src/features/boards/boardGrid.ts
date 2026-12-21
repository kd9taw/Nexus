// THE BOARD GRID — the pure half of the snap-grid engine. A board's canvas is a grid of column and
// row TRACKS; a CELL is a rectangle of whole tracks, and it holds an ordered STACK of widgets, top
// to bottom. Everything here is arithmetic on that record, so every rule is unit-tested without
// React and without a browser.
//
// WHY A CELL IS A STACK. Every screen the boards replace is columns of independently stacked panes:
// a strip in one column has nothing to do with the strip beside it. A grid alone couples them, since
// two columns share their row lines. So a column of panes is ONE cell one track wide, with its panes
// stacked inside it, and the grid's tracks are left for what really is two-dimensional: a map two
// columns wide over a row of three boxes.
//
// WHAT THIS MODULE GUARANTEES
//   · A LAYOUT IS ALWAYS VALID. `normalizeLayout` takes any cells and returns a layout in which
//     every cell lies inside the grid, no two cells overlap, there is no empty column or row, no
//     cell is empty, a cell of strips is one row tall, and the cells stand in reading order. A slot
//     no cell covers goes to a neighbour that can take it whole (`heal`), so a board stored with a
//     hole is drawn whole the first time it is read. It is idempotent, so a layout written back and
//     read again is the layout that was written.
//   · THE TWO SIZING ROLES ARE THE PANE FRAME'S (components/panes/CockpitPaneFrame). A widget is
//     `content` (a strip: its own height, it cannot use surplus) or `fill` (a feed: it shares the
//     surplus). The role is the WIDGET'S, read from the catalogue, never stored in a board, so a
//     board cannot turn a strip into a grower.
//       IN A STACK the roles are the pane frame's own: a strip is its own height, the feeds share
//       what is left by weight (an item's `weight`, a divider's two numbers).
//       ACROSS THE GRID a cell is content height only if EVERY widget in it is a strip. A row that
//       holds such a cell is content height (`max-content`); every other row shares the canvas's
//       surplus by weight (`minmax(floor, <w>fr)`); a cell with a feed always reaches at least one
//       sharing row (`rowKinds`).
//   · THE WINDOW CLAMPS THE LAYOUT, AND THE RECORD IS NEVER REWRITTEN FOR IT. `resolveLayout`
//     picks the layout authored for the CANVAS'S width class (a side stage is not the window), then
//     merges column tracks until every cell is at least its widgets' useful minimum width on this
//     canvas. The stored board is untouched: a bigger window gets the wider layout back.
//   · A REFLOW MOVES CELLS AND NOTHING ELSE. A stack is never split or joined by the window, so
//     going from three columns to one moves boxes and remounts nothing.
//
// A RULE FOR WHOEVER AUTHORS A BOARD: A HEAVY OR STATEFUL WIDGET LEADS ITS CELL, AT EVERY TIER. A
// cell's identity is its FIRST widget's key (`cellKey`). A reflow keeps every stack whole, so it
// remounts nothing; but two tiers AUTHORED with different stacks are different cells, and a widget
// that is first in its cell at one tier and second at another changes parent on the tier switch
// and is remounted. For a feed that costs nothing, fine. For the map, a scope-like canvas, or
// anything holding something in flight, put it FIRST in its cell in every tier's layout (or alone
// in one), so that its cell, and so its mount, is the same at every width.
//
// A TABBED CELL (`tabs`) shows one widget of its stack at a time, under a tab strip, for a column too
// narrow to hold two feeds. It is a FEED'S cell whatever it holds, so its row shares the surplus and
// its height never depends on which tab is shown (a cell of strips would be its shown strip's height).
// The engine keeps the flag on a stack of two or more and drops it from a single widget; which tab is
// shown is the window's (features/boards/boardTabs), never the board's.
//
// The numbers a browser needs come out as two track templates, one placement per cell and one role
// per widget (`gridStyle`, `cellStyle`, `itemPaneRole`): custom properties and the pane frame's own
// inline placement, read by the flat structural sheet (cockpit-panes.css, THE BOARD GRID). No size
// is declared by a widget and none lives in a board.
//
// WHY A STRIP'S ROW IS `max-content` AND NOT `auto` (measured in Chrome, not assumed). A cell is a
// scroller, and an `auto` track takes a scroller's MINIMUM as its base, which is zero: on a canvas
// too short for its rows the strips' rows were squeezed under their content and the strips painted
// over the feeds beneath them. A `max-content` track's base is the content's own height whatever
// the item's overflow is, so a strip's row is rigid, and the deficit goes where it belongs: to the
// canvas's scrollbar.
import type { CSSProperties } from 'react'
import { classifyViewport, VIEWPORT_TIERS, type ViewportClass } from '../../useViewport'
import { MIN_SHARE } from '../panelState'

/** The tiers a board may carry a layout for: the size classes `useViewport` publishes. */
export type BoardTier = ViewportClass
/** Narrowest first. A board with no layout for an ultra-wide tier draws its nearest narrower one there
 *  (`layoutForTier`), so the factory boards keep five layouts until one is drawn for xxl or xxxl. */
export const BOARD_TIERS: readonly BoardTier[] = VIEWPORT_TIERS

export type WidgetRole = 'content' | 'fill'

/** The most column tracks a layout may have. */
export const MAX_COLS = 12
/** The most widgets a layout may hold, over all its cells. */
export const MAX_ITEMS = 48
/** The tallest a cell may be, in row tracks. */
export const MAX_SPAN = 12
/** A weight's range (a track's, or a widget's in its stack). The floor is the dividers' own (a
 *  pane's share never goes under it); the ceiling keeps one from starving the rest. */
export const TRACK_WEIGHT_MIN = MIN_SHARE
export const TRACK_WEIGHT_MAX = 8
/** A widget's useful minimum width where it names none, in the canvas's em: the pane region's own
 *  feed-column floor (cockpit-panes.css, three columns). The sheet's `--board-col-min` is the same. */
export const CELL_MIN_EM = 16
/** The gap between cells in CSS px. The sheet's `--board-gap` is the same number; the engine needs
 *  it to say how wide a cell is on a given canvas. */
export const BOARD_GAP_PX = 6

/** One widget in a cell's stack. */
export interface BoardItem {
  /** The widget's name on its board: unique in a layout, the same widget in every tier, the React
   *  key, and the key of its settings. */
  key: string
  /** The widget's catalogue id. */
  widget: string
  /** A feed's share of its stack's surplus; absent is 1. A strip ignores it. */
  weight?: number
}

/** One rectangle of tracks: `x`,`y` its first column and row track (0-based), `w`,`h` how many it
 *  spans, and the widgets stacked in it, top to bottom. */
export interface BoardCell {
  x: number
  y: number
  w: number
  h: number
  items: BoardItem[]
  /** A tabbed cell: one widget of the stack shown at a time (see the header). Only on two or more. */
  tabs?: true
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

/** A widget's role and floors, as the engine needs them. */
export interface CellSizing {
  role: WidgetRole
  /** Useful minimum width, em. Absent is CELL_MIN_EM. */
  minWidthEm?: number
  /** A feed's minimum height, em. Absent is the sheet's `--board-row-min`. */
  minHeightEm?: number
  /** A custom property that raises the feed's floor on some windows: the floor is the larger. */
  minHeightKnob?: string
}
export type SizingOf = (widget: string) => CellSizing

const fr = (w: number) => `${Number(w.toFixed(4))}fr`
const em = (n: number) => `${Number(n.toFixed(3))}em`
const ROW_MIN = 'var(--board-row-min, 0px)'
const COL_MIN = 'var(--board-col-min, 0px)'

const int = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Math.round(v)))

/** A weight from any input, or null for one no writer could have produced. */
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

type Box = Pick<BoardCell, 'x' | 'y' | 'w' | 'h'>
const overlaps = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h

const readingOrder = (a: Box, b: Box) => a.y - b.y || a.x - b.x

/** A cell's name: its first widget's key. Unique in a layout, because item keys are. */
export function cellKey(cell: BoardCell): string {
  return cell.items[0]?.key ?? ''
}

/** A cell's role across the grid: content height only if every widget in it is a strip, and it is
 *  not tabbed (a tabbed cell is a feed's: see the header). */
export function cellRole(cell: BoardCell, sizing: SizingOf): WidgetRole {
  return !cell.tabs && cell.items.every((i) => sizing(i.widget).role === 'content') ? 'content' : 'fill'
}

/** Every widget of a layout, in reading order and stack order. */
export function layoutItems(layout: BoardLayout): BoardItem[] {
  return layout.cells.flatMap((c) => c.items)
}

/** How many row tracks a layout has. */
export function rowCount(layout: BoardLayout): number {
  return layout.cells.reduce((n, c) => Math.max(n, c.y + c.h), 0)
}

/** One pass: clamp every cell into the grid, let each rise until something stops it (so nothing
 *  overlaps and no row is empty), drop the column tracks nothing stands in. */
function settle(layout: BoardLayout, sizing: SizingOf): BoardLayout {
  const cols = int(layout.cols, 1, MAX_COLS)
  let room = MAX_ITEMS
  const wanted: Array<{ i: number; cell: BoardCell }> = []
  layout.cells.forEach((c, i) => {
    const items = c.items.slice(0, room).map((it) => {
      const weight = it.weight == null || sizing(it.widget).role === 'content' ? null : trackWeight(it.weight)
      return weight != null && weight !== 1 ? { key: it.key, widget: it.widget, weight } : { key: it.key, widget: it.widget }
    })
    if (items.length === 0) return
    room -= items.length
    const w = int(c.w, 1, cols)
    const cell: BoardCell = { x: int(c.x, 0, cols - w), y: int(c.y, 0, MAX_ITEMS * MAX_SPAN), w, h: 1, items }
    if (c.tabs === true && items.length > 1) cell.tabs = true
    // A cell of strips is one row: it cannot use a second.
    if (cellRole(cell, sizing) === 'fill') cell.h = int(c.h, 1, MAX_SPAN)
    wanted.push({ i, cell })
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
 * A HOLE IS HEALED: a slot of the grid no cell covers goes to a neighbour that can take it WHOLE, and
 * nothing else moves. In this order, until nothing changes:
 *   · a feed's cell takes the row under it, where every slot under it is empty (the lowest first, so
 *     a cell grows into the room left under it);
 *   · else the cell that ends at the slot's left takes the column, where every row it stands in is
 *     empty there; else the cell that begins at its right does.
 * A strip is one row tall, so a slot under a strip beside a taller cell has no taker and stays: the
 * layout is drawn as it always was. A layout with no hole is answered as it came. Growing a cell
 * into empty slots moves no cell and empties no track, so a settled layout stays settled.
 */
function heal(layout: BoardLayout, sizing: SizingOf): BoardLayout {
  const rows = rowCount(layout)
  const cols = layout.cols
  let covered = 0
  for (const c of layout.cells) covered += c.w * c.h
  if (covered >= cols * rows) return layout
  const cells = layout.cells.map((c) => ({ ...c }))
  const at = (x: number, y: number) => cells.find((c) => x >= c.x && x < c.x + c.w && y >= c.y && y < c.y + c.h)
  const span = (from: number, n: number) => Array.from({ length: n }, (_, i) => from + i)
  for (let pass = 0; pass < cols * rows; pass++) {
    let grew = false
    for (const c of [...cells].sort((a, b) => b.y - a.y)) {
      if (cellRole(c, sizing) !== 'fill') continue
      while (c.y + c.h < rows && c.h < MAX_SPAN && span(c.x, c.w).every((x) => !at(x, c.y + c.h))) {
        c.h++
        grew = true
      }
    }
    side: for (let y = 0; y < rows; y++) {
      for (let x = 0; x < cols; x++) {
        if (at(x, y)) continue
        const left = x > 0 ? at(x - 1, y) : undefined
        if (left && span(left.y, left.h).every((r) => !at(x, r))) {
          left.w++
          grew = true
          break side
        }
        const right = x < cols - 1 ? at(x + 1, y) : undefined
        if (right && span(right.y, right.h).every((r) => !at(x, r))) {
          right.x--
          right.w++
          grew = true
          break side
        }
      }
    }
    if (!grew) break
  }
  return { ...layout, cells: cells.sort(readingOrder) }
}

/**
 * A valid layout from any cells (see the header): clamped, overlap-free, compact, whole where a
 * neighbour can take a hole (`heal`), in reading order, weights in range. Idempotent. The items'
 * `key`s and `widget`s are the caller's to vouch for (features/boards/boardSchema checks them
 * against the catalogue first).
 */
export function normalizeLayout(layout: BoardLayout, sizing: SizingOf): BoardLayout {
  let cur = heal(settle(layout, sizing), sizing)
  // Dropping a column can open room for a cell to rise, which can empty another column: settle
  // until nothing moves. Each pass only ever lowers a `y` or the column count, or fills a hole, so it ends.
  for (let i = 0; i < MAX_ITEMS; i++) {
    const next = heal(settle(cur, sizing), sizing)
    if (JSON.stringify(next) === JSON.stringify(cur)) break
    cur = next
  }
  return cur
}

/**
 * Each row track's kind, and which cells are rigid.
 *   · A row that holds a cell of strips is `auto` here, written `max-content`: content height, rigid.
 *   · Every other row is `fr`: it shares the canvas's surplus.
 *   · A cell with a feed must reach a sharing row, or it would be a grower with nothing to grow
 *     into. Where every row it stands in holds a cell of strips, its LAST row shares, and the
 *     strips there stand in a cell of the row's height instead of their own.
 * A cell of strips in an `auto` row is RIGID: its row is at least its content, always. Every other
 * cell is bounded by its tracks and scrolls inside itself. The rigid cells are named by `cellKey`.
 */
export function rowKinds(layout: BoardLayout, sizing: SizingOf): { kinds: Array<'auto' | 'fr'>; rigid: Set<string> } {
  const kinds: Array<'auto' | 'fr'> = Array.from({ length: rowCount(layout) }, () => 'fr')
  const isStrips = (c: BoardCell) => cellRole(c, sizing) === 'content'
  for (const c of layout.cells) if (isStrips(c)) kinds[c.y] = 'auto'
  for (const c of layout.cells) {
    if (isStrips(c)) continue
    let shares = false
    for (let y = c.y; y < c.y + c.h; y++) shares ||= kinds[y] === 'fr'
    if (!shares) kinds[c.y + c.h - 1] = 'fr'
  }
  const rigid = new Set(layout.cells.filter((c) => isStrips(c) && kinds[c.y] === 'auto').map(cellKey))
  return { kinds, rigid }
}

/**
 * The column tracks with NO FEED: a track where no cell that stands in it holds a feed, or where a
 * slot of the grid is covered by no cell at all. Either leaves room in that column that nothing can
 * use (the dead-space rule: every column has something that takes the surplus). The engine lays
 * such a board out all the same; this is what a factory board's test, and later the editor, asks.
 */
export function columnsWithNoFeed(layout: BoardLayout, sizing: SizingOf): number[] {
  const rows = rowCount(layout)
  const out: number[] = []
  for (let x = 0; x < layout.cols; x++) {
    const inCol = layout.cells.filter((c) => c.x <= x && x < c.x + c.w)
    const covered = inCol.reduce((n, c) => n + c.h, 0)
    if (covered < rows || !inCol.some((c) => cellRole(c, sizing) === 'fill')) out.push(x)
  }
  return out
}

/**
 * The same board on `n` column tracks, for a canvas that cannot hold all of them. Neighbouring
 * tracks merge FROM THE RIGHT (track `c` of `cols` goes to `n − 1 − floor((cols − 1 − c)·n/cols)`,
 * so three tracks on two are {0} and {1, 2}: the leading column keeps a track to itself and the
 * side columns share one). The cells that now share a track stack in it, the left track's cells
 * first, as a pane region's columns do at its narrower tiers (features/panelPlace). A cell that
 * spanned the whole board keeps its place between what stood above and below it. Cells move, and
 * the last cell of a track left shorter than its neighbours grows down to the foot; no stack is
 * split or joined.
 */
export function reflowLayout(layout: BoardLayout, n: number, sizing: SizingOf): BoardLayout {
  const cols = layout.cols
  const to = int(n, 1, cols)
  if (to === cols) return layout
  const g = (c: number) => to - 1 - Math.floor(((cols - 1 - c) * to) / cols)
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
  // A merge makes one track taller than its neighbours. The last cell of every shorter track takes
  // the rows that opened under it, where it can use them (it holds a feed): the engine made the
  // hole, so the engine fills it.
  const rows = Math.max(0, ...skyline)
  for (const c of cells) {
    let last = cellRole(c, sizing) === 'fill'
    for (let x = c.x; x < c.x + c.w; x++) last &&= skyline[x] === c.y + c.h
    if (last) c.h = Math.min(MAX_SPAN, rows - c.y)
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
  /** The WINDOW'S published size class: what decides the tier until the canvas is measured. */
  tier: BoardTier | null
  /** The canvas's width in effective CSS px, or null where it has not been measured: then nothing
   *  is merged, and the canvas's own scrolling is what keeps every cell reachable. Once measured it
   *  decides the tier too (`classifyViewport` of it): a canvas is not the window. */
  width: number | null
  /** The canvas's font size in CSS px (what an em is there). */
  fontPx: number
  /** THE TIER HELD TO THE WINDOW'S (a frame that asks for it: features/boards/BoardFrame `windowTier`): the layout
   *  is the one authored for this class whatever the region's own width, with its column tracks as authored, so a
   *  side column opening beside the frame narrows its cells and re-arranges nothing. Absent: the region's own width
   *  decides, as above, and merges the tracks a cell no longer fits. */
  hold?: BoardTier | null
}

/** A cell's useful minimum width in em: the widest minimum among its widgets. */
export function cellMinEm(cell: BoardCell, sizing: SizingOf): number {
  return cell.items.reduce((m, i) => Math.max(m, sizing(i.widget).minWidthEm ?? CELL_MIN_EM), 0)
}

/** Each column track's floor: the widest useful minimum among the widgets of the one-track cells
 *  standing in it, or the stock minimum where there is none. `em` is what the fit test counts with;
 *  `css` is what the column template is written with, where a widget that names no minimum of its
 *  own is the sheet's `--board-col-min` rather than a number repeated here. */
function colFloors(layout: BoardLayout, sizing: SizingOf): Array<{ em: number; css: string }> {
  return Array.from({ length: layout.cols }, (_, x) => {
    const mins = layout.cells.filter((c) => c.w === 1 && c.x === x).flatMap((c) => c.items.map((i) => sizing(i.widget).minWidthEm))
    const own = mins.filter((m): m is number => m != null)
    const stock = own.length < mins.length || mins.length === 0
    const widest = own.reduce((a, b) => Math.max(a, b), 0)
    return {
      em: Math.max(widest, stock ? CELL_MIN_EM : 0),
      css: own.length === 0 ? COL_MIN : stock ? `max(${COL_MIN}, ${em(widest)})` : em(widest),
    }
  })
}

/**
 * Each column track's width in CSS px on a canvas `width` px wide, as the browser will lay the
 * template out: the tracks share the width by weight, a track whose share is under its floor stands
 * ON its floor, and the rest share what is left. The floor is the template's own, yielding one: the
 * track's floor, or its even share of the canvas where that is less.
 */
export function trackWidthsPx(layout: BoardLayout, width: number, fontPx: number, sizing: SizingOf): number[] {
  const n = layout.cols
  const room = Math.max(0, width - (n - 1) * BOARD_GAP_PX)
  const weight = (x: number) => layout.colWeights?.[x] ?? 1
  const floors = colFloors(layout, sizing).map((f) => (n === 1 ? 0 : Math.min(f.em * fontPx, room / n)))
  const frozen: boolean[] = Array.from({ length: n }, () => false)
  const out: number[] = Array.from({ length: n }, () => 0)
  for (let pass = 0; pass <= n; pass++) {
    let left = room
    let total = 0
    for (let x = 0; x < n; x++) {
      if (frozen[x]) left -= floors[x]
      else total += weight(x)
    }
    let froze = false
    for (let x = 0; x < n; x++) {
      if (frozen[x]) out[x] = floors[x]
      else {
        out[x] = total > 0 ? (Math.max(0, left) * weight(x)) / total : 0
        if (out[x] < floors[x] - 0.01) {
          frozen[x] = true
          froze = true
        }
      }
    }
    if (!froze) break
  }
  return out
}

/** Whether every cell is at least its widgets' useful minimum width on this canvas. */
export function layoutFits(layout: BoardLayout, width: number, fontPx: number, sizing: SizingOf): boolean {
  const tracks = trackWidthsPx(layout, width, fontPx, sizing)
  return layout.cells.every((c) => {
    let own = (c.w - 1) * BOARD_GAP_PX
    for (let x = c.x; x < c.x + c.w; x++) own += tracks[x]
    return own + 0.5 >= cellMinEm(c, sizing) * fontPx
  })
}

/** The layout a board carries for a tier: that tier's own; else the nearest NARROWER one (it fits
 *  as it is); else the nearest wider one (which `resolveLayout` then merges down). */
export function layoutForTier(layouts: Partial<Record<BoardTier, BoardLayout>>, tier: BoardTier | null): BoardLayout | null {
  const at = tier ? BOARD_TIERS.indexOf(tier) : BOARD_TIERS.length - 1
  for (let i = at; i >= 0; i--) if (layouts[BOARD_TIERS[i]]) return layouts[BOARD_TIERS[i]]!
  for (let i = at + 1; i < BOARD_TIERS.length; i++) if (layouts[BOARD_TIERS[i]]) return layouts[BOARD_TIERS[i]]!
  return null
}

/** One widget as it stands in its stack on this canvas. */
export interface ResolvedItem extends BoardItem {
  role: WidgetRole
  /** A feed's share of its stack's surplus. 1 for a strip, which has none. */
  weight: number
  /** A strip that takes its cell's spare height: the last strip of a cell of strips, so that a
   *  strip beside a taller one is as tall as its cell and leaves no blank under it. */
  stretch: boolean
  /** A feed's floor as a CSS length; null for a strip (its content is its floor). */
  floor: string | null
}

/** One cell as it stands on this canvas. */
export interface ResolvedCell extends Omit<BoardCell, 'items' | 'tabs'> {
  /** `cellKey`: the React key of its box. */
  key: string
  /** One widget shown at a time, under a tab strip (see the header). */
  tabs: boolean
  role: WidgetRole
  /** A cell of strips in a content-height row: its row is at least its content (see `rowKinds`). */
  rigid: boolean
  items: ResolvedItem[]
}

export interface ResolvedLayout {
  /** The valid layout this canvas shows: the authored one, or it merged down. Its weights are the
   *  ones a divider would move. */
  layout: BoardLayout
  /** The tier whose layout was asked for: the canvas's own width class once it is measured. */
  tier: BoardTier | null
  cols: number
  rows: number
  cells: ResolvedCell[]
  /** `grid-template-columns` and `grid-template-rows` for the canvas. */
  colTemplate: string
  rowTemplate: string
  /** True where the canvas made the engine merge column tracks. */
  reflowed: boolean
}


/** A feed's floor: its own, or the sheet's stock one; raised by its knob where it names one. */
function itemFloor(widget: string, sizing: SizingOf): string {
  const { minHeightEm: own, minHeightKnob: knob } = sizing(widget)
  const floor = own != null ? em(own) : ROW_MIN
  return knob ? `max(${floor}, var(${knob}, 0px))` : floor
}

function templates(layout: BoardLayout, kinds: ReadonlyArray<'auto' | 'fr'>, sizing: SizingOf, fillRow?: string): { colTemplate: string; rowTemplate: string } {
  const n = layout.cols
  const floors = colFloors(layout, sizing)
  // The column floor YIELDS: the useful minimum, or the track's even share of the canvas where
  // that is less, so the tracks can never add up to more than the canvas. The canvas's room is its
  // whole width (`--board-room`, cockpit-panes.css), less the palette's column while that stands
  // beside the board (BoardCanvas, PALETTE_BESIDE).
  const colFloor = (x: number) => (n === 1 ? '0' : `min(${floors[x].css}, calc((var(--board-room, 100%) - ${n - 1} * var(--board-gap, 0px)) / ${n}))`)
  const colTemplate = Array.from({ length: n }, (_, x) => `minmax(${colFloor(x)}, ${fr(layout.colWeights?.[x] ?? 1)})`).join(' ')
  // A sharing row floors at the tallest floor of any ONE feed among the one-row cells that stand in
  // it (the sheet's stock floor where there is none). Never the SUM of a stack's floors: the order
  // of fates is widget, then cell, then canvas, so a stack too tall for its row scrolls in its own
  // cell. Summed, one feed beside a stack of three made the whole canvas scroll AND the stack's cell
  // scroll by the gaps the sum left out: two scrollbars for one deficit (measured in Chrome, FT
  // frame at 1366×768). The canvas scrolls, so the floor is safe.
  const rowFloor = (y: number) => {
    const feeds = layout.cells.filter((c) => c.y === y && c.h === 1).flatMap((c) => c.items.filter((i) => sizing(i.widget).role === 'fill'))
    const own = [...new Set(feeds.map((i) => itemFloor(i.widget, sizing)))]
    return own.length === 0 ? ROW_MIN : own.length === 1 ? own[0] : `max(${own.join(', ')})`
  }
  const rowTemplate = kinds.map((k, y) => (k === 'auto' ? 'max-content' : (fillRow ?? `minmax(${rowFloor(y)}, ${fr(layout.rowWeights?.[y] ?? 1)})`))).join(' ')
  return { colTemplate, rowTemplate: rowTemplate || 'none' }
}

/** The row a frame's HEAD gives every sharing row: one height for the whole head, the sheet's
 *  clamped `--board-head-fill-h` (cockpit-panes.css `.board-head`), never a share of a surplus,
 *  since the head is its own height and stands above the transmit strip. */
export const HEAD_FILL_ROW = 'var(--board-head-fill-h)'

/**
 * A board's layout for THIS canvas (see the header). Total: any layouts and any window give a
 * layout whose every cell is inside its grid. With no layout at all it is the empty canvas.
 * `fillRow`: what every sharing row is instead of a share (the head's `HEAD_FILL_ROW`).
 */
export function resolveLayout(layouts: Partial<Record<BoardTier, BoardLayout>>, win: BoardWindow, sizing: SizingOf, fillRow?: string): ResolvedLayout {
  const measured = win.width != null && win.width > 0 && win.fontPx > 0
  const tier = win.hold ?? (measured ? classifyViewport(win.width!) : win.tier)
  const picked = layoutForTier(layouts, tier)
  let layout = normalizeLayout(picked ?? { cols: 1, cells: [] }, sizing)
  const authored = layout.cols
  // A held layout keeps its tracks: merging them is a re-arrangement, which is what the hold forbids (a merged head
  // grew by a whole column's height and moved the strip under it, measured). Its cells narrow instead.
  if (measured && !win.hold) {
    const source = layout
    let n = source.cols
    while (n > 1 && !layoutFits(layout, win.width!, win.fontPx, sizing)) {
      n--
      layout = reflowLayout(source, n, sizing)
    }
  }
  const { kinds, rigid } = rowKinds(layout, sizing)
  return {
    layout,
    tier,
    cols: layout.cols,
    rows: kinds.length,
    cells: layout.cells.map((c) => {
      const role = cellRole(c, sizing)
      return {
        x: c.x,
        y: c.y,
        w: c.w,
        h: c.h,
        key: cellKey(c),
        tabs: c.tabs === true,
        role,
        rigid: rigid.has(cellKey(c)),
        items: c.items.map((it, i) => {
          const strip = sizing(it.widget).role === 'content'
          return {
            key: it.key,
            widget: it.widget,
            role: strip ? ('content' as const) : ('fill' as const),
            weight: strip ? 1 : (it.weight ?? 1),
            stretch: role === 'content' && i === c.items.length - 1,
            floor: strip ? null : itemFloor(it.widget, sizing),
          }
        }),
      }
    }),
    ...templates(layout, kinds, sizing, fillRow),
    reflowed: layout.cols !== authored,
  }
}

/** The canvas's two track templates, as the custom properties the structural sheet reads. */
export function gridStyle(resolved: ResolvedLayout): CSSProperties {
  return { '--board-cols': resolved.colTemplate, '--board-rows': resolved.rowTemplate } as CSSProperties
}

/** One cell's placement, as the two custom properties the structural sheet reads, and nothing else:
 *  a cell carries no size. */
export function cellStyle(cell: Pick<ResolvedCell, 'x' | 'y' | 'w' | 'h'>): CSSProperties {
  return {
    '--board-cell-col': `${cell.x + 1} / span ${cell.w}`,
    '--board-cell-row': `${cell.y + 1} / span ${cell.h}`,
  } as CSSProperties
}

/** The pane frame's role props for a widget in its stack (components/panes/CockpitPaneFrame). */
export function itemPaneRole(item: ResolvedItem): { fit?: 'content'; stretch?: boolean; weight?: number } {
  if (item.role === 'content') return item.stretch ? { fit: 'content', stretch: true } : { fit: 'content' }
  return { weight: item.weight }
}

/**
 * A layout from columns of stacked widgets, top to bottom: what a pane region's grouping is today
 * (features/panelPlace `placedColumns`), so a stored arrangement or a stock grouping can be put on
 * a board. Each column is ONE cell, its widgets stacked in it. `key` is each widget's id: a widget
 * appears once.
 */
export function layoutFromColumns(columns: ReadonlyArray<readonly string[]>, sizing: SizingOf): BoardLayout {
  const stacks = columns.filter((c) => c.length > 0)
  const cells: BoardCell[] = stacks.map((stack, x) => ({ x, y: 0, w: 1, h: 1, items: stack.map((widget) => ({ key: widget, widget })) }))
  return normalizeLayout({ cols: Math.max(1, stacks.length), cells }, sizing)
}
