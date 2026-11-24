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
