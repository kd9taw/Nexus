// The Calendar screen's rules (features/calendar): what a list, a month and a reminder show.
import { afterEach, describe, expect, it } from 'vitest'
import type { CalendarContest, CalendarRun } from '../api'
import { ALL_CONTESTS, DAY, HOUR, buildFrom, calendarList, calendarMonth, dueReminder, monthSpan, monthStart, readLongAgo, starContest, starredContests, type CalendarFilter } from './calendar'

const at = (text: string) => Date.parse(`${text}Z`) / 1000
const contest = (id: string, over: Partial<CalendarContest> = {}): CalendarContest => ({
  id, name: id, short: id, sponsor: 'X', modes: ['CW'], bands: ['20m'], url: 'https://example.org/', logged: false, needsBuild: null, exchange: 'e', quote: 'q', read: '2026-12-31', ...over,
})
const run = (id: string, from: string, hours: number): CalendarRun => ({ id, startUnix: at(from), endUnix: at(from) + hours * HOUR, published: false })

const CONTESTS = [
  contest('roundup', { modes: ['RTTY'], logged: true }),
  contest('kids', { modes: ['PH'] }),
  contest('cwt'),
  contest('naqp'),
  contest('vhf', { modes: ['CW', 'PH', 'DIG'], bands: ['6m', '2m'], logged: true }),
  contest('unsaid', { bands: [], logged: true }),
]
// In the station's order: by start.
const RUNS = [
  run('kids', '2027-01-02T18:00', 6),
  run('roundup', '2027-01-02T18:00', 30),
  run('cwt', '2027-01-06T13:00', 1),
  run('cwt', '2027-01-06T19:00', 1),
  run('cwt', '2027-01-07T03:00', 1),
  run('naqp', '2027-01-09T18:00', 12),
  run('unsaid', '2027-01-09T20:00', 12),
  run('vhf', '2027-01-16T19:00', 33),
]
const NOW = at('2027-01-02T19:12')
const NONE: ReadonlySet<string> = new Set()
const quiet: CalendarFilter = { ...ALL_CONTESTS, short: false }
const list = (f: CalendarFilter, now = NOW, stars = NONE) =>
  calendarList(CONTESTS, RUNS, now, f, stars).map((g) => `${g.kind} ${g.rows.map((r) => `${r.contest.id}${r.runs.length > 1 ? `x${r.runs.length}` : ''}`).join(',')}`)

describe('the list', () => {
  it('is what is on now, what starts within 24 hours, then day by day', () => {
    expect(list(quiet)).toEqual(['now kids,roundup', 'day naqp,unsaid', 'day vhf'])
    expect(list(quiet, at('2027-01-09T06:00'))).toEqual(['next naqp,unsaid', 'day vhf'])
    // Over at its last second, and not a second after.
    expect(list(quiet, at('2027-01-03T23:59'))[0]).toBe('now roundup')
    expect(list(quiet, at('2027-01-04T00:00'))[0]).toBe('day naqp,unsaid')
  })
  it('keeps short tests out until they are switched on, a day of one in one row', () => {
    expect(list({ ...quiet, short: true })).toEqual(['now kids,roundup', 'day cwtx2', 'day cwt', 'day naqp,unsaid', 'day vhf'])
  })
  it('shows a short test that is on the air now, switch or no switch', () => {
    expect(list(quiet, at('2027-01-06T13:20'))[0]).toBe('now cwt')
  })
  it('narrows by mode, by band, to what Nexus logs and to the stars', () => {
    expect(list({ ...quiet, cw: false })).toEqual(['now kids,roundup', 'day vhf'])
    expect(list({ ...quiet, digital: false, phone: false })).toEqual(['day naqp,unsaid', 'day vhf'])
    // Rules that name no band are not taken for a VHF contest's.
    expect(list({ ...quiet, vhf: false })).toEqual(['now kids,roundup', 'day naqp,unsaid'])
    expect(list({ ...quiet, logged: true })).toEqual(['now roundup', 'day unsaid', 'day vhf'])
    expect(list({ ...quiet, starred: true }, NOW, new Set(['naqp']))).toEqual(['day naqp'])
  })
})

