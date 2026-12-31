// THE APRS MAP'S PAINT: rings, grid squares and the stations, on the 2-D map's canvas (components/MapView.tsx, which
// hands in where each thing stands). What stands where is features/aprsMapView's; the words that are not data come
// through the catalogue.
//
// WHAT A MARK SAYS. The symbol and its colour: what the station is. The ring: how it reached you (solid: your radio
// heard it; dashed and dim: only the internet reports it; doubled: both), and how long ago (it empties with age). An
// arrow: it is moving, that way, longer when faster. A dashed circle with a number: that many internet-only stations.
import type { AprsStation } from '../api'
import { CATEGORY_VAR, ageFade, glyphPath, resolveSymbol, sourceRing, symbolCategory } from '../aprsSymbols'
import { bearingDeg, haversineKm, type LatLon } from '../grid'
import { t } from '../i18n'
import { destinationPoint } from '../mapGeo'
import { fmtDistanceKm, fmtSpeedMph, type Units } from '../units'
import { aprsLabelOrder, isMoving, placeAprsLabels } from './aprsMap'
import { digiPlace, packetWay, relayOf, ringLeft, type MarkGroup, type Relay } from './aprsMapView'
import type { Box, Mark } from './ownStationTag'
import { GRID_LEVELS, gridCells, gridEdges, type Bounds } from './streetOverlay'

type Pt = readonly [number, number]
export type Place = (ll: LatLon) => [number, number] | null
const MPH_PER_KNOT = 1.15078
const TURN = Math.PI * 2

/** A rounded plate for words, centred on the line at `y`. */
function plate(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, alpha: number) {
  const a = ctx.globalAlpha
  ctx.globalAlpha = a * alpha
  ctx.beginPath()
  ctx.roundRect(x, y - h / 2, w, h, h / 2.6)
  ctx.fill()
  ctx.globalAlpha = a
}

/** THE GRID SQUARES a local view shows: the finest level from the 4-character square down whose cells are wide enough
 *  to be told apart, each named in its corner. False where the view is too wide for squares; the caller then draws its
 *  graticule. */
export function drawGridSquares(
  ctx: CanvasRenderingContext2D,
  o: { bounds: Bounds; pxPerLonDeg: number; place: Place; s: number; ink: string; mono: string; opacity: number; names: boolean; letter: (text: string, x: number, y: number) => void },
): boolean {
  const { bounds: b, place, s } = o
  const level = [...GRID_LEVELS].reverse().find((l) => l.lon * o.pxPerLonDeg >= 110 * s)
  if (!level || level.chars < 4) return false
  const { lons, lats } = gridEdges(level, b.w, b.s, b.e, b.n)
  const STEPS = 6
  const line = (from: LatLon, to: LatLon) => {
    let pen = false
    for (let i = 0; i <= STEPS; i++) {
      const p = place({ lat: from.lat + ((to.lat - from.lat) * i) / STEPS, lon: from.lon + ((to.lon - from.lon) * i) / STEPS })
      if (p) {
        if (pen) ctx.lineTo(p[0], p[1])
        else ctx.moveTo(p[0], p[1])
      }
      pen = p != null
    }
  }
  ctx.save()
  ctx.strokeStyle = o.ink
  ctx.lineWidth = 0.6
  ctx.globalAlpha = 0.6 * o.opacity
  ctx.setLineDash([1.5, 3])
  ctx.beginPath()
  for (const lon of lons) line({ lat: b.s, lon }, { lat: b.n, lon })
  for (const lat of lats) line({ lat, lon: b.w }, { lat, lon: b.e })
  ctx.stroke()
  if (o.names) {
    ctx.globalAlpha = 0.85 * o.opacity
    ctx.fillStyle = o.ink
    ctx.font = `500 ${Math.round(9.5 * s)}px ${o.mono}`
    ctx.textAlign = 'left'
    ctx.textBaseline = 'top'
    for (const c of gridCells(level, b.w, b.s, b.e, b.n)) {
      const p = place({ lat: c.lat + level.lat / 2, lon: c.lon - level.lon / 2 })
      if (p) o.letter(c.name, p[0] + 4, p[1] + 3)
    }
  }
  ctx.restore()
  return true
}

/** THE NAME OF EACH RING, on a plate at the first bearing where it is on the map, clear of the panels and of every
 *  mark. Returns the boxes it lettered. */
