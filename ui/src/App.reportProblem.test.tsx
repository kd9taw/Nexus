// @vitest-environment jsdom
//
// REPORT A PROBLEM, FROM WHERE THE OPERATOR IS: Help ▸ Report a problem…, the Settings diagnostic-log row's button,
// and the after-crash notice, each opening the one report dialog in the REAL App (the App.guideUdpLink.test.tsx
// pattern). The dialog's own behaviour is ReportProblemDialog.test.tsx; what can silently drop out is here: App has
// to hand each entry point its way in, and the keyboard has to come back to the control the dialog was opened from.
// (The fourth entry point, a section's error screen, is ErrorBoundary.test.tsx.)
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, cleanup, waitFor, fireEvent, screen, within } from '@testing-library/react'
import { findPageRow } from './components/settingsPages.testkit'
import type { AppSnapshot } from './types'
import type { ProblemReport, ReportLastRun } from './api'
import defaultSettings from './components/__fixtures__/defaultSettings.json'
import { EN } from './i18n'
import { pushToast } from './toast'
import { haltTx, openExternalUrl } from './api'

const REPORT: ProblemReport = {
  id: 1,
  fileName: 'nexus-report-2026-12-02-2140Z.txt',
  text: '==== NEXUS PROBLEM REPORT ====\n==== SUMMARY ====\nnexus-version: 0.0.0-test\n==== END ====\n',
  sections: [
    { id: 'summary', included: true, lines: 1, bytes: 40, text: '==== SUMMARY ====\nnexus-version: 0.0.0-test\n', error: null },
    { id: 'crash', included: true, lines: 1, bytes: 30, text: '==== CRASH ====\nkind: panic\n', error: null },
  ],
  removed: { myCallsign: 0, otherCallsigns: 0, userPaths: 0, gridShortened: 0, coordinates: 0, credentials: 0, emailAddresses: 0, networkAddresses: 0, hardwareAddresses: 0, messages: 0 },
  form: { version: '0.0.0-test', platform: 'linux x86_64', osVersion: 'Debian 13', package: 'other', radio: '' },
  lastRun: { kind: 'clean', crashed: false, marker: null },
  options: { summary: true, crash: true, logRecent: true, logFull: false, settings: false, audioDevices: false, includeMyCallsign: false },
}
const lastRun: { value: ReportLastRun } = { value: { kind: 'clean', crashed: false, marker: null } }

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
    getSettings: vi.fn(async () => ({ ...defaultSettings, mycall: 'KD9TAW' })),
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
    // Report a problem: a small report, and a last run that crashed (the notice's test).
    problemReportBuild: vi.fn(async () => REPORT),
    problemReportRender: vi.fn(async () => REPORT),
    problemReportSave: vi.fn(async () => ({ path: '/tmp/x.txt', fileName: 'x.txt' })),
    problemReportLastRun: vi.fn(async () => lastRun.value),
  }
})
vi.mock('./toast', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  pushToast: vi.fn(() => 1),
  withErrorToast: vi.fn(async (action: () => Promise<unknown>) => action()),
}))
vi.mock('./components/Waterfall', () => ({ Waterfall: () => <div data-testid="waterfall" /> }))

import App from './App'

// Each test mounts the real App: seconds on a loaded box (see App.guideUdpLink.test.tsx's budget).
vi.setConfig({ testTimeout: 45_000 })

beforeEach(() => {
  localStorage.clear()
  lastRun.value = { kind: 'clean', crashed: false, marker: null }
  vi.mocked(pushToast).mockClear()
  localStorage.setItem('nexus.features.v1', JSON.stringify({ profile: 'custom', enabled: {} }))
  localStorage.setItem('nexus.features.wizardSeen', '1')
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
    ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }) as unknown as MediaQueryList) as typeof window.matchMedia
  Element.prototype.hasPointerCapture = () => false
  Element.prototype.setPointerCapture = () => {}
  Element.prototype.releasePointerCapture = () => {}
  Element.prototype.scrollIntoView = () => {}
  Element.prototype.scrollTo = () => {}
})
afterEach(cleanup)

const reportDialog = () => screen.queryByRole('dialog', { name: EN['report.title'] })