describe('the month', () => {
  const month = at('2027-01-01T00:00')
  it('is whole weeks from Monday to Sunday', () => {
    expect(monthSpan(month)).toEqual({ from: at('2026-12-28T00:00'), to: at('2027-02-01T00:00') })
    expect(monthStart(at('2026-12-31T20:00'), 1)).toBe(month)
    expect(monthStart(month, -1)).toBe(at('2026-12-01T00:00'))
  })
  it('draws a contest weekend as one bar, and a contest over at midnight not in the next day', () => {
    const weeks = calendarMonth(CONTESTS, RUNS, month, quiet, NONE)
    expect(weeks).toHaveLength(5)
    const bars = weeks.map((w) => w.bars.map((b) => `${b.contest.id} ${b.from}-${b.to}`))
    expect(bars).toEqual([['kids 5-5', 'roundup 5-6'], ['naqp 5-6', 'unsaid 5-6'], ['vhf 5-6'], ['vhf 0-0'], []])
  })
  it('goes on in the next week, and has a short test once a day while they are on', () => {
    const over = [run('naqp', '2027-01-10T18:00', 12)]
    const bars = (runs: CalendarRun[], f = quiet) => calendarMonth(CONTESTS, runs, month, f, NONE).map((w) => w.bars.map((b) => `${b.contest.id} ${b.from}-${b.to}`))
    expect(bars(over).slice(1, 3)).toEqual([['naqp 6-6'], ['naqp 0-0']])
    expect(bars(RUNS, { ...quiet, short: true })[1]).toEqual(['naqp 5-6', 'unsaid 5-6', 'cwt 2-2', 'cwt 3-3'])
  })
})

describe('the reminder', () => {
  const start = at('2027-01-09T18:00')
  const due = (now: number, stars: string[], away: string[] = []) => dueReminder(CONTESTS, RUNS, now, new Set(stars), new Set(away))
  it('is for a starred contest alone, from an hour before its start to 15 minutes into it', () => {
    expect(due(start - 60, [])).toEqual([])
    expect(due(start - HOUR - 1, ['naqp'])).toEqual([])
    expect(due(start - HOUR, ['naqp'])).toMatchObject([{ on: false, contest: { id: 'naqp' } }])
    expect(due(start, ['naqp'])).toMatchObject([{ on: true }])
    expect(due(start + 15 * 60, ['naqp'])).toEqual([])
  })
  it('put away before the start, comes once more at the start', () => {
    const [first] = due(start - 600, ['naqp'])
    expect(due(start - 500, ['naqp'], [first.key])).toEqual([])
    const [second] = due(start + 5, ['naqp'], [first.key])
    expect(second.on).toBe(true)
    expect(due(start + 60, ['naqp'], [first.key, second.key])).toEqual([])
  })
  it('is for every starred contest of the same start, and for the earliest start alone', () => {
    const ids = (now: number, stars: string[]) => due(now, stars).map((r) => r.contest.id)
    expect(ids(at('2027-01-02T17:10'), ['roundup', 'kids'])).toEqual(['kids', 'roundup'])
    expect(ids(at('2027-01-02T17:10'), ['roundup'])).toEqual(['roundup'])
    // naqp starts at 18:00, unsaid at 20:00.
    expect(ids(at('2027-01-09T17:30'), ['naqp', 'unsaid'])).toEqual(['naqp'])
    expect(ids(at('2027-01-09T19:30'), ['naqp', 'unsaid'])).toEqual(['unsaid'])
  })
})

describe('the stars', () => {
  afterEach(() => localStorage.clear())
  it('are kept, and a broken record is no star', () => {
    starContest('naqp', true)
    starContest('cwt', true)
    starContest('cwt', false)
    expect([...starredContests()]).toEqual(['naqp'])
  })
})

describe('what is handed on', () => {
  it('gives the builder the name, the modes and this date, and no exchange', () => {
    const c = contest('x', { name: 'A Contest '.repeat(9), modes: ['CW', 'PH'] })
    const def = buildFrom(c, { ...run('x', '2027-01-08T02:00', 1), endUnix: at('2027-01-08T02:30') })
    expect(def.name).toHaveLength(60)
    expect(def.modes).toEqual(['CW', 'SSB'])
    expect(def.window).toEqual({ kind: 'once', start_utc: '2027-01-08T02:00Z', duration_hours: 1 })
    expect(def.exchange).toEqual([])
  })
  it('says when a rule was read long ago', () => {
    expect(readLongAgo('2026-12-31', NOW)).toBe(false)
    expect(readLongAgo('2026-12-31', NOW + 430 * DAY)).toBe(true)
  })
})
