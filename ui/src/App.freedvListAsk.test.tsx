// @vitest-environment jsdom
//
// "Show FreeDV stations in Spots?" in the REAL App, on its own Phone screen: the pick goes to the station first and
// the question follows it; PTT, Space, Esc and Stop TX do with it up what they do without it; Show saves the one setting
// and nothing is saved before it. What each answer keeps is useFreedvListAsk.test.tsx's.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, cleanup, act, waitFor, fireEvent, screen } from '@testing-library/react'
import { dismissToast, subscribeToasts, type Toast } from './toast'
import type { AppSnapshot } from './types'
import settingsFixture from './components/__fixtures__/defaultSettings.json'
import { idleFreedv } from './components/freedvNative.testkit'
import { getSettings, haltTx, selectFreedv, setPtt, setSettings } from './api'

const base = {
  mycall: 'KD9TAW', mygrid: 'EN52', mode: 'Normal',
  radio: {
    dialMhz: 14.236, band: '20m', catOk: true, sideband: 'USB', sidebandOverride: null, rigMode: 'USB', transmitting: false,
    operatingMode: 'phone', txEnabled: true, txAllowed: true, rxOffsetHz: 1500, txOffsetHz: 1500, txLevel: 0.5, slot: 0,
  },
  aiCw: { enabled: false, status: '', text: '' },
  link: { tier: 'FT8', periodSecs: 15, snrDb: -8, dtSec: 0.1, freqHz: 1500, rv: 0, state: 'idle', quality: 1 },
  stations: [], conversations: [], activePeer: null, qso: null, fieldDay: null,
  recentDecodes: [], harqRescues: 0, logTick: 1,
} as unknown as AppSnapshot
/** The same station with RADEV2 on offer, or on. */
const radev2 = (selected: boolean) => ({ freedvNative: { ...idleFreedv(Math.floor(Date.now() / 1000)), selected } })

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
    isTauri: vi.fn(() => true),
    newUsbDevices: vi.fn(async () => []),
    getStreamWatched: vi.fn(async () => false),
    getVoiceMessages: vi.fn(async () => []),
    selectFreedv: vi.fn(async () => state.snap),
    haltTx: vi.fn(async () => state.snap),
    setPtt: vi.fn(async () => state.snap),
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
vi.mock('./components/PhoneScope', () => ({ PhoneScope: () => <div data-testid="scope-stub" /> }))
vi.mock('./components/BandStrip', () => ({ BandStrip: () => <div data-testid="bandstrip-stub" /> }))

import App from './App'

// The App this file mounts is real work and scales with the CPU a test gets (App.plugIn.test.tsx has the figures).
vi.setConfig({ testTimeout: 30_000 })

let toasts: Toast[] = []
let unsubscribe: () => void = () => {}

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  localStorage.setItem('nexus.features.v1', JSON.stringify({ profile: 'custom', enabled: { spots: true, phone: true } }))
  state.snap = { ...base, ...radev2(false) }
  state.push = null
  state.settings = { ...settingsFixture, rigModel: 3073, rigModelName: 'Icom IC-7300', clusterEnabled: false, unassistedMode: false }
  state.callbookLogins = { qrzFailureKind: null, hamqthFailureKind: null }
  unsubscribe = subscribeToasts((now) => {
    toasts = now
  })
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver
  Element.prototype.setPointerCapture = () => {}
  Element.prototype.scrollIntoView = () => {}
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

const asked = () => toasts.filter((x) => x.message.startsWith('Show FreeDV stations in Spots?'))
const push = async (over: Record<string, unknown>) => {
  state.snap = { ...base, ...over }
  act(() => state.push?.(state.snap))
  await act(async () => {})
}
async function openPhone(hash = '#phone') {
  window.location.hash = hash
  render(<App />)
  await waitFor(() => expect(state.push).not.toBeNull())
  await waitFor(() => expect(vi.mocked(getSettings)).toHaveBeenCalled())
  if (hash === '#phone') await waitFor(() => expect(document.querySelector('.ph-ptt')).not.toBeNull())
  await act(async () => {})
}
/** The station answers that RADEV2 is on, and the question is up. */
async function pickedAndAsked() {
  await openPhone()
  await push(radev2(true))
  await waitFor(() => expect(asked()).toHaveLength(1))
}
const button = (name: string | RegExp) => screen.getByRole('button', { name })
const lastSaved = () => vi.mocked(setSettings).mock.calls.at(-1)?.[0] as { freedvList?: boolean } | undefined