/** Close the dialog with its own Close button; the keyboard must come back to `opener`. */
async function closeAndExpectFocusOn(opener: HTMLElement): Promise<void> {
  const dialog = reportDialog()!
  fireEvent.click(within(dialog).getByRole('button', { name: EN['report.close'] }))
  await waitFor(() => expect(reportDialog(), 'the dialog closed').toBeNull())
  await waitFor(() => expect(document.activeElement, 'the keyboard is back on the control that opened it').toBe(opener))
}

describe('Report a problem — the entry points in the app', () => {
  it('Help ▸ Report a problem… is the menu’s last item, opens the dialog with the keyboard in it, and gives the keyboard back to Help', async () => {
    window.location.hash = '#operate'
    render(<App />)
    await waitFor(() => expect(document.querySelector('.app.loading')).toBeNull())
    const help = screen.getByRole('button', { name: EN['topbar.help.label'] })
    help.focus()
    fireEvent.pointerDown(help, { button: 0, ctrlKey: false, pointerType: 'mouse' })
    const items = await screen.findAllByRole('menuitem')
    expect(items[items.length - 1]?.textContent, 'Report a problem is the last item of Help').toBe(EN['report.menu'])
    fireEvent.click(items[items.length - 1])
    const dialog = await waitFor(() => {
      const d = reportDialog()
      expect(d, 'the report dialog opened').not.toBeNull()
      return d!
    })
    await waitFor(() => expect(dialog.contains(document.activeElement), 'the keyboard is in the dialog').toBe(true))
    await closeAndExpectFocusOn(help)
  })

  it('Settings ▸ the diagnostic log row’s Report a problem… opens the dialog and gives the keyboard back to it', async () => {
    window.location.hash = '#settings'
    render(<App />)
    await waitFor(() => expect(document.querySelector('.app.loading')).toBeNull())
    fireEvent.click(await findPageRow(EN['settings.tabs.app']))
    const button = await screen.findByRole('button', { name: EN['report.settings.button'] })
    button.focus()
    fireEvent.click(button)
    const dialog = await waitFor(() => {
      const d = reportDialog()
      expect(d, 'the report dialog opened').not.toBeNull()
      return d!
    })
    await waitFor(() => expect(dialog.contains(document.activeElement), 'the keyboard is in the dialog').toBe(true))
    await closeAndExpectFocusOn(button)
  })

  it('after a crash, the notice is raised once the station is known, and Report it… opens the dialog on the crash', async () => {
    lastRun.value = { kind: 'panic', crashed: true, marker: '2026-12-02 21:12:03Z' }
    window.location.hash = '#operate'
    render(<App />)
    await waitFor(() => expect(document.querySelector('.app.loading')).toBeNull())
    const call = await waitFor(() => {
      const c = vi.mocked(pushToast).mock.calls.find(([m]) => m === EN['report.notice'])
      expect(c, 'the after-crash notice was raised').toBeTruthy()
      return c!
    })
    const opts = call[3]!
    expect(opts.actionLabel).toBe(EN['report.notice.report'])
    expect(opts.secondaryLabel).toBe(EN['report.notice.dontAsk'])
    expect(reportDialog(), 'the notice opens nothing by itself').toBeNull()
    opts.action!()
    const dialog = await waitFor(() => {
      const d = reportDialog()
      expect(d, 'Report it… opened the dialog').not.toBeNull()
      return d!
    })
    await waitFor(() =>
      expect(within(dialog).getByRole('button', { name: new RegExp(`^${EN['report.item.crash']}`), pressed: true })).toBeTruthy(),
    )
  })

  it('a run that ended cleanly raises no notice', async () => {
    window.location.hash = '#operate'
    render(<App />)
    await waitFor(() => expect(document.querySelector('.app.loading')).toBeNull())
    await new Promise((r) => setTimeout(r, 200))
    expect(vi.mocked(pushToast).mock.calls.some(([m]) => m === EN['report.notice'])).toBe(false)
  })
})

