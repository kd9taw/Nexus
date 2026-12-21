// @vitest-environment jsdom
//
// THE DASHBOARD POP-OUT'S AVAILABLE NOW BOX FOLLOWS THE SPOTS AS THEY CHANGE, as the main window's does: a station just
// spotted is in it about a second after the station has it, read by the window's one spot feed (features/spotFeed),
// never by a poll of the box's own. ConnectView is cut down to the box, drawn from exactly what the window hands it.
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest'
import { render, cleanup, act } from '@testing-library/react'
import type { AppSnapshot, FieldDayStatus, SpotRow } from './types'
import type { PaneContext } from './components/connect/paneContext'
import { DetachedPanel } from './DetachedPanel'
import { AvailablePane } from './components/prop/AvailablePane'
import { SPOTS_GAP_MS } from './features/spotFeed'
import * as api from './api'

const h = vi.hoisted(() => ({ deliver: null as ((s: unknown) => void) | null, spots: [] as unknown[] }))

vi.mock('./api', async () => {
  const actual = await vi.importActual<Record<string, unknown>>('./api')
  const out: Record<string, unknown> = {}
  for (const k of Object.keys(actual)) out[k] = typeof actual[k] === 'function' ? vi.fn().mockResolvedValue(null) : actual[k]
  out.subscribeSnapshot = vi.fn((fn: (s: unknown) => void) => {
    h.deliver = fn
    return () => {}
  })
  for (const k of ['getBandPlan', 'getNeedAlerts']) out[k] = vi.fn().mockResolvedValue([])
  out.getAllSpots = vi.fn(async () => structuredClone(h.spots))
  return out
})

vi.mock('./components/ConnectView', () => ({
  ConnectView: (p: Pick<PaneContext, 'fieldDay' | 'spotsFeed'>) => (
    <AvailablePane ctx={{ fieldDay: p.fieldDay, spotsFeed: p.spotsFeed, focusBand: null, toggleFocusBand: () => {} } as unknown as PaneContext} />
  ),
}))

const contest = { running: true, state: 'idle', qsoCount: 0, sections: 0, points: 0, log: [], event: 'cqww', multCount: 0 } as unknown as FieldDayStatus
const spot = (call: string, ageSecs: number): SpotRow =>
  ({ call, entity: '', zone: 0, band: '20m', freqMhz: 14.02, mode: 'CW', spotter: 'W3LPL', corroborators: [], ageSecs, comment: '', licensed: true, contestMults: [{ id: 'zone', value: '40' }] }) as SpotRow
const snapshot = {
  mycall: 'W9XYZ', mygrid: 'EN52', mode: 'Normal',
  radio: { dialMhz: 14.074, band: '20m', catOk: true, sideband: 'USB', transmitting: false, txEnabled: false, txAllowed: true },
  link: { tier: 'FT8', periodSecs: 15 },
  stations: [], conversations: [], recentDecodes: [], fieldDay: contest,
} as unknown as AppSnapshot
const poll = (spotsRev: number) => act(async () => h.deliver!({ ...structuredClone(snapshot), spotsRev }))
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))
const listed = () => [...document.querySelectorAll('.avail-call')].map((c) => c.textContent)

beforeAll(() => {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
})
beforeEach(() => void vi.useFakeTimers())
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.clearAllMocks()
})

describe('the dashboard pop-out\u2019s Available now box', () => {
  it.each([
    ['with nothing on it yet', []],
    ['with a station on it', [spot('TF3CW', 30)]],
  ])('has a new spot within one revision, %s, and its window reads the spots no oftener than the gap', async (_s, first) => {
    h.spots = first
    render(<DetachedPanel panel="connect" />)
    await pass(100)
    await poll(1)
    await pass(2_000)
    expect(listed(), 'premise: the box has drawn what the station had').toEqual(first.map((s) => s.call))

    h.spots = [spot('ZD7BG', 5), ...first]
    await poll(2)
    await pass(SPOTS_GAP_MS)
    expect(listed()).toEqual(['ZD7BG', ...first.map((s) => s.call)])

    // A flood: the one feed at its own pace, no second reader.
    await pass(SPOTS_GAP_MS)
    vi.mocked(api.getAllSpots).mockClear()
    for (let s = 0; s < 20; s++) {
      await poll(3 + s)
      await pass(1_000)
    }
    // 20 s at one read a gap, the first and the last both counted.
    expect(vi.mocked(api.getAllSpots).mock.calls.length).toBeLessThanOrEqual(20_000 / SPOTS_GAP_MS + 1)
  })
})
