// THE SPOTS AND THE NEEDS, READ WHEN THE SPOTS CHANGE.
//
// The snapshot says when the cluster and RBN spots changed (`spotsRev`), so a window reads the Spots
// list, and the Needed board that is worked out from them, then, and not on a timer alone: a spot used
// to wait up to 15 s for the list and 30 s for the board after the station had it.
//
//  * AT MOST `gapMs` APART, AND NEVER TWO AT ONCE. A contest weekend's feed moves the revision on every
//    poll; the list is then read at the gap's pace, and a read in flight is finished first. After a slow
//    read the station rests at least half the gap.
//  * THE OLD TIMERS STAY BEHIND IT (`everyMs`). Much here changes with no spot: ages, spots ageing out,
//    what was worked, a contest's multipliers, the licence, and on the needs the stations this radio and
//    PSK Reporter hear and the parks on the air.
//  * A LIST THE OPERATOR IS ON CHANGES NO MORE OFTEN THAN IT DID. While the pointer is on a list drawn
//    from the feed, or the keyboard is in one, the old pace holds, so a busy cluster never moves a row out
//    from under a click. The newest is read as soon as they leave it. A window that is not on show too.
//  * THE SPOTS FOLLOW THE STATION ONLY WHILE A LIST DRAWN FROM THEM IS ON SHOW. With none (FT, the logbook, a
//    folded pane, a digital screen kept mounted behind another), a contest's flood would be read and drawn every
//    second for nothing but a card's few rows: the 15 s timer alone reads them then, as it always did, and the
//    spots that came meanwhile are read as soon as a list shows. The needs follow the station whatever is on
//    show: the alerts and the needs colours on every screen are worked out from them.
//  * A READ THAT NEVER ANSWERS IS GIVEN UP after four timer periods, and read again. A contact logged while one
//    is out waits for it no longer than `NEEDS_STUCK_MS`.
//  * A COMPUTER DRIVING ANOTHER STATION KEEPS THE TIMERS ALONE: each read crosses the link.
import { useCallback, useEffect, useRef } from 'react'
import { POLL_STUCK_MS, SingleFlightLatch } from '../singleFlight'
import { drivesAnotherStation } from './durableStore'
import { ASK_AGAIN_AFTER_MS, ASK_AGAIN_TIMES } from './notAnswered'

/** The least time between two reads of the Spots list. */
export const SPOTS_GAP_MS = 1_000
/** …and of the needs. One read works the whole board out again against the log: 25 ms of processor with
 *  2,000 spots and 20,000 contacts, 100 ms with 8,000 and 60,000 (2026-12-19), outside the engine's lock.
 *  Every window showing needs asks for its own, and a slow computer takes several times as long; at five
 *  seconds the worst of these is 2 % of one core a window. */
export const NEEDS_GAP_MS = 5_000
/** How long a read of the needs that is out when a contact is logged may stay out before it is given up and the
 *  needs read again: two gaps, and the asks again of a read refused while a contact is still being saved
 *  (features/notAnswered: four asks, each after the engine's own wait of up to two seconds, a second apart).
 *  Twenty-one seconds, where the timer's four periods are two minutes. A read with no contact behind it keeps the
 *  four periods (#335: each read given up still holds a backend worker). */
export const NEEDS_STUCK_MS = 2 * NEEDS_GAP_MS + (ASK_AGAIN_TIMES + 1) * 2_000 + ASK_AGAIN_TIMES * ASK_AGAIN_AFTER_MS
/** How often a list held for the pointer, or a list not on show, is looked at again. */
const HELD_LOOK_MS = 250

/** The lists drawn from the spots, each with rows or marks to click, the selected DXpedition's recent spots (its
 *  part, so that its first spot shows as soon as any other's would), and the contest's Available now box (drawn while a
 *  contest runs, with or without a spot in it yet). */
const SPOTS_LISTS = '.sp-grid, .bandmap, .bandstrip, .vfo-act, .ph-scope-canvas-wrap, .dxv-recent-spots, .avail'
/** The needs order, filter or colour those and these. */
const NEEDS_LISTS = `${SPOTS_LISTS}, .np-grid, .or-grid, .station-list, .needed-band`

/** Whether one of `lists` is on show: in the page, and not on a screen App keeps mounted behind another (`hidden`).
 *  Read off the elements alone, so it lays nothing out. */
function onShow(lists: string): boolean {
  for (const el of document.querySelectorAll(lists)) if (!el.closest('[hidden]')) return true
  return false
}

