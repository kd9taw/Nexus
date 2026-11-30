// THE SATELLITES SECTION'S BOARD — the schedule first (the `satSchedule` widget: the Satellites view, its toolbar with
// the tracking ■ stop, the Next and Best lines and the Schedule · Birds · Sked tabs), and beside it, by the frame's
// width (features/sections/sectionBoard):
//   · a narrow frame: the schedule alone, every other part (the bird list too) in its own box under the schedule;
//   · a laptop-wide frame: Pass over Log this QSO beside it, the Frequencies · transponder box under the schedule and
//     the bird list behind the schedule's Birds tab;
//   · from 1800 px: Pass over Frequencies · transponder, then the Rotor box, Log this QSO and Birds in a column of
//     their own (the Birds tab goes, the list is in view);
//   · from 2400 px: the ground-track globe in a fill column of its own, out of the Pass box.
// The parts are the view's own, drawn into the places the board stands (features/sections/satSlots); the columns are
// the board's, so there is no draggable column seam until the board editor.
import type { SectionBoardSpec } from './sectionBoardLayout'

export const SAT_SCHEDULE = 'satSchedule'

export const SATS_BOARD: SectionBoardSpec = {
  section: 'sats',
  lead: SAT_SCHEDULE,
  usefulPx: 860,
  columns: [
    { items: ['satPass', 'satLog'], width: 600, fromPx: 1100, toPx: 1800 },
    { items: ['satPass', 'satRadio'], width: 600, fromPx: 1800 },
    { items: ['rotor', 'satLog', 'satBirds'], width: 520, fromPx: 1800 },
    { items: ['satGlobe'], width: 'fill', fromPx: 2400 },
  ],
}