describe('the question about FreeDV stations, on the Phone screen', () => {
  it('the press on RADEV2 goes to the station at once, before anything is asked, and nothing is saved', async () => {
    await openPhone()
    let answer = (_: AppSnapshot) => {}
    vi.mocked(selectFreedv).mockImplementationOnce(() => new Promise((r) => (answer = r)))
    expect(asked()).toHaveLength(0)
    const pick = [...document.querySelectorAll<HTMLButtonElement>('.ph-mode-btn')].find((b) => b.textContent === 'RADEV2')!
    fireEvent.click(pick)
    expect(vi.mocked(selectFreedv).mock.calls).toEqual([[true]])
    expect(asked(), 'the station has not answered yet').toHaveLength(0)
    await act(async () => answer({ ...base, ...radev2(true) } as AppSnapshot))
    await waitFor(() => expect(asked()).toHaveLength(1))
    expect(vi.mocked(setSettings).mock.calls.filter(([s]) => (s as { freedvList?: boolean }).freedvList)).toEqual([])
  })

  it.each(['the page', 'the message'])('Space talks, Stop TX and Esc stop, with the keyboard in %s, and no dialog lies over them', async (where) => {
    await pickedAndAsked()
    expect(document.querySelector('.ui-dialog, .ui-dialog-overlay')).toBeNull()
    const from = where === 'the page' ? document.body : button(/^Show →/)
    from.focus()
    fireEvent.keyDown(from, { key: ' ', code: 'Space' })
    expect(vi.mocked(setPtt).mock.calls.map(([on]) => on)).toEqual([true])
    fireEvent.keyUp(from, { key: ' ', code: 'Space' })
    await waitFor(() => expect(vi.mocked(setPtt).mock.calls.at(-1)![0]).toBe(false))
    expect(asked(), 'Space presses nothing in the message').toHaveLength(1)
    fireEvent.click(button('Stop TX'))
    expect(vi.mocked(haltTx)).toHaveBeenCalledTimes(1)
    fireEvent.keyDown(from, { key: 'Escape', code: 'Escape' })
    expect(vi.mocked(haltTx)).toHaveBeenCalledTimes(2)
    await waitFor(() => expect(asked(), 'Esc closes it, as Not now').toHaveLength(0))
    expect(lastSaved()?.freedvList ?? false).toBe(false)
  })

  it('Show saves the setting and only it, and the question is gone', async () => {
    await pickedAndAsked()
    vi.mocked(setSettings).mockClear()
    vi.mocked(setSettings).mockImplementation(async (s) => ((state.settings = s), state.snap as AppSnapshot))
    const was = state.settings
    fireEvent.click(button(/^Show →/))
    await waitFor(() => expect(asked()).toHaveLength(0))
    expect(vi.mocked(setSettings).mock.calls).toEqual([[{ ...(was as object), freedvList: true }]])
  })

  const AWAY: [string, () => void, Record<string, unknown>][] = [
    ['an FT slot', () => {}, { radio: { ...base.radio, transmitting: true } }],
    ['an over, a tune or CW', () => {}, { radio: { ...base.radio, txBusyReason: 'voice' } }],
    ['the radio’s own key', () => {}, { radio: { ...base.radio, rigKeyed: true } }],
    ['a contest', () => {}, { mode: 'fieldDay' }],
    ['the contest switch', () => (state.settings = { ...(state.settings as object), fdActive: true }), {}],
    ['an unassisted entry', () => (state.settings = { ...(state.settings as object), unassistedMode: true }), {}],
    ['the list on', () => (state.settings = { ...(state.settings as object), freedvList: true }), {}],
  ]
  it.each(AWAY)('is not asked with %s', async (_, set, over) => {
    set()
    await openPhone()
    await push({ ...radev2(true), ...over })
    await act(async () => {})
    expect(asked()).toHaveLength(0)
  })

  it('is asked on the Phone screen only', async () => {
    await openPhone('#spots')
    await push(radev2(true))
    expect(asked()).toHaveLength(0)
  })
})