export function drawRingNames(
  ctx: CanvasRenderingContext2D,
  o: { me: LatLon; rings: readonly { km: number; label: string }[]; place: Place; map: { w: number; h: number }; s: number; marks: readonly Mark[]; panels: readonly Box[]; ink: string; paper: string; mono: string },
): Box[] {
  const { s, map } = o
  const out: Box[] = []
  ctx.save()
  ctx.font = `600 ${Math.round(9.5 * s)}px ${o.mono}`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  for (const ring of o.rings) {
    const w = ctx.measureText(ring.label).width + 10 * s
    const h = 14 * s
    for (const bearing of [0, 90, 180, 270, 45, 315, 135, 225, 22, 338, 68, 292]) {
      const p = o.place(destinationPoint(o.me, bearing, ring.km))
      if (!p) continue
      const b: Box = { x0: p[0] - w / 2, y0: p[1] - h / 2, x1: p[0] + w / 2, y1: p[1] + h / 2 }
      if (b.x0 < 3 || b.y0 < 3 || b.x1 > map.w - 3 || b.y1 > map.h - 3) continue
      if (o.panels.some((q) => q.x0 < b.x1 && b.x0 < q.x1 && q.y0 < b.y1 && b.y0 < q.y1)) continue
      const covered = (m: Mark) =>
        Math.hypot(Math.max(b.x0 - m.x, 0, m.x - b.x1), Math.max(b.y0 - m.y, 0, m.y - b.y1)) < m.r + 2 * s
      if (o.marks.some(covered)) continue
      ctx.fillStyle = o.paper
      plate(ctx, b.x0, p[1], w, h, 0.8)
      ctx.fillStyle = o.ink
      ctx.fillText(ring.label, p[0], p[1] + 0.5)
      out.push(b)
      break
    }
  }
  ctx.restore()
  return out
}

/** A station with its place on the canvas. */
export interface PlacedStation extends Mark {
  a: AprsStation
}
/** The radius of a station's ring. */
export const stationR = (a: AprsStation, selected: boolean, symbols: boolean, s: number) =>
  (selected ? 15.5 : a.sourceKind !== 'inet' ? 13.5 : 11.5) * s * (symbols ? 1 : 0.5)
/** How far the rings round it reach past that: the picked one's, the second of one heard both ways. */
export const stationRim = (a: AprsStation, selected: boolean, s: number) => (selected ? 5 : a.sourceKind === 'both' ? 2.6 : 0) * s + s

/** The arrow of a station under way: its direction on the canvas and the circle its head fills. Null for one that is not. */
export function arrowOf({ a, x, y, r }: PlacedStation, s: number): { ux: number; uy: number; turn: number; tip: number; head: Mark } | null {
  if (!isMoving(a) || a.courseDeg == null) return null
  const turn = ((a.courseDeg - 90) * Math.PI) / 180
  const [ux, uy] = [Math.cos(turn), Math.sin(turn)]
  const tip = r + Math.min(24, 9 + (a.speedKnots as number) * 0.28) * s
  return { ux, uy, turn, tip, head: { x: x + ux * tip, y: y + uy * tip, r: 6 * s } }
}

export interface StationPaint {
  stations: readonly PlacedStation[]
  groups: readonly MarkGroup[]
  /** Every station with a position, drawn, grouped or hidden by the filter: a packet's path runs through any of them. */
  heard: readonly AprsStation[]
  selected: string | null
  labels: boolean
  symbols: boolean
  place: Place
  map: { w: number; h: number }
  s: number
  nowSec: number
  fadeAfterMin: number
  ttlMin: number
  opacity: number
  units: Units
  /** The operator's own station, and its place on the canvas. */
  me: LatLon | null
  mePx: Pt | null
  /** What names keep off besides the marks: the panels, the rings' names. */
  keepOff: readonly Box[]
  ink: (token: string, fallback: string) => string
  /** Letters with the map's halo, and notes the words for the callsign tag. */
  letter: (text: string, x: number, y: number) => void
}

