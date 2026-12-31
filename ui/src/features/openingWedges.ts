// THE OPENING WEDGES ON EVERY MAP: how far one reaches, what is filled, where its name stands and what a hover on it says.
// The 2-D maps (MapView) and the 3-D globe (Globe3D) both draw them from here, so they are the same wedges on both.
//
// A WEDGE ENDS WHERE THE STATIONS ARE. It used to run to the single farthest path, so one station in Chile drew a 6 m
// opening from Wisconsin to Antarctica. It now ends where 8 of 10 of the stations behind it are (`typicalKm`, from the
// shack), never past WEDGE_MAX_KM. A path that goes farther is an arrow at the far edge, and the hover gives its length.
//
// THE NAME IS ALWAYS ON THE MAP while any of its wedge is, and leaves the wedge in sight. It stands just outside the far
// edge where that is in view, else on the part of the wedge that is, off the panels, the other names and your own station. It is a solid tag in the callsign tag's
// shape, in the theme's own ink on its own ground, bordered in the opening's colour: lettered in that colour straight on
// the wedge, it could hardly be read.
import { openingModeColor } from '../bandColors'
import { bearingDeg, haversineKm, type LatLon } from '../grid'
import { destinationPoint, sectorRing, spansRing } from '../mapGeo'
import { t } from '../i18n'
import { standingWords } from '../openingAlert'
import type { OpeningView } from '../types'
import { fmtDistanceKm, type Units } from '../units'
import type { Box, Mark } from './ownStationTag'

/** The longest a wedge is drawn (operator, 2026-12-23). */
export const WEDGE_MAX_KM = 5000
/** The shortest: on a flat world map 900 px wide this is 18 px, clear of the ring that marks the station; much less is
 *  hidden under it. */
export const WEDGE_MIN_KM = 800
/** Half a wedge's width: the reported octant's. */
const HALF_DEG = 22.5

export interface Wedge {
  opening: OpeningView
  /** How far it is drawn. */
  km: number
  /** Whether a path goes clearly farther than that (a tenth or more), which the arrow says. */
  farther: boolean
  color: string
  label: string
}

/** The wedges to draw, in the openings' own order. An older station sends no typical distance: its farthest path then,
 *  held to the same limit. */
export function wedgesOf(openings: readonly OpeningView[] | null | undefined): Wedge[] {
  return (openings ?? [])
    .filter((o) => o.maxKm > 0)
    .map((opening) => {
      const reach = opening.typicalKm && opening.typicalKm > 0 ? opening.typicalKm : opening.maxKm
      const km = Math.max(WEDGE_MIN_KM, Math.min(WEDGE_MAX_KM, reach))
      return {
        opening,
        km,
        farther: opening.maxKm >= km * 1.1,
        color: openingModeColor(opening.mode),
        // "Unknown" is the detector's word for a kind it cannot tell; on a map it read as a fault.
        // A band that was not seen to open is "active", one that has gone quiet only its name; the hover says the rest.
        label: opening.standing === 'quiet' ? opening.band : opening.standing ? t('map.opening.active', { band: opening.band }) : opening.mode === 'Unknown' ? t('map.opening.open', { band: opening.band }) : `${opening.band} ${opening.mode}`,
      }
    })
}

export const wedgeRing = (qth: LatLon, w: Wedge) => sectorRing(qth, w.opening.bearingDeg, w.km)

/** What is FILLED: the wedges of one colour as one area, so that where two of one colour lie over each other there is no
 *  second, darker strip. Two kinds still mix, as two colours should. Each wedge keeps its own outline. */
