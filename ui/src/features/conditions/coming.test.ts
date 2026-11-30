// COMING UP: what the band model expects to open and to close over the hours ahead, read off the same
// band-by-hour forecast the 24h Band×Hour box draws.
import { describe, expect, it } from 'vitest'
import type { BandOutlook } from '../../types'
import { COMING_HOURS, comingChanges } from './coming'

/** A band open (0.8) in the given UTC hours, closed (0.05) in the rest. */
const band = (name: string, open: number[]): BandOutlook => ({ band: name, workability: '', score: 0, window: '', grayline: false, reliability: 0, hourly: Array.from({ length: 24 }, (_, h) => (open.includes(h) ? 0.8 : 0.05)) }) as BandOutlook

describe('coming up', () => {
  it('finds each band’s next change inside the window, soonest first, in hours from the hour it is now', () => {
    // 15:11 UTC. 15 m is open 12-17 (closes at 18); 40 m opens at 21; 10 m is open all day; 80 m never.
    const c = comingChanges([band('15m', [12, 13, 14, 15, 16, 17]), band('40m', [21, 22, 23, 0, 1, 2]), band('10m', Array.from({ length: 24 }, (_, h) => h)), band('80m', [])], 15)
    expect(c).toEqual([
      { band: '15m', change: 'closes', hour: 18, inHours: 3 },
      { band: '40m', change: 'opens', hour: 21, inHours: 6 },
    ])
  })

  it('wraps past midnight UTC, and looks no further than the window', () => {
    const c = comingChanges([band('20m', [2, 3, 4]), band('160m', [11])], 22)
    expect(c).toEqual([{ band: '20m', change: 'opens', hour: 2, inHours: 4 }])
    expect(COMING_HOURS).toBe(12)
    // 160 m opens at 10 UTC: exactly at the window's last hour from 22 UTC, so it is still listed.
    expect(comingChanges([band('160m', [10])], 22, 12)).toEqual([{ band: '160m', change: 'opens', hour: 10, inHours: 12 }])
    expect(comingChanges([band('160m', [11])], 22, 12)).toEqual([])
  })

  it('one change per band (its next), and the fair line is the model’s own', () => {
    // Open now, closes at 16, opens again at 19: only the close is the band's next change.
    expect(comingChanges([band('17m', [15, 19, 20])], 15)).toEqual([{ band: '17m', change: 'closes', hour: 16, inHours: 1 }])
    // 0.3 is workable (Fair); just under is not.
    const edge = { ...band('12m', []), hourly: Array.from({ length: 24 }, (_, h) => (h === 16 ? 0.3 : 0.29)) } as BandOutlook
    expect(comingChanges([edge], 15)).toEqual([{ band: '12m', change: 'opens', hour: 16, inHours: 1 }])
  })

  it('a band with no hourly forecast, or a short one, says nothing', () => {
    expect(comingChanges([{ ...band('6m', [3]), hourly: [] } as BandOutlook, { ...band('2m', [3]), hourly: [0.9, 0.9] } as BandOutlook], 15)).toEqual([])
  })
})
