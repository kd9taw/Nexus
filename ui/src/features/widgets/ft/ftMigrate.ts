// FT'S SAVED LAYOUT AS ITS BOARD — the migration of what an operator arranged on the FT screen before it stood
// in a board frame: the window's panel record (features/panelState, `nexus.panels.operate.<instance>`) and the
// side rail's side, read into the board the frame draws. Pure; the cockpit calls it on every render from the
// record as it is, so nothing is converted once and stored.
//
// WHAT IT GUARANTEES
//   · THE OLD RECORD IS LEFT UNTOUCHED. Nothing here writes; the record stays the source, so the pop-out's
//     cockpit, an older build and a downgrade read it exactly as before, and the migration is idempotent by
//     construction (the same record gives the same board, however often it is read).
//   · NOTHING CUSTOMISED IS THE FACTORY BOARD: a record that arranges nothing, shows no box and keeps the rail
//     on its stock side draws the factory board as the ⊞ Panels list has it (ftBoards `ftBoardShown`: the panes
//     unticked left out, the other layout's panes ticked on put in).
//   · WHAT IS CARRIED, from the old cockpit's own readings:
//       – hidden and shown panes, as above;
//       – the columns and each pane's place in its column (`placedColumns`, the arranged branch's own
//         grouping), as the board's columns from md up, in the stock column order, the log column first
//         where the rail was on the left;
//       – the boxes on screen and what each shows (`boxEntries`, the cockpit's own reading): each a cell
//         item holding that shared widget, keyed by its box, where the box was placed (the foot of the log
//         column by default), and as one more item of the last cell below md;
//       – the popped-out waterfall (the cockpit's own record, as before) and the TX meters cell (a frame
//         option, the record's `txmeters`, read by the cockpit) need nothing here.
//   · WHAT IS NOT: the Tx messages pane (its rows are the dock's, always), and the dividers' shares (the
//     operator's ruling: the dividers come back with the board editor, so the weights are the factory's).
//   · A RECORD WRITTEN BY A NEWER BUILD is read as the record's own coercion reads it (features/panelState
//     `coercePanelLayout`) and never written back, so the newer build finds it as it left it.
//   · WHAT COMES OUT PASSES THE BOARD GATE as a factory board (ftMigrate.test.ts): each widget once, every id a
//     widget of the FT frame, no transmit control.
import type { Board } from '../../boards/boardSchema'
import type { BoardCell, BoardItem, BoardLayout } from '../../boards/boardGrid'
import { columnsOf, isStockPlacement, placedColumns, type PaneColumn, type PanePlacement } from '../../panelPlace'
import { OPERATE_ARRANGE, isBoxId, type BoxId, type OperatePanelId } from '../../panelState'
import { FT_TOGGLED, ftBoardShown, ftFactoryHas, type FtLayoutMode } from './ftBoards'

/** What the record says beyond which panes are shown (the cockpit reads each the way its old branch did). */
export interface FtStored {
  /** This layout's placement (features/panelState `placeOf`), or undefined for none. */
  place: PanePlacement<OperatePanelId> | undefined
  /** What each box ON SCREEN shows (features/panelState `boxEntries`); a hidden box is absent. */
  boxes: Partial<Record<BoxId, string>>
  /** The side rail stood on the left (⊞ Panels ▸ Side rail on the left). */
  railLeft: boolean
}

/** The columns' shares by the old cockpit's column, per layout, at md and from lg: the factory board's. */
const COL_WEIGHTS: Record<FtLayoutMode, Record<'md' | 'lg', Record<PaneColumn, number>>> = {
  classic: { md: { a: 1.3, b: 1, log: 0.7 }, lg: { a: 1.25, b: 1, log: 0.6 } },
  roster: { md: { a: 1.5, b: 1, log: 1 }, lg: { a: 1.2, b: 1, log: 1 } },
}
/** Needed on this band's own column from lg, as on the factory board. */
const NEEDED_WEIGHT = 0.5

