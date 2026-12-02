// WHAT AN EDIT DOES TO A BOARD — pure operations, each taking a board and answering a NEW board that has passed
// the gate (features/boards/boardSchema `coerceBoard`), or a refusal with its reason: put a widget on a board,
// take one off, put another in its place (what a tick in ⊞ Panels and a box's picker do); move one (stack it,
// tab it, split a column for it, give it a column or a row of its own at an edge); resize a column, a row or a
// share of a stack; set the head's height; use one size's arrangement at every size; set a placement's options; and
// an undo history.
//
// WHAT THIS MODULE GUARANTEES
//   · THE REGION IS TYPED `'head' | 'canvas'`. No operation has a parameter that could name the transmit strip
//     or the dock, a board has no field for either (the frame decides them from code), and every answer has been
//     through the gate: so no edit can name, move, hide or cover a transmit control.
//   · ONLY WHAT THE GATE WOULD KEEP IS PLACED. A widget the catalogue lacks, one its frame may not host (another
//     mode's pane, a sender on a free board), one bound to another home, a second copy of a widget that stands
//     once, a strip above the transmit strip that does not say it may stand there: each is REFUSED with its
//     reason before anything is changed, never placed and silently dropped.
//   · ADD AND REMOVE APPLY AT EVERY SIZE. A widget is added to every size the board is arranged at, where the
//     home's factory board had it there (`EditContext.factory`: beside the same neighbour, in its stack, in its row
//     or over or under it in its columns, in exactly the rows or columns it had, where that neighbour is on the
//     board), else at its default place (a strip at the top of the last column, a
//     feed at its foot, in a tabbed cell as one more tab); and removed from every size and both regions, its cell
//     closing up where it stood alone.
//   · MOVE AND RESIZE APPLY TO ONE SIZE, the one on screen (`tier`). A size the board has no arrangement for yet
//     gets a copy of the one it draws there (boardGrid `layoutForTier`) the moment it is first arranged, so a
//     board arranged on the desktop keeps what it showed on the laptop until it is arranged there.
//   · THE CANVAS AND THE HEAD STAY TILED. A cell that can grow (a feed's) takes the room under it when what stood
//     there goes, so no edit leaves a hole a feed could fill; a column or a row emptied closes up (the gate's own
//     normalising); what is left empty at a size the edit changed is taken by the cell beside it in its row, or its
//     track goes where every cell crossing it spans past it (`closeHoles`), so no slot is left that nothing can
//     use, and a hole an older version stored closes at that size's next edit. A dropped widget takes half of the
//     column it is dropped beside (`split`), or a place in a stack. Top and bottom of a panel are places in its
//     stack: a cell is a stack, and stacks are how a column is divided.
//   · WIDTHS SNAP TO A 24-UNIT GUIDE AND ARE STORED AS THE ENGINE'S OWN WEIGHTS (a weight is units ÷ 3, inside
//     the engine's range), so the narrow-window reflow and every reader of a layout keep working, and a board
//     that was never dragged holds exactly the weights it had. Heights are shared in twelfths of what two
//     neighbours have together. A strip is its own height and has no share to drag.
//   · A HEAVY WIDGET LEADS ITS STACK (`BoardWidgetSpec.leads`: a map, a waterfall, a scope): after every edit it
//     is first in its cell, so a change of window size never remounts it; an edit that put it elsewhere is
//     corrected and says so (`led`).
//   · NO EDIT SQUEEZES A PANEL UNDER ITS MINIMUM ON THE WINDOW IN HAND. Where the caller says how wide the canvas
//     is (`canvas`), an edit that would leave a cell narrower than its widgets' useful minimum is refused
//     (`no-room`), unless the board was already too tight there.
//   · WHAT IS PART OF THE SCREEN STAYS ON ITS BOARD (`BoardWidgetSpec.permanent`: the radio line, Phone's and CW's
//     radio head). It moves and resizes like any widget; remove and replace refuse it (`permanent`).
//   · THE BOARD HANDED IN IS NEVER CHANGED, and an edit that changes nothing answers `unchanged`.
import { BOARD_GAP_PX, BOARD_TIERS, MAX_COLS, MAX_ITEMS, MAX_SPAN, TRACK_WEIGHT_MAX, TRACK_WEIGHT_MIN, cellRole, layoutFits, layoutForTier, normalizeLayout, rowCount, rowKinds, trackWidthsPx, type BoardCell, type BoardItem, type BoardLayout, type BoardTier } from './boardGrid'
import { clampOption, clampOptions, coerceBoard, headFillValue, mayStandInHead, sizingOf, widgetAllowed, type Board, type BoardCatalog, type CoerceOptions, settingsOf } from './boardSchema'
import { isOperatingFrame } from './frames'

/** The two parts of a frame a board arranges. Never the strip, never the dock. */
export type BoardRegion = 'head' | 'canvas'

export type EditRefusal =
  /** The catalogue has no such widget. */
  | 'unknown'
  /** The board's frame may not host it. */
  | 'frame'
  /** It may start a transmission, and a free board never transmits. */
  | 'transmits'
  /** It is bound to another home. */
  | 'home'
  /** It stands once on a board, and is on this one. */
  | 'copy'
  /** It may not stand above the transmit strip, or this frame has no head. */
  | 'head'
  /** The region holds as many widgets as it may at some size. */
  | 'full'
  /** No such widget on the board. */
  | 'missing'
  /** The edit changes nothing. */
  | 'unchanged'
  /** It would leave a panel narrower than its minimum on this window. */
  | 'no-room'
  /** A limit of the guide or of the engine is reached (a column at one unit, twelve tracks, a share at its end). */
  | 'limit'
  /** Its height is its own (a strip, a row of strips): there is no share to drag. */
  | 'rigid'
  /** It is part of the screen (the radio line): it moves and resizes, and is never taken off a board. */
  | 'permanent'
  /** It is never offered (`BoardWidgetSpec.unlisted`): only a factory board puts it on a board. */
  | 'unlisted'

export type EditResult = { ok: true; board: Board; led?: string[] } | { ok: false; reason: EditRefusal }

/** What every edit needs beside the board: the catalogue it is read with, and what the gate is told. */
export interface EditContext {
  catalog: BoardCatalog
  /** The home the board is kept in (features/boards/homes): a widget bound to another is refused. */
  home?: string
  factoryIds?: CoerceOptions['factoryIds']
  /** The canvas the edit is made on, where the caller measured it: its width and font size in CSS px. An edit
   *  that would squeeze a panel under its minimum there is refused. */
  canvas?: { widthPx: number; fontPx: number }
  /** The factory boards of the board's home (features/widgets/factoryBoards `factoryPlaces`): a widget put back on a
   *  board goes where they had it, beside the same neighbour, where that neighbour is on the board. */
  factory?: readonly Board[]
}

const regionOf = (board: Board, region: BoardRegion) => (region === 'head' ? (board.head ?? {}) : board.layouts)

