// @vitest-environment jsdom
//
// A NEW SPOT REACHES THE SCREEN WHEN THE STATION HAS IT, through the REAL App. The snapshot says the spots
// changed (`spotsRev`); the Spots list and the needs are read then, and not when a 15 s and a 30 s timer
// next come round. The pacing itself is features/spotFeed.test.tsx's.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, cleanup, act } from '@testing-library/react'
import type { AppSnapshot, SpotRow } from './types'
import { getAllSpots, getNeedAlerts } from './api'
import { NEEDS_GAP_MS, SPOTS_GAP_MS } from './features/spotFeed'
import defaults from './components/__fixtures__/defaultSettings.json'

const snapshot = {
  mycall: 'W9XYZ',
  mygrid: 'EN52',
  mode: 'Normal',
  radio: {
    dialMhz: 14.074, band: '20m', catOk: true, sideband: 'USB', transmitting: false, txEnabled: false, txAllowed: true,
    rxOffsetHz: 1500, txOffsetHz: 1500, txLevel: 0.5, slot: 0, nextSlotMs: 9000, rxLevel: 0.2, smeterDb: -100, clockAgeSecs: 4,
  },
  aiCw: { enabled: false, status: '', text: '' },
  link: { tier: 'FT8', periodSecs: 15, snrDb: 0, dtSec: 0, freqHz: 1500, rv: 0, state: 'idle', quality: 1 },
  stations: [],
  conversations: [],
  activePeer: null,
  qso: null,
  fieldDay: null,
  recentDecodes: [],
  harqRescues: 0,
  hunt: null,
  b4MatchMode: false,
} as unknown as AppSnapshot

const spot = (call: string) =>
  ({
    call, entity: 'United States', zone: 5, state: null, band: '20m', freqMhz: 14.025, mode: 'CW', submode: 'CW',
    spotter: 'W3LPL', corroborators: [], ageSecs: 30, comment: '', licensed: true, spotterLocal: true,
  }) as unknown as SpotRow

const h = vi.hoisted(() => ({
  deliver: null as ((s: AppSnapshot) => void) | null,
  spots: [] as SpotRow[],
  needs: [] as unknown[],
}))

vi.mock('./api', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  const auto: Record<string, unknown> = {}
  for (const k of Object.keys(actual)) auto[k] = typeof actual[k] === 'function' ? vi.fn(async () => ({})) : actual[k]
  return {
    ...auto,
    clientStatus: vi.fn(async () => null),
    askLog: vi.fn(async () => {
      throw new Error('no log in this test')
    }),
    getSnapshot: vi.fn(async () => structuredClone(snapshot)),
    subscribeSnapshot: vi.fn((fn: (s: AppSnapshot) => void) => {
      h.deliver = fn
      return () => {
        h.deliver = null
      }
    }),
    getAwards: vi.fn(async () => ({ achievements: [] })),
    getJourney: vi.fn(async () => ({ firsts: [], feats: [], ladders: [] })),
    getSettings: vi.fn(async () => structuredClone(defaults)),
    getBandPlan: vi.fn(async () => []),
    getLicensedBandPlan: vi.fn(async () => []),
    getFdRuleset: vi.fn(async () => null),
    logOperators: vi.fn(async () => []),
    logActivations: vi.fn(async () => []),
    radioLaunchInfo: vi.fn(async () => ({ showPicker: false })),
    uiStateLoad: vi.fn(async () => ({})),
    uiStateSave: vi.fn(async () => ({})),
    getAllSpots: vi.fn(async () => h.spots),
    getNeedAlerts: vi.fn(async () => h.needs),
    getPropagation: vi.fn(async () => null),
    getFeedHealth: vi.fn(async () => null),
    getXrayNow: vi.fn(async () => null),
    getDxpedWindows: vi.fn(async () => []),
    getSatSchedule: vi.fn(async () => []),
    getSatTrackStatus: vi.fn(async () => null),
    getIssPass: vi.fn(async () => null),
    getTleStatus: vi.fn(async () => null),
    getKpForecast: vi.fn(async () => null),
    // The Conditions feeds the Spots box's pane context subscribes to: nothing to say.
    getBandOutlook: vi.fn(async () => null),
    getPathOutlook: vi.fn(async () => null),
    getArrivalOutlook: vi.fn(async () => null),
    getBestTimes: vi.fn(async () => null),
    getGettingOut: vi.fn(async () => null),
    getOtaSpots: vi.fn(async () => []),
    getPathRegions: vi.fn(async () => null),
    getSolarIndices: vi.fn(async () => null),
    getSolarRegions: vi.fn(async () => []),
    getSpaceWxScales: vi.fn(async () => null),
    setOperatingMode: vi.fn(async () => structuredClone(snapshot)),
    setArea: vi.fn(async () => structuredClone(snapshot)),
    setTier: vi.fn(async () => structuredClone(snapshot)),
    appVersion: vi.fn(async () => '0.0.0-test'),
  }
})
vi.mock('./toast', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  pushToast: vi.fn(),
  withErrorToast: vi.fn(async (action: () => Promise<unknown>) => action()),
}))
vi.mock('./components/Waterfall', () => ({ Waterfall: () => <div data-testid="waterfall" /> }))
vi.mock('./components/OperateCockpit', async (o) => ({ ...(await o<object>()), OperateCockpit: () => <div data-stub="operate" /> }))

