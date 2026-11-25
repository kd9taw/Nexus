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
    // 15 m: its ring holds the three southern sounders (20 m's would ring the lone 9 MHz one, a bullseye).
    const fifteen = rings.find((r) => r.band === '15m')!
    expect(fifteen.lines.length).toBeGreaterThan(0)
    const pts = usableStations(NA)
    for (const line of fifteen.lines) for (const [la, lo] of line) expect(Math.abs(fieldAt(pts, la, lo)! - 21)).toBeLessThan(2.5)
  })

  it('reads the figure at the QTH with the bands open there', () => {
    const at = mufAt(NA, 30, -80)!
    expect(at.mhz).toBe(26)
    expect(at.open).toEqual(['15m', '20m', '30m', '40m'])
    expect(at.edge).toBe('15m')
    expect(mufAt(NA, -40, 100)).toBeNull()
  })
})

describe('which side of a ring is open, and islands that are closed', () => {
  // The live picture the operator reported (KC2G, 2026-11-25 15:32 UTC): two Alaskan sounders far below the
  // rest. The 30 m and 40 m rings close around them, and inside those rings 30 m and 40 m are CLOSED; the
  // 10 m ring around the Argentine pair has 10 m OPEN inside. A ring alone cannot say which, so every ring
  // carries ticks on its open side, and a ring closed inside is labelled so.
  const LIVE = [
    st(40.8, 0.5, 23.0), st(42.6, -71.5, 28.1), st(50.0, 14.6, 19.1), st(54.6, 13.4, 16.0), st(50.1, 4.6, 26.7),
    st(2.8, -60.7, 40.4), st(35.0, 33.2, 11.5), st(-33.3, 26.5, 25.9), st(-34.4, 19.2, 25.7), st(69.6, 19.2, 10.3),
    st(52.2, 21.1, 12.2), st(-29.0, 168.0, 19.8), st(-35.3, 149.0, 15.5), st(-32.0, 116.1, 13.8), st(-42.9, 147.3, 12.2),
    st(-19.6, 146.8, 21.9), st(-2.6, -44.2, 25.2), st(37.9, 14.0, 20.0), st(-19.1, -169.9, 18.7), st(62.4, -145.0, 4.8),
    st(47.6, 16.7, 18.8), st(41.8, 12.5, 22.1), st(-38.7, -62.3, 31.1), st(-26.9, -65.4, 28.8), st(65.1, -147.4, 8.5),
  ]
  const pts = usableStations(LIVE)
  const rings = mufRings(LIVE)
  const ringOf = (band: string) => rings.find((r) => r.band === band)!
  /** The lines of a ring with a point within `km` of (lat, lon). */
  const near = (band: string, lat: number, lon: number, km = 1500) =>
    ringOf(band).lines.map((l, i) => ({ l, i })).filter(({ l }) => l.some(([la, lo]) => gcKm(la, lo, lat, lon) < km))

  it('every tick stands on the ring and points to where the band is open', () => {
    let n = 0
    for (const ring of rings) {
      for (const t of ring.openTicks) {
        n++
        expect(Math.abs(fieldAt(pts, t.at[0], t.at[1])! - ring.mhz)).toBeLessThan(3)
        expect(fieldAt(pts, t.toward[0], t.toward[1])!).toBeGreaterThan(ring.mhz)
      }
    }
    expect(n, 'CONTROL: the live field has ticks to check').toBeGreaterThan(10)
  })

  it('the Alaskan 30 m island (both sounders inside) is drawn, labelled closed, ticked outward', () => {
    for (const band of ['30m']) {
      const lines = near(band, 63.7, -146.2)
      expect(lines.length, `CONTROL: a ${band} ring around the Alaskan pair`).toBeGreaterThan(0)
      for (const { i } of lines) expect(ringOf(band).closedInside[i]).toBe(true)
      const ticks = ringOf(band).openTicks.filter((t) => gcKm(t.at[0], t.at[1], 63.7, -146.2) < 1500)
      expect(ticks.length).toBeGreaterThan(0)
      for (const t of ticks) expect(gcKm(t.toward[0], t.toward[1], 63.7, -146.2)).toBeGreaterThan(gcKm(t.at[0], t.at[1], 63.7, -146.2))
    }
  })

  it('the Alaskan 40 m ring holds only Gakona (4.8 MHz; Poker Flat reads 8.5, above 40 m), so it is not drawn', () => {
    expect(near('40m', 63.7, -146.2)).toEqual([])
  })

  it('the Argentine 10 m ring is open inside: not labelled closed, ticked inward', () => {
    const lines = near('10m', -33, -63.8, 2000)
    expect(lines.length, 'CONTROL: a 10 m ring around the Argentine pair').toBeGreaterThan(0)
    for (const { i } of lines) expect(ringOf('10m').closedInside[i]).toBe(false)
    const ticks = ringOf('10m').openTicks.filter((t) => gcKm(t.at[0], t.at[1], -33, -63.8) < 2000)
    expect(ticks.length).toBeGreaterThan(0)
    for (const t of ticks) expect(gcKm(t.toward[0], t.toward[1], -33, -63.8)).toBeLessThan(gcKm(t.at[0], t.at[1], -33, -63.8))
  })

  // A bullseye: one sounder far from its neighbours draws a ring around itself alone. That is one reading,
  // not a region, so it is not drawn; two sounders that agree are.
  const flat = [st(40, -100, 25), st(40, -80, 25), st(30, -90, 25), st(50, -90, 25), st(48, -102, 25), st(32, -78, 25)]
  const loopsAround = (ring: { lines: Array<Array<[number, number]>> }, lat: number, lon: number) =>
    ring.lines.filter((l) => l.length > 2 && l.some(([la, lo]) => gcKm(la, lo, lat, lon) < 800))

  it('does not draw a ring around a single sounder', () => {
    const one = mufRings([...flat, st(40, -90, 5)], 1)
    expect(loopsAround(one.find((r) => r.band === '30m')!, 40, -90)).toEqual([])
    expect(loopsAround(one.find((r) => r.band === '40m')!, 40, -90)).toEqual([])
  })

  it('still draws the ring around two sounders, labelled closed', () => {
    const two = mufRings([...flat, st(40, -91, 5), st(41, -89, 6)], 1)
    const thirty = two.find((r) => r.band === '30m')!
    const loops = thirty.lines.map((l, i) => ({ l, i })).filter(({ l }) => l.some(([la, lo]) => gcKm(la, lo, 40.5, -90) < 800))
    expect(loops.length).toBeGreaterThan(0)
    for (const { i } of loops) expect(thirty.closedInside[i]).toBe(true)
  })
})
