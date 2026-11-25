// @vitest-environment jsdom
//
// EVERY CONTROL ON THE FT8 / FT4 AND JS8 TABS HAS A NAME. The Best caller select on FT8 / FT4 had no
// accessible name: a screen reader read "combo box" with nothing to say what it set. It is now named
// by its visible label, and this holds every field on the two tabs to a name. (JS8's compose-box
// sample is a drawn preview inside aria-hidden, no control at all, and is not counted.)
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react'
import { computeAccessibleName } from 'dom-accessibility-api'
import { SettingsPanel } from './SettingsPanel'
import type { FeaturesApi } from '../useFeatures'
import defaultSettings from './__fixtures__/defaultSettings.json'

vi.setConfig({ testTimeout: 15_000 })

const api = vi.hoisted(() => {
  const spies: Record<string, ReturnType<typeof vi.fn>> = {}
  const get = (name: string) => {
    if (!spies[name]) spies[name] = vi.fn(() => Promise.resolve(null))
    return spies[name]
  }
  return { spies, get }
})

// Every export of `../api`, derived from the real module (the SettingsPanel.js8 pattern), so a verb
// missing from a hand-kept list cannot throw on mount.
vi.mock('../api', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  const mod: Record<string, unknown> = {}
  for (const name of Object.keys(actual)) {
    mod[name] = typeof actual[name] === 'function' ? api.get(name) : actual[name]
  }
  return mod
})
vi.mock('../toast', () => ({
  pushToast: vi.fn(),
  withErrorToast: vi.fn(async (fn: () => Promise<unknown>) => fn()),
}))

const features: FeaturesApi = {
  enabled: () => true,
  setEnabled: vi.fn(),
  all: () => [],
  profile: 'full',
  setProfile: vi.fn(),
} as unknown as FeaturesApi

/** The fixture with a callsign (a Save refuses without one). */
const SETTINGS = { ...defaultSettings, mycall: 'KD9TAW', mygrid: 'EN52' }

beforeEach(() => {
  for (const spy of Object.values(api.spies)) {
    spy.mockClear()
    spy.mockImplementation(() => Promise.resolve(null))
  }
  api.get('getRigModels').mockImplementation(() => Promise.resolve([]))
  api.get('getAllRigModels').mockImplementation(() => Promise.resolve([]))
  api.get('getSerialPortsDetailed').mockImplementation(() => Promise.resolve([]))
  api.get('getBandPlan').mockImplementation(() => Promise.resolve([]))
  api.get('getAudioDevices').mockImplementation(() => Promise.resolve({ input: [], output: [] }))
  api.get('getCredentialsStatus').mockImplementation(() => Promise.resolve([]))
  api.get('getConnectionLog').mockImplementation(() => Promise.resolve([]))
  api.get('detectRigs').mockImplementation(() => Promise.resolve([]))
  api.get('appVersion').mockImplementation(() => Promise.resolve('0.21.2'))
  api.get('getSettings').mockImplementation(() => Promise.resolve(SETTINGS as never))
})
afterEach(cleanup)

async function openTab(name: string, fieldset: string) {
  render(
    <SettingsPanel
      activeRadioId={0}
      scale={1 as never}
      scaleMode={'auto' as never}
      scaleCap={1 as never}
      onScaleModeChange={() => {}}
      onScaleCapChange={() => {}}
      density={'comfortable' as never}
      onDensityChange={() => {}}
      onResetLayout={() => {}}
      features={features}
    />,
  )
  fireEvent.click(await screen.findByRole('tab', { name }))
  await waitFor(() => expect(document.getElementById(fieldset)).not.toBeNull())
}

/** The fields under `fieldset` that have no accessible name, described by their tag and nearby text. */
function unnamed(fieldset: string): string[] {
  const root = document.getElementById(fieldset)!
  // What the control census reads as a control: an input hidden by an inline style (a file
  // picker's input) is not one.
  return [...root.querySelectorAll('select, input:not([type=hidden]), textarea')]
    .filter((el) => !el.closest('[hidden], [style*="display: none"], [aria-hidden="true"]'))
    .filter((el) => !computeAccessibleName(el).trim())
    .map((el) => `${el.tagName.toLowerCase()} in "${(el.closest('.settings-field, .settings-featgroup, label') as HTMLElement | null)?.textContent?.trim().slice(0, 60) ?? ''}"`)
}

describe('every field on the FT8 / FT4 and JS8 tabs has an accessible name', () => {
  it.each([
    ['FT8 / FT4', 'settings-digital-ft8-ft4'],
    ['FT8 / FT4', 'settings-quick-reply-macros'],
    ['FT8 / FT4', 'settings-working-frequencies'],
    ['JS8', 'settings-js8'],
  ])('%s ▸ #%s', async (tab, fieldset) => {
    await openTab(tab, fieldset)
    expect(unnamed(fieldset)).toEqual([])
  })
})
