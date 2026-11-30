// THE POTA/SOTA SECTION'S BOARD — the hunt first (the `otaHunt` widget), and beside it, by the frame's width
// (features/sections/sectionBoard): on a laptop-wide frame the parks map over the activating strip and the Activation
// box (the strip at the box's head, `otaActivate`: Program, reference, Start, and while activating Spot me and Stop);
// from 1800 px Selected over the strip and Activation in a column of their own and the map alone in the last. The map leads its cell at
// every width, under one key, so it is never remounted; the table is capped at its useful width while the map
// takes the rest.
import type { SectionBoardSpec } from './sectionBoardLayout'

export const OTA_HUNT = 'otaHunt'

export const POTA_BOARD: SectionBoardSpec = {
  section: 'pota',
  lead: OTA_HUNT,
  usefulPx: 1180,
  columns: [
    { items: ['selection', 'otaActivate', 'activation'], width: 430, fromPx: 1800 },
    { items: ['conditionsMap', 'otaActivate', 'activation'], width: 'fill', fromPx: 0, toPx: 1800, weights: { conditionsMap: 3 } },
    { items: ['conditionsMap'], width: 'fill', fromPx: 1800 },
  ],
}