export interface WedgeFill {
  mode: string
  color: string
  /** The stretches of the compass it covers, clockwise and side by side, and how far out each reaches. */
  spans: Span[]
  ring: [number, number][]
}
type Span = { from: number; to: number; km: number }
export function wedgeFills(qth: LatLon, wedges: readonly Wedge[]): WedgeFill[] {
  const out: WedgeFill[] = []
  for (const color of new Set(wedges.map((w) => w.color))) {
    const kind = wedges.filter((w) => w.color === color)
    // From each edge of a wedge to the next, clockwise: the longest wedge over that stretch.
    const norm = (d: number) => ((d % 360) + 360) % 360
    const edges = [...new Set(kind.flatMap((w) => [norm(w.opening.bearingDeg - HALF_DEG), norm(w.opening.bearingDeg + HALF_DEG)]))].sort((a, b) => a - b)
    const over = (d: number) => Math.max(0, ...kind.filter((w) => Math.abs(norm(d - w.opening.bearingDeg + 180) - 180) < HALF_DEG).map((w) => w.km))
    const spans = edges.map((from, i) => {
      const to = i + 1 < edges.length ? edges[i + 1] : edges[0] + 360
      return { from, to, km: over((from + to) / 2) }
    })
    // Start after a gap, so that no run of stretches is cut in two at north.
    const gap = spans.findIndex((s) => s.km === 0)
    const turned = gap < 0 ? spans : [...spans.slice(gap + 1), ...spans.slice(0, gap + 1).map((s) => ({ ...s, from: s.from + 360, to: s.to + 360 }))]
    let run: Span[] = []
    const close = () => {
      if (run.length) out.push({ mode: kind[0].opening.mode, color, spans: run, ring: spansRing(qth, run) })
      run = []
    }
    for (const s of turned) {
      if (s.km === 0) close()
      else if (run.length && run[run.length - 1].km === s.km) run[run.length - 1].to = s.to
      else run.push({ ...s })
    }
    close()
  }
  return out
}

/** A filled area as triangles for the 3-D globe, none longer than `stepDeg` along or across, wound to face outward.
 *  They are cut from the wedge's own bearings and distances. The globe library cuts a polygon by longitude and latitude
 *  instead, and leaves triangles out where one crosses the date line or a pole. */
export function fillTriangles(qth: LatLon, spans: readonly Span[], stepDeg: number): { at: LatLon[]; index: number[] } {
  const step = (stepDeg * Math.PI * 6371) / 180
  const far = Math.max(...spans.map((s) => s.km))
  // Every stretch is cut at the same distances, so that two side by side share their corners and leave no crack.
  const stops = [...new Set([...Array.from({ length: Math.ceil(far / step) - 1 }, (_, i) => (i + 1) * step), ...spans.map((s) => s.km)])].sort((a, b) => a - b)
  const at: LatLon[] = [qth]
  const index: number[] = []
  for (const s of spans) {
    const across = Math.ceil((s.to - s.from) / stepDeg)
    const out = stops.filter((km) => km <= s.km)
    const first = at.length
    for (const km of out) for (let i = 0; i <= across; i++) at.push(destinationPoint(qth, s.from + ((s.to - s.from) * i) / across, km))
    out.forEach((_, k) => {
      for (let i = 0; i < across; i++) {
        const outer = first + k * (across + 1) + i
        const inner = outer - (across + 1)
        if (k === 0) index.push(0, outer + 1, outer)
        else index.push(inner, inner + 1, outer + 1, inner, outer + 1, outer)
      }
    })
  }
  return { at, index }
}

/** Whether a place on the ground lies in a wedge. */
const holds = (qth: LatLon, w: Wedge, ll: LatLon) =>
  haversineKm(qth, ll) <= w.km && Math.abs(((((bearingDeg(qth, ll) - w.opening.bearingDeg + 180) % 360) + 360) % 360) - 180) <= HALF_DEG

/** The map as the names need it. Layout px. */
export interface WedgeView {
  w: number
  h: number
  /** Where a place is drawn, or null where the map does not show it. */
  at(ll: LatLon): [number, number] | null
  /** The place drawn at a point, or null where there is no ground. */
  under(x: number, y: number): LatLon | null
}
export interface WedgeTag {
  wedge: Wedge
  box: Box | null
  /** The part of the wedge a name with no room on it is joined to by a line. */
  from: [number, number] | null
  /** The arrow at the far edge: where, and the way it points. */
  arrow: { x: number; y: number; ux: number; uy: number } | null
  /** Which of its places the name took, so that it can keep it. */
  place: string
}