/** Every item of a board, in both regions, at every size. */
function allItems(board: Board): BoardItem[] {
  return [board.head ?? {}, board.layouts].flatMap((r) => BOARD_TIERS.flatMap((t) => (r[t]?.cells ?? []).flatMap((c) => c.items)))
}

/** A layout with every heavy widget first in its stack (see the header), and the keys that were moved there. */
function withLeads(layout: BoardLayout, catalog: BoardCatalog, led: Set<string>): BoardLayout {
  const cells = layout.cells.map((c) => {
    const first = c.items.filter((i) => catalog.get(i.widget)?.leads)
    if (first.length === 0 || c.items.slice(0, first.length).every((i, n) => i === first[n])) return c
    for (const i of first) led.add(i.key)
    return { ...c, items: [...first, ...c.items.filter((i) => !catalog.get(i.widget)?.leads)] }
  })
  return { ...layout, cells }
}

/** A layout with every cell that can grow (a feed's) taking the empty room under it, down to the grid's last row:
 *  what a removed or moved widget leaves goes to its neighbour above (see the header). */
function closeGaps(layout: BoardLayout, catalog: BoardCatalog): BoardLayout {
  const sizing = sizingOf(catalog)
  const cells = layout.cells.map((c) => ({ ...c }))
  const rows = rowCount({ ...layout, cells })
  const taken = (x: number, y: number, but: BoardCell) => cells.some((c) => c !== but && x >= c.x && x < c.x + c.w && y >= c.y && y < c.y + c.h)
  // Lowest cells first, so a cell grows into the room left under it and never into a cell that would have risen.
  for (const c of [...cells].sort((a, b) => b.y - a.y)) {
    if (cellRole(c, sizing) !== 'fill') continue
    while (c.y + c.h < rows && c.h < MAX_SPAN && Array.from({ length: c.w }, (_, i) => c.x + i).every((x) => !taken(x, c.y + c.h, c))) c.h++
  }
  return compactTracks({ ...layout, cells })
}

/** A layout with no track that nothing begins or ends at: where every cell crossing a line between two tracks
 *  crosses it whole, the two are one track, with their shares together. What a moved widget leaves behind is then
 *  the same arrangement in fewer tracks, not a ghost row every cell spans. */
function compactTracks(layout: BoardLayout): BoardLayout {
  const rows = rowCount(layout)
  const merge = (n: number, start: (c: BoardCell) => number, span: (c: BoardCell) => number, weights: number[] | undefined) => {
    const edges = new Set<number>([0, n])
    for (const c of layout.cells) {
      edges.add(start(c))
      edges.add(start(c) + span(c))
    }
    const sorted = [...edges].filter((e) => e >= 0 && e <= n).sort((a, b) => a - b)
    const index = new Map(sorted.map((e, i) => [e, i]))
    const merged = weights && sorted.slice(0, -1).map((e, i) => Math.min(TRACK_WEIGHT_MAX, weights.slice(e, sorted[i + 1]).reduce((a, b) => a + (b ?? 1), 0)))
    return { index, count: sorted.length - 1, merged }
  }
  const colW = layout.colWeights && Array.from({ length: layout.cols }, (_, i) => layout.colWeights![i] ?? 1)
  const rowW = layout.rowWeights && Array.from({ length: rows }, (_, i) => layout.rowWeights![i] ?? 1)
  const cx = merge(layout.cols, (c) => c.x, (c) => c.w, colW)
  const ry = merge(rows, (c) => c.y, (c) => c.h, rowW)
  if (cx.count === layout.cols && ry.count === rows) return layout
  const cells = layout.cells.map((c) => ({ ...c, x: cx.index.get(c.x)!, w: cx.index.get(c.x + c.w)! - cx.index.get(c.x)!, y: ry.index.get(c.y)!, h: ry.index.get(c.y + c.h)! - ry.index.get(c.y)! }))
  const out: BoardLayout = { cols: Math.max(1, cx.count), cells }
  if (cx.merged) out.colWeights = cx.merged
  if (ry.merged) out.rowWeights = ry.merged
  return out
}

/** A layout with no grid slot that no cell covers, where a cell can take it (see the header). A slot left empty (a
 *  panel taken off where nothing grows into its room: a strip's, or one beside a cell that spans the rows above or
 *  below it) is taken by the cell on its left, else the one on its right, where every slot that cell would then
 *  cover is empty. A track no cell beside it can fill, where every cell crossing it spans past it (the scope's row
 *  under columns the head's whole height), goes, and those cells are one track shorter. The tracks are then
 *  compacted (`compactTracks`), so a column only the slot used goes, its share with it. Sideways and by tracks only:
 *  a cell of strips is one row (boardGrid `settle`), and a feed already takes the room under it (`closeGaps`). A
 *  layout with no empty slot is answered as it is. */
function closeHoles(layout: BoardLayout): BoardLayout {
  const cells = layout.cells.map((c) => ({ ...c }))
  let cols = layout.cols
  let rows = rowCount(layout)
  const at = (x: number, y: number) => cells.find((c) => x >= c.x && x < c.x + c.w && y >= c.y && y < c.y + c.h)
  const empty = (x: number, c: BoardCell) => Array.from({ length: c.h }, (_, i) => c.y + i).every((y) => !at(x, y))
  if (Array.from({ length: rows * cols }, (_, i) => at(i % cols, Math.floor(i / cols))).every(Boolean)) return layout
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      if (at(x, y)) continue
      const left = x > 0 ? at(x - 1, y) : undefined
      if (left && left.x + left.w === x && empty(x, left)) {
        left.w++
        continue
      }
      // The first cell to the right of the empty run, taking every slot of it.
      let r = x + 1
      while (r < cols && !at(r, y)) r++
      const right = r < cols ? at(r, y) : undefined
      if (right && right.x === r && Array.from({ length: r - x }, (_, i) => x + i).every((xx) => empty(xx, right))) {
        right.w += right.x - x
        right.x = x
      }
    }
  }
  let colWeights = layout.colWeights && Array.from({ length: cols }, (_, i) => layout.colWeights![i] ?? 1)
  let rowWeights = layout.rowWeights && Array.from({ length: rows }, (_, i) => layout.rowWeights![i] ?? 1)
  for (const row of [true, false]) {
    for (let k = (row ? rows : cols) - 1; k >= 0; k--) {
      const start = (c: BoardCell) => (row ? c.y : c.x)
      const span = (c: BoardCell) => (row ? c.h : c.w)
      const crossing = cells.filter((c) => start(c) <= k && k < start(c) + span(c))
      const covered = crossing.reduce((m, c) => m + (row ? c.w : c.h), 0)
      if (covered === (row ? cols : rows) || crossing.some((c) => span(c) < 2)) continue
      for (const c of cells) {
        const by = start(c) > k ? 'move' : start(c) + span(c) > k ? 'shrink' : null
        if (by === 'move' && row) c.y--
        else if (by === 'move') c.x--
        else if (by === 'shrink' && row) c.h--
        else if (by === 'shrink') c.w--
      }
      if (row) {
        rows--
        rowWeights = rowWeights?.filter((_, i) => i !== k)
      } else {
        cols--
        colWeights = colWeights?.filter((_, i) => i !== k)
      }
    }
  }
  const out: BoardLayout = { ...layout, cols, cells }
  if (colWeights) out.colWeights = colWeights
  if (rowWeights) out.rowWeights = rowWeights
  return compactTracks(out)
}

