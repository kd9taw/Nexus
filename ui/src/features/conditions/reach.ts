// REACH FROM HERE — for each band, where a signal from the operator's grid lands on its first hop
// right now: an outer edge, and a hole in the middle (the skip zone) where the band passes overhead.
// It is the answer to "which activators can I actually hear": a station two states away on 20 m is
// inside the hole, and one on 40 m is not. Pure, so every rule unit-tests without a map.
//
// WHAT IT GUARANTEES
//   · MEASURED INPUT, MODELLED GEOMETRY, AND IT SAYS SO. The input is the ionosondes' own foF2 and
//     MUF(3000) (the sounders the MUF layer draws, an hour old at most), read toward each bearing at
//     the point where a hop that way reflects. The geometry is one F2 hop over a curved Earth from a
//     virtual height, and that height is not assumed: it is the one at which the sounder's measured
//     MUF(3000) follows from its measured foF2. No E layer, no second hop, no absorption: what it
//     draws is the first hop's landing ring, and every surface that shows it labels it modelled.
//   · NO SKIP ZONE WHERE THERE IS NONE: a band at or under foF2 comes straight back down, and its
//     ring starts at the grid.
//   · NO RING WHERE THE BAND DOES NOT COME BACK: a band above what the layer returns at the lowest
//     usable take-off angle has no first hop that way, and that bearing has no edge at all, never a
//     guessed one. With no sounder in reach of a bearing there is no reading and no edge either.
//   · THE VERDICT FOR ONE STATION is read off the same ring, by its distance and bearing: in reach,
//     in the skip zone, past the first hop, or no path; unknown where the ring has no reading.
import type { MufStation, PropagationSnapshot } from '../../types'
import { bandWordState, dualStateLabel } from '../../propViz'
import { MAX_AGE_SECS, MAX_REACH_KM, gcKm } from './mufContours'
import { destinationPoint } from '../../mapGeo'
import { bandLabelForMhz } from '../../band'

const R_KM = 6371
const deg = (r: number) => (r * 180) / Math.PI

/** The lowest take-off angle a hop is counted at: below it the ground and the antenna take the signal. */
export const MIN_TAKEOFF_DEG = 3
/** The virtual heights the fit is held to (km): outside them the sounder's pair is not an F2 reading. */
const H_MIN = 200
const H_MAX = 500
const H_DEFAULT = 300
/** The bearings a ring is read at. */
export const REACH_BEARINGS = 24

/** The HF bands a ring is drawn for, each at its lowest frequency (MHz), lowest band first. */
export const REACH_BANDS: ReadonlyArray<{ band: string; mhz: number }> = [
  { band: '160m', mhz: 1.8 },
  { band: '80m', mhz: 3.5 },
  { band: '60m', mhz: 5.3 },
  { band: '40m', mhz: 7.0 },
  { band: '30m', mhz: 10.1 },
  { band: '20m', mhz: 14.0 },
  { band: '17m', mhz: 18.068 },
  { band: '15m', mhz: 21.0 },
  { band: '12m', mhz: 24.89 },
  { band: '10m', mhz: 28.0 },
]

/** The obliquity factor of one hop of ground length `km` off a layer at virtual height `h` (km): the
 *  frequency it returns is foF2 times this (the secant law over a curved Earth). */
export function obliquity(km: number, h: number): number {
  const half = km / (2 * R_KM)
  const tan = Math.sin(half) / (1 + h / R_KM - Math.cos(half))
  return Math.sqrt(1 + tan * tan)
}

/** The longest hop off a layer at `h` km that leaves the ground at MIN_TAKEOFF_DEG or more. */
export function longestHopKm(h: number): number {
  const takeoff = (km: number) => {
    const half = km / (2 * R_KM)
    return deg(Math.atan2(Math.cos(half) - R_KM / (R_KM + h), Math.sin(half)))
  }
  let lo = 100
  let hi = 2 * R_KM * Math.acos(R_KM / (R_KM + h))
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2
    if (takeoff(mid) > MIN_TAKEOFF_DEG) lo = mid
    else hi = mid
  }
  return lo
}

/** The virtual height at which a measured MUF(3000) follows from a measured foF2. */
export function virtualHeightKm(fof2: number, muf3000: number): number {
  if (!(fof2 > 0) || !(muf3000 > fof2)) return H_DEFAULT
  const want = muf3000 / fof2
  // The factor falls as the layer rises.
  if (want >= obliquity(3000, H_MIN)) return H_MIN
  if (want <= obliquity(3000, H_MAX)) return H_MAX
  let lo = H_MIN
  let hi = H_MAX
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2
    if (obliquity(3000, mid) > want) lo = mid
    else hi = mid
  }
  return (lo + hi) / 2
}