/** THE STATIONS. */
export function drawAprsStations(ctx: CanvasRenderingContext2D, o: StationPaint): void {
  const { s, map } = o
  const paper = o.ink('--bg', '#0b1220')
  const text = o.ink('--text', '#e2e8f0')
  const dim = o.ink('--text-dim', '#94a3b8')
  const accent = o.ink('--accent', '#5eead4')
  const mono = o.ink('--font-mono', 'monospace')
  const picked = (a: AprsStation) => o.selected != null && a.call.toUpperCase() === o.selected.toUpperCase()
  const keepOff = [...o.keepOff]
  if (o.mePx) keepOff.push({ x0: o.mePx[0] - 11 * s, y0: o.mePx[1] - 11 * s, x1: o.mePx[0] + 11 * s, y1: o.mePx[1] + 11 * s })
  ctx.save()
  ctx.lineCap = 'butt'

  const sel = o.stations.find((q) => picked(q.a))?.a
  const note = sel && drawPath(ctx, o, sel, { accent, paper, mono })
  if (note) keepOff.push(note.box)

  for (const g of o.groups) {
    ctx.globalAlpha = o.opacity * 0.9
    ctx.strokeStyle = dim
    ctx.lineWidth = 1.1 * s
    // A circle that stepped aside points back at its stations.
    const moved = Math.hypot(g.x - g.home.x, g.y - g.home.y)
    if (moved > g.r) {
      ctx.setLineDash([])
      ctx.beginPath()
      ctx.moveTo(g.home.x, g.home.y)
      ctx.lineTo(g.x + ((g.home.x - g.x) / moved) * g.r, g.y + ((g.home.y - g.y) / moved) * g.r)
      ctx.stroke()
    }
    ctx.fillStyle = paper
    ctx.beginPath()
    ctx.arc(g.x, g.y, g.r, 0, TURN)
    ctx.fill()
    ctx.setLineDash([2.6 * s, 2.6 * s])
    ctx.stroke()
    ctx.setLineDash([])
    ctx.font = `600 ${Math.round(10.5 * s)}px ${mono}`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillStyle = text
    ctx.fillText(String(g.keys.length), g.x, g.y + 0.5)
  }

  for (const q of o.stations) {
    const { a, x, y, r } = q
    const isSel = picked(a)
    const rf = a.sourceKind !== 'inet'
    const { ring } = sourceRing(a.sourceKind)
    const sym = resolveSymbol(a.symbolTable, a.symbolCode)
    const colour = isSel ? accent : o.ink(CATEGORY_VAR[symbolCategory(sym.glyph)], text)
    const alpha = o.opacity * (rf ? 1 : 0.78) * (isSel ? 1 : ageFade(a.lastHeardUnix, o.nowSec, o.fadeAfterMin, o.ttlMin))
    const under = arrowOf(q, s)
    if (under) {
      const { ux, uy, turn, tip } = under
      ctx.globalAlpha = alpha
      ctx.beginPath()
      ctx.moveTo(x + ux * r, y + uy * r)
      ctx.lineTo(x + ux * tip, y + uy * tip)
      ctx.strokeStyle = paper
      ctx.lineWidth = 4 * s
      ctx.stroke()
      ctx.strokeStyle = colour
      ctx.lineWidth = 1.8 * s
      ctx.stroke()
      ctx.fillStyle = colour
      ctx.beginPath()
      for (const [i, off] of [0, 2.5, -2.5].entries()) {
        const [hx, hy] = [x + ux * tip + Math.cos(turn + off) * 5 * s, y + uy * tip + Math.sin(turn + off) * 5 * s]
        if (i) ctx.lineTo(hx, hy)
        else ctx.moveTo(hx, hy)
      }
      ctx.closePath()
      ctx.fill()
    }
    ctx.globalAlpha = o.opacity * (rf ? 0.92 : 0.6)
    ctx.fillStyle = paper
    ctx.beginPath()
    ctx.arc(x, y, r, 0, TURN)
    ctx.fill()
    // The ring: faint all the way round, and drawn for as much of the station's time as is left.
    const ringInk = isSel ? accent : rf ? text : dim
    ctx.strokeStyle = ringInk
    ctx.lineWidth = (rf ? 1.7 : 1.1) * s
    ctx.globalAlpha = alpha * 0.26
    ctx.stroke()
    ctx.globalAlpha = alpha
    ctx.setLineDash(ring === 'dashed' ? [2.6 * s, 2.6 * s] : [])
    ctx.beginPath()
    ctx.arc(x, y, r, -Math.PI / 2, -Math.PI / 2 + TURN * ringLeft(a.lastHeardUnix, o.nowSec, o.ttlMin))
    ctx.stroke()
    ctx.setLineDash([])
    if (ring === 'double') {
      ctx.lineWidth = 0.9 * s
      ctx.beginPath()
      ctx.arc(x, y, r + 2.6 * s, 0, TURN)
      ctx.stroke()
    }
    ctx.fillStyle = colour
    if (o.symbols) {
      const g = r * 1.22
      ctx.save()
      ctx.translate(x, y)
      // Vehicles are drawn nose up, so one under way turns to its course; a parked one keeps a stale course.
      if (sym.rotates && under) ctx.rotate(((a.courseDeg as number) * Math.PI) / 180)
      ctx.translate(-g / 2, -g / 2)
      ctx.scale(g / 24, g / 24)
      ctx.fill(glyphPath(sym.glyph))
      ctx.restore()
      if (sym.overlay) {
        ctx.fillStyle = paper
        ctx.beginPath()
        ctx.arc(x, y, r * 0.42, 0, TURN)
        ctx.fill()
        ctx.font = `700 ${Math.round(r * 0.7)}px ${mono}`
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        ctx.fillStyle = ringInk
        ctx.fillText(sym.overlay, x, y)
      }
    } else {
      ctx.beginPath()
      ctx.arc(x, y, r * 0.5, 0, TURN)
      ctx.fill()
    }
    if (isSel) {
      ctx.globalAlpha = o.opacity
      ctx.strokeStyle = accent
      ctx.lineWidth = 1.6 * s
      ctx.beginPath()
      ctx.arc(x, y, r + 5 * s, 0, TURN)
      ctx.stroke()
    }
  }

  // THE NAMES, on plates, in the order they may claim room (features/aprsMap): one with no free side is left out.
  const px = Math.round(10.5 * s)
  ctx.font = `600 ${px}px ${mono}`
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  const pad = 5 * s
  const at = new Map(o.stations.map((q) => [q.a.call, q]))
  const speed = (a: AprsStation) =>
    isMoving(a) && a.sourceKind !== 'inet' ? fmtSpeedMph((a.speedKnots as number) * MPH_PER_KNOT, o.units) : ''
  const width = (a: AprsStation) => ctx.measureText(a.call).width + (speed(a) ? ctx.measureText(speed(a)).width + 7 * s : 0) + 2 * pad
  // A name covers no arrow, its own station's included.
  const arrows = o.stations.flatMap((q) => arrowOf(q, s)?.head ?? [])
  const cands = aprsLabelOrder(o.stations.map((q) => q.a), o.selected, o.labels).flatMap((call) => {
    const q = at.get(call)!
    if (q.x < 0 || q.y < 0 || q.x > map.w || q.y > map.h) return []
    return [{ key: call, x: q.x, y: q.y, w: width(q.a), h: 15 * s, clear: q.r + (isMoving(q.a) ? 7 : 4) * s }]
  })
  for (const l of placeAprsLabels(cands, map, [...o.stations, ...o.groups, ...arrows], keepOff)) {
    const a = at.get(l.key)!.a
    const rf = a.sourceKind !== 'inet'
    ctx.globalAlpha = o.opacity
    ctx.fillStyle = paper
    plate(ctx, l.x, l.y, width(a), 15 * s, rf ? 0.84 : 0.6)
    ctx.fillStyle = picked(a) ? accent : rf ? text : dim
    o.letter(a.call, l.x + pad, l.y + 0.5)
    if (speed(a)) {
      const cw = ctx.measureText(a.call).width
      ctx.fillStyle = dim
      o.letter(speed(a), l.x + pad + cw + 7 * s, l.y + 0.5)
    }
  }
  note?.draw()
  ctx.restore()
}

