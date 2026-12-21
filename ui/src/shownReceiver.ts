// THE RECEIVER THIS WINDOW SHOWS (#698). On a radio with two receivers that names the selected one
// (`radio.receiver`, "main" or "sub"), every dial this window shows, and so every frequency its wheel,
// digit keys, band buttons, spots and channels compute, is that receiver's. The station learns of a
// press of the other receiver at the radio before any window does: a window hears of it at its next
// snapshot, about 300 ms later. So each retune this window sends names the receiver it showed when
// the operator acted (`api.ts`, `RETUNES`), and the station drops one that names a receiver no longer
// selected, and says so, instead of sending the other receiver's frequency to the new one.
//
// Per window: each has its own snapshot, and this module is loaded once in each. Written as the
// window commits the snapshot to its screen (a layout effect), so a press that came after the new
// receiver was drawn names the new one, and one before it the old.
import { useLayoutEffect } from 'react'

let shown: string | null = null

/** The receiver this window shows now, or `null` on a radio that names none (then nothing is said). */
export function shownReceiver(): string | null {
  return shown
}

/** The window root's side: the receiver its snapshot names, for as long as the window lives. */
export function useShownReceiver(receiver: string | null | undefined): void {
  useLayoutEffect(() => {
    shown = receiver ?? null
  }, [receiver])
}