const cellAt = (x: number, items: BoardItem[], tabs?: true): BoardCell => ({ x, y: 0, w: 1, h: 1, items, ...(tabs ? { tabs } : {}) })

/** Whether the record customises anything the factory board does not already follow (see the header). A placement
 *  that is the stock arrangement is none: ticking the other layout's pane on writes one (panelState `withExtra`),
 *  and that pane is the factory board's own extra (`ftBoardShown`). */
export function ftCustomised(mode: FtLayoutMode, s: FtStored): boolean {
  return !isStockPlacement(OPERATE_ARRANGE[mode], s.place) || Object.keys(s.boxes).length > 0 || s.railLeft
}

/** FT's board for the record (see the header). `shown` and `ticked` are the ⊞ Panels list's, as for
 *  `ftBoardShown`. */
export function ftBoardOf(base: Board, mode: FtLayoutMode, shown: (widget: string) => boolean, ticked: (widget: string) => boolean, s: FtStored): Board {
  const plain = ftBoardShown(base, shown, ticked)
  if (!ftCustomised(mode, s)) return plain
  const spec = OPERATE_ARRANGE[mode]
  const grouped = placedColumns(spec, s.place)
  const order: PaneColumn[] = s.railLeft ? ['log', ...columnsOf(spec).filter((c) => c !== 'log')] : [...columnsOf(spec)]
  const itemOf = (id: OperatePanelId): BoardItem | null => {
    if (isBoxId(id)) {
      const entry = s.boxes[id]
      return entry ? { key: id, widget: entry } : null
    }
    // The Tx messages and the TX meters cell are not widgets (the dock's rows; a frame option).
    return FT_TOGGLED.includes(id) && shown(id) ? { key: id, widget: id } : null
  }
  const columns = order.map((col) => ({ col, items: grouped[col].map(itemOf).filter((i): i is BoardItem => i != null) })).filter((c) => c.items.length > 0)
  const boxItems = (Object.keys(s.boxes) as BoxId[]).map((b) => ({ key: b, widget: s.boxes[b]! }))
  const wide = (tier: 'md' | 'lg'): BoardLayout | null => {
    if (columns.length === 0) return null
    const weights = COL_WEIGHTS[mode][tier]
    const cells = columns.map((c, x) => cellAt(x, c.items))
    const colWeights = columns.map((c) => weights[c.col])
    // Needed on this band, which the old cockpit never had and no factory board holds: only where ticked on, in its
    // own column from lg and at the foot of the last column at md.
    if (shown('neededBand') && (ticked('neededBand') || ftFactoryHas(base, tier, 'neededBand'))) {
      if (tier === 'lg') {
        cells.push(cellAt(cells.length, [{ key: 'neededBand', widget: 'neededBand' }]))
        colWeights.push(NEEDED_WEIGHT)
      } else cells[cells.length - 1] = { ...cells[cells.length - 1], items: [...cells[cells.length - 1].items, { key: 'neededBand', widget: 'neededBand' }] }
    }
    return { cols: cells.length, cells, colWeights }
  }
  const narrow = (tier: 'xs' | 'sm'): BoardLayout | undefined => {
    const l = plain.layouts[tier]
    if (!l || boxItems.length === 0) return l
    const last = l.cells.reduce((a, c) => (c.x > a.x ? c : a))
    return { ...l, cells: l.cells.map((c) => (c === last ? { ...c, items: [...c.items, ...boxItems] } : c)) }
  }
  const layouts: Board['layouts'] = {}
  for (const tier of ['xs', 'sm'] as const) {
    const l = narrow(tier)
    if (l) layouts[tier] = l
  }
  for (const tier of ['md', 'lg'] as const) {
    const l = wide(tier)
    if (l) layouts[tier] = l
  }
  return { ...plain, layouts: Object.keys(layouts).length ? layouts : plain.layouts }
}