/** Two receptions this close together (seconds) are copies of one packet: the engine's own window. */
const ONE_PACKET = 30
export function agoWords(atUnix: number, nowSec: number): string {
  const secs = Math.max(0, Math.round(nowSec - atUnix))
  return secs < 60 ? t('map.hover.aprs.ageSecs', { secs }) : t('map.hover.aprs.ageMins', { mins: Math.round(secs / 60) })
}
/** Its age, where it is not the station's newest word: a way must not borrow the time of a later packet. */
export const lateWords = (at: number, st: AprsStation, nowSec: number) => (at < st.lastHeardUnix - ONE_PACKET ? ` · ${agoWords(at, nowSec)}` : '')
export function relayWords({ by, net }: Relay): string {
  if (!by) return t('aprs.card.path.internet')
  return net ? t('map.hover.aprs.relayedNet', { call: by }) : t('map.hover.aprs.relayed', { call: by })
}

/** The way a packet came, as the end of a line: " · via W0DIG-1". Empty where nothing is known, and for a station the
 *  internet alone reports, which is said already. `named` words a digipeater's call. */
export function wayWords(st: AprsStation, nowSec: number, named: (call: string) => string = (call) => call): string {
  const way = packetWay(st)
  if (!way) return ''
  if (way.how === 'heard')
    return (way.digis.length ? t('map.hover.aprs.via', { path: way.digis.map(named).join(', ') }) : t('map.hover.aprs.direct')) + lateWords(way.at, st, nowSec)
  if (way.how === 'relayed') return ` · ${relayWords(way.relay)}${lateWords(way.at, st, nowSec)}`
  if (way.how === 'object') return ` · ${t('map.hover.aprs.placed', { call: way.by })}${way.relay ? ` · ${relayWords(way.relay)}` : ''}`
  if (!way.rf) return ''
  // Two receptions, each with its own age: this position is not the one the radio heard.
  const relay = relayOf(way.rf)
  return ` · ${t('map.hover.aprs.posInet', { when: agoWords(way.at, nowSec) })} · ${relay ? relayWords(relay) : t('map.hover.aprs.how.rf')} ${agoWords(way.rf.atUnix, nowSec)}`
}

