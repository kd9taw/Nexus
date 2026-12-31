// @vitest-environment jsdom
//
// WSJT-X is the chosen source and its port was taken when Nexus started, so Nexus decodes by itself.
// The operator is told, in one sticky toast that says what to do, and it goes once a source is
// opened or picked. This mounts the REAL App and the real toast bus.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, cleanup, screen, act, waitFor } from '@testing-library/react'
import { dismissToast, subscribeToasts, type Toast } from './toast'
import { t } from './i18n'
import type { AppSnapshot} from './types'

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
    getPropagation: vi.fn(async () => null),
    getFeedHealth: vi.fn(async () => null),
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

// The real App, mounted: the same budget as App.logSaveTrouble.test.tsx, for the reason given there.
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
  for (const toast of toasts) dismissToast(toast.id)
  unsubscribe()
  vi.clearAllMocks()
})

/** Mount the real App on the Spots view and let the first snapshot land. */
async function openApp() {
  window.location.hash = '#spots'
  render(<App />)
  await waitFor(() => expect(state.push).not.toBeNull())
  await waitFor(() => expect(document.querySelector('.app')).not.toBeNull())
}

/** The toasts on the bus about WSJT-X's address. */
const saying = () => toasts.filter((x) => x.message.includes('127.0.0.1:2237'))
const notOpened = (inUse: boolean) =>
  ({
    ...base,
    radio: { ...base.radio, companionNotOpened: { addr: '127.0.0.1:2237', inUse, why: 'the reason it gave' } },
  }) as AppSnapshot

describe('WSJT-X is the chosen source and its port could not be opened', () => {
  it('says so once, sticky, with the port, what to do and where; closed, it stays closed', async () => {
    await openApp()
    act(() => state.push?.(notOpened(true)))
    await waitFor(() => expect(saying()).toHaveLength(1))
    const [toast] = saying()
    expect(toast.message).toBe(
      t('shell.source.notOpened.inUse', {
        addr: '127.0.0.1:2237',
        companion: 'Companion',
        radio: t('radioLine.radio.label'),
      }),
    )
    expect(toast.message, 'every value filled in').not.toContain('{{')
    await screen.findByText(toast.message)
    act(() => dismissToast(toast.id))
    for (let i = 0; i < 3; i++) act(() => state.push?.(notOpened(true)))
    expect(saying()).toHaveLength(0)
  })

  it('gives the reason of the system when the port was not taken, and goes once a source is picked', async () => {
    await openApp()
    act(() => state.push?.(notOpened(false)))
    await waitFor(() => expect(saying()).toHaveLength(1))
    expect(saying()[0].message).toContain('the reason it gave')
    expect(saying()[0].message, 'every value filled in').not.toContain('{{')
    act(() => state.push?.({ ...base }))
    await waitFor(() => expect(saying()).toHaveLength(0))
  })

  it('says nothing otherwise', async () => {
    await openApp()
    act(() => state.push?.({ ...base }))
    expect(toasts).toHaveLength(0)
  })
})
