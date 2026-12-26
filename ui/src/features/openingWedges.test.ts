// @vitest-environment jsdom
// The opening wedges' own rules: how far one is drawn, what is filled, where its name stands and what its hover says.
// The names are placed here on the app's real projections at five zooms; what a browser paints is the openwedges probe's.
import { describe, expect, it } from 'vitest'
import { Vector3 } from 'three'
// The geometry the globe library builds a polygon with: the control for our own.
import ConicPolygonGeometry from 'three-conic-polygon-geometry'
import { haversineKm, gridToLatLon, type LatLon } from '../grid'
import { destinationPoint, inView, makeProjection, project, type MapView3, type Projection } from '../mapGeo'
import type { OpeningView } from '../types'
import { markerScaleFor } from '../components/MapView'
import { ownTagKeep, ownTagSize, placeOwnTag, type Box, type TagSpot } from './ownStationTag'
import { fillTriangles, mostCovered, placeWedgeTags, wedgeFills, wedgeHover, wedgeHoverAt, wedgePatches, wedgesOf, type Wedge, type WedgeTag, type WedgeView } from './openingWedges'

const opening = (over: Partial<OpeningView> = {}): OpeningView =>
  ({ band: '6m', mode: 'Sporadic-E', octant: 'S', bearingDeg: 180, maxKm: 12_000, typicalKm: 2_100, stations: 40, ...over }) as OpeningView
const EN52 = gridToLatLon('EN52')!

describe('how far a wedge is drawn', () => {
  const km = (over: Partial<OpeningView>) => wedgesOf([opening(over)])[0].km
  it('to where 8 of 10 stations are, not to the farthest', () => {
    expect(km({})).toBe(2_100)
  })
  it('never past 5,000 km, and never too short to see', () => {
    expect(km({ typicalKm: 9_000 })).toBe(5_000)
    expect(km({ typicalKm: 90, maxKm: 150 })).toBe(800)
    expect(km({ typicalKm: 790 })).toBe(800)
    expect(km({ typicalKm: 810 })).toBe(810)
  })
  it('an older station sends no typical distance: its farthest path, to the same limit', () => {
    expect(km({ typicalKm: undefined })).toBe(5_000)
    expect(km({ typicalKm: undefined, maxKm: 3_000 })).toBe(3_000)
  })
  it('says with an arrow that a path goes farther, and only then', () => {
    const farther = (over: Partial<OpeningView>) => wedgesOf([opening(over)])[0].farther
    expect(farther({})).toBe(true)
    expect(farther({ maxKm: 2_200 })).toBe(false)
    expect(farther({ typicalKm: 2_000, maxKm: 2_190 }), 'under a tenth farther').toBe(false)
    expect(farther({ typicalKm: 2_000, maxKm: 2_210 }), 'over a tenth').toBe(true)
    expect(farther({ typicalKm: 90, maxKm: 150 })).toBe(false)
  })
  it('an opening with no distance is not drawn', () => {
    expect(wedgesOf([opening({ maxKm: 0 })])).toEqual([])
    expect(wedgesOf(undefined)).toEqual([])
  })
})

