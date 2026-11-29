// MUF BANDS — the measured MUF(3000) of the ionosondes, interpolated over the map and cut into one ring per band
// (the operator's propagation drawing: "Lines are interpolated between ionosondes; the dots are measured").
// Pure, so every rule unit-tests without a canvas.
//
// WHAT IT GUARANTEES
//   · ONLY MEASURED INPUT: stations with a MUF, younger than an hour, are the only points read. Fewer than three
//     such stations, and there is no field: no rings and no figure, never a guess drawn as data.
//   · A FIELD WHERE THE SOUNDERS SPEAK: inverse-distance weighting by great-circle distance (power 2), and a
//     point farther than MAX_REACH_KM from every sounder has no value, so a ring never runs into an ocean no
//     sounder covers.
//   · ONE RING PER BAND: the field cut at the band's lowest frequency (marching squares on a lat/lon lattice),
//     as polylines of [lat, lon]. A ring is where that band's MUF edge is: on one side the band is open over a
//     3000 km hop, on the other it is closed. WHICH side is not given by the ring's shape: around sounders
//     above their neighbours the band is open inside, around ones below them (the auroral zone's) it is
//     CLOSED inside. So every ring carries ticks on its open side (`openTicks`), and a closed loop with the
//     band closed inside is flagged (`closedInside`) to be labelled "30m closed".
//   · NO BULLSEYES: a closed loop around fewer than two sounders is one reading, not a region, and is not
//     drawn. A line the reach edge cuts open is kept.
//   · THE FIGURE AT YOUR QTH (`mufAt`) is the same field read at one point, with the bands open at it.

import type { MufStation } from '../../types'

/** A sounder's reading is used for an hour. */
export const MAX_AGE_SECS = 3600
/** Beyond this from every sounder, the field has no value. */
export const MAX_REACH_KM = 3500
/** The fewest sounders that make a field. */
export const MIN_STATIONS = 3

/** The bands a ring is drawn for, each at its lowest frequency (MHz), highest first. */
export const MUF_BANDS: ReadonlyArray<{ band: string; mhz: number }> = [
  { band: '10m', mhz: 28.0 },
  { band: '15m', mhz: 21.0 },
  { band: '20m', mhz: 14.0 },
  { band: '30m', mhz: 10.1 },
  { band: '40m', mhz: 7.0 },
]

const R_KM = 6371
const rad = (d: number) => (d * Math.PI) / 180

/** Great-circle distance, km. */
export function gcKm(aLat: number, aLon: number, bLat: number, bLon: number): number {
  const dLat = rad(bLat - aLat)
  const dLon = rad(bLon - aLon)
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(aLat)) * Math.cos(rad(bLat)) * Math.sin(dLon / 2) ** 2
  return 2 * R_KM * Math.asin(Math.min(1, Math.sqrt(h)))
}

/** The sounders the field is made of. */
export function usableStations(stations: readonly MufStation[]): Array<{ lat: number; lon: number; muf: number }> {
  return stations
    .filter((s) => s.mufMhz != null && Number.isFinite(s.mufMhz) && s.mufMhz > 0 && s.ageSecs <= MAX_AGE_SECS)
    .map((s) => ({ lat: s.lat, lon: s.lon, muf: s.mufMhz! }))
}

/** The interpolated MUF at one point, MHz, or null where the field has no value there. */
export function fieldAt(pts: ReadonlyArray<{ lat: number; lon: number; muf: number }>, lat: number, lon: number): number | null {
  if (pts.length < MIN_STATIONS) return null
  let num = 0
  let den = 0
  let near = Infinity
  for (const p of pts) {
    const d = gcKm(lat, lon, p.lat, p.lon)
    if (d < 1) return p.muf
    near = Math.min(near, d)
    const w = 1 / (d * d)
    num += w * p.muf
    den += w
  }
  return near > MAX_REACH_KM ? null : num / den
}

