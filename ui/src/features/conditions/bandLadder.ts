// THE BAND LADDER — for 10 m, 6 m, 2 m and 70 cm, what each way a VHF band opens is doing right now:
// sporadic-E, F2 (and TEP), tropo, aurora and meteor scatter. VHF opens by several unrelated mechanisms,
// each read from a different place; the ladder puts them side by side.
//
// What it guarantees:
//   · AN OPENING THE STATION HAS NOT CLASSIFIED YET (its mode is none of the five ways) fills no cell, and
//     is still an opening: `unclassifiedOpening` finds it so the box never says "no opening" over it.
//   · A MEASURED OPENING IS THE RUNG. An opening the station's spot evidence found on that band by that way
//     (`PropagationSnapshot.openings`) is said open, with its direction and how many stations show it.
//   · WITHOUT ONE, EACH WAY SAYS THE MOST IT HONESTLY CAN, AND NO MORE:
//       - sporadic-E: only whether it is the season at the station's own grid or out of it (features/es
//         `isEsSeason`), never an opening;
//       - F2: the band model's own word for the band (open or marginal, said as the model's), or no;
//       - aurora: the measured Kp, when it is a fresh reading: possible from Kp 5, unlikely under it;
//       - meteor scatter: a shower within a day of its yearly peak, by name, else the random meteors that
//         are there every morning;
//       - tropo: NO DATA. Nexus has no tropo forecast, so without a measured opening it says so.
//   · A WAY A BAND DOES NOT OPEN BY IS MARKED NOT APPLICABLE, not "no": Es does not reach 70 cm, F2 does not
//     reach 2 m, tropo and aurora are not how 10 m opens.
//
// Pure: the caller supplies the snapshot, the time and the station's grid.
import type { PropagationSnapshot } from '../../types'
import { bandWordState, dualStateLabel, wxUsable } from '../../propViz'
import { isEsSeason } from '../es'

export const LADDER_BANDS = ['10m', '6m', '2m', '70cm'] as const
export const LADDER_WAYS = ['es', 'f2', 'tropo', 'aurora', 'meteors'] as const
export type LadderBand = (typeof LADDER_BANDS)[number]
export type LadderWay = (typeof LADDER_WAYS)[number]

/** One cell of the ladder. */
export type Rung =
  /** A measured opening: where it points and how many stations show it. */
  | { kind: 'open'; octant: string; stations: number }
  /** The band model's word, with no opening heard. */
  | { kind: 'model'; state: 'open' | 'marginal' }
  /** The sporadic-E season, with no opening heard; and outside it. */
  | { kind: 'season' }
  | { kind: 'offSeason' }
  /** The measured Kp, and whether it is high enough for aurora. */
  | { kind: 'kp'; likely: boolean; kp: number }
  /** A meteor shower at its yearly peak. */
  | { kind: 'shower'; name: string }
  /** The random meteors of every day. */
  | { kind: 'random' }
  | { kind: 'no' }
  | { kind: 'noData' }
  /** Not a way this band opens. */
  | { kind: 'na' }

export type Ladder = Record<LadderBand, Record<LadderWay, Rung>>

/** The ways each band can open at all. */
const APPLIES: Record<LadderBand, readonly LadderWay[]> = {
  '10m': ['es', 'f2'],
  '6m': ['es', 'f2', 'tropo', 'aurora', 'meteors'],
  '2m': ['es', 'tropo', 'aurora', 'meteors'],
  '70cm': ['tropo'],
}

/** The station's name for each way (`OpeningView.mode`, the engine's own labels). */
const MODE: Record<LadderWay, string> = { es: 'Sporadic-E', f2: 'F2', tropo: 'Tropo', aurora: 'Aurora', meteors: 'Meteor scatter' }

/** Kp from which an auroral opening on 6 m and 2 m is worth a look. */
const AURORA_KP = 5

/** The major showers and their yearly peaks (month 1-12, day), UTC. The peak moves a day either way from
 *  year to year, so a shower is named within a day of it. Names are the showers' own. */
