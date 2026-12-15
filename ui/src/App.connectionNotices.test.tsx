// @vitest-environment jsdom
//
// The corner notices for the radio not answering CAT and a service that will not connect, wired
// into the REAL App: the snapshot's `radio.catOk` and the Now-Bar's feed health reach the toast
// column, and the notice names the rig from the station's settings. The episode rules (grace, once
// per drop, cleared on recovery, nothing for a service switched off) are held in
// features/connectionNotices.test.tsx; this file proves App feeds the hook what it reads.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, cleanup, act, waitFor } from '@testing-library/react'
import { dismissToast, subscribeToasts, type Toast } from './toast'
import { t } from './i18n'
import type { AppSnapshot } from './types'
import settingsFixture from './components/__fixtures__/defaultSettings.json'
import { CAT_GRACE_MS, SERVICE_SETTLE_MS } from './features/connectionNotices'
import { getSettings } from './api'
import { RADIO_OPEN_ELSEWHERE } from './radioRefusal'

const base = {
  mycall: 'KD9TAW', mygrid: 'EN52', mode: 'Normal',
  radio: {
    dialMhz: 14.074, band: '20m', catOk: true, sideband: 'USB', transmitting: false,
    txEnabled: false, txAllowed: true, rxOffsetHz: 1500, txOffsetHz: 1500, txLevel: 0.5, slot: 0,
  },
  aiCw: { enabled: false, status: '', text: '' },
  link: { tier: 'FT8', periodSecs: 15, snrDb: -8, dtSec: 0.1, freqHz: 1500, rv: 0, state: 'idle', quality: 1 },
  stations: [], conversations: [], activePeer: null, qso: null, fieldDay: null,
  recentDecodes: [], harqRescues: 0, logTick: 1,
} as unknown as AppSnapshot

const state = vi.hoisted(() => ({
  snap: null as unknown,
  /** The snapshot subscription App made — how a test delivers the next snapshot. */
  push: null as null | ((s: unknown) => void),
  settings: null as unknown,
  feedHealth: null as unknown,
  callbookLogins: null as unknown,
}))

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
    getSnapshot: vi.fn(async () => state.snap),
    subscribeSnapshot: vi.fn((next: (s: unknown) => void) => {
      state.push = next
      return () => {}
    }),
    getAwards: vi.fn(async () => ({ achievements: [] })),
    getJourney: vi.fn(async () => ({ firsts: [], feats: [], ladders: [] })),
    getSettings: vi.fn(async () => state.settings),
    // No log behind this App: a question unanswered, as the toast-corner probe's stand-in has it (the catch-all's `{}`
    // reads as an answer with no slots, and the log entry trips on it).
    askLog: vi.fn(async () => {
      throw new Error('no log')
    }),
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
    getPropagation: vi.fn(async () => null),
    getFeedHealth: vi.fn(async () => state.feedHealth),
    getCallbookLogins: vi.fn(async () => state.callbookLogins),
    getXrayNow: vi.fn(async () => null),
    getDxpedWindows: vi.fn(async () => []),
    getSatSchedule: vi.fn(async () => []),
    getSatTrackStatus: vi.fn(async () => null),
    getIssPass: vi.fn(async () => null),
    getTleStatus: vi.fn(async () => null),
    setOperatingMode: vi.fn(async () => state.snap),
    setArea: vi.fn(async () => state.snap),
    appVersion: vi.fn(async () => '0.0.0-test'),
    openPanelWindow: vi.fn(async () => {}),
  }
})
vi.mock('./components/Waterfall', () => ({ Waterfall: () => <div data-testid="waterfall" /> }))

import App from './App'

// THE BUDGET (2026-10-04). The App this file mounts is real work, and it scales with the CPU a test gets: the
// slowest test takes 0.56 s on a quiet box, 2.3–2.5 s with a fifth of a CPU and 4.6–4.8 s with a tenth, against
// vitest's 5 s default. 15 s is over twice the tenth; a test that hangs still fails, after 15 s.
vi.setConfig({ testTimeout: 15_000 })