/** The column tracks the browser would stand on their floor on this canvas, wider than their share: a track a
 *  drag has taken under its panel's minimum. */
function pinnedTracks(layout: BoardLayout, canvas: { widthPx: number; fontPx: number }, catalog: BoardCatalog): number[] {
  const widths = trackWidthsPx(layout, canvas.widthPx, canvas.fontPx, sizingOf(catalog))
  const room = Math.max(0, canvas.widthPx - (layout.cols - 1) * BOARD_GAP_PX)
  const weight = (x: number) => layout.colWeights?.[x] ?? 1
  const total = Array.from({ length: layout.cols }, (_, x) => weight(x)).reduce((a, b) => a + b, 0)
  return widths.flatMap((w, x) => (w > (room * weight(x)) / total + 0.5 ? [x] : []))
}

/** The edited board through the gate: what an edit answers (see the header). */
/** How many times the gate's answer is tidied and read again before giving up (see `gated`). */
const TIDY_PASSES = 3

function gated(board: Board, ctx: EditContext, before: Board): EditResult {
  const led = new Set<string>()
  const tidy = (r: Partial<Record<BoardTier, BoardLayout>> | undefined, was: Partial<Record<BoardTier, BoardLayout>> | undefined, head: boolean) => {
    if (!r) return r
    const out: Partial<Record<BoardTier, BoardLayout>> = {}
    for (const t of BOARD_TIERS) {
      const l = r[t]
      if (!l) continue
      // Normalised first (the gate will do the same): a cell rises into the room over it, and only then is the
      // room left UNDER a feed its own to take. The head as the canvas: the scope under a row taken off takes it.
      const lead = withLeads(l, ctx.catalog, led)
      // What is left empty after that (beside a strip, beside a cell spanning the rows) is closed up, at a size this
      // edit changed: every other size stays as it was (see the header), and a hole stored there closes at its edit.
      const changed = JSON.stringify(l) !== JSON.stringify(was?.[t])
      if (head && !changed) out[t] = lead
      else {
        const grown = closeGaps(normalizeLayout(lead, sizingOf(ctx.catalog)), ctx.catalog)
        out[t] = changed ? closeHoles(grown) : grown
      }
    }
    return out
  }
  const tidyBoard = (from: Board): Board => {
    const out: Board = { ...from, layouts: tidy(from.layouts, before.layouts, false)! }
    if (from.head) out.head = tidy(from.head, before.head, true)
    return out
  }
  let res = coerceBoard(tidyBoard(board), ctx.catalog, { home: ctx.home, factoryIds: ctx.factoryIds })
  // WHAT THE GATE TOOK OUT LEAVES ROOM TOO. The gate can take a panel out of a size's canvas after the tidy above
  // (a size first arranged from another size's canvas may hold a panel the head already holds at that size, and a
  // panel stands once at a size). What stood under it rises, and the room under THAT is a feed's to take. So the
  // gate's answer is tidied and read again until it comes back as it went in: a fixed point of both.
  for (let pass = 0; res.ok; pass++) {
    const again = tidyBoard(res.board)
    if (JSON.stringify(again) === JSON.stringify(res.board)) break
    if (pass === TIDY_PASSES) {
      // Never seen: each pass only closes room the gate opened, and the gate only ever takes out. Said aloud if it
      // happens, because the board answered may then have a hole under a feed.
      console.warn(`boardEdit: the board was still changing after ${TIDY_PASSES} passes of the gate and the tidy`)
      break
    }
    res = coerceBoard(again, ctx.catalog, { home: ctx.home, factoryIds: ctx.factoryIds })
  }
  // The gate keeps a stored id, and an edit of a factory board is its copy's to make (boardLibrary `copyOf`).
  if (!res.ok) return { ok: false, reason: 'unknown' }
  const next = { ...res.board, id: before.id }
  if (JSON.stringify(next) === JSON.stringify(before)) return { ok: false, reason: 'unchanged' }
  // THE SCREEN'S OWN TABLE STAYS FIRST, TOP-LEFT (`fixed`). Whatever the edit was (a row across the top, a column at
  // the left, half of the table's own column), an answer that leaves anything above the table or to its left is
  // refused. The table's toolbar holds live controls: a row above it pushes them down, below the fold of a short
  // window, and so does a column to its left wherever the canvas is too narrow for the board's columns and draws
  // them merged, the left one's panels first (boardSchema `standsAloneAtEverySize`, the rule the screen draws by).
  for (const t of BOARD_TIERS) {
    if ((next.layouts[t]?.cells ?? []).some((c) => (c.y > 0 || c.x > 0) && c.items.some((i) => ctx.catalog.get(i.widget)?.fixed === true))) return { ok: false, reason: 'permanent' }
  }
  // The window in hand: no panel under its minimum that was not under it before (see the header).
  if (ctx.canvas) {
    const { widthPx, fontPx } = ctx.canvas
    const sizing = sizingOf(ctx.catalog)
    const tight = (b: Board) => BOARD_TIERS.filter((t) => b.layouts[t] && !layoutFits(b.layouts[t]!, widthPx, fontPx, sizing))
    const was = new Set(tight(before))
    if (tight(next).some((t) => !was.has(t) && JSON.stringify(next.layouts[t]) !== JSON.stringify(before.layouts[t]))) return { ok: false, reason: 'no-room' }
  }
  return led.size > 0 ? { ok: true, board: next, led: [...led].sort() } : { ok: true, board: next }
}

/** A widget's default place in a layout (see the header): the layout with the item added. `fixed`: whether a cell
 *  holds the screen's own table, into whose cell nothing is put: the widget then takes a column of its own at the
 *  right. */
function placed(layout: BoardLayout | undefined, item: BoardItem, strip: boolean, fixed: (c: BoardCell) => boolean = () => false): BoardLayout {
  if (!layout || layout.cells.length === 0) return { cols: 1, cells: [{ x: 0, y: 0, w: 1, h: 1, items: [item] }] }
  const lastX = Math.max(...layout.cells.map((c) => c.x + c.w - 1))
  const column = layout.cells.filter((c) => c.x + c.w - 1 === lastX)
  // A strip joins the column's top cell, at its head; a feed the column's lowest cell, at its foot.
  const target = column.reduce((a, c) => (strip ? (c.y < a.y ? c : a) : c.y >= a.y ? c : a))
  if (fixed(target) && layout.cols < MAX_COLS) {
    const weights = Array.from({ length: layout.cols }, (_, i) => layout.colWeights?.[i] ?? 1)
    return { ...layout, cols: layout.cols + 1, colWeights: [...weights, 1], cells: [...layout.cells, { x: layout.cols, y: 0, w: 1, h: Math.min(MAX_SPAN, Math.max(1, rowCount(layout))), items: [item] }] }
  }
  const cells: BoardCell[] = layout.cells.map((c) => (c === target ? { ...c, items: strip && !c.tabs ? [item, ...c.items] : [...c.items, item] } : c))
  return { ...layout, cells }
}

