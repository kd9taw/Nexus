// @vitest-environment jsdom
//
// The main window announces an opening whoever asked the station first. This mounts the REAL App on
// a snapshot in which the opening is four minutes old, as it reads when a pop-out or another computer
// was the one that asked at the moment it opened: it is announced, once, and a band that is only
// listed as open is not. The station says it is new at every poll for ten minutes: no poll announces it again.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, render, cleanup, waitFor } from '@testing-library/react'
import type { AppSnapshot, PropagationSnapshot } from './types'

const snapshot = {
  mycall: 'KD9TAW',
  mygrid: 'EN52',
  mode: 'Normal',
  radio: {
    dialMhz: 14.074, band: '20m', catOk: true, sideband: 'USB', transmitting: false,
    txEnabled: false, txAllowed: true, rxOffsetHz: 1500, txOffsetHz: 1500, txLevel: 0.5, slot: 0,
  },
  aiCw: { enabled: false, status: '', text: '' },
  link: { tier: 'FT8', periodSecs: 15, snrDb: -8, dtSec: 0.1, freqHz: 1500, rv: 0, state: 'idle', quality: 1 },
  stations: [], conversations: [], activePeer: null, qso: null, fieldDay: null,
  recentDecodes: [], harqRescues: 0, logTick: 1, hunt: null,
} as unknown as AppSnapshot


vi.mock('./api', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  const auto: Record<string, unknown> = {}
  for (const k of Object.keys(actual)) {
    auto[k] = typeof actual[k] === 'function' ? vi.fn(async () => ({})) : actual[k]
  }
  return {
    ...auto,
    // A computer running its own station: the backend answers None, and the banner asks once. The
    // catch-all's `{}` would read as driving a remote station, asked every half second.
    clientStatus: vi.fn(async () => null),
    askLog: vi.fn(async () => {
      throw new Error('no log in this test')
    }),
    getSnapshot: vi.fn(async () => snapshot),
    subscribeSnapshot: vi.fn(() => () => {}),
    getAwards: vi.fn(async () => ({ achievements: [] })),
    getJourney: vi.fn(async () => ({ firsts: [], feats: [], ladders: [] })),
    getSettings: vi.fn(async () => null),
    getBandPlan: vi.fn(async () => []),
    getLicensedBandPlan: vi.fn(async () => []),
    getFdRuleset: vi.fn(async () => null),
    logOperators: vi.fn(async () => []),
    logActivations: vi.fn(async () => []),
    radioLaunchInfo: vi.fn(async () => ({ showPicker: false })),
    getKpForecast: vi.fn(async () => ({ points: [] })),
    uiStateLoad: vi.fn(async () => ({})),
    uiStateSave: vi.fn(async () => ({})),
    getAllSpots: vi.fn(async () => []),
    getNeedAlerts: vi.fn(async () => []),
    getOtaSpots: vi.fn(async () => []),
    getActivation: vi.fn(async () => ({ program: null, reference: null, qsoCount: 0 })),
    parksCount: vi.fn(async () => 0),
    huntedParksCount: vi.fn(async () => 0),
    getPropagation: vi.fn(async () => PROP),
    getFeedHealth: vi.fn(async () => null),
    getXrayNow: vi.fn(async () => null),
    getDxpedWindows: vi.fn(async () => []),
    getBandOutlook: vi.fn(async () => ({ bands: [], asOf: 0 })),
    getGettingOut: vi.fn(async () => null),
    getPathOutlook: vi.fn(async () => null),
    getSpaceWxScales: vi.fn(async () => ({ scales: null, alerts: [] })),
    getKc2gMuf: vi.fn(async () => []),
    getAurora: vi.fn(async () => null),
    getDeclination: vi.fn(async () => null),
    getPca: vi.fn(async () => null),
    getSatellites: vi.fn(async () => null),
    getOtaMapSpots: vi.fn(async () => []),
    getPotaActivator: vi.fn(async () => ({ calls: [], parks: [] })),
    getLogStats: vi.fn(async () => null),
    getContests: vi.fn(async () => []),
    getSatSchedule: vi.fn(async () => []),
    getSatTrackStatus: vi.fn(async () => null),
    getIssPass: vi.fn(async () => null),
    getTleStatus: vi.fn(async () => null),
    setOperatingMode: vi.fn(async () => snapshot),
    setArea: vi.fn(async () => snapshot),
    appVersion: vi.fn(async () => '0.0.0-test'),
    openPanelWindow: vi.fn(async () => {}),
  }
})
vi.mock('./announce', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  announce: vi.fn(),
}))
vi.mock('./components/Waterfall', () => ({ Waterfall: () => <div data-testid="waterfall" /> }))

