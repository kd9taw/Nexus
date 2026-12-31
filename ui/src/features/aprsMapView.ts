// THE APRS MAP'S GEOMETRY, with no canvas and no DOM, so each rule is unit-testable (aprsMapView.test.ts): how far the
// opening view reaches, what a ring and the scale bar measure, which stations stand in one counted circle and where
// that circle goes, and when a station has aged enough to be drawn again. features/aprsMapDraw.ts draws from these.
import type { AprsReception, AprsStation } from '../api'
import { ageFade } from '../aprsSymbols'
import { haversineKm, type LatLon } from '../grid'
import { makeProjection, type Projection } from '../mapGeo'
import type { Mark } from './ownStationTag'
import { KM_PER_MI, type Units } from '../units'

/** Region: how far the wide view reaches from the middle to the nearer edge. */
export const REGION_KM = 275
/** Fewer than three stations say little about where the next one will be: about a 2 m station's own range. */
const FEW_REACH_KM = 80
/** The closest view: how far it reaches from the middle to the nearer edge. */
export const CLOSEST_KM = 3
/** Beyond this a report heard "on the radio" came by a balloon, a satellite or an opening. */
const LOCAL_KM = 160
/** The street map is offered only on a view that reaches no further than this: wider, streets would not show. */
export const STREET_OFFER_KM = 115

const at = (sorted: readonly number[], share: number) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * share))]

/** How far the opening view reaches: most of what this radio heard, or, with little heard on the radio, most of the
 *  rest. Never closer than 15 km, and never so near that no station is on the map. Null with no position to go by. */
export function aprsReachKm(centre: LatLon, stations: readonly AprsStation[]): number | null {
  const all: number[] = []
  const rf: number[] = []
  for (const s of stations) {
    if (s.lat == null || s.lon == null) continue
    const km = haversineKm(centre, { lat: s.lat, lon: s.lon })
    all.push(km)
    if (s.sourceKind !== 'inet' && km <= LOCAL_KM) rf.push(km)
  }
  if (all.length === 0) return null
  all.sort((a, b) => a - b)
  rf.sort((a, b) => a - b)
  const most = rf.length >= 3 ? at(rf, 0.85) : Math.max(Math.min(at(all, 0.8), LOCAL_KM), rf.length ? at(rf, 1) : 0)
  return Math.max(15, all.length < 3 ? FEW_REACH_KM : 0, most * 1.15, all[0] * 1.15)
}

/** Canvas px per km at the map's centre. */
export const pxPerKm = (kind: Exclude<Projection, 'street'>, centre: LatLon, zoom: number, w: number, h: number) =>
  makeProjection(kind, centre, w, h, { zoom, rotate: null, panX: 0, panY: 0 }).scale() / 6371

/** The zoom at which `km` reaches `share` of the way from the middle to the nearer edge. The Flat map stretches east
 *  and west by the latitude, so there the width can be what decides. */
export function zoomForReach(kind: Exclude<Projection, 'street'>, centre: LatLon, km: number, w: number, h: number, share = 0.9): number {
  const one = pxPerKm(kind, centre, 1, w, h)
  const wide = kind === 'world' ? (w / 2) * Math.cos((centre.lat * Math.PI) / 180) : w / 2
  return (share * Math.min(wide, h / 2)) / (one * km)
}
/** The same for the street map, whose world is 512 · 2^zoom px round. */
export function streetZoomForReach(lat: number, km: number, w: number, h: number, share = 0.9): number {
  const px = (share * Math.min(w, h)) / 2
  return Math.log2((px * 40075 * Math.cos((lat * Math.PI) / 180)) / (km * 512))
}

const NICE = [0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000]
const unitKm = (units: Units) => (units === 'imperial' ? KM_PER_MI : 1)
const unitName = (units: Units) => (units === 'imperial' ? 'mi' : 'km')
/** A round number of the operator's units: "20 mi". */
export const roundLabel = (n: number, units: Units) => `${n} ${unitName(units)}`

/** The rings round the operator: the distance of each and its words, evenly spaced and at least `minPx` apart, out to
 *  `reachPx`. */
