// YOUR OWN STATION ON EVERY MAP: an open ring with a centre dot on your grid, a leader, and a filled tag with a mast
// and your callsign, in the reverse of the theme. MapView (the 2-D maps) and Globe3D both place it with
// `placeOwnTag` and draw it with `drawOwnTag`, so it is the same mark on both.
//
// A SPOT NEVER GIVES WAY; THE TAG DOES. The tag stands on the first free side of the ring. With every near side
// taken it goes further out along a longer leader, to the roomiest place at the nearest distance that has one, and
// it is left off only where no place on the map is clear of every marker. It hides no opening's
// wedge while any of those places is off it. The ring opens round a marker that stands on the station itself, and the
// ring and the leader are cut where any other marker meets them, so no part of this is drawn over one.
//
// It is paint: it is in no hit test and takes no pointer, so a click on a spot beside or under it is the spot's.

/** A marker on the map, as a circle. Layout px, like everything here. */
export interface Mark {
  x: number
  y: number
  r: number
}
export interface Box {
  x0: number
  y0: number
  x1: number
  y1: number
}
/** Where a tag stands from the ring: a direction, and how far out. */
export interface TagSpot {
  ux: number
  uy: number
  reach: number
}
type Span = readonly [number, number]
export interface OwnTag {
  at: readonly [number, number]
  ring: number
  /** The parts of the ring no marker and no word meets, as angles from and to. */
  arcs: Span[]
  /** Whether the centre dot is clear of every marker. */
  dot: boolean
  /** The parts of the leader no marker and no word meets, as px along it from the station. Empty without a tag. */
  leader: Span[]
  /** Null where no place on the map is clear of every marker. */
  tag: { box: Box; spot: TagSpot } | null
}

/** The tag's box for words `textW` wide, at scale `k` (the map's marker scale times the text size). */
export const ownTagSize = (textW: number, k: number) => ({ w: textW + 21 * k, h: 17 * k })
export const ownTagFont = (k: number) => `700 ${Math.round(11 * k)}px system-ui`

// Above first, then the other sides, then the corners.
const NEAR: readonly (readonly [number, number])[] = [
  [0, -1],
  [1, 0],
  [-1, 0],
  [0, 1],
  [0.75, -0.9],
  [-0.75, -0.9],
  [0.75, 0.9],
  [-0.75, 0.9],
]
// Further out: sixteen directions, from straight up, clockwise.
const FAR = Array.from({ length: 16 }, (_, i) => [Math.sin((i * Math.PI) / 8), -Math.cos((i * Math.PI) / 8)] as const)

/** How much of an opening's wedge the tag may cover (`onWedge`): beside the station rather than on a longer leader, and
 *  anywhere while the map has a place that covers less. `onWedge` counts by points, so this is short of a quarter. */
const LITTLE = 0.08
const MOST = 0.2
/** How much more the place it has may cover than another one, before the tag leaves it: beside the station. */
const STAY = 0.05

const meet = (a: Box, b: Box) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1
/** How far a marker's edge is from a box: negative where it reaches in. */
const clearOf = (b: Box, m: Mark) =>
  Math.hypot(Math.max(b.x0 - m.x, 0, m.x - b.x1), Math.max(b.y0 - m.y, 0, m.y - b.y1)) - m.r
/** The stretches of a line from (x, y) along the unit vector (ux, uy) that come within `pad` of a marker. */
function metOnLine(x: number, y: number, ux: number, uy: number, length: number, marks: readonly Mark[], pad: number): Span[] {
  const met: Span[] = []
  for (const m of marks) {
    const across = Math.abs((m.x - x) * uy - (m.y - y) * ux)
    if (across >= m.r + pad) continue
    const along = (m.x - x) * ux + (m.y - y) * uy
    const half = Math.sqrt((m.r + pad) ** 2 - across ** 2)
    if (along + half > 0 && along - half < length) met.push([along - half, along + half])
  }
  return met
}
/** What is left of `from`..`to` without the stretches in `met`. */
function without(from: number, to: number, met: readonly Span[]): Span[] {
  const left: Span[] = []
  let at = from
  for (const [a, b] of [...met].sort((p, q) => p[0] - q[0])) {
    if (a > at) left.push([at, Math.min(a, to)])
    at = Math.max(at, b)
    if (at >= to) return left
  }
  left.push([at, to])
  return left
}

