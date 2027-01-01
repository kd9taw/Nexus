// One instant in both zones. The zone is pinned per block and the first test of each proves it
// took: CI runs in UTC, where both sides print the same digits and a formatter that printed UTC
// twice would pass every other assertion here.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { localClock, localDayMarker, utcClock, utcHourUnix, zonePair, zonePairs, zoneRange, zoneStamp } from './zoneTime'

const PRIOR_TZ = process.env.TZ
function pinZone(tz: string) {
  beforeAll(() => {
    process.env.TZ = tz
  })
  afterAll(() => {
    if (PRIOR_TZ === undefined) delete process.env.TZ
    else process.env.TZ = PRIOR_TZ
  })
}
const u = (y: number, mo: number, d: number, h: number, mi = 0) => Date.UTC(y, mo - 1, d, h, mi) / 1000

describe('America/Chicago', () => {
  pinZone('America/Chicago')

  it('the zone took (CDT is UTC−5 in September)', () => {
    expect(new Date(u(2026, 9, 29, 14) * 1000).getTimezoneOffset()).toBe(300)
  })

  it('prints both sides in 24-hour digits', () => {
    expect(zonePair(u(2026, 9, 29, 14, 5))).toBe('14:05 UTC · 09:05 local')
    expect(zonePair(u(2026, 9, 29, 22))).toBe('22:00 UTC · 17:00 local')
  })

  it('names the local weekday when local falls on another day', () => {
    // 02:00 UTC Tue 29 Sep = 21:00 CDT Mon 28 Sep.
    expect(localDayMarker(u(2026, 9, 29, 2))).toBe('Mon')
    expect(zonePair(u(2026, 9, 29, 2))).toBe('02:00 UTC · 21:00 local, Mon')
    expect(localDayMarker(u(2026, 9, 29, 14))).toBeNull()
  })

  it('follows DST: the same UTC hour reads an hour apart across the March change', () => {
    // US DST began 08 Mar 2026: CST (−6) before, CDT (−5) after.
    expect(localClock(u(2026, 3, 7, 18))).toBe('12:00')
    expect(localClock(u(2026, 3, 9, 18))).toBe('13:00')
  })

  it('has the hhmm and hour forms', () => {
    expect(utcClock(u(2026, 9, 29, 18, 30), 'hhmm')).toBe('1830')
    expect(localClock(u(2026, 9, 29, 18, 30), 'hhmm')).toBe('1330')
    expect(zonePair(u(2026, 9, 29, 18), 'hour')).toBe('18 UTC · 13 local')
  })

  it('prints a window with one day marker, from its start', () => {
    expect(zoneRange(u(2026, 9, 29, 22), u(2026, 9, 29, 23))).toBe('22:00–23:00 UTC · 17:00–18:00 local')
    expect(zoneRange(u(2026, 9, 29, 3), u(2026, 9, 29, 4))).toBe('03:00–04:00 UTC · 22:00–23:00 local, Mon')
  })

  it('several instants of one day share one line, unless their local days differ', () => {
    expect(zonePairs([u(2026, 9, 29, 13), u(2026, 9, 29, 19)])).toBe('13:00, 19:00 UTC · 08:00, 14:00 local')
    expect(zonePairs([u(2026, 9, 29, 3), u(2026, 9, 29, 19)])).toBe('03:00 UTC · 22:00 local, Mon, 19:00 UTC · 14:00 local')
  })

  it('stamps carry the UTC date', () => {
    expect(zoneStamp(u(2026, 10, 29, 20))).toMatch(/^(29 Oct|Oct 29) 20:00 UTC · 15:00 local$/)
  })

  it('maps a grid column to its instant on the reference UTC day', () => {
    const ref = u(2026, 9, 29, 14, 32)
    expect(utcHourUnix(0, ref)).toBe(u(2026, 9, 29, 0))
    expect(utcHourUnix(23, ref)).toBe(u(2026, 9, 29, 23))
    expect(utcHourUnix(25, ref)).toBe(u(2026, 9, 29, 1))
    expect(localClock(utcHourUnix(0, ref), 'hour')).toBe('19')
  })
})

describe('Asia/Kolkata (a half-hour zone)', () => {
  pinZone('Asia/Kolkata')

  it('the zone took (IST is UTC+5:30)', () => {
    expect(new Date(u(2026, 9, 29, 14) * 1000).getTimezoneOffset()).toBe(-330)
  })

  it('an hour alone keeps its minutes where the local side is not on the hour', () => {
    expect(zonePair(u(2026, 9, 29, 14), 'hour')).toBe('14 UTC · 19:30 local')
  })

  it('a later local day is named too', () => {
    expect(zonePair(u(2026, 9, 29, 20))).toBe('20:00 UTC · 01:30 local, Wed')
  })
})

describe('UTC', () => {
  pinZone('UTC')

  it('both sides agree and no day is named', () => {
    expect(zonePair(u(2026, 9, 29, 2))).toBe('02:00 UTC · 02:00 local')
  })
})