/** The MUF at your QTH and the bands open there, or null without a field at that point. */
export function mufAt(stations: readonly MufStation[], lat: number, lon: number): { mhz: number; open: string[]; edge: string | null } | null {
  const v = fieldAt(usableStations(stations), lat, lon)
  if (v == null) return null
  const open = MUF_BANDS.filter((b) => v >= b.mhz).map((b) => b.band)
  return { mhz: Math.round(v * 10) / 10, open, edge: open[0] ?? null }
}

export interface MufRing {
  band: string
  mhz: number
  /** Polylines of [lat, lon]. */
  lines: Array<Array<[number, number]>>
  /** Per line: a closed loop with the band closed inside it (a low-MUF island). */
  closedInside: boolean[]
  /** Short ticks along the lines, each from a point on the ring (`at`) toward the side where the band is
   *  open (`toward`, TICK_LEN_DEG away), every TICK_EVERY_DEG of ring. */
  openTicks: Array<{ at: [number, number]; toward: [number, number] }>
}

/** The fewest sounders a closed loop must hold to be drawn. */
export const MIN_LOOP_STATIONS = 2

/** Ring length between ticks, and how far off the ring a tick reaches to read its open side (degrees). */
export const TICK_EVERY_DEG = 4
export const TICK_LEN_DEG = 1

/** One ring per band over a lattice of `step` degrees (see the header). */
export function mufRings(stations: readonly MufStation[], step = 3): MufRing[] {
  const pts = usableStations(stations)
  if (pts.length < MIN_STATIONS) return []
  const lats: number[] = []
  const lons: number[] = []
  for (let la = -84; la <= 84; la += step) lats.push(la)
  for (let lo = -180; lo <= 180; lo += step) lons.push(lo)
  const grid = lats.map((la) => lons.map((lo) => fieldAt(pts, la, lo)))
  return MUF_BANDS.map(({ band, mhz }) => {
    const lines: Array<Array<[number, number]>> = []
    const closedInside: boolean[] = []
    for (const line of contour(grid, lats, lons, mhz)) {
      if (!isLoop(line)) {
        lines.push(line)
        closedInside.push(false)
        continue
      }
      const inside = pts.filter((p) => insideLoop(line, p.lat, p.lon))
      if (inside.length < MIN_LOOP_STATIONS) continue
      lines.push(line)
      closedInside.push(inside.reduce((a, p) => a + p.muf, 0) / inside.length < mhz)
    }
    return { band, mhz, lines, closedInside, openTicks: ticksOf(pts, lines) }
  })
}

const isLoop = (l: Array<[number, number]>) => l.length > 3 && key(l[0]) === key(l[l.length - 1])

/** Even-odd point in a loop of [lat, lon] (the lattice never wraps the antimeridian, so plain lon/lat). */
function insideLoop(loop: Array<[number, number]>, lat: number, lon: number): boolean {
  let hit = false
  for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) {
    const [yi, xi] = loop[i]
    const [yj, xj] = loop[j]
    if (yi > lat !== yj > lat && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) hit = !hit
  }
  return hit
}

/** Along each line, every TICK_EVERY_DEG, a tick square to the line toward its higher side: the field read a
 *  tick's length off either side, the higher one is where the band is open. A side with no field (beyond
 *  every sounder's reach) never wins against a side with one; with neither, no tick. */
