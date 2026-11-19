// GENERATED BOARDS FOR THE SAFETY TESTS — the boards the generated-board safety tests draw in every
// operating frame: the jsdom half (features/boards/boards.safety.test.tsx) and the real-Chrome half
// (ui/probe/boardsafety-probe.mjs, through src/probe/boardsafety.tsx). Both read the boards from here,
// so a seed that fails in one names the same board in the other. Nothing here is a test of its own,
// and nothing here imports a test runner: the probe page bundles it.
//
// WHAT IT GUARANTEES
//   · THE CATALOGUE IS THE REAL WIDGET REGISTRY (features/widgets/registry), each entry with its own
//     role and transmit class, standing in every frame its class allows. A board here can hold only
//     what a board in the app could.
//   · EVERY BOARD IS VALID AND IN THE STACK FORMAT: cells hold ordered stacks of widgets, and each
//     board passes the one gate (boardSchema `coerceBoard`) with nothing dropped; `frameBoards`
//     throws otherwise, so a generator bug is a red, never a quietly thinner sweep.
//   · REPRODUCIBLE: a board is a function of its frame and its seed (boards.testkit `rng`).
//   · THE TWO ENDS ARE ALWAYS SWEPT: the empty board and the fullest one (every widget the frame
//     may host, in stacks, at two tiers).
import { WIDGETS, type WidgetEntry } from '../widgets/registry'
import { MAX_COLS, layoutFromColumns, type BoardCell, type BoardLayout, type BoardTier } from './boardGrid'
import { boardCatalog, coerceBoard, sizingOf, widgetAllowed, type Board, type BoardCatalog, type BoardWidgetSpec } from './boardSchema'
import type { FrameId } from './frames'
import { rng } from './boards.testkit'

/** A registry entry as the board engine reads it: its own id, role and transmit class, any frame. */
export function specOf(w: Pick<WidgetEntry, 'id' | 'role' | 'transmits'>): BoardWidgetSpec {
  return { id: w.id, role: w.role, frames: 'any', transmits: w.transmits }
}

/** The board catalogue of the real registry. */
export const REGISTRY_CATALOG: BoardCatalog = boardCatalog(WIDGETS.map(specOf))

/** The widgets a frame may host, in the registry's order. */
export function widgetsFor(frame: FrameId, catalog: BoardCatalog = REGISTRY_CATALOG): string[] {
  return catalog.ids.filter((id) => widgetAllowed(catalog.get(id)!, frame))
}

/** One generated board as written (raw), before the gate: what a stored record or a file would hold. */
export function rawBoard(frame: FrameId, seed: number, catalog: BoardCatalog = REGISTRY_CATALOG): Record<string, unknown> {
  const next = rng(seed * 7919 + frame.length)
  const pick = (n: number) => Math.floor(next() * n)
  const ids = [...widgetsFor(frame, catalog)].sort(() => next() - 0.5).slice(0, 1 + pick(18))
  const layouts: Partial<Record<BoardTier, unknown>> = {}
  // Every board has a wide layout; about half are also authored narrow, with different stacks.
  const tiers: BoardTier[] = next() < 0.5 ? ['xl', 'sm'] : ['lg']
  tiers.forEach((tier, t) => {
    const cols = t === 0 ? 1 + pick(6) : 1 + pick(2)
    const cells: Array<Record<string, unknown>> = []
    for (let i = 0; i < ids.length; ) {
      const size = Math.min(ids.length - i, 1 + pick(3))
      const items = ids.slice(i, i + size).map((widget) => {
        const item: Record<string, unknown> = { key: widget, widget }
        if (catalog.get(widget)!.role === 'fill' && next() < 0.3) item.weight = [0.5, 2, 3][pick(3)]
        return item
      })
      cells.push({ x: pick(cols), y: pick(6), w: 1 + pick(2), h: 1 + pick(3), items })
      i += size
    }
    const layout: Record<string, unknown> = { cols, cells }
    if (next() < 0.3) layout.colWeights = Array.from({ length: cols }, () => [0.5, 1, 2][pick(3)])
    layouts[tier] = layout
  })
  return { v: 1, id: `gen-${frame}-${seed}`, name: `Generated ${frame} ${seed}`, frame, layouts }
}

/** The fullest board a frame can hold: every widget it may host, in stacks of columns, at two tiers. */
export function fullestRaw(frame: FrameId, catalog: BoardCatalog = REGISTRY_CATALOG): Record<string, unknown> {
  const ids = widgetsFor(frame, catalog)
  const columns = (n: number) => Array.from({ length: n }, (_, c) => ids.filter((_, i) => i % n === c))
  const sizing = sizingOf(catalog)
  const xl: BoardLayout = layoutFromColumns(columns(Math.min(6, MAX_COLS)), sizing)
  const sm: BoardLayout = layoutFromColumns(columns(2), sizing)
  return { v: 1, id: `full-${frame}`, name: `Fullest ${frame}`, frame, layouts: { xl, sm } }
}

export function emptyRaw(frame: FrameId): Record<string, unknown> {
  return { v: 1, id: `empty-${frame}`, name: `Empty ${frame}`, frame, layouts: { lg: { cols: 1, cells: [] } } }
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
    { name: 'empty', board: gated(emptyRaw(frame), catalog) },
    { name: 'full', board: gated(fullestRaw(frame, catalog), catalog) },
    ...Array.from({ length: n }, (_, i) => ({ name: `seed${i + 1}`, board: gated(rawBoard(frame, i + 1, catalog), catalog) })),
  ]
}

/** One board by the name `frameBoards` gives it. */
export function namedBoard(frame: FrameId, name: string, catalog: BoardCatalog = REGISTRY_CATALOG): Board {
  if (name === 'empty') return gated(emptyRaw(frame), catalog)
  if (name === 'full') return gated(fullestRaw(frame, catalog), catalog)
  const seed = Number(/^seed(\d+)$/.exec(name)?.[1])
  if (!Number.isInteger(seed) || seed < 1) throw new Error(`no generated board "${name}"`)
  return gated(rawBoard(frame, seed, catalog), catalog)
}

/** Every widget a board holds, over every tier, once each. */
export function widgetsOn(board: Board): string[] {
  return [...new Set(Object.values(board.layouts).flatMap((l) => (l?.cells ?? []).flatMap((c: BoardCell) => c.items.map((i) => i.widget))))]
}