const SHOWERS: readonly [string, number, number][] = [
  ['Quadrantids', 1, 3],
  ['Lyrids', 4, 22],
  ['Eta Aquariids', 5, 6],
  ['Perseids', 8, 12],
  ['Orionids', 10, 21],
  ['Leonids', 11, 17],
  ['Geminids', 12, 14],
  ['Ursids', 12, 22],
]
const DAY_MS = 86_400_000

/** The shower within a day of its yearly peak at `nowMs`, or null. */
export function showerOn(nowMs: number): string | null {
  const year = new Date(nowMs).getUTCFullYear()
  for (const [name, month, day] of SHOWERS) {
    // The peak day's noon, this year and the years beside it (a peak in early January is near late December).
    for (const y of [year - 1, year, year + 1]) if (Math.abs(nowMs - Date.UTC(y, month - 1, day, 12)) <= 1.5 * DAY_MS) return name
  }
  return null
}

function rung(prop: PropagationSnapshot, band: LadderBand, way: LadderWay, nowMs: number, myGrid: string): Rung {
  if (!APPLIES[band].includes(way)) return { kind: 'na' }
  const heard = prop.openings.find((o) => o.band === band && o.mode === MODE[way] && o.standing !== 'quiet')
  if (heard) return { kind: 'open', octant: heard.octant, stations: heard.stations }
  switch (way) {
    case 'es':
      return isEsSeason(nowMs, myGrid) ? { kind: 'season' } : { kind: 'offSeason' }
    case 'f2': {
      const b = prop.advisory.bands.find((x) => x.band === band)
      if (!b) return { kind: 'noData' }
      const state = bandWordState(dualStateLabel(b.modeled, b.tier).word)
      if (state === 'open' || state === 'marginal') return { kind: 'model', state }
      return state === 'closed' ? { kind: 'no' } : { kind: 'noData' }
    }
    case 'tropo':
      return { kind: 'noData' }
    case 'aurora': {
      const w = prop.spaceWx
      return w && wxUsable(w, 'kp', nowMs) ? { kind: 'kp', likely: w.kp >= AURORA_KP, kp: Math.round(w.kp) } : { kind: 'noData' }
    }
    case 'meteors': {
      const name = showerOn(nowMs)
      return name ? { kind: 'shower', name } : { kind: 'random' }
    }
  }
}

/** The ladder for the station at `myGrid`, or null with no live snapshot. */
export function bandLadder(prop: PropagationSnapshot | null | undefined, nowMs: number, myGrid: string): Ladder | null {
  if (!prop || prop.source === 'offline') return null
  const out = {} as Ladder
  for (const b of LADDER_BANDS) {
    out[b] = {} as Record<LadderWay, Rung>
    for (const w of LADDER_WAYS) out[b][w] = rung(prop, b, w, nowMs, myGrid)
  }
  return out
}

/** The first of the ladder's bands (6 m first) on which the station reports an opening whose mechanism it has
 *  not classified: its mode is none of the five ways. Such an opening fills no cell, and the box must not
 *  say "no opening" over it. Null with none, and with no live snapshot. */
export function unclassifiedOpening(prop: PropagationSnapshot | null | undefined): LadderBand | null {
  if (!prop || prop.source === 'offline') return null
  const ways = new Set(Object.values(MODE))
  for (const band of ['6m', '2m', '10m', '70cm'] as const) if (prop.openings.some((o) => o.band === band && !ways.has(o.mode) && o.standing !== 'quiet')) return band
  return null
}

/** The first measured opening, 6 m first (the board's question), then 2 m, 10 m and 70 cm. Null with none. */
export function firstOpen(l: Ladder): { band: LadderBand; way: LadderWay } | null {
  for (const band of ['6m', '2m', '10m', '70cm'] as const) for (const way of LADDER_WAYS) if (l[band][way].kind === 'open') return { band, way }
  return null
}