/** How alike a board's arrangement and a factory arrangement are, the widget being put back left out of both: for
 *  each cell of the board, one for a cell of the factory's holding the same widgets, one more where the cells on
 *  its left hold the same widgets too. */
function likeness(layout: BoardLayout, ref: BoardLayout, widget: string): number {
  const sig = (l: BoardLayout) => {
    const cells = l.cells.map((c) => ({ c, ws: c.items.map((i) => i.widget).filter((w) => w !== widget).sort().join('+') })).filter((e) => e.ws !== '')
    const leftOf = (c: BoardCell) => cells.filter((e) => e.c.x + e.c.w === c.x && e.c.y < c.y + c.h && c.y < e.c.y + e.c.h).map((e) => e.ws).sort().join('|')
    return new Map(cells.map((e) => [e.ws, leftOf(e.c)]))
  }
  const mine = sig(layout)
  const theirs = sig(ref)
  let n = 0
  for (const [ws, left] of mine) if (theirs.has(ws)) n += theirs.get(ws) === left ? 2 : 1
  return n
}

/** A widget put back where the factory boards had it at a size (`EditContext.factory`), or null where none of them
 *  says: in each factory arrangement of the region at that size that holds it, beside the neighbour it had there,
 *  where that neighbour is in `layout`. A neighbour in its stack first (the one above it, else below; in a tabbed
 *  cell, as its tab); else a cell beside it in its row of EXACTLY its rows (on its left, else its right), whose
 *  column it then halves, where that cell has as many rows on the board; else a cell over or under it of exactly
 *  its columns (the one over it first), in a row of its own across those columns (`splitRow`). A cell that only
 *  overlaps its rows or columns is no place: the panel would take that cell's span, which it never had (a strip
 *  spanning a tall column's rows settles to its top one and leaves the rest empty). Nothing is stacked or tabbed
 *  into a cell `fixed` says nothing is put into. */
function putBack(board: Board, layout: BoardLayout | undefined, item: BoardItem, region: BoardRegion, tier: BoardTier, ctx: EditContext, fixed: (c: BoardCell) => boolean): BoardLayout | null {
  if (!layout || layout.cells.length === 0) return null
  // The factory arrangements that hold it here, the one most like the board first (`likeness`); the order given
  // breaks a tie.
  const refs = (ctx.factory ?? [])
    .filter((ref) => ref.frame === board.frame)
    .map((ref) => layoutForTier(regionOf(ref, region), tier))
    .filter((f): f is BoardLayout => f != null && f.cells.some((c) => c.items.some((i) => i.widget === item.widget)))
    .map((f, n) => ({ f, n, score: likeness(layout, f, item.widget) }))
    .sort((a, b) => b.score - a.score || a.n - b.n)
  type Place = { anchor: string; target: (key: string) => Exclude<MoveTarget, { to: 'edge' }> | { to: 'row'; anchor: string; side: 'above' | 'below' }; fits?: (host: BoardCell) => boolean }
  for (const { f } of refs) {
    const cell = f.cells.find((c) => c.items.some((i) => i.widget === item.widget))!
    const n = cell.items.findIndex((i) => i.widget === item.widget)
    const places: Place[] = []
    if (cell.items.length > 1) {
      if (n > 0) places.push({ anchor: cell.items[n - 1].widget, target: (key) => (cell.tabs ? { to: 'tab', anchor: key } : { to: 'stack', anchor: key, where: 'after' }) })
      if (n < cell.items.length - 1) places.push({ anchor: cell.items[n + 1].widget, target: (key) => (cell.tabs ? { to: 'tab', anchor: key } : { to: 'stack', anchor: key, where: 'before' }) })
    } else {
      const rows = (c: BoardCell) => c.y === cell.y && c.h === cell.h
      const cols = (c: BoardCell) => c.x === cell.x && c.w === cell.w
      const sameRows = (host: BoardCell) => host.h === cell.h
      for (const c of f.cells.filter((c) => rows(c) && c.x + c.w === cell.x)) places.push({ anchor: c.items[0].widget, target: (key) => ({ to: 'split', anchor: key, side: 'right' }), fits: sameRows })
      for (const c of f.cells.filter((c) => rows(c) && c.x === cell.x + cell.w)) places.push({ anchor: c.items[0].widget, target: (key) => ({ to: 'split', anchor: key, side: 'left' }), fits: sameRows })
      for (const c of f.cells.filter((c) => cols(c) && c.y + c.h === cell.y)) places.push({ anchor: c.items[0].widget, target: (key) => ({ to: 'row', anchor: key, side: 'below' }) })
      for (const c of f.cells.filter((c) => cols(c) && c.y === cell.y + cell.h)) places.push({ anchor: c.items[0].widget, target: (key) => ({ to: 'row', anchor: key, side: 'above' }) })
    }
    for (const p of places) {
      const host = layout.cells.find((c) => c.items.some((i) => i.widget === p.anchor))
      if (!host || (p.fits && !p.fits(host))) continue
      const target = p.target(host.items.find((i) => i.widget === p.anchor)!.key)
      if (target.to !== 'split' && target.to !== 'row' && fixed(host)) continue
      const put = target.to === 'row' ? splitRow(layout, item, host, target.side, sizingOf(ctx.catalog)) : putBeside(layout, item, target)
      if (typeof put !== 'string') return put
    }
  }
  return null
}

/** A layout with an item in a row track of its own over or under `anchor`, across `anchor`'s columns: every other
 *  cell crossing the anchor's edge row spans the new track too, so the grid stays tiled. The new track takes half of
 *  that row's share where the layout has row shares. Refused ('limit') where a cell would then span more than a cell
 *  may, or where a cell of strips would (it is one row tall, and the room it could not take would be left empty). */
function splitRow(layout: BoardLayout, item: BoardItem, anchor: BoardCell, side: 'above' | 'below', sizing: ReturnType<typeof sizingOf>): BoardLayout | 'limit' {
  const donor = side === 'above' ? anchor.y : anchor.y + anchor.h - 1
  const y = side === 'above' ? donor : donor + 1
  const crossing = (c: BoardCell) => c !== anchor && c.y <= donor && donor < c.y + c.h
  if (layout.cells.some((c) => crossing(c) && (c.h >= MAX_SPAN || cellRole(c, sizing) === 'content'))) return 'limit'
  const cells = layout.cells.map((c) => {
    if (c === anchor) return side === 'above' ? { ...c, y: c.y + 1 } : c
    if (crossing(c)) return { ...c, h: c.h + 1 }
    return c.y > donor ? { ...c, y: c.y + 1 } : c
  })
  const out: BoardLayout = { ...layout, cells: [...cells, { x: anchor.x, y, w: anchor.w, h: 1, items: [item] }] }
  if (layout.rowWeights) {
    const weights = Array.from({ length: rowCount(layout) }, (_, i) => layout.rowWeights![i] ?? 1)
    const half = Math.max(TRACK_WEIGHT_MIN, weights[donor] / 2)
    weights.splice(donor, 1, half, half)
    out.rowWeights = weights
  }
  return out
}

