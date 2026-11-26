import { describe, it, expect } from 'vitest'
import type { MufStation } from '../../types'
import { destination, reachFrom } from './reach'
import { hearVerdict } from './useReach'

const EN52 = { lat: 42.5, lon: -89 }
const DAY: MufStation[] = [0, 90, 180, 270].map((b) => ({ ...destination(EN52.lat, EN52.lon, b, 800), fof2Mhz: 8, mufMhz: 24, ageSecs: 300, confidence: 90 }))
const rings = reachFrom(DAY, EN52.lat, EN52.lon)
const at = (bearing: number, km: number) => destination(EN52.lat, EN52.lon, bearing, km)

describe('can I hear this activator', () => {
  it('a park 125 km away is in the 20 m skip zone and in reach on 40 m; one 1500 km away is in reach on 20 m', () => {
    expect(hearVerdict(rings, EN52, at(200, 125), 14.244)).toBe('skip')
    expect(hearVerdict(rings, EN52, at(200, 125), 7.032)).toBe('reach')
    expect(hearVerdict(rings, EN52, at(120, 1500), 14.074)).toBe('reach')
  })

  it('a band that does not come back is no path; past the outer edge is past the first hop', () => {
    expect(hearVerdict(rings, EN52, at(120, 1500), 28.4)).toBe('none')
    expect(hearVerdict(rings, EN52, at(60, 7000), 14.074)).toBe('far')
  })

  it('unknown, and so no chip: no rings, no grid, an activator with no place, or a band the rings do not cover', () => {
    expect(hearVerdict([], EN52, at(200, 125), 14.2)).toBe('unknown')
    expect(hearVerdict(rings, null, at(200, 125), 14.2)).toBe('unknown')
    expect(hearVerdict(rings, EN52, { lat: null, lon: null }, 14.2)).toBe('unknown')
    expect(hearVerdict(rings, EN52, at(200, 125), 146.52)).toBe('unknown')
  })
})
