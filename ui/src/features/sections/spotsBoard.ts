// THE SPOTS SECTION'S BOARD — its table first (the `spotsTable` widget), and beside it, by the frame's width
// (features/sections/sectionBoard): from 1800 px the band map (the radio's band, the spots as tags on its scale)
// and the detail column (Selected, the rotor, Best times filling the rest), from 2400 px the Conditions map as
// well, taking what the table leaves. The eye goes list, frequency, station.
import type { SectionBoardSpec } from './sectionBoardLayout'

export const SPOTS_TABLE = 'spotsTable'
export const BAND_MAP = 'bandMap'

export const SPOTS_BOARD: SectionBoardSpec = {
  section: 'spots',
  lead: SPOTS_TABLE,
  usefulPx: 1400,
  columns: [
    { items: [BAND_MAP], width: 230, fromPx: 1800 },
    { items: ['selection', 'rotor', 'bestTimes'], width: 410, fromPx: 1800 },
    { items: ['conditionsMap'], width: 'fill', fromPx: 2400 },
  ],
}