let toasts: Toast[] = []
let unsubscribe: () => void = () => {}

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  localStorage.setItem('nexus.features.v1', JSON.stringify({ profile: 'custom', enabled: { spots: true } }))
  localStorage.setItem('nexus.needed.autopop', 'off')
  state.snap = base
  state.push = null
  state.settings = { ...settingsFixture, rigModel: 3073, rigModelName: 'Icom IC-7300', clusterEnabled: false, unassistedMode: false }
  state.feedHealth = null
  state.callbookLogins = { qrzFailureKind: null, hamqthFailureKind: null }
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true })
  unsubscribe = subscribeToasts((now) => {
    toasts = now
  })
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver
  window.matchMedia = ((q: string) => ({
    matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {},
  }) as unknown as MediaQueryList) as typeof window.matchMedia
})
afterEach(() => {
  cleanup()
  // The toast bus is module state: clear it so no test inherits another's notice.
  for (const toast of toasts) dismissToast(toast.id)
  unsubscribe()
  vi.clearAllMocks()
  vi.useRealTimers()
})

const withCat = (catOk: boolean | null) => ({ ...base, radio: { ...base.radio, catOk } })
const catWords = t('shell.catNotice.named', { rig: 'Icom IC-7300' })
const advance = (ms: number) => act(() => void vi.advanceTimersByTime(ms))

async function openApp() {
  window.location.hash = '#conditions'
  render(<App />)
  await waitFor(() => expect(state.push).not.toBeNull())
  await waitFor(() => expect(document.querySelector('.app')).not.toBeNull())
  await waitFor(() => expect(vi.mocked(getSettings)).toHaveBeenCalled())
  await act(async () => {})
}

describe('the connection notices in the app', () => {
  it('a radio that stops answering CAT is named in one sticky corner notice, gone when it answers', async () => {
    await openApp()
    act(() => state.push?.(withCat(false)))
    advance(CAT_GRACE_MS)
    await waitFor(() => expect(toasts.filter((x) => x.message === catWords)).toHaveLength(1))
    expect(document.body.textContent).toContain(catWords)
    act(() => state.push?.(withCat(true)))
    expect(toasts.filter((x) => x.message === catWords)).toHaveLength(0)
  })

  it('no CAT on this station (VOX) raises nothing', async () => {
    state.snap = withCat(null)
    await openApp()
    act(() => state.push?.(withCat(null)))
    advance(CAT_GRACE_MS * 3)
    expect(toasts).toHaveLength(0)
  })

  it('a radio another Nexus window drives raises nothing in this one', async () => {
    const elsewhere = { ...base, radio: { ...base.radio, catOk: false, catDetail: RADIO_OPEN_ELSEWHERE } }
    state.snap = elsewhere
    await openApp()
    act(() => state.push?.(elsewhere))
    advance(CAT_GRACE_MS * 3)
    expect(toasts.filter((x) => x.message === catWords)).toHaveLength(0)
  })

  it('a spot feed that will not connect is named, with where to fix it', async () => {
    state.settings = { ...(state.settings as object), clusterEnabled: true }
    state.feedHealth = {
      cluster: { enabled: true, lastEventSecs: null, state: 'connecting' },
      phoneCluster: { enabled: false, lastEventSecs: null, state: 'off' },
      pskr: { enabled: true, lastEventSecs: null, state: 'live' },
      phoneClusterHost: null,
      phoneSpotsSeen: 0,
    }
    await openApp()
    advance(SERVICE_SETTLE_MS)
    const words = t('shell.serviceNotice.feed', { service: 'RBN' })
    await waitFor(() => expect(toasts.filter((x) => x.message === words)).toHaveLength(1))
  })

  it('QRZ turning the callbook sign-in down is named, with where to fix it', async () => {
    state.callbookLogins = { qrzFailureKind: 'loginRefused', hamqthFailureKind: null }
    await openApp()
    advance(0)
    const words = t('shell.callbookNotice.qrz')
    await waitFor(() => expect(toasts.filter((x) => x.message === words)).toHaveLength(1))
  })
})
