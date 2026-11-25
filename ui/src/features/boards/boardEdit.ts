// WHAT AN EDIT DOES TO A BOARD — pure operations, each taking a board and answering a NEW board that has passed
// the gate (features/boards/boardSchema `coerceBoard`), or a refusal with its reason. The first two are here: put
// a widget on a board and take one off, which is what a tick in ⊞ Panels does; the move, split, resize and undo
// operations of the editor join this module.
//
// WHAT THIS MODULE GUARANTEES
//   · THE REGION IS TYPED `'head' | 'canvas'`. No operation has a parameter that could name the transmit strip
//     or the dock, a board has no field for either (the frame decides them from code), and every answer has been
//     through the gate: so no edit can name, move, hide or cover a transmit control.
//   · ONLY WHAT THE GATE WOULD KEEP IS PLACED. A widget the catalogue lacks, one its frame may not host (another
//     mode's pane, a sender on a free board), one bound to another home, a second copy of a widget that stands
//     once, a strip above the transmit strip that does not say it may stand there: each is REFUSED with its
//     reason before anything is changed, never placed and silently dropped.
//   · ADD AND REMOVE APPLY AT EVERY SIZE. A widget is added to every size the board is arranged at, at its
//     default place there (a strip at the top of the last column, a feed at its foot, in a tabbed cell as one
//     more tab), and removed from every size and both regions; its cell closes up where it stood alone.
//   · THE BOARD HANDED IN IS NEVER CHANGED, and an edit that changes nothing answers `unchanged`.
import { BOARD_TIERS, MAX_ITEMS, type BoardCell, type BoardItem, type BoardLayout, type BoardTier } from './boardGrid'
import { coerceBoard, mayStandInHead, widgetAllowed, type Board, type BoardCatalog, type CoerceOptions } from './boardSchema'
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

export type EditResult = { ok: true; board: Board } | { ok: false; reason: EditRefusal }

/** What every edit needs beside the board: the catalogue it is read with, and what the gate is told. */
export interface EditContext {
  catalog: BoardCatalog
  /** The home the board is kept in (features/boards/homes): a widget bound to another is refused. */
  home?: string
  factoryIds?: CoerceOptions['factoryIds']
}

const regionOf = (board: Board, region: BoardRegion) => (region === 'head' ? (board.head ?? {}) : board.layouts)

/** Every item of a board, in both regions, at every size. */
function allItems(board: Board): BoardItem[] {
  return [board.head ?? {}, board.layouts].flatMap((r) => BOARD_TIERS.flatMap((t) => (r[t]?.cells ?? []).flatMap((c) => c.items)))
}

/** The edited board through the gate: what an edit answers (see the header). */
function gated(board: Board, ctx: EditContext, before: Board): EditResult {
  const res = coerceBoard(board, ctx.catalog, { home: ctx.home, factoryIds: ctx.factoryIds })
  // The gate keeps a stored id, and an edit of a factory board is its copy's to make (boardLibrary `copyOf`).
  if (!res.ok) return { ok: false, reason: 'unknown' }
  const next = { ...res.board, id: before.id }
  return JSON.stringify(next) === JSON.stringify(before) ? { ok: false, reason: 'unchanged' } : { ok: true, board: next }
}

/** A widget's default place in a layout (see the header): the layout with the item added. */
function placed(layout: BoardLayout | undefined, item: BoardItem, strip: boolean): BoardLayout {
  if (!layout || layout.cells.length === 0) return { cols: 1, cells: [{ x: 0, y: 0, w: 1, h: 1, items: [item] }] }
  const lastX = Math.max(...layout.cells.map((c) => c.x + c.w - 1))
  const column = layout.cells.filter((c) => c.x + c.w - 1 === lastX)
  // A strip joins the column's top cell, at its head; a feed the column's lowest cell, at its foot.
  const target = column.reduce((a, c) => (strip ? (c.y < a.y ? c : a) : c.y >= a.y ? c : a))
  const cells: BoardCell[] = layout.cells.map((c) => (c === target ? { ...c, items: strip && !c.tabs ? [item, ...c.items] : [...c.items, item] } : c))
  return { ...layout, cells }
}

/**
 * Put a widget on a board, at every size it is arranged at (see the header). `region`: the canvas, or the head of
 * an operating frame for a widget that may stand above the transmit strip. `key`: its key on the board, for a
 * widget that may stand more than once; its id otherwise.
 */
export function addWidget(board: Board, widget: string, ctx: EditContext, region: BoardRegion = 'canvas', key = widget): EditResult {
  const spec = ctx.catalog.get(widget)
  if (!spec) return { ok: false, reason: 'unknown' }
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
  for (const t of at) next[t] = placed(src[t], { key, widget }, spec.role === 'content')
  return gated(region === 'head' ? { ...board, head: next } : { ...board, layouts: next }, ctx, board)
}

/** Take a widget off a board, at every size and in both regions, by its key (its id, for a widget that stands
 *  once). Its cell closes up where it stood alone, and its options go with it. */
export function removeWidget(board: Board, key: string, ctx: EditContext): EditResult {
  if (!allItems(board).some((i) => i.key === key)) return { ok: false, reason: 'missing' }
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
  const spec = ctx.catalog.get(widget)
  if (!spec) return { ok: false, reason: 'unknown' }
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
