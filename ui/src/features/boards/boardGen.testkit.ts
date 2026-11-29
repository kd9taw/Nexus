// GENERATED BOARDS FOR THE SAFETY TESTS — the boards the generated-board safety tests draw in every
// operating frame: the jsdom half (features/boards/boards.safety.test.tsx) and the real-Chrome half
// (ui/probe/boardsafety-probe.mjs, through src/probe/boardsafety.tsx). Both read the boards from here,
// so a seed that fails in one names the same board in the other. Nothing here is a test of its own,
// and nothing here imports a test runner: the probe page bundles it.
//
// WHAT IT GUARANTEES
//   · THE CATALOGUE IS THE REAL WIDGET REGISTRY'S (features/widgets/registry `WIDGET_CATALOG`), each
//     entry with its own role, transmit class and frames. A board here can hold only what a board in
//     the app could.
//   · EVERY BOARD IS VALID AND IN THE STACK FORMAT: cells hold ordered stacks of widgets, and each
//     board passes the one gate (boardSchema `coerceBoard`) with nothing dropped; `frameBoards`
//     throws otherwise, so a generator bug is a red, never a quietly thinner sweep.
//   · REPRODUCIBLE AND DISTINCT: a board is a function of its frame's id (hashed) and its seed (boards.testkit
//     `rng`), so a seed names one board, and no two frames share one.
//   · THE TWO ENDS ARE ALWAYS SWEPT: the empty board and the fullest one (every widget the frame
//     may host, in stacks, at two tiers; filled to the item limit once a widget may stand twice).
// The jsdom half sweeps seeds 1-6 per frame, the Chrome half seeds 1-3 (each file's header says so).
import { WIDGET_CATALOG, type WidgetEntry } from '../widgets/registry'
import { BOARD_TIERS, MAX_COLS, MAX_ITEMS, MAX_SPAN, TRACK_WEIGHT_MAX, normalizeLayout, type BoardCell, type BoardTier } from './boardGrid'
import { coerceBoard, mayStandInHead, sizingOf, widgetAllowed, type Board, type BoardCatalog, type BoardWidgetSpec } from './boardSchema'
import { isOperatingFrame, type FrameId } from './frames'
import { rng } from './boards.testkit'

/** A planted entry as the board engine reads it: its own id, role and transmit class, any frame. */
export function specOf(w: Pick<WidgetEntry, 'id' | 'role' | 'transmits'>): BoardWidgetSpec {
  return { id: w.id, role: w.role, frames: 'any', transmits: w.transmits }
}

/** The board catalogue of the real registry. */
export const REGISTRY_CATALOG: BoardCatalog = WIDGET_CATALOG

/** The widgets a frame may host, in the registry's order. */
export function widgetsFor(frame: FrameId, catalog: BoardCatalog = REGISTRY_CATALOG): string[] {
  return catalog.ids.filter((id) => widgetAllowed(catalog.get(id)!, frame))
}

/** FNV-1a of a string: each frame's boards are seeded by its id, so no two frames draw the same boards. */
function hash(s: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0
  return h
}

/** The most column tracks a generated layout uses at each tier: the narrow tiers stay narrow, the widest
 *  reaches the engine's limit. */
const TIER_COLS: Readonly<Record<BoardTier, number>> = { xs: 2, sm: 3, md: 4, lg: 8, xl: MAX_COLS, xxl: MAX_COLS, xxxl: MAX_COLS }

/**
 * One generated board as written (raw), before the gate: what a stored record or a file would hold. Any
 * non-empty set of the five tiers is authored, each with its own stacks; spans reach the engine's limits
 * (`MAX_COLS` wide, `MAX_SPAN` tall, the gate clamps and packs them), stacks hold one to four widgets, a
 * board holds from one widget to every one the frame may host, and column, row and stack weights vary.
 */
