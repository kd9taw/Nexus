// AVAILABLE NOW — what the spots would add to the running contest, band by band: the stations not yet
// worked and the multipliers they would add. The contester's standard look at "which band is worth the
// most right now".
//
// What it guarantees:
//   · IT DECIDES NOTHING. Whether a spot is a dupe, and which multipliers working it would add, are the
//     contest's own verdicts (features/contestSpotMarks, which reads the strip's dupe check and the
//     scorer's multipliers off the spot). This module only counts them.
//   · A STATION IS COUNTED ONCE PER BAND however many times it is spotted there, and a multiplier once
//     per band however many stations would add it.
//   · A PREDICTED MULTIPLIER IS NEVER COUNTED AS ONE. What the call history predicts is counted apart
//     (`predicted`), and only where no spot on the band confirms the same multiplier.
//   · WHAT CANNOT BE WORKED IS LEFT OUT: a dupe, a beacon or a bulletin, and a spot off the band plan.
//
// Pure: the caller supplies the spots and the marker.
import type { SpotContestMult, SpotRow } from '../../types'
import type { SpotMarker } from '../contestSpotMarks'
import { bandRank } from '../contestOperators'

/** One band's count. */
export interface AvailBand {
  band: string
  /** Stations spotted on the band that are not yet worked there. */
  stations: number
  /** Distinct multipliers those stations would add. */
  mults: number
  /** Distinct multipliers only the call history predicts. */
  predicted: number
}

/** One station that would add a multiplier. */
export interface AvailStation {
  call: string
  band: string
  freqMhz: number
  ageSecs: number
  mults: SpotContestMult[]
  /** Its multipliers are the call history's prediction, not the scorer's. */
  predicted: boolean
}

export interface Available {
  /** The bands with something to work, low band first. */
  bands: AvailBand[]
  /** The band worth the most: the most multipliers, then the most stations. Null with nothing to work. */
  richest: string | null
  /** The stations that would add a multiplier: confirmed before predicted, the freshest spot first. */
  list: AvailStation[]
}

const keyOf = (m: SpotContestMult) => `${m.id}\u0001${m.value}`
/** A spot of unknown age sorts last. */
const age = (s: { ageSecs: number }) => (s.ageSecs < 0 ? Number.MAX_SAFE_INTEGER : s.ageSecs)

export function availableNow(rows: readonly SpotRow[], marker: SpotMarker): Available {
  const per = new Map<string, { calls: Set<string>; mults: Set<string>; predicted: Set<string> }>()
  const best = new Map<string, AvailStation>()
  for (const s of rows) {
    if (!s.band || s.beacon) continue
    const mark = marker(s)
    if (mark?.dupe) continue
    const call = s.call.trim().toUpperCase()
    let b = per.get(s.band)
    if (!b) per.set(s.band, (b = { calls: new Set(), mults: new Set(), predicted: new Set() }))
    b.calls.add(call)
    for (const m of mark?.mults ?? []) b.mults.add(keyOf(m))
    for (const m of mark?.predicted ?? []) b.predicted.add(keyOf(m))
    const confirmed = (mark?.mults.length ?? 0) > 0
    const mults = confirmed ? mark!.mults : (mark?.predicted ?? [])
    if (mults.length === 0) continue
    const at = `${call}\u0001${s.band}`
    const have = best.get(at)
    // One row per station and band: the freshest spot of it.
    if (!have || age(s) < age(have)) best.set(at, { call, band: s.band, freqMhz: s.freqMhz, ageSecs: s.ageSecs, mults, predicted: !confirmed })
  }
  const bands = [...per.entries()]
    .map(([band, b]) => ({ band, stations: b.calls.size, mults: b.mults.size, predicted: [...b.predicted].filter((k) => !b.mults.has(k)).length }))
    .sort((x, y) => bandRank(x.band) - bandRank(y.band))
  const richest = bands.reduce<AvailBand | null>((top, b) => (!top || b.mults > top.mults || (b.mults === top.mults && b.stations > top.stations) ? b : top), null)
  const list = [...best.values()].sort((x, y) => Number(x.predicted) - Number(y.predicted) || age(x) - age(y) || x.call.localeCompare(y.call))
  return { bands, richest: richest?.band ?? null, list }
}
