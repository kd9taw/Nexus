// The local echo beside every UTC time box. The zone is pinned to America/Chicago and the first test
// proves it took: CI runs in UTC, where the echo would print the UTC digits back and pass a
// formatter that never converted anything.
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { dailyEchoUnix, localEchoText, logEchoUnix, logEndEchoUnix, netEchoUnix, weekendEchoUnix } from './localEcho'

const PRIOR_TZ = process.env.TZ
beforeAll(() => {
  process.env.TZ = 'America/Chicago'
})
afterAll(() => {
  if (PRIOR_TZ === undefined) delete process.env.TZ
  else process.env.TZ = PRIOR_TZ
})

const ms = (y: number, mo: number, d: number, h = 0, mi = 0) => Date.UTC(y, mo - 1, d, h, mi)
const net = (days: number[], utcTime: string) => ({ days, utcTime, alertEnabled: false, alertLeadMin: 10 })
const echo = (unix: number | null) => (unix === null ? null : localEchoText(unix))
/** Sat 05 Dec 2026, 15:00 UTC — 09:00 CST. */
const NOW = ms(2026, 12, 5, 15)

describe('the local echo', () => {
  it('the zone took (CST is UTC−6 in December)', () => {
    expect(new Date(NOW).getTimezoneOffset()).toBe(360)
  })

  it('reads a log date and time on the local clock', () => {
    expect(echo(logEchoUnix('2026-12-05', '14:30'))).toBe('= 08:30 local')
  })

  it('names the local weekday when the local day is not the UTC one (midnight crossing)', () => {
    // 03:30 UTC Sat 05 Dec = 21:30 CST Fri 04 Dec.
    expect(echo(logEchoUnix('2026-12-05', '03:30'))).toBe('= 21:30 local, Fri')
  })

  it('follows DST: the same UTC time reads an hour apart in July and December', () => {
    expect(echo(logEchoUnix('2026-07-15', '14:00'))).toBe('= 09:00 local')
    expect(echo(logEchoUnix('2026-12-15', '14:00'))).toBe('= 08:00 local')
  })

  it('shows nothing while a box is incomplete or not a time', () => {
    expect(logEchoUnix('2026-12-05', '1:5')).toBeNull()
    expect(logEchoUnix('2026-12-05', '25:00')).toBeNull()
    expect(logEchoUnix('2026-12', '14:00')).toBeNull()
    expect(logEchoUnix('2026-12-05', '')).toBeNull()
  })

  it('an end earlier than the start is the next UTC day, as the log saves it', () => {
    // Start 23:58 UTC Sat 05 Dec, end 00:03 → 00:03 UTC Sun 06 Dec = 18:03 CST Sat 05 Dec.
    expect(logEndEchoUnix('2026-12-05', '23:58', '00:03')).toBe(ms(2026, 12, 6, 0, 3) / 1000)
    expect(echo(logEndEchoUnix('2026-12-05', '23:58', '00:03'))).toBe('= 18:03 local, Sat')
    expect(logEndEchoUnix('2026-12-05', '14:00', '14:20')).toBe(ms(2026, 12, 5, 14, 20) / 1000)
    // No start yet: the end alone, on the date.
    expect(logEndEchoUnix('2026-12-05', '', '00:03')).toBe(ms(2026, 12, 5, 0, 3) / 1000)
  })

  it("a net on Tuesdays at 02:00 UTC meets Monday evening here", () => {
    expect(echo(netEchoUnix(net([2], '02:00'), NOW))).toBe('= 20:00 local, Mon')
    // The NEXT meeting: Tue 08 Dec.
    expect(netEchoUnix(net([2], '02:00'), NOW)).toBe(ms(2026, 12, 8, 2) / 1000)
    expect(netEchoUnix(net([], '02:00'), NOW)).toBe(ms(2026, 12, 5, 2) / 1000)
    expect(netEchoUnix(net([2], ''), NOW)).toBeNull()
  })

  it("a daily schedule time reads on today's date", () => {
    expect(echo(dailyEchoUnix(18 * 60, NOW))).toBe('= 12:00 local')
    expect(dailyEchoUnix(24 * 60, NOW)).toBeNull()
  })

  it("a weekend contest's start hour reads on the next such weekend, in that weekend's DST", () => {
    // 4th full weekend of June: this year's has passed, so June 2027 — Saturday 26th.
    const w = { kind: 'weekend', month: 6, weekend: 'nth_full', n: 4, start_hour_utc: 18, duration_hours: 27 } as const
    expect(weekendEchoUnix(w, NOW)).toBe(ms(2027, 6, 26, 18) / 1000)
    expect(echo(weekendEchoUnix(w, NOW))).toBe('= 13:00 local')
    // 47 is Sunday 2300Z.
    expect(weekendEchoUnix({ ...w, start_hour_utc: 47 }, NOW)).toBe(ms(2027, 6, 27, 23) / 1000)
    // Last full weekend of December 2026 is still ahead: Sat 26th, 00Z = Fri 25th 18:00 CST.
    const dec = { kind: 'weekend', month: 12, weekend: 'last_full', start_hour_utc: 0, duration_hours: 24 } as const
    expect(echo(weekendEchoUnix(dec, NOW))).toBe('= 18:00 local, Fri')
    // A May 2027 month whose 1st is a Saturday: the 1st–2nd is the first FULL weekend.
    expect(weekendEchoUnix({ ...w, month: 5, n: 1, start_hour_utc: 0 }, NOW)).toBe(ms(2027, 5, 1) / 1000)
    expect(weekendEchoUnix({ ...w, start_hour_utc: 48 }, NOW)).toBeNull()
  })
})
