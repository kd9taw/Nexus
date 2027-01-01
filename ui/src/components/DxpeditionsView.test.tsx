// @vitest-environment jsdom
//
// THE DXPEDITIONS SCREEN — on the air now, coming up, and the selected operation.
//
// The operator's report on the screen this replaces: a month calendar that was mostly empty cells, a
// Calendar/Details switch that changed nothing he could see, a long list of cards, and a lot of
// scrolling to learn what is on and what is coming. What is pinned here:
//   · every operation on the air is one ROW, worked or not, and the row itself says when the operator
//     can next work it;
//   · the detail panel is never empty at rest and follows a pick from the table or from the time line;
//   · nothing the cards and the list did is gone: Work (with the mode its announcement routes to), the
//     chase star, the wake-me alarm and its lead time, Show on map, the operation's page, the SuperFox
//     warning ahead of every Work button;
//   · the Calendar/Details switch is gone, and a filter that matches nothing says so.
import { describe, it, expect, vi, beforeEach, afterEach, beforeAll, afterAll } from 'vitest'
import { render, screen, cleanup, fireEvent, within, act } from '@testing-library/react'
import type { BandOutlook, CalendarEntry, DxpedWindow, NeedKind, PropagationSnapshot, SpotRow, WorkableCard } from '../types'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { needMeta } from '../propViz'
import { BASE_MODES, MODES, contrast, expandWith, parseRules, rgbHex, rootTokensFrom, toRgb } from '../cssCascade'

// Times print in UTC and local (features/zoneTime). This file pins UTC so both sides read alike
// and the expected strings stay plain; zoneTime.test.ts proves the local side in other zones.
const ZONE_PRIOR_TZ = process.env.TZ
beforeAll(() => {
  process.env.TZ = 'UTC'
})
afterAll(() => {
  if (ZONE_PRIOR_TZ === undefined) delete process.env.TZ
  else process.env.TZ = ZONE_PRIOR_TZ
})

const api = vi.hoisted(() => ({
  getDxpedWindows: vi.fn(async (): Promise<DxpedWindow[]> => []),
  openDxpedPage: vi.fn(async (_call: string, _url?: string | null) => {}),
}))
vi.mock('../api', async (importOriginal) => ({ ...(await importOriginal<typeof import('../api')>()), ...api }))

import { DxpeditionsView } from './DxpeditionsView'
import { alarmMap } from '../features/dxpedAlarm'
import { chasingSet } from '../features/dxpedChase'

// 2026-11-25 15:11 UTC.
const NOW_MS = Date.UTC(2026, 10, 25, 15, 11)
const NOW = NOW_MS / 1000
const DAY = 86_400

const outlook = (band: string, open: number[]): BandOutlook => ({
  band,
  workability: 'Good',
  score: 0.6,
  window: '',
  grayline: false,
  reliability: 30,
  hourly: Array.from({ length: 24 }, (_, h) => (open.includes(h) ? 0.6 : 0.05)),
})
const entry = (call: string, entity: string, start: number, end: number, need: NeedKind, extra: Partial<CalendarEntry> = {}): CalendarEntry => ({
  call,
  entity,
  region: 'Africa',
  startUnix: start,
  endUnix: end,
  bands: ['20m', '15m'],
  modes: ['CW'],
  octant: 'SE',
  bearingDeg: 137,
  distanceKm: 14_200,
  outlook: [],
  best: '20m Good 1800–20:00 UTC · 20:00 local',
  need,
  ...extra,
})
const card = (call: string, entity: string, band: string, status: WorkableCard['status'], extra: Partial<WorkableCard> = {}): WorkableCard => ({
  call,
  entity,
  need: 'NewBand',
  band,
  bearingDeg: 137,
  octant: 'SE',
  distanceKm: 14_200,
  status,
  likelihood: 'Good',
  likelihoodScore: 0.6,
  liveConfirmed: false,
  howToCall: 'Standard FT8 — call at your offset',
  windowHint: 'open now',
  priority: 10,
  modes: ['CW'],
  ...extra,
})

