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
//   · NEVER OVER OPERATING, as the welcome: not while the station counts as paused for a contest (contest
//     mode on, a session running or an Unassisted entry, the rule the station pauses the network by), not while the station is
//     transmitting, and never by itself on a computer driving another station (the Remote page among
//     them). Taken away by operating that begins, it is unmarked and waits for the next launch.
//   · NOTHING IS TURNED ON UNTIL THE OPERATOR TICKS ITS BOX AND CONTINUES: the box opens unticked
//     (opt-in, an operator ruling of 2026-12-06), and only a tick and Continue turns both settings on. Continued with the box unticked, answered "Not now", or closed any other way
//     (Escape, the close button), nothing is turned on, and it is marked as answered. Its stored settings stay off as
//     they ship, so an install that never sees it (a settings reset, the Remote page) is not in.
//   · A YES IS AN ANSWER ONLY ONCE IT IS SAVED: where the save fails, the step is unmarked and offered again
//     at the next launch.
//   · A store that cannot be read or written counts as answered: never nag.
//   · NEVER FOR AN OPERATOR WHO ALREADY ANSWERED (1.27's invitation, an operator ruling of 2026-12-17): one
//     who turned the network on from a screen that shows what is sent (`osn.consented`, set by this step's
//     yes and by a switch turned on in Settings, and never put back) is not asked, mark or no mark; nor is
//     one who answered the step before (its mark). "Not now" is a no, and marks it like any other.
//   · ITS BOXES ARE A LIST (`OSN_INVITE_BOXES`), each with the settings its tick turns on, so
//     another can be added beside the first; a yes is the ticked boxes together (`osnInvitePatch`).
//
// THE BAND FIGURES PAGE is the same for an operator ALREADY TAKING PART, whose earlier yes was given to a
// text that did not name the figures: that yes never counts as this one. It is offered where the network
// was agreed to, a switch is on and the figures are not in use (`askForFigures`), once per install by a
// mark of its own, and with the step's manners above. One who agreed in Settings, or whose earlier yes the
// station counted, has no mark of the step and is never shown it (`osn.consented`): they get this page, and the
// next one, all the same. It comes alone: not in a launch where the step was
// answered, which named the figures itself. Its yes sets `figures` and nothing else; every other way off
// the page changes nothing and marks it seen. Figures in use, whichever screen the yes was given on, mark
// it seen too: an operator who stops them in Settings is not asked again. So does a NO to them in Settings
// ("Stop using the band figures"), once saved, by the decodes switch's rule below (an operator ruling;
// SettingsPanel.tsx `saveForm`): never pressed, not saved or a failed save is no answer.
//
// THE DECODES PAGE ("Share what my radio decodes") is the same again, for an operator already sharing how
// their calls end, whose yes was given to a text that did not say what the radio decodes is sent: that yes
// never counts as this one, so they send none of it until they tick and continue here. It is offered where
// the network was agreed to, "Share how my calls end" is on and the decodes are not shared (`askForHeard`),
// once per install by a mark of its own, with the step's manners, and alone: not in a launch where the
// step or the band figures page came (the figures page, where both are due, comes first, and this one at a
// later launch). Its yes sets `sendHeard` and nothing else; every other way off the page changes nothing and
// marks it seen, and decodes shared, whichever screen the yes was given on, mark it seen too. So does a NO on the
// decodes switch in Settings, once saved (an operator ruling; SettingsPanel.tsx `saveForm`): that is the answer.
// A switch that stood off by itself and was never pressed is none: that operator is still asked once.
// The step's own yes includes them: its text says what they send, and they follow "Share how my calls end".
import type { OsnSettings } from '../types'

const SEEN_KEY = 'nexus.shell.osnSeen'
const FIGURES_SEEN_KEY = 'nexus.shell.osnFiguresSeen'
const HEARD_SEEN_KEY = 'nexus.shell.osnHeardSeen'

/** The yes: BOTH settings on, "Share how my calls end" and "Show scores" (one box covers both), and the
 *  consent the station waits for before it sends anything: this step showed what is sent, the band
 *  figures' requests and what the radio decodes included. Sharing the decodes follows "Share how my
 *  calls end", which this yes turns on (an operator ruling: on where outcomes are on). */
export const OSN_JOIN = { osn: { takePart: true, showScores: true, consented: true, figures: true, sendHeard: true } } as const

/** The invitation's boxes, in the order drawn, each UNTICKED as the page opens: its id and the settings a
 *  tick turns on (its words are OsnStep.tsx's `INVITE_LABEL`, which a new id must be given). "Take part" covers both switches and the band figures, as the step always has. */
export const OSN_INVITE_BOXES = [{ id: 'join', yes: OSN_JOIN.osn }] as const

export type OsnInviteBoxId = (typeof OSN_INVITE_BOXES)[number]['id']

/** What a Continue with these boxes ticked turns on: each ticked box's settings, and nothing for none. */
export function osnInvitePatch(ticked: readonly string[]): Partial<OsnSettings> {
  return Object.assign({}, ...OSN_INVITE_BOXES.filter((b) => ticked.includes(b.id)).map((b) => b.yes))
}

function readMark(key: string): boolean {
  try {
    return localStorage.getItem(key) === '1'
  } catch {
    return true
  }
}

function writeMark(key: string): void {
  try {
    localStorage.setItem(key, '1')
  } catch {
    /* storage blocked: Settings still has the section */
  }
}

export const readOsnSeen = (): boolean => readMark(SEEN_KEY)
export const markOsnSeen = (): void => writeMark(SEEN_KEY)
export const readOsnFiguresSeen = (): boolean => readMark(FIGURES_SEEN_KEY)
export const markOsnFiguresSeen = (): void => writeMark(FIGURES_SEEN_KEY)
export const readOsnHeardSeen = (): boolean => readMark(HEARD_SEEN_KEY)
export const markOsnHeardSeen = (): void => writeMark(HEARD_SEEN_KEY)

/** Whether the band figures page concerns this station: it takes part, and the figures are not in use. */
export function askForFigures(osn: OsnSettings | undefined): boolean {
  return osn?.consented === true && (osn.takePart || osn.showScores) && osn.figures !== true
}

/** Whether the decodes page concerns this station: it agreed to the network, shares how its calls end, and
 *  does not share what its radio decodes. */
export function askForHeard(osn: OsnSettings | undefined): boolean {
  return osn?.consented === true && osn.takePart === true && osn.sendHeard !== true
}

/** A callsign and a locator of at least four characters, as the network needs them (the station's
 *  own check, `osn::my_identity`, is the one that decides; this only says when to ask). */
export function osnIdentified(call: string | undefined, grid: string | undefined): boolean {
  const c = (call ?? '').trim()
  const g = (grid ?? '').trim()
  return /^[A-Z0-9/]{3,11}$/i.test(c) && /[A-Z]/i.test(c) && /\d/.test(c) && /^[A-R]{2}\d{2}/i.test(g)
}

/** Whether to show the step, or the band figures page, by itself now. `held`: something of the first run is still on screen (the
 *  setup wizard, the guide or the walk-through it opened), or Settings is open. `contestRunning`: the station
 *  counts as paused for a contest. */
export function shouldOfferOsnStep(s: { seen: boolean; identified: boolean; contestRunning: boolean; onAir: boolean; held: boolean }): boolean {
  return !s.seen && s.identified && !s.contestRunning && !s.onAir && !s.held
}
