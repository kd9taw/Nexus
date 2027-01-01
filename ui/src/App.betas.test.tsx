// @vitest-environment jsdom
//
// "Want to try new features early?" in the REAL App: what each answer writes, what Settings shows after a Yes, and
// the places that never ask. Who is asked at which start, and the other launch dialogs, are shell/AppShell.betas.test.tsx's.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { findPageRow } from './components/settingsPages.testkit'
import settingsFixture from './components/__fixtures__/defaultSettings.json'
import { dismissToast, subscribeToasts, type Toast } from './toast'
import { checkBetaUpdate, getSettings, installBetaUpdate, prepareUpdateInstall, setBetaUpdates, setSettings, updateRoute } from './api'

const state = vi.hoisted(() => ({ settings: {} as Record<string, unknown>, watched: false, showPicker: false as boolean, refuse: false }))

vi.mock('./api', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  const auto: Record<string, unknown> = {}
  for (const k of Object.keys(actual)) auto[k] = typeof actual[k] === 'function' ? vi.fn(async () => ({})) : actual[k]
  const { APP_SNAPSHOT, appApiAnswers } = await import('./appCockpits.testkit')
  return {
    ...auto,
    ...appApiAnswers(),
    clientStatus: vi.fn(async () => null),
    isTauri: vi.fn(() => '__TAURI_INTERNALS__' in window),
    getSnapshot: vi.fn(async () => APP_SNAPSHOT),
    getSettings: vi.fn(async () => ({ ...state.settings })),
    getStreamWatched: vi.fn(async () => state.watched),
    newUsbDevices: vi.fn(async () => []),
    radioLaunchInfo: vi.fn(async () => ({ showPicker: state.showPicker, radios: [], autoChoice: 'windows', autoSeconds: 60 })),
    getRigModels: vi.fn(async () => []),
    getAllRigModels: vi.fn(async () => []),
    getAudioDevices: vi.fn(async () => ({ input: [], output: [] })),
    getSerialPortsDetailed: vi.fn(async () => []),
    getCredentialsStatus: vi.fn(async () => []),
    getConnectionLog: vi.fn(async () => []),
    detectRigs: vi.fn(async () => []),
    discoverFlex: vi.fn(async () => []),
    tciProbe: vi.fn(async () => ({ host: '127.0.0.1', resolved: true, tried: [], found: null })),
    getCtyStatus: vi.fn(async () => null),
    allTxtLocation: vi.fn(async () => ''),
    diagLogLocation: vi.fn(async () => ''),
    recordingsLocation: vi.fn(async () => ''),
    appVersion: vi.fn(async () => '0.0.0-test'),
    updateRoute: vi.fn(async () => ({ selfUpdate: false })),
    checkBetaUpdate: vi.fn(async () => null),
    haltTx: vi.fn(async () => APP_SNAPSHOT),
    setBetaUpdates: vi.fn(async (on: boolean) => {
      if (state.refuse) throw new Error('could not save the settings: disk full')
      state.settings = { ...state.settings, betaUpdates: on }
      return APP_SNAPSHOT
    }),
  }
})
vi.mock('./components/Waterfall', () => ({ Waterfall: () => null }))

import App from './App'

// The App this file mounts is real work and scales with the CPU a test gets (App.plugIn.test.tsx has the figures).
vi.setConfig({ testTimeout: 30_000 })

const ANSWERED = 'nexus.shell.betasAnswered'
const TITLE = 'Want to try new features early?'
const ask = () => screen.queryByRole('dialog', { name: TITLE })
const press = (name: string) => act(async () => { fireEvent.click(screen.getByRole('button', { name })) })
const open = async () => {
  window.location.hash = '#operate'
  render(<App />)
  await waitFor(() => expect(document.querySelector('.shell')).not.toBeNull())
  await waitFor(() => expect(vi.mocked(getSettings)).toHaveBeenCalled())
  // What the launch asks the station has come back by now.
  for (let i = 0; i < 5; i++) await act(async () => new Promise((done) => setTimeout(done, 20)))
}
let toasts: Toast[] = []
let unsubscribe = () => {}

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  for (const key of ['nexus.features.wizardSeen', 'nexus.shell.welcomeSeen', 'nexus.shell.movedSeen', 'nexus.shell.lookSeen', 'nexus.shell.zoomResetDone', 'nexus-layout-offered', 'nexus.shell.osnSeen', 'nexus.shell.osnFiguresSeen', 'nexus.shell.osnHeardSeen', 'tempo-onboarded']) localStorage.setItem(key, '1')
  state.settings = { ...settingsFixture, mycall: 'KD9TAW', mygrid: 'EN52', setupWizardSeen: true, betaUpdates: false, fdActive: false, unassistedMode: false }
  state.watched = false
  state.showPicker = false
  state.refuse = false
  unsubscribe = subscribeToasts((now) => { toasts = now })
  window.__TAURI_INTERNALS__ = { invoke: () => Promise.resolve(null) } as never
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver
  Element.prototype.scrollIntoView = () => {}
  Element.prototype.scrollTo = () => {}
  window.matchMedia = ((q: string) => ({
    matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {},
  }) as unknown as MediaQueryList) as typeof window.matchMedia
})
afterEach(() => {
  cleanup()
  for (const toast of toasts) dismissToast(toast.id)
  unsubscribe()
  delete window.__TAURI_INTERNALS__
  vi.clearAllMocks()
})