export function ringsFor(perKm: number, minPx: number, reachPx: number, units: Units): Array<{ km: number; label: string }> {
  const perUnit = perKm * unitKm(units)
  const step = NICE.find((n) => n * perUnit >= minPx) ?? NICE[NICE.length - 1]
  const out = []
  for (let k = 1; k <= 7 && k * step * perUnit < reachPx; k++) out.push({ km: k * step * unitKm(units), label: roundLabel(k * step, units) })
  return out
}
/** The scale bar: the longest round distance that fits in `maxPx`. */
export function scaleBar(perKm: number, maxPx: number, units: Units): { px: number; label: string } {
  const perUnit = perKm * unitKm(units)
  const n = [...NICE].reverse().find((x) => x * perUnit <= maxPx) ?? NICE[0]
  return { px: n * perUnit, label: roundLabel(n, units) }
}

/** A name many digipeaters answer to (`WIDE1`, `TRACE2`, `RELAY`, a state's `MO2`), and no one's callsign. Any other
 *  name, `HILL1` say, is a digipeater of its own. */
const ALIAS = /^(RELAY|WIDE|TRACE|(WIDE|TRACE|[A-Z]{2})[1-7](-[0-7])?)$/
/** The digipeaters that carried a packet to this radio, in order: the hops marked `*`, and only those. One that signs
 *  puts its call before the alias it answered to, which is then no second hop; an alias with no call before it is a
 *  digipeater that did not sign. */
export function usedDigis(path: readonly string[]): string[] {
  const used = path.filter((p) => p.endsWith('*')).map((p) => p.slice(0, -1).toUpperCase())
  return used.filter((p, i) => i === 0 || !ALIAS.test(p) || ALIAS.test(used[i - 1]))
}

/** Who put a packet on the radio when it was not its own station. */
export interface Relay {
  /** The station whose frame it came in; null where the packet does not say. */
  by: string | null
  /** From the internet. */
  net: boolean
}
/** What is known of the way to the operator. Only `heard` has one: the station's own frame, decoded by this radio, and
 *  the one that gave the position shown (or, with no position, its last). Nothing else may be drawn or called direct. */
export type PacketWay =
  | { how: 'heard'; digis: string[]; hops: string[]; at: number }
  | { how: 'relayed'; relay: Relay; at: number }
  /** The position is the internet's. `rf`: what the radio last heard of the station, which was not this position. */
  | { how: 'inet'; at: number; rf: AprsReception | null }
  /** No station: a place `by` reported. */
  | { how: 'object'; by: string; relay: Relay | null }

export const relayOf = (r: AprsReception | null | undefined): Relay | null =>
  r?.how === 'relayed' || r?.how === 'relayedInet' ? { by: r.by, net: r.how === 'relayedInet' } : null

/** THE WAY A STATION'S PACKET CAME, read off one reception; the engine says which one gave the position. Null where it
 *  does not say (an older one). */
export function packetWay(s: AprsStation): PacketWay | null {
  if (s.objectBy) return { how: 'object', by: s.objectBy, relay: relayOf(s.posFrom) }
  if (s.rfLast === undefined) return null
  const r = s.lat != null ? s.posFrom : s.rfLast
  if (!r) return s.rfLast ? null : { how: 'inet', at: s.lastInetUnix ?? s.lastHeardUnix, rf: null }
  if (r.how === 'heard') return { how: 'heard', digis: usedDigis(r.path), hops: r.path, at: r.atUnix }
  const relay = relayOf(r)
  return relay ? { how: 'relayed', relay, at: r.atUnix } : { how: 'inet', at: r.atUnix, rf: s.rfLast }
}

/** Where a digipeater stood when it carried a packet at `when`: one that has moved since is not where its mark is. */
export function digiPlace(digi: AprsStation, when: number): LatLon {
  return digi.track?.find((p) => p.atUnix >= when) ?? { lat: digi.lat as number, lon: digi.lon as number }
}

const base = (call: string) => call.trim().toUpperCase().split('-')[0]
/** Whether a station may stand in a counted circle: only one the internet alone reports, and never the picked one or
 *  one of the operator's own. */