/** One hop's ends on `mhz` off a layer of critical frequency `fof2` at height `h`: where it first
 *  comes down (0: no skip zone) and its far end; null when the band does not come back at all. */
export function hopKm(mhz: number, fof2: number, h: number): { skipKm: number; outerKm: number } | null {
  if (!(fof2 > 0)) return null
  const outerKm = longestHopKm(h)
  if (mhz <= fof2) return { skipKm: 0, outerKm }
  const want = mhz / fof2
  if (obliquity(outerKm, h) < want) return null
  let lo = 0
  let hi = outerKm
  for (let i = 0; i < 40; i++) {
    const mid = (lo + hi) / 2
    if (obliquity(mid, h) < want) lo = mid
    else hi = mid
  }
  return { skipKm: hi, outerKm }
}

/** The point `km` from a place along a bearing. */
export function destination(lat: number, lon: number, bearing: number, km: number): { lat: number; lon: number } {
  return destinationPoint({ lat, lon }, bearing, km)
}

interface Sounder {
  lat: number
  lon: number
  fof2: number
  h: number
}

/** The sounders a ring is read from: a foF2 and a MUF(3000), an hour old at most. */
export function reachSounders(stations: readonly MufStation[]): Sounder[] {
  return stations
    .filter((s) => s.ageSecs <= MAX_AGE_SECS && s.fof2Mhz != null && s.fof2Mhz > 0 && s.mufMhz != null && s.mufMhz > 0)
    .map((s) => ({ lat: s.lat, lon: s.lon, fof2: s.fof2Mhz!, h: virtualHeightKm(s.fof2Mhz!, s.mufMhz!) }))
}

/** The layer over one point: the sounders in reach of it, weighted by the inverse square of their
 *  distance (as the MUF field is). Null with none in reach. */
function layerAt(pts: readonly Sounder[], lat: number, lon: number): { fof2: number; h: number } | null {
  let w = 0
  let f = 0
  let h = 0
  for (const p of pts) {
    const d = gcKm(lat, lon, p.lat, p.lon)
    if (d > MAX_REACH_KM) continue
    const k = 1 / Math.max(d, 50) ** 2
    w += k
    f += k * p.fof2
    h += k * p.h
  }
  return w > 0 ? { fof2: f / w, h: h / w } : null
}

export interface ReachEdge {
  /** The bearing from the grid, degrees true. */
  deg: number
  /** Where the first hop comes down that way (0: no skip zone), and where it ends. Null: the band has
   *  no first hop that way, or no sounder reads that way. */
  hop: { skipKm: number; outerKm: number } | null
}

export interface ReachBand {
  band: string
  mhz: number
  edges: ReachEdge[]
  /** The ring in round figures, over the bearings that have one: the nearest and the farthest the
   *  first hop lands (medians); null when no bearing has a hop. */
  skipKm: number | null
  outerKm: number | null
  /** How many of the bearings have a hop. */
  open: number
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b)
  return s.length ? s[Math.floor(s.length / 2)] : null
}

/** One band's ring round a place. */
export function reachBand(pts: readonly Sounder[], lat: number, lon: number, band: string, mhz: number): ReachBand {
  const edges: ReachEdge[] = []
  for (let i = 0; i < REACH_BEARINGS; i++) {
    const bearing = (i * 360) / REACH_BEARINGS
    // The hop reflects half-way along it: read the layer there, and once more where that answer puts it.
    let hop: ReachEdge['hop'] = null
    let reflectKm = 600
    for (let pass = 0; pass < 2; pass++) {
      const at = destination(lat, lon, bearing, reflectKm)
      const layer = layerAt(pts, at.lat, at.lon)
      hop = layer ? hopKm(mhz, layer.fof2, layer.h) : null
      if (!hop) break
      reflectKm = Math.max(100, (hop.skipKm + hop.outerKm) / 4)
    }
    edges.push({ deg: bearing, hop })
  }
  const hops = edges.flatMap((e) => (e.hop ? [e.hop] : []))
  return { band, mhz, edges, skipKm: median(hops.map((h) => h.skipKm)), outerKm: median(hops.map((h) => h.outerKm)), open: hops.length }
}

/** Every band's ring round a place, lowest band first; empty with no sounder to read. */
export function reachFrom(stations: readonly MufStation[], lat: number, lon: number): ReachBand[] {
  const pts = reachSounders(stations)
  if (pts.length === 0) return []
  return REACH_BANDS.map((b) => reachBand(pts, lat, lon, b.band, b.mhz))
}

