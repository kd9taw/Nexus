import { describe, it, expect } from 'vitest'
import type { MufStation } from '../../types'
import { REACH_BANDS, REACH_BEARINGS, destination, hopKm, longestHopKm, obliquity, reachFrom, reachSounders, reachVerdict, closedByModel, ringLines, ringsToDraw, parkBands, virtualHeightKm } from './reach'
import { gcKm } from './mufContours'

const EN52 = { lat: 42.5, lon: -89 }
/** A sounder `km` from EN52 along a bearing. */
const sounder = (bearing: number, km: number, fof2: number, muf: number, ageSecs = 300): MufStation => ({ ...destination(EN52.lat, EN52.lon, bearing, km), fof2Mhz: fof2, mufMhz: muf, ageSecs, confidence: 90 })
/** A daytime ionosphere all round: foF2 8 MHz, MUF(3000) 24 MHz. */
const DAY = [0, 90, 180, 270].map((b) => sounder(b, 800, 8, 24))

describe('one hop off a layer', () => {
  it('the obliquity factor grows with the hop and is the textbook figure at 3000 km', () => {
    expect(obliquity(0, 300)).toBe(1)
    expect(obliquity(1000, 300)).toBeLessThan(obliquity(2000, 300))
    // M(3000)F2 is about 3 for a layer near 300 km.
    expect(obliquity(3000, 300)).toBeGreaterThan(2.8)
    expect(obliquity(3000, 300)).toBeLessThan(3.4)
  })

  it('the virtual height is the one the sounder’s own MUF(3000) follows from, held to an F2 height', () => {
    const h = virtualHeightKm(8, 24)
    expect(obliquity(3000, h)).toBeCloseTo(3, 3)
    expect(virtualHeightKm(8, 100)).toBe(200)
    expect(virtualHeightKm(8, 9)).toBe(500)
    expect(virtualHeightKm(0, 24)).toBe(300)
  })

  it('a band at or under foF2 has no skip zone; above it the hole grows with the band; above what the layer returns there is no hop', () => {
    const h = virtualHeightKm(8, 24)
    expect(hopKm(7.0, 8, h)).toEqual({ skipKm: 0, outerKm: longestHopKm(h) })
    const s20 = hopKm(14.0, 8, h)!
    const s15 = hopKm(21.0, 8, h)!
    expect(s20.skipKm).toBeGreaterThan(500)
    expect(s15.skipKm).toBeGreaterThan(s20.skipKm)
    expect(s15.skipKm).toBeLessThan(s15.outerKm)
    // The hop at the edge of the hole returns exactly the band.
    expect(8 * obliquity(s20.skipKm, h)).toBeCloseTo(14.0, 2)
    expect(hopKm(50, 8, h)).toBeNull()
    expect(hopKm(14, 0, h)).toBeNull()
  })

  it('the longest hop leaves the ground at the lowest take-off angle, a few thousand km out', () => {
    expect(longestHopKm(300)).toBeGreaterThan(2800)
    expect(longestHopKm(300)).toBeLessThan(4000)
    expect(longestHopKm(400)).toBeGreaterThan(longestHopKm(250))
  })
})