/** Place the mark for a station at `at`, or null where that point is off the map. */
export function placeOwnTag(o: {
  at: readonly [number, number]
  /** The tag's size (`ownTagSize`). */
  size: { w: number; h: number }
  map: { w: number; h: number }
  /** The map's marker scale. */
  s: number
  marks: readonly Mark[]
  /** The panels standing over the map: a tag under one is not seen. */
  panels: readonly Box[]
  /** Words on the map (names, ring labels): kept clear while any place allows it. */
  words: readonly Box[]
  /** The base map's own faint lettering (grid names, zone numbers): kept clear where a near side allows it. A tag is
   *  never sent further out for it. */
  letters?: readonly Box[]
  /** How much of an opening's wedge a box covers, 0 to 1: a side or a place further out that hides none is taken
   *  before one that does. */
  onWedge?: (b: Box) => number
  /** Where a tag that had to go further out stood last time. It stays there while the place is free, so that it
   *  does not hop about as spots come and go. */
  last?: TagSpot | null
}): OwnTag | null {
  const { size, map, s, marks } = o
  const [x, y] = o.at
  if (!(x >= 0 && y >= 0 && x <= map.w && y <= map.h)) return null
  let ring = 6 * s
  for (const m of marks) {
    const d = Math.hypot(m.x - x, m.y - y)
    if (d < m.r + 1.6 * s) ring = Math.max(ring, d + m.r + 3 * s)
  }
  const outer = ring + 2.2 * s
  const own: Box = { x0: x - outer, y0: y - outer, x1: x + outer, y1: y + outer }
  const near = ring + 9 * s
  const boxAt = ({ ux, uy, reach }: TagSpot): Box => {
    const cx = x + ux * (reach + size.w / 2)
    const cy = y + uy * (reach + size.h / 2)
    return { x0: cx - size.w / 2, y0: cy - size.h / 2, x1: cx + size.w / 2, y1: cy + size.h / 2 }
  }
  /** The tag at `spot` and the room round it, or null where it does not fit. */
  const fits = (spot: TagSpot, keepOff: readonly Box[]) => {
    const box = boxAt(spot)
    if (box.x0 < 3 || box.y0 < 3 || box.x1 > map.w - 3 || box.y1 > map.h - 3) return null
    if (meet(box, own) || keepOff.some((b) => meet(box, b))) return null
    let room = 40 * s
    for (const m of marks) {
      room = Math.min(room, clearOf(box, m))
      if (room < 2 * s) return null
    }
    return { box, spot, room }
  }
  /** Whether a place covers at most this much of any wedge. */
  const light = (t: { box: Box }, most: number) => most >= 1 || !o.onWedge || o.onWedge(t.box) <= most
  const beside = (keepOff: readonly Box[], most = 1) => {
    for (const [ux, uy] of NEAR) {
      const t = fits({ ux, uy, reach: near }, keepOff)
      if (t && light(t, most)) return t
    }
    return null
  }
  /** The first near side, else further out. `most` is the most of a wedge it may cover, `steps` how far it goes. */
  const search = (keepOff: readonly Box[], most = 1, steps = Infinity): { box: Box; spot: TagSpot } | null => {
    const close = beside(keepOff, most)
    if (close) return close
    // It keeps the place it has until that hides too much, so that it does not leave at the first touch of a wedge.
    const kept = o.last && fits(o.last, keepOff)
    if (kept && light(kept, Math.max(most, MOST))) return kept
    const end = Math.min(map.w + map.h, near + (steps + 0.5) * size.h)
    for (let reach = near + size.h; reach < end; reach += size.h) {
      let best: { box: Box; spot: TagSpot; score: number } | null = null
      for (const [ux, uy] of FAR) {
        const t = fits({ ux, uy, reach }, keepOff)
        if (!t || !light(t, most)) continue
        // The fewest markers under the leader first, then the most room and the least of a wedge.
        const [cx, cy] = [(t.box.x0 + t.box.x1) / 2, (t.box.y0 + t.box.y1) / 2]
        const d = Math.hypot(cx - x, cy - y)
        const crossed = metOnLine(x, y, (cx - x) / d, (cy - y) / d, d, marks, 1.7 * s).length
        const score = t.room - crossed * 1000 * s - (o.onWedge?.(t.box) ?? 0) * 100 * s
        if (!best || score > best.score) best = { box: t.box, spot: t.spot, score }
      }
      if (best) return best
    }
    return null
  }
  /** The first near side off every wedge. The tag leaves the side it has for a better one only where that one has room to
   *  spare, so that it does not go back and forth as the globe turns. */
  const isLast = (ux: number, uy: number) => o.last?.ux === ux && o.last.uy === uy
  const offWedges = (keepOff: readonly Box[]) => {
    for (const spare of o.onWedge ? [8 * s, 0] : []) {
      for (const [ux, uy] of NEAR) {
        const t = fits({ ux, uy, reach: near }, keepOff)
        const by = isLast(ux, uy) ? 0 : spare
        if (t && t.room >= by && o.onWedge!({ x0: t.box.x0 - by, y0: t.box.y0 - by, x1: t.box.x1 + by, y1: t.box.y1 + by }) < 0.01) return t
      }
    }
    return null
  }
  /** No near side is off them all, or spots have every one: the near side that covers least of a wedge, if that is little;
   *  else a little further out, if that covers as little; else wherever on the map it covers no more than MOST, near or
   *  far, over the map's words if need be; else, with no such place, the near side that covers least.
   *  With no near side free it takes any place up to MOST: held to LITTLE there, it changed its place more often. */
  const leastOnWedges = (keepOff: readonly Box[]) => {
    const onWedge = o.onWedge
    if (!onWedge) return null
    const [best] = NEAR.flatMap(([ux, uy]) => {
      const t = fits({ ux, uy, reach: near }, keepOff)
      return t ? [{ t, on: onWedge(t.box) - (isLast(ux, uy) ? STAY : 0) }] : []
    }).sort((p, q) => p.on - q.on)
    const kept = o.last && fits(o.last, keepOff)
    if (kept && onWedge(kept.box) < 0.01) return kept
    if (best && best.on <= LITTLE) return best.t
    if (best) {
      const further = search(keepOff, LITTLE, 4)
      if (further) return further
      if (onWedge(best.t.box) <= MOST) return best.t
    }
    return search(keepOff, MOST) ?? (o.words.length ? search(o.panels, MOST) : null) ?? best?.t ?? null
  }
  const all = [...o.panels, ...o.words]
  const found = (o.letters?.length ? offWedges([...all, ...o.letters]) : null) ?? offWedges(all) ?? leastOnWedges(all) ?? (o.letters?.length ? beside([...all, ...o.letters]) : null) ?? search(all) ?? (o.words.length ? search(o.panels) : null)
  const tag = found && { box: found.box, spot: found.spot }
  // The ring and the leader stop at words too, so a name they pass stays readable: a box is a row of circles here.
  const inTheWay = [...marks]
  for (const b of o.words) {
    const r = (b.y1 - b.y0) / 2
    for (let at = b.x0 + r; at < b.x1 + r; at += r) inTheWay.push({ x: Math.min(at, b.x1 - r), y: b.y0 + r, r })
  }
  // The ring, where no marker comes within its casing: the angle a marker spans on it, by the cosine rule.
  const met: Span[] = []
  for (const m of inTheWay) {
    const d = Math.hypot(m.x - x, m.y - y)
    const r = m.r + 2.2 * s
    if (Math.abs(d - ring) >= r) continue
    const half = Math.acos(Math.max(-1, Math.min(1, (ring * ring + d * d - r * r) / (2 * ring * d || 1))))
    const mid = (Math.atan2(m.y - y, m.x - x) + 2 * Math.PI) % (2 * Math.PI)
    for (const turn of [-2 * Math.PI, 0, 2 * Math.PI]) met.push([mid - half + turn, mid + half + turn])
  }
  let leader: Span[] = []
  if (tag) {
    const [dx, dy] = [(tag.box.x0 + tag.box.x1) / 2 - x, (tag.box.y0 + tag.box.y1) / 2 - y]
    const d = Math.hypot(dx, dy)
    leader = without(ring, d, metOnLine(x, y, dx / d, dy / d, d, inTheWay, 1.7 * s))
  }
  return {
    at: o.at,
    ring,
    arcs: without(0, 2 * Math.PI, met),
    dot: marks.every((m) => Math.hypot(m.x - x, m.y - y) >= m.r + 1.6 * s),
    leader,
    tag,
  }
}

