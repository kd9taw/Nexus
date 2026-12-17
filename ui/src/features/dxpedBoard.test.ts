import { describe, it, expect } from 'vitest'
import type { BandOutlook, CalendarEntry, DxpedWindow, FeedHealth, NeedKind, SpotRow, WorkableCard } from '../types'
import { announcedOutlook, dayStrip, hasSpotFeed, nextWindow, onAirRows, passesFilter, recentSpotsOf, strongestNeed, timeline } from './dxpedBoard'

// 2026-11-25 15:11 UTC.
const NOW = Date.UTC(2026, 10, 25, 15, 11) / 1000
const HOUR_START = Date.UTC(2026, 10, 25, 15) / 1000
const TODAY = Date.UTC(2026, 10, 25) / 1000
const DAY = 86_400

/** An outlook open (0.6) in the UTC hours listed, closed (0.05) in the rest. */
function outlook(band: string, open: number[], level = 0.6): BandOutlook {
  return { band, workability: 'Good', score: level, window: '', grayline: false, reliability: 0, hourly: Array.from({ length: 24 }, (_, h) => (open.includes(h) ? level : 0.05)) }
}
const win = (call: string, o: BandOutlook[]): DxpedWindow => ({ call, engine: 'p533', best: '', outlook: o })

function entry(call: string, startUnix: number, endUnix: number, need: NeedKind | null = 'Atno', o: BandOutlook[] = []): CalendarEntry {
  return { call, entity: `${call} land`, region: 'Africa', startUnix, endUnix, bands: ['20m', '17m', '15m'], modes: ['CW'], octant: 'E', bearingDeg: 90, distanceKm: 9000, outlook: o, best: '', need }
}
function card(call: string, band: string, status: WorkableCard['status'], need: NeedKind = 'NewBand'): WorkableCard {
  return { call, entity: `${call} land`, need, band, bearingDeg: 90, octant: 'E', distanceKm: 9000, status, likelihood: 'Good', likelihoodScore: 0.6, liveConfirmed: false, howToCall: '', windowHint: 'best 1800–2000Z', priority: 1 }
}

describe('the next window, read from a band-by-hour outlook', () => {
  it('open now: the band strongest THIS hour, until its run of open hours ends', () => {
    // 15 m is open 14–17 at 0.6; 20 m has the better day (0.9) but only from 18.
    const n = nextWindow([outlook('20m', [18, 19, 20], 0.9), outlook('15m', [14, 15, 16, 17])], NOW)
    expect(n).toEqual({ kind: 'open', band: '15m', untilUnix: HOUR_START + 3 * 3600 })
  })

  it('closed now: the earliest hour any band opens, and that band', () => {
    const n = nextWindow([outlook('20m', [18, 19]), outlook('40m', [22, 23, 0])], NOW)
    expect(n).toEqual({ kind: 'opens', band: '20m', atUnix: HOUR_START + 3 * 3600 })
  })

  it('an opening after midnight UTC is tomorrow’s hour, not one already past', () => {
    const n = nextWindow([outlook('40m', [3, 4])], NOW)
    expect(n).toEqual({ kind: 'opens', band: '40m', atUnix: TODAY + DAY + 3 * 3600 })
  })

  it('open round the clock has no end to name; no open hour is "none"; no outlook is "unknown"', () => {
    expect(nextWindow([outlook('20m', Array.from({ length: 24 }, (_, h) => h))], NOW)).toEqual({ kind: 'open', band: '20m', untilUnix: null })
    expect(nextWindow([outlook('20m', [])], NOW)).toEqual({ kind: 'none' })
    expect(nextWindow([], NOW)).toEqual({ kind: 'unknown' })
    // A row of the wrong length is not a day: it is not read.
    expect(nextWindow([{ ...outlook('20m', [15]), hourly: [1, 1, 1] }], NOW)).toEqual({ kind: 'unknown' })
  })

  it('the day strip is each hour’s best over the bands', () => {
    const s = dayStrip([outlook('20m', [18], 0.9), outlook('15m', [15])])!
    expect(s).toHaveLength(24)
    expect([s[15], s[18], s[3]]).toEqual([0.6, 0.9, 0.05])
    expect(dayStrip([])).toBeNull()
  })
})

