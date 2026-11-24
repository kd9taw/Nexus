// THE SATELLITES BOARD'S PLACES — where the Satellites view draws its parts when it stands on its section's board
// (features/sections/satsBoard): the Pass box (the opened bird's arm bar and its pass graphics), the Frequencies ·
// transponder box, the Log this QSO box, the Birds box and the ground-track globe's column. Each is a widget that
// names itself here as it mounts (features/widgets/sections/SatSlotWidgets) and withdraws as it unmounts.
//
// WHAT IT GUARANTEES
//   · ONE VIEW, ONE STATE. The parts stay the view's own (components/SatellitesView: its state, its handlers, its
//     dialog); only where their elements stand moves, through a portal into the place this store names. Tracking,
//     Lock on, the rig binding and the transponder chooser keep the handlers and arguments they always had.
//   · NEVER LOST. While a place is not named (the board too narrow for its column, a window with no board, a test)
//     the view draws that part in its own box, under the schedule.
//   · A PLACE IS WITHDRAWN ONLY BY THE ELEMENT THAT NAMED IT, so a box that moves to another column (the Pass box
//     changes column with the board's width) cannot withdraw the place its new copy has just named.
// The codebase's store pattern (module state + listeners + useSyncExternalStore): one per window.
import { useSyncExternalStore } from 'react'

export const SAT_SLOTS = ['satPass', 'satRadio', 'satLog', 'satBirds', 'satGlobe'] as const
export type SatSlot = (typeof SAT_SLOTS)[number]
export type SatSlots = Readonly<Partial<Record<SatSlot, HTMLElement>>>

let slots: SatSlots = {}
const listeners = new Set<() => void>()
const tell = () => {
  for (const l of [...listeners]) l()
}

/** A place names itself as it mounts. */
export function setSatSlot(id: SatSlot, el: HTMLElement): void {
  if (slots[id] === el) return
  slots = { ...slots, [id]: el }
  tell()
}

/** A place withdraws as it unmounts, if it is still the one named. */
export function clearSatSlot(id: SatSlot, el: HTMLElement): void {
  if (slots[id] !== el) return
  const next = { ...slots }
  delete next[id]
  slots = next
  tell()
}

/** Hear every naming and withdrawal as it happens (synchronously, inside the place's own mount or unmount). */
export function subscribeSatSlots(l: () => void): () => void {
  listeners.add(l)
  return () => {
    listeners.delete(l)
  }
}

/** The places standing on the board at this moment. */
export const satSlotsNow = (): SatSlots => slots

/** The places standing on the board now; a part whose place is absent is drawn in the view's own box. */
export function useSatSlots(): SatSlots {
  return useSyncExternalStore(subscribeSatSlots, satSlotsNow)
}