export function mayGroup(s: AprsStation, selected: string | null, myCall: string): boolean {
  return s.sourceKind === 'inet' && s.call.toUpperCase() !== selected?.toUpperCase() && (!myCall.trim() || base(s.objectBy ?? s.call) !== base(myCall))
}

export interface GroupMark extends Mark {
  key: string
  /** It may stand in a counted circle (`mayGroup`). */
  may: boolean
}
export interface MarkGroup extends Mark {
  /** Its first member: the same circle while that station is in it. */
  id: string
  keys: string[]
  /** Where its stations are, when the circle had to step aside. */
  home: { x: number; y: number }
}

/** The circle of `n` stations: wide enough for its number. */
const groupR = (n: number, s: number) => (n < 100 ? 12 : n < 1000 ? 14 : 17) * s
/** Clear ground between a circle and anything else. */
const GAP = 2
/** How far a circle steps aside at most. Beyond this it says nothing about its stations, and a crowded map would be
 *  searched from edge to edge for each circle: with no clear place this near, it stays where its stations are. */
const ASIDE = 160

/**
 * THE COUNTED CIRCLES. Three or more marks that may be grouped and stand on one spot (within `near` of the first of
 * them) become one circle; everything else keeps its own mark. A circle never overlaps another or a mark: circles that
 * would are one circle, one that would cover a loose groupable mark takes it in, and one that would cover a mark that
 * is never grouped (or `fixed`: the operator's own) steps aside to the nearest clear place, if there is one near.
 *
 * `marks` come in the order they were first heard, so a new station joins the circles there are and does not deal the
 * stations out afresh. Every mark handed in comes back once: in one circle's `keys`, or in `loose`.
 */
