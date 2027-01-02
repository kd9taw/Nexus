// TIMES OF DAY IN BOTH ZONES — one format for every prediction, schedule and event time.
//
// Operator ruling (2026-12-05): wherever Nexus tells the operator WHEN something will happen —
// a band opening, a satellite pass, a greyline, a contest start, a forecast stamp — it says the
// time in UTC and in this computer's own time, always, in one shared shape:
//
//     14:00 UTC · 08:00 local
//
// What this module guarantees:
//   · Both sides are 24-hour ASCII digits — a clock reading is an invariant token, never
//     locale-formatted, so the two sides line up and read the same in every language. Only the
//     words around them ("UTC", "local", the weekday) come from the catalogue.
//   · The local side is read from `Date`'s local getters, so it follows this computer's zone,
//     including a DST change between two instants on the same screen. Nothing caches an offset.
//   · When the local time falls on a different calendar day from the UTC time, the local side
//     names its weekday ("18:00 local, Mon"). That is the ONE day marker used everywhere.
//   · Always on. This is not the top bar's optional second clock (`nexus-local-clock`); that
//     setting gates the clock and nothing here.
//   · Logging data is out of scope: a QSO's time is UTC by ADIF and stays so.

import { documentLang, getLocale, t } from '../i18n'

/** How much of the clock to print: `14:05`, `1405` or an hour alone (`14`). */
export type ClockForm = 'hm' | 'hhmm' | 'hour'

const two = (n: number) => String(n).padStart(2, '0')

function clock(h: number, m: number, form: ClockForm): string {
  if (form === 'hhmm') return `${two(h)}${two(m)}`
  // An hour alone hides nothing only where the zone sits on a whole hour; a half-hour zone
  // (India, Newfoundland) keeps its minutes rather than printing an hour that is wrong.
  if (form === 'hour' && m === 0) return two(h)
  return `${two(h)}:${two(m)}`
}

/** The UTC clock reading of an instant (unix seconds). */
export function utcClock(unix: number, form: ClockForm = 'hm'): string {
  const d = new Date(unix * 1000)
  return clock(d.getUTCHours(), d.getUTCMinutes(), form)
}

/** The same instant on this computer's clock. */
export function localClock(unix: number, form: ClockForm = 'hm'): string {
  const d = new Date(unix * 1000)
  return clock(d.getHours(), d.getMinutes(), form)
}

/** The local weekday when the local calendar day differs from the UTC one, else null. */
export function localDayMarker(unix: number): string | null {
  const d = new Date(unix * 1000)
  const same =
    d.getFullYear() === d.getUTCFullYear() && d.getMonth() === d.getUTCMonth() && d.getDate() === d.getUTCDate()
  if (same) return null
  return d.toLocaleDateString(documentLang(getLocale()), { weekday: 'short' })
}

/** The local side with its day marker: "08:00 local" or "18:00 local, Mon". */
function localSide(unix: number, local: string): string {
  const day = localDayMarker(unix)
  return day ? t('zoneTime.local.otherDay', { time: local, day }) : t('zoneTime.local', { time: local })
}

/** "14:00 UTC · 08:00 local" — one instant in both zones. */
export function zonePair(unix: number, form: ClockForm = 'hm'): string {
  return t('zoneTime.pair', { utc: utcClock(unix, form), local: localSide(unix, localClock(unix, form)) })
}

/** "13:00, 19:00 UTC · 07:00, 13:00 local" — several instants of one UTC day. Where the local ones fall on
 *  two days, each instant is a pair of its own, so the day marker never stands for the wrong one. */
export function zonePairs(unixes: readonly number[]): string {
  const two = new Set(unixes.map(localDayMarker)).size > 1
  if (two) return unixes.map((u) => zonePair(u)).join(', ')
  const join = (read: (u: number) => string) => unixes.map(read).join(', ')
  return t('zoneTime.pair', { utc: join((u) => utcClock(u)), local: localSide(unixes[0], join((u) => localClock(u))) })
}

/** "22:00–23:00 UTC · 16:00–17:00 local" — a window in both zones. The day marker follows the
 *  window's start, which is the instant the operator acts on. */
export function zoneRange(fromUnix: number, toUnix: number, form: ClockForm = 'hm'): string {
  const utc = `${utcClock(fromUnix, form)}–${utcClock(toUnix, form)}`
  const local = `${localClock(fromUnix, form)}–${localClock(toUnix, form)}`
  return t('zoneTime.pair', { utc, local: localSide(fromUnix, local) })
}

/** "29 Oct 20:00 UTC · 15:00 local" — a stamp that needs its date (the UTC day, in the screen's
 *  language), for a sample or a forecast that may be days from now. */
export function zoneStamp(unix: number): string {
  const day = new Date(unix * 1000).toLocaleDateString(documentLang(getLocale()), {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  })
  return `${day} ${zonePair(unix)}`
}

/** The unix second at which UTC hour `hour` (0–23, wrapped) starts on the UTC day containing
 *  `refUnix` — what an hour grid's column means, as an instant the local clock can read. */
export function utcHourUnix(hour: number, refUnix: number): number {
  const h = ((hour % 24) + 24) % 24
  return Math.floor(refUnix / 86_400) * 86_400 + h * 3600
}
