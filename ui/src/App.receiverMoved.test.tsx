// @vitest-environment jsdom
//
// A retune that was not sent because the receiver had been changed at the radio (#698), in the REAL App: the
// snapshot's `radio.receiverMovedTick` reaches the toast column as one short line naming the receiver, once.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, cleanup, act, waitFor } from '@testing-library/react'
import { dismissToast, subscribeToasts, type Toast } from './toast'
import { t } from './i18n'
import type { AppSnapshot } from './types'
import settingsFixture from './components/__fixtures__/defaultSettings.json'
import { getSettings } from './api'
import { shownReceiver } from './shownReceiver'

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

const on = (receiver: 'main' | 'sub' | undefined, receiverMovedTick?: number) =>
  ({ ...base, radio: { ...base.radio, receiver, receiverMovedTick } })
const said = (receiver: string) => toasts.filter((x) => x.message === t('shell.receiver.moved', { receiver }))

async function openApp() {
  window.location.hash = '#conditions'
  render(<App />)
  await waitFor(() => expect(state.push).not.toBeNull())
  await waitFor(() => expect(document.querySelector('.app')).not.toBeNull())
  await waitFor(() => expect(vi.mocked(getSettings)).toHaveBeenCalled())
  await act(async () => {})
}

describe('a retune dropped because the receiver changed at the radio', () => {
  it('is said once, naming the receiver the radio is on', async () => {
    state.snap = on('main')
    await openApp()
    act(() => state.push?.(on('sub')))
    expect(toasts, 'a press at the radio alone says nothing').toHaveLength(0)
    act(() => state.push?.(on('sub', 1)))
    act(() => state.push?.(on('sub', 1)))
    expect(said('Sub')).toHaveLength(1)
    act(() => state.push?.(on('main', 2)))
    expect(said('Main')).toHaveLength(1)
  })

  it('is not said again by a window opened later', async () => {
    state.snap = on('sub', 3)
    await openApp()
    act(() => state.push?.(on('sub', 3)))
    expect(toasts).toHaveLength(0)
  })

  it('is said when the receiver is named again, if it was not known for a moment', async () => {
    state.snap = on('main')
    await openApp()
    act(() => state.push?.(on(undefined, 1)))
    expect(toasts).toHaveLength(0)
    act(() => state.push?.(on('sub', 1)))
    act(() => state.push?.(on('sub', 1)))
    expect(said('Sub')).toHaveLength(1)
  })
})

describe('a retune dropped because the radio did not say which receiver it is on', () => {
  it('is said once, and not again by a window opened later', async () => {
    const unsaid = (n: number) => ({ ...base, radio: { ...base.radio, receiver: 'main', receiverUnsaidTick: n } })
    state.snap = unsaid(1)
    await openApp()
    expect(toasts).toHaveLength(0)
    act(() => state.push?.(unsaid(2)))
    act(() => state.push?.(unsaid(2)))
    expect(toasts.map((x) => x.message)).toEqual([t('shell.receiver.unsaid')])
  })
})

describe('a split pressed on, dropped because the receiver changed at the radio', () => {
  it('is said once, naming the receiver the radio is on, and not again by a window opened later', async () => {
    const dropped = (n?: number) => ({ ...base, radio: { ...base.radio, receiver: 'sub', splitDroppedTick: n } })
    state.snap = dropped(1)
    await openApp()
    expect(toasts).toHaveLength(0)
    act(() => state.push?.(dropped(2)))
    act(() => state.push?.(dropped(2)))
    expect(toasts.map((x) => x.message)).toEqual([t('shell.receiver.splitDropped', { receiver: 'Sub' })])
  })
})

describe('a satellite picked while transmitting, refused once the key went up', () => {
  it('is said once on whatever screen is open, with the reason, and not again by a window opened later', async () => {
    const refused = (n: number, why: string) => ({ ...base, radio: { ...base.radio, satPickRefusedTick: n, satPickRefused: why } })
    state.snap = refused(1, 'ISS FM voice: earlier')
    await openApp()
    expect(toasts).toHaveLength(0)
    act(() => state.push?.(refused(2, 'SO-50 FM voice: no 70 cm here')))
    act(() => state.push?.(refused(2, 'SO-50 FM voice: no 70 cm here')))
    expect(toasts.map((x) => x.message)).toEqual([
      t('sat.toast.transponder.failed', { error: 'SO-50 FM voice: no 70 cm here' }),
    ])
  })

  it('is said the first time too, in a window whose radio had refused none', async () => {
    state.snap = base
    await openApp()
    act(() => state.push?.({ ...base, radio: { ...base.radio, satPickRefusedTick: 1, satPickRefused: 'ISS: no' } }))
    expect(toasts.map((x) => x.message)).toEqual([t('sat.toast.transponder.failed', { error: 'ISS: no' })])
  })
})

describe('the main window names the receiver it shows with each retune', () => {
  it('follows the snapshot it draws', async () => {
    state.snap = on('main')
    await openApp()
    expect(shownReceiver()).toBe('main')
    act(() => state.push?.(on('sub')))
    expect(shownReceiver()).toBe('sub')
    act(() => state.push?.(on(undefined)))
    expect(shownReceiver()).toBeNull()
  })
})