export function rawBoard(frame: FrameId, seed: number, catalog: BoardCatalog = REGISTRY_CATALOG): Record<string, unknown> {
  const next = rng(hash(frame) ^ Math.imul(seed, 0x9e3779b1))
  const pick = (n: number) => Math.floor(next() * n)
  const all = widgetsFor(frame, catalog)
  // From one widget to every one the frame may host, and never more than a board holds at one size: past that the
  // gate leaves widgets out and names them, and a generated board is one that passes whole.
  // What every board of the frame must hold is not shuffled into the stacks: it stands in the canvas in a cell of its
  // own at every size written (below, and see `emptyRaw`). Stacked or tabbed with anything, the gate takes it out
  // and puts it back as a head of its own.
  const must = requiredFor(frame, catalog)
  const ids = [...all].filter((id) => !must.includes(id)).sort(() => next() - 0.5).slice(0, 1 + pick(Math.min(all.length - must.length, MAX_ITEMS - must.length)))
  const tiers = BOARD_TIERS.filter(() => next() < 0.5)
  if (tiers.length === 0) tiers.push(BOARD_TIERS[pick(BOARD_TIERS.length)])
  const layouts: Partial<Record<BoardTier, unknown>> = {}
  const weight = () => [0.5, 1, 2, 3, TRACK_WEIGHT_MAX][pick(5)]
  for (const tier of tiers) {
    const cols = 1 + pick(TIER_COLS[tier])
    const order = [...ids].sort(() => next() - 0.5)
    const cells: Array<Record<string, unknown>> = []
    for (let i = 0; i < order.length; ) {
      const size = Math.min(order.length - i, 1 + pick(4))
      const items = order.slice(i, i + size).map((widget) => {
        const item: Record<string, unknown> = { key: widget, widget }
        if (catalog.get(widget)!.role === 'fill' && next() < 0.3) item.weight = weight()
        return item
      })
      // Mostly small spans, now and then up to the limits.
      const w = next() < 0.85 ? 1 + pick(Math.min(2, cols)) : 1 + pick(MAX_COLS)
      const h = next() < 0.85 ? 1 + pick(3) : 1 + pick(MAX_SPAN)
      cells.push({ x: pick(cols), y: pick(8), w, h, items })
      i += size
    }
    for (const widget of must) cells.push({ x: pick(cols), y: pick(8), w: 1, h: 1, items: [{ key: widget, widget }] })
    const layout: Record<string, unknown> = { cols, cells }
    if (next() < 0.4) layout.colWeights = Array.from({ length: cols }, weight)
    if (next() < 0.4) layout.rowWeights = Array.from({ length: 1 + pick(8) }, weight)
    layouts[tier] = layout
  }
  return { v: 1, id: `gen-${frame}-${seed}`, name: `Generated ${frame} ${seed}`, frame, layouts }
}

/**
 * The fullest board a frame can hold, in stacks of columns at two tiers: every widget it may host, and,
 * where a widget may stand more than once, repeats of those up to the engine's item limit. A frame that may
 * host more widgets than one region's item limit (Phone and CW: the shared list and their own panes) puts as
 * many as are past the limit in its head, so the fullest board still holds every one of them. The head takes
 * only widgets that may stand above the transmit strip (boardSchema `mayStandInHead`: the gate would move any
 * other to the canvas, which is full).
 */
export function fullestRaw(frame: FrameId, catalog: BoardCatalog = REGISTRY_CATALOG): Record<string, unknown> {
  // (What every board must hold stands in a column of its own, alone: see `rawBoard`.)
  const must = requiredFor(frame, catalog)
  const ids = widgetsFor(frame, catalog).filter((id) => !must.includes(id))
  const repeatable = ids.filter((id) => catalog.get(id)!.multiple)
  const entry = (id: string) => ({ key: id, widget: id })
  // The last of the widgets that may stand in a head go there, as many as the canvas cannot hold.
  const room = MAX_ITEMS - must.length
  const headIds = ids.filter((id) => mayStandInHead(catalog.get(id)!)).slice(ids.length > room ? -(ids.length - room) : ids.length)
  if (ids.length - headIds.length > room) throw new Error(`the ${frame} frame may host more widgets than its canvas and its head hold`)
  const items: Array<{ key: string; widget: string }> = ids.filter((id) => !headIds.includes(id)).map(entry)
  const over = headIds.map(entry)
  for (let n = 2; repeatable.length > 0 && items.length < room; n++) {
    for (const id of repeatable) if (items.length < room) items.push({ key: `${id}-${n}`, widget: id })
  }
  const layoutOf = (of: typeof items, cols: number, own: readonly string[] = []) =>
    normalizeLayout({ cols: cols + (own.length ? 1 : 0), cells: [...Array.from({ length: cols }, (_, x) => ({ x, y: 0, w: 1, h: 1, items: of.filter((_, i) => i % cols === x) })), ...own.map((id, y) => ({ x: cols, y, w: 1, h: 1, items: [entry(id)] }))] }, sizingOf(catalog))
  const board: Record<string, unknown> = { v: 1, id: `full-${frame}`, name: `Fullest ${frame}`, frame, layouts: { xl: layoutOf(items, 6, must), sm: layoutOf(items, 2, must) } }
  if (over.length > 0) {
    if (!isOperatingFrame(frame)) throw new Error(`the ${frame} frame may host more widgets than a board holds, and has no head`)
    board.head = { xl: layoutOf(over, Math.min(6, over.length)), sm: layoutOf(over, Math.min(2, over.length)) }
  }
  return board
}