/** Whether a station can be heard on its band's first hop. */
export type ReachVerdict = 'reach' | 'skip' | 'far' | 'none' | 'unknown'

/** The verdict for a station `km` away on a bearing, read off its band's ring at the nearest bearing. */
export function reachVerdict(ring: ReachBand | undefined, km: number, bearing: number): ReachVerdict {
  if (!ring) return 'unknown'
  if (ring.open === 0) return ring.edges.length ? 'none' : 'unknown'
  const step = 360 / ring.edges.length
  const edge = ring.edges[Math.round((((bearing % 360) + 360) % 360) / step) % ring.edges.length]
  if (!edge?.hop) return 'none'
  if (km < edge.hop.skipKm) return 'skip'
  return km <= edge.hop.outerKm ? 'reach' : 'far'
}

/** The rings a map draws, never a band in `closed`: the focused band's when one is focused; else, on a board
 *  that names its bands (`wanted`, a park board's `parkBands`), the first of them that have a first hop on at
 *  least half the bearings, in that order; else the three highest bands that do (the highest bands have the
 *  widest skip zones, which is what a DX chaser looks for), highest first. */
export function ringsToDraw(rings: readonly ReachBand[], focusBand?: string | null, max = 3, closed: ReadonlySet<string> = new Set(), wanted?: readonly string[]): ReachBand[] {
  const live = rings.filter((r) => !closed.has(r.band))
  const focused = focusBand ? live.find((r) => r.band === focusBand && r.open > 0) : undefined
  if (focused) return [focused]
  const drawn = (r: ReachBand) => r.open * 2 >= r.edges.length
  if (wanted) return wanted.flatMap((b) => live.filter((r) => r.band === b && drawn(r))).slice(0, max)
  return [...live].reverse().filter(drawn).slice(0, max)
}

/** The bands a park board's map draws rings for: the HF bands the activators on the air are on, most activators
 *  first, then 40 m and 20 m (where parks are worked) so the map has its rings with nobody spotted. */
export function parkBands(spots: readonly { freqMhz: number }[]): string[] {
  const n = new Map<string, number>()
  for (const s of spots) {
    const band = REACH_BANDS.find((b) => b.band === bandLabelForMhz(s.freqMhz))?.band
    if (band) n.set(band, (n.get(band) ?? 0) + 1)
  }
  const byCount = [...n.entries()].sort((a, b) => b[1] - a[1]).map(([b]) => b)
  return [...new Set([...byCount, '40m', '20m'])]
}

/** The bands the band advice calls closed with nobody heard on them. The rings know nothing of absorption
 *  (the low bands by day) and the band advice does, so a band it calls closed has no ring and no bar; a band
 *  somebody is heard on is open whatever the model says. Empty with no live band advice. */
export function closedByModel(prop: Pick<PropagationSnapshot, 'source' | 'advisory'> | null | undefined): Set<string> {
  const out = new Set<string>()
  if (!prop || prop.source === 'offline') return out
  // A snapshot with no band advice in it (an older station, a partial one) calls nothing closed.
  for (const b of prop.advisory?.bands ?? []) if (bandWordState(dualStateLabel(b.modeled, b.tier).word) === 'closed') out.add(b.band)
  return out
}

/** A ring as lines a map strokes: the outer edge and the edge of the skip zone, each a run of [lat, lon]
 *  points over the bearings that have a hop (a run breaks where a bearing has none, and closes on itself
 *  when every bearing has one). A band with no skip zone has no inner line. */
export function ringLines(ring: ReachBand, lat: number, lon: number): { outer: [number, number][][]; skip: [number, number][][] } {
  const runs = (pick: (h: { skipKm: number; outerKm: number }) => number): [number, number][][] => {
    const out: [number, number][][] = []
    let run: [number, number][] = []
    for (const e of ring.edges) {
      const km = e.hop ? pick(e.hop) : 0
      if (e.hop && km > 0) {
        const p = destination(lat, lon, e.deg, km)
        run.push([p.lat, p.lon])
      } else if (run.length) {
        out.push(run)
        run = []
      }
    }
    if (run.length === ring.edges.length) run.push(run[0])
    else if (run.length && out.length && ring.edges[0].hop && pick(ring.edges[0].hop) > 0) {
      // The run that ends at the last bearing carries on into the one that starts at the first.
      out[0] = [...run, ...out[0]]
      run = []
    }
    if (run.length) out.push(run)
    return out.filter((r) => r.length > 1)
  }
  return { outer: runs((h) => h.outerKm), skip: runs((h) => h.skipKm) }
}