/**
 * Put a widget on a board, at every size it is arranged at (see the header). `region`: the canvas, or the head of
 * an operating frame for a widget that may stand above the transmit strip. `key`: its key on the board, for a
 * widget that may stand more than once; its id otherwise.
 */
export function addWidget(board: Board, widget: string, ctx: EditContext, region: BoardRegion = 'canvas', key = widget): EditResult {
  const spec = ctx.catalog.get(widget)
  if (!spec) return { ok: false, reason: 'unknown' }
  if (spec.unlisted) return { ok: false, reason: 'unlisted' }
  if (!widgetAllowed(spec, board.frame)) return { ok: false, reason: !isOperatingFrame(board.frame) && spec.transmits !== 'never' ? 'transmits' : 'frame' }
  if (spec.homes && ctx.home !== undefined && !spec.homes.includes(ctx.home)) return { ok: false, reason: 'home' }
  if (region === 'head' && (!isOperatingFrame(board.frame) || !mayStandInHead(spec))) return { ok: false, reason: 'head' }
  const on = allItems(board)
  if (!spec.multiple && on.some((i) => i.widget === widget)) return { ok: false, reason: 'copy' }
  if (on.some((i) => i.key === key)) return { ok: false, reason: 'copy' }
  const src = regionOf(board, region)
  // Every size the region is arranged at. A region arranged at none yet gets one arrangement: the head's at the
  // narrowest size (every wider one reads it), the canvas's at the widest.
  const tiers = BOARD_TIERS.filter((t) => src[t])
  const at: BoardTier[] = tiers.length > 0 ? tiers : [region === 'head' ? 'xs' : 'xl']
  if (at.some((t) => (src[t]?.cells ?? []).reduce((n, c) => n + c.items.length, 0) >= MAX_ITEMS)) return { ok: false, reason: 'full' }
  const next: Partial<Record<BoardTier, BoardLayout>> = { ...src }
  // A cell nothing is put into: the screen's own table's, and the cell of what every board must hold (see `moveWidget`).
  const holdsFixed = (c: BoardCell) => c.items.some((i) => ctx.catalog.get(i.widget)?.fixed || ctx.catalog.get(i.widget)?.required)
  for (const t of at) next[t] = putBack(board, src[t], { key, widget }, region, t, ctx, holdsFixed) ?? placed(src[t], { key, widget }, spec.role === 'content', holdsFixed)
  return gated(region === 'head' ? { ...board, head: next } : { ...board, layouts: next }, ctx, board)
}

/** Take a widget off a board, at every size and in both regions, by its key (its id, for a widget that stands
 *  once). Its cell closes up where it stood alone, and its options go with it. */
export function removeWidget(board: Board, key: string, ctx: EditContext): EditResult {
  const item = allItems(board).find((i) => i.key === key)
  if (!item) return { ok: false, reason: 'missing' }
  if (ctx.catalog.get(item.widget)?.permanent || ctx.catalog.get(item.widget)?.fixed) return { ok: false, reason: 'permanent' }
  const without = (r: Partial<Record<BoardTier, BoardLayout>>) => {
    const out: Partial<Record<BoardTier, BoardLayout>> = {}
    for (const t of BOARD_TIERS) {
      const l = r[t]
      if (!l) continue
      const cells = l.cells
        .map((c) => ({ ...c, items: c.items.filter((i) => i.key !== key) }))
        .filter((c) => c.items.length > 0)
        .map((c) => (c.tabs && c.items.length < 2 ? (({ tabs: _tabs, ...rest }) => rest)(c) : c))
      out[t] = { ...l, cells }
    }
    return out
  }
  const next: Board = { ...board, layouts: without(board.layouts) }
  if (board.head) next.head = without(board.head)
  if (board.settings && key in board.settings) {
    const { [key]: _gone, ...rest } = board.settings
    if (Object.keys(rest).length > 0) next.settings = rest
    else delete next.settings
  }
  return gated(next, ctx, board)
}

/**
 * Put another widget where one stands: the item of that key keeps its place, its key and its share at every size,
 * and shows `widget` instead (a box's picker). Refused, before anything changes, for what `addWidget` would refuse;
 * a feed cannot take a strip's place above the transmit strip unless it may stand there, nor a strip a feed's.
 */
export function replaceWidget(board: Board, key: string, widget: string, ctx: EditContext): EditResult {
  const on = allItems(board)
  const was = on.find((i) => i.key === key)
  if (!was) return { ok: false, reason: 'missing' }
  if (was.widget === widget) return { ok: false, reason: 'unchanged' }
  if (ctx.catalog.get(was.widget)?.permanent || ctx.catalog.get(was.widget)?.fixed) return { ok: false, reason: 'permanent' }
  const spec = ctx.catalog.get(widget)
  if (!spec) return { ok: false, reason: 'unknown' }
  if (spec.unlisted) return { ok: false, reason: 'unlisted' }
  if (!widgetAllowed(spec, board.frame)) return { ok: false, reason: !isOperatingFrame(board.frame) && spec.transmits !== 'never' ? 'transmits' : 'frame' }
  if (spec.homes && ctx.home !== undefined && !spec.homes.includes(ctx.home)) return { ok: false, reason: 'home' }
  if (!spec.multiple && on.some((i) => i.widget === widget)) return { ok: false, reason: 'copy' }
  const inHead = BOARD_TIERS.some((t) => board.head?.[t]?.cells.some((c) => c.items.some((i) => i.key === key)))
  if (inHead && !mayStandInHead(spec)) return { ok: false, reason: 'head' }
  const swap = (r: Partial<Record<BoardTier, BoardLayout>>) => {
    const out: Partial<Record<BoardTier, BoardLayout>> = {}
    for (const t of BOARD_TIERS) {
      const l = r[t]
      if (l) out[t] = { ...l, cells: l.cells.map((c) => ({ ...c, items: c.items.map((i) => (i.key === key ? { ...i, widget } : i)) })) }
    }
    return out
  }
  const next: Board = { ...board, layouts: swap(board.layouts) }
  if (board.head) next.head = swap(board.head)
  // The options were the other widget's.
  if (board.settings && key in board.settings) {
    const { [key]: _gone, ...rest } = board.settings
    if (Object.keys(rest).length > 0) next.settings = rest
    else delete next.settings
  }
  return gated(next, ctx, board)
}

/** Whether a widget is on a board, at any size, in either region. */
export function boardHas(board: Board, widget: string): boolean {
  return allItems(board).some((i) => i.widget === widget)
}

// ── ONE SIZE'S ARRANGEMENT ─────────────────────────────────────────────────────────────────────────────────────

