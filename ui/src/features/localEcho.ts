// THE LOCAL ECHO — what a UTC time the operator is typing means on this computer's clock.
//
// Operator ruling (2026-12-05): every box where the operator ENTERS a time of day keeps taking
// UTC — nothing stored changes, so no data, DST or ADIF risk — and shows, beside it, the same
// instant on the local clock: "= 20:00 local", or "= 20:00 local, Mon" when the local calendar day
// is not the UTC one. The clock reading and the day marker are `zoneTime`'s, so the echo reads
// exactly like every other both-zones time in the app.
//
// Each box means a different instant, so each has its own resolver here; all of them answer null
// for anything that is not yet a whole, valid time, and the echo then shows nothing — a box being
// typed into is not an error.

import { t } from '../i18n'
import type { CustomContestWindow } from '../api'
import { localClock, localDayMarker } from './zoneTime'
import type { NetInfo } from './memories'
import { nextNetStart } from './nets'
import { parseUtcTime, utcDateTimeToUnix } from './utcLog'

const DAY = 86_400

/** "= 20:00 local" / "= 20:00 local, Mon" for an instant (unix seconds). */
export function localEchoText(unix: number): string {
  const time = localClock(unix)
  const day = localDayMarker(unix)
  const local = day ? t('zoneTime.local.otherDay', { time, day }) : t('zoneTime.local', { time })
  return t('localEcho.text', { local })
}

/** A log date + time (UTC text, as the log boxes take them), or null while either is not one. */
export function logEchoUnix(date: string, time: string): number | null {
  return utcDateTimeToUnix(date, time)
}

/** A contact's end time: on the contact's date, or the next day when it is earlier in the day
 *  than the start — the rollover the log's own save makes (23:58 → 00:03 ran five minutes). */
export function logEndEchoUnix(date: string, start: string, end: string): number | null {
  const e = utcDateTimeToUnix(date, end)
  if (e === null) return null
  const s = utcDateTimeToUnix(date, start)
  return s !== null && e < s ? e + DAY : e
}

/** A daily UTC time of day (minutes after 0000Z), on today's UTC date. */
export function dailyEchoUnix(minutes: number, nowMs: number): number | null {
  if (!Number.isInteger(minutes) || minutes < 0 || minutes >= 24 * 60) return null
  return Math.floor(nowMs / 1000 / DAY) * DAY + minutes * 60
}

/** A net's next start at this UTC time on its UTC days; with no day chosen yet, today's. */
export function netEchoUnix(net: NetInfo | undefined, nowMs: number): number | null {
  const tod = net ? parseUtcTime(net.utcTime) : null
  if (!net || !tod || tod.s !== null) return null
  if (!net.days.length) return dailyEchoUnix(tod.h * 60 + tod.m, nowMs)
  const ms = nextNetStart(net, nowMs)
  return ms === null ? null : ms / 1000
}

/** A weekend contest's next start: `start_hour_utc` hours after 0000Z on the Saturday of the chosen
 *  full weekend (Saturday and Sunday both in the month), this year, or next year once this
 *  year's running has ended. The same Saturday walk the contest engine makes. */
export function weekendEchoUnix(w: Extract<CustomContestWindow, { kind: 'weekend' }>, nowMs: number): number | null {
  const hour = w.start_hour_utc
  if (!Number.isInteger(hour) || hour < 0 || hour > 47 || w.month < 1 || w.month > 12) return null
  const startIn = (year: number): number => {
    const days = new Date(Date.UTC(year, w.month, 0)).getUTCDate()
    const sats: number[] = []
    for (let d = 1; d < days; d++) if (new Date(Date.UTC(year, w.month - 1, d)).getUTCDay() === 6) sats.push(d)
    const sat = w.weekend === 'last_full' ? sats[sats.length - 1] : (sats[(w.n ?? 1) - 1] ?? sats[sats.length - 1])
    return Date.UTC(year, w.month - 1, sat) / 1000 + hour * 3600
  }
  const year = new Date(nowMs).getUTCFullYear()
  const start = startIn(year)
  const end = start + Math.max(0, w.duration_hours || 0) * 3600
  return end * 1000 < nowMs ? startIn(year + 1) : start
}