/** How the station's newest word reached you, for the hover line, which gives its age beside it. */
export function howWords(st: AprsStation): string {
  if (st.sourceKind === 'inet') return t('map.hover.aprs.how.inet')
  const relay = relayOf(st.rfLast)
  if (st.rfLast && (relay || st.rfLast.atUnix < st.lastHeardUnix - ONE_PACKET)) {
    if (!relay || (st.lastInetUnix ?? 0) >= st.lastHeardUnix - ONE_PACKET) return t('map.hover.aprs.how.inet')
    return relayWords(relay)
  }
  return st.sourceKind === 'both' ? t('map.hover.aprs.how.both') : t('map.hover.aprs.how.rf')
}

/** THE WAY THE PICKED STATION'S PACKET CAME: from it, through the digipeaters that carried it, to the operator, and in
 *  words how far, which way and by whom. A line is drawn for one kind of reception only: the station's own frame, heard
 *  by this radio, that gave the position shown (`packetWay`: `heard`). For every other (the internet's, one relayed
 *  inside another station's frame, an object) there is no line, and the words say what it is. No line is joined across a
 *  digipeater whose place is not known: that leg is two dotted ends and a question mark, and the words name the call.
 *  Null where the station is not on the map. The words are drawn last, by `draw`. */
function drawPath(
  ctx: CanvasRenderingContext2D,
  o: StationPaint,
  st: AprsStation,
  c: { accent: string; paper: string; mono: string },
): { box: Box; draw: () => void } | null {
  const { s, map, me } = o
  const ll = { lat: st.lat as number, lon: st.lon as number }
  const p = o.place(ll)
  if (!p || !me || !o.mePx) return null
  const way = packetWay(st)
  // An object is a place somebody reported: no packet goes through it, whatever its name.
  const at = new Map(o.heard.filter((a) => !a.objectBy).map((a) => [a.call.toUpperCase(), a]))
  const legs: Array<[Pt, Pt]> = []
  const asks: Mark[] = []
  if (way?.how === 'heard') {
    const stops = [
      p,
      ...way.digis.map((call) => {
        const a = at.get(call)
        return a ? o.place(digiPlace(a, way.at)) : null
      }),
      o.mePx,
    ]
    const gaps: Array<[Pt, Pt]> = []
    ctx.globalAlpha = o.opacity * 0.9
    ctx.strokeStyle = c.accent
    ctx.lineWidth = 1.8 * s
    ctx.lineJoin = 'round'
    // Dashed where the packet was carried on: solid says it came straight.
    ctx.setLineDash(way.digis.length ? [6 * s, 4 * s] : [])
    ctx.beginPath()
    ctx.moveTo(p[0], p[1])
    let from: Pt = p
    let gap = false
    for (const q of stops.slice(1)) {
      if (!q) {
        gap = true
        continue
      }
      ;(gap ? gaps : legs).push([from, q])
      if (gap) ctx.moveTo(q[0], q[1])
      else ctx.lineTo(q[0], q[1])
      from = q
      gap = false
    }
    if (legs.length) ctx.stroke()
    ctx.setLineDash([1.5 * s, 4 * s])
    for (const [a, b] of gaps) {
      const d = Math.hypot(b[0] - a[0], b[1] - a[1])
      if (d < 1) continue
      // Short ends, clear of the marks they leave: a gap, not a way.
      const [ux, uy] = [(b[0] - a[0]) / d, (b[1] - a[1]) / d]
      const end = Math.min(42 * s, d * 0.4)
      ctx.beginPath()
      ctx.moveTo(a[0], a[1])
      ctx.lineTo(a[0] + ux * end, a[1] + uy * end)
      ctx.moveTo(b[0] - ux * end, b[1] - uy * end)
      ctx.lineTo(b[0], b[1])
      ctx.stroke()
      asks.push({ x: a[0] + ux * (end + 7 * s), y: a[1] + uy * (end + 7 * s), r: 7 * s })
    }
    ctx.setLineDash([])
  }
  const how =
    wayWords(st, o.nowSec, (call) => (at.has(call) ? call : t('map.hover.aprs.unplaced', { call }))) ||
    (st.sourceKind === 'inet' ? ` · ${t('map.hover.aprs.how.inet')}` : '')
  const words = `${fmtDistanceKm(haversineKm(me, ll), o.units)} · ${String(Math.round(bearingDeg(me, ll)) % 360).padStart(3, '0')}°${how}`
  ctx.font = `600 ${Math.round(10.5 * s)}px ${c.mono}`
  const w = ctx.measureText(words).width + 14 * s
  const h = 17 * s
  const mid = legs.length ? [(legs[0][0][0] + legs[0][1][0]) / 2, (legs[0][0][1] + legs[0][1][1]) / 2] : [p[0], p[1] - 18 * s]
  // Beside the line, on the map, and off the picked station and the operator's own mark: off every other mark and
  // panel too, where there is such a place; else off the panels, which hide them.
  const off = (marks: readonly Mark[]) => ([x, y]: Pt) =>
    marks.every((m) => Math.hypot(Math.max(x - w / 2 - m.x, 0, m.x - x - w / 2), Math.max(y - h / 2 - m.y, 0, m.y - y - h / 2)) >= m.r)
  const two = off([{ x: p[0], y: p[1], r: 21 * s }, { x: o.mePx[0], y: o.mePx[1], r: 12 * s }])
  const rest = off([...o.stations, ...o.groups, ...asks])
  const free = (q: Pt) => o.keepOff.every((b) => b.x1 < q[0] - w / 2 || b.x0 > q[0] + w / 2 || b.y1 < q[1] - h / 2 || b.y0 > q[1] + h / 2)
  const hold = (x: number, y: number): Pt => [
    Math.max(w / 2 + 4, Math.min(map.w - w / 2 - 4, x)),
    Math.max(h / 2 + 4, Math.min(map.h - h / 2 - 4, y)),
  ]
  const spots = [-14, 14, -34, 34, -54, 54, -80, 80].flatMap((dy) => [0, w / 2 + 14 * s, -w / 2 - 14 * s].map((dx) => hold(mid[0] + dx, mid[1] + dy * s)))
  const [x, y] = spots.find((q) => two(q) && rest(q) && free(q)) ?? spots.find((q) => two(q) && free(q)) ?? spots.find(two) ?? spots[0]
  return {
    box: { x0: x - w / 2, y0: y - h / 2, x1: x + w / 2, y1: y + h / 2 },
    draw: () => {
      ctx.globalAlpha = o.opacity
      ctx.fillStyle = c.paper
      plate(ctx, x - w / 2, y, w, h, 0.94)
      ctx.strokeStyle = c.accent
      ctx.lineWidth = 1
      ctx.stroke()
      ctx.font = `600 ${Math.round(10.5 * s)}px ${c.mono}`
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillStyle = c.accent
      for (const q of asks) o.letter('?', q.x, q.y + 0.5)
      o.letter(words, x, y + 0.5)
    },
  }
}
