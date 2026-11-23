// FT'S SAVED LAYOUTS AS ITS BOARD (features/widgets/ft/ftMigrate), from records the shipped writer stored
// (__fixtures__/ft-layouts.json): each read the way the FT cockpit reads its record (the loader's coercion, the
// placement, the boxes on screen, the panes the ⊞ Panels list shows), and:
//   · nothing customised is the factory board as the list has it;
//   · the columns, each pane's place, the rail's side and the boxes are carried; the Tx messages never are;
//   · every board passes the board gate as a factory board in the FT frame; the migration writes nothing and gives
//     the same board however often it reads the same record; a newer build's record is read, never written.
import { describe, expect, it } from 'vitest'
import FIXTURES from './__fixtures__/ft-layouts.json'
import { OPERATE_PANELS, boxEntries, coercePanelLayout, extrasIn, placeOf, type OperatePanelId, type PanelLayout } from '../../panelState'
import { layoutForTier, type BoardTier } from '../../boards/boardGrid'
import { coerceBoard, type Board } from '../../boards/boardSchema'
import { WIDGET_CATALOG } from '../registry'
import { ftBoardShown, ftFactoryBoard, type FtLayoutMode } from './ftBoards'
import { ftBoardOf, ftCustomised, type FtStored } from './ftMigrate'

type Name = Exclude<keyof typeof FIXTURES, '_about'>
const fixture = (n: Name) => FIXTURES[n] as { record: unknown; railSide?: string }

/** The board the FT cockpit draws for a stored record in a layout (OperateCockpit's own readings). */
function read(n: Name, mode: FtLayoutMode): { board: Board; stored: FtStored; layout: PanelLayout<OperatePanelId> } {
  const f = fixture(n)
  const layout = coercePanelLayout(OPERATE_PANELS, f.record)
  const shown = (id: string) => extrasIn(OPERATE_PANELS, layout, mode, id as OperatePanelId) !== 'removed'
  const ticked = (id: string) => id === 'neededBand' && layout.state.neededBand != null && layout.state.neededBand !== 'removed'
  const stored: FtStored = { place: placeOf(OPERATE_PANELS, layout, mode), boxes: boxEntries(OPERATE_PANELS, layout), railLeft: f.railSide === 'left' }
  return { board: ftBoardOf(ftFactoryBoard(mode), mode, shown, ticked, stored), stored, layout }
}
/** Each column's widgets, left to right, at a width class (a stack top to bottom). */
const columns = (b: Board, tier: BoardTier) =>
  [...layoutForTier(b.layouts, tier)!.cells].sort((p, q) => p.x - q.x || p.y - q.y).map((c) => c.items.map((i) => i.widget))
const everywhere = (b: Board) => Object.values(b.layouts).flatMap((l) => l?.cells.flatMap((c) => c.items.map((i) => i.widget)) ?? [])
const NAMES = (Object.keys(FIXTURES) as (keyof typeof FIXTURES)[]).filter((k): k is Name => k !== '_about')

describe('every stored layout', () => {
  it.each(NAMES.flatMap((n) => (['classic', 'roster'] as const).map((m) => [n, m] as const)))('%s in %s passes the gate whole, as a factory board in the FT frame', (n, mode) => {
    const { board } = read(n, mode)
    const res = coerceBoard(board, WIDGET_CATALOG, { factory: true })
    expect(res.ok, JSON.stringify(res)).toBe(true)
    if (res.ok) {
      expect(res.board.frame).toBe('ft')
      expect(res.dropped, 'the gate dropped widgets the migration placed').toEqual([])
    }
    // The Tx messages are the dock's rows: never a widget, whatever the record says.
    expect(everywhere(board)).not.toContain('txmsgs')
    expect(everywhere(board)).not.toContain('txmeters')
    // Clamped: whole tracks with finite, positive shares.
    for (const l of Object.values(board.layouts)) for (const w of l?.colWeights ?? []) expect(w > 0 && Number.isFinite(w)).toBe(true)
  })

  it('is idempotent and writes nothing: the same record gives the same board, and the record is as it was', () => {
    for (const n of NAMES) {
      const before = JSON.stringify(fixture(n).record)
      for (const mode of ['classic', 'roster'] as const) expect(read(n, mode).board, `${n} ${mode}`).toEqual(read(n, mode).board)
      expect(JSON.stringify(fixture(n).record)).toBe(before)
    }
  })
})

