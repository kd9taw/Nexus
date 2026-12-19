// @vitest-environment jsdom
//
// A SELF-FED FEED BEHIND A HIDDEN KEEP-ALIVE COCKPIT, through the REAL App (App.keepAliveRenders' family).
//
// The Spots board is no longer a prop of the FT cockpit's boxes: App stages it in a store
// (features/selfFed/feeds) and the box body reads it there. While FT is hidden its Spots box holds no rows
// and a new list renders neither the host nor the box's rows (#670); the press that shows FT draws the list
// as the store holds it then, not the one FT was last shown with.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, cleanup, waitFor, act } from '@testing-library/react'
import { pressNav } from './shell/nav.testkit'
import type { AppSnapshot, SpotRow } from './types'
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
  operateRenders: 0,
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
    getNeedAlerts: vi.fn(async () => []),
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
// The FT cockpit: a stub that counts its renders and draws one Spots box over the boxes App lends it, with
// the real box body — so what the box draws is exactly what the store hands it.
vi.mock('./components/OperateCockpit', async (o) => {
  const { BoxBody } = await import('./components/panes/BoxBody')
  const selection = { selectedCall: null, onSelectCall: () => {}, focusBand: null, toggleFocusBand: () => {}, intent: 'dx' as const }
  return {
    ...(await o<object>()),
    OperateCockpit: (p: { boxes?: Parameters<typeof BoxBody>[0]['source'] }) => {
      h.operateRenders++
      return <div data-stub="operate">{p.boxes && <BoxBody pane="spots" source={p.boxes} selection={selection} />}</div>
    },
  }
})

import App from './App'

vi.setConfig({ testTimeout: 20_000 })

/** The 15 s pollers App starts (the spot list's among them), captured so the test can run one now. */
let polls15s: (() => void)[] = []
const realSetInterval = globalThis.setInterval

beforeEach(() => {
  localStorage.clear()
  localStorage.setItem('nexus.features.v1', JSON.stringify({ profile: 'custom', enabled: { logbook: true } }))
  localStorage.setItem('nexus.workspace', 'dx')
  h.spots = [spot('K1CW')]
  h.operateRenders = 0
  polls15s = []
  vi.spyOn(globalThis, 'setInterval').mockImplementation(((fn: () => void, ms?: number, ...rest: unknown[]) => {
    if (ms === 15_000) polls15s.push(fn)
    return realSetInterval(fn, ms, ...rest)
  }) as typeof setInterval)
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
  vi.restoreAllMocks()
  h.deliver = null
})

const ftRows = () =>
  [...document.querySelectorAll('[data-stub="operate"] .sp-row')].map((r) => r.textContent ?? '')

describe('a self-fed feed behind a hidden keep-alive cockpit', () => {
  it('the hidden FT cockpit’s Spots box holds no rows and its host sits new spots out; shown, it has them at once', async () => {
    // The Spots view on screen: every keep-alive cockpit, FT included, is hidden.
    window.location.hash = '#spots'
    render(<App />)
    await waitFor(() => {
      expect(h.deliver).toBeTruthy()
      expect(document.querySelector('[data-stub="operate"] .sp-grid'), 'the hidden FT box is mounted').toBeTruthy()
      expect(document.querySelectorAll('.sp-row').length, 'the Spots view drew the first spot').toBe(1)
    })
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50))
    })
    const hostBefore = h.operateRenders

    h.spots = [spot('K1CW'), spot('JA1XYZ')]
    await act(async () => {
      for (const p of polls15s) p()
    })
    await waitFor(() => expect(document.querySelectorAll('.sp-row').length, 'the Spots view drew both').toBe(2))
    expect(ftRows(), 'the hidden FT box drew rows').toEqual([])
    expect(h.operateRenders, 'the hidden FT host rendered for a change it is not handed').toBe(hostBefore)

    pressNav('FT')
    expect(ftRows().map((r) => r.includes('K1CW') || r.includes('JA1XYZ')), 'FT shown: both spots, at once').toEqual([true, true])
  })
})