describe('what an answer writes', () => {
  // A copy that updates itself, with no newer version to be had.
  const win = window as unknown as Record<string, unknown>
  beforeEach(() => {
    vi.mocked(updateRoute).mockResolvedValue({ selfUpdate: true } as never)
    win.__TAURI__ = { updater: { check: async () => null } }
  })
  afterEach(() => {
    vi.mocked(updateRoute).mockResolvedValue({ selfUpdate: false } as never)
    delete win.__TAURI__
  })

  it('Yes: the one setting through its one writer, and the switch in Settings shows it', async () => {
    await open()
    await press('Yes, offer me betas')
    expect(vi.mocked(setBetaUpdates).mock.calls).toEqual([[true]])
    expect(setSettings).not.toHaveBeenCalled()
    await waitFor(() => expect(localStorage.getItem(ANSWERED)).toBe('1'))
    // Nothing is fetched or installed by it.
    expect(installBetaUpdate).not.toHaveBeenCalled()
    expect(prepareUpdateInstall).not.toHaveBeenCalled()
    // App has it at once too: the update check, where Nexus updates itself, asks the beta channel from here on.
    await waitFor(() => expect(checkBetaUpdate).toHaveBeenCalled())
    await press('Settings')
    fireEvent.click(await findPageRow('Nexus itself'))
    expect((await screen.findByRole('switch', { name: 'Turn off beta updates' })).getAttribute('aria-checked')).toBe('true')
  })

  it('No: nothing but that it was answered', async () => {
    await open()
    await press('No, regular versions only')
    expect(localStorage.getItem(ANSWERED)).toBe('1')
    expect(setBetaUpdates).not.toHaveBeenCalled()
    expect(setSettings).not.toHaveBeenCalled()
    expect(checkBetaUpdate).not.toHaveBeenCalled()
  })

  it('a Yes that could not be saved says so, and is no answer', async () => {
    state.refuse = true
    await open()
    await press('Yes, offer me betas')
    expect(ask()).toBeNull()
    expect(toasts.some((x) => x.kind === 'error' && x.message.includes('Could not change the update channel'))).toBe(true)
    expect(localStorage.getItem(ANSWERED)).toBeNull()
  })
})

describe('where it is never asked', () => {
  it('not with beta versions on already', async () => {
    state.settings.betaUpdates = true
    await open()
    expect(ask()).toBeNull()
  })

  it('not on a page in a browser', async () => {
    delete window.__TAURI_INTERNALS__
    await open()
    expect(ask()).toBeNull()
    expect(localStorage.getItem('nexus.shell.betasStarts')).toBeNull()
  })

  it('not in the setup wizard, open again at a new install’s third start, nor once it is closed', async () => {
    state.settings.setupWizardSeen = false
    localStorage.removeItem('nexus.features.wizardSeen')
    localStorage.setItem('nexus.shell.betasStarts', '2')
    await open()
    expect(document.querySelector('.setup-wizard')).not.toBeNull()
    expect(ask()).toBeNull()
    fireEvent.keyDown(document.querySelector('.setup-wizard')!, { key: 'Escape' })
    await act(async () => { await new Promise((r) => setTimeout(r, 200)) })
    expect(document.querySelector('.setup-wizard')).toBeNull()
    expect(ask()).toBeNull()
  })

  it('not while Nexus Remote watches the screen', async () => {
    state.watched = true
    await open()
    expect(ask()).toBeNull()
    expect(localStorage.getItem(ANSWERED)).toBeNull()
  })

  it('not at the start that asks which radio this window drives, which is no start of its own', async () => {
    state.showPicker = true
    await open()
    expect(ask()).toBeNull()
    expect(localStorage.getItem('nexus.shell.betasStarts')).toBeNull()
  })

  it('CONTROL: the same station otherwise is asked', async () => {
    await open()
    expect(ask()).not.toBeNull()
  })
})
