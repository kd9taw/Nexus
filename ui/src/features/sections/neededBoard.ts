// THE NEEDED SECTION'S BOARD — its table first (the `neededTable` widget), and beside it, by the frame's width
// (features/sections/sectionBoard): from 1800 px the detail column (Selected, the rotor, Best times filling the
// rest), from 2400 px the Conditions map as well, taking what the table leaves. The table's useful width is its
// columns' (one line per need: need, call, entity and bearing, band, frequency, mode, zone, the headline).
import type { SectionBoardSpec } from './sectionBoardLayout'

export const NEEDED_TABLE = 'neededTable'

export const NEEDED_BOARD: SectionBoardSpec = {
  section: 'needed',
  lead: NEEDED_TABLE,
  usefulPx: 1340,
  columns: [
    { items: ['selection', 'rotor', 'bestTimes'], width: 410, fromPx: 1800 },
    { items: ['conditionsMap'], width: 'fill', fromPx: 2400 },
  ],
}