import App from './App'

vi.setConfig({ testTimeout: 20_000 })

const need = (call: string) => ({
  call, entity: 'Japan', band: '20m', zone: 25, tags: ['NewBand'], priority: 50, headline: 'New band', mode: 'CW', freqMhz: 14.025,
  admittedAt: 1_800_000_000, evidence: 'heard by W3LPL', licensed: true,
})
const calls = (row: string) => [...document.querySelectorAll(row)].map((r) => r.querySelector('.np-call')?.textContent ?? '')
const poll = (spotsRev: number) => act(async () => h.deliver!({ ...structuredClone(snapshot), spotsRev }))
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))

beforeEach(() => {
  vi.useFakeTimers()
  localStorage.clear()
  localStorage.setItem('nexus.features.v1', JSON.stringify({ profile: 'custom', enabled: { logbook: true } }))
  localStorage.setItem('nexus.workspace', 'dx')
  h.spots = [spot('K1CW')]
  h.needs = [need('K1CW')]
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
  window.matchMedia = ((q: string) =>
    ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }) as unknown as MediaQueryList) as typeof window.matchMedia
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.clearAllMocks()
  h.deliver = null
})

describe('a spot the station has just taken', () => {
  it('is on the Spots list within a second, and with no new one the list is read only every 15 s', async () => {
    window.location.hash = '#spots'
    render(<App />)
    await pass(100)
    await poll(7)
    await pass(5_000)
    expect(calls('.sp-row'), 'premise: the list is up').toEqual([expect.stringContaining('K1CW')])

    h.spots = [spot('JA1XYZ'), spot('K1CW')]
    await poll(8)
    await pass(SPOTS_GAP_MS)
    expect(calls('.sp-row')).toHaveLength(2)

    vi.mocked(getAllSpots).mockClear()
    for (let s = 0; s < 30; s++) {
      await poll(8)
      await pass(1_000)
    }
    expect(vi.mocked(getAllSpots), 'a quiet band: the 15 s behind it alone').toHaveBeenCalledTimes(2)
  })

  it('on a screen with no list of spots, waits for the 15 s timer however busy the cluster, and is read as the Spots list opens', async () => {
    // The Needed board: a list of the needs, not of the spots.
    window.location.hash = '#needed'
    render(<App />)
    await pass(100)
    await poll(7)
    await pass(5_000)
    const lists = '.sp-grid, .bandmap, .bandstrip, .vfo-act, .ph-scope-canvas-wrap, .dxv-recent-spots, .avail'
    expect(
      [...document.querySelectorAll(lists)].filter((el) => !el.closest('[hidden]')),
      'premise: no list of spots on show (the hidden digital screens keep theirs)',
    ).toEqual([])
    vi.mocked(getAllSpots).mockClear()
    let rev = 8
    for (let s = 0; s < 30; s++) {
      await poll(rev++)
      await pass(1_000)
    }
    expect(vi.mocked(getAllSpots), 'a flood: the 15 s timer alone').toHaveBeenCalledTimes(2)

    h.spots = [spot('JA1XYZ'), spot('K1CW')]
    await poll(rev)
    await pass(SPOTS_GAP_MS)
    vi.mocked(getAllSpots).mockClear()
    const spotsButton = document.querySelector<HTMLElement>('button[data-section="spots"]')
    expect(spotsButton, 'premise: the Spots section has its button').not.toBeNull()
    await act(async () => spotsButton!.click())
    await pass(500)
    expect(vi.mocked(getAllSpots), 'read as the list opens').toHaveBeenCalledTimes(1)
    expect(calls('.sp-row')).toHaveLength(2)
  })

  it('is on the Needed board within the needs\u2019 own limit, and with no new one it is read only every 30 s', async () => {
    window.location.hash = '#needed'
    render(<App />)
    await pass(100)
    await poll(7)
    await pass(8_000)
    const rows = '.np-row:not(.np-header)'
    expect(calls(rows), 'premise: the board is up').toEqual([expect.stringContaining('K1CW')])

    h.needs = [need('JA1XYZ'), need('K1CW')]
    await poll(8)
    await pass(NEEDS_GAP_MS)
    expect(calls(rows)).toHaveLength(2)

    vi.mocked(getNeedAlerts).mockClear()
    for (let s = 0; s < 60; s++) {
      await poll(8)
      await pass(1_000)
    }
    expect(vi.mocked(getNeedAlerts), 'a quiet band: the 30 s behind it alone').toHaveBeenCalledTimes(2)
  })
})
