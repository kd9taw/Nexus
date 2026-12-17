// THE GUIDED BOARD'S STATION RULE — which heard stations the operator can call now (Workable), which not yet and
// why (Watching), and which are calling the operator (Calling you). Pure: the widgets (features/widgets/ft/guided)
// feed it from the FT slices and the operator's lists, and draw what comes back. It reads decodes and the roster;
// it decides nothing that goes on the air.
//
// WHAT IT GUARANTEES
//   · ONE STATION, ONE PLACE. A heard station is in at most one of the three lists, and never in any when it is the
//     operator's own call, the station of the contact in progress, or a call put away (blocked, hidden: Needed on
//     this band's own `putAway`).
//   · CALLING YOU: its last frame addressed the operator (`Station.calling`, base calls compared as the engine's
//     `same_call`), or one of this period's decodes from it is directed to the operator. Oldest first. NOT a station
//     whose last frame to the operator was a sign-off (RR73 or 73: `lastKind` 'signoff', or this period's decode
//     `signoff`): it has finished with the operator, and Answer would start the contact again. It is free, so it reads
//     as any station that has just signed off (Workable, "Just finished with"). An RRR ('roger') still calls: it
//     waits for the operator's 73.
//   · WORKABLE: heard within the last `RECENT_SLOTS` periods, and its last frame addressed nobody (a CQ) and that CQ
//     is not directed away from the operator, or it has just signed off (`DecodeRow.signoff` this period, or a
//     sign-off as its last frame where the engine sends the kind). A CQ to a zone, a state, POTA or TEST stays
//     Workable: whether it includes the operator is not known here, and nothing is guessed.
//   · WATCHING: every other station heard within `WATCH_SECS`, with the reason in data (`WatchReason`): a CQ DX
//     from the operator's own country, a CQ to another continent (AF AS EU NA OC SA only), a station working
//     someone else (with the kind of its last frame where the engine sends it, "busy" where it does not), or one
//     not heard for a while.
//   · NEEDED FIRST, IN NEEDED ON THIS BAND'S OWN ORDER (`needed`, the output of `neededOnBand` for the same
//     stations), so this board and that pane never disagree; inside one need level a station that heard the
//     operator comes first. Then the stations never worked on this band, strongest first; then those worked on
//     this band (`dim`), strongest first. The call breaks every tie, so the order never flickers.
//   · NO NETWORK, NO STATE: the same input gives the same lists.
import type { DecodeRow, NeedTag, Station } from '../../../../types'
import { baseCall, sameCall } from '../../../../callsign'
import type { NeededCard } from '../neededOnBand'

/** How many periods a station stays callable after it was last heard. */
export const RECENT_SLOTS = 4
/** How long a station not heard any more stays in Watching (seconds). */
export const WATCH_SECS = 600
/** The continents a directed CQ is judged against. */
const CONTINENTS = new Set(['AF', 'AS', 'EU', 'NA', 'OC', 'SA'])

/** Why a station cannot be called yet, in data; the widget puts it in words. */
export type WatchReason =
  | { kind: 'cqDxHome' }
  | { kind: 'cqContinent'; theirs: string; yours: string }
  | { kind: 'inContact'; with: string }
  | { kind: 'calling'; to: string }
  | { kind: 'busy'; with: string }
  | { kind: 'notHeard'; secs: number }

/** What a Workable station is doing now. */
export type NowState = { kind: 'cq'; dir: string | null } | { kind: 'finished'; with: string } | { kind: 'other' }

/** One station on one of the lists. */
export interface GuidedRow {
  call: string
  grid: string | null
  country: string | null
  snr: number
  freqHz?: number
  /** The lead need, as Needed on this band reads it, or null. */
  lead: NeedTag | null
  tags: NeedTag[]
  /** Needed on this band lists it (a need, or the watch list). */
  needed: boolean
  /** Worked on this band before and needed for nothing here (drawn dimmed, last). */
  dim: boolean
  /** Worked before on any band (the hollow mark). */
  worked: boolean
  /** A receiver reported hearing the operator from it, on this band, recently. */
  heardYou: boolean
  lastHeardSlot: number
  now?: NowState
  why?: WatchReason
}

export interface GuidedInput {
  stations: readonly Station[]
  slot: number
  periodSecs: number
  myCall: string
  /** The call of the contact in progress (the card's), or null. */
  workingCall: string | null
  /** Needed on this band's cards for the same stations, in its order. */
  needed: readonly NeededCard[]
  /** Blocked or hidden by the operator. */
  putAway: (call: string) => boolean
  /** Calls a receiver reported hearing the operator from (upper case). */
  heardYou: ReadonlySet<string>
  /** This period's decodes: who signed off, who called the operator. */
  decodes: readonly DecodeRow[]
  /** The operator's own DXCC entity, and its continent; null while not known (nothing is judged on it then). */
  homeEntity: string | null
  homeContinent: string | null
}

export interface GuidedLists {
  workable: GuidedRow[]
  watching: GuidedRow[]
  callers: GuidedRow[]
}

