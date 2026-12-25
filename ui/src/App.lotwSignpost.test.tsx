// @vitest-environment jsdom
//
// THE LoTW SIGNPOST, WIRED. The Logbook's own test proves the button when it is GIVEN whether LoTW
// is set up and a way into Settings; this one mounts the REAL App (the App.guideUdpLink.test.tsx
// pattern), because the halves that can silently drop out live here: App has to work out "set up"
// from the settings it read and hand the Logbook a way in, and Settings has to land on LoTW's own
// group when the button names it.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, cleanup, waitFor, fireEvent, screen } from '@testing-library/react'
import { findPageRow } from './components/settingsPages.testkit'
import type { AppSnapshot } from './types'
import defaultSettings from './components/__fixtures__/defaultSettings.json'
import { EN } from './i18n'

const snapshot = {
  mycall: 'KD9TAW',
  mygrid: 'EN52',
  mode: 'Normal',
  radio: {
    dialMhz: 14.074,
    band: '20m',
    catOk: true,
    sideband: 'USB',
    transmitting: false,
    txEnabled: false,
    txAllowed: true,
    rxOffsetHz: 1500,
    txOffsetHz: 1500,
    txLevel: 0.5,
    slot: 0,
  },
  aiCw: { enabled: false, status: '', text: '' },
  link: { tier: 'FT8', periodSecs: 15, snrDb: -8, dtSec: 0.1, freqHz: 1500, rv: 0, state: 'idle', quality: 1 },
  stations: [],
  conversations: [],
  activePeer: null,
  qso: null,
  fieldDay: null,
  recentDecodes: [],
  harqRescues: 0,
} as unknown as AppSnapshot

// What each test sets of LoTW's settings, over the fixture's (which sets none of them).
let lotw: Record<string, unknown> = {}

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
    getSettings: vi.fn(async () => ({ ...defaultSettings, mycall: 'KD9TAW', ...lotw })),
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
    setOperatingMode: vi.fn(async () => snapshot),
    haltTx: vi.fn(async () => snapshot),
    setArea: vi.fn(async () => snapshot),
    appVersion: vi.fn(async () => '0.0.0-test'),
    openPanelWindow: vi.fn(async () => {}),
    // What Settings itself reads on mount, answered with real shapes (the
    // SettingsPanel.datafolder.test.tsx list) rather than the auto-stub's `{}`.
    getRigModels: vi.fn(async () => []),
    getAllRigModels: vi.fn(async () => []),
    getSerialPortsDetailed: vi.fn(async () => []),
    getCredentialsStatus: vi.fn(async () => []),
    getConnectionLog: vi.fn(async () => []),
    detectRigs: vi.fn(async () => []),
    getAudioDevices: vi.fn(async () => ({ input: [], output: [] })),
    // `null` is the panel's own "no country-file status yet"; the auto-stub's `{}` would be
    // read as a status with no count and crash the page this test has to reach.
    getCtyStatus: vi.fn(async () => null),
    // The section under test prints these three paths; they are strings, and '' is the
    // panel's own starting value.
    allTxtLocation: vi.fn(async () => ''),
    diagLogLocation: vi.fn(async () => ''),
    recordingsLocation: vi.fn(async () => ''),
  }
})
vi.mock('./toast', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  pushToast: vi.fn(),
  withErrorToast: vi.fn(async (action: () => Promise<unknown>) => action()),
}))
vi.mock('./components/Waterfall', () => ({ Waterfall: () => <div data-testid="waterfall" /> }))

import App from './App'

// Mounting the real App and following a link into Settings is real work that scales with the CPU a
// test gets (App.guideUdpLink.test.tsx measured the same shape at up to 20 s on a starved box).
vi.setConfig({ testTimeout: 45_000 })

/** The id of every element asked to scroll into view. Settings scrolls the section a deep link
 *  targets to the top, so this tells the TARGETED section apart from its neighbours on the same
 *  tab, all of which render. */
const scrolledTo: string[] = []

beforeEach(() => {
  scrolledTo.length = 0
  lotw = {}
  localStorage.clear()
  // A station that has been through the first-run wizard, so nothing covers the top bar.
  localStorage.setItem('nexus.features.v1', JSON.stringify({ profile: 'custom', enabled: {} }))
  localStorage.setItem('nexus.features.wizardSeen', '1')
  // …and has read the "what moved" guide, so no dialog stands over the screen under test.
  localStorage.setItem('nexus.shell.movedSeen', '1')
  // The Open Spotting Network step was answered too (shell/osnRule.ts): this test is not about it.
  localStorage.setItem('nexus.shell.osnSeen', '1')
  localStorage.setItem('nexus.shell.lookSeen', '1')
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
  window.matchMedia = ((q: string) =>
    ({
      matches: false,
      media: q,
      addEventListener() {},
      removeEventListener() {},
      addListener() {},
      removeListener() {},
    }) as unknown as MediaQueryList) as typeof window.matchMedia
  // Radix's menu captures pointers and the guide scrolls its dialog; jsdom has neither.
  Element.prototype.hasPointerCapture = () => false
  Element.prototype.setPointerCapture = () => {}
  Element.prototype.releasePointerCapture = () => {}
  Element.prototype.scrollIntoView = function (this: Element) {
    scrolledTo.push(this.id)
  }
  Element.prototype.scrollTo = () => {}
})
afterEach(cleanup)

const signpost = () => document.querySelector<HTMLButtonElement>('.log-actions > button.log-lotw-setup')
const logbookUp = () => waitFor(() => expect(document.querySelector('.log-summary'), 'the Logbook drew').not.toBeNull())

describe("the Logbook's Set up LoTW, as App wires it", () => {
  it('while LoTW is not set up, opens Settings on the Services tab at the LoTW group', async () => {
    window.location.hash = '#logbook'
    render(<App />)
    await waitFor(() => expect(document.querySelector('.app.loading')).toBeNull())
    await logbookUp()
    const button = await waitFor(() => {
      const b = signpost()
      expect(b, 'the signpost is drawn once the settings are read').not.toBeNull()
      return b as HTMLButtonElement
    })
    expect(button.textContent).toBe(EN['logbook.lotw.setup'])
    fireEvent.click(button)
    const tab = await findPageRow(EN['settings.tabs.uploads'])
    expect(tab.getAttribute('aria-selected')).toBe('true')
    await waitFor(() => expect(document.getElementById('settings-confirmations--lotw'), 'the LoTW group rendered').not.toBeNull())
    await waitFor(() => expect(scrolledTo).toContain('settings-confirmations--lotw'))
  })

  for (const [what, set] of [
    ['a LoTW username', { lotwUsername: 'K0ABC' }],
    ['a Station Location in a station profile only', {
      stationProfiles: [
        { id: 'home', name: '', call: 'KD9TAW', grid: 'EN52', state: '', county: '', cqZone: null, ituZone: null, iota: '', park: '',
          powerW: null, rig: '', antenna: '', lotwLocation: 'Home QTH' },
      ],
    }],
  ] as const) {
    it(`is the upload button again with ${what}`, async () => {
      lotw = set
      window.location.hash = '#logbook'
      render(<App />)
      await waitFor(() => expect(document.querySelector('.app.loading')).toBeNull())
      await logbookUp()
      await waitFor(() => expect(screen.getByRole('button', { name: EN['logbook.lotw.upload.label'] })).toBeTruthy())
      expect(signpost()).toBeNull()
    })
  }
})