describe('what is filled', () => {
  /** How many of the filled areas hold the place `km` out at `bearing`, counted on a plane round the QTH. */
  const fillsAt = (fills: { ring: [number, number][] }[], bearing: number, km: number) =>
    fills.filter(({ ring }) => {
      const flat = ring.map(([lon, lat]) => {
        const d = haversineKm({ lat: 0, lon: 0 }, { lat, lon })
        const a = Math.atan2(lon, lat)
        return [d * Math.sin(a), d * Math.cos(a)]
      })
      const [x, y] = [km * Math.sin((bearing * Math.PI) / 180), km * Math.cos((bearing * Math.PI) / 180)]
      let inside = false
      for (let i = 0, j = flat.length - 1; i < flat.length; j = i++) {
        const [[xi, yi], [xj, yj]] = [flat[i], flat[j]]
        if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside
      }
      return inside
    }).length
  // The equator, and short: there the plane is the map, near enough for a yes or no.
  const at0 = { lat: 0, lon: 0 }
  const w = (bearingDeg: number, km: number, mode = 'F2') => opening({ bearingDeg, mode, typicalKm: km, maxKm: km })

  it('two wedges of one kind that overlap are one area: no strip is filled twice', () => {
    const fills = wedgeFills(at0, wedgesOf([w(170, 2_000), w(190, 1_000)]))
    expect(fills.length).toBe(1)
    expect(fillsAt(fills, 178, 500), 'where both are').toBe(1)
    expect(fillsAt(fills, 160, 1_800), 'the long one alone').toBe(1)
    expect(fillsAt(fills, 205, 900), 'the short one alone').toBe(1)
    expect(fillsAt(fills, 205, 1_500), 'past the short one').toBe(0)
    // CONTROL: filled one by one, as they were, the strip counts twice.
    const each = [w(170, 2_000), w(190, 1_000)].flatMap((o) => wedgeFills(at0, wedgesOf([o])))
    expect(fillsAt(each, 178, 500)).toBe(2)
  })
  it('over north, apart, and of two kinds', () => {
    const north = wedgeFills(at0, wedgesOf([w(350, 2_000), w(10, 2_000)]))
    expect(north.length).toBe(1)
    expect(fillsAt(north, 0, 1_000)).toBe(1)
    expect(fillsAt(north, 180, 1_000)).toBe(0)
    expect(wedgeFills(at0, wedgesOf([w(90, 2_000), w(270, 2_000)])).length).toBe(2)
    expect(wedgeFills(at0, wedgesOf([w(90, 2_000), w(100, 2_000, 'Tropo')])).length).toBe(2)
  })
  it('all the way round the compass, with no line to the middle', () => {
    const round = wedgeFills(at0, wedgesOf([0, 45, 90, 135, 180, 225, 270, 315].map((b) => w(b, 2_000))))
    expect(round.length).toBe(1)
    for (let b = 5; b < 360; b += 10) expect(fillsAt(round, b, 1_000), `${b} degrees`).toBe(1)
    expect(Math.min(...round[0].ring.map(([lon, lat]) => haversineKm(at0, { lat, lon })))).toBeGreaterThan(1_990)
  })
})

describe("the 3-D globe's triangles", () => {
  const on = ({ lat, lon }: LatLon, r = 100) => {
    const [phi, theta] = [((90 - lat) * Math.PI) / 180, ((90 - lon) * Math.PI) / 180]
    return new Vector3(r * Math.sin(phi) * Math.cos(theta), r * Math.cos(phi), r * Math.sin(phi) * Math.sin(theta))
  }
  /** The triangles' area, and how low the lowest dips, on a globe of radius 100. */
  const measure = (points: Vector3[], index: ArrayLike<number>) => {
    let [area, low] = [0, Infinity]
    for (let i = 0; i < index.length; i += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => points[index[i + k]])
      area += b.clone().sub(a).cross(c.clone().sub(a)).length() / 2
      low = Math.min(low, a.clone().add(b).add(c).length() / 3)
    }
    return { area, low }
  }
  const whole = (km: number, deg: number) => (2 * Math.PI * 1e4 * (1 - Math.cos(km / 6371)) * deg) / 360
  const PLACES: [string, LatLon][] = [['New Zealand', { lat: -41.5, lon: 175 }], ['Fiji', { lat: -18, lon: 178 }], ['Chukotka', { lat: 66, lon: -179.5 }], ['Svalbard', { lat: 78, lon: 15 }], ['next to the Pole', { lat: 89.5, lon: 1 }], ['Antarctica', { lat: -78, lon: 166 }], ['Wisconsin', EN52]]
  for (const [name, me] of PLACES) {
    it(`${name}: they are the whole wedge, in every direction and at every length`, () => {
      for (let b = 0; b < 360; b += 15) for (const km of [800, 2_000, 5_000]) {
        const { at, index } = fillTriangles(me, [{ from: b - 22.5, to: b + 22.5, km }], 3)
        const m = measure(at.map((ll) => on(ll)), index)
        expect(Math.abs(m.area / whole(km, 45) - 1), `${b} degrees, ${km} km`).toBeLessThan(0.005)
        expect(m.low * 1.006, 'none dips to the ground').toBeGreaterThan(100)
      }
    })
  }
  it('several stretches of different length are filled without a gap or a double', () => {
    const { at, index } = fillTriangles(PLACES[0][1], [{ from: 10, to: 40, km: 1_000 }, { from: 40, to: 62, km: 3_100 }, { from: 62, to: 90, km: 2_050 }], 3)
    expect(measure(at.map((ll) => on(ll)), index).area / (whole(1_000, 30) + whole(3_100, 22) + whole(2_050, 28))).toBeCloseTo(1, 2)
  })
  it('CONTROLS: the library leaves holes near the date line, and 12-degree triangles dip into the ground', () => {
    let worst = 1
    for (let b = 0; b < 360; b += 15) {
      const g = new ConicPolygonGeometry([wedgeFills(PLACES[0][1], wedgesOf([opening({ bearingDeg: b, typicalKm: 1_500 })]))[0].ring] as never, 0, 100, false, true, false, 3)
      const p = g.attributes.position
      worst = Math.min(worst, measure(Array.from({ length: p.count }, (_, i) => new Vector3(p.getX(i), p.getY(i), p.getZ(i))), g.index!.array).area / whole(1_500, 45))
    }
    expect(worst).toBeLessThan(0.99)
    const { at, index } = fillTriangles(EN52, [{ from: 0, to: 45, km: 5_000 }], 12)
    expect(measure(at.map((ll) => on(ll)), index).low * 1.006).toBeLessThan(100)
  })
})

