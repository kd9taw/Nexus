// WHY A PLACE'S BOARD CANNOT CHANGE NOW — one answer per place, per window, kept by the screen that draws the
// place and read by anything that would change its board LATER than it was offered: a line's Undo, a button of the
// edit bar, a key on a panel in edit mode.
//
// WHAT IT GUARANTEES
//   · THE ANSWER IS THE ONE OF THE MOMENT IT IS ASKED. The screen writes its lock on every change of it (on the
//     air, a running contest, neither); a reader calls `placeLock` when its button is pressed and never keeps the
//     answer. So an action offered before a transmission began is refused once it has.
//   · A PLACE NO SCREEN DRAWS HAS NO LOCK. A screen takes its answer away when it leaves; its board is then on no
//     screen, so nothing above a transmit strip can change with it. (A screen kept mounted while hidden still
//     answers, and its answer is still the radio's.)
import { useLayoutEffect } from 'react'

/** Why boards cannot be switched or changed now, or null. */
export type BoardLock = 'air' | 'contest' | null

const locks = new Map<string, Exclude<BoardLock, null>>()
const listeners = new Set<() => void>()

/** The place's lock now (see the header). */
export function placeLock(place: string): BoardLock {
  return locks.get(place) ?? null
}

/** Told whenever any place's lock changes. */
export function subscribePlaceLocks(l: () => void): () => void {
  listeners.add(l)
  return () => {
    listeners.delete(l)
  }
}

function write(place: string, lock: BoardLock): void {
  if (placeLock(place) === lock) return
  if (lock) locks.set(place, lock)
  else locks.delete(place)
  for (const l of [...listeners]) l()
}

/** The screen's side: this place's lock, for as long as the screen is mounted. */
export function usePlaceLock(place: string, lock: BoardLock): void {
  useLayoutEffect(() => {
    write(place, lock)
  }, [place, lock])
  useLayoutEffect(() => () => write(place, null), [place])
}

export function __resetPlaceLocksForTests(): void {
  locks.clear()
}
