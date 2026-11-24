// A SECTION'S FACTORY BOARD, FROM ITS WIDTH — the pure half of the section template (components of the
// template: features/sections/SectionBoard, components/SectionToolbar). A re-laid-out section (Needed, Spots,
// POTA/SOTA) is a free board whose first column is the section's own table (the LEAD widget) and whose other
// columns are companion boxes that stand beside it once the frame is wide enough for them.
//
// WHAT IT GUARANTEES
//   · COMPANIONS COME BY WIDTH, NOT BY A WIDTH CLASS'S NAME. Each companion column names the narrowest frame it
//     stands on (`fromPx`, layout px), as the Logbook's card docks by its own width: a 1366 px window shows the
//     table alone, a wider one the detail column, the widest the map as well.
//   · THE LEAD LEADS ITS CELL AT EVERY WIDTH, alone in it and under one key, so a change of arrangement moves its
//     cell whole and remounts nothing: the table keeps its scroll, its sort and its filters.
//   · THE TABLE STANDS AT ITS USEFUL WIDTH while a fill column (the map) can take the surplus: never wider than
//     `usefulPx`, the rest to the fill column. With no fill column standing it takes what the fixed columns leave.
//   · ONE LAYOUT, FOR EVERY WIDTH CLASS: the board carries a single layout, under the narrowest class, so the
//     engine draws it whatever class the canvas reads and merges its columns where a narrow canvas cannot hold
//     them (features/boards/boardGrid `resolveLayout`). The arrangement is chosen here, from the frame's width.
//   · DATA IN CODE: the id is a `factory:section-` id, which nothing stored or imported can take, and a board is
//     a function of its spec and a width, nothing else.
import type { BoardLayout } from '../boards/boardGrid'
import { TRACK_WEIGHT_MAX, TRACK_WEIGHT_MIN } from '../boards/boardGrid'
import type { Board } from '../boards/boardSchema'

/** One companion column: its widgets top to bottom, its width, and the narrowest frame it stands on. */
export interface SectionColumn {
  /** Widget ids, top to bottom; each is also its key on the board. */
  readonly items: readonly string[]
  /** Its width in layout px, or `'fill'`: the rest of the frame (the map). */
  readonly width: number | 'fill'
  /** The narrowest frame (layout px) it stands on. */
  readonly fromPx: number
  /** The frame width (layout px) from which it no longer stands; absent, it stands at every wider width. Lets a
   *  column change its stack by width (POTA's map over Activation, then the map alone) while the widget that leads
   *  it keeps its cell's key, and so its mount. */
  readonly toPx?: number
  /** A feed's share of its stack's height, by widget id; absent is 1 (the map over Activation takes three shares). */
  readonly weights?: Readonly<Record<string, number>>
}

export interface SectionBoardSpec {
  /** The section's id (the feature registry's), which names the board. */
  readonly section: string
  /** The lead widget's id: the section's table, first in the first column. */
  readonly lead: string
  /** The table's useful width in layout px: its cap while a fill column stands beside it. */
  readonly usefulPx: number
  /** The companion columns, left to right after the table. */
  readonly columns: readonly SectionColumn[]
}

/** A board id no stored or imported board can take. */
export const SECTION_BOARD_PREFIX = 'factory:section-'

/** The least a fill column (the map) is given before the table yields its useful width to it. */
export const FILL_MIN_PX = 480

/** The columns standing on a frame `framePx` wide (null: not measured yet, the table alone). */
export function standingColumns(spec: SectionBoardSpec, framePx: number | null): SectionColumn[] {
  if (framePx == null) return []
  return spec.columns.filter((c) => framePx >= c.fromPx && (c.toPx == null || framePx < c.toPx))
}

/** Each standing column's width in px, the table's first: the fixed columns their own, a fill column the rest
 *  after the table's useful width, and with no fill column the table the rest. */
export function columnPx(spec: SectionBoardSpec, framePx: number, cols: readonly SectionColumn[]): number[] {
  const fixed = cols.reduce((n, c) => n + (c.width === 'fill' ? 0 : c.width), 0)
  const rest = Math.max(0, framePx - fixed)
  const hasFill = cols.some((c) => c.width === 'fill')
  const lead = hasFill ? Math.min(spec.usefulPx, Math.max(0, rest - FILL_MIN_PX)) : rest
  const fill = rest - lead
  return [lead, ...cols.map((c) => (c.width === 'fill' ? fill : c.width))]
}

const round2 = (n: number) => Math.round(n * 100) / 100

/** The board for a frame `framePx` wide: the table, then the companion columns that stand there. */
export function sectionBoard(spec: SectionBoardSpec, framePx: number | null, name: string): Board {
  const cols = standingColumns(spec, framePx)
  const cells: BoardLayout['cells'] = [
    { x: 0, y: 0, w: 1, h: 1, items: [{ key: spec.lead, widget: spec.lead }] },
    ...cols.map((c, i) => ({ x: i + 1, y: 0, w: 1, h: 1, items: c.items.map((id) => (c.weights?.[id] ? { key: id, widget: id, weight: c.weights[id] } : { key: id, widget: id })) })),
  ]
  const layout: BoardLayout = { cols: cells.length, cells }
  if (cols.length && framePx != null) {
    const px = columnPx(spec, framePx, cols)
    const unit = Math.max(1, Math.min(...px.filter((p) => p > 0)))
    layout.colWeights = px.map((p) => round2(Math.min(TRACK_WEIGHT_MAX, Math.max(TRACK_WEIGHT_MIN, p / unit))))
  }
  return { v: 1, id: `${SECTION_BOARD_PREFIX}${spec.section}`, name, frame: 'free', layouts: { xs: layout } }
}
