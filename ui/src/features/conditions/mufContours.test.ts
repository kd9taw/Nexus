// MUF bands: a field only from measured, recent sounders; rings where the field crosses each band's edge; the
// figure at the QTH from the same field.
import { describe, expect, it } from 'vitest'
import type { MufStation } from '../../types'
import { MAX_REACH_KM, MUF_BANDS, fieldAt, gcKm, mufAt, mufRings, usableStations } from './mufContours'

const st = (lat: number, lon: number, muf: number | null, ageSecs = 60): MufStation => ({ lat, lon, mufMhz: muf, fof2Mhz: null, ageSecs, confidence: null })
// A MUF high in the south, low in the north, over North America.
const NA = [st(25, -100, 30), st(35, -90, 22), st(45, -95, 15), st(55, -100, 9), st(40, -75, 18), st(30, -80, 26)]

describe('the MUF field', () => {
  it('reads only measured sounders of the last hour, and makes no field from fewer than three', () => {
    expect(usableStations([st(0, 0, null), st(0, 0, 12, 7200), st(0, 0, 12)])).toHaveLength(1)
    expect(fieldAt(usableStations([st(40, -90, 12), st(41, -91, 13)]), 40, -90)).toBeNull()
    expect(mufRings([st(40, -90, 12), st(41, -91, 13)])).toEqual([])
  })

  it('is the sounder’s own value on a sounder, between its neighbours elsewhere, and nothing far from every sounder', () => {
    const pts = usableStations(NA)
    expect(fieldAt(pts, 25, -100)).toBe(30)
    const mid = fieldAt(pts, 40, -95)!
    expect(mid).toBeGreaterThan(9)
    expect(mid).toBeLessThan(30)
    expect(gcKm(-40, 100, 25, -100)).toBeGreaterThan(MAX_REACH_KM)
    expect(fieldAt(pts, -40, 100)).toBeNull()
  })

  it('cuts one ring per band, each where the field crosses that band’s edge', () => {
    const rings = mufRings(NA, 2)
    expect(rings.map((r) => r.band)).toEqual(MUF_BANDS.map((b) => b.band))
    const twenty = rings.find((r) => r.band === '20m')!
    expect(twenty.lines.length).toBeGreaterThan(0)
    const pts = usableStations(NA)
    for (const line of twenty.lines) for (const [la, lo] of line) expect(Math.abs(fieldAt(pts, la, lo)! - 14)).toBeLessThan(2.5)
  })

  it('reads the figure at the QTH with the bands open there', () => {
    const at = mufAt(NA, 30, -80)!
    expect(at.mhz).toBe(26)
    expect(at.open).toEqual(['15m', '20m', '30m', '40m'])
    expect(at.edge).toBe('15m')
    expect(mufAt(NA, -40, 100)).toBeNull()
  })
})

describe('which side of a ring is closed', () => {
  // The live picture the operator reported (KC2G, 2026-11-25 15:32 UTC): two Alaskan sounders far below the
  // rest. The 30 m and 40 m rings close around them, and inside those rings 30 m and 40 m are CLOSED; the
  // 10 m ring around the Argentine pair has 10 m OPEN inside. A ring alone cannot say which, so every ring
  // carries ticks on the side where its band is closed.
  const LIVE = [
    st(40.8, 0.5, 23.0), st(42.6, -71.5, 28.1), st(50.0, 14.6, 19.1), st(54.6, 13.4, 16.0), st(50.1, 4.6, 26.7),
    st(2.8, -60.7, 40.4), st(35.0, 33.2, 11.5), st(-33.3, 26.5, 25.9), st(-34.4, 19.2, 25.7), st(69.6, 19.2, 10.3),
    st(52.2, 21.1, 12.2), st(-29.0, 168.0, 19.8), st(-35.3, 149.0, 15.5), st(-32.0, 116.1, 13.8), st(-42.9, 147.3, 12.2),
    st(-19.6, 146.8, 21.9), st(-2.6, -44.2, 25.2), st(37.9, 14.0, 20.0), st(-19.1, -169.9, 18.7), st(62.4, -145.0, 4.8),
    st(47.6, 16.7, 18.8), st(41.8, 12.5, 22.1), st(-38.7, -62.3, 31.1), st(-26.9, -65.4, 28.8), st(65.1, -147.4, 8.5),
  ]
  const pts = usableStations(LIVE)
  const rings = mufRings(LIVE)
  const near = (ring: { lines: Array<Array<[number, number]>> }, lat: number, lon: number) =>
    ring.lines.filter((l) => l.some(([la, lo]) => gcKm(la, lo, lat, lon) < 1500))

  it('every tick stands on the ring and points to where the band is closed', () => {
    let n = 0
    for (const ring of rings) {
      for (const t of ring.closedTicks) {
        n++
        expect(Math.abs(fieldAt(pts, t.at[0], t.at[1])! - ring.mhz)).toBeLessThan(3)
        expect(fieldAt(pts, t.toward[0], t.toward[1])!).toBeLessThan(ring.mhz)
      }
    }
    expect(n, 'CONTROL: the live field has ticks to check').toBeGreaterThan(10)
  })

  it('the Alaskan 30 m and 40 m rings are closed inside; the Argentine 10 m ring is open inside', () => {
    const inward = (band: string, lat: number, lon: number) => {
      const ring = rings.find((r) => r.band === band)!
      expect(near(ring, lat, lon).length, `CONTROL: a ${band} ring near ${lat},${lon}`).toBeGreaterThan(0)
      const ticks = ring.closedTicks.filter((t) => gcKm(t.at[0], t.at[1], lat, lon) < 1500)
      expect(ticks.length).toBeGreaterThan(0)
      // Inward: the tick's end is nearer the island's centre than its foot.
      return ticks.every((t) => gcKm(t.toward[0], t.toward[1], lat, lon) < gcKm(t.at[0], t.at[1], lat, lon))
    }
    expect(inward('30m', 63.7, -146.2)).toBe(true)
    expect(inward('40m', 63.7, -146.2)).toBe(true)
    const outward = (band: string, lat: number, lon: number) => {
      const ring = rings.find((r) => r.band === band)!
      const ticks = ring.closedTicks.filter((t) => gcKm(t.at[0], t.at[1], lat, lon) < 2000)
      expect(ticks.length, `CONTROL: ${band} ticks near ${lat},${lon}`).toBeGreaterThan(0)
      return ticks.every((t) => gcKm(t.toward[0], t.toward[1], lat, lon) > gcKm(t.at[0], t.at[1], lat, lon))
    }
    expect(outward('10m', -33, -63.8)).toBe(true)
  })
})