export function groupMarks(
  marks: readonly GroupMark[],
  o: { near: number; s: number; map: { w: number; h: number }; fixed?: readonly Mark[] },
): { groups: MarkGroup[]; loose: Set<string> } {
  const { near, s } = o
  // Seeds by cell, so a net of a thousand is not compared pair by pair.
  const cells = new Map<string, Array<{ x: number; y: number; members: GroupMark[] }>>()
  const seeds: Array<{ x: number; y: number; members: GroupMark[] }> = []
  for (const m of marks) {
    if (!m.may) continue
    const [cx, cy] = [Math.floor(m.x / near), Math.floor(m.y / near)]
    let best: (typeof seeds)[number] | null = null
    let bestD = near
    for (let i = -1; i <= 1; i++)
      for (let j = -1; j <= 1; j++)
        for (const q of cells.get(`${cx + i}:${cy + j}`) ?? []) {
          const d = Math.hypot(q.x - m.x, q.y - m.y)
          if (d < bestD) [best, bestD] = [q, d]
        }
    if (best) best.members.push(m)
    else {
      const seed = { x: m.x, y: m.y, members: [m] }
      seeds.push(seed)
      const k = `${cx}:${cy}`
      cells.set(k, [...(cells.get(k) ?? []), seed])
    }
  }
  type Pile = { members: GroupMark[]; x: number; y: number; r: number }
  const piled = (members: GroupMark[]): Pile => ({
    members,
    x: members.reduce((n, m) => n + m.x, 0) / members.length,
    y: members.reduce((n, m) => n + m.y, 0) / members.length,
    r: groupR(members.length, s),
  })
  let piles = seeds.filter((q) => q.members.length >= 3).map((q) => piled(q.members))
  let single = seeds.filter((q) => q.members.length < 3).flatMap((q) => q.members)
  const meet = (a: Mark, b: Mark, gap: number) => Math.hypot(a.x - b.x, a.y - b.y) < a.r + b.r + gap
  // Merge until nothing meets: a circle only ever grows, so this ends.
  for (let again = piles.length > 0; again; ) {
    again = false
    const next: Pile[] = []
    for (const p of piles) {
      const i = next.findIndex((q) => meet(p, q, GAP * s))
      if (i < 0) next.push(p)
      else {
        next[i] = piled([...next[i].members, ...p.members])
        again = true
      }
    }
    const left: GroupMark[] = []
    for (const m of single) {
      const i = next.findIndex((q) => meet(m, q, GAP * s))
      if (i < 0) left.push(m)
      else {
        next[i] = piled([...next[i].members, m])
        again = true
      }
    }
    piles = next
    single = left
  }
  // Then each steps off what is never grouped, the largest first.
  const still = new Map<string, Mark[]>()
  const cell = (v: number) => Math.floor(v / (32 * s))
  let widest = 0
  const stand = (m: Mark) => {
    const k = `${cell(m.x)}:${cell(m.y)}`
    still.set(k, [...(still.get(k) ?? []), m])
    widest = Math.max(widest, m.r)
  }
  for (const m of [...marks.filter((q) => !q.may), ...single, ...(o.fixed ?? [])]) stand(m)
  const inMap = (x: number, y: number, r: number) => x >= r && y >= r && x <= o.map.w - r && y <= o.map.h - r
  const groups = piles
    .sort((a, b) => b.members.length - a.members.length)
    .map((p): MarkGroup => {
      const home = { x: p.x, y: p.y }
      const reach = p.r + widest + GAP * s
      const covers = (m: Mark, x: number, y: number) => Math.hypot(m.x - x, m.y - y) < p.r + m.r + GAP * s
      // What covered the last place tried most likely covers the next one: it is asked first.
      let under: Mark | undefined
      const clear = (x: number, y: number) => {
        if (under && covers(under, x, y)) return false
        for (let i = cell(x - reach); i <= cell(x + reach); i++)
          for (let j = cell(y - reach); j <= cell(y + reach); j++)
            if ((under = still.get(`${i}:${j}`)?.find((m) => covers(m, x, y)))) return false
        return true
      }
      let [x, y] = [p.x, p.y]
      if (inMap(x, y, 0) && !clear(x, y)) {
        search: for (let d = 4 * s; d <= ASIDE * s; d += 4 * s) {
          const turns = Math.min(48, Math.max(12, Math.ceil(d / (2 * s))))
          for (let i = 0; i < turns; i++) {
            const a = (i / turns) * 2 * Math.PI
            const [qx, qy] = [p.x + d * Math.sin(a), p.y - d * Math.cos(a)]
            if (!inMap(qx, qy, p.r) || !clear(qx, qy)) continue
            ;[x, y] = [qx, qy]
            break search
          }
        }
      }
      const g = { id: p.members[0].key, keys: p.members.map((m) => m.key), x, y, r: p.r, home }
      stand(g)
      return g
    })
  return { groups, loose: new Set([...marks.filter((m) => !m.may), ...single].map((m) => m.key)) }
}

/** Whether zooming in can part these positions: not when, at `more` times this scale, all of them still stand on one
 *  spot. */
export function canPart(points: readonly { x: number; y: number }[], more: number, near: number): boolean {
  const [x0, x1] = [Math.min(...points.map((p) => p.x)), Math.max(...points.map((p) => p.x))]
  const [y0, y1] = [Math.min(...points.map((p) => p.y)), Math.max(...points.map((p) => p.y))]
  return more > 1.05 && Math.max(x1 - x0, y1 - y0) * more > 3 * near
}

/** How much of the ring is left to a station heard this long ago: full when just heard, never quite empty, and always
 *  full where stations are kept for good (`ttlMin` 0). */
export const ringLeft = (heardUnix: number, nowSec: number, ttlMin: number) =>
  ttlMin <= 0 ? 1 : Math.max(0.06, Math.min(1, 1 - (nowSec - heardUnix) / (ttlMin * 60)))

/** THE AGES AS DRAWN, one step for each hair's breadth of ring or shade of fade. The map is painted again when this
 *  changes, not each time the clock ticks. */
export function aprsAgeKey(stations: readonly AprsStation[], nowSec: number, fadeAfterMin: number, ttlMin: number): string {
  let key = ''
  for (const s of stations) {
    key += String.fromCharCode(
      48 + Math.round(ringLeft(s.lastHeardUnix, nowSec, ttlMin) * 40) * 41 + Math.round(ageFade(s.lastHeardUnix, nowSec, fadeAfterMin, ttlMin) * 40),
    )
  }
  return key
}