const meet = (a: Box, b: Box) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1
const inBox = (b: Box, x: number, y: number) => x > b.x0 && x < b.x1 && y > b.y0 && y < b.y1
const grown = (b: Box, by: number): Box => ({ x0: b.x0 - by, y0: b.y0 - by, x1: b.x1 + by, y1: b.y1 + by })
/** The arrow's length, px at scale 1. */
const ARROW = 8
/** The most of a wedge that names may cover where they stand on it, and where they stand beside it. */
const COVER_ON = 0.18
const COVER_BESIDE = 0.08
const COVER_CROWDED = 0.25
/** A name leaves its place for a better one only where that one has this much room to spare (px at scale 1), so that it
 *  does not go back and forth between two as the globe turns or spots come and go. */
const SPARE = 6

/** A wedge as points on the screen, each with the area it stands for, to tell how much of it a box covers. */
export interface Patch {
  points: { x: number; y: number; area: number }[]
  whole: number
  bounds: Box
  /** How much of it your own station and the names placed so far cover. */
  hidden: number
}
/** Points all over a wedge, by distance and then across. Kept while the wedge is the same: a turning globe asks each frame. */
const nets = new WeakMap<Wedge, { qth: LatLon; net: LatLon[][] }>()
function netOf(qth: LatLon, wedge: Wedge): LatLon[][] {
  const kept = nets.get(wedge)
  if (kept && kept.qth.lat === qth.lat && kept.qth.lon === qth.lon) return kept.net
  const [OUT, ACROSS] = [14, 7]
  const net = Array.from({ length: OUT }, (_, i) =>
    Array.from({ length: ACROSS }, (_, j) => destinationPoint(qth, wedge.opening.bearingDeg + ((j + 0.5) / ACROSS - 0.5) * 2 * HALF_DEG, (wedge.km * (i + 0.5)) / OUT)))
  nets.set(wedge, { qth, net })
  return net
}
const inSight = ({ w, h }: WedgeView, panels: readonly Box[]) => (p: [number, number] | null): p is [number, number] =>
  !!p && p[0] >= 0 && p[1] >= 0 && p[0] <= w && p[1] <= h && !panels.some((b) => inBox(b, p[0], p[1]))
export const wedgePatches = (qth: LatLon, wedges: readonly Wedge[], view: WedgeView, panels: readonly Box[]) =>
  wedges.map((wedge) => patchOf(qth, wedge, view, inSight(view, panels)))
function patchOf(qth: LatLon, wedge: Wedge, view: WedgeView, seen: ReturnType<typeof inSight>): Patch {
  const net = netOf(qth, wedge).map((row) => row.map((ll) => view.at(ll)))
  /** The step to the nearer neighbour: across a flat map's seam the other one is a world away. */
  const step = (p: [number, number], ...near: ([number, number] | null | undefined)[]) =>
    near.flatMap((q) => (q ? [[q[0] - p[0], q[1] - p[1]]] : [])).sort((a, b) => Math.hypot(a[0], a[1]) - Math.hypot(b[0], b[1]))[0]
  const patch: Patch = { points: [], whole: 0, bounds: { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity }, hidden: 0 }
  net.forEach((row, i) => row.forEach((p, j) => {
    if (!seen(p)) return
    const [u, v] = [step(p, net[i - 1]?.[j], net[i + 1]?.[j]), step(p, row[j - 1], row[j + 1])]
    if (!u || !v) return
    const area = Math.abs(u[0] * v[1] - u[1] * v[0])
    patch.points.push({ x: p[0], y: p[1], area })
    patch.whole += area
    const b = patch.bounds
    patch.bounds = { x0: Math.min(b.x0, p[0]), y0: Math.min(b.y0, p[1]), x1: Math.max(b.x1, p[0]), y1: Math.max(b.y1, p[1]) }
  }))
  return patch
}
/** The part of a wedge a box covers. Zoomed far in, one point stands for more than the whole box. */
function coveredBy(b: Box, patch: Patch): number {
  if (!(patch.whole > 0) || !meet(b, patch.bounds)) return 0
  let area = 0
  for (const p of patch.points) if (inBox(b, p.x, p.y)) area += p.area
  return Math.min(area, (b.x1 - b.x0) * (b.y1 - b.y0)) / patch.whole
}

