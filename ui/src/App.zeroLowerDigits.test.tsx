// @vitest-environment jsdom
//
// "ZERO THE LOWER DIGITS", FROM ITS SWITCH IN SETTINGS TO THE DIAL (#647). What a step does with the option on or off is
// CockpitHeader.digitTune.test.tsx; between the two stand the switch, the save and App, which hands the saved setting to
// the dials. Any of them can drop out and leave a switch that does nothing, so this mounts the real App and goes the
// operator's way: the switch pressed in Settings, then a notch over the 1 kHz digit on Phone.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { findPageRow } from './components/settingsPages.testkit'
import { saveAll } from './components/settingsSave.testkit'
import { pressNav } from './shell/nav.testkit'

vi.mock('./api', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  const auto: Record<string, unknown> = {}
  for (const k of Object.keys(actual)) auto[k] = typeof actual[k] === 'function' ? vi.fn(async () => ({})) : actual[k]
  const { appApiAnswers } = await import('./appCockpits.testkit')
  return {
    ...auto,
    ...appApiAnswers(),
    // What Settings reads on mount, in real shapes: the auto-stub's `{}` would crash the page.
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
vi.mock('./components/MapView', () => ({ MapView: () => <div data-testid="map" /> }))

import * as api from './api'
import App from './App'
import { APP_SNAPSHOT, COCKPIT_MAIN } from './appCockpits.testkit'
import defaultSettings from './components/__fixtures__/defaultSettings.json'
import { EN } from './i18n'
import type { AppSnapshot, Settings } from './types'

// The real App and the whole of Settings, twice: a budget for a loaded computer, not a claim about the app.
vi.setConfig({ testTimeout: 45_000 })
const WAIT = { timeout: 10_000 }

const SNAP = { ...APP_SNAPSHOT, radio: { ...APP_SNAPSHOT.radio, dialMhz: 14.07432 } } as unknown as AppSnapshot
/** The station: it keeps the settings it is sent and answers with them. */
let kept: Settings

beforeEach(() => {
  localStorage.clear()
  localStorage.setItem('nexus.features.v1', JSON.stringify({ profile: 'custom', enabled: { phone: true } }))
  for (const seen of ['nexus.features.wizardSeen', 'nexus.shell.movedSeen', 'nexus.shell.osnSeen', 'nexus.shell.lookSeen'])
    localStorage.setItem(seen, '1')
  kept = { ...defaultSettings, mycall: 'KD9TAW', mygrid: 'EN52' } as unknown as Settings
  vi.mocked(api.getSettings).mockImplementation(async () => structuredClone(kept))
  vi.mocked(api.setSettings).mockImplementation(async (s) => {
    kept = structuredClone(s)
    return SNAP
  })
  for (const answer of [api.getSnapshot, api.setOperatingMode, api.setArea, api.setTier, api.setPtt, api.setFrequency])
    vi.mocked(answer as () => Promise<AppSnapshot>).mockImplementation(async () => SNAP)
  vi.mocked(api.setFrequency).mockClear()
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver
  window.matchMedia = ((q: string) =>
    ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }) as unknown as MediaQueryList) as typeof window.matchMedia
  Element.prototype.scrollIntoView = () => {}
  Element.prototype.scrollTo = () => {}
})
afterEach(cleanup)

const theSwitch = () => screen.findByRole('switch', { name: new RegExp(`^${EN['settings.rigControl.zeroLower.label']}`) }, WAIT)

/** Press the switch on Settings ▸ Radio, as it stands `was`, and let it save. */
async function pressSwitch(was: 'true' | 'false') {
  fireEvent.click(await findPageRow(EN['settings.tabs.radio']))
  const s = await theSwitch()
  expect(s.getAttribute('aria-checked')).toBe(was)
  fireEvent.click(s)
  await saveAll()
}

/** One notch up over the 1 kHz digit of Phone's dial at 14.07432: what goes to the radio, in Hz. */
async function notchOnPhone(): Promise<number> {
  pressNav('Phone')
  const digit = await waitFor(() => {
    const d = document.querySelector(`${COCKPIT_MAIN.phone} .readout [data-decade="3"]`)
    expect(d, 'no 1 kHz digit on Phone').not.toBeNull()
    return d!
  }, WAIT)
  vi.mocked(api.setFrequency).mockClear()
  await act(async () => void fireEvent.wheel(digit, { deltaY: -100 }))
  await waitFor(() => expect(api.setFrequency).toHaveBeenCalledTimes(1), WAIT)
  await act(async () => {})
  return Math.round(vi.mocked(api.setFrequency).mock.calls[0][0] * 1e6)
}

describe('the switch "Zero the lower digits" reaches the dial', () => {
  it('pressed on, a step zeroes the digits below it; pressed off again, they stay', async () => {
    window.location.hash = '#settings'
    render(<App />)
    await waitFor(() => expect(document.querySelector('.app.loading')).toBeNull(), WAIT)
    await pressSwitch('false')
    expect(await notchOnPhone(), 'switched on').toBe(14_075_000)
    fireEvent.click(document.querySelector('.shell-areas > .shell-area[data-area="settings"]')!)
    await pressSwitch('true')
    expect(await notchOnPhone(), 'switched off again').toBe(14_075_320)
  })
})
