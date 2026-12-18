// @vitest-environment jsdom
//
// THE DXPEDITIONS SCREEN'S RECENT SPOTS ARE LEFT OUT WHERE THE STATION HAS NO SPOT FEED (#683), in the
// main window as in its pop-out (DetachedPanel.dxpedSpots.test.tsx). The detail draws the part whenever
// it is handed a list and says "No spots in the last 20 minutes." over an empty one, which a DX chaser
// reads as "nobody is hearing the operation" on a station whose feed is off: spot networks off,
// Unassisted mode declared, or no callsign yet (the feed never started). The REAL App is mounted on the
// screen with the backend stubbed (App.conditionsName.test.tsx's backend); the view is a probe that
// records what it was handed.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, cleanup, waitFor } from '@testing-library/react'
import type { AppSnapshot, FeedHealth, Settings, SpotRow } from './types'

const SPOTS = [{ call: '3Y0K', band: '20m', freqMhz: 14.024, mode: 'CW', spotter: 'W3LPL', ageSecs: 30 }] as unknown as SpotRow[]
const feed = (enabled: boolean): FeedHealth =>
  ({
    cluster: { enabled, lastEventSecs: enabled ? 5 : null, state: enabled ? 'live' : 'off' },
    pskr: { enabled: false, lastEventSecs: null, state: 'off' },
    phoneCluster: { enabled: false, lastEventSecs: null, state: 'off' },
    phoneClusterHost: null,
    phoneSpotsSeen: 0,
  }) as FeedHealth
const backend = vi.hoisted(() => ({ settings: null as unknown, health: null as unknown, handed: [] as unknown[] }))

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

// App.connectBoards.test.tsx's backend: what Conditions and Spots read as they mount, shaped so they
// mount cleanly.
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
    getSettings: vi.fn(async () => backend.settings),
    getBandPlan: vi.fn(async () => []),
    getLicensedBandPlan: vi.fn(async () => []),
    getFdRuleset: vi.fn(async () => null),
    logOperators: vi.fn(async () => []),
    logActivations: vi.fn(async () => []),
    radioLaunchInfo: vi.fn(async () => ({ showPicker: false })),
    getKpForecast: vi.fn(async () => ({ points: [] })),
    uiStateLoad: vi.fn(async () => ({})),
    uiStateSave: vi.fn(async () => ({})),
    getAllSpots: vi.fn(async () => SPOTS),
    getNeedAlerts: vi.fn(async () => []),
    getOtaSpots: vi.fn(async () => []),
    getActivation: vi.fn(async () => ({ program: null, reference: null, qsoCount: 0 })),
    parksCount: vi.fn(async () => 0),
    huntedParksCount: vi.fn(async () => 0),
    getPropagation: vi.fn(async () => null),
    getFeedHealth: vi.fn(async () => backend.health),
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
vi.mock('./components/Waterfall', () => ({ Waterfall: () => <div data-testid="waterfall" /> }))
vi.mock('./components/DxpeditionsView', () => ({
  DxpeditionsView: (p: { spots?: readonly SpotRow[] }) => {
    backend.handed.push(p.spots)
    return <div data-testid="dxped" />
  },
}))

import App from './App'
import * as api from './api'
import { pastTheSwitch } from './components/ConnectView.testkit'

// A mount of the whole App takes seconds on a loaded box (App.connectBoards.test.tsx's budget).
const BUDGET = 30_000

const settings = (over: Partial<Settings>) => ({ clusterEnabled: true, unassistedMode: false, ...over }) as Settings

beforeEach(() => {
  localStorage.clear()
  pastTheSwitch()
  sessionStorage.clear()
  localStorage.setItem('nexus.features.v1', JSON.stringify({ profile: 'custom', enabled: { dxped: true } }))
  localStorage.setItem('nexus.connect.autopop', 'off')
  localStorage.setItem('nexus.needed.autopop', 'off')
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver
  window.matchMedia = ((q: string) => ({
    matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {},
  }) as unknown as MediaQueryList) as typeof window.matchMedia
  backend.handed = []
  backend.settings = settings({})
  backend.health = feed(true)
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

/** Boot on DXpeditions and return what the view is handed once settings, health and spots have answered. */
async function handed(): Promise<unknown> {
  window.location.hash = '#dxped'
  render(<App />)
  await waitFor(() => expect(document.querySelector('[data-testid="dxped"]')).not.toBeNull(), { timeout: 10_000 })
  await waitFor(() => {
    expect(api.getFeedHealth).toHaveBeenCalled()
    expect(api.getAllSpots).toHaveBeenCalled()
  })
  // Every poll has answered: let React draw what they set.
  await new Promise((r) => setTimeout(r, 50))
  return backend.handed[backend.handed.length - 1]
}

describe('the main window hands DXpeditions the spot feed only while the station has one (#683)', () => {
  it('control: the feed is on — the view gets the spots', async () => {
    expect(await handed()).toEqual(SPOTS)
  }, BUDGET)
  it('spot networks turned off: no spots, so no Recent spots part', async () => {
    backend.settings = settings({ clusterEnabled: false })
    expect(await handed()).toBeUndefined()
  }, BUDGET)
  it('Unassisted mode declared: no spots', async () => {
    backend.settings = settings({ unassistedMode: true })
    expect(await handed()).toBeUndefined()
  }, BUDGET)
  it('no callsign yet, so the feed never started: no spots', async () => {
    backend.health = feed(false)
    expect(await handed()).toBeUndefined()
  }, BUDGET)
})