/** The lists (see the header). */
export function guidedStations(i: GuidedInput): GuidedLists {
  const needIndex = new Map(i.needed.map((c, n) => [c.call.toUpperCase(), n]))
  const needOf = new Map(i.needed.map((c) => [c.call.toUpperCase(), c]))
  // This period's decodes, by the sender's call.
  const signedOff = new Map<string, string | null>()
  const calledMe = new Set<string>()
  const doneWithMe = new Set<string>()
  for (const d of i.decodes) {
    if (!d.from || d.mine) continue
    const from = d.from.toUpperCase()
    if (d.directedToMe) (d.signoff ? doneWithMe : calledMe).add(from)
    if (d.signoff) signedOff.set(from, addressee(d.message))
  }
  const workable: GuidedRow[] = []
  const watching: GuidedRow[] = []
  const callers: GuidedRow[] = []
  const watchSlots = i.periodSecs > 0 ? Math.ceil(WATCH_SECS / i.periodSecs) : 40
  for (const s of i.stations) {
    const up = s.call.toUpperCase()
    if (i.myCall && sameCall(s.call, i.myCall)) continue
    if (i.workingCall && sameCall(s.call, i.workingCall)) continue
    if (i.putAway(s.call)) continue
    const age = i.slot - s.lastHeardSlot
    if (age > watchSlots) continue
    const card = needOf.get(up)
    const row: GuidedRow = {
      call: s.call,
      grid: s.grid,
      country: s.country ?? null,
      snr: s.snr,
      ...(s.freqHz != null ? { freqHz: s.freqHz } : {}),
      lead: card?.lead ?? null,
      tags: card?.tags ?? [],
      needed: card != null,
      dim: s.workedBand === true && card == null,
      worked: s.worked,
      heardYou: i.heardYou.has(up) || i.heardYou.has(baseCall(up)),
      lastHeardSlot: s.lastHeardSlot,
    }
    const signedOffToMe = s.lastKind === 'signoff' || doneWithMe.has(up)
    const callingMe = (!signedOffToMe && s.calling != null && i.myCall !== '' && sameCall(s.calling, i.myCall)) || calledMe.has(up)
    if (callingMe && age <= RECENT_SLOTS) {
      callers.push(row)
      continue
    }
    if (age > RECENT_SLOTS) {
      watching.push({ ...row, why: { kind: 'notHeard', secs: age * i.periodSecs } })
      continue
    }
    const finished = signedOff.has(up) ? (signedOff.get(up) ?? s.calling ?? null) : s.lastKind === 'signoff' ? (s.calling ?? null) : null
    if (finished) {
      workable.push({ ...row, now: { kind: 'finished', with: finished } })
      continue
    }
    if (s.calling != null) {
      const who = s.calling
      const why: WatchReason =
        s.lastKind === 'call' ? { kind: 'calling', to: who } : s.lastKind === 'report' || s.lastKind === 'roger' || s.lastKind === 'signoff' ? { kind: 'inContact', with: who } : { kind: 'busy', with: who }
      watching.push({ ...row, why })
      continue
    }
    const dir = s.cqDir?.trim().toUpperCase() || null
    if (dir === 'DX' && i.homeEntity && s.country && s.country === i.homeEntity) {
      watching.push({ ...row, why: { kind: 'cqDxHome' } })
      continue
    }
    if (dir && CONTINENTS.has(dir) && i.homeContinent && dir !== i.homeContinent) {
      watching.push({ ...row, why: { kind: 'cqContinent', theirs: dir, yours: i.homeContinent } })
      continue
    }
    // A frame that addressed nobody: a CQ, or, where the engine says so, something else (free text).
    workable.push({ ...row, now: s.lastKind == null || s.lastKind === 'cq' ? { kind: 'cq', dir } : { kind: 'other' } })
  }
  const order = (a: GuidedRow, b: GuidedRow): number => {
    const ga = group(a)
    const gb = group(b)
    if (ga !== gb) return ga - gb
    if (ga === 0) {
      // Needed on this band's order; inside one need level, a station that heard the operator first.
      const ca = needOf.get(a.call.toUpperCase())!
      const cb = needOf.get(b.call.toUpperCase())!
      if (ca.rank !== cb.rank) return cb.rank - ca.rank
      if (a.heardYou !== b.heardYou) return a.heardYou ? -1 : 1
      return needIndex.get(a.call.toUpperCase())! - needIndex.get(b.call.toUpperCase())!
    }
    if (ga === 1 && a.heardYou !== b.heardYou) return a.heardYou ? -1 : 1
    return b.snr - a.snr || a.call.localeCompare(b.call)
  }
  workable.sort(order)
  watching.sort(order)
  callers.sort((a, b) => a.lastHeardSlot - b.lastHeardSlot || a.call.localeCompare(b.call))
  return { workable, watching, callers }
}

/** 0 needed, 1 the rest never worked on this band, 2 worked on this band. */
function group(r: GuidedRow): number {
  return r.needed ? 0 : r.dim ? 2 : 1
}

/** The call a standard message is addressed to (its first word), or null. */
function addressee(message: string): string | null {
  const first = message.trim().split(/\s+/)[0]
  return first && first !== 'CQ' ? first : null
}
