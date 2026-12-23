// @vitest-environment jsdom
//
// WSJT-X 3.0.2's "Alternate Erase button behavior" (Configuration.ui:632-634, Settings ▸ General there) in Nexus's
// Settings ▸ FT8 / FT4 ▸ Decoder, under WSJT-X's own words: ON for a new install and for an existing station whose
// settings predate it (3.0.2 reads its own key with a default of true, Configuration.cpp:2580), a station that turned
// it off sees it off, search finds it, and the Remote page lists it read-only like its neighbours.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react'
import { findPageRow } from './settingsPages.testkit'
import { SettingsPanel } from './SettingsPanel'
import type { FeaturesApi } from '../useFeatures'
import defaultSettings from './__fixtures__/defaultSettings.json'
import { setLocale, t } from '../i18n'
import { searchSettings } from '../settings/registry'
import { SETTINGS_KEYS, WRITABLE_CONTROL_SETTINGS_KEYS, WRITABLE_LOGGING_SETTINGS_KEYS } from '../remote-web/configuration-schema'

// THE BUDGET (2026-10-09). The slowest case here, "offers the switch, OFF, and says what it watches and…", takes
// 0.26 s and 0.29 s on one core (two runs); a loaded full suite on this box has run cases up to 20 times slower than
// one core, past vitest's 5 s default. 15 s is the house budget; a test that hangs still fails, after 15 s.
vi.setConfig({ testTimeout: 15_000 })

const api = vi.hoisted(() => {
  const spies: Record<string, ReturnType<typeof vi.fn>> = {}
  const get = (name: string) => {
    if (!spies[name]) spies[name] = vi.fn(() => Promise.resolve(null))
    return spies[name]
  }
  return { spies, get }
})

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

function station(extra: Record<string, unknown> = {}) {
  return { ...defaultSettings, mycall: 'KD9TAW', mygrid: 'EN52', ...extra } as never
}

function renderPanel() {
  return render(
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
}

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
  api.get('detectRigs').mockImplementation(() => Promise.resolve([]))
  api.get('appVersion').mockImplementation(() => Promise.resolve('1.15.0'))
  api.get('getSettings').mockImplementation(() => Promise.resolve(station()))
})

afterEach(() => {
  setLocale('en')
  cleanup()
})

async function decoderSwitch() {
  renderPanel()
  fireEvent.click(await findPageRow('FT8 and FT4'))
  return screen.findByRole('switch', { name: t('settings.digital.alternateErase.label') })
}

describe('Settings ▸ FT8 / FT4 ▸ Alternate Erase button behavior', () => {
  it('is named as WSJT-X names it, and is on for a station whose settings predate it', async () => {
    expect(t('settings.digital.alternateErase.label')).toBe('Alternate Erase button behavior')
    expect('alternateEraseButton' in defaultSettings, 'the fixture is an existing station without the key').toBe(false)
    const sw = await decoderSwitch()
    expect(sw.getAttribute('aria-checked')).toBe('true')
    expect(sw.closest('.settings-featgroup')?.querySelector('.settings-featgroup-title')?.textContent).toBe(
      t('settings.digital.decoder.title'),
    )
  })

  it('is off for a station that turned it off, and a click turns it on', async () => {
    api.get('getSettings').mockImplementation(() => Promise.resolve(station({ alternateEraseButton: false })))
    const sw = await decoderSwitch()
    expect(sw.getAttribute('aria-checked')).toBe('false')
    fireEvent.click(sw)
    await waitFor(() => expect(sw.getAttribute('aria-checked')).toBe('true'))
  })

  it('search finds it in the FT8 and FT4 section', () => {
    expect(searchSettings('alternate erase')[0]?.section.id).toBe('digital-ft8-ft4')
    expect(searchSettings('erase button')[0]?.section.id).toBe('digital-ft8-ft4')
  })

  it('the Remote page lists it, and offers no edit for it', () => {
    expect(SETTINGS_KEYS as readonly string[]).toContain('alternateEraseButton')
    expect([...WRITABLE_CONTROL_SETTINGS_KEYS, ...WRITABLE_LOGGING_SETTINGS_KEYS] as readonly string[]).not.toContain('alternateEraseButton')
  })
})