/** Whether the operator's pointer or keyboard is on one of `lists`, or the window is not on show. */
function inUse(lists: string): boolean {
  if (document.hidden) return true
  for (const el of document.querySelectorAll(lists)) if (el.matches(':hover')) return true
  const at = document.activeElement
  return !!at?.closest(lists) && at.matches(':focus-visible')
}

interface Feed {
  label: string
  /** `owns()` is false once the answer is no longer wanted. */
  read: (owns: () => boolean) => Promise<unknown>
  gapMs: number
  everyMs: number
  lists: string
  /** Follow the revision only while one of `lists` is on show; the timer alone otherwise. */
  shownOnly?: boolean
  /** How long a read may be out before it is given up: four timer periods, at least `POLL_STUCK_MS`… */
  stuckMs?: number
  /** …or this, once a read has been asked for behind it (`ask`). */
  askedStuckMs?: number
}

/** Reads `feed` at once, then as the header says. */
function follow({ label, read, gapMs, everyMs, lists, shownOnly = false, stuckMs = Math.max(POLL_STUCK_MS, 4 * everyMs), askedStuckMs = stuckMs }: Feed) {
  const latch = new SingleFlightLatch(label, Math.min(stuckMs, askedStuckMs))
  let revision = 0
  let readAt = 0 // the revision the last read was asked at
  let asked = true
  let timed = false // the timer came round since the last read began
  let began = 0
  let ended = 0
  let stopped = false
  let timer: number | undefined
  /** How long the read out may stay out. */
  const patience = () => (asked ? askedStuckMs : stuckMs)
  const look = () => {
    window.clearTimeout(timer)
    if (stopped) return
    const now = performance.now()
    if (latch.inFlight && now - began > patience() && latch.abandonIfStuck(now)) ended = now
    let due = now
    if (latch.inFlight) due = began + patience() + 1
    else if (!asked) {
      if (!timed && revision === readAt) return
      const held = !timed && (inUse(lists) || (shownOnly && !onShow(lists)))
      due = held ? now + HELD_LOOK_MS : Math.max(began + gapMs, ended + gapMs / 2)
    }
    if (due > now) {
      timer = window.setTimeout(look, due - now)
      return
    }
    const gen = latch.begin(now)
    if (gen === null) return
    began = now
    readAt = revision
    asked = timed = false
    const done = () => {
      if (!latch.owns(gen)) return
      latch.end(gen)
      ended = performance.now()
      look()
    }
    read(() => !stopped && latch.owns(gen)).then(done, done)
    if (latch.inFlight) look() // the watchdog
  }
  look()
  const every = window.setInterval(() => {
    timed = true
    look()
  }, everyMs)
  return {
    /** The station's revision now. */
    moved(to: number) {
      if (to === revision) return
      revision = to
      look()
    },
    /** Read now, or again as soon as the read in flight, which may be older than the reason, is in. */
    ask() {
      asked = true
      look()
    },
    stop() {
      stopped = true
      window.clearTimeout(timer)
      window.clearInterval(every)
    },
  }
}

function useFeed(on: boolean, revision: number | undefined, feed: Feed): () => void {
  const follower = useRef<ReturnType<typeof follow> | null>(null)
  const latest = useRef(feed)
  latest.current = feed
  useEffect(() => {
    if (!on) return
    const f = follow({ ...latest.current, read: (owns) => latest.current.read(owns) })
    follower.current = f
    return () => {
      f.stop()
      follower.current = null
    }
  }, [on])
  useEffect(() => {
    if (!drivesAnotherStation()) follower.current?.moved(revision ?? 0)
  }, [on, revision])
  return useCallback(() => follower.current?.ask(), [])
}

/** Keep the Spots list read: `revision` is the snapshot's `spotsRev`, `everyMs` the timer behind it. */
export function useSpotsFeedReads(on: boolean, revision: number | undefined, everyMs: number, read: Feed['read']): void {
  useFeed(on, revision, { label: 'spots', read, gapMs: SPOTS_GAP_MS, everyMs, lists: SPOTS_LISTS, shownOnly: true })
}

/** Keep the needs read, the same way. Returns the call that reads them at once (a contact logged). */
export function useNeedsFeedReads(revision: number | undefined, everyMs: number, read: Feed['read']): () => void {
  return useFeed(true, revision, { label: 'needs', read, gapMs: NEEDS_GAP_MS, everyMs, lists: NEEDS_LISTS, askedStuckMs: NEEDS_STUCK_MS })
}