/** The most of any one wedge that a box covers: what the callsign tag asks of a side. */
export const mostCovered = (patches: readonly Patch[]) => (b: Box) => Math.max(0, ...patches.map((p) => coveredBy(b, p)))

/** Place the names and the arrows. `size` is a name's tag, `s` the map's marker scale, `last` the tags as they stood.
 *
 *  A NAME DOES NOT HIDE ITS WEDGE. It stands just outside the far edge, away from home; on the wedge only where it covers
 *  a small part of it; else beside it, joined by a line. It gives way to the panels, the other names, the arrows and
 *  `keep`, and to the markers and the map's other words where a place allows it. */
export function placeWedgeTags(
  qth: LatLon,
  wedges: readonly Wedge[],
  view: WedgeView,
  o: { size: (wedge: Wedge) => { w: number; h: number }; s: number; panels: readonly Box[]; keep: readonly Box[]; marks: readonly Mark[]; words: readonly Box[]; last?: readonly WedgeTag[]; patches?: Patch[] },
): WedgeTag[] {
  const { w, h } = view
  const { s } = o
  const seen = inSight(view, o.panels)
  const arrows = wedges.map(({ opening, km, farther }) => {
    if (!farther) return null
    const a = view.at(destinationPoint(qth, opening.bearingDeg, km))
    const b = view.at(destinationPoint(qth, opening.bearingDeg, km + 100))
    const d = a && b ? Math.hypot(b[0] - a[0], b[1] - a[1]) : 0
    // Across a flat map's seam the next point is on the other side of the world.
    if (!seen(a) || !b || !(d > 0) || d > Math.max(w, h) / 4) return null
    return { x: a[0], y: a[1], ux: (b[0] - a[0]) / d, uy: (b[1] - a[1]) / d }
  })
  const taken: Box[] = [...o.panels, ...o.keep]
  for (const a of arrows) {
    if (!a) continue
    const [tx, ty, r] = [a.x + a.ux * ARROW * s, a.y + a.uy * ARROW * s, 5 * s]
    taken.push({ x0: Math.min(a.x, tx) - r, y0: Math.min(a.y, ty) - r, x1: Math.max(a.x, tx) + r, y1: Math.max(a.y, ty) + r })
  }
  /** Places all over the screen and the ground under each, worked out only when a wedge shows none of its own points. */
  let ground: { x: number; y: number; ll: LatLon }[] | null = null
  const screen = () =>
    (ground ??= Array.from({ length: 24 * 16 }, (_, i) => {
      const [x, y] = [((i % 24) + 0.5) * (w / 24), (Math.floor(i / 24) + 0.5) * (h / 16)]
      const ll = seen([x, y]) ? view.under(x, y) : null
      return ll ? [{ x, y, ll }] : []
    }).flat())
  const patches = o.patches ?? wedgePatches(qth, wedges, view, o.panels)
  for (const p of patches) if (p.whole > 0) p.hidden = p.points.reduce((sum, q) => sum + (o.keep.some((b) => inBox(b, q.x, q.y)) ? q.area : 0), 0) / p.whole

  return wedges.map((wedge, i) => {
    const size = o.size(wedge)
    const { km, opening: { bearingDeg: brg, band, mode, octant } } = wedge
    /** The name's box centred on (x, y), moved inside the map; null where the map is too small for it. */
    const boxAt = (x: number, y: number): Box | null => {
      if (size.w + 4 > w || size.h + 4 > h) return null
      const x0 = Math.max(2, Math.min(w - 2 - size.w, x - size.w / 2))
      const y0 = Math.max(2, Math.min(h - 2 - size.h, y - size.h / 2))
      return { x0, y0, x1: x0 + size.w, y1: y0 + size.h }
    }
    type Place = { id: string; box: Box; from: [number, number] | null }
    const places = (id: string, x: number, y: number, from: [number, number] | null = null): Place[] => {
      const box = boxAt(x, y)
      return box ? [{ id, box, from }] : []
    }
    // JUST OUTSIDE THE FAR EDGE, past the arrow: at its middle, then toward its corners, each a little farther out in turn.
    const outside: Place[] = []
    // (Where one of these is in view, so is a place on the wedge: they are the first of those below.)
    for (const side of [0, -0.4, 0.4, -0.98, 0.98]) {
      const p = view.at(destinationPoint(qth, brg + side * HALF_DEG, km))
      const q = view.at(destinationPoint(qth, brg + side * HALF_DEG, km - 100))
      const d = p && q ? Math.hypot(p[0] - q[0], p[1] - q[1]) : 0
      if (!seen(p) || !q || !(d > 0) || d > Math.max(w, h) / 4) continue
      const [ux, uy] = [(p[0] - q[0]) / d, (p[1] - q[1]) / d]
      const [hw, hh] = [size.w / 2, size.h / 2]
      // By a corner on a slant, by the middle of a side when straight, and always wholly beyond the edge.
      const lean = (v: number) => Math.max(-1, Math.min(1, v * 2))
      const [cx, cy] = [hw * lean(ux), hh * lean(uy)]
      const out = hw * Math.abs(ux) + hh * Math.abs(uy) - cx * ux - cy * uy
      const first = side === 0 && arrows[i] ? ARROW + 4 : 4
      for (let step = 0; step < 8; step++) {
        const r = out + (first + 4 * step) * s
        outside.push(...places(`out ${side} ${step}`, p[0] + cx + ux * r, p[1] + cy + uy * r, step > 4 ? p : null))
      }
    }
    // ON IT: the part in view, the far edge first, then nearer in, the middle before the sides. Worked out when it is asked
    // for: most names stand outside.
    let onIt: { spots: [number, number][]; on: Place[] } | null = null
    const lookOnIt = () => {
      if (onIt) return onIt
      const spots: [number, number][] = []
      const on: Place[] = []
      const spot = (id: string, p: [number, number]) => {
        spots.push(p)
        on.push(...places(id, p[0], p[1]))
      }
      for (let k = 20; k >= 1; k--) {
        for (const side of [0, -0.4, 0.4, -0.8, 0.8, -0.98, 0.98]) {
          const p = view.at(destinationPoint(qth, brg + side * HALF_DEG, (km * k) / 20))
          if (seen(p)) spot(`on ${side} ${k}`, p)
        }
      }
      // None of those: a sliver of it at the map's edge, which its outline crosses, or the map lies deep inside it.
      if (spots.length === 0) {
        for (let k = 1; k <= 200; k++) {
          for (const [side, share] of [[-1, k / 200], [1, k / 200], [k / 100 - 1, 1]]) {
            const p = view.at(destinationPoint(qth, brg + side * HALF_DEG * 0.999, km * share * 0.999))
            if (seen(p)) spot(`edge ${side} ${k}`, p)
          }
        }
      }
      if (spots.length === 0) for (const g of screen()) if (holds(qth, wedge, g.ll)) spot(`in ${g.x} ${g.y}`, [g.x, g.y])
      return (onIt = { spots, on })
    }
    if (outside.length === 0 && lookOnIt().spots.length === 0) return { wedge, box: null, from: null, arrow: arrows[i], place: '' }
    // BESIDE IT, as near as there is room, and joined to it.
    const beside = function* (most: number) {
      const [from] = lookOnIt().spots
      const [cx, cy] = from
      for (let r = size.h; r <= most; r += size.h) {
        for (let a = 0; a < 16; a++) yield* places(`by ${r / size.h} ${a}`, cx + r * Math.sin((a * Math.PI) / 8), cy - r * Math.cos((a * Math.PI) / 8), from)
      }
    }
    const last = o.last?.find((g) => g.wedge.opening.band === band && g.wedge.opening.mode === mode && g.wedge.opening.octant === octant)?.place
    // Clear by more than the tag's border, which is drawn half outside its box.
    const free = (b: Box) => !taken.some((k) => meet(grown(b, 2 * s), k))
    const clear = (b: Box) => !o.words.some((k) => meet(b, k)) && o.marks.every((m) => Math.hypot(Math.max(b.x0 - m.x, 0, m.x - b.x1), Math.max(b.y0 - m.y, 0, m.y - b.y1)) >= m.r)
    const light = (b: Box, most: number) => patches.every((p) => {
      const more = coveredBy(b, p)
      return more === 0 || p.hidden + more <= most
    })
    const find = (from: Iterable<Place>, most: number, bare: boolean, spare: number) => {
      for (const p of from) {
        const b = p.id === last ? p.box : grown(p.box, spare)
        if (free(b) && light(b, most) && (!bare || clear(b))) return p
      }
      return null
    }
    const best = (spare: number) =>
      find(outside, COVER_BESIDE, true, spare) ?? find(lookOnIt().on, COVER_ON, true, spare) ??
      find(outside, COVER_BESIDE, false, spare) ?? find(lookOnIt().on, COVER_ON, false, spare) ??
      find(beside(5 * size.h), COVER_BESIDE, true, spare) ?? find(beside(5 * size.h), COVER_BESIDE, false, spare)
    // A crowded map: it may cover more, before it goes far from its wedge.
    const at = best(SPARE * s) ?? best(0) ?? find(outside, COVER_CROWDED, false, 0) ?? find(lookOnIt().on, COVER_CROWDED, false, 0) ??
      find(beside(w + h), COVER_BESIDE, false, 0) ?? find([...outside, ...lookOnIt().on], 1, false, 0) ?? find(beside(w + h), 1, false, 0)
    if (at) {
      taken.push(at.box)
      for (const p of patches) p.hidden += coveredBy(at.box, p)
    }
    return { wedge, box: at?.box ?? null, from: at?.from ?? null, arrow: arrows[i], place: at?.id ?? '' }
  })
}

