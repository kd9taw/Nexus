// @vitest-environment jsdom
//
// A WORK FROM A LIST IN THE MAIN WINDOW (the map is a torn-off window's:
// DetachedPanel.workFromMap.test.tsx): a click on the Needed board, the Spots list or the Pounce
// banner tunes to the station, once, in its own mode, and tells the Open Spotting Network nothing.
// Mounts the REAL App (the App.neededHunt.test.tsx pattern), because what is under test is a click
// reaching App's own handler for that list.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, cleanup, waitFor, fireEvent, screen } from '@testing-library/react'
import type { AppSnapshot, NeedAlert, SpotRow } from './types'
import type { PounceAlert } from './usePounce'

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
  recentDecodes: [], harqRescues: 0, logTick: 1,
} as unknown as AppSnapshot

const state = vi.hoisted(() => ({
  needs: [] as unknown[],
  spots: [] as unknown[],
  pounce: null as unknown,
}))

const need = {
  call: 'W9XYZ', entity: 'United States', band: '20m', zone: 4, tags: ['NewBand'], priority: 50,
  headline: 'New band slot', mode: 'FT8', exactMode: 'FT8', freqMhz: 14.074, rule: 'nearRx', park: null,
} as unknown as NeedAlert
const spot = {
  call: 'K1ABC', entity: 'United States', zone: 5, state: null, band: '20m', freqMhz: 14.074,
  mode: 'Digital', submode: 'FT8', spotter: 'W3LPL', corroborators: [], ageSecs: 30, comment: '',
  licensed: true, spotterLocal: true,
} as unknown as SpotRow
const pounce: PounceAlert = {
  call: 'VP8PJ', band: '20m', mode: 'Digital', exactMode: 'FT8', freqMhz: 14.074,
  tags: ['NewEntity'], entity: 'Falkland Islands', atUnix: 1, rule: 'cluster',
}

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
    // The engine's log questions go unanswered here, as the whole-log read (answered `{}`) did.
    askLog: vi.fn(async () => {
      throw new Error('no log in this test')
    }),
    getSnapshot: vi.fn(async () => snapshot),
    subscribeSnapshot: vi.fn(() => () => {}),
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
    getAllSpots: vi.fn(async () => state.spots),
    getNeedAlerts: vi.fn(async () => state.needs),
    getPropagation: vi.fn(async () => null),
    getFeedHealth: vi.fn(async () => null),
    getXrayNow: vi.fn(async () => null),
    getDxpedWindows: vi.fn(async () => []),
    getSatSchedule: vi.fn(async () => []),
    getSatTrackStatus: vi.fn(async () => null),
    getIssPass: vi.fn(async () => null),
    getTleStatus: vi.fn(async () => null),
    setOperatingMode: vi.fn(async () => snapshot),
    setArea: vi.fn(async () => snapshot),
    // Clicking any row selects the station first, and the real command answers with a SNAPSHOT.
    // The blanket `async () => ({})` above answers with an object that has no `link`, which App
    // stores and then reads `link.tier` off — a crash the shorter tests here only escaped by
    // unmounting before the promise landed.
    selectPeer: vi.fn(async () => snapshot),
    appVersion: vi.fn(async () => '0.0.0-test'),
    workSpot: vi.fn(async () => snapshot),
    setHuntTarget: vi.fn(async () => snapshot),
    openPanelWindow: vi.fn(async () => {}),
  }
})
vi.mock('./usePounce', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  usePounce: () => ({ alert: state.pounce, dismiss: () => {} }),
}))
vi.mock('./components/Waterfall', () => ({ Waterfall: () => <div data-testid="waterfall" /> }))

import App from './App'
import * as api from './api'
import { workSpot } from './api'

// The budget App.neededHunt.test.tsx sets, for the same real App.
vi.setConfig({ testTimeout: 15_000 })

beforeEach(() => {
  localStorage.clear()
  localStorage.setItem('nexus.needed.autopop', 'off')
  state.needs = [need]
  state.spots = [spot]
  state.pounce = null
  for (const f of Object.values(api)) if (vi.isMockFunction(f)) f.mockClear()
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver
  window.matchMedia = ((q: string) => ({
    matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {},
  }) as unknown as MediaQueryList) as typeof window.matchMedia
})
afterEach(cleanup)

async function open(hash: string, call: string): Promise<HTMLElement> {
  window.location.hash = hash
  render(<App />)
  await waitFor(() => expect(document.querySelector('.app.loading')).toBeNull())
  let row: HTMLElement | undefined
  await waitFor(() => {
    row = screen
      .getAllByRole('row')
      .find((r) => r.getAttribute('aria-label')?.includes(call) || r.textContent?.includes(call))
    expect(row).toBeTruthy()
  })
  return row as HTMLElement
}

/** Every call made to the Open Spotting Network's commands, reads of its scores and status aside.
 * `./api` is mocked whole, so a command added under any such name is seen here. */
const toldTheNetwork = () =>
  Object.entries(api)
    .filter(([name, f]) => /osn/i.test(name) && !/^getOsn/.test(name) && vi.isMockFunction(f))
    .flatMap(([name, f]) => vi.mocked(f as () => unknown).mock.calls.map((args) => [name, args]))

async function workPounce(): Promise<void> {
  state.pounce = pounce
  window.location.hash = '#needed'
  render(<App />)
  await waitFor(() => expect(document.querySelector('.pounce-work')).toBeTruthy())
  fireEvent.click(document.querySelector('.pounce-work') as HTMLElement)
}

const LISTS: [string, () => Promise<unknown>, unknown[]][] = [
  ['the Needed board', async () => fireEvent.click(await open('#needed', 'W9XYZ')), ['digital', 14.074, '20m', 'W9XYZ', undefined]],
  ['the Spots list', async () => fireEvent.click(await open('#spots', 'K1ABC')), ['digital', 14.074, '20m', 'K1ABC', undefined]],
  ['the Pounce banner', workPounce, ['digital', 14.074, '20m', 'VP8PJ']],
]

describe('a Work from a list in the main window', () => {
  it.each(LISTS)('%s tunes to the station once, in its mode', async (_name, work, tuned) => {
    await work()
    await waitFor(() => expect(workSpot).toHaveBeenCalled())
    expect(vi.mocked(workSpot).mock.calls).toEqual([tuned])
  })

  it.each(LISTS)('%s tells the Open Spotting Network nothing', async (_name, work) => {
    await work()
    await waitFor(() => expect(workSpot).toHaveBeenCalled())
    expect(toldTheNetwork()).toEqual([])
  })
})