const [W, H] = [900, 560]
function viewOf(kind: Projection, me: LatLon, v: MapView3, [w, h] = [W, H]): WedgeView {
  const proj = makeProjection(kind, me, w, h, v)
  const at = (ll: LatLon) => (inView(kind, proj, ll) ? project(proj, ll) : null)
  return {
    w,
    h,
    at,
    under: (x, y) => {
      const p = proj.invert?.([x, y])
      if (!p || !Number.isFinite(p[0]) || !(Math.abs(p[1]) <= 90)) return null
      const back = at({ lat: p[1], lon: p[0] })
      return back && Math.hypot(back[0] - x, back[1] - y) < 1 ? { lat: p[1], lon: p[0] } : null
    },
  }
}
const size = ({ label }: { label: string }) => ({ w: 7 * label.length + 18, h: 21 })
const none = { size, s: 1, panels: [], keep: [], marks: [], words: [] }
const meet = (a: Box, b: Box) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1

describe('where the names stand', () => {
  const wedges = wedgesOf([
    opening({ typicalKm: 5_000 }),
    opening({ band: '10m', bearingDeg: 200, mode: 'F2', typicalKm: 4_000 }),
    opening({ band: '20m', bearingDeg: 45, mode: 'Unknown', typicalKm: 4_500 }),
    opening({ band: '2m', bearingDeg: 300, mode: 'Tropo', typicalKm: 900, maxKm: 950 }),
  ])
  const QTHS = { EN52, Alaska: gridToLatLon('BP51')!, 'New Zealand': gridToLatLon('RE66')!, Europe: gridToLatLon('JO62')! }
  for (const kind of ['world', 'globe', 'aeqd'] as const) {
    for (const [name, me] of Object.entries(QTHS)) {
      it(`${kind}, ${name}: each wedge in view has its name inside the map, on no other, at five zooms and panned`, () => {
        let shown = 0
        for (const zoom of [1, 2, 4, 8, 16]) {
          for (const [panX, panY] of [[0, 0], [W * 0.45, 0], [-W * 0.45, H * 0.4], [0, -H * 0.45], [W * 3, H * 2]]) {
            const view = viewOf(kind, me, { zoom, rotate: null, panX, panY })
            const tags = placeWedgeTags(me, wedges, view, none)
            /** Whether any of a wedge is on the screen, found by looking at the ground under a fine net of points. */
            const inSight = (i: number) => {
              for (let x = 5; x < W; x += 10) for (let y = 5; y < H; y += 10) if (wedgeHoverAt(me, [{ ...tags[i], box: null }], view, x, y, 'metric')) return true
              return false
            }
            tags.forEach(({ box }, i) => {
              const where = `${wedges[i].label} at zoom ${zoom}, pan ${panX},${panY}`
              if (!box) return expect(inSight(i), `${where}: in sight and not named`).toBe(false)
              shown++
              expect(box.x0 >= 0 && box.y0 >= 0 && box.x1 <= W && box.y1 <= H, `${where}: inside the map`).toBe(true)
              for (const other of tags.slice(i + 1)) if (other.box) expect(meet(box, other.box), `${where}: on ${other.wedge.label}`).toBe(false)
            })
          }
        }
        expect(shown, 'CONTROL: names were placed').toBeGreaterThan(20)
      })
    }
  }

  it('zoomed deep into a wedge, with neither its edges nor its middle line in sight, it is still named', () => {
    const inside = destinationPoint(EN52, 173, 2_130)
    const [x, y] = viewOf('world', EN52, { zoom: 200, rotate: null, panX: 0, panY: 0 }).at(inside)!
    const view = viewOf('world', EN52, { zoom: 200, rotate: null, panX: W / 2 - x, panY: H / 2 - y })
    expect(view.at(inside)![0], 'CONTROL: the place is mid screen').toBeCloseTo(W / 2, 3)
    expect(placeWedgeTags(EN52, wedges, view, none).map((g) => g.box != null)).toEqual([true, false, false, false])
  })
  it('a wedge out of view has no name and no arrow', () => {
    const view = viewOf('world', EN52, { zoom: 12, rotate: null, panX: W * 6, panY: 0 })
    for (const tag of placeWedgeTags(EN52, wedges, view, none)) expect([tag.box, tag.arrow]).toEqual([null, null])
  })
  it('keeps off the panels and your own station', () => {
    const view = viewOf('world', EN52, { zoom: 1, rotate: null, panX: 0, panY: 0 })
    const free = placeWedgeTags(EN52, wedges, view, none)[0].box!
    for (const over of [{ panels: [free] }, { keep: [free] }, { words: [free] }, { marks: [{ x: (free.x0 + free.x1) / 2, y: free.y0 + 7, r: 6 }] }]) {
      const box = placeWedgeTags(EN52, wedges, view, { ...none, ...over })[0].box!
      expect(meet(box, free) && !('marks' in over), Object.keys(over)[0]).toBe(false)
      expect(box).not.toEqual(free)
    }
  })
  it('with no room on its wedge a name stands beside it, joined to it by a line', () => {
    const view = viewOf('world', EN52, { zoom: 1, rotate: null, panX: 0, panY: 0 })
    const tropo = [wedges[3]]
    expect(placeWedgeTags(EN52, tropo, view, none)[0].from, 'CONTROL: with room, no line').toBeNull()
    const [x, y] = view.at(EN52)!
    const [tag] = placeWedgeTags(EN52, tropo, view, { ...none, keep: [{ x0: x - 60, y0: y - 60, x1: x + 60, y1: y + 60 }] })
    expect(tag.box!.y1 <= y - 60 || tag.box!.y0 >= y + 60 || tag.box!.x1 <= x - 60 || tag.box!.x0 >= x + 60).toBe(true)
    expect(haversineKm(EN52, view.under(...tag.from!)!), 'the line ends on the wedge').toBeLessThan(1_300)
  })
  it('the arrow stands on the far edge and points away from home', () => {
    const view = viewOf('aeqd', EN52, { zoom: 1, rotate: null, panX: 0, panY: 0 })
    const [south] = placeWedgeTags(EN52, wedges, view, none)
    expect(south.arrow!.uy, 'down, on a map centred on home').toBeGreaterThan(0.99)
    expect(south.arrow!.y).toBeGreaterThan(H / 2)
  })
})