function snap(over: Partial<PropagationSnapshot['dxpeditions']> = {}): Pick<PropagationSnapshot, 'dxpeditions' | 'source' | 'asOf'> {
  return {
    source: 'live',
    asOf: NOW,
    dxpeditions: {
      active: ['VP8G', '3Y0K', 'J8W'],
      workableNow: [card('VP8G', 'South Georgia', '15m', 'WorkNow'), card('3Y0K', 'Bouvet', '20m', 'OpeningPredicted', { need: 'Atno' })],
      onAir: [
        entry('VP8G', 'South Georgia', NOW - 3 * DAY, NOW + 7 * DAY, 'NewBand'),
        entry('3Y0K', 'Bouvet', NOW - 2 * DAY, NOW + 14 * DAY, 'Atno', { website: 'https://example.org/3y0k', mostWantedRank: 2 }),
        entry('J8W', 'St Vincent', NOW - DAY, NOW + 4 * DAY, 'Satisfied', { bands: ['20m', '17m'] }),
      ],
      upcoming: [entry('FT4GL', 'Glorioso', NOW + 3 * DAY, NOW + 20 * DAY, 'Atno'), entry('5X1XA', 'Uganda', NOW + 20 * DAY, NOW + 30 * DAY, 'Satisfied')],
      ...over,
    },
  }
}
const WINDOWS: DxpedWindow[] = [
  { call: 'VP8G', engine: 'p533', best: '15m Good 1400–17:00 UTC · 17:00 local', outlook: [outlook('15m', [14, 15, 16])] },
  { call: '3Y0K', engine: 'p533', best: '20m Good 1800–20:00 UTC · 20:00 local', outlook: [outlook('20m', [18, 19])] },
  { call: 'J8W', engine: 'p533', best: '17m Good', outlook: [outlook('17m', [13, 14, 15, 16, 17, 18, 19, 20])] },
]

async function mount(s = snap(), props: Partial<Parameters<typeof DxpeditionsView>[0]> = {}) {
  const r = render(<DxpeditionsView snap={s} {...props} />)
  // The windows command answers on a microtask.
  await act(async () => {
    await Promise.resolve()
  })
  return r
}
const onAir = () => within(screen.getByRole('region', { name: 'On the air now' }))
const coming = () => within(screen.getByRole('region', { name: 'Coming up' }))
const detail = () => within(screen.getByRole('region', { name: 'Selected DXpedition' }))

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
  vi.setSystemTime(NOW_MS)
  api.getDxpedWindows.mockReset().mockResolvedValue(WINDOWS)
  api.openDxpedPage.mockClear()
  // The chase set, the alarms and the units are this computer's: each test starts with none.
  localStorage.clear()
  localStorage.setItem('nexus.units', 'metric')
  document.documentElement.setAttribute('data-viewport', 'lg')
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  document.documentElement.removeAttribute('data-viewport')
})

