// @vitest-environment jsdom
//
// The first-run experience question, through the REAL App (the App.neededWizard.test.tsx harness):
// a fresh install is asked, and its answer is written through its own writer and picks the
// starting features; the guide and the first-contact walk follow Finish one after the other. An
// updating station (feature state already stored) is shown no wizard, no question, and nothing is
// written or changed. "Fresh" is the settings file's word (`setupWizardSeen: false`, only where
// there was no settings file), so an existing station whose WebView storage was wiped is never shown
// the wizard either. Re-run from Settings, the wizard keeps the screens on now.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, render, cleanup, waitFor, fireEvent, screen, within } from '@testing-library/react'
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

// Settings are needed only by the dismissal case: App renders the wizard as
// `showWizard && settings`, so without them there is no wizard to dismiss.
let settingsAnswer: unknown = null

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
    getSnapshot: vi.fn(async () => snapshot),
    subscribeSnapshot: vi.fn(() => () => {}),
    getAwards: vi.fn(async () => ({ achievements: [] })),
    getJourney: vi.fn(async () => ({ firsts: [], feats: [], ladders: [] })),
    getSettings: vi.fn(async () => settingsAnswer),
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
    // Escape on the wizard also reaches App's window-level Esc (a stop control), which answers
    // with a SNAPSHOT; the auto-stub's `{}` would be fed straight into setSnap.
    haltTx: vi.fn(async () => snapshot),
    setArea: vi.fn(async () => snapshot),
    // Operate picked in the top bar sets the tier, answered with a snapshot too.
    setTier: vi.fn(async () => snapshot),
    appVersion: vi.fn(async () => '0.0.0-test'),
    openPanelWindow: vi.fn(async () => {}),
    setLicenseClass: vi.fn(async () => snapshot),
    setExperienceLevel: vi.fn(async () => snapshot),
    markSetupWizardSeen: vi.fn(async () => snapshot),
    // What Settings reads as it opens (the re-run case opens it from there).
    getRigModels: vi.fn(async () => []),
    getAllRigModels: vi.fn(async () => []),
    getSerialPortsDetailed: vi.fn(async () => []),
    getCredentialsStatus: vi.fn(async () => []),
    getConnectionLog: vi.fn(async () => []),
    detectRigs: vi.fn(async () => []),
    getAudioDevices: vi.fn(async () => ({ input: [], output: [] })),
    getCtyStatus: vi.fn(async () => null),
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
// The log form reads the log through a query this harness does not answer; nothing here logs.
vi.mock('./components/LogEntry', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  LogEntry: () => null,
}))

import App from './App'
import { CONTEST_SETUP_SAVED_EVENT } from './components/ContestSetupWizard'
import { withErrorToast } from './toast'
import { haltTx, markSetupWizardSeen, setExperienceLevel, setLicenseClass, setSettings } from './api'

vi.setConfig({ testTimeout: 15_000 })

const calls = (f: unknown) => (f as ReturnType<typeof vi.fn>).mock.calls

beforeEach(() => {
  localStorage.clear()
  // A new install: there was no settings file, so the backend says the wizard was never done.
  settingsAnswer = { ...defaultSettings, setupWizardSeen: false }
  vi.clearAllMocks()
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
})
afterEach(cleanup)

async function mount(hash = '#operate'): Promise<void> {
  window.location.hash = hash
  render(<App />)
  await waitFor(() => expect(document.querySelector('.app.loading')).toBeNull())
  await new Promise((r) => setTimeout(r, 50))
}

