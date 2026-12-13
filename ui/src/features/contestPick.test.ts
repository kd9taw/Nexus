// The contest pick list's order, groups and search (features/contestPick): what the contest setup's
// pick step lists, and so what every other surface showing the same list does.
import { describe, it, expect } from 'vitest'
import { groupContests } from './contestPick'
import { contestEntries } from './contestTable'
import { SOON_SECS } from '../components/ContestSoon'
import type { ContestWindow, CustomContest } from '../api'

const NOW = Date.UTC(2026, 9, 21, 12) / 1000 // Wednesday 2026-10-21 1200Z
const DAY = 86_400
const WINDOWS: ContestWindow[] = [
  { id: 'arrlfd', startUnix: NOW + 240 * DAY, endUnix: NOW + 241 * DAY },
  { id: 'ilqp', startUnix: NOW + 3 * DAY, endUnix: NOW + 4 * DAY },
  { id: 'cqww_cw', startUnix: NOW + 38 * DAY, endUnix: NOW + 40 * DAY },
  // Running now: started an hour ago.
  { id: 'arrlrtty', startUnix: NOW - 3600, endUnix: NOW + DAY },
  { id: 'wfd', startUnix: NOW + 94 * DAY, endUnix: NOW + 95 * DAY },
]

const own = (id: string, name: string, short = ''): CustomContest =>
  ({ def: { id, name, short }, enteredSlots: [], sentSettings: [], exchangeLocked: false }) as unknown as CustomContest
const MINE = [own('custom_club_sprint', 'Club Sprint'), own('custom_radio_day', 'Fête de la Radio', 'FDLR')]

const ids = (windows: readonly ContestWindow[] | null, query = '', exclude: readonly string[] = [], mine = MINE) =>
  Object.fromEntries(groupContests(contestEntries(), mine, windows, NOW, query, exclude).map((g) => [g.key, g.rows.map((r) => r.id)]))

/** The setup's pick step as it sorted before the list was its own module, kept here word for word:
 *  the reference the empty-search order is held to. */
function oldOrder(windows: readonly ContestWindow[] | null, now: number) {
  const windowOf = (id: string) => windows?.find((w) => w.id === id)
  const soonFirst = [...contestEntries()].sort((a, b) => (windowOf(a.id)?.startUnix ?? Infinity) - (windowOf(b.id)?.startUnix ?? Infinity))
  const isSoon = (id: string) => {
    const w = windowOf(id)
    return !!w && w.startUnix - now <= SOON_SECS
  }
  return {
    soon: soonFirst.filter((c) => isSoon(c.id)).map((c) => c.id),
    later: soonFirst.filter((c) => !isSoon(c.id)).map((c) => c.id),
  }
}

describe('the order with nothing typed', () => {
  it("is the pick step's old order, on a fixed clock", () => {
    const was = oldOrder(WINDOWS, NOW)
    const is = ids(WINDOWS)
    expect(is.soon).toEqual(was.soon)
    expect(is.later).toEqual(was.later)
    // The fixture says something: a running contest and one this week lead, by start.
    expect(is.soon).toEqual(['arrlrtty', 'ilqp'])
    expect(is.later.slice(0, 3)).toEqual(['cqww_cw', 'wfd', 'arrlfd'])
    // Every shipped contest is listed exactly once.
    expect([...is.soon, ...is.later].sort()).toEqual(contestEntries().map((c) => c.id).sort())
  })

  it("lists the operator's own contests last, as the station lists them", () => {
    expect(ids(WINDOWS).yours).toEqual(['custom_club_sprint', 'custom_radio_day'])
    expect(groupContests(contestEntries(), MINE, WINDOWS, NOW).map((g) => g.key)).toEqual(['soon', 'later', 'yours'])
  })

  it('draws the seven-day line exactly where the old list drew it', () => {
    const at = (start: number) => ids([{ id: 'ilqp', startUnix: start, endUnix: start + DAY }])
    expect(at(NOW + SOON_SECS).soon).toEqual(['ilqp'])
    expect(at(NOW + SOON_SECS + 1).soon).toEqual([])
    expect(at(NOW + SOON_SECS + 1).later).toContain('ilqp')
  })

  it('with no dates known, everything is Later in the shipped order', () => {
    for (const windows of [null, []]) {
      expect(ids(windows).soon).toEqual([])
      expect(ids(windows).later).toEqual(contestEntries().map((c) => c.id))
      expect(ids(windows)).toMatchObject(oldOrder(windows, NOW))
    }
  })

  it("carries each row's name and window", () => {
    const rows = groupContests(contestEntries(), MINE, WINDOWS, NOW).flatMap((g) => g.rows)
    expect(rows.find((r) => r.id === 'ilqp')).toMatchObject({ name: 'Illinois QSO Party', window: WINDOWS[1] })
    expect(rows.find((r) => r.id === 'custom_radio_day')).toMatchObject({ name: 'Fête de la Radio', own: MINE[1] })
    expect(rows.find((r) => r.id === 'ilqp')!.own).toBeUndefined()
  })
})

describe('exclude', () => {
  it('leaves the named contests out and changes nothing else', () => {
    const all = ids(WINDOWS)
    const cut = ids(WINDOWS, '', ['arrlfd', 'wfd'])
    expect(cut.later).toEqual(all.later.filter((id) => id !== 'arrlfd' && id !== 'wfd'))
    expect(cut.soon).toEqual(all.soon)
    expect(cut.yours).toEqual(all.yours)
    // The control: both are listed when not excluded.
    expect(all.later).toEqual(expect.arrayContaining(['arrlfd', 'wfd']))
  })
})

describe('search', () => {
  const found = (query: string) => {
    const g = ids(WINDOWS, query)
    return [...g.soon, ...g.later, ...g.yours]
  }

  it('narrows inside the groups, keeping their order', () => {
    const g = ids(WINDOWS, 'arrl')
    const all = ids(WINDOWS)
    expect(g.soon).toEqual(['arrlrtty'])
    expect(g.later).toEqual(all.later.filter((id) => contestEntries().find((c) => c.id === id)!.name.includes('ARRL')))
    expect(g.later.length).toBeGreaterThan(3)
    expect(g.yours).toEqual([])
  })

  it('is blind to case and accents, and matches every word', () => {
    expect(found('ILLINOIS qso')).toEqual(['ilqp'])
    expect(found('party illinois')).toEqual(['ilqp'])
    expect(found('fete')).toEqual(['custom_radio_day'])
    expect(found('FÊTE radio')).toEqual(['custom_radio_day'])
    // An accent typed where the name has none is dropped too.
    expect(found('ìllinois')).toEqual(['ilqp'])
    // One word that is nowhere in the name fails the row.
    expect(found('illinois sprint')).toEqual([])
  })

  it('matches the short name, the badge and the id', () => {
    expect(found('ss cw')).toEqual(['arrlss_cw'])
    expect(found('rtty ru')).toEqual(['arrlrtty'])
    expect(found('ilqp')).toEqual(['ilqp'])
    expect(found('fdlr')).toEqual(['custom_radio_day'])
    expect(found('club_sprint')).toEqual(['custom_club_sprint'])
  })

  it('spaces around or inside the query are not words', () => {
    expect(found('   ')).toEqual(found(''))
    expect(found('  illinois   qso ')).toEqual(['ilqp'])
  })

  it('a query nothing matches lists nothing; the same query one letter shorter matches', () => {
    expect(found('illinoisx')).toEqual([])
    expect(found('illinois')).toEqual(['ilqp'])
  })
})
