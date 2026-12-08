// @vitest-environment jsdom
//
// #637: THE ALERT SOUNDS FOLLOW THE SETTINGS THE APP LOADS. What the volume, the tones and the beep
// switches do to a sound is alerts.sounds.test.ts, and the controls are
// SettingsPanel.sounds.test.tsx; this file proves the WIRING between them: the real App hands the
// station's settings to the sounds, so a volume saved in Settings is the volume the next beep plays
// at, and a settings file from before any of it leaves the sounds as they always were.
//
// This mounts the REAL App (App.popups.test.tsx's harness).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, cleanup, act, waitFor } from '@testing-library/react'
import { dismissToast, subscribeToasts, type Toast } from './toast'
import { beep, setAlertSounds, showNeededAlert } from './alerts'
import settingsFixture from './components/__fixtures__/defaultSettings.json'
import type { AppSnapshot } from './types'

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
  settings: null as unknown,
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
    getSettings: vi.fn(async () => structuredClone(state.settings)),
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
import { getSettings } from './api'

// THE BUDGET (2026-10-04). The App this file mounts is real work, and it scales with the CPU a test gets: the
// slowest test takes 0.55 s on a quiet box, 2.3–2.4 s with a fifth of a CPU and 4.7–4.9 s with a tenth, against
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
  // The toast bus is module state: clear it so no test inherits another's toast.
  for (const toast of toasts) dismissToast(toast.id)
  unsubscribe()
  vi.clearAllMocks()
})

/** Mount the real App with `settings` as the station's, and let them load. */
async function openApp(settings: Record<string, unknown>) {
  state.settings = settings
  window.location.hash = '#spots'
  render(<App />)
  await waitFor(() => expect(state.push).not.toBeNull())
  await waitFor(() => expect(vi.mocked(getSettings)).toHaveBeenCalled())
  await act(async () => {
    for (let i = 0; i < 8; i++) await Promise.resolve()
  })
}

let peaks: number[] = []
class FakeAudioContext {
  state = 'running'
  currentTime = 0
  destination = {}
  createOscillator() {
    peaks.push(0)
    return { type: 'sine', frequency: { value: 0 }, connect() {}, start() {}, stop() {} }
  }
  createGain() {
    const ramp = (g: number) => {
      peaks[peaks.length - 1] = Math.max(peaks[peaks.length - 1], g)
    }
    return { gain: { setValueAtTime: ramp, exponentialRampToValueAtTime: ramp }, connect() {} }
  }
}
/** The loudest gain of each note `fn` plays. */
function played(fn: () => void): number[] {
  peaks = []
  fn()
  return peaks.map((p) => Number(p.toFixed(4)))
}
const calling = { kind: 'myCall', call: 'W1AW', entity: null, grid: null, tier: null, watch: null, work: null } as const

describe('the alert sounds follow the settings the app loads (#637)', () => {
  beforeEach(() => {
    ;(window as unknown as { AudioContext: unknown }).AudioContext = FakeAudioContext
    setAlertSounds(null)
  })

  it('a settings file from before the sound settings: every sound as it always was', async () => {
    await openApp({ ...settingsFixture })
    expect(played(() => beep(880))).toEqual([0.18])
    expect(played(() => showNeededAlert(calling))).toEqual([0.18])
  })

  it('a stored volume and a beep switched off reach the sounds', async () => {
    await openApp({ ...settingsFixture, soundVolumePct: 50, alertMyCallSound: false })
    expect(played(() => beep(880)), 'the stored volume never reached the sounds').toEqual([0.09])
    expect(played(() => showNeededAlert(calling)), 'the beep switched off still beeped').toEqual([])
  })
})
