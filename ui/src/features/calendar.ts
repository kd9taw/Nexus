// THE CONTEST CALENDAR'S RULES — what the Calendar screen (components/CalendarView) and its reminder
// (components/CalendarReminder) show, worked out from the station's answer (`contestCalendarBetween`).
//
// WHAT IT GUARANTEES
//   · EVERY DATE IS THE STATION'S. A date is worked out there from the sponsor's rule; nothing here adds,
//     moves or guesses one, and no outside calendar is read.
//   · SHORT TESTS DO NOT BURY THE OTHERS. A run under four hours (the weekly CW tests, the activity
//     evenings) is listed only while "Short tests" is on. One that is on the air NOW is always listed:
//     that group is there to say why the bands are busy.
//   · A DAY IS A UTC DAY, and a contest that runs more than once in one is one row.
//   · A REMINDER IS FOR A STARRED CONTEST ONLY: in the hour before a run, and in its first 15 minutes.
//     Each of the two is put away by itself. Starred contests that start together share it.
//
// Pure but for the stars, which are kept with the settings (durableStore): no React, and `now` is handed in.
import type { CalendarContest, CalendarRun, CustomContestDef, CustomContestMode } from '../api'
import { documentLang, getLocale } from '../i18n'
import { blankCustomDef } from './customContests'
import { durableGet, durableSet } from './durableStore'

export const HOUR = 3600
export const DAY = 86_400

const isShort = (r: CalendarRun) => r.endUnix - r.startUnix < 4 * HOUR

// ── the filters ──────────────────────────────────────────────────────────────────────────────────────────────────
export type CalendarModes = 'cw' | 'phone' | 'digital'
export interface CalendarFilter {
  cw: boolean
  phone: boolean
  digital: boolean
  /** Contests that run on 6 m and up alone. */
  vhf: boolean
  short: boolean
  /** Only what Nexus logs. */
  logged: boolean
  /** Only the starred. */
  starred: boolean
}
export const ALL_CONTESTS: Omit<CalendarFilter, 'short'> = { cw: true, phone: true, digital: true, vhf: true, logged: false, starred: false }

const MODE_OF: Record<string, CalendarModes> = { CW: 'cw', PH: 'phone', RTTY: 'digital', DIG: 'digital' }
const HF: ReadonlySet<string> = new Set(['160m', '80m', '60m', '40m', '30m', '20m', '17m', '15m', '12m', '10m'])
/** Rules that name no band say nothing about one, so such a contest is not taken for a VHF one. */
const isVhf = (c: CalendarContest) => c.bands.length > 0 && !c.bands.some((b) => HF.has(b))

export function shows(f: CalendarFilter, c: CalendarContest, stars: ReadonlySet<string>): boolean {
  return (
    (f.vhf || !isVhf(c)) &&
    (!f.logged || c.logged) &&
    (!f.starred || stars.has(c.id)) &&
    c.modes.some((m) => f[MODE_OF[m] ?? 'digital'])
  )
}

// ── the list ─────────────────────────────────────────────────────────────────────────────────────────────────────
/** One row: a contest, and its runs of one UTC day (one run, in the group on the air now). */
export interface CalendarRow {
  contest: CalendarContest
  runs: CalendarRun[]
}
export interface CalendarGroup {
  kind: 'now' | 'next' | 'day'
  /** The UTC day it is for, as its first second (of `day`). */
  day: number
  rows: CalendarRow[]
}
export const utcDay = (unix: number) => Math.floor(unix / DAY) * DAY

