// MAKE NEXUS YOURS — the rule for the one-time card that tells an operator who was already using
// Nexus that it has a gallery of looks (MakeYours.tsx draws it; AppShell offers it).
//
// A new install is shown every look in the setup wizard's Look and feel step. An install that
// finished the wizard before that step existed never saw it, so it is told once, after updating.
//
// What it guarantees:
//   · THE CARD IS OFFERED ONCE, to an operator who has used Nexus before, and never to a new one
//     (`shouldOfferMakeYours`). "Used before" is the setup wizard's own mark; an install that
//     finishes or skips the wizard in THIS version is marked as having seen the card in the same
//     breath (App calls `markLookSeen` there), so only an install set up before this step is offered it.
//   · IT NEVER OPENS OVER OPERATING: not while a contest is running and not while the station is
//     transmitting. It waits for the next launch instead (it is not marked seen).
//   · CLOSING IT IS FOR GOOD, whichever way it is closed (either button, Escape, a click outside):
//     `markLookSeen`, and it is never offered again. The looks stay in Settings ▸ Appearance.
const SEEN_KEY = 'nexus.shell.lookSeen'
// Written by the setup wizard when it is finished or skipped: an install that has it was in use
// before this launch.
const USED_BEFORE_KEY = 'nexus.features.wizardSeen'

/** Whether to open the card by itself now. */
export function shouldOfferMakeYours(s: { seen: boolean; usedBefore: boolean; contestRunning: boolean; onAir: boolean }): boolean {
  return !s.seen && s.usedBefore && !s.contestRunning && !s.onAir
}

/** What this computer remembers. A store that cannot be read reads as "seen": never nag. */
export function readLookState(): { seen: boolean; usedBefore: boolean } {
  try {
    return { seen: localStorage.getItem(SEEN_KEY) === '1', usedBefore: localStorage.getItem(USED_BEFORE_KEY) === '1' }
  } catch {
    return { seen: true, usedBefore: false }
  }
}

export function markLookSeen(): void {
  try {
    localStorage.setItem(SEEN_KEY, '1')
  } catch {
    /* storage blocked — the looks stay in Settings ▸ Appearance */
  }
}