describe('the first-run experience question in the app', () => {
  it('a fresh install is asked; New to the hobby saves the answer, starts the starter set, then guide and walk', async () => {
    await mount()
    await screen.findByRole('heading', { name: EN['setup.about.title'] })
    fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${EN['setup.about.newToHobby']}`) }))
    // About you → Look and feel → station → rig → log → layout → the last step.
    for (let i = 0; i < 6; i++) fireEvent.click(screen.getByRole('button', { name: /Next/ }))
    fireEvent.click(screen.getByRole('button', { name: /^Finish/ }))
    await waitFor(() => expect(calls(setExperienceLevel)).toEqual([['newToHobby']]))
    // The class was left as the station holds it (Outside the US), so there is none to write
    // (App.wizardLicence.test.tsx holds the licence class; the order of the writes is
    // App.journeys.test.tsx's).
    expect(calls(setLicenseClass)).toEqual([])
    const stored = JSON.parse(localStorage.getItem('nexus.features.v1') ?? '{}')
    expect(stored.profile).toBe('starter')
    expect(stored.enabled.phone).toBe(false)
    // The guide first; the walk once it closes, never two dialogs at once.
    await screen.findByRole('dialog', { name: EN['gettingStarted.title'] })
    expect(screen.queryByRole('dialog', { name: EN['firstContact.title'] })).toBeNull()
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    await screen.findByRole('dialog', { name: EN['firstContact.title'] })
    fireEvent.click(screen.getByRole('button', { name: EN['firstContact.close'] }))
    // The first run ends with the Open Spotting Network step, on its own and UNTICKED (opt-in). Nothing
    // has been saved for it yet: both settings go on only with the box ticked and its Continue.
    const step = await screen.findByRole('dialog', { name: EN['osn.step.title'] })
    expect((within(step).getByRole('checkbox') as HTMLInputElement).checked).toBe(false)
    fireEvent.click(within(step).getByRole('checkbox'))
    expect(calls(setSettings).some(([s]) => (s as { osn?: unknown }).osn != null)).toBe(false)
    fireEvent.click(within(step).getByRole('button', { name: EN['osn.step.continue'] }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await waitFor(() => expect((calls(setSettings)[calls(setSettings).length - 1]?.[0] as { osn?: unknown }).osn).toEqual({ takePart: true, showScores: true, consented: true, figures: true, sendHeard: true }))
    // Done is recorded in the settings file, its one writer.
    expect(calls(markSetupWizardSeen).length).toBe(1)
  })

  it('Finish with Settings ▸ Confirmations asked for: the network step waits until Settings closes, then opens once', async () => {
    Element.prototype.scrollIntoView = () => {}
    Element.prototype.scrollTo = () => {}
    await mount()
    await screen.findByRole('heading', { name: EN['setup.about.title'] })
    fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${EN['setup.about.experienced']}`) }))
    // About you → Look and feel → station → rig → log, where the offer to open Settings is.
    for (let i = 0; i < 4; i++) fireEvent.click(screen.getByRole('button', { name: /Next/ }))
    fireEvent.click(screen.getByRole('button', { name: new RegExp(EN['setup.services.openAfter.label']) }))
    // → layout → the last step.
    for (let i = 0; i < 2; i++) fireEvent.click(screen.getByRole('button', { name: /Next/ }))
    fireEvent.click(screen.getByRole('button', { name: /^Finish/ }))
    // Settings ▸ Confirmations opens, and the step does not stand over it.
    await waitFor(() => expect(document.getElementById('settings-confirmations')).not.toBeNull())
    await new Promise((r) => setTimeout(r, 300))
    expect(screen.queryByRole('dialog', { name: EN['osn.step.title'] })).toBeNull()
    expect(document.getElementById('settings-confirmations')).not.toBeNull()
    // Settings closed (an area picked in the top bar): now the step opens, on its own and unticked.
    fireEvent.click(document.querySelector('.shell-areas [data-area="operate"]') as HTMLElement)
    await waitFor(() => expect(document.getElementById('settings-confirmations')).toBeNull())
    const step = await screen.findByRole('dialog', { name: EN['osn.step.title'] })
    expect((within(step).getByRole('checkbox') as HTMLInputElement).checked).toBe(false)
    fireEvent.keyDown(step, { key: 'Escape' })
    await waitFor(() => expect(screen.queryByRole('dialog', { name: EN['osn.step.title'] })).toBeNull())
    // Closed without Continue: nothing turned on, and it is not asked again.
    expect(calls(setSettings).some(([s]) => (s as { osn?: { takePart?: boolean } }).osn?.takePart === true)).toBe(false)
    expect(localStorage.getItem('nexus.shell.osnSeen')).toBe('1')
  })

  it('an earlier yes counts (operator ruling): a station whose switches were on before this version is not asked again', async () => {
    // What the station hands over after loading a settings file from before the consent screen with a
    // switch on: the load counted that yes as consent (settings.rs).
    settingsAnswer = { ...defaultSettings, setupWizardSeen: true, mycall: 'KD9TAW', mygrid: 'EN52', osn: { takePart: true, showScores: true, consented: true } }
    localStorage.setItem('nexus.features.wizardSeen', '1')
    localStorage.setItem('nexus.shell.welcomeSeen', '1')
    localStorage.setItem('nexus.shell.movedSeen', '1')
    localStorage.setItem('nexus.shell.lookSeen', '1')
    localStorage.setItem('nexus.shell.osnSeen', '1')
    await mount()
    await new Promise((r) => setTimeout(r, 300))
    expect(screen.queryByRole('dialog', { name: EN['osn.step.title'] })).toBeNull()
    expect(calls(setSettings).some(([s]) => (s as { osn?: unknown }).osn !== undefined)).toBe(false)
  })

  describe('the band figures page, for a station already taking part', () => {
    const osn = { takePart: false, showScores: true, consented: true, notices: false, watchFields: ['JO'] }
    const saves = () => calls(setSettings).map(([s]) => s)
    const open = async () => {
      settingsAnswer = { ...defaultSettings, setupWizardSeen: true, mycall: 'KD9TAW', mygrid: 'EN52', osn }
      for (const k of ['features.wizardSeen', 'shell.welcomeSeen', 'shell.movedSeen', 'shell.lookSeen', 'shell.osnSeen']) localStorage.setItem(`nexus.${k}`, '1')
      await mount()
      return screen.findByRole('dialog', { name: EN['osn.step.figures.title'] })
    }
    it('ticked and continued saves the figures and nothing else', async () => {
      const page = await open()
      fireEvent.click(within(page).getByRole('checkbox'))
      expect(saves().some((s) => (s as { osn?: { figures?: boolean } }).osn?.figures)).toBe(false)
      const before = saves().length
      fireEvent.click(within(page).getByRole('button', { name: EN['osn.step.continue'] }))
      await waitFor(() => expect(saves().length).toBe(before + 1))
      expect(saves()[before]).toEqual({ ...(settingsAnswer as object), osn: { ...osn, figures: true } })
    })
    it('a save that fails leaves it unanswered, so the next launch asks again', async () => {
      const page = await open()
      fireEvent.click(within(page).getByRole('checkbox'))
      vi.mocked(withErrorToast).mockImplementationOnce(async () => null)
      fireEvent.click(within(page).getByRole('button', { name: EN['osn.step.continue'] }))
      await waitFor(() => expect(screen.queryByRole('dialog', { name: EN['osn.step.figures.title'] })).toBeNull())
      await new Promise((r) => setTimeout(r, 50))
      expect(localStorage.getItem('nexus.shell.osnFiguresSeen')).toBeNull()
    })
    it.each([['contest mode on, its session not entered', { fdActive: true }], ['an Unassisted entry', { unassistedMode: true }]])('not asked with %s, nor is the step', async (_name, over) => {
      for (const seen of ['1', null]) {
        localStorage.clear()
        settingsAnswer = { ...defaultSettings, setupWizardSeen: true, mycall: 'KD9TAW', mygrid: 'EN52', osn, ...over }
        for (const k of ['features.wizardSeen', 'shell.welcomeSeen', 'shell.movedSeen', 'shell.lookSeen']) localStorage.setItem(`nexus.${k}`, '1')
        if (seen) localStorage.setItem('nexus.shell.osnSeen', seen)
        await mount()
        await new Promise((r) => setTimeout(r, 300))
        expect(screen.queryByRole('dialog', { name: EN['osn.step.figures.title'] })).toBeNull()
        expect(screen.queryByRole('dialog', { name: EN['osn.step.title'] })).toBeNull()
        cleanup()
      }
    })
    it('its yes changes nothing where the station left the network meanwhile', async () => {
      const page = await open()
      fireEvent.click(within(page).getByRole('checkbox'))
      const left = { ...osn, showScores: false }
      settingsAnswer = { ...(settingsAnswer as object), osn: left } as typeof settingsAnswer
      fireEvent.click(within(page).getByRole('button', { name: EN['osn.step.continue'] }))
      await waitFor(() => expect(localStorage.getItem('nexus.shell.osnFiguresSeen')).toBe('1'))
      expect(saves().map((s) => (s as { osn?: unknown }).osn).filter((o) => JSON.stringify(o) !== JSON.stringify(left) && o !== undefined)).toEqual([])
    })
    it('the step’s own yes keeps the watch list and the notices as they were', async () => {
      const before = { takePart: false, showScores: false, consented: false, notices: false, watchFields: ['JO'] }
      settingsAnswer = { ...defaultSettings, setupWizardSeen: true, mycall: 'KD9TAW', mygrid: 'EN52', osn: before }
      for (const k of ['features.wizardSeen', 'shell.welcomeSeen', 'shell.movedSeen', 'shell.lookSeen']) localStorage.setItem(`nexus.${k}`, '1')
      await mount()
      const step = await screen.findByRole('dialog', { name: EN['osn.step.title'] })
      fireEvent.click(within(step).getByRole('checkbox'))
      fireEvent.click(within(step).getByRole('button', { name: EN['osn.step.continue'] }))
      await waitFor(() => expect((saves()[saves().length - 1] as { osn?: unknown } | undefined)?.osn).toEqual({ takePart: true, showScores: true, consented: true, figures: true, sendHeard: true, notices: false, watchFields: ['JO'] }))
    })
    it.each([
      ['"Not now" with the box ticked', true, 'osn.invite.notNow'],
      ['Continue with the box unticked', false, 'osn.step.continue'],
    ] as const)('the step has one box, and %s turns on nothing, the decodes included', async (_name, tickIt, button) => {
      settingsAnswer = { ...defaultSettings, setupWizardSeen: true, mycall: 'KD9TAW', mygrid: 'EN52', osn: { takePart: false, showScores: false, consented: false } }
      for (const k of ['features.wizardSeen', 'shell.welcomeSeen', 'shell.movedSeen', 'shell.lookSeen']) localStorage.setItem(`nexus.${k}`, '1')
      await mount()
      const step = await screen.findByRole('dialog', { name: EN['osn.step.title'] })
      expect(within(step).getAllByRole('checkbox')).toHaveLength(1)
      if (tickIt) fireEvent.click(within(step).getByRole('checkbox', { name: EN['osn.step.join'] }))
      const before = saves().length
      fireEvent.click(within(step).getByRole('button', { name: EN[button] }))
      await waitFor(() => expect(localStorage.getItem('nexus.shell.osnSeen')).toBe('1'))
      await new Promise((r) => setTimeout(r, 50))
      expect(saves().length).toBe(before)
      expect(screen.queryByRole('dialog', { name: EN['osn.step.heard.title'] })).toBeNull()
    })
    it('once they were in use, stopping them in Settings does not bring it, at this launch or the next', async () => {
      const used = { ...osn, figures: true }
      settingsAnswer = { ...defaultSettings, setupWizardSeen: true, mycall: 'KD9TAW', mygrid: 'EN52', osn: used }
      for (const k of ['features.wizardSeen', 'shell.welcomeSeen', 'shell.movedSeen', 'shell.lookSeen', 'shell.osnSeen']) localStorage.setItem(`nexus.${k}`, '1')
      await mount()
      const quiet = async () => {
        await new Promise((r) => setTimeout(r, 300))
        expect(screen.queryByRole('dialog', { name: EN['osn.step.figures.title'] })).toBeNull()
      }
      await quiet()
      settingsAnswer = { ...(settingsAnswer as object), osn: { ...used, figures: false } } as typeof settingsAnswer
      // A save made in this window: App reads the settings again.
      await act(async () => void window.dispatchEvent(new Event(CONTEST_SETUP_SAVED_EVENT)))
      await quiet()
      cleanup()
      await mount()
      await quiet()
    })
    it.each([
      ['stopped, the network turned on for the first time', true],
      ['CONTROL: never pressed, off beside "Show scores"', false],
    ])('in Settings, saved, the band figures %s: asked afterwards only where it was never answered', async (_name, no) => {
      const off = { ...osn, showScores: !no, consented: !no, figures: false }
      settingsAnswer = { ...defaultSettings, setupWizardSeen: true, mycall: 'KD9TAW', mygrid: 'EN52', osn: off }
      for (const k of ['features.wizardSeen', 'shell.welcomeSeen', 'shell.movedSeen', 'shell.lookSeen', 'shell.osnSeen', 'shell.osnHeardSeen']) localStorage.setItem(`nexus.${k}`, '1')
      vi.mocked(setSettings).mockImplementation(async (s) => {
        settingsAnswer = s
        return snapshot
      })
      const asked = async () => {
        await new Promise((r) => setTimeout(r, 300))
        return screen.queryByRole('dialog', { name: EN['osn.step.figures.title'] }) != null
      }
      try {
        await mount('#settings')
        fireEvent.click(await screen.findByRole('tab', { name: 'Spots and alerts' }))
        fireEvent.click(await screen.findByRole('switch', { name: EN['osn.settings.takePart.label'] }))
        if (no) fireEvent.click(screen.getByRole('button', { name: EN['osn.settings.figures.stop'] }), { detail: 1 })
        const before = saves().length
        fireEvent.click(screen.getAllByRole('button', { name: 'Save' }).find((b) => (b as HTMLButtonElement).type === 'submit')!)
        await waitFor(() => expect(saves().length).toBe(before + 1))
        const now = (settingsAnswer as { osn: { takePart: boolean; consented: boolean; figures?: boolean } }).osn
        expect([now.takePart, now.consented, now.figures === true]).toEqual([true, true, false])
        fireEvent.click(document.querySelector('.shell-areas [data-area="operate"]') as HTMLElement)
        await waitFor(() => expect(screen.queryByRole('tab', { name: 'Spots and alerts' })).toBeNull())
        expect(await asked(), 'the same launch, Settings closed').toBe(!no)
        cleanup()
        await mount()
        expect(await asked(), 'the next launch').toBe(!no)
      } finally {
        vi.mocked(setSettings).mockImplementation(async () => ({}) as never)
      }
    })
    it('Escape saves nothing, and still reaches the screen’s own stop', async () => {
      const page = await open()
      vi.mocked(haltTx).mockClear()
      const before = saves().length
      fireEvent.keyDown(page, { key: 'Escape' })
      await waitFor(() => expect(screen.queryByRole('dialog', { name: EN['osn.step.figures.title'] })).toBeNull())
      expect(haltTx).toHaveBeenCalled()
      expect(saves().length).toBe(before)
    })
  })

  describe('the decodes page, for a station already sharing how its calls end', () => {
    const osn = { takePart: true, showScores: true, consented: true, figures: true, notices: false, watchFields: ['JO'] }
    const saves = () => calls(setSettings).map(([s]) => s)
    const open = async (marks = ['shell.osnSeen', 'shell.osnFiguresSeen']) => {
      settingsAnswer = { ...defaultSettings, setupWizardSeen: true, mycall: 'KD9TAW', mygrid: 'EN52', osn }
      for (const k of ['features.wizardSeen', 'shell.welcomeSeen', 'shell.movedSeen', 'shell.lookSeen', ...marks]) localStorage.setItem(`nexus.${k}`, '1')
      await mount()
      return screen.findByRole('dialog', { name: EN['osn.step.heard.title'] })
    }
    it('nothing is saved before a tick and Continue; then the decodes and nothing else', async () => {
      const page = await open()
      fireEvent.click(within(page).getByRole('checkbox'))
      expect(saves().some((s) => (s as { osn?: { sendHeard?: boolean } }).osn?.sendHeard)).toBe(false)
      const before = saves().length
      fireEvent.click(within(page).getByRole('button', { name: EN['osn.step.continue'] }))
      await waitFor(() => expect(saves().length).toBe(before + 1))
      expect(saves()[before]).toEqual({ ...(settingsAnswer as object), osn: { ...osn, sendHeard: true } })
    })
    it('it comes to one who agreed in an earlier version and never answered the step: nothing is sent until they do', async () => {
      const page = await open([])
      expect(screen.queryByRole('dialog', { name: EN['osn.step.title'] })).toBeNull()
      expect((within(page).getByRole('checkbox') as HTMLInputElement).checked).toBe(false)
      expect(saves().filter((s) => (s as { osn?: { sendHeard?: boolean } }).osn?.sendHeard)).toEqual([])
      const before = saves().length
      fireEvent.click(within(page).getByRole('checkbox'))
      fireEvent.click(within(page).getByRole('button', { name: EN['osn.step.continue'] }))
      await waitFor(() => expect(saves().length).toBe(before + 1))
      expect(saves()[before]).toEqual({ ...(settingsAnswer as object), osn: { ...osn, sendHeard: true } })
    })
    it('Continue unticked saves nothing and marks it answered', async () => {
      const page = await open()
      const before = saves().length
      fireEvent.click(within(page).getByRole('button', { name: EN['osn.step.continue'] }))
      await waitFor(() => expect(localStorage.getItem('nexus.shell.osnHeardSeen')).toBe('1'))
      expect(saves().length).toBe(before)
    })
    it.each([
      ['turned off, "Share how my calls end" on for the first time', true],
      ['CONTROL: never pressed, off by itself beside "Show scores"', false],
    ])('in Settings, saved, the decodes switch %s: asked afterwards only where it was never answered', async (_name, no) => {
      const off = { ...osn, takePart: false, showScores: !no, consented: !no }
      settingsAnswer = { ...defaultSettings, setupWizardSeen: true, mycall: 'KD9TAW', mygrid: 'EN52', osn: off }
      for (const k of ['features.wizardSeen', 'shell.welcomeSeen', 'shell.movedSeen', 'shell.lookSeen', 'shell.osnSeen', 'shell.osnFiguresSeen']) localStorage.setItem(`nexus.${k}`, '1')
      vi.mocked(setSettings).mockImplementation(async (s) => {
        settingsAnswer = s
        return snapshot
      })
      const asked = async () => {
        await new Promise((r) => setTimeout(r, 300))
        return screen.queryByRole('dialog', { name: EN['osn.step.heard.title'] }) != null
      }
      try {
        await mount('#settings')
        fireEvent.click(await screen.findByRole('tab', { name: 'Spots and alerts' }))
        fireEvent.click(await screen.findByRole('switch', { name: EN['osn.settings.takePart.label'] }))
        if (no) fireEvent.click(screen.getByRole('switch', { name: EN['osn.settings.heard.label'] }))
        const before = saves().length
        fireEvent.click(screen.getAllByRole('button', { name: 'Save' }).find((b) => (b as HTMLButtonElement).type === 'submit')!)
        await waitFor(() => expect(saves().length).toBe(before + 1))
        const now = (settingsAnswer as { osn: { takePart: boolean; consented: boolean; sendHeard?: boolean } }).osn
        expect([now.takePart, now.consented, now.sendHeard === true]).toEqual([true, true, false])
        fireEvent.click(document.querySelector('.shell-areas [data-area="operate"]') as HTMLElement)
        await waitFor(() => expect(screen.queryByRole('tab', { name: 'Spots and alerts' })).toBeNull())
        expect(await asked(), 'the same launch, Settings closed').toBe(!no)
        cleanup()
        await mount()
        expect(await asked(), 'the next launch').toBe(!no)
      } finally {
        vi.mocked(setSettings).mockImplementation(async () => ({}) as never)
      }
    })
    it('its yes changes nothing where the station stopped sharing how its calls end meanwhile', async () => {
      const page = await open()
      fireEvent.click(within(page).getByRole('checkbox'))
      const left = { ...osn, takePart: false }
      settingsAnswer = { ...(settingsAnswer as object), osn: left } as typeof settingsAnswer
      fireEvent.click(within(page).getByRole('button', { name: EN['osn.step.continue'] }))
      await waitFor(() => expect(localStorage.getItem('nexus.shell.osnHeardSeen')).toBe('1'))
      expect(saves().map((s) => (s as { osn?: { sendHeard?: boolean } }).osn?.sendHeard).filter(Boolean)).toEqual([])
    })
  })

  it('skipping on a new install records the wizard as done, and answers nothing', async () => {
    await mount()
    await screen.findByRole('heading', { name: EN['setup.about.title'] })
    fireEvent.click(screen.getByRole('button', { name: /set it up myself/ }))
    await waitFor(() => expect(calls(markSetupWizardSeen).length).toBe(1))
    expect(calls(setExperienceLevel)).toEqual([])
    expect(screen.queryByText(EN['setup.about.title'])).toBeNull()
  })

  it('an existing station whose WebView storage was wiped is shown no wizard and asked nothing', async () => {
    // A data reset or reinstall: no browser copy of the features or of "wizard seen". The settings
    // file is there and predates the key, so it is not a new install.
    settingsAnswer = defaultSettings
    expect('setupWizardSeen' in defaultSettings).toBe(false)
    await mount()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.queryByText(EN['setup.about.title'])).toBeNull()
    expect(calls(setExperienceLevel)).toEqual([])
    expect(calls(setSettings)).toEqual([])
    expect(localStorage.getItem('nexus.features.v1')).toBeNull()
  })

  it('re-run from Settings, Finish keeps the screens the operator has on now', async () => {
    settingsAnswer = { ...defaultSettings, setupWizardSeen: true, experienceLevel: 'newToHobby' }
    // Everything on, by hand: the stored answer's preset (the starter set) would turn screens off.
    const tuned = JSON.stringify({ profile: 'custom', enabled: {} })
    localStorage.setItem('nexus.features.v1', tuned)
    localStorage.setItem('nexus.features.wizardSeen', '1')
    // …and has read the "what moved" guide, so no dialog stands over the screen under test.
    localStorage.setItem('nexus.shell.movedSeen', '1')
    // The Open Spotting Network step was answered too (shell/osnRule.ts): this test is not about it.
    localStorage.setItem('nexus.shell.osnSeen', '1')
    localStorage.setItem('nexus.shell.lookSeen', '1')
    Element.prototype.scrollIntoView = () => {}
    Element.prototype.scrollTo = () => {}
    await mount('#settings')
    fireEvent.click(await screen.findByRole('tab', { name: EN['settings.tabs.app'] }))
    fireEvent.click(await screen.findByRole('button', { name: EN['settings.features.rerunWizard'] }))
    await screen.findByRole('heading', { name: EN['setup.station.title'] })
    expect(screen.queryByText(EN['setup.about.title'])).toBeNull()
    for (let i = 0; i < 4; i++) fireEvent.click(screen.getByRole('button', { name: /Next/ }))
    fireEvent.click(screen.getByRole('button', { name: /^Finish/ }))
    await waitFor(() => expect(screen.queryByRole('heading', { name: EN['setup.finish.title'] })).toBeNull())
    expect(localStorage.getItem('nexus.features.v1')).toBe(tuned)
    expect(calls(setExperienceLevel)).toEqual([])
    // Untouched, so nothing is written: not the class, not the "done" record it already has.
    expect(calls(setLicenseClass)).toEqual([])
    expect(calls(markSetupWizardSeen)).toEqual([])
  })

  it('Help ▸ Your first FT8 contact says what a double-click does with this station\'s setting', async () => {
    const helpWalk = async () => {
      fireEvent.pointerDown(screen.getByRole('button', { name: EN['topbar.help.label'] }), {
        button: 0,
        ctrlKey: false,
        pointerType: 'mouse',
      })
      fireEvent.click(await screen.findByText(EN['firstContact.title']))
      return screen.findByRole('dialog', { name: EN['firstContact.title'] })
    }
    localStorage.setItem('nexus.features.wizardSeen', '1')
    // …and has read the "what moved" guide, so no dialog stands over the screen under test.
    localStorage.setItem('nexus.shell.movedSeen', '1')
    // The Open Spotting Network step was answered too (shell/osnRule.ts): this test is not about it.
    localStorage.setItem('nexus.shell.osnSeen', '1')
    localStorage.setItem('nexus.shell.lookSeen', '1')
    // "Double-click arms TX" off: the walk must not promise that a double-click turns TX on.
    settingsAnswer = { ...defaultSettings, setupWizardSeen: true, doubleClickSetsTx: false }
    await mount()
    let walk = await helpWalk()
    expect(walk.textContent).toContain('Double-click arms TX')
    expect(walk.textContent).not.toContain('That turns TX on')
    cleanup()
    // Control: on (the default), it says a double-click turns TX on, maybe at once.
    settingsAnswer = { ...defaultSettings, setupWizardSeen: true }
    await mount()
    walk = await helpWalk()
    expect(walk.textContent).toContain('That turns TX on')
    expect(walk.textContent).toContain('right away')
  })

  it('an updating station sees no wizard and no question, and nothing is written or changed', async () => {
    const before = JSON.stringify({ profile: 'custom', enabled: { phone: false, cw: true } })
    localStorage.setItem('nexus.features.v1', before)
    localStorage.setItem('nexus.features.wizardSeen', '1')
    // …and has read the "what moved" guide, so no dialog stands over the screen under test.
    localStorage.setItem('nexus.shell.movedSeen', '1')
    // The Open Spotting Network step was answered too (shell/osnRule.ts): this test is not about it.
    localStorage.setItem('nexus.shell.osnSeen', '1')
    localStorage.setItem('nexus.shell.lookSeen', '1')
    await mount()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.queryByText(EN['setup.about.title'])).toBeNull()
    expect(calls(setExperienceLevel)).toEqual([])
    expect(calls(setSettings)).toEqual([])
    expect(localStorage.getItem('nexus.features.v1')).toBe(before)
  })
})

