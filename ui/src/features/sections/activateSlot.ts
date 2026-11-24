// THE ACTIVATING STRIP'S PLACE ON THE POTA/SOTA BOARD — where the POTA/SOTA view draws its activating strip (Program,
// reference, Start; while activating: Grid, Spot comment, Spot me, Activation window, Stop) when it stands on its
// section's board: the head of the Activation column (the `otaActivate` widget), beside the counts it starts.
//
// WHAT IT GUARANTEES
//   · ONE STRIP, ONE OWNER. The strip stays the view's own (components/PotaSotaView: its state, its handlers, its
//     dialogs); only where its elements stand moves, through a portal into the place this store names.
//   · NEVER LOST. While no place is named (the board too narrow for the column, a window with no board, a test) the
//     view draws the strip where it always stood, at the head of the hunt.
// The codebase's store pattern (module state + listeners + useSyncExternalStore): one per window.
import { useSyncExternalStore } from 'react'

let slot: HTMLElement | null = null
const listeners = new Set<() => void>()

/** The Activation column's head names itself (an element), or withdraws (null) as it unmounts. */
export function setActivateSlot(el: HTMLElement | null): void {
  if (el === slot) return
  slot = el
  for (const l of [...listeners]) l()
}

/** Where the activating strip stands on the board now, or null: draw it in place. */
export function useActivateSlot(): HTMLElement | null {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => {
        listeners.delete(l)
      }
    },
    () => slot,
  )
}