function ticksOf(pts: ReadonlyArray<{ lat: number; lon: number; muf: number }>, lines: Array<Array<[number, number]>>): MufRing['openTicks'] {
  const out: MufRing['openTicks'] = []
  for (const line of lines) {
    let run = TICK_EVERY_DEG / 2
    for (let i = 0; i + 1 < line.length; i++) {
      const [la0, lo0] = line[i]
      const [la1, lo1] = line[i + 1]
      const k = Math.cos(rad((la0 + la1) / 2))
      const dx = (lo1 - lo0) * k
      const dy = la1 - la0
      const len = Math.hypot(dx, dy)
      if (len === 0) continue
      for (let s = TICK_EVERY_DEG - run; s <= len; s += TICK_EVERY_DEG) {
        const at: [number, number] = [la0 + (dy * s) / len, lo0 + (lo1 - lo0) * (s / len)]
        // The unit normal (dy, −dx) in local degrees, back into lat/lon.
        const side = (sign: number): [number, number] => [at[0] + (sign * -dx * TICK_LEN_DEG) / len, at[1] + (sign * dy * TICK_LEN_DEG) / len / k]
        const a = side(1)
        const b = side(-1)
        const va = fieldAt(pts, a[0], a[1])
        const vb = fieldAt(pts, b[0], b[1])
        if (va == null && vb == null) continue
        out.push({ at, toward: vb == null || (va != null && va > vb) ? a : b })
      }
      run = (run + len) % TICK_EVERY_DEG
    }
  }
  return out
}

/** Marching squares: the segments where the field crosses `level`, chained into polylines. A cell with a corner
 *  of no value draws nothing. */
function contour(grid: Array<Array<number | null>>, lats: number[], lons: number[], level: number): Array<Array<[number, number]>> {
  const segs: Array<[[number, number], [number, number]]> = []
  const lerp = (a: number, b: number, va: number, vb: number) => a + ((level - va) / (vb - va)) * (b - a)
  for (let i = 0; i + 1 < lats.length; i++) {
    for (let j = 0; j + 1 < lons.length; j++) {
      const v00 = grid[i][j]
      const v01 = grid[i][j + 1]
      const v10 = grid[i + 1][j]
      const v11 = grid[i + 1][j + 1]
      if (v00 == null || v01 == null || v10 == null || v11 == null) continue
      const [la0, la1, lo0, lo1] = [lats[i], lats[i + 1], lons[j], lons[j + 1]]
      // Edge crossings: bottom (la0), top (la1), left (lo0), right (lo1).
      const pts: Array<[number, number]> = []
      if (v00 >= level !== v01 >= level) pts.push([la0, lerp(lo0, lo1, v00, v01)])
      if (v10 >= level !== v11 >= level) pts.push([la1, lerp(lo0, lo1, v10, v11)])
      if (v00 >= level !== v10 >= level) pts.push([lerp(la0, la1, v00, v10), lo0])
      if (v01 >= level !== v11 >= level) pts.push([lerp(la0, la1, v01, v11), lo1])
      if (pts.length === 2) segs.push([pts[0], pts[1]])
      else if (pts.length === 4) {
        segs.push([pts[0], pts[2]])
        segs.push([pts[1], pts[3]])
      }
    }
  }
  return chain(segs)
}

const key = (p: [number, number]) => `${p[0].toFixed(5)},${p[1].toFixed(5)}`

/** Join segments that share an end into polylines. */
function chain(segs: Array<[[number, number], [number, number]]>): Array<Array<[number, number]>> {
  const byEnd = new Map<string, number[]>()
  segs.forEach((s, i) => {
    for (const p of s) byEnd.set(key(p), [...(byEnd.get(key(p)) ?? []), i])
  })
  const used = new Set<number>()
  const lines: Array<Array<[number, number]>> = []
  for (let i = 0; i < segs.length; i++) {
    if (used.has(i)) continue
    used.add(i)
    const line: Array<[number, number]> = [segs[i][0], segs[i][1]]
    for (const grow of ['tail', 'head'] as const) {
      for (;;) {
        const end = grow === 'tail' ? line[line.length - 1] : line[0]
        const next = (byEnd.get(key(end)) ?? []).find((n) => !used.has(n))
        if (next == null) break
        used.add(next)
        const [a, b] = segs[next]
        const other = key(a) === key(end) ? b : a
        if (grow === 'tail') line.push(other)
        else line.unshift(other)
      }
    }
    lines.push(line)
  }
  return lines
}