describe('the rows of On the air now', () => {
  it('one row per operation on the air, worked or not, in the order of the next chance', () => {
    const dash = {
      active: ['J8W', '3Y0K', 'VP8G', 'T32AZ'],
      workableNow: [card('VP8G', '15m', 'WorkNow', 'NewBand'), card('3Y0K', '20m', 'OpeningPredicted', 'Atno'), card('T32AZ', '20m', 'NotOpen', 'NewMode')],
      onAir: [entry('J8W', NOW - DAY, NOW + 4 * DAY, 'Satisfied'), entry('3Y0K', NOW - 2 * DAY, NOW + 14 * DAY, 'Atno'), entry('VP8G', NOW - DAY, NOW + 7 * DAY, 'NewBand'), entry('T32AZ', NOW - DAY, NOW + 5 * DAY, 'NewMode')],
    }
    const windows = new Map([
      ['J8W', win('J8W', [outlook('17m', [13, 14, 15, 16, 17, 18, 19, 20])])],
      ['3Y0K', win('3Y0K', [outlook('20m', [18, 19, 20])])],
      ['VP8G', win('VP8G', [outlook('15m', [14, 15, 16])])],
      ['T32AZ', win('T32AZ', [outlook('20m', [3, 4])])],
    ])
    const rows = onAirRows(dash, windows, NOW)
    // Open now first, the stronger need first; then by how soon the window opens.
    expect(rows.map((r) => r.call)).toEqual(['VP8G', 'J8W', '3Y0K', 'T32AZ'])
    expect(rows.map((r) => r.next.kind)).toEqual(['open', 'open', 'opens', 'opens'])
    // The worked one has no card and is still a whole row: its entity, its end date, its day.
    const j8 = rows[1]
    expect(j8.cards).toEqual([])
    // Worked on every band and open now: it can still be worked, on the window's band.
    expect(j8.work).toEqual({ call: 'J8W', band: '17m', modes: ['CW'] })
    expect([j8.entity, j8.need, j8.entry?.endUnix]).toEqual(['J8W land', 'Satisfied', NOW + 4 * DAY])
    expect(j8.strip).toHaveLength(24)
    // Work works the window's own band: open now, or opening later on a band still needed.
    expect(rows[0].work?.band).toBe('15m')
    expect(rows[2].work?.band).toBe('20m')
    expect(rows[3].work?.band).toBe('20m')
    for (const r of rows) if (r.work && (r.next.kind === 'open' || r.next.kind === 'opens')) expect(r.work.band).toBe(r.next.band)
  })

  it('the window names only a band the operation announced, however open the model calls another', () => {
    // Announced on 20 m and 30 m. The model sweeps every band and calls 10 m open now.
    const e = { ...entry('T32AZ', NOW - DAY, NOW + 5 * DAY, 'NewMode'), bands: ['20m', '30m'] }
    const dash = { active: ['T32AZ'], workableNow: [card('T32AZ', '20m', 'OpeningPredicted', 'NewMode')], onAir: [e] }
    const windows = new Map([['T32AZ', win('T32AZ', [outlook('10m', [14, 15, 16], 0.9), outlook('20m', [3, 4]), outlook('30m', [2, 3, 4, 5])])]])
    const [row] = onAirRows(dash, windows, NOW)
    expect(row.next).toEqual({ kind: 'opens', band: '20m', atUnix: TODAY + DAY + 3 * 3600 })
    expect(row.work).toEqual({ call: 'T32AZ', band: '20m', modes: ['CW'] })
    expect(row.outlook.map((o) => o.band)).toEqual(['20m', '30m'])
    expect(row.strip![15]).toBe(0.05)
    expect(announcedOutlook([outlook('10m', [1])], [])).toHaveLength(1)
  })

  it('a band still needed comes first: its window is the row’s while it opens today; else any announced band’s', () => {
    // 17 m (worked) is open now; 20 m (needed) opens at 18.
    const e = { ...entry('VP8G', NOW - DAY, NOW + 5 * DAY, 'NewBand'), bands: ['20m', '17m'] }
    const windows = new Map([['VP8G', win('VP8G', [outlook('17m', [14, 15, 16]), outlook('20m', [18, 19])])]])
    const needed = onAirRows({ active: ['VP8G'], workableNow: [card('VP8G', '20m', 'OpeningPredicted')], onAir: [e] }, windows, NOW)[0]
    expect(needed.next).toMatchObject({ kind: 'opens', band: '20m' })
    expect(needed.work?.band).toBe('20m')
    // The needed band has no opening today: the row falls back to what is open.
    const closed = new Map([['VP8G', win('VP8G', [outlook('17m', [14, 15, 16]), outlook('20m', [])])]])
    const other = onAirRows({ active: ['VP8G'], workableNow: [card('VP8G', '20m', 'NotOpen')], onAir: [e] }, closed, NOW)[0]
    expect(other.next).toMatchObject({ kind: 'open', band: '17m' })
    expect(other.work?.band).toBe('17m')
  })

  it('live reports toward its region outrank a model that calls the band closed', () => {
    const e = { ...entry('VP8G', NOW - DAY, NOW + 5 * DAY, 'NewBand'), bands: ['20m'] }
    const dash = { active: ['VP8G'], workableNow: [{ ...card('VP8G', '20m', 'WorkNow'), liveConfirmed: true }], onAir: [e] }
    const [row] = onAirRows(dash, new Map([['VP8G', win('VP8G', [outlook('20m', [22])])]]), NOW)
    expect(row.next).toMatchObject({ kind: 'card', open: true, band: '20m' })
    expect(row.work?.band).toBe('20m')
  })

  it('no window, no Work: an operation with no opening today offers nothing to press', () => {
    const e = { ...entry('3Y0K', NOW - DAY, NOW + 5 * DAY, 'Atno'), bands: ['20m'] }
    const [row] = onAirRows({ active: ['3Y0K'], workableNow: [card('3Y0K', '20m', 'NotOpen', 'Atno')], onAir: [e] }, new Map([['3Y0K', win('3Y0K', [outlook('20m', [])])]]), NOW)
    expect(row.next).toEqual({ kind: 'none' })
    expect(row.work).toBeNull()
  })

  it('a station too old to send `onAir` is read from its cards and its active calls', () => {
    const dash = { active: ['VP8G', 'J8W'], workableNow: [card('VP8G', '15m', 'WorkNow', 'NewBand'), card('VP8G', '20m', 'OpeningPredicted', 'Atno')] }
    const rows = onAirRows(dash, new Map(), NOW)
    expect(rows.map((r) => r.call)).toEqual(['VP8G', 'J8W'])
    expect(rows[0].entry).toBeNull()
    expect(rows[0].entity).toBe('VP8G land')
    // The strongest need over its cards, and what its card says of the window.
    expect(rows[0].need).toBe('Atno')
    expect(rows[0].next).toEqual({ kind: 'card', open: true, band: '15m', hint: 'best 1800–2000Z' })
    // Active with no card: nothing left to work.
    expect(rows[1].need).toBe('Satisfied')
    expect(rows[1].next).toEqual({ kind: 'unknown' })
  })

  it('with no modelled window the announcement’s own outlook is read', () => {
    const dash = { active: ['3Y0K'], workableNow: [], onAir: [entry('3Y0K', NOW - DAY, NOW + DAY, 'Atno', [outlook('20m', [18])])] }
    expect(onAirRows(dash, new Map(), NOW)[0].next).toEqual({ kind: 'opens', band: '20m', atUnix: HOUR_START + 3 * 3600 })
  })

  it('the strongest need', () => {
    expect(strongestNeed(['Confirm', 'NewBand', 'Satisfied'])).toBe('NewBand')
    expect(strongestNeed([null, undefined])).toBeNull()
  })
})

