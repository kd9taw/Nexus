// THE ROTATOR'S LAST ANSWER, for a screen that must not ask it. Reading a rotator puts a question on its
// controller's line (`read_rotator_state`), so Settings' front page never does: it shows what the Rotor pane or the
// map last heard, and when. Written where the answer comes in (`readRotatorState`, api.ts); this window's own memory,
// gone when it closes.
import type { RotatorState } from '../types'

export interface RotorSeen {
  state: RotatorState
  /** When it answered, or was found not answering (ms). */
  at: number
}

let seen: RotorSeen | null = null

/** Take a read's answer; `null` (no rotator set up) forgets the one before. */
export function noteRotor(state: RotatorState | null, at = Date.now()): void {
  seen = state ? { state, at } : null
}

export function rotorSeen(): RotorSeen | null {
  return seen
}