import App from './App'
import { getPropagation } from './api'
import { pastTheSwitch } from './components/ConnectView.testkit'

// A mount of the whole App takes seconds on a loaded box (App.connectBoards.test.tsx's budget).
const BUDGET = 30_000

beforeEach(() => {
  localStorage.clear()
  pastTheSwitch()
  sessionStorage.clear()
  localStorage.setItem('nexus.features.v1', JSON.stringify({ profile: 'custom', enabled: { spots: true } }))
  localStorage.setItem('nexus.connect.autopop', 'off')
  localStorage.setItem('nexus.needed.autopop', 'off')
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver
  window.matchMedia = ((q: string) => ({
    matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {},
  }) as unknown as MediaQueryList) as typeof window.matchMedia
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.clearAllMocks()
})

const opening = (band: string, openedUtc: number | null) => ({
  band, mode: 'Sporadic-E', octant: 'SE', bearingDeg: 135, maxKm: 1300, typicalKm: 1200, openedUtc,
  probability: 0.9, stations: 14, confidence: 'Strong', confidenceScore: 0.9, reciprocalPairs: 0,
  anomalyZ: 40, onsetSecs: openedUtc == null ? 0 : 240, isNew: openedUtc != null, note: '',
})
const PROP = {
  asOf: 0,
  source: 'live',
  advisory: { bands: [] },
  openings: [opening('6m', Math.round(Date.now() / 1000) - 240), opening('4m', null)],
  dxpeditions: { workableNow: [], active: [], upcoming: [] },
  spaceWx: { sfi: 100, kp: 1, aIndex: 5, xrayClass: 'B1.0', flare: false, fetched: true, xrayAt: null },
} as unknown as PropagationSnapshot

describe('the opening alert in the main window', () => {
  it('announces an opening that another window asked about first, and not a band that is only listed', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
    window.location.hash = '#spots'
    // Every pop-up counts, also one that has gone again or took the place of another.
    const popped: string[] = []
    const watch = new MutationObserver((ms) => {
      for (const m of ms) for (const n of m.addedNodes) if (n instanceof Element) for (const e of [n, ...n.querySelectorAll('.ui-toast')]) if (e.matches('.ui-toast')) popped.push(e.textContent ?? '')
    })
    watch.observe(document.body, { childList: true, subtree: true })
    render(<App />)
    await waitFor(() => expect(document.body.textContent).toContain('SPORADIC-E'), { timeout: 10_000 })
    const alerts = [...document.querySelectorAll('.ui-toast')].map((e) => e.textContent ?? '')
    expect(alerts.filter((x) => x.includes('6m')), alerts.join(' / ')).toHaveLength(1)
    expect(alerts.filter((x) => x.includes('4m'))).toHaveLength(0)
    const asked = vi.mocked(getPropagation).mock.calls.length
    for (let i = 0; i < 4; i++) await act(async () => { await vi.advanceTimersByTimeAsync(30_000) })
    expect(vi.mocked(getPropagation).mock.calls.length, 'control: four more polls, each with the opening as new').toBeGreaterThanOrEqual(asked + 4)
    watch.disconnect()
    expect(popped.filter((x) => x.includes('6m')), popped.join(' / ')).toHaveLength(1)
  }, BUDGET)
})
