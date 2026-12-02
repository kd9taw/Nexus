// WHY A PLACE'S BOARD CANNOT CHANGE NOW — one answer per place, per window, kept by the screen that draws the
// place and read by anything that would change its board LATER than it was offered: a line's Undo, a button of the
// edit bar, a key on a panel in edit mode.
//
// WHAT IT GUARANTEES
//   · THE ANSWER IS THE ONE OF THE MOMENT IT IS ASKED. The screen writes its lock on every change of it (on the
//     air, a running contest, neither); a reader calls `placeLock` when its button is pressed and never keeps the
//     answer. So an action offered before a transmission began is refused once it has.
//   · THE RADIO ON THE AIR LOCKS EVERY PLACE, DRAWN HERE OR NOT. A screen takes its answer away when it leaves, but
//     its board may be on ANOTHER window's screen (a pop-out) under the transmission, and the library is one for
//     every window: so while the radio is on the air the answer for any place is `air`, whatever this window
//     draws. The window's root says when the radio is (`useRadioOnAir`: App and a pop-out's own window, from the
//     snapshot each already holds). Off the air, a place no screen of this window draws has no lock of its own
//     (a contest's lock is the screen's own reading, and its Unlock is on that screen).
//   · TRANSMIT ARMED LOCKS THE GESTURES, NOT THE BOARDS. While TX is on but nothing is keyed (FT's Enable TX waiting
//     for its slot, any mode's TX On), no panel is moved, resized, added or removed, by a gesture outside edit mode
//     or in edit mode (Arrange), and no line's Undo rearranges them (`gestureLock`); a board still switches
//     (`placeLock` stays the air's and the contest's). The window's root says when TX is armed (`useRadioArmed`),
//     beside `useRadioOnAir`.
import { useLayoutEffect, useSyncExternalStore } from 'react'

/** Why boards cannot be switched or changed now, or null. */
export type BoardLock = 'air' | 'contest' | null

/** Why a panel cannot be moved, resized, added or removed now (a gesture, edit mode, a line's Undo), or null: a
 *  board's lock, or TX armed. */
export type GestureLock = BoardLock | 'armed'

const locks = new Map<string, Exclude<BoardLock, null>>()
const listeners = new Set<() => void>()

let radioOnAir = false
let radioArmed = false

/** The place's lock now (see the header): the air's first, then the screen's own. */
export function placeLock(place: string): BoardLock {
  return radioOnAir ? 'air' : (locks.get(place) ?? null)
}

/** The lock that holds ANY board of this window now: the air's first, then any screen's contest lock. What a
 *  change of every place at once (the layout, features/layout) reads when it is pressed. */
export function anyBoardLock(): BoardLock {
  if (radioOnAir) return 'air'
  for (const l of locks.values()) if (l === 'contest') return 'contest'
  return null
}

/** Whether the radio is on the air, as the window's root reads it. */
export function setRadioOnAir(on: boolean): void {
  if (radioOnAir === on) return
  radioOnAir = on
  for (const l of [...listeners]) l()
}

/** The window root's side: the radio's on-air state, for as long as the window lives. */
export function useRadioOnAir(on: boolean): void {
  useLayoutEffect(() => {
    setRadioOnAir(on)
  }, [on])
}

/** What a gesture, edit mode and a line's Undo read when they are made (see the header): the place's lock first, then
 *  TX armed. */
export function gestureLock(place: string): GestureLock {
  return placeLock(place) ?? (radioArmed ? 'armed' : null)
}

/** Whether transmit is armed (TX On), as the window's root reads it. */
export function setRadioArmed(on: boolean): void {
  if (radioArmed === on) return
  radioArmed = on
  for (const l of [...listeners]) l()
}

/** The window root's side: transmit armed, for as long as the window lives. */
export function useRadioArmed(on: boolean): void {
  useLayoutEffect(() => {
    setRadioArmed(on)
  }, [on])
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

/** A place's lock, in a component: for a place whose screen keeps no lock of its own (a free place is locked by the
 *  radio being on the air and by nothing else). */
export function usePlaceLockOf(place: string): BoardLock {
  return useSyncExternalStore(subscribePlaceLocks, () => placeLock(place), () => null)
}

/** Tests: a place's own lock, written as its screen writes it and outside any render (a lock that arrives between a
 *  control being drawn and its press). */
export function __setPlaceLockForTests(place: string, lock: BoardLock): void {
  write(place, lock)
}

export function __resetPlaceLocksForTests(): void {
  locks.clear()
  radioOnAir = false
  radioArmed = false
}