/** On the air now, then what starts within 24 hours, then day by day. */
export function calendarList(
  contests: readonly CalendarContest[],
  runs: readonly CalendarRun[],
  now: number,
  f: CalendarFilter,
  stars: ReadonlySet<string>,
): CalendarGroup[] {
  const by = new Map(contests.map((c) => [c.id, c]))
  const groups: CalendarGroup[] = []
  for (const r of runs) {
    const contest = by.get(r.id)
    if (!contest || r.endUnix <= now || !shows(f, contest, stars)) continue
    const on = r.startUnix <= now
    if (!on && isShort(r) && !f.short) continue
    const kind = on ? 'now' : r.startUnix - now <= DAY ? 'next' : 'day'
    const day = utcDay(r.startUnix)
    let g = groups.find((x) => x.kind === kind && (kind !== 'day' || x.day === day))
    if (!g) groups.push((g = { kind, day, rows: [] }))
    const same = on ? undefined : g.rows.find((x) => x.contest.id === r.id && utcDay(x.runs[0].startUnix) === day)
    if (same) same.runs.push(r)
    else g.rows.push({ contest, runs: [r] })
  }
  return groups
}

// ── the month ────────────────────────────────────────────────────────────────────────────────────────────────────
/** A contest's bar in one week: from column `from` to column `to` (Monday 0, both included). */
export interface CalendarBar {
  contest: CalendarContest
  run: CalendarRun
  from: number
  to: number
  short: boolean
}
export interface CalendarWeek {
  /** The week's Monday. */
  monday: number
  bars: CalendarBar[]
}
/** The first second of the month `add` months after the one `unix` is in. */
export function monthStart(unix: number, add = 0): number {
  const d = new Date(unix * 1000)
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + add, 1) / 1000
}
const mondayOf = (unix: number) => utcDay(unix) - ((new Date(unix * 1000).getUTCDay() + 6) % 7) * DAY

/** The weeks a month stands in, Monday to Sunday: what the month view draws and asks for. */
export function monthSpan(month: number): { from: number; to: number } {
  return { from: mondayOf(month), to: mondayOf(monthStart(month, 1) - 1) + 7 * DAY }
}
/** The month's weeks, each run a bar in every week it touches: a contest weekend is one bar. */
export function calendarMonth(
  contests: readonly CalendarContest[],
  runs: readonly CalendarRun[],
  month: number,
  f: CalendarFilter,
  stars: ReadonlySet<string>,
): CalendarWeek[] {
  const by = new Map(contests.map((c) => [c.id, c]))
  const { from, to } = monthSpan(month)
  const weeks: CalendarWeek[] = []
  for (let monday = from; monday < to; monday += 7 * DAY) {
    const bars: CalendarBar[] = []
    for (const run of runs) {
      const contest = by.get(run.id)
      const short = isShort(run)
      if (!contest || (short && !f.short) || !shows(f, contest, stars)) continue
      // The last second it runs: one over at 00:00 does not reach into that day.
      const first = Math.max(0, Math.floor((run.startUnix - monday) / DAY))
      const last = Math.min(6, Math.floor((run.endUnix - 1 - monday) / DAY))
      if (first > last) continue
      if (short && bars.some((b) => b.contest.id === run.id && b.from === first)) continue
      bars.push({ contest, run, from: first, to: last, short })
    }
    // The long ones first, so a weekend's bars stand together over a day's short tests.
    weeks.push({ monday, bars: bars.sort((a, b) => Number(a.short) - Number(b.short)) })
  }
  return weeks
}

// ── words and hand-overs ─────────────────────────────────────────────────────────────────────────────────────────
/** A UTC day in the screen's language: "Sat, Jan 2". */
export function dayWords(unix: number, how: Intl.DateTimeFormatOptions = { weekday: 'short', month: 'short', day: 'numeric' }): string {
  return new Date(unix * 1000).toLocaleDateString(documentLang(getLocale()), { ...how, timeZone: 'UTC' })
}

/** A length of time in the screen's language, its two largest units: "6 days 22 hr", "1 hr 12 min", "48 min". */
export function spanWords(seconds: number): string {
  const min = Math.max(1, Math.round(seconds / 60))
  const parts: [number, string][] = [
    [Math.floor(min / 1440), 'day'],
    [Math.floor(min / 60) % 24, 'hour'],
    [min % 60, 'minute'],
  ]
  const from = parts.findIndex(([n]) => n > 0)
  return parts
    .slice(from, from + 2)
    .filter(([n]) => n > 0)
    .map(([n, unit]) => new Intl.NumberFormat(documentLang(getLocale()), { style: 'unit', unit, unitDisplay: 'short' }).format(n))
    .join(' ')
}