describe('the rings round the grid', () => {
  it('one ring per HF band, lowest first, read at every bearing', () => {
    const rings = reachFrom(DAY, EN52.lat, EN52.lon)
    expect(rings.map((r) => r.band)).toEqual(REACH_BANDS.map((b) => b.band))
    for (const r of rings) expect(r.edges).toHaveLength(REACH_BEARINGS)
  })

  it('by day 40 m has no hole, 20 m has one of several hundred km, and 10 m does not come back', () => {
    const by = Object.fromEntries(reachFrom(DAY, EN52.lat, EN52.lon).map((r) => [r.band, r]))
    expect(by['40m'].skipKm).toBe(0)
    expect(by['40m'].open).toBe(REACH_BEARINGS)
    expect(by['20m'].skipKm!).toBeGreaterThan(500)
    expect(by['20m'].skipKm!).toBeLessThan(2000)
    expect(by['20m'].outerKm!).toBeGreaterThan(by['20m'].skipKm!)
    expect(by['10m'].open).toBe(0)
    expect(by['10m'].skipKm).toBeNull()
  })

  it('the ring follows the ionosphere: a weaker layer to the north pushes the hole out that way', () => {
    const lopsided = [sounder(0, 800, 4, 12), sounder(180, 800, 9, 27), sounder(90, 800, 7, 21), sounder(270, 800, 7, 21)]
    const r20 = reachFrom(lopsided, EN52.lat, EN52.lon).find((r) => r.band === '20m')!
    const north = r20.edges[0].hop
    const south = r20.edges[REACH_BEARINGS / 2].hop!
    // North: either no hop at all, or a much longer skip than to the south.
    expect(north === null || north.skipKm > south.skipKm + 300).toBe(true)
  })

  it('only measured sounders are read: none with a foF2 and a MUF under an hour old, no rings; out of reach of a bearing, no edge', () => {
    expect(reachFrom([], EN52.lat, EN52.lon)).toEqual([])
    expect(reachFrom([sounder(0, 500, 8, 24, 7200)], EN52.lat, EN52.lon)).toEqual([])
    expect(reachSounders([{ lat: 40, lon: -90, fof2Mhz: null, mufMhz: 20, ageSecs: 10, confidence: 1 }])).toEqual([])
    // One sounder 3000 km to the east: the bearings whose hops reflect out of its reach have no edge.
    const far = reachFrom([sounder(90, 3000, 8, 24)], EN52.lat, EN52.lon).find((r) => r.band === '20m')!
    expect(far.edges[REACH_BEARINGS / 4].hop).not.toBeNull()
    expect(far.edges[(3 * REACH_BEARINGS) / 4].hop).toBeNull()
  })

  it('destination is the inverse of distance', () => {
    const p = destination(EN52.lat, EN52.lon, 60, 1200)
    expect(gcKm(EN52.lat, EN52.lon, p.lat, p.lon)).toBeCloseTo(1200, 0)
  })
})

describe('can I hear them', () => {
  const r20 = reachFrom(DAY, EN52.lat, EN52.lon).find((r) => r.band === '20m')!
  const r40 = reachFrom(DAY, EN52.lat, EN52.lon).find((r) => r.band === '40m')!
  const r10 = reachFrom(DAY, EN52.lat, EN52.lon).find((r) => r.band === '10m')!

  it('a station two states away is in the 20 m skip zone and in reach on 40 m', () => {
    expect(reachVerdict(r20, 125, 200)).toBe('skip')
    expect(reachVerdict(r40, 125, 200)).toBe('reach')
  })

  it('in reach between the edges, past the first hop beyond the outer one', () => {
    expect(reachVerdict(r20, (r20.skipKm! + r20.outerKm!) / 2, 90)).toBe('reach')
    expect(reachVerdict(r20, r20.outerKm! + 2000, 90)).toBe('far')
  })

  it('no path on a band that does not come back, and unknown with no ring to read', () => {
    expect(reachVerdict(r10, 1500, 90)).toBe('none')
    expect(reachVerdict(undefined, 1500, 90)).toBe('unknown')
  })
})

