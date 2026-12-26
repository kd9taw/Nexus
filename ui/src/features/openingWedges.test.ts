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
import type { Box } from './ownStationTag'
import { WEDGE_MIN_KM, fillTriangles, placeWedgeTags, wedgeFills, wedgeHover, wedgeHoverAt, wedgesOf, type WedgeView } from './openingWedges'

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
    expect(km({ typicalKm: 90, maxKm: 150 })).toBe(WEDGE_MIN_KM)
  })
  it('an older station sends no typical distance: its farthest path, to the same limit', () => {
    expect(km({ typicalKm: undefined })).toBe(5_000)
    expect(km({ typicalKm: undefined, maxKm: 3_000 })).toBe(3_000)
  })
  it('says with an arrow that a path goes farther, and only then', () => {
    const farther = (over: Partial<OpeningView>) => wedgesOf([opening(over)])[0].farther
    expect(farther({})).toBe(true)
    expect(farther({ maxKm: 2_200 })).toBe(false)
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
function viewOf(kind: Projection, me: LatLon, v: MapView3): WedgeView {
  const proj = makeProjection(kind, me, W, H, v)
  const at = (ll: LatLon) => (inView(kind, proj, ll) ? project(proj, ll) : null)
  return {
    w: W,
    h: H,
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
  it('CONTROL: an opening keeps its kind, and has no such words', () => {
    expect(listed({ standing: null }).label).toBe('6m Sporadic-E')
    expect(wedgeHover(listed({ standing: null }), 'metric')).not.toContain('usual')
  })
})