/** What another tag must keep off: the ring, the tag and the leader between them. */
export function ownTagKeep(own: OwnTag, s: number): Box[] {
  const [x, y] = own.at
  const round = (cx: number, cy: number, r: number): Box => ({ x0: cx - r, y0: cy - r, x1: cx + r, y1: cy + r })
  const keep = [round(x, y, own.ring + 2.2 * s)]
  if (!own.tag) return keep
  const { box } = own.tag
  const [dx, dy] = [(box.x0 + box.x1) / 2 - x, (box.y0 + box.y1) / 2 - y]
  for (let k = 1; k < 20; k++) keep.push(round(x + (dx * k) / 20, y + (dy * k) / 20, 2 * s))
  return [...keep, box]
}

/** Draw it: `ink` on `paper` for the ring and the leader, and the tag filled with `ink`, lettered in `paper`. */
export function drawOwnTag(
  ctx: CanvasRenderingContext2D,
  own: OwnTag,
  text: string,
  o: { s: number; k: number; ink: string; paper: string },
): void {
  const { s, k, ink, paper } = o
  const [x, y] = own.at
  ctx.save()
  ctx.globalAlpha = 1
  ctx.setLineDash([])
  // Flat ends: a rounded one would reach into the marker the line stops at.
  ctx.lineCap = 'butt'
  const cased = (width: number) => {
    ctx.strokeStyle = paper
    ctx.lineWidth = width + (width > 2 * s ? 2.2 : 1.8) * s
    ctx.stroke()
    ctx.strokeStyle = ink
    ctx.lineWidth = width
    ctx.stroke()
  }
  if (own.tag) {
    const { box } = own.tag
    const [dx, dy] = [(box.x0 + box.x1) / 2 - x, (box.y0 + box.y1) / 2 - y]
    const d = Math.hypot(dx, dy)
    ctx.beginPath()
    for (const [a, b] of own.leader) {
      ctx.moveTo(x + (dx / d) * a, y + (dy / d) * a)
      ctx.lineTo(x + (dx / d) * b, y + (dy / d) * b)
    }
    cased(1.6 * s)
  }
  ctx.beginPath()
  for (const [a, b] of own.arcs) {
    ctx.moveTo(x + own.ring * Math.cos(a), y + own.ring * Math.sin(a))
    ctx.arc(x, y, own.ring, a, b)
  }
  cased(2.2 * s)
  if (own.dot) {
    ctx.beginPath()
    ctx.arc(x, y, 1.6 * s, 0, Math.PI * 2)
    ctx.fillStyle = ink
    ctx.fill()
  }
  if (own.tag) {
    const { x0, y0, x1, y1 } = own.tag.box
    const mid = (y0 + y1) / 2
    ctx.beginPath()
    ctx.roundRect(x0, y0, x1 - x0, y1 - y0, (y1 - y0) / 2)
    ctx.fillStyle = ink
    ctx.fill()
    ctx.strokeStyle = paper
    ctx.lineWidth = 1.5 * s
    ctx.stroke()
    drawMast(ctx, x0 + 10 * k, mid - 0.5 * k, 10.5 * k, paper)
    ctx.font = ownTagFont(k)
    ctx.textAlign = 'left'
    ctx.textBaseline = 'middle'
    ctx.fillStyle = paper
    ctx.fillText(text, x0 + 17 * k, mid + 0.5)
  }
  ctx.restore()
}

/** A mast with two waves on each side, `size` tall, centred on (x, y). */
function drawMast(ctx: CanvasRenderingContext2D, x: number, y: number, size: number, ink: string): void {
  const top = y - size * 0.2
  ctx.strokeStyle = ink
  ctx.fillStyle = ink
  ctx.lineWidth = Math.max(1.2, size * 0.115)
  ctx.lineJoin = 'round'
  ctx.beginPath()
  ctx.moveTo(x - size * 0.27, y + size * 0.5)
  ctx.lineTo(x, top)
  ctx.lineTo(x + size * 0.27, y + size * 0.5)
  ctx.moveTo(x - size * 0.15, y + size * 0.2)
  ctx.lineTo(x + size * 0.15, y + size * 0.2)
  for (const r of [0.3 * size, 0.5 * size]) {
    for (const mid of [0, Math.PI]) {
      ctx.moveTo(x + r * Math.cos(mid - 0.7), top + r * Math.sin(mid - 0.7))
      ctx.arc(x, top, r, mid - 0.7, mid + 0.7)
    }
  }
  ctx.stroke()
  ctx.beginPath()
  ctx.arc(x, top, size * 0.1, 0, Math.PI * 2)
  ctx.fill()
}