// LOOK AND FEEL, through the real App (operator, 2026-11-30): the wizard's second step is App's own
// theme, built-in theme and text-size hooks, so a card pressed there repaints the document and is
// stored; and a station set up under the previous layout is shown the welcome screen once (shell/Welcome.tsx),
// whose Choose a theme opens the theme gallery in Settings. A new install is shown the wizard's own
// welcome lines instead, and never the welcome screen.
describe('Look and feel in the app', () => {
  const root = document.documentElement
  beforeEach(() => {
    for (const a of ['data-theme', 'data-skin', 'data-text-size']) root.removeAttribute(a)
    Element.prototype.scrollIntoView = () => {}
    Element.prototype.scrollTo = () => {}
  })
  const card = () => screen.queryByRole('dialog', { name: EN['frame.welcome.title'] })

  it('a fresh install opens Dark, and the wizard\'s second step repaints the app as a card is pressed', async () => {
    await mount()
    await screen.findByRole('heading', { name: EN['setup.about.title'] })
    // The wizard is a new install's welcome: what it is about to ask, and that transmit is off.
    const wizard = screen.getByRole('dialog')
    expect(wizard.textContent).toContain(EN['setup.about.welcome'])
    expect(wizard.textContent).toContain(EN['setup.about.txOff'])
    expect(root.getAttribute('data-theme')).toBe('dark')
    expect(localStorage.getItem('tempo-theme')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /^Next/ }))
    await screen.findByRole('heading', { name: EN['setup.look.title'] })
    expect(document.querySelector('.wizard-dot.cur')?.textContent).toContain(`2 ${EN['setup.steps.look']}`)
    fireEvent.click(screen.getByRole('button', { name: EN['theme.lagoon.label'] }))
    await waitFor(() => expect(root.getAttribute('data-skin')).toBe('lagoon'))
    expect(localStorage.getItem('nexus-skin')).toBe('lagoon')
    fireEvent.click(screen.getByRole('button', { name: EN['theme.light.label'] }))
    await waitFor(() => expect(root.getAttribute('data-theme')).toBe('light'))
    expect(root.getAttribute('data-skin')).toBeNull()
    expect(localStorage.getItem('tempo-theme')).toBe('light')
    fireEvent.click(screen.getByRole('button', { name: EN['settings.workspace.textSize.larger'] }))
    await waitFor(() => expect(root.getAttribute('data-text-size')).toBe('larger'))
    // The first run offers no link out of the setup, and goes on to the station.
    expect(screen.queryByRole('button', { name: EN['setup.look.more'] })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /^Next/ }))
    await screen.findByRole('heading', { name: EN['setup.station.title'] })
  })

  it('an install set up in this version is never shown the welcome screen: skipping the wizard marks it seen', async () => {
    await mount()
    await screen.findByRole('heading', { name: EN['setup.about.title'] })
    expect(localStorage.getItem('nexus.shell.lookSeen')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /set it up myself/ }))
    await waitFor(() => expect(calls(markSetupWizardSeen).length).toBe(1))
    expect(['nexus.shell.welcomeSeen', 'nexus.shell.movedSeen', 'nexus.shell.lookSeen'].map((k) => localStorage.getItem(k))).toEqual(['1', '1', '1'])
    expect(card()).toBeNull()
    // Its first run ends with the Open Spotting Network step alone. Its box left untouched (it opens
    // unticked), Continue saves nothing: both settings stay off as they ship, and nothing is consented.
    const step = await screen.findByRole('dialog', { name: EN['osn.step.title'] })
    expect((within(step).getByRole('checkbox') as HTMLInputElement).checked).toBe(false)
    fireEvent.click(within(step).getByRole('button', { name: EN['osn.step.continue'] }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(calls(setSettings).some(([s]) => (s as { osn?: unknown }).osn != null)).toBe(false)
    cleanup()
    // The next launch of that install: no welcome.
    settingsAnswer = { ...defaultSettings, setupWizardSeen: true }
    await mount()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('a station set up under the previous layout is shown the welcome once, and Choose a theme opens the theme gallery', async () => {
    settingsAnswer = { ...defaultSettings, setupWizardSeen: true }
    localStorage.setItem('nexus.features.v1', JSON.stringify({ profile: 'custom', enabled: {} }))
    localStorage.setItem('nexus.features.wizardSeen', '1')
    // It chose Light long ago: the welcome changes nothing by itself.
    localStorage.setItem('tempo-theme', 'light')
    await mount()
    await waitFor(() => expect(card()).toBeTruthy())
    // The Open Spotting Network step is the welcome's first page; past it, the welcome as it was.
    fireEvent.click(screen.getByRole('button', { name: EN['osn.step.continue'] }))
    expect(root.getAttribute('data-theme')).toBe('light')
    // One dialog, where there were three in a row; and a theme was chosen here, so nothing is said of Dark.
    expect(screen.getAllByRole('dialog')).toHaveLength(1)
    expect(card()?.textContent).not.toContain(EN['frame.welcome.changed.title'])
    fireEvent.click(screen.getByRole('button', { name: EN['frame.look.open'] }))
    await waitFor(() => expect(card()).toBeNull())
    // Settings ▸ Appearance ▸ Theme: the gallery's own cards, Light pressed.
    await waitFor(() => expect(document.querySelector('#settings-theme .theme-gallery')).toBeTruthy())
    const gallery = document.querySelector('#settings-theme .theme-gallery') as HTMLElement
    const pressed = [...gallery.querySelectorAll('.theme-card[aria-pressed="true"]')].map((c) => c.querySelector('.theme-card-name')?.textContent)
    expect(pressed).toEqual([EN['theme.light.label']])
    expect(screen.getByRole('tab', { name: EN['settings.tabs.appearance'] }).getAttribute('aria-selected')).toBe('true')
    expect(localStorage.getItem('nexus.shell.lookSeen')).toBe('1')
    expect(localStorage.getItem('tempo-theme')).toBe('light')
    cleanup()
    await mount()
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('re-run from Settings, Look and feel is one step back and its link leaves for Appearance', async () => {
    settingsAnswer = { ...defaultSettings, setupWizardSeen: true }
    localStorage.setItem('nexus.features.v1', JSON.stringify({ profile: 'custom', enabled: {} }))
    localStorage.setItem('nexus.features.wizardSeen', '1')
    localStorage.setItem('nexus.shell.movedSeen', '1')
    // The Open Spotting Network step was answered too (shell/osnRule.ts): this test is not about it.
    localStorage.setItem('nexus.shell.osnSeen', '1')
    localStorage.setItem('nexus.shell.lookSeen', '1')
    await mount('#settings')
    fireEvent.click(await screen.findByRole('tab', { name: EN['settings.tabs.app'] }))
    fireEvent.click(await screen.findByRole('button', { name: EN['settings.features.rerunWizard'] }))
    await screen.findByRole('heading', { name: EN['setup.station.title'] })
    fireEvent.click(screen.getByRole('button', { name: EN['setup.nav.back'] }))
    await screen.findByRole('heading', { name: EN['setup.look.title'] })
    fireEvent.click(screen.getByRole('button', { name: EN['setup.look.more'] }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await waitFor(() => expect(document.querySelector('#settings-theme .theme-gallery')).toBeTruthy())
    expect(screen.getByRole('tab', { name: EN['settings.tabs.appearance'] }).getAttribute('aria-selected')).toBe('true')
    // Leaving that way writes nothing to the station.
    expect(calls(setSettings)).toEqual([])
    expect(calls(markSetupWizardSeen)).toEqual([])
  })
})

// THE ONE-TIME ZOOM RESET'S ANSWER IN SETTINGS, through the real App (useZoomResetNotice.tsx): a UI scale
// setting chosen in Settings ▸ Appearance answers that setting's change in a reset not yet answered, so it
// leaves the record, and the record goes when nothing is left: the next launch neither names a setting
// already chosen nor overwrites it with Keep. App hands Settings the reset's own setters for that, all
// three; handed the scale's raw one for any of them, that setting's change would outlive the choice.
describe('the UI scale reset answered in Settings, in the app', () => {
  const UNTOLD = 'nexus.shell.zoomResetUntold'
  const recorded = () =>
    (JSON.parse(localStorage.getItem(UNTOLD) ?? 'null') as { changes: Array<{ field: string }> } | null)?.changes.map((c) => c.field) ?? null
  it('each UI scale setting chosen in Settings takes its own change out of the record, and the last removes it', async () => {
    settingsAnswer = { ...defaultSettings, setupWizardSeen: true }
    localStorage.setItem('nexus.features.v1', JSON.stringify({ profile: 'custom', enabled: {} }))
    localStorage.setItem('nexus.features.wizardSeen', '1')
    // Made at an earlier launch on Full (110 % put back to Auto, the maximum 150 % to 100 %, the
    // scaled-display rule to Auto) and never answered.
    localStorage.setItem('nexus.shell.zoomResetDone', '1')
    localStorage.setItem('nexus-ui-scale-mode', 'auto')
    localStorage.setItem('nexus-ui-scale-cap', '100')
    localStorage.setItem('nexus-ui-scale-fit-rule', 'scaled')
    // Shrink to fit on, in the desktop app: the scaled-display rule is shown in Settings.
    localStorage.setItem('nexus-ui-scale-shrink', 'on')
    const tauri = window as { __TAURI_INTERNALS__?: unknown }
    tauri.__TAURI_INTERNALS__ = { invoke: () => Promise.resolve(null) }
    // A window the maximum's chips can reach (jsdom's 1024 × 768 disables every one of them).
    const size = (w: number, h: number) => {
      Object.defineProperty(window, 'innerWidth', { value: w, configurable: true, writable: true })
      Object.defineProperty(window, 'innerHeight', { value: h, configurable: true, writable: true })
    }
    size(1920, 1080)
    const record = {
      changes: [{ field: 'pin', from: 110 }, { field: 'cap', from: 150 }, { field: 'fit' }],
      was: { mode: 110, cap: 150, fitRule: 'classic' },
      capTo: 100,
      layout: 'full',
    }
    localStorage.setItem(UNTOLD, JSON.stringify(record))
    // This launch starts on the air: the welcome waits, the record stays, and Settings can be reached.
    const radio = snapshot.radio as { rigKeyed?: boolean }
    radio.rigKeyed = true
    try {
      await mount('#settings')
      expect(screen.queryByRole('dialog', { name: EN['frame.welcome.title'] })).toBeNull()
      expect(recorded()).toEqual(['pin', 'cap', 'fit'])
      fireEvent.click(await screen.findByRole('tab', { name: EN['settings.tabs.appearance'] }))
      const cap = await screen.findByRole('group', { name: EN['settings.workspace.scale.cap.aria'] })
      fireEvent.click(within(cap).getByRole('button', { name: '100%' }))
      expect(recorded(), 'the maximum chosen in Settings left its change unanswered, or answered others').toEqual(['pin', 'fit'])
      const fit = screen.getByRole('group', { name: EN['settings.workspace.scale.fit.aria'] })
      fireEvent.click(within(fit).getByRole('button', { name: EN['settings.workspace.scale.fit.auto'] }))
      expect(recorded(), 'the scaled-display rule chosen in Settings left its change unanswered').toEqual(['pin'])
      const group = screen.getByRole('group', { name: EN['settings.workspace.scale.mode.aria'] })
      fireEvent.click(within(group).getByRole('button', { name: EN['settings.workspace.scale.manual'] }))
      await waitFor(() => expect(localStorage.getItem('nexus-ui-scale-mode')).not.toBe('auto'))
      expect(localStorage.getItem(UNTOLD), 'the choice in Settings left the reset unanswered').toBeNull()
    } finally {
      delete radio.rigKeyed
      delete tauri.__TAURI_INTERNALS__
      size(1024, 768)
    }
  })
})