describe('the time line of Coming up', () => {
  const list = [
    entry('FT4GL', TODAY + 3 * DAY, TODAY + 24 * DAY, 'Atno'),
    entry('VP8G', TODAY - 3 * DAY, TODAY + 7 * DAY, 'NewBand'),
    entry('OLD', TODAY - 20 * DAY, TODAY - 2 * DAY, 'Atno'),
    entry('LONG', TODAY - 30 * DAY, TODAY + 300 * DAY, 'Satisfied'),
    entry('H40WA', TODAY + 80 * DAY, TODAY + 90 * DAY, 'NewMode'),
  ]

  it('every operation still to end, by start; one that has ended is not listed', () => {
    const t = timeline(list, NOW, 8, true)
    expect(t.rows.map((r) => r.entry.call)).toEqual(['LONG', 'VP8G', 'FT4GL', 'H40WA'])
  })

  it('a bar stays on its track: clipped at both ends, and absent when the operation is past the last week', () => {
    const t = timeline(list, NOW, 8, true)
    for (const r of t.rows) {
      if (!r.bar) continue
      expect(r.bar.left).toBeGreaterThanOrEqual(0)
      expect(r.bar.left + r.bar.width).toBeLessThanOrEqual(1 + 1e-9)
      expect(r.bar.width).toBeGreaterThan(0)
    }
    const by = Object.fromEntries(t.rows.map((r) => [r.entry.call, r]))
    expect(by.LONG.bar).toMatchObject({ left: 0, cutLeft: true, cutRight: true })
    expect(by.LONG.bar!.width).toBeCloseTo(1)
    expect(by.VP8G.bar).toMatchObject({ cutLeft: false, cutRight: false })
    expect(by.H40WA.bar).toBeNull()
  })

  it('"now" stands a week into the track, ticks are weekly from today, and a later start says in how many days', () => {
    const t = timeline(list, NOW, 8, true)
    expect(t.startUnix).toBe(TODAY - 7 * DAY)
    expect(t.endUnix).toBe(TODAY + 56 * DAY)
    expect(t.now).toBeCloseTo((7 * DAY + (NOW - TODAY)) / (63 * DAY))
    expect(t.ticks.map((k) => k.unix)).toEqual(Array.from({ length: 8 }, (_, i) => TODAY + i * 7 * DAY))
    const by = Object.fromEntries(t.rows.map((r) => [r.entry.call, r]))
    expect([by.VP8G.onAir, by.VP8G.startsInDays]).toEqual([true, null])
    // Starts at midnight three days on: under three days away, said as "in 3 d".
    expect([by.FT4GL.onAir, by.FT4GL.startsInDays]).toEqual([false, 3])
  })

  it('by default it starts at what is coming: the operations on the air have their table, and the track starts today', () => {
    const t = timeline(list, NOW, 8)
    expect(t.rows.map((r) => r.entry.call)).toEqual(['FT4GL', 'H40WA'])
    expect(t.startUnix).toBe(TODAY)
    expect(t.endUnix).toBe(TODAY + 56 * DAY)
    expect(t.rows.every((r) => !r.onAir)).toBe(true)
  })

  it('an operation listed twice (on the air and coming) is one row', () => {
    const e = entry('VP8G', TODAY - 3 * DAY, TODAY + 7 * DAY)
    expect(timeline([e, { ...e }], NOW, 6, true).rows).toHaveLength(1)
  })

  it('the filters: what I still need keeps the unjudged, soon is a start within seven days', () => {
    const [ft4, vp8, , long, h40] = list
    expect([ft4, vp8, long, h40].map((e) => passesFilter(e, 'needed', NOW))).toEqual([true, true, false, true])
    expect(passesFilter(entry('X', NOW, NOW + DAY, null), 'needed', NOW)).toBe(true)
    expect([ft4, vp8, long, h40].map((e) => passesFilter(e, 'soon', NOW))).toEqual([true, true, true, false])
    expect(passesFilter(h40, 'all', NOW)).toBe(true)
  })
})

