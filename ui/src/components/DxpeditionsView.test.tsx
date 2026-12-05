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
import type { BandOutlook, CalendarEntry, DxpedWindow, NeedKind, PropagationSnapshot, WorkableCard } from '../types'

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
  it('is a time line that starts at what is coming; the operations on the air join it on request; the calendar switch is gone', async () => {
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