describe('what is carried', () => {
  it('nothing customised (hidden panes, the other layout’s pane ticked on, the meters cell off, the waterfall out) is the factory board as the list has it', () => {
    for (const n of ['hidden', 'rosterExtras', 'metersAndWaterfall'] as const)
      for (const mode of ['classic', 'roster'] as const) {
        const { board, stored, layout } = read(n, mode)
        expect(ftCustomised(mode, stored), `${n} ${mode}`).toBe(false)
        const shown = (id: string) => extrasIn(OPERATE_PANELS, layout, mode, id as OperatePanelId) !== 'removed'
        expect(board).toEqual(ftBoardShown(ftFactoryBoard(mode), shown))
      }
    expect(everywhere(read('hidden', 'classic').board)).not.toContain('stations')
    expect(everywhere(read('rosterExtras', 'roster').board)).toContain('stations')
  })

  it('Classic arranged: Rx Frequency stands in the side rail’s column, below the card and Stations', () => {
    const { board } = read('classicArranged', 'classic')
    for (const tier of ['md', 'lg'] as const) expect(columns(board, tier)).toEqual([['bandActivity'], ['recall', 'stations', 'rxfreq']])
    // The other layout keeps its factory board.
    expect(read('classicArranged', 'roster').board).toEqual(ftBoardShown(ftFactoryBoard('roster'), (id) => extrasIn(OPERATE_PANELS, read('classicArranged', 'roster').layout, 'roster', id as OperatePanelId) !== 'removed'))
  })

  it('Classic’s boxes stand at the foot of the side rail’s column, each the shared widget it showed, keyed by its box', () => {
    const { board } = read('classicBoxes', 'classic')
    expect(columns(board, 'lg')).toEqual([['bandActivity'], ['rxfreq'], ['recall', 'stations', 'getout', 'bandAdvisor']])
    const last = layoutForTier(board.layouts, 'lg')!.cells.find((c) => c.x === 2)!
    expect(last.items.slice(-2).map((i) => i.key)).toEqual(['box1', 'box2'])
    // Below md the boxes join the last cell (a tab where it is tabbed).
    for (const tier of ['xs', 'sm'] as const) {
      const cell = [...layoutForTier(board.layouts, tier)!.cells].sort((p, q) => q.x - p.x)[0]
      expect(cell.items.slice(-2).map((i) => i.widget), tier).toEqual(['getout', 'bandAdvisor'])
    }
  })

  it('Roster arranged with a box in the first column: the box leads, the roster stands last in the rail, Needed has its column from lg', () => {
    const { board } = read('rosterArrangedBox', 'roster')
    expect(columns(board, 'lg')).toEqual([['advisory'], ['recall', 'bandActivity', 'rxfreq', 'callRoster'], ['neededBand']])
    expect(columns(board, 'md')).toEqual([['advisory'], ['recall', 'bandActivity', 'rxfreq', 'callRoster']])
  })

  it('the side rail on the left: the rail’s column leads', () => {
    const { board } = read('railLeft', 'roster')
    expect(columns(board, 'lg')).toEqual([['recall', 'bandActivity', 'rxfreq'], ['callRoster'], ['neededBand']])
    expect(columns(read('railLeft', 'classic').board, 'lg')).toEqual([['recall', 'stations'], ['bandActivity'], ['rxfreq']])
  })

  it('a newer build’s record is read as the coercion reads it (what it knows), and never written', () => {
    const before = JSON.stringify(fixture('newerBuild').record)
    const { board } = read('newerBuild', 'classic')
    expect(everywhere(board)).not.toContain('stations')
    expect(columns(board, 'lg')).toEqual([['bandActivity'], ['rxfreq', 'recall']])
    expect(JSON.stringify(fixture('newerBuild').record)).toBe(before)
  })
})
