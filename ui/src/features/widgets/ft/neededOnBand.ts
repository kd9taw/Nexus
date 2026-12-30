// NEEDED ON THIS BAND, THE JOIN — which of the stations the radio is decoding now fill a need on the band
// the dial is on, and in what order. Pure: the widget (features/widgets/ft/NeededBand) feeds it from the
// FT slices and the operator's lists, and draws what comes back.
//
// WHAT IT GUARANTEES
//   · THE ROSTER'S OWN READING OF A NEED (components/OperateRoster), so the two never disagree about a
//     station: the call's alerts gated to this band and mode first (`alertsForSurface`), the lead tag from
//     the strongest alert that survives, the activity labels (DXped, POTA, SOTA, WWFF) never a need, and a
//     confirmation alone on a station already worked on this band not one either (`confirmOnlyOnWorkedBand`).
//     A station on the watch list is one, as it is under the roster's Needed only.
//   · HEARD NOW: only a station heard within the roster's recency window (`ACTIVE_CYCLES` periods).
//   · THE HIGHLIGHT LIST DECIDES WHAT IS LISTED (features/needSignals `needListed`): a station is listed when
//     one of its needs is a meaning the list has switched on, or a tag-only need; a watched station always.
//   · NOT A CALL THE OPERATOR PUT AWAY: a blocked call and a hidden one (the hide list, the row menu's
//     scoped hides) are not listed.
//   · MOST VALUABLE FIRST, on the need engine's own number (`chaseRank`, the one the roster's sort by need
//     and the Needed board use), a watched station at least at the watch list's rank; then the stronger
//     signal; then the call, so the order never flickers between two equal stations.
//   · NO NETWORK, NO STATE: the same input gives the same cards.
import type { NeedAlert, NeedTag, Station, Tier } from '../../../types'
import type { SignalId } from '../../../tokens/signals'
import { NEED_TIER, alertsForSurface, chaseRank, confirmOnlyOnWorkedBand, isActivityTag, strongestNeed } from '../../needs'
import { needListed } from '../../needSignals'

/** How many periods a station stays "heard now": the call roster's window. */
export const ACTIVE_CYCLES = 3

/** One station on the list. */
export interface NeededCard {
  call: string
  grid: string | null
  entity: string | null
  snr: number
  /** The lead need (the strongest surviving alert's first real need), or null for a watched station with none. */
  lead: NeedTag | null
  /** Every need it fills here, the lead first. */
  tags: NeedTag[]
  /** On the operator's watch list. */
  watch: boolean
  /** Where it sorts (higher first). */
  rank: number
  /** The audio offset it was last heard on, where the station carries one (the roster's double-click passes it). */
  freqHz?: number
}

export interface NeededInput {
  stations: readonly Station[]
  /** The current period, to age the stations against. */
  slot: number
  band: string
  tier: Tier
  needByCall: ReadonlyMap<string, NeedTag>
  needAlertsByCall?: ReadonlyMap<string, NeedAlert[]>
  /** The highlight list's switch for a meaning. */
  enabled: (s: SignalId) => boolean
  /** On the watch list. */
  watched: (s: Station) => boolean
  /** Blocked or hidden by the operator. */
  putAway: (call: string) => boolean
}

/** The cards, most valuable first (see the header). */
export function neededOnBand(i: NeededInput): NeededCard[] {
  const out: NeededCard[] = []
  for (const s of i.stations) {
    if (i.slot - s.lastHeardSlot > ACTIVE_CYCLES) continue
    if (i.putAway(s.call)) continue
    const up = s.call.toUpperCase()
    const raw = i.needAlertsByCall?.get(up)
    const alerts = alertsForSurface(raw, i.band, i.tier)
    const lead: NeedTag | null =
      strongestNeed(alerts)?.tags.find((t) => !isActivityTag(t)) ?? (raw && raw.length > 0 ? null : (i.needByCall.get(up) ?? null))
    const seen = new Set<NeedTag>()
    if (lead) seen.add(lead)
    for (const a of alerts ?? []) for (const t of a.tags) if (!isActivityTag(t)) seen.add(t)
    const tags = [...seen]
    const watch = i.watched(s)
    const needed = lead != null && !confirmOnlyOnWorkedBand(tags, s.workedBand || s.workedBandEarlier)
    if (!watch && !(needed && tags.some((t) => needListed(t, i.enabled)))) continue
    const rank = Math.max(needed ? chaseRank(alerts, lead) : 0, watch ? NEED_TIER.Wanted : 0)
    out.push({
      call: s.call,
      grid: s.grid,
      entity: s.country ?? null,
      snr: s.snr,
      lead: needed ? lead : null,
      tags: needed ? tags : [],
      watch,
      rank,
      ...(s.freqHz != null ? { freqHz: s.freqHz } : {}),
    })
  }
  return out.sort((a, b) => b.rank - a.rank || b.snr - a.snr || a.call.localeCompare(b.call))
}
