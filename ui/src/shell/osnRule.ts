// THE OPEN SPOTTING NETWORK STEP — the rule for the one page that asks an operator to take part
// (OsnStep.tsx draws it; AppShell offers it, inside the welcome screen or on its own).
//
// What it guarantees:
//   · IT IS SHOWN ONCE PER INSTALL, by its own mark, apart from the welcome's. So it reaches every
//     operator once whatever they saw before it existed: an operator updating from 1.25 meets it as
//     the welcome's first page; one who already closed the welcome in a 1.26 beta meets it alone, at
//     the next launch, without the rest of the welcome again; a new install meets it alone once the
//     setup wizard (and the guide or walk-through it may open) has closed, and Settings too, which
//     the wizard's Finish may open: the step never stands over Settings.
//   · ONLY ON AN INSTALL WHOSE SETUP IS DONE (the setup wizard's own mark, which the welcome reads as
//     "used before"), AND ONCE NEXUS HAS A CALLSIGN AND A LOCATOR of at least four characters: the
//     network uses both, and asking before the operator has given them would ask about nothing.
//   · NEVER OVER OPERATING, as the welcome: not while a contest is running, not while the station is
//     transmitting, and never by itself on a computer driving another station (the Remote page among
//     them). Taken away by operating that begins, it is unmarked and waits for the next launch.
//   · NOTHING IS TURNED ON UNTIL THE OPERATOR TICKS ITS BOX AND CONTINUES: the box opens unticked
//     (opt-in, an operator ruling of 2026-12-06), and only a tick and Continue turns both settings on. Continued with the box unticked, or closed any other way (Escape, the close
//     button), nothing is turned on, and it is marked as answered. Its stored settings stay off as
//     they ship, so an install that never sees it (a settings reset, the Remote page) is not in.
//   · A store that cannot be read or written counts as answered: never nag.
const SEEN_KEY = 'nexus.shell.osnSeen'

/** The yes: BOTH settings on, "Share how my calls end" and "Show scores" (one box covers both), and the
 *  consent the station waits for before it sends anything: this step showed what is sent. */
export const OSN_JOIN = { osn: { takePart: true, showScores: true, consented: true } } as const

export function readOsnSeen(): boolean {
  try {
    return localStorage.getItem(SEEN_KEY) === '1'
  } catch {
    return true
  }
}

export function markOsnSeen(): void {
  try {
    localStorage.setItem(SEEN_KEY, '1')
  } catch {
    /* storage blocked: Settings still has the section */
  }
}

/** A callsign and a locator of at least four characters, as the network needs them (the station's
 *  own check, `osn::my_identity`, is the one that decides; this only says when to ask). */
export function osnIdentified(call: string | undefined, grid: string | undefined): boolean {
  const c = (call ?? '').trim()
  const g = (grid ?? '').trim()
  return /^[A-Z0-9/]{3,11}$/i.test(c) && /[A-Z]/i.test(c) && /\d/.test(c) && /^[A-R]{2}\d{2}/i.test(g)
}

/** Whether to show the step by itself now. `held`: something of the first run is still on screen (the
 *  setup wizard, the guide or the walk-through it opened), or Settings is open. */
export function shouldOfferOsnStep(s: { seen: boolean; identified: boolean; contestRunning: boolean; onAir: boolean; held: boolean }): boolean {
  return !s.seen && s.identified && !s.contestRunning && !s.onAir && !s.held
}