/** The arrangement a region draws at a size: its own, else the one it draws there (see the header). */
export function arrangementAt(board: Board, region: BoardRegion, tier: BoardTier): BoardLayout | null {
  return layoutForTier(regionOf(board, region), tier)
}

/** The board with a region's arrangement at one size replaced. */
function withArrangement(board: Board, region: BoardRegion, tier: BoardTier, layout: BoardLayout): Board {
  return region === 'head' ? { ...board, head: { ...(board.head ?? {}), [tier]: layout } } : { ...board, layouts: { ...board.layouts, [tier]: layout } }
}

/** Where a key stands in a layout: its cell and its place in the stack. */
function locate(layout: BoardLayout, key: string): { cell: BoardCell; index: number } | null {
  for (const cell of layout.cells) {
    const index = cell.items.findIndex((i) => i.key === key)
    if (index >= 0) return { cell, index }
  }
  return null
}

/** A layout without one item; its cell goes with it where it stood alone, a tabbed cell down to one is plain. */
function without(layout: BoardLayout, key: string): BoardLayout {
  const cells = layout.cells
    .map((c) => (c.items.some((i) => i.key === key) ? { ...c, items: c.items.filter((i) => i.key !== key) } : c))
    .filter((c) => c.items.length > 0)
    .map((c) => (c.tabs && c.items.length < 2 ? (({ tabs: _tabs, ...rest }) => rest)(c) : c))
  return { ...layout, cells }
}

// ── MOVE ───────────────────────────────────────────────────────────────────────────────────────────────────────

/** Where a moved widget goes (see the header). `anchor` is the key of a widget already there. */
export type MoveTarget =
  /** Into the anchor's stack, above or below it (a panel's top or bottom zone). */
  | { to: 'stack'; anchor: string; where: 'before' | 'after' }
  /** Into the anchor's cell as a tab beside it (a panel's centre). */
  | { to: 'tab'; anchor: string }
  /** Half of the anchor's column, to its left or right (a panel's left or right zone). */
  | { to: 'split'; anchor: string; side: 'left' | 'right' }
  /** A column of its own at the left or right edge, or a row of its own across the top or the foot. */
  | { to: 'edge'; side: 'left' | 'right' | 'top' | 'bottom' }

/** A layout with one more column track at `at`, taking half of track `donor`'s share. Every cell over the donor
 *  spans the new track too, but for `keep`, which stays the width it was beside it. */
function splitColumn(layout: BoardLayout, donor: number, side: 'left' | 'right', keep: BoardCell): { layout: BoardLayout; x: number } {
  const x = side === 'left' ? donor : donor + 1
  const cells = layout.cells.map((c) => {
    if (c === keep) return side === 'left' ? { ...c, x: c.x + 1 } : c
    if (c.x <= donor && donor < c.x + c.w) return { ...c, w: c.w + 1 }
    return c.x > donor ? { ...c, x: c.x + 1 } : c
  })
  const weights = Array.from({ length: layout.cols }, (_, i) => layout.colWeights?.[i] ?? 1)
  const half = Math.max(TRACK_WEIGHT_MIN, weights[donor] / 2)
  weights.splice(donor, 1, half, half)
  return { layout: { ...layout, cols: layout.cols + 1, cells, colWeights: weights }, x }
}

/** A layout with an item put beside an anchor already in it (see `MoveTarget`): in its stack, as its tab, or in half
 *  of its column. What a move and a panel put back both do. */
function putBeside(base: BoardLayout, item: BoardItem, target: Exclude<MoveTarget, { to: 'edge' }>): BoardLayout | 'missing' | 'limit' {
  const at = locate(base, target.anchor)
  if (!at) return 'missing'
  if (target.to === 'split') {
    if (base.cols >= MAX_COLS) return 'limit'
    const donor = target.side === 'left' ? at.cell.x : at.cell.x + at.cell.w - 1
    const split = splitColumn(base, donor, target.side, at.cell)
    return { ...split.layout, cells: [...split.layout.cells, { x: split.x, y: at.cell.y, w: 1, h: at.cell.h, items: [item] }] }
  }
  const index = target.to === 'tab' || target.where === 'after' ? at.index + 1 : at.index
  return {
    ...base,
    cells: base.cells.map((c) => {
      if (c !== at.cell) return c
      const items = [...c.items.slice(0, index), item, ...c.items.slice(index)]
      return target.to === 'tab' ? { ...c, items, tabs: true as const } : { ...c, items }
    }),
  }
}

/**
 * Move a widget at one size (see the header): out of where it stands and to `target`, in `region` (the canvas,
 * or the head for a widget that may stand above the transmit strip). At every other size it stays where it is.
 */
export function moveWidget(board: Board, key: string, target: MoveTarget, ctx: EditContext, tier: BoardTier, region: BoardRegion = 'canvas'): EditResult {
  const from: BoardRegion | null = arrangementAt(board, 'canvas', tier) && locate(arrangementAt(board, 'canvas', tier)!, key) ? 'canvas' : arrangementAt(board, 'head', tier) && locate(arrangementAt(board, 'head', tier)!, key) ? 'head' : null
  if (from == null) return { ok: false, reason: 'missing' }
  const item = locate(arrangementAt(board, from, tier)!, key)!.cell.items.find((i) => i.key === key)!
  const spec = ctx.catalog.get(item.widget)
  if (!spec) return { ok: false, reason: 'unknown' }
  if (region === 'head' && (!isOperatingFrame(board.frame) || !mayStandInHead(spec))) return { ok: false, reason: 'head' }
  if ('anchor' in target && target.anchor === key) return { ok: false, reason: 'unchanged' }
  // The screen's own table stays where it is, and nothing is stacked into its cell or tabbed with it (see `fixed`):
  // a panel beside it takes a column of its own.
  if (spec.fixed) return { ok: false, reason: 'permanent' }
  // What every board of the screen holds (`required`: the radio line) moves and resizes, and is never put in a tab or a
  // stack, nor is anything tabbed or stacked onto it: in a tab stack only one panel is drawn, and a feed leads its
  // stack, so the line behind a waterfall's tab would be on the board and not on the screen. Beside it is a place.
  if (spec.required && target.to !== 'split' && target.to !== 'edge') return { ok: false, reason: 'permanent' }
  if ('anchor' in target && target.to !== 'split') {
    const anchored = allItems(board).find((i) => i.key === target.anchor)
    const of = anchored ? ctx.catalog.get(anchored.widget) : undefined
    if (of?.fixed || of?.required) return { ok: false, reason: 'permanent' }
  }
  // Out of where it stands, at this size.
  let next = withArrangement(board, from, tier, without(arrangementAt(board, from, tier)!, key))
  const base = arrangementAt(next, region, tier) ?? { cols: 1, cells: [] }
  let layout: BoardLayout
  if (target.to === 'edge') {
    const rows = rowCount(base)
    if (base.cells.length === 0) layout = { cols: 1, cells: [{ x: 0, y: 0, w: 1, h: 1, items: [item] }] }
    else if (target.side === 'left' || target.side === 'right') {
      if (base.cols >= MAX_COLS) return { ok: false, reason: 'limit' }
      const x = target.side === 'left' ? 0 : base.cols
      const weights = Array.from({ length: base.cols }, (_, i) => base.colWeights?.[i] ?? 1)
      weights.splice(x, 0, 1)
      layout = { ...base, cols: base.cols + 1, colWeights: weights, cells: [...base.cells.map((c) => (target.side === 'left' ? { ...c, x: c.x + 1 } : c)), { x, y: 0, w: 1, h: Math.min(MAX_SPAN, Math.max(1, rows)), items: [item] }] }
    } else {
      const top = target.side === 'top'
      const weights = base.rowWeights ? Array.from({ length: rows }, (_, i) => base.rowWeights![i] ?? 1) : undefined
      if (weights) weights.splice(top ? 0 : rows, 0, 1)
      layout = { ...base, ...(weights ? { rowWeights: weights } : {}), cells: [...base.cells.map((c) => (top ? { ...c, y: c.y + 1 } : c)), { x: 0, y: top ? 0 : rows, w: base.cols, h: 1, items: [item] }] }
    }
  } else {
    const put = putBeside(base, item, target)
    if (typeof put === 'string') return { ok: false, reason: put }
    layout = put
  }
  next = withArrangement(next, region, tier, layout)
  return gated(next, ctx, board)
}

