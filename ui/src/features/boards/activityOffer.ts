// THE ACTIVITY OFFER, AS RULES — which activity has just started in this window, and which of a screen's boards is
// offered for it (the line itself is components/BoardOffer).
//
// A board can be tagged with what it is for (boardSchema `BOARD_TAGS`). When that activity STARTS and a board of the
// screen carries its tag, the board is offered, once, in one quiet line. Nothing switches by itself.
//
// WHAT IT GUARANTEES
//   · A START IS A CHANGE FROM OFF TO ON, SEEN BY THIS WINDOW. An activity already under way when the window opens
//     has not started, so opening Nexus in the middle of a contest offers nothing.
//   · ONCE PER START. An activity is open from its start until it is answered (Switch or Not now) or it ends. Answered,
//     it does not open again while it goes on; after it has ended, its next start opens it again.
//   · FOUR ACTIVITIES START: a contest begins running, Field Day mode is switched on, a POTA/SOTA activation begins, a
//     satellite track is armed. DX chase is a tag and has no start: it is never offered.
//   · NEVER THE BOARD ON SCREEN: where the board shown already carries the tag there is nothing to offer.
//
// Pure rules and one small store per window. It imports the board's type and nothing that can change a board.
import { useSyncExternalStore } from 'react'
import type { Board, BoardTag } from './boardSchema'

/** The activities that start, in the order they are offered where more than one is open. */
export const OFFER_ACTIVITIES = ['contest', 'fieldday', 'activation', 'satpass'] as const
export type OfferActivity = (typeof OFFER_ACTIVITIES)[number]
/** What is under way now, as the window's root reads it. NULL IS "NOT KNOWN YET", which is not "off": an activity
 *  read by a poll of its own (the satellite track) has no answer until that poll has one. */
export type ActivitiesNow = Readonly<Record<OfferActivity, boolean | null>>
export const NO_ACTIVITY: ActivitiesNow = { contest: false, fieldday: false, activation: false, satpass: false }

export interface OfferState {
  /** The last reading, or null before the first. */
  seen: ActivitiesNow | null
  /** Started and not yet answered, in `OFFER_ACTIVITIES`' order. */
  open: readonly OfferActivity[]
}

/** The state after a reading of what is under way (see the header). An activity starts only from a reading that SAID
 *  it was off: from no reading at all, or from "not known yet", on is not a start. And "not known" changes nothing:
 *  what was open stays open, and what was last known stays what was last known. */
export function followActivities(state: OfferState, now: ActivitiesNow): OfferState {
  const seen = state.seen
  const known = (a: OfferActivity): boolean | null => now[a] ?? seen?.[a] ?? null
  const open = OFFER_ACTIVITIES.filter((a) => (now[a] === null ? state.open.includes(a) : now[a] && (state.open.includes(a) || seen?.[a] === false)))
  const next = Object.fromEntries(OFFER_ACTIVITIES.map((a) => [a, known(a)])) as Record<OfferActivity, boolean | null>
  const same = seen != null && OFFER_ACTIVITIES.every((a) => seen[a] === next[a]) && open.length === state.open.length && open.every((a, i) => a === state.open[i])
  return same ? state : { seen: next, open }
}

/** What the window's root knows, as it holds it. */
export interface ActivityFacts {
  /** The station's snapshot and settings have both arrived. */
  stationAnswered: boolean
  /** A contest is running (the station's own word for it). */
  contestRunning: boolean
  /** The contest picked is a Field Day event. */
  fieldDayEvent: boolean
  /** Field Day mode (the contest mode's switch) is on. */
  fieldDayMode: boolean
  /** A POTA/SOTA activation is under way. */
  activation: boolean
  /** A satellite track is armed or running; null until the track's own poll has answered once. */
  satTrack: boolean | null
}

/** The reading the window tells (`tellActivities`), or null where there is nothing to tell yet: before the station
 *  has answered, a contest already running would be read as off and then, a moment later, as starting. The satellite
 *  pass is the track poll's own answer, unknown until it has one (its first answer can be seconds behind the
 *  station's). A contest is one that is running and is not a Field Day event; Field Day is its mode switched on. */
export function readActivities(f: ActivityFacts): ActivitiesNow | null {
  if (!f.stationAnswered) return null
  return { contest: f.contestRunning && !f.fieldDayEvent, fieldday: f.fieldDayMode && f.fieldDayEvent, activation: f.activation, satpass: f.satTrack }
}

/** The tag a started activity looks for: its own name (every activity that starts is a tag; not every tag starts). */
const tagOf = (activity: OfferActivity): BoardTag => activity

/** What is offered on a screen: the first open activity for which one of the screen's own boards carries the tag and
 *  the board on screen does not; null where there is nothing to offer. */
export function offerOf(open: readonly OfferActivity[], boards: readonly Board[], shownId: string | null): { activity: OfferActivity; board: Board } | null {
  for (const activity of OFFER_ACTIVITIES) {
    if (!open.includes(activity)) continue
    const tagged = boards.filter((b) => b.tags?.includes(tagOf(activity)))
    if (tagged.length === 0 || tagged.some((b) => b.id === shownId)) continue
    return { activity, board: tagged[0] }
  }
  return null
}

// ── THIS WINDOW'S STATE ────────────────────────────────────────────────────────────────────────────────────────
let state: OfferState = { seen: null, open: [] }
const listeners = new Set<() => void>()
const set = (next: OfferState) => {
  if (next === state) return
  state = next
  for (const l of [...listeners]) l()
}

/** The window's root, on every reading of what is under way. */
export function tellActivities(now: ActivitiesNow): void {
  set(followActivities(state, now))
}

/** An offer was answered (Switch or Not now): that start is not offered again. */
export function answerOffer(activity: OfferActivity): void {
  if (state.open.includes(activity)) set({ ...state, open: state.open.filter((a) => a !== activity) })
}

/** The activities started and not yet answered, in a component. */
export function useOpenOffers(): readonly OfferActivity[] {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => void listeners.delete(l)
    },
    () => state.open,
  )
}

/** Tests: forget everything. */
export function __resetActivityOfferForTests(): void {
  state = { seen: null, open: [] }
  for (const l of [...listeners]) l()
}
;(globalThis as { __nexusTestResets?: Set<() => void> }).__nexusTestResets?.add(__resetActivityOfferForTests)