// SUPPORT NEXUS, the menu's item above it and the same button in Settings: each opens the PayPal page in the browser
// through the app's one external-link opener, and a browser that will not open is said. The address is written out
// here, not read from the constant, so a changed address fails.
describe('Support Nexus: Help and Settings', () => {
  const PAYPAL = 'https://www.paypal.com/donate/?hosted_button_id=XEJZ3SGVN3RWJ'
  const LABEL = 'Support Nexus…'

  /** The control at each of the two places, on screen and ready to press. */
  const PLACES: Record<string, () => Promise<HTMLElement>> = {
    'Help': async () => {
      window.location.hash = '#operate'
      render(<App />)
      await waitFor(() => expect(document.querySelector('.app.loading')).toBeNull())
      fireEvent.pointerDown(screen.getByRole('button', { name: EN['topbar.help.label'] }), { button: 0, ctrlKey: false, pointerType: 'mouse' })
      return screen.findByRole('menuitem', { name: LABEL })
    },
    'Settings': async () => {
      window.location.hash = '#settings'
      render(<App />)
      await waitFor(() => expect(document.querySelector('.app.loading')).toBeNull())
      return screen.findByRole('button', { name: LABEL })
    },
  }

  beforeEach(() => {
    vi.mocked(openExternalUrl).mockReset().mockResolvedValue(undefined)
  })

  it('in Help it stands directly above Report a problem…, which stays last', async () => {
    await PLACES['Help']()
    const items = screen.getAllByRole('menuitem').map((i) => i.textContent)
    expect(items.slice(-2)).toEqual([LABEL, EN['report.menu']])
  })

  it('in Settings it stands beside Check for updates', async () => {
    const button = await PLACES['Settings']()
    expect(button.nextElementSibling).toBe(screen.getByRole('button', { name: EN['settings.panel.update.label'] }))
  })

  it.each(Object.keys(PLACES))('%s: a click opens exactly the PayPal page, once, and nothing opens before it', async (place) => {
    const control = await PLACES[place]()
    expect(openExternalUrl, 'nothing opens by itself').not.toHaveBeenCalled()
    fireEvent.click(control)
    await waitFor(() => expect(vi.mocked(openExternalUrl).mock.calls).toEqual([[PAYPAL]]))
    expect(vi.mocked(pushToast).mock.calls.filter(([, kind]) => kind === 'error')).toEqual([])
  })

  it.each(Object.keys(PLACES))('%s: a browser that will not open is said', async (place) => {
    const control = await PLACES[place]()
    vi.mocked(openExternalUrl).mockRejectedValue(new Error('no browser'))
    fireEvent.click(control)
    await waitFor(() => expect(pushToast).toHaveBeenCalledWith('Could not open the link: no browser', 'error'))
  })
})

// The legal notices the GPL asks an interface to show: the way to them must not drop out of either place.
describe('About Nexus: Help and Settings ▸ Nexus itself', () => {
  const about = () => screen.queryByRole('dialog', { name: EN['about.title'] })
  const closed = async (opener: HTMLElement) => {
    fireEvent.click(within(about()!).getByRole('button', { name: EN['about.close'] }))
    await waitFor(() => expect(about(), 'closed').toBeNull())
    await waitFor(() => expect(document.activeElement, 'the keyboard is back where it was').toBe(opener))
  }

  it('Help ▸ About Nexus opens it from the keyboard over the screen in use, stops nothing, and gives the keyboard back', async () => {
    window.location.hash = '#operate'
    render(<App />)
    await waitFor(() => expect(document.querySelector('.app.loading')).toBeNull())
    const view = document.querySelector('main')
    const help = screen.getByRole('button', { name: EN['topbar.help.label'] })
    help.focus()
    fireEvent.keyDown(help, { key: 'Enter' })
    const item = await screen.findByRole('menuitem', { name: EN['about.title'] })
    vi.mocked(haltTx).mockClear()
    item.focus()
    fireEvent.keyDown(item, { key: 'Enter' })
    await waitFor(() => expect(about()).not.toBeNull())
    expect(about()!.textContent).toContain('Copyright (C) 2026 KD9TAW')
    await waitFor(() => expect(about()!.contains(document.activeElement), 'the keyboard is in it').toBe(true))
    expect(document.querySelector('main'), 'the screen under it is the same one').toBe(view)
    await closed(help)
    expect(haltTx).not.toHaveBeenCalled()
  })

  it('Settings ▸ Nexus itself has it, never folded', async () => {
    window.location.hash = '#settings'
    render(<App />)
    await waitFor(() => expect(document.querySelector('.app.loading')).toBeNull())
    fireEvent.click(await screen.findByRole('tab', { name: 'Nexus itself' }))
    const button = await screen.findByRole('button', { name: EN['about.title'] })
    expect(button.closest('[data-folded]')).toBeNull()
    button.focus()
    fireEvent.click(button)
    await waitFor(() => expect(about()).not.toBeNull())
    await closed(button)
  })
})
