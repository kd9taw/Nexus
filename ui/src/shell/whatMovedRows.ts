// WHAT MOVED — the rows of the first-launch guide, and the rule for offering it.
//
// The guide tells an operator who knew the previous layout where each thing went. Its rows are data
// here: one per move, each with where the thing was and where it is now. This is the scaffold: the
// rows below are the shell's own moves; every later step adds its moves, and at cut-over the list is
// checked against the moves ledger (a moved control with no row here is a red test then).
//
// What it guarantees:
//   · THE GUIDE IS OFFERED ONCE, to an operator who has used Nexus before, and never to a new one
//     (who has nothing to unlearn) — `shouldOfferWhatMoved`. "Used before" is the setup wizard's own
//     mark; an install that finishes or skips the wizard in THIS layout is marked as having read the
//     guide in the same breath (App calls `markMovedSeen` there), so only an install that was set up
//     under the previous layout is ever offered it.
//   · IT NEVER OPENS OVER OPERATING: not while a contest is running and not while the station is
//     transmitting. It waits for the next launch instead (it is not marked read).
//   · It is always one click away afterwards, under Help.
import type { MessageKey } from '../i18n'

export interface MovedRow {
  /** What moved. */
  whatKey: MessageKey
  /** Where it was, and where it is now. */
  fromKey: MessageKey
  toKey: MessageKey
}

/** The shell's moves. */
export const MOVED_ROWS: readonly MovedRow[] = [
  { whatKey: 'frame.moved.nav.what', fromKey: 'frame.moved.nav.from', toKey: 'frame.moved.nav.to' },
  { whatKey: 'frame.moved.tx.what', fromKey: 'frame.moved.tx.from', toKey: 'frame.moved.tx.to' },
  { whatKey: 'frame.moved.now.what', fromKey: 'frame.moved.now.from', toKey: 'frame.moved.now.to' },
  { whatKey: 'frame.moved.badge.what', fromKey: 'frame.moved.badge.from', toKey: 'frame.moved.badge.to' },
  { whatKey: 'frame.moved.ft.what', fromKey: 'frame.moved.ft.from', toKey: 'frame.moved.ft.to' },
  { whatKey: 'frame.moved.help.what', fromKey: 'frame.moved.help.from', toKey: 'frame.moved.help.to' },
  // FT's keyboard took Ctrl+1–6 (WSJT-X's Tx rows), so the memory recall moved to Ctrl+Shift.
  { whatKey: 'frame.moved.memKeys.what', fromKey: 'frame.moved.memKeys.from', toKey: 'frame.moved.memKeys.to' },
  // Satellites is an area of its own once a satellite is starred (shell/areas.ts); its word is the section's.
  { whatKey: 'nav.sats.label', fromKey: 'frame.moved.sats.from', toKey: 'frame.moved.sats.to' },
]

const SEEN_KEY = 'nexus.shell.movedSeen'
// Written by the setup wizard when it is finished or skipped: an install that has it was in use
// before this launch.
const USED_BEFORE_KEY = 'nexus.features.wizardSeen'

/** Whether to open the guide by itself now. */
export function shouldOfferWhatMoved(s: { seen: boolean; usedBefore: boolean; contestRunning: boolean; onAir: boolean }): boolean {
  return !s.seen && s.usedBefore && !s.contestRunning && !s.onAir
}

/** What this computer remembers. A store that cannot be read reads as "seen": never nag. */
export function readMovedState(): { seen: boolean; usedBefore: boolean } {
  try {
    return { seen: localStorage.getItem(SEEN_KEY) === '1', usedBefore: localStorage.getItem(USED_BEFORE_KEY) === '1' }
  } catch {
    return { seen: true, usedBefore: false }
  }
}

export function markMovedSeen(): void {
  try {
    localStorage.setItem(SEEN_KEY, '1')
  } catch {
    /* storage blocked — the guide stays under Help */
  }
}
