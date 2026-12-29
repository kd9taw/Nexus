// @vitest-environment jsdom
//
// The message when a radio is plugged in, wired into the REAL App: it waits out an over, a contact and a
// contest, says nothing on a computer driving another station, and "Set it up" opens the wizard where no
// radio is set up and Settings where one is. What it says and keeps is usePlugInMessage.test.tsx's.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, cleanup, act, waitFor, fireEvent, screen } from '@testing-library/react'
import { dismissToast, subscribeToasts, type Toast } from './toast'
import type { AppSnapshot } from './types'
import settingsFixture from './components/__fixtures__/defaultSettings.json'
import { answerUsbDevices, getSettings } from './api'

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
  usb: [] as unknown[],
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
    isTauri: vi.fn(() => true),
    newUsbDevices: vi.fn(async () => state.usb),
    detectRigs: vi.fn(async () => state.usb),
    discoverFlex: vi.fn(async () => []),
    getClusterNodes: vi.fn(async () => null),
    getConnectionLog: vi.fn(async () => []),
    getRigModels: vi.fn(async () => []),
    getAllRigModels: vi.fn(async () => []),
    getAudioDevices: vi.fn(async () => ({ input: [], output: [] })),
    tciProbe: vi.fn(async () => ({ host: '', resolved: true, tried: [], found: null })),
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


const ICOM = { portName: 'COM3', suggestedModel: 3073, suggestedModelName: 'Icom IC-7300', looksLike: [], chip: 'CP210x' }
const shown = () => toasts.filter((x) => x.message.startsWith('New radio found'))
const dot = () => document.querySelector('.shell-area[data-area="settings"] .shell-waiting-dot')
const push = async (over: Record<string, unknown>) => {
  act(() => state.push?.({ ...base, ...over }))
  await act(async () => {})
}

async function openApp() {
  state.usb = [ICOM]
  window.location.hash = '#conditions'
  render(<App />)
  await waitFor(() => expect(state.push).not.toBeNull())
  await waitFor(() => expect(document.querySelector('.app')).not.toBeNull())
  await waitFor(() => expect(vi.mocked(getSettings)).toHaveBeenCalled())
  await act(async () => {})
}

describe('the plug-in message in the app', () => {
  it('waits out an over, an FT contact, a CQ run and a call in the log line, and comes back', async () => {
    await openApp()
    await waitFor(() => expect(shown()).toHaveLength(1))
    const ft = { dxcall: 'K1ABC', cqRunning: false, running: true }
    for (const [what, over] of [
      ['an over', { radio: { ...base.radio, transmitting: true } }],
      ['an FT contact', { qso: { ...ft, state: 'AwaitReport' } }],
      ['a CQ run', { qso: { ...ft, dxcall: null, state: 'CallingCq', cqRunning: true } }],
    ] as const) {
      await push(over)
      expect(shown(), what).toHaveLength(0)
      await push({})
      expect(shown(), `after ${what}`).toHaveLength(1)
    }
    await push({ contestEntry: { call: 'K1ABC' } })
    await waitFor(() => expect(shown(), 'a call in the log line').toHaveLength(0))
    await push({})
    await waitFor(() => expect(shown(), 'the line empty again').toHaveLength(1))
    await push({ qso: { ...ft, state: 'Done' } })
    expect(shown(), 'a contact that is done').toHaveLength(1)
    expect(dot()).toBeNull()
  })

  it('in a contest it is a dot on Settings', async () => {
    state.settings = { ...(state.settings as object), fdActive: true }
    await openApp()
    await waitFor(() => expect(dot()).not.toBeNull())
    expect(shown()).toHaveLength(0)
  })

  it('with a radio set up, Set it up opens Settings', async () => {
    await openApp()
    await waitFor(() => expect(shown()).toHaveLength(1))
    expect(shown()[0].message).toContain('Add it as another radio?')
    fireEvent.click(screen.getByRole('button', { name: /Set it up/ }))
    expect(vi.mocked(answerUsbDevices)).toHaveBeenCalledWith(['COM3'], false)
    await waitFor(() => expect(document.querySelector('.shell-area[data-area="settings"]')!.getAttribute('aria-current')).toBe('page'))
    expect(document.querySelector('.wizard-detect-row')).toBeNull()
  })

  it('with no radio set up, Set it up opens the Setup wizard on the rig step', async () => {
    state.settings = { ...(state.settings as object), rigModel: 0, rigModelName: '', radios: [] }
    await openApp()
    await waitFor(() => expect(shown()).toHaveLength(1))
    expect(shown()[0].message).not.toContain('another')
    fireEvent.click(screen.getByRole('button', { name: /Set it up/ }))
    await waitFor(() => expect(document.querySelector('.wizard-detect-row')).not.toBeNull())
  })
})