/** The band, first and largest, and the rest of the name. */
const wordsOf = ({ label, opening: { band } }: Wedge) => (label.startsWith(band) ? [band, label.slice(band.length).trim()] : [label, ''])
const bandFont = (k: number) => `700 ${Math.round(15 * k)}px system-ui`
const kindFont = (k: number) => `600 ${Math.round(12.5 * k)}px system-ui`
/** How wide the band and the kind are lettered at scale `k` (the map's marker scale times the text size). */
function wordWidths(ctx: CanvasRenderingContext2D, wedge: Wedge, k: number): [number, number] {
  const [band, kind] = wordsOf(wedge)
  ctx.font = bandFont(k)
  const b = ctx.measureText(band).width
  ctx.font = kindFont(k)
  return [b, kind ? ctx.measureText(kind).width : 0]
}
/** A name's tag at scale `k`. */
export function wedgeTagSize(ctx: CanvasRenderingContext2D, wedge: Wedge, k: number): { w: number; h: number } {
  const [band, kind] = wordWidths(ctx, wedge, k)
  return { w: band + (kind ? kind + 5 * k : 0) + 18 * k, h: 21 * k }
}

/** Draw the names' tags, in `ink` on `paper` with the opening's colour round them, and the arrows in that colour. */
export function drawWedgeTags(ctx: CanvasRenderingContext2D, tags: readonly WedgeTag[], o: { s: number; k: number; ink: string; paper: string }): void {
  ctx.save()
  ctx.lineJoin = 'round'
  for (const { wedge, box, from } of tags) {
    if (!box || !from) continue
    ctx.beginPath()
    ctx.moveTo(Math.max(box.x0, Math.min(box.x1, from[0])), Math.max(box.y0, Math.min(box.y1, from[1])))
    ctx.lineTo(from[0], from[1])
    for (const [ink, width] of [[o.paper, 3.4 * o.s], [wedge.color, 1.6 * o.s]] as const) {
      ctx.strokeStyle = ink
      ctx.lineWidth = width
      ctx.stroke()
    }
  }
  for (const { wedge, box, arrow } of tags) {
    ctx.fillStyle = wedge.color
    ctx.strokeStyle = o.paper
    if (arrow) {
      const { x, y, ux, uy } = arrow
      const [long, half] = [ARROW * o.s, 4.5 * o.s]
      ctx.beginPath()
      ctx.moveTo(x + ux * long, y + uy * long)
      ctx.lineTo(x - uy * half, y + ux * half)
      ctx.lineTo(x + uy * half, y - ux * half)
      ctx.closePath()
      ctx.lineWidth = 2 * o.s
      ctx.stroke()
      ctx.fill()
    }
    if (box) {
      const [band, kind] = wordsOf(wedge)
      const [bandW] = wordWidths(ctx, wedge, o.k)
      const [h, x, y] = [box.y1 - box.y0, box.x0 + 9 * o.k, (box.y0 + box.y1) / 2 + 0.5]
      ctx.beginPath()
      ctx.roundRect(box.x0, box.y0, box.x1 - box.x0, h, h / 2)
      ctx.fillStyle = o.paper
      ctx.fill()
      ctx.strokeStyle = wedge.color
      ctx.lineWidth = 2 * o.s
      ctx.stroke()
      ctx.fillStyle = o.ink
      ctx.textAlign = 'left'
      ctx.textBaseline = 'middle'
      ctx.font = bandFont(o.k)
      ctx.fillText(band, x, y)
      if (kind) {
        ctx.font = kindFont(o.k)
        ctx.fillText(kind, x + bandW + 5 * o.k, y)
      }
    }
  }
  ctx.restore()
}