describe('what a map draws', () => {
  const rings = reachFrom(DAY, EN52.lat, EN52.lon)
  it('the three highest bands that come back, highest first; the focused band alone when one is focused', () => {
    expect(ringsToDraw(rings).map((r) => r.band)).toEqual(['15m', '17m', '20m'])
    expect(ringsToDraw(rings, '80m').map((r) => r.band)).toEqual(['80m'])
    // A focused band with no first hop draws nothing of its own: the default three stand.
    expect(ringsToDraw(rings, '10m').map((r) => r.band)).toEqual(['15m', '17m', '20m'])
  })

  it('a band the band model calls closed has no ring on the map, as it has no bar in the box: the next bands down stand in', () => {
    expect(ringsToDraw(rings, null, 3, new Set(['15m', '17m'])).map((r) => r.band)).toEqual(['20m', '30m', '40m'])
    // Focused on a closed band: nothing of its own, the open three stand.
    expect(ringsToDraw(rings, '15m', 3, new Set(['15m'])).map((r) => r.band)).toEqual(['17m', '20m', '30m'])
    const prop = { source: 'live', advisory: { bands: [{ band: '20m', tier: 'Quiet', modeled: 'Closed' }, { band: '40m', tier: 'Quiet', modeled: 'Open' }, { band: '15m', tier: 'Active', modeled: 'Closed' }] } }
    // Heard on 15 m: activity proves it open, whatever the model says.
    expect([...closedByModel(prop as never)]).toEqual(['20m'])
    expect([...closedByModel(null)]).toEqual([])
    expect([...closedByModel({ source: 'live' } as never)]).toEqual([])
    expect([...closedByModel({ ...prop, source: 'offline' } as never)]).toEqual([])
  })

  // The park boards drew the three HIGHEST bands (10, 12, 15 m: the DX chaser's), never 40 or 20 m where the
  // activators are. They draw the bands the activators on the air are on, most activators first, then 40 m and
  // 20 m (the park bands), each only while it comes back and the band model does not call it closed.
  it('a park board draws the bands the activators are on, then 40 m and 20 m; never the highest three by default', () => {
    const spots = [14.244, 14.062, 7.032, 14.3, 21.3, 146.52].map((freqMhz) => ({ freqMhz }))
    expect(parkBands(spots)).toEqual(['20m', '40m', '15m'])
    expect(parkBands([])).toEqual(['40m', '20m'])
    expect(ringsToDraw(rings, null, 3, new Set(), parkBands([])).map((r) => r.band)).toEqual(['40m', '20m'])
    expect(ringsToDraw(rings, null, 3, new Set(), parkBands(spots)).map((r) => r.band)).toEqual(['20m', '40m', '15m'])
    // A band the model calls closed, or one that does not come back (10 m here), is passed over.
    expect(ringsToDraw(rings, null, 3, new Set(['20m']), parkBands(spots)).map((r) => r.band)).toEqual(['40m', '15m'])
    expect(ringsToDraw(rings, null, 3, new Set(), parkBands([{ freqMhz: 28.4 }])).map((r) => r.band)).toEqual(['40m', '20m'])
    // The focused band still wins.
    expect(ringsToDraw(rings, '80m', 3, new Set(), parkBands(spots)).map((r) => r.band)).toEqual(['80m'])
  })

  it('a ring is a closed outer line, and a closed skip line only where there is a skip zone', () => {
    const r20 = rings.find((r) => r.band === '20m')!
    const l20 = ringLines(r20, EN52.lat, EN52.lon)
    expect(l20.outer).toHaveLength(1)
    expect(l20.outer[0]).toHaveLength(REACH_BEARINGS + 1)
    expect(l20.outer[0][0]).toEqual(l20.outer[0][REACH_BEARINGS])
    expect(l20.skip).toHaveLength(1)
    // Every point of the skip line is inside the outer line.
    for (const [la, lo] of l20.skip[0]) expect(gcKm(EN52.lat, EN52.lon, la, lo)).toBeLessThan(r20.outerKm!)
    expect(ringLines(rings.find((r) => r.band === '40m')!, EN52.lat, EN52.lon).skip).toEqual([])
  })

  it('a ring breaks where a bearing has no hop, and never joins across the gap', () => {
    const one = reachFrom([sounder(90, 3000, 8, 24)], EN52.lat, EN52.lon).find((r) => r.band === '20m')!
    const lines = ringLines(one, EN52.lat, EN52.lon)
    const drawn = lines.outer.reduce((n, l) => n + l.length, 0)
    expect(drawn).toBeLessThanOrEqual(one.open)
    for (const l of lines.outer) expect(l[0]).not.toEqual(l[l.length - 1])
  })
})
