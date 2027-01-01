// @vitest-environment jsdom
//
// The receive level's one line while operating, wired into the REAL App: on each screen that decodes and on no other,
// of the radio in use, not on a computer driving another station, and its button opens Settings. When it comes and goes is
// components/RxLevelLine.test.tsx's.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, cleanup, act, waitFor, fireEvent, screen } from '@testing-library/react'
import { dismissToast, subscribeToasts, type Toast } from './toast'
import type { AppSnapshot } from './types'
import settingsFixture from './components/__fixtures__/defaultSettings.json'
import { getRxLevelAdvice, getSettings } from './api'
import { askAgainForTest, GOOD_WHILE_S } from './components/RxLevelLine'
import { setRemoteStation } from './features/durableStore'
import { RX_LEVEL_LINE_KEY } from './features/rxLevelLine'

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

const { CW, RTTY, JS8 } = vi.hoisted(() => ({
  CW: { text: '', pending: '', wpm: null, sent: [], keyerError: null, paddleTookOver: false, unassisted: false, candidates: [], workedCall: null, rst: null, name: null, turn: null },
  RTTY: {
    armed: true, afcHz: 0, afcLocked: false, text: '', charConf: [], baud: 45.45, shiftHz: 170, backend: 'afsk', sending: false, latched: false,
    keyerError: null, markHz: 2125, spaceHz: 2295, auto: false, seqState: 'idle', peer: null, peerExchange: [], heardCq: null,
  },
  JS8: {
    speed: 'normal', rxSpeeds: 15, txEnabled: false, sending: false, hbOn: false, hbNextAtMs: null, hbIntervalMin: 0, autoreply: true, relay: true,
    hbAck: false, armed: { autoreply: false, relay: false, hbAck: false, hb: false }, idleMinutes: 0, idleLimitMin: 60, idleTripped: false,
    activity: [], stations: [], inbox: [], queue: [], pendingReply: null, lastError: null,
  },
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
    newUsbDevices: vi.fn(async () => []),
    detectRigs: vi.fn(async () => []),
    getRxLevelAdvice: vi.fn(async () => ({ state: 'loud', byGain: false })),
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
    // What the screens read as they open: nothing going on.
    cwDecode: vi.fn(async () => CW), getRttyState: vi.fn(async () => RTTY), rttyAutoArm: vi.fn(async () => RTTY),
    getJs8State: vi.fn(async () => JS8), js8Enter: vi.fn(async () => JS8),
    getAprsStations: vi.fn(async () => ({ ttlMin: 60, fadeAfterMin: 20, stations: [] })), getAprsHeard: vi.fn(async () => []),
    getAprsHealth: vi.fn(async () => null), getAprsIsStatus: vi.fn(async () => null), getAprsTxNotice: vi.fn(async () => null),
    aprsAutoArm: vi.fn(async () => true), aprsArm: vi.fn(async () => []), aprsTune: vi.fn(async () => state.snap),
    getVoiceMessages: vi.fn(async () => []),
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
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'], shouldAdvanceTime: true })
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
  setRemoteStation(false)
  askAgainForTest()
  // The toast bus is module state: clear it so no test inherits another's notice.
  for (const toast of toasts) dismissToast(toast.id)
  unsubscribe()
  delete (window as unknown as { __TAURI__?: unknown }).__TAURI__
  vi.clearAllMocks()
  vi.useRealTimers()
})

const CODEC = 'Microphone (USB Audio CODEC)'
const LOUD = 'Too loud. Turn down ACC/USB AF Output Level (SET > Connectors) on your IC-7300.'
const shown = () => toasts.map((x) => x.message).filter((m) => m.startsWith('Too loud'))
const seconds = async (s: number) => {
  for (let i = 0; i < s; i++) await act(async () => void (await vi.advanceTimersByTimeAsync(1000)))
}
async function openApp(view: string) {
  for (const k of ['movedSeen', 'lookSeen', 'osnSeen']) localStorage.setItem(`nexus.shell.${k}`, '1')
  localStorage.setItem('nexus.features.v1', JSON.stringify({ profile: 'custom', enabled: { js8: true, jtty: true, rtty: true, psk: true, sstv: true, aprs: true, chat: true } }))
  localStorage.setItem('nexus.workspace', view === 'chat' ? 'msg' : 'dx')
  window.location.hash = `#${view}`
  render(<App />)
  await waitFor(() => expect(state.push).not.toBeNull())
  await waitFor(() => expect(vi.mocked(getSettings)).toHaveBeenCalled())
  await act(async () => {})
}

describe('the receive level line in the app', () => {
  beforeEach(() => {
    state.settings = { ...(state.settings as object), setupWizardSeen: true, rigConn: 'serial', audioIn: CODEC }
  })

  it.each(['operate', 'chat', 'cw', 'rtty', 'psk', 'jtty', 'js8', 'sstv', 'aprs'])('comes up on %s', async (view) => {
    await openApp(view)
    await seconds(GOOD_WHILE_S + 10)
    expect(shown()).toEqual([LOUD])
  })

  it.each(['phone', 'logbook', 'settings'])('never on %s, which asks the station for nothing', async (view) => {
    await openApp(view)
    vi.mocked(getRxLevelAdvice).mockClear()
    await seconds(GOOD_WHILE_S + 10)
    expect(shown()).toEqual([])
    if (view !== 'settings') expect(vi.mocked(getRxLevelAdvice)).not.toHaveBeenCalled()
  })

  it('never on a computer driving another station', async () => {
    setRemoteStation(true)
    await openApp('operate')
    vi.mocked(getRxLevelAdvice).mockClear()
    await seconds(10)
    expect(vi.mocked(getRxLevelAdvice), 'not asked, so nothing can come up').not.toHaveBeenCalled()
  })

  it('never switched off', async () => {
    localStorage.setItem(RX_LEVEL_LINE_KEY, 'off')
    await openApp('operate')
    await seconds(GOOD_WHILE_S + 10)
    expect(shown()).toEqual([])
  })

  it('names the control of the radio in use, also after a switch of radio', async () => {
    const [one] = settingsFixture.radios
    const radios = [{ ...one, id: 0, rigModel: 3073, rigConn: 'serial', audioIn: CODEC }, { ...one, id: 1, rigModel: 3081, rigConn: 'serial', audioIn: `${CODEC} 2` }]
    state.settings = { ...(state.settings as object), activeRadio: 0, radios }
    state.snap = { ...base, activeRadioId: 0 }
    await openApp('operate')
    await seconds(40)
    act(() => state.push?.({ ...base, activeRadioId: 1 }))
    await seconds(40)
    expect(shown(), 'the other radio is heard for 40 s only').toEqual([])
    await seconds(25)
    expect(shown()).toEqual(['Too loud. Turn down AF Output Level (SET > Connectors > USB AF/IF Output) on your IC-9700.'])
  })

  it('its button opens Settings', async () => {
    await openApp('operate')
    await seconds(GOOD_WHILE_S + 10)
    fireEvent.click(screen.getByRole('button', { name: /^Open Settings/ }))
    await waitFor(() => expect(document.querySelector('.shell-area[data-area="settings"]')!.getAttribute('aria-current')).toBe('page'))
    expect(shown()).toEqual([])
  })
})