// ── RESIZE ─────────────────────────────────────────────────────────────────────────────────────────────────────

/** The guide: a canvas is 24 units wide, and a column's weight is its units ÷ 3. */
export const GUIDE_UNITS = 24
const UNIT_WEIGHT = 3

/** Each column track's width in guide units: the tracks' shares of 24, each at least one, summing to 24 (the
 *  largest remainders take what rounding leaves). */
export function columnUnits(layout: BoardLayout): number[] {
  const w = Array.from({ length: layout.cols }, (_, i) => layout.colWeights?.[i] ?? 1)
  const total = w.reduce((a, b) => a + b, 0)
  const exact = w.map((x) => (x / total) * GUIDE_UNITS)
  const units = exact.map((x) => Math.max(1, Math.floor(x)))
  let left = GUIDE_UNITS - units.reduce((a, b) => a + b, 0)
  const order = exact.map((x, i) => [x - Math.floor(x), i] as const).sort((a, b) => b[0] - a[0] || a[1] - b[1])
  for (let n = 0; left > 0; n++, left--) units[order[n % order.length][1]]++
  // More than 24 tracks' worth of minimums cannot happen (twelve tracks at most); too many units come off the widest.
  for (; left < 0; left++) units[units.indexOf(Math.max(...units))]--
  return units
}

/**
 * Drag the bar between column track `divider` and the one after it by whole guide units at one size (to the right
 * is positive). Every track is then stored at its units ÷ 3. Refused at a track's last unit (`limit`) and where a
 * panel would be narrower than its minimum on the canvas in hand (`no-room`).
 */
export function resizeColumns(board: Board, divider: number, units: number, ctx: EditContext, tier: BoardTier, region: BoardRegion = 'canvas'): EditResult {
  const layout = arrangementAt(board, region, tier)
  if (!layout || !Number.isInteger(divider) || divider < 0 || divider >= layout.cols - 1) return { ok: false, reason: 'missing' }
  if (!Number.isInteger(units) || units === 0) return { ok: false, reason: 'unchanged' }
  const u = columnUnits(layout)
  u[divider] += units
  u[divider + 1] -= units
  if (u[divider] < 1 || u[divider + 1] < 1) return { ok: false, reason: 'limit' }
  const res = gated(withArrangement(board, region, tier, { ...layout, colWeights: u.map((x) => x / UNIT_WEIGHT) }), ctx, board)
  // The window in hand: a track dragged under its panel's minimum would stand on its floor, wider than it was
  // dragged to. That is where the drag stops.
  if (res.ok && ctx.canvas && region === 'canvas') {
    const was = new Set(pinnedTracks(layout, ctx.canvas, ctx.catalog))
    if (pinnedTracks(res.board.layouts[tier]!, ctx.canvas, ctx.catalog).some((x) => !was.has(x))) return { ok: false, reason: 'no-room' }
  }
  return res
}

/**
 * One guide unit wider or narrower for the column a widget stands in, at one size (`units` > 0: wider): it trades
 * with the column on its right, and the last column with the one on its left. What the keyboard's width keys do.
 */
export function resizeColumnOf(board: Board, key: string, units: number, ctx: EditContext, tier: BoardTier, region: BoardRegion = 'canvas'): EditResult {
  const layout = arrangementAt(board, region, tier)
  const at = layout ? locate(layout, key) : null
  if (!layout || !at) return { ok: false, reason: 'missing' }
  if (layout.cols < 2) return { ok: false, reason: 'limit' }
  const right = at.cell.x + at.cell.w - 1
  return right < layout.cols - 1 ? resizeColumns(board, right, units, ctx, tier, region) : resizeColumns(board, at.cell.x - 1, -units, ctx, tier, region)
}

/** Two neighbours' shares after a drag of whole twelfths of what they have together, or null at an end. */
function twelfths(a: number, b: number, steps: number): [number, number] | null {
  const sum = a + b
  const now = Math.min(11, Math.max(1, Math.round((a / sum) * 12)))
  const to = now + steps
  if (to < 1 || to > 11) return null
  const first = (sum * to) / 12
  const second = sum - first
  if (first < TRACK_WEIGHT_MIN || second < TRACK_WEIGHT_MIN || first > TRACK_WEIGHT_MAX || second > TRACK_WEIGHT_MAX) return null
  return [Number(first.toFixed(4)), Number(second.toFixed(4))]
}

/**
 * Drag the bar between row track `divider` and the one after it by twelfths of the height the two share (down is
 * positive), at one size. Both rows must share height: a row of strips is its content's (`rigid`).
 */
export function resizeRows(board: Board, divider: number, steps: number, ctx: EditContext, tier: BoardTier, region: BoardRegion = 'canvas'): EditResult {
  const layout = arrangementAt(board, region, tier)
  const rows = layout ? rowCount(layout) : 0
  if (!layout || !Number.isInteger(divider) || divider < 0 || divider >= rows - 1) return { ok: false, reason: 'missing' }
  if (!Number.isInteger(steps) || steps === 0) return { ok: false, reason: 'unchanged' }
  const { kinds } = rowKinds(layout, sizingOf(ctx.catalog))
  if (kinds[divider] !== 'fr' || kinds[divider + 1] !== 'fr') return { ok: false, reason: 'rigid' }
  const w = Array.from({ length: rows }, (_, i) => layout.rowWeights?.[i] ?? 1)
  const next = twelfths(w[divider], w[divider + 1], steps)
  if (!next) return { ok: false, reason: 'limit' }
  ;[w[divider], w[divider + 1]] = next
  return gated(withArrangement(board, region, tier, { ...layout, rowWeights: w }), ctx, board)
}