describe('the recent spots of one operation (#683)', () => {
  const spot = (call: string, ageSecs: number): SpotRow => ({ call, entity: '', zone: 0, band: '20m', freqMhz: 14.024, mode: 'CW', spotter: `S${ageSecs}`, corroborators: [], ageSecs, comment: '', licensed: true })
  it('matches the call and its portable forms, never a longer call that starts the same', () => {
    const rows = [spot('3Y0K', 5), spot('3y0k/p', 6), spot('3Y0K/MM', 7), spot('LA/3Y0K', 8), spot('3Y0KA', 1), spot('K3Y0K', 2), spot('3Y0', 3)]
    expect(recentSpotsOf(rows, '3Y0K').map((s) => s.call)).toEqual(['3Y0K', '3y0k/p', '3Y0K/MM', 'LA/3Y0K'])
  })
  it('newest first, a spot of unknown age last, and at most the number asked for', () => {
    const rows = [spot('3Y0K', 300), spot('3Y0K', -1), spot('3Y0K', 60), spot('3Y0K', 120)]
    expect(recentSpotsOf(rows, '3Y0K').map((s) => s.ageSecs)).toEqual([60, 120, 300, -1])
    expect(recentSpotsOf(rows, '3Y0K', 2).map((s) => s.ageSecs)).toEqual([60, 120])
  })
})

describe('hasSpotFeed', () => {
  const health = (enabled: boolean) => ({ cluster: { enabled, lastEventSecs: null, state: enabled ? 'live' : 'off' } }) as FeedHealth
  const on = { clusterEnabled: true, unassistedMode: false }
  it('is on only with spot networks on, Unassisted mode off and the feed running', () => {
    expect(hasSpotFeed(on, health(true))).toBe(true)
    expect(hasSpotFeed({ ...on, clusterEnabled: false }, health(true)), 'networks switched off; the daemon still runs').toBe(false)
    expect(hasSpotFeed({ ...on, unassistedMode: true }, health(true)), 'Unassisted').toBe(false)
    expect(hasSpotFeed(on, health(false)), 'no callsign yet: the feed never started').toBe(false)
    expect(hasSpotFeed(null, health(true)), 'settings not read yet').toBe(false)
    expect(hasSpotFeed(on, null), 'health not read yet').toBe(false)
    expect(hasSpotFeed({ clusterEnabled: true }, health(true)), 'a station that never set Unassisted').toBe(true)
  })
})