describe('On the air now', () => {
  it('one row per operation on the air, worked or not, in the order of the next chance, each saying its window', async () => {
    await mount(snap(), { onWorkSpot: vi.fn() })
    const rows = onAir().getAllByRole('row').slice(1)
    expect(rows.map((r) => within(r).getByRole('rowheader').textContent)).toEqual(['VP8G', 'J8W', '3Y0K'])
    expect(rows[0].textContent).toContain('OPEN NOW · 15m until 17:00')
    expect(rows[0].textContent).toContain('New band')
    expect(rows[0].textContent).toContain('South Georgia')
    // Worked on every band: no card, still a row with its window; open now, so it can still be worked.
    expect(rows[1].textContent).toContain('Worked')
    expect(rows[1].textContent).toContain('OPEN NOW · 17m until 21:00')
    expect(within(rows[1]).getByRole('button', { name: '▶ Work 17m' })).toBeTruthy()
    // EVERY ROW'S WORK BUTTON NAMES THE BAND ITS WINDOW NAMES, and its controls stand right after its call.
    for (const r of rows) {
      const work = within(r).queryByRole('button', { name: /Work/ })
      const band = /(\d+m)/.exec(r.querySelector('.dxped-window')!.textContent!)![1]
      expect(work?.textContent).toBe(`▶ Work ${band}`)
      expect(r.children[1].className).toBe('dxo-acts')
      expect(r.children[1].contains(work)).toBe(true)
    }
    expect(rows[2].textContent).toContain('20m · opens in 2 h 49 m')
    expect(rows[2].textContent).toContain('Never worked')
  })

  it('▶ Work hands the app the band and the mode the announcement routes to; it selects nothing', async () => {
    const onWorkSpot = vi.fn()
    await mount(snap(), { onWorkSpot })
    const jw = onAir().getByRole('button', { name: 'J8W' })
    fireEvent.click(jw)
    fireEvent.click(onAir().getByRole('button', { name: '▶ Work 15m' }))
    expect(onWorkSpot).toHaveBeenCalledWith({ call: 'VP8G', band: '15m', mode: 'CW', freqMhz: null })
    expect(jw.getAttribute('aria-pressed')).toBe('true')
  })

  it('the row’s star chases the operation, and its clock arms the alarm', async () => {
    await mount()
    const row = onAir().getByRole('button', { name: '3Y0K' }).closest('tr')!
    fireEvent.click(within(row).getByRole('button', { name: '☆' }))
    expect(chasingSet().has('3Y0K')).toBe(true)
    expect(within(row).getByRole('button', { name: '★' }).getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(within(row).getByRole('button', { name: '⏰' }))
    expect(alarmMap()['3Y0K']).toEqual({ leadMin: 15 })
  })

  it('a star set and an alarm armed in another window of Nexus are drawn here, so the next press does not take them away unseen', async () => {
    await mount()
    act(() => {
      for (const [key, value] of [['nexus.dxped.chasing', '["3Y0K"]'], ['nexus.dxped.alarms', '{"3Y0K":{"leadMin":30}}']]) {
        localStorage.setItem(key, value)
        window.dispatchEvent(new StorageEvent('storage', { key }))
      }
    })
    const row = onAir().getByRole('button', { name: '3Y0K' }).closest('tr')!
    expect(within(row).getByRole('button', { name: '★' }).getAttribute('aria-pressed')).toBe('true')
    expect(within(row).getByRole('button', { name: '⏰' }).getAttribute('aria-pressed')).toBe('true')
  })

  it('a station too old to send the announcements of what is on the air still draws its rows, from its cards', async () => {
    api.getDxpedWindows.mockResolvedValue([])
    await mount(snap({ onAir: undefined }))
    const rows = onAir().getAllByRole('row').slice(1)
    expect(rows.map((r) => within(r).getByRole('rowheader').textContent)).toEqual(['VP8G', '3Y0K', 'J8W'])
    expect(rows[0].textContent).toContain('OPEN NOW · 15m')
    expect(rows[2].textContent).toContain('Worked')
  })

  it('nothing on the air says so, and the detail opens on the first operation coming', async () => {
    await mount(snap({ active: [], workableNow: [], onAir: [] }))
    expect(onAir().getByText('No announced DXpedition is on the air right now.')).toBeTruthy()
    expect(detail().getByRole('heading', { name: /FT4GL/ })).toBeTruthy()
  })
})

describe('the selected operation', () => {
  it('is never empty at rest: it opens on the first row, with the answer as a sentence', async () => {
    await mount()
    expect(detail().getByRole('heading', { name: /VP8G/ })).toBeTruthy()
    expect(detail().getByText('A new band for you. Open now on 15m until 17:00 UTC · 17:00 local.')).toBeTruthy()
    // 3 days on the air already, 7 to go; both bearings from the one the station measured.
    expect(detail().getByText(/7 d left/)).toBeTruthy()
    expect(detail().getByText('137° short · 317° long · 14200 km')).toBeTruthy()
  })

  it('follows a pick from the table and from the time line', async () => {
    await mount()
    fireEvent.click(onAir().getByRole('button', { name: '3Y0K' }))
    expect(detail().getByText('Never worked. Your next window is 20m, opening at 18:00 UTC · 18:00 local.')).toBeTruthy()
    expect(detail().getByText('#2 most wanted')).toBeTruthy()
    fireEvent.click(coming().getByRole('button', { name: /FT4GL/ }))
    expect(detail().getByRole('heading', { name: /FT4GL/ })).toBeTruthy()
    expect(detail().getByText(/^Never worked\. Starts in 3 d, on /)).toBeTruthy()
    // An operation that has not started has nothing to work yet.
    expect(detail().queryByRole('button', { name: /Work/ })).toBeNull()
  })

  it('keeps every action the cards and the list had: Work per band, chase, the alarm and its lead, the map, the page', async () => {
    const onWorkSpot = vi.fn()
    const onShowOnMap = vi.fn()
    await mount(snap(), { onWorkSpot, onShowOnMap })
    fireEvent.click(onAir().getByRole('button', { name: '3Y0K' }))
    fireEvent.click(detail().getByRole('button', { name: '▶ Work 20m' }))
    expect(onWorkSpot).toHaveBeenCalledWith({ call: '3Y0K', band: '20m', mode: 'CW', freqMhz: null })
    fireEvent.click(detail().getByRole('button', { name: '☆ Chase' }))
    expect(chasingSet().has('3Y0K')).toBe(true)
    expect(detail().getByRole('button', { name: '★ Chasing' })).toBeTruthy()
    fireEvent.click(detail().getByRole('button', { name: '⏰ Wake me before the window' }))
    expect(detail().getByRole('button', { name: '⏰ Waking you 15 min before the window' })).toBeTruthy()
    fireEvent.change(detail().getByRole('combobox', { name: 'Alarm lead time' }), { target: { value: '30' } })
    expect(alarmMap()['3Y0K']).toEqual({ leadMin: 30 })
    fireEvent.click(detail().getByRole('button', { name: '◎ show on map' }))
    expect(onShowOnMap).toHaveBeenCalledWith('3Y0K')
    fireEvent.click(detail().getByRole('button', { name: '↗ Website' }))
    expect(api.openDxpedPage).toHaveBeenCalledWith('3Y0K', 'https://example.org/3y0k')
  })

  it('an operation that has not started says "Dates", not "On the air"; a contact still to confirm is pending, not a green tick', async () => {
    await mount(snap({ upcoming: [entry('FT4GL', 'Glorioso', NOW + 3 * DAY, NOW + 20 * DAY, 'Confirm')] }))
    fireEvent.click(coming().getByRole('button', { name: /FT4GL/ }))
    const terms = Array.from(detail().getByRole('heading', { name: /FT4GL/ }).closest('section')!.querySelectorAll('dt')).map((d) => d.textContent)
    expect(terms).toContain('Dates')
    expect(terms).not.toContain('On the air')
    const chip = document.querySelector<HTMLElement>('.dxped-detail .dxped-need')!
    expect(chip.textContent).toBe('◌ Not confirmed')
    expect(chip.style.color).toBe('var(--state-pending)')
  })

  it('a one-day operation says its one day, not the same day twice', async () => {
    const day = Date.UTC(2026, 11, 5) / 1000
    await mount(snap({ upcoming: [entry('FT4GL', 'Glorioso', day, day + DAY, 'Atno')] }))
    fireEvent.click(coming().getByRole('button', { name: /FT4GL/ }))
    const facts = document.querySelector('.dxped-detail .dxv-facts')!.textContent!
    expect(facts).toContain('DatesDec 5Bearing')
  })

  it('dates are written in the app’s language, not the computer’s', async () => {
    const { installCatalog, setLocale } = await import('../i18n')
    const { DE } = await import('../i18n/de')
    installCatalog('de', DE)
    setLocale('de')
    try {
      await mount()
      // 2026-11-22 in German: day first, "Nov." with its full stop.
      expect(document.querySelector('.dxped-detail .dxv-facts')!.textContent).toMatch(/22\. Nov\.? – 2\. Dez/)
    } finally {
      setLocale('en')
    }
  })

  it('SuperFox is said ahead of every Work button of the panel', async () => {
    await mount(snap({ workableNow: [card('VP8G', 'South Georgia', '15m', 'WorkNow', { ft8Mode: 'SuperFox' })] }), { onWorkSpot: vi.fn() })
    const warn = detail().getByText('Nexus does not decode SuperFox in this version — work this one in WSJT-X.')
    const work = detail().getByRole('button', { name: '▶ Work 15m' })
    expect(warn.compareDocumentPosition(work) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('a pick that leaves the lists falls back to the first row instead of an empty panel', async () => {
    const r = await mount()
    fireEvent.click(coming().getByRole('button', { name: /FT4GL/ }))
    r.rerender(<DxpeditionsView snap={snap({ upcoming: [] })} />)
    expect(detail().getByRole('heading', { name: /VP8G/ })).toBeTruthy()
  })
})

describe('Coming up', () => {
  it('is a time line that starts at what is coming once the operations on the air are turned off; the calendar switch is gone', async () => {
    localStorage.setItem('nexus.dxped.withOnAir.v1', '0')
    await mount()
    const calls = () => Array.from(document.querySelectorAll('.dxt-call')).map((n) => n.textContent)
    // The ones on the air have their table above: the first row here is the next to start.
    expect(calls()).toEqual(['FT4GL', '5X1XA'])
    expect(coming().getByRole('button', { name: /FT4GL/ }).textContent).toContain('in 3 d')
    const too = coming().getByRole('button', { name: 'On the air too' })
    expect(too.getAttribute('aria-pressed')).toBe('false')
    fireEvent.click(too)
    expect(too.getAttribute('aria-pressed')).toBe('true')
    expect(calls()).toEqual(['VP8G', '3Y0K', 'J8W', 'FT4GL', '5X1XA'])
    expect(coming().getByRole('button', { name: /VP8G/ }).textContent).toContain('on the air')
    expect(screen.queryAllByRole('tab')).toEqual([])
    expect(screen.queryAllByRole('tablist')).toEqual([])
  })

  it('shows the operations on the air too by default (#683), and remembers the operator’s choice', async () => {
    const calls = () => Array.from(document.querySelectorAll('.dxt-call')).map((n) => n.textContent)
    const r = await mount()
    const too = () => coming().getByRole('button', { name: 'On the air too' })
    expect(too().getAttribute('aria-pressed')).toBe('true')
    expect(calls()).toEqual(['VP8G', '3Y0K', 'J8W', 'FT4GL', '5X1XA'])
    fireEvent.click(too())
    expect(too().getAttribute('aria-pressed')).toBe('false')
    expect(calls()).toEqual(['FT4GL', '5X1XA'])
    // Another visit to the screen (or the pop-out) opens on the choice, not on the default.
    r.unmount()
    await mount()
    expect(too().getAttribute('aria-pressed')).toBe('false')
    fireEvent.click(too())
    r.unmount()
    cleanup()
    await mount()
    expect(too().getAttribute('aria-pressed')).toBe('true')
  })

  it('every bar stands inside its track, and the track shows eight weeks from a 1600 px window, six below', async () => {
    const r = await mount()
    for (const span of Array.from(document.querySelectorAll<HTMLElement>('.dxt-span'))) {
      const left = parseFloat(span.style.left)
      const width = parseFloat(span.style.width)
      expect(left).toBeGreaterThanOrEqual(0)
      expect(left + width).toBeLessThanOrEqual(100.001)
    }
    expect(document.querySelectorAll('.dxt-tick')).toHaveLength(8)
    r.unmount()
    document.documentElement.setAttribute('data-viewport', 'md')
    await mount()
    expect(document.querySelectorAll('.dxt-tick')).toHaveLength(6)
  })

  it('the filters: only what I need drops the worked ones, and a filter that matches nothing says so', async () => {
    localStorage.setItem('nexus.dxped.withOnAir.v1', '0') // the operations still to start alone
    await mount()
    fireEvent.click(coming().getByRole('button', { name: 'Only what I need' }))
    const calls = () => Array.from(document.querySelectorAll('.dxt-call')).map((n) => n.textContent)
    expect(calls()).toEqual(['FT4GL'])
    fireEvent.click(coming().getByRole('button', { name: 'All' }))
    expect(calls()).toEqual(['FT4GL', '5X1XA'])
    fireEvent.click(coming().getByRole('button', { name: 'Starting within 7 days' }))
    expect(calls()).toEqual(['FT4GL'])
    cleanup()
    await mount(snap({ active: [], workableNow: [], onAir: [], upcoming: [entry('5X1XA', 'Uganda', NOW + 20 * DAY, NOW + 30 * DAY, 'Satisfied')] }))
    fireEvent.click(coming().getByRole('button', { name: 'Only what I need' }))
    expect(coming().getByText('No operation matches this filter.')).toBeTruthy()
  })
})

const spot = (call: string, ageSecs: number, extra: Partial<SpotRow> = {}): SpotRow => ({
  call,
  entity: 'Bouvet',
  zone: 38,
  band: '20m',
  freqMhz: 14.024,
  mode: 'CW',
  spotter: 'ZS6XX',
  corroborators: [],
  ageSecs,
  comment: '',
  licensed: true,
  ...extra,
})

describe('recent spots of the selected operation (#683)', () => {
  const recent = () => within(detail().getByRole('region', { name: 'Recent spots' }))
  it('lists the newest spots of its call and of its portable forms, under the band-by-hour chart', async () => {
    const spots = [
      spot('3Y0K', 600, { spotter: 'DL1AA' }),
      spot('3Y0K/P', 60, { band: '15m', freqMhz: 21.074, mode: 'Digital', submode: 'FT8', spotter: 'W1AW' }),
      spot('LA/3Y0K', 1200, { spotter: 'G4XX' }),
      spot('3Y0KA', 30, { spotter: 'NOPE1' }),
      spot('VP8G', 10, { spotter: 'NOPE2' }),
    ]
    await mount(snap(), { spots })
    fireEvent.click(onAir().getByRole('button', { name: '3Y0K' }))
    const rows = recent().getAllByRole('row').slice(1) // the header row first
    expect(rows.map((r) => Array.from(r.querySelectorAll('td')).map((c) => c.textContent))).toEqual([
      ['15m', '21.074', 'FT8', 'W1AW', '1m'],
      ['20m', '14.024', 'CW', 'DL1AA', '10m'],
      ['20m', '14.024', 'CW', 'G4XX', '20m'],
    ])
    expect(detail().queryByText('NOPE1')).toBeNull()
    // Under the propagation prediction.
    const chart = detail().getByText('Today, band by hour (UTC)')
    expect(chart.compareDocumentPosition(detail().getByRole('region', { name: 'Recent spots' })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('shows at most five, newest first', async () => {
    const spots = Array.from({ length: 8 }, (_, i) => spot('3Y0K', (8 - i) * 60, { spotter: `K${i}AA` }))
    await mount(snap(), { spots })
    fireEvent.click(onAir().getByRole('button', { name: '3Y0K' }))
    const spotters = recent().getAllByRole('row').slice(1).map((r) => r.querySelectorAll('td')[3].textContent)
    expect(spotters).toEqual(['K7AA', 'K6AA', 'K5AA', 'K4AA', 'K3AA'])
  })

  it('says so honestly when the call has no spot in the window', async () => {
    await mount(snap(), { spots: [spot('VP8G', 10)] })
    fireEvent.click(onAir().getByRole('button', { name: '3Y0K' }))
    expect(recent().getByText('No spots in the last 20 minutes.')).toBeTruthy()
  })

  it('reads the feed once per feed and selection, not on every redraw (a contest weekend holds ~30k spots)', async () => {
    let passes = 0
    const counted = (rows: SpotRow[]): SpotRow[] => {
      const arr = [...rows]
      Object.defineProperty(arr, 'filter', {
        value(this: SpotRow[], ...args: Parameters<SpotRow[]['filter']>) {
          passes++
          return Array.prototype.filter.apply(this, args)
        },
      })
      return arr
    }
    const spots = counted([spot('3Y0K', 60), spot('VP8G', 10)])
    const r = await mount(snap(), { spots })
    fireEvent.click(onAir().getByRole('button', { name: '3Y0K' }))
    const afterPick = passes
    expect(afterPick).toBeGreaterThan(0)
    // The 300 ms snapshot redraws the screen with the same feed: no new pass over it.
    for (let i = 0; i < 3; i++) r.rerender(<DxpeditionsView snap={snap()} spots={spots} />)
    expect(passes).toBe(afterPick)
    // Another operation selected: one pass.
    fireEvent.click(onAir().getByRole('button', { name: 'VP8G' }))
    expect(passes).toBe(afterPick + 1)
  })

  it('is left out where the page has no spots at all (the hosted observation page)', async () => {
    await mount()
    fireEvent.click(onAir().getByRole('button', { name: '3Y0K' }))
    expect(detail().queryByRole('region', { name: 'Recent spots' })).toBeNull()
  })
})

describe('Never worked is red on this screen (#683)', () => {
  const read = (name: string) => readFileSync(resolve(process.cwd(), 'src', name), 'utf8').replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
  const RULES = parseRules(read('styles.css') + '\n' + read('cockpit-panes.css'))
  it('the table, the time line, its legend and the detail mark Never worked in red', async () => {
    localStorage.setItem('nexus.dxped.withOnAir.v1', '1')
    await mount()
    fireEvent.click(onAir().getByRole('button', { name: '3Y0K' }))
    const legend = Array.from(document.querySelectorAll('.dxt-legend li')).find((li) => li.textContent === 'Never worked')!
    expect((legend.querySelector('.dxt-swatch') as HTMLElement).style.background).toBe('var(--snr-weak)')
    const marks = Array.from(document.querySelectorAll<HTMLElement>('.dxped-need')).filter((n) => n.textContent?.includes('Never worked'))
    expect(marks.length).toBeGreaterThanOrEqual(2) // its row in the table and the detail
    for (const m of marks) expect(m.style.color).toBe('var(--snr-weak)')
    const bar = Array.from(document.querySelectorAll<HTMLElement>('.dxt-row')).find((r) => r.textContent?.includes('3Y0K'))!.querySelector<HTMLElement>('.dxt-span')!
    expect(bar.style.background).toBe('var(--snr-weak)')
    // Only here: the app's own all-time-new colour is unchanged everywhere else.
    expect(needMeta('Atno').cssVar).toBe('--status-new-entity')
  })

  it('that red is a red in every theme, and reads on the screen and on a selected row in each base theme', () => {
    const rgb = (raw: Map<string, string>, v: string) => toRgb(expandWith(raw, v).trim(), [0, 0, 0])
    for (const mode of MODES) {
      const red = rgb(rootTokensFrom(RULES, mode), 'var(--snr-weak)')
      expect(red, `${mode}: --snr-weak is not declared`).toBeTruthy()
      const [r, g, b] = red!
      expect(r, `${mode}: --snr-weak ${rgbHex(red!)} is not a red`).toBeGreaterThan(2 * Math.max(g, b)) // not orange, not magenta
    }
    // The word is lettered in it on the page and on the table's selected row. The 4.5:1 floor is held
    // in the base themes; a skin's own page is not measured here (no need colour of this screen is).
    for (const mode of BASE_MODES) {
      const raw = rootTokensFrom(RULES, mode)
      const red = rgb(raw, 'var(--snr-weak)')!
      for (const under of ['var(--bg)', 'color-mix(in srgb, var(--accent) 12%, var(--bg))']) {
        expect(contrast(red, rgb(raw, under)!), `${mode}: on ${under}`).toBeGreaterThanOrEqual(4.5)
      }
    }
  })
})