/**
 * Drag the bar under a feed in its stack by twelfths of the height it shares with the next feed below it (else
 * the one above), at one size. A strip is its own height (`rigid`); a feed alone among strips has nothing to
 * trade with (`rigid`).
 */
export function resizeStack(board: Board, key: string, steps: number, ctx: EditContext, tier: BoardTier, region: BoardRegion = 'canvas'): EditResult {
  const layout = arrangementAt(board, region, tier)
  const at = layout ? locate(layout, key) : null
  if (!layout || !at) return { ok: false, reason: 'missing' }
  if (!Number.isInteger(steps) || steps === 0) return { ok: false, reason: 'unchanged' }
  const feed = (i: BoardItem) => ctx.catalog.get(i.widget)?.role === 'fill'
  if (!feed(at.cell.items[at.index]) || at.cell.tabs) return { ok: false, reason: 'rigid' }
  const below = at.cell.items.findIndex((i, n) => n > at.index && feed(i))
  let above = -1
  for (let n = at.index - 1; n >= 0; n--) if (feed(at.cell.items[n])) { above = n; break }
  const other = below >= 0 ? below : above
  if (other < 0) return { ok: false, reason: 'rigid' }
  const [first, second] = other > at.index ? [at.index, other] : [other, at.index]
  const next = twelfths(at.cell.items[first].weight ?? 1, at.cell.items[second].weight ?? 1, other > at.index ? steps : -steps)
  if (!next) return { ok: false, reason: 'limit' }
  const items = at.cell.items.map((i, n) => (n === first ? { ...i, weight: next[0] } : n === second ? { ...i, weight: next[1] } : i))
  return gated(withArrangement(board, region, tier, { ...layout, cells: layout.cells.map((c) => (c === at.cell ? { ...c, items } : c)) }), ctx, board)
}

/** The head's height at one size, in em, as the gate keeps it (hundredths, inside its range: a divider let go stays
 *  where it was let go); null puts the factory height back. An operating frame only (`head`). */
export function setHeadFill(board: Board, tier: BoardTier, em: number | null, ctx: EditContext): EditResult {
  if (!isOperatingFrame(board.frame)) return { ok: false, reason: 'head' }
  const fill = { ...(board.headFill ?? {}) }
  if (em == null) delete fill[tier]
  else {
    const v = headFillValue(em)
    if (v == null) return { ok: false, reason: 'limit' }
    fill[tier] = v
  }
  const next: Board = { ...board, headFill: fill }
  if (Object.keys(fill).length === 0) delete next.headFill
  return gated(next, ctx, board)
}

/** Use one size's arrangement at every size: the region keeps that arrangement alone, so every wider size draws it
 *  as it is and every narrower one draws it merged down (boardGrid `layoutForTier`, `resolveLayout`). */
export function useEverywhere(board: Board, tier: BoardTier, ctx: EditContext, region: BoardRegion = 'canvas'): EditResult {
  const layout = arrangementAt(board, region, tier)
  if (!layout) return { ok: false, reason: 'missing' }
  return gated(region === 'head' ? { ...board, head: { [tier]: layout } } : { ...board, layouts: { [tier]: layout } }, ctx, board)
}

/**
 * A board with what it holds put back as a snapshot of it had it (an undo, a redo, Revert): the arrangement of both
 * regions at every size, the head's heights and the widgets' options. Its id, name, frame, base and tags stay its
 * own, so a copy undone to the factory board it was made from is still the operator's board. Through the gate.
 */
export function restoreBoard(board: Board, snapshot: Board, ctx: EditContext): EditResult {
  if (snapshot.frame !== board.frame) return { ok: false, reason: 'frame' }
  const { head: _head, headFill: _fill, settings: _settings, ...rest } = board
  const next: Board = { ...rest, layouts: snapshot.layouts }
  if (snapshot.head) next.head = snapshot.head
  if (snapshot.headFill) next.headFill = snapshot.headFill
  if (snapshot.settings) next.settings = snapshot.settings
  return gated(next, ctx, board)
}

/**
 * Set some of a placement's options (the ⚙ of a panel). Each value is held to what its widget declares
 * (`BoardWidgetSpec.options`): a key it does not declare is refused (`unknown`), a value is brought into range, and
 * one back at its default is no longer stored. `null` puts an option back to its default.
 */
export function setWidgetOptions(board: Board, key: string, patch: Readonly<Record<string, number | boolean | string | readonly string[] | null>>, ctx: EditContext): EditResult {
  const item = allItems(board).find((i) => i.key === key)
  if (!item) return { ok: false, reason: 'missing' }
  const options = ctx.catalog.get(item.widget)?.options ?? []
  const now: Record<string, unknown> = { ...(settingsOf(board, key) ?? {}) }
  for (const [k, v] of Object.entries(patch)) {
    const opt = options.find((o) => o.key === k)
    if (!opt) return { ok: false, reason: 'unknown' }
    if (v === null) delete now[k]
    else if (clampOption(opt, v) === undefined) return { ok: false, reason: 'limit' }
    else now[k] = v
  }
  const rest = { ...(board.settings ?? {}) }
  delete rest[key]
  const mine = clampOptions(now, options)
  const settings = Object.keys(mine).length > 0 ? { ...rest, [key]: mine } : rest
  const { settings: _was, ...bare } = board
  return gated(Object.keys(settings).length > 0 ? { ...bare, settings } : bare, ctx, board)
}

// ── UNDO ───────────────────────────────────────────────────────────────────────────────────────────────────────

/** How many steps back an editor remembers. */
export const HISTORY_MAX = 50

/** A board's edits in one visit to edit mode: what it was on entry (`entry`, what Revert puts back), the steps
 *  that can be undone and the ones that can be redone. Pure: every function answers a new history. */
export interface EditHistory {
  entry: Board
  past: Board[]
  present: Board
  future: Board[]
}

export const startHistory = (board: Board): EditHistory => ({ entry: board, past: [], present: board, future: [] })

/** A new step: the board an edit answered. What could be redone is forgotten; the oldest step past the cap goes. */
export function pushEdit(h: EditHistory, board: Board): EditHistory {
  return { entry: h.entry, past: [...h.past, h.present].slice(-HISTORY_MAX), present: board, future: [] }
}

export function undoEdit(h: EditHistory): EditHistory {
  if (h.past.length === 0) return h
  return { entry: h.entry, past: h.past.slice(0, -1), present: h.past[h.past.length - 1], future: [h.present, ...h.future] }
}

export function redoEdit(h: EditHistory): EditHistory {
  if (h.future.length === 0) return h
  return { entry: h.entry, past: [...h.past, h.present], present: h.future[0], future: h.future.slice(1) }
}

/** Revert: the board as it was when edit mode was entered, as one more step (so it can be undone too). */
export function revertEdits(h: EditHistory): EditHistory {
  return JSON.stringify(h.present) === JSON.stringify(h.entry) ? h : pushEdit(h, h.entry)
}