/** The contest's rules page was read more than 14 months ago: a sponsor may have changed it since. */
export function readLongAgo(read: string, now: number): boolean {
  return now - Date.parse(`${read}T00:00Z`) / 1000 > 426 * DAY
}

const BUILD_MODES: Record<string, readonly CustomContestMode[]> = { CW: ['CW'], PH: ['SSB'], RTTY: ['RTTY'], DIG: ['FT8', 'FT4'] }
/** What the contest builder starts from: the name, this run's date and the modes. The exchange, the log's
 *  contest name and the rules are the operator's to take from the sponsor's page. */
export function buildFrom(c: CalendarContest, run: CalendarRun): CustomContestDef {
  return {
    ...blankCustomDef(),
    name: c.name.slice(0, 60),
    short: c.short.slice(0, 20),
    modes: c.modes.flatMap((m) => BUILD_MODES[m] ?? []),
    exchange: [],
    window: {
      kind: 'once',
      start_utc: `${new Date(run.startUnix * 1000).toISOString().slice(0, 16)}Z`,
      duration_hours: Math.min(72, Math.ceil((run.endUnix - run.startUnix) / HOUR)),
    },
  }
}

// ── the stars and the reminder ───────────────────────────────────────────────────────────────────────────────────
export const STARS_KEY = 'nexus.contests.starred'

const starListeners = new Set<() => void>()
/** The stars as another window wrote them last, until this one writes: this window's durable copy does not follow
 *  another window's write before its own next save, and a save can read the file before that write is in it. */
let theirs: string | null = null
// From the start, not only while a screen shows the stars: this window's next star is added to these.
if (typeof window !== 'undefined')
  window.addEventListener('storage', (e) => {
    if (e.key !== STARS_KEY) return
    theirs = e.newValue
    for (const fn of [...starListeners]) fn()
  })

/** The starred contests' ids. */
export function starredContests(): ReadonlySet<string> {
  try {
    const list: unknown = JSON.parse(theirs ?? durableGet(STARS_KEY) ?? '[]')
    return new Set(Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string') : [])
  } catch {
    return new Set()
  }
}
/** Told when a star changes, in this window or (by the storage event) in another. */
export function onStars(fn: () => void): () => void {
  starListeners.add(fn)
  return () => {
    starListeners.delete(fn)
  }
}
export function starContest(id: string, on: boolean): void {
  const next = new Set(starredContests())
  if (on) next.add(id)
  else next.delete(id)
  theirs = null
  durableSet(STARS_KEY, JSON.stringify([...next]))
  for (const fn of [...starListeners]) fn()
}

export interface Reminder {
  /** One of a run's two reminders: what `away` holds once it is put away. */
  key: string
  contest: CalendarContest
  run: CalendarRun
  on: boolean
}
/** The reminders due at `now`: those of the earliest start, more than one where starred contests start together. */
export function dueReminder(
  contests: readonly CalendarContest[],
  runs: readonly CalendarRun[],
  now: number,
  stars: ReadonlySet<string>,
  away: ReadonlySet<string>,
): Reminder[] {
  const due: Reminder[] = []
  for (const run of runs) {
    const ago = now - run.startUnix
    if (!stars.has(run.id) || ago < -HOUR || ago >= 15 * 60 || now >= run.endUnix) continue
    const on = ago >= 0
    const key = `${run.id}@${run.startUnix}${on ? ':on' : ''}`
    const contest = contests.find((c) => c.id === run.id)
    if (contest && !away.has(key)) due.push({ key, contest, run, on })
  }
  return due.filter((r) => r.run.startUnix === due[0].run.startUnix)
}
