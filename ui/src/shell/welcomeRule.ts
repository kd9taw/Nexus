// WELCOME TO THE NEW DESIGN — the rule for the one screen an operator who knew the previous layout is
// shown once (Welcome.tsx draws it; AppShell offers it; whatMovedRows.ts has its table).
//
// It is one screen where there were three dialogs in a row (what moved, the UI scale reset, the looks)
// and two pop-up lines (the Simple layout offer, the scaled-display question): each is a block of it.
//
// What it guarantees:
//   · IT IS OFFERED ONCE, to an operator who used Nexus before this layout, and never to a new one
//     (`shouldOfferWelcome`). "Used before" is the setup wizard's own mark; an install that finishes or
//     skips the wizard in THIS layout is marked as having seen it in the same breath (App calls
//     `markWelcomeSeen` there): the wizard is a new install's welcome. An install that already read the
//     "what moved" guide (its mark) has seen the new layout and is not shown it by itself either.
//   · ONE EXCEPTION TO "ONCE": an install that has seen it but whose UI scale reset is still to be made
//     (useZoomResetNotice.tsx; a 1.26 beta install that read the "what moved" guide is the case) is
//     shown it again at that launch, so the reset is told in its "Changed on this computer" block, with
//     Keep, and never only in a small notice of its own. Any other install that has seen it is not.
//   · IT NEVER OPENS OVER OPERATING: not while a contest is running and not while the station is
//     transmitting. It waits for the next launch instead, unmarked. Opened by itself and then TAKEN
//     AWAY by operating that begins, it is unmarked too, and AppShell says it was taken, not closed:
//     what it told (the reset, the Simple offer, the scaled-display question) is carried to the next
//     launch, which tells it again; nothing changes size under the over (useZoomResetNotice.tsx).
//   · CLOSING IT IS FOR GOOD, whichever way the operator closes it: `markWelcomeSeen` writes its own mark and the
//     marks of the two dialogs it replaced, so an older build run afterwards shows neither.
//   · It is always one click away afterwards: Help ▸ Welcome.
//   · ONE MARK PER DESIGN, not per version: an update never brings it back.
const SEEN_KEY = 'nexus.shell.welcomeSeen'
// The marks of the "what moved" guide and the "Make Nexus yours" card, which this screen replaced.
const MOVED_SEEN_KEY = 'nexus.shell.movedSeen'
const LOOK_SEEN_KEY = 'nexus.shell.lookSeen'
// Written by the setup wizard when it is finished or skipped: an install that has it was in use
// before this launch.
const USED_BEFORE_KEY = 'nexus.features.wizardSeen'

/** Whether to open the welcome by itself now. `resetPending`: the UI scale reset is to be made at this
 *  launch (useZoomResetNotice.tsx), which brings it back to an install that has seen it. */
export function shouldOfferWelcome(s: { seen: boolean; usedBefore: boolean; contestRunning: boolean; onAir: boolean; resetPending?: boolean }): boolean {
  return (!s.seen || s.resetPending === true) && s.usedBefore && !s.contestRunning && !s.onAir
}

/** What this computer remembers. A store that cannot be read reads as "seen": never nag. */
export function readWelcomeState(): { seen: boolean; usedBefore: boolean } {
  try {
    return {
      seen: localStorage.getItem(SEEN_KEY) === '1' || localStorage.getItem(MOVED_SEEN_KEY) === '1',
      usedBefore: localStorage.getItem(USED_BEFORE_KEY) === '1',
    }
  } catch {
    return { seen: true, usedBefore: false }
  }
}

export function markWelcomeSeen(): void {
  try {
    for (const key of [SEEN_KEY, MOVED_SEEN_KEY, LOOK_SEEN_KEY]) localStorage.setItem(key, '1')
  } catch {
    /* storage blocked: the welcome stays under Help */
  }
}
