// @vitest-environment jsdom
//
// WHAT APP LENDS A BOARD'S SHARED PANELS, through the REAL App (features/widgets/appLent).
//
// A Conditions box placed on a board (FT's, Phone's, CW's, a digital screen's, a free one) draws over what the
// window lends. App lends its box source, the object it already builds for the cockpits' boxes and the dashboard
// rail, and it renders on every 300 ms snapshot poll. So:
//   · the lend is there once App has a snapshot, with the station's own values;
//   · a poll that changed nothing leaves THE SAME OBJECT lent, so no panel on any board is woken by it. That holds
//     only while every handler App lends is the same function from render to render, which this test is the one
//     to read through the real App;
//   · a change a panel reads is a new lend.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, cleanup, waitFor, act } from '@testing-library/react'
import type { AppSnapshot } from './types'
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

const h = vi.hoisted(() => ({
  deliver: null as ((s: AppSnapshot) => void) | null,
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
    getAllSpots: vi.fn(async () => []),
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
// The FT cockpit draws nothing here: the lend is App's own, whatever a cockpit does with it.
vi.mock('./components/OperateCockpit', async (o) => ({ ...(await o<object>()), OperateCockpit: () => <div data-stub="operate" /> }))

import App from './App'
import { appLentWidgetData } from './features/widgets/appLent'

vi.setConfig({ testTimeout: 20_000 })

beforeEach(() => {
  localStorage.clear()
  localStorage.setItem('nexus.features.v1', JSON.stringify({ profile: 'custom', enabled: { logbook: true } }))
  localStorage.setItem('nexus.workspace', 'dx')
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

const poll = async (s: AppSnapshot) => {
  await act(async () => {
    h.deliver!(s)
    await new Promise((r) => setTimeout(r, 20))
  })
}

describe('App lends its boards\' shared panels one object while nothing in it changed', () => {
  it('the station is lent; unchanged polls keep the lend; a change a panel reads replaces it', async () => {
    window.location.hash = '#spots'
    render(<App />)
    await waitFor(() => {
      expect(h.deliver).toBeTruthy()
      expect(appLentWidgetData(), 'App lends nothing').not.toBeNull()
    })
    // Let the first fetches land (the settings, the needs): each may change the lend once.
    await act(async () => {
      await new Promise((r) => setTimeout(r, 100))
    })
    await poll(structuredClone(snapshot))
    const first = appLentWidgetData()!
    expect(first.rigBand).toBe('20m')
    expect(typeof first.onWorkSpot).toBe('function')
    // Five polls that change nothing but the per-poll meter fields: each a new object graph, as the bridge decodes it.
    for (let i = 0; i < 5; i++) {
      await poll({ ...structuredClone(snapshot), radio: { ...structuredClone(snapshot).radio, nextSlotMs: 9000 - i * 300, rxLevel: 0.2 + i / 100, smeterDb: -100 + i } })
      expect(appLentWidgetData(), `poll ${i + 1} replaced an unchanged lend: a value or a handler App lends is rebuilt on every render`).toBe(first)
    }
    await poll({ ...structuredClone(snapshot), radio: { ...structuredClone(snapshot).radio, band: '40m' } })
    expect(appLentWidgetData()!.rigBand).toBe('40m')
    expect(appLentWidgetData()).not.toBe(first)
  })
})