/** What every board of a frame must hold (boardSchema `required`: the radio line, where the frame has one). */
export function requiredFor(frame: FrameId, catalog: BoardCatalog = REGISTRY_CATALOG): string[] {
  return widgetsFor(frame, catalog).filter((id) => catalog.get(id)!.required === true)
}

/** The emptiest board a frame can draw: nothing but what every board of it must hold, in its canvas. In the CANVAS,
 *  as every generated board holds it, so none of them has a head: the gate would put a missing one back as a head of
 *  its own, and the transmit strip stands under the head, so boards with and without one could not be compared for
 *  where Stop TX stands. */
export function emptyRaw(frame: FrameId, catalog: BoardCatalog = REGISTRY_CATALOG): Record<string, unknown> {
  const items = requiredFor(frame, catalog).map((widget) => ({ key: widget, widget }))
  return { v: 1, id: `empty-${frame}`, name: `Empty ${frame}`, frame, layouts: { lg: { cols: 1, cells: items.length ? [{ x: 0, y: 0, w: 1, h: 1, items }] : [] } } }
}

/** A board through the gate; throws unless it passes whole (nothing dropped, nothing renamed). */
export function gated(raw: unknown, catalog: BoardCatalog = REGISTRY_CATALOG): Board {
  const res = coerceBoard(raw, catalog)
  if (!res.ok) throw new Error(`a generated board was refused: ${res.reason}`)
  if (res.dropped.length || res.droppedKeys.length) throw new Error(`a generated board lost ${[...res.dropped, ...res.droppedKeys].join(', ')}`)
  return res.board
}

export interface NamedBoard {
  /** `empty`, `full` or `seed<n>`: what the probe page is asked for. */
  name: string
  board: Board
}

/** The boards swept in a frame: the empty board, the fullest, and `n` seeded ones (seeds 1..n). */
export function frameBoards(frame: FrameId, n: number, catalog: BoardCatalog = REGISTRY_CATALOG): NamedBoard[] {
  return [
    { name: 'empty', board: gated(emptyRaw(frame, catalog), catalog) },
    { name: 'full', board: gated(fullestRaw(frame, catalog), catalog) },
    ...Array.from({ length: n }, (_, i) => ({ name: `seed${i + 1}`, board: gated(rawBoard(frame, i + 1, catalog), catalog) })),
  ]
}

/** A STORED BOARD THAT LACKS what every board of its frame must hold, as written before the gate: a feed in the canvas
 *  and, with `head`, another feed in a head of its own. The gate puts the missing panel back as the head's first row
 *  (boardSchema `required`), so what is drawn has a head no generated board has: the radio line alone (`putback`), or
 *  the radio line over a feed (`putbackhead`). On a frame that requires nothing they are plain boards. */
export function lackingRaw(frame: FrameId, head: boolean, catalog: BoardCatalog = REGISTRY_CATALOG): Record<string, unknown> {
  const must = requiredFor(frame, catalog)
  const feeds = widgetsFor(frame, catalog).filter((id) => !must.includes(id) && catalog.get(id)!.role === 'fill')
  const one = (widget: string) => ({ x: 0, y: 0, w: 1, h: 1, items: [{ key: widget, widget }] })
  const board: Record<string, unknown> = { v: 1, id: head ? `lacking-head-${frame}` : `lacking-${frame}`, name: `Lacking ${frame}`, frame, layouts: { xs: { cols: 1, cells: [one(feeds[0])] } } }
  if (head) board.head = { xs: { cols: 1, cells: [one(feeds[1])] } }
  return board
}

/** One board by the name `frameBoards` gives it; and `putback` and `putbackhead`, the two boards of `lackingRaw`. */
export function namedBoard(frame: FrameId, name: string, catalog: BoardCatalog = REGISTRY_CATALOG): Board {
  if (name === 'putback' || name === 'putbackhead') return gated(lackingRaw(frame, name === 'putbackhead', catalog), catalog)
  if (name === 'empty') return gated(emptyRaw(frame, catalog), catalog)
  if (name === 'full') return gated(fullestRaw(frame, catalog), catalog)
  const seed = Number(/^seed(\d+)$/.exec(name)?.[1])
  if (!Number.isInteger(seed) || seed < 1) throw new Error(`no generated board "${name}"`)
  return gated(rawBoard(frame, seed, catalog), catalog)
}

/** Every widget a board holds, in its canvas and its head, over every tier, once each. */
export function widgetsOn(board: Board): string[] {
  return [...new Set([...Object.values(board.layouts), ...Object.values(board.head ?? {})].flatMap((l) => (l?.cells ?? []).flatMap((c: BoardCell) => c.items.map((i) => i.widget))))]
}