describe('a name leaves its wedge in sight', () => {
  const HOME: MapView3 = { zoom: 1, rotate: null, panX: 0, panY: 0 }
  /** As wide as a browser letters them. */
  const tagSize = (s: number) => ({ label }: Wedge) => ({ w: (9.5 * label.indexOf(' ') + 7 * (label.length - label.indexOf(' ')) + 18) * s, h: 21 * s })
  /** The callsign tag and the names, placed as the maps place them. */
  const place = (view: WedgeView, wedges: Wedge[], s: number, was?: { own: TagSpot | null; tags: WedgeTag[] }, marks: { x: number; y: number; r: number }[] = [], panels: Box[] = [], me = EN52) => {
    const at = view.at(me)
    const own = at && placeOwnTag({ at, size: ownTagSize(48 * s, s), map: view, s, marks, panels, words: [], onWedge: wedges.length ? mostCovered(wedgePatches(me, wedges, view, panels)) : undefined, last: was?.own })
    const tags = placeWedgeTags(me, wedges, view, { ...none, size: tagSize(s), s, marks, panels, keep: own ? ownTagKeep(own, s) : [], last: was?.tags })
    return { own: own?.tag?.spot ?? null, ownBox: own?.tag?.box ?? null, tags }
  }
  /** The share of a wedge's fill under any of the boxes, counted point by point. */
  const covered = (view: WedgeView, wedge: Wedge, boxes: Box[], me = EN52) => {
    let [all, under] = [0, 0]
    const bare = [{ wedge, box: null, from: null, arrow: null, place: '' }]
    for (let x = 0.5; x < view.w; x += 2) for (let y = 0.5; y < view.h; y += 2) {
      if (!wedgeHoverAt(me, bare, view, x, y, 'metric')) continue
      all++
      if (boxes.some((b) => x > b.x0 && x < b.x1 && y > b.y0 && y < b.y1)) under++
    }
    return all ? under / all : 0
  }
  // The maps' own canvases in a window of 1920x1080 and of 1366x768.
  for (const [name, w, h] of [['1920x1080', 1011, 637], ['1366x768', 956, 319]] as const) for (const kind of ['world', 'globe', 'aeqd'] as const) {
    it(`${name} ${kind}: at most a quarter of it is under tags, in 8 directions and 4 lengths, with an arrow and without`, () => {
      const view = viewOf(kind, EN52, HOME, [w, h])
      const s = markerScaleFor(w, h)
      const over: string[] = []
      for (const km of [800, 1_500, 2_400, 5_000]) for (let bearingDeg = 0; bearingDeg < 360; bearingDeg += 45) for (const maxKm of [km, 12_000]) {
        const wedges = wedgesOf([opening({ bearingDeg, typicalKm: km, maxKm })])
        const { ownBox, tags } = place(view, wedges, s)
        const share = covered(view, wedges[0], [tags[0].box!, ownBox!])
        if (share > 0.25) over.push(`${bearingDeg} degrees, ${km} km, farthest ${maxKm}: ${(100 * share).toFixed(0)} %`)
      }
      expect(over).toEqual([])
    }, 60_000)
  }

  const five = wedgesOf([
    opening({ bearingDeg: 170, typicalKm: 2_400 }), opening({ band: '10m', mode: 'F2', octant: 'SW', bearingDeg: 215, typicalKm: 4_300 }),
    opening({ band: '12m', mode: 'F2', octant: 'W', bearingDeg: 260, typicalKm: 3_000, maxKm: 3_100 }), opening({ band: '20m', mode: 'Unknown', octant: 'NE', bearingDeg: 50, typicalKm: 4_600 }),
    opening({ band: '2m', mode: 'Tropo', octant: 'NW', bearingDeg: 320, typicalKm: 900, maxKm: 950 }),
  ])
  /** Spots round the station: `seed` picks which. */
  const spots = (view: WedgeView, seed: number) => Array.from({ length: 40 }, (_, i) => {
    const p = view.at(destinationPoint(EN52, ((i + seed) * 137) % 360, 300 + (((i + seed) * 331) % 4_500)))
    return p ? [{ x: p[0], y: p[1], r: 6 }] : []
  }).flat()
  const mid = (b: Box) => [(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2]
  const moved = (a: Box | null, b: Box | null) => (a && b ? Math.hypot(mid(a)[0] - mid(b)[0], mid(a)[1] - mid(b)[1]) : 0)

  it('as the globe turns slowly, a name or the callsign tag seldom changes its place', () => {
    /** How often each jumps while the globe turns 60 degrees by halves. */
    const turned = (way: number, wedges: Wedge[], n: number) => {
      let was: ReturnType<typeof place> | undefined
      const jumps: string[] = []
      for (let turn = 0; turn <= 60; turn += 0.5) {
        const view = viewOf('globe', EN52, { ...HOME, rotate: [-EN52.lon + way * turn, -EN52.lat] }, [1011, 637])
        const now = place(view, wedges, 1.14, was, spots(view, 0).slice(0, n))
        now.tags.forEach((g, i) => { if (was && moved(g.box, was.tags[i].box) > 10) jumps.push(g.wedge.label) })
        if (was && moved(now.ownBox, was.ownBox) > 10) jumps.push('callsign')
        was = now
      }
      return { names: jumps.filter((j) => j !== 'callsign').length, own: jumps.filter((j) => j === 'callsign').length }
    }
    // Chosen anew each frame, as they were, the names jumped 4 times one way and 9 the other with no spot on the map.
    for (const way of [1, -1]) {
      const bare = turned(way, five, 0)
      expect(bare.names, 'names, no spots').toBeLessThanOrEqual(2)
      expect(bare.own, 'callsign, no spots').toBeLessThanOrEqual(1)
      // Among spots it was 7 and 22; the callsign tag gives way to them as often as it does with no wedge.
      const among = turned(way, five, 40)
      expect(among.names, 'names, 40 spots').toBeLessThanOrEqual(8)
      expect(among.own, 'callsign, 40 spots').toBeLessThanOrEqual(turned(way, [], 40).own)
    }
  }, 60_000)
  // Spots take every side beside the station: the callsign tag used to go further out with no eye to the wedges.
  for (const [name, me] of Object.entries({ EN52, Fiji: gridToLatLon('RH91')!, 'Cape Town': gridToLatLon('JF96')!, Tromso: gridToLatLon('JP99')! })) {
    it(`${name}: with 15, 60 or 150 spots all round, the callsign tag hides no more than a quarter of a wedge`, () => {
      const over: string[] = []
      let out = 0
      for (const n of [15, 60, 150]) for (const kind of ['world', 'globe', 'aeqd'] as const) for (const zoom of [1, 1.75]) for (const [w, h] of [[1011, 637], [956, 319]] as const) {
        const view = viewOf(kind, me, { ...HOME, zoom }, [w, h])
        // Zoomed in, a flat map no longer shows the far north.
        const at = view.at(me)!
        if (at[1] < 20) continue
        const s = markerScaleFor(w, h)
        const marks = Array.from({ length: n }, (_, i) => view.at(destinationPoint(me, (i * 137) % 360, 300 + ((i * 331) % 4_500)))).flatMap((p) => (p ? [{ x: p[0], y: p[1], r: 6 * s }] : []))
        let was: ReturnType<typeof place> | undefined
        for (const km of [800, 1_500, 2_400, 5_000]) for (let bearingDeg = 0; bearingDeg < 360; bearingDeg += 45) {
          const wedges = wedgesOf([opening({ bearingDeg, typicalKm: km })])
          // Placed new, and from where it stood for the opening before.
          for (const last of [undefined, was]) {
            const now = place(view, wedges, s, last, marks, [], me)
            was = now
            const where = `${kind} ${w} zoom ${zoom}, ${n} spots, ${km} km at ${bearingDeg}${last ? ', kept' : ''}`
            if (!now.ownBox) { over.push(`${where}: no tag`); continue }
            if (now.own!.reach > 45) out++
            // The quick count first; every pixel only where that is near the limit.
            if (mostCovered(wedgePatches(me, wedges, view, []))(now.ownBox) < 0.12) continue
            const share = covered(view, wedges[0], [now.ownBox], me)
            if (share > 0.25) over.push(`${where}: ${(100 * share).toFixed(0)} %`)
          }
        }
      }
      expect(out, 'CONTROL: it had to go further out').toBeGreaterThan(100)
      expect(over).toEqual([])
    }, 120_000)
  }
  it('on a still map a name moves only for a spot on it, or a better place with room to spare', () => {
    const view = viewOf('world', EN52, HOME, [1011, 637])
    let was = place(view, five, 1.14, undefined, spots(view, 0))
    let [forced, kept] = [0, 0]
    for (let seed = 1; seed < 60; seed++) {
      const marks = spots(view, seed)
      const now = place(view, five, 1.14, was, marks)
      const again = place(view, five, 1.14, now, marks)
      expect(again.tags.map((g) => g.box), 'the same spots, the same places').toEqual(now.tags.map((g) => g.box))
      expect(again.ownBox).toEqual(now.ownBox)
      now.tags.forEach((g, i) => (moved(g.box, was.tags[i].box) > 1 ? forced++ : kept++))
      was = now
    }
    expect(kept).toBeGreaterThan(4 * forced)
  })
  it('five openings at once: no wedge has more than a quarter of it under all the tags together', () => {
    for (const [w, h] of [[1011, 637], [956, 319]] as const) for (const kind of ['world', 'globe', 'aeqd'] as const) {
      const view = viewOf(kind, EN52, HOME, [w, h])
      const { ownBox, tags } = place(view, five, markerScaleFor(w, h))
      const all = [...tags.map((g) => g.box!), ownBox!]
      for (const g of tags) expect(covered(view, g.wedge, all), `${w}x${h} ${kind}: ${g.wedge.label}`).toBeLessThanOrEqual(0.25)
      all.forEach((a, i) => all.slice(i + 1).forEach((b) => expect(meet(a, b)).toBe(false)))
    }
  }, 60_000)
  it('no tag stands on an arrow', () => {
    for (const kind of ['world', 'globe', 'aeqd'] as const) for (let bearingDeg = 0; bearingDeg < 360; bearingDeg += 15) {
      const { tags: [{ box, arrow }] } = place(viewOf(kind, EN52, HOME, [1011, 637]), wedgesOf([opening({ bearingDeg })]), 1.14)
      if (!arrow) continue
      for (const k of [0, 4, 9]) {
        const [x, y] = [arrow.x + arrow.ux * k, arrow.y + arrow.uy * k]
        expect(x > box!.x0 && x < box!.x1 && y > box!.y0 && y < box!.y1, `${kind} ${bearingDeg}`).toBe(false)
      }
    }
  })
  it('nor on the arrow of another wedge, one that ends just short of it', () => {
    for (const kind of ['world', 'globe', 'aeqd'] as const) for (let bearingDeg = 0; bearingDeg < 360; bearingDeg += 45) {
      const wedges = wedgesOf([opening({ bearingDeg, typicalKm: 2_000, maxKm: 2_000 }), opening({ band: '10m', mode: 'F2', bearingDeg, typicalKm: 2_600 })])
      const { tags } = place(viewOf(kind, EN52, HOME, [1011, 637]), wedges, 1.14)
      const { x, y, ux, uy } = tags[1].arrow!
      for (const { box } of tags) for (const k of [0, 4, 9]) expect(x + ux * k > box!.x0 && x + ux * k < box!.x1 && y + uy * k > box!.y0 && y + uy * k < box!.y1, `${kind} ${bearingDeg}`).toBe(false)
    }
  })
  it('with no room past the far edge, a name goes beside its wedge and not on it', () => {
    const view = viewOf('globe', EN52, HOME, [1011, 637])
    const wedges = wedgesOf([opening({ bearingDeg: 180, typicalKm: 1_500 })])
    const [x, y] = view.at(destinationPoint(EN52, 180, 1_500))!
    const { ownBox, tags: [{ box, from }] } = place(view, wedges, 1.14, undefined, [], [{ x0: x - 200, y0: y + 2, x1: x + 200, y1: y + 140 }])
    expect(covered(view, wedges[0], [box!, ownBox!])).toBeLessThanOrEqual(0.25)
    expect(from, 'joined by a line').not.toBeNull()
  })
  it('the callsign tag takes a side off the wedge, and is above where there is none', () => {
    const view = viewOf('world', EN52, HOME, [1011, 637])
    const y = view.at(EN52)![1]
    expect(place(view, [], 1.14).ownBox!.y1).toBeLessThan(y)
    for (let bearingDeg = 0; bearingDeg < 360; bearingDeg += 45) {
      const wedges = wedgesOf([opening({ bearingDeg, typicalKm: 5_000 })])
      expect(covered(view, wedges[0], [place(view, wedges, 1.14).ownBox!]), `${bearingDeg}`).toBe(0)
    }
    // A panel over the top of the map, down to just above the station, as the note on an empty map is: only the sides below
    // are left near by, and all of those lie on a wedge to the south.
    const low = viewOf('world', EN52, HOME, [956, 319])
    const [x, top] = low.at(EN52)!
    const south = wedgesOf([opening({ bearingDeg: 180, typicalKm: 1_500 })])
    const panels = [{ x0: x - 240, y0: 0, x1: x + 240, y1: top - 7 }]
    // With no place to keep, and after a shorter opening, for which it stood on a near side.
    const before = place(low, wedgesOf([opening({ bearingDeg: 180, typicalKm: 800 })]), 1, undefined, [], panels)
    for (const was of [undefined, before]) {
      const { ownBox, tags } = place(low, south, 1, was, [], panels)
      expect(covered(low, south[0], [ownBox!, tags[0].box!]), 'under a panel').toBeLessThanOrEqual(0.15)
      expect(meet(ownBox!, panels[0])).toBe(false)
    }
    // CONTROL: where it stands with no wedge to mind, it would be on this one.
    expect(covered(view, wedgesOf([opening({ bearingDeg: 0, typicalKm: 5_000 })])[0], [place(view, [], 1.14).ownBox!])).toBeGreaterThan(0)
  })
})

describe('the hover', () => {
  it('band, kind, direction, stations, and both distances in the operator’s units', () => {
    const [w] = wedgesOf([opening()])
    expect(wedgeHover(w, 'metric')).toBe('6m Sporadic-E · S (180°) · 40 stations\n8 of 10 stations are within 2100 km, the farthest is at 12000 km')
    expect(wedgeHover(w, 'imperial')).toContain('1305 mi')
  })
  it('a kind that cannot be told reads as open, and says why', () => {
    const [w] = wedgesOf([opening({ band: '20m', mode: 'Unknown', stations: 1 })])
    expect(w.label).toBe('20m open')
    expect(wedgeHover(w, 'metric')).toContain('1 station\n')
    expect(wedgeHover(w, 'metric')).toContain('Nexus cannot tell which kind of opening this is')
  })
  it('says so when it is drawn longer than its stations reach, and only then', () => {
    const words = (over: Partial<OpeningView>, units: 'metric' | 'imperial' = 'metric') => wedgeHover(wedgesOf([opening({ mode: 'Tropo', ...over })])[0], units)
    expect(words({ typicalKm: 200, maxKm: 260 })).toContain('\nDrawn to 800 km so that it can be seen')
    expect(words({ typicalKm: 200, maxKm: 260 }, 'imperial')).toContain('\nDrawn to 497 mi so that it can be seen')
    expect(words({ typicalKm: undefined, maxKm: 260 }), 'an older station').toContain('Drawn to 800 km')
    expect(words({ typicalKm: 800, maxKm: 900 })).not.toContain('Drawn')
    expect(words({ typicalKm: 9_000 }), 'one drawn shorter').not.toContain('Drawn')
  })
  it('from an older station, the farthest alone', () => {
    const [w] = wedgesOf([opening({ typicalKm: undefined })])
    expect(wedgeHover(w, 'metric').split('\n')[1]).toBe('The farthest station is at 12000 km')
  })
})

describe('a band that is only listed as open', () => {
  const listed = (over: Partial<OpeningView>) => wedgesOf([opening({ standing: 'unknown', ...over })])[0]
  it('is named active, not as an opening, and the hover says what is known', () => {
    expect(listed({}).label).toBe('6m active')
    expect(listed({ mode: 'Unknown' }).label).toBe('6m active')
    const hover = wedgeHover(listed({ mode: 'Unknown' }), 'metric').split('\n')
    expect(hover[2]).toBe('Active; whether it is more than usual is not known')
    expect(hover).toHaveLength(3)
    expect(wedgeHover(listed({ standing: 'usual' }), 'metric')).toContain('Active, no more than usual')
  })
  it('that has gone quiet has only its name, and the hover says so', () => {
    expect(listed({ standing: 'quiet' }).label).toBe('6m')
    expect(wedgeHover(listed({ standing: 'quiet' }), 'metric')).toContain('Too little heard in the last ten minutes; it may have closed')
  })
  it('CONTROL: an opening keeps its kind, and has no such words', () => {
    expect(listed({ standing: null }).label).toBe('6m Sporadic-E')
    expect(wedgeHover(listed({ standing: null }), 'metric')).not.toContain('usual')
  })
})