/** What a hover on a wedge or its name says. */
export function wedgeHover({ opening: o, label, km }: Wedge, units: Units): string {
  const farthest = fmtDistanceKm(o.maxKm, units)
  const lines = [
    `${label} · ${o.octant} (${Math.round(o.bearingDeg) % 360}°) · ${t('map.opening.stations', { count: o.stations })}`,
    o.typicalKm && o.typicalKm > 0
      ? t('map.opening.reach', { typical: fmtDistanceKm(o.typicalKm, units), farthest })
      : t('map.opening.farthest', { farthest }),
  ]
  if (km > (o.typicalKm && o.typicalKm > 0 ? o.typicalKm : o.maxKm)) lines.push(t('map.opening.drawnTo', { distance: fmtDistanceKm(km, units) }))
  const standing = standingWords(o)
  if (standing) lines.push(standing)
  else if (o.mode === 'Unknown') lines.push(t('map.opening.unknown'))
  return lines.join('\n')
}

/** The hover text at (x, y): the name there, or every wedge there. Null off them all. */
export function wedgeHoverAt(qth: LatLon, tags: readonly WedgeTag[], view: Pick<WedgeView, 'under'>, x: number, y: number, units: Units): string | null {
  const named = tags.find((g) => g.box && inBox(g.box, x, y))
  if (named) return wedgeHover(named.wedge, units)
  const ll = tags.length ? view.under(x, y) : null
  const here = ll ? tags.filter((g) => holds(qth, g.wedge, ll)) : []
  return here.length ? here.map((g) => wedgeHover(g.wedge, units)).join('\n') : null
}
