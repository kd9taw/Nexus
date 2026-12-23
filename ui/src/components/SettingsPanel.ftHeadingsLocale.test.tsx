// @vitest-environment jsdom
//
// The FT8/FT4 section's first two sub-group headings, "Transmit & Sequencing" and "Auto-CQ &
// Caller Selection", stayed English on a Russian screen (and in every other language) while the
// three headings after them were translated. The headings now come from the catalogue; the
// controls under them still stay written in the panel until the transmit-path batch moves them.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, fireEvent, waitFor, cleanup } from '@testing-library/react'
import { findPageRow } from './settingsPages.testkit'
import { SettingsPanel } from './SettingsPanel'
import type { FeaturesApi } from '../useFeatures'
import defaultSettings from './__fixtures__/defaultSettings.json'
import { EN } from '../i18n/en'
import { RU } from '../i18n/ru'
import { installCatalog, setLocale, t } from '../i18n'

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

async function ftHeadings(): Promise<string[]> {
  renderPanel()
  fireEvent.click(await findPageRow(t('settings.tabs.ft')))
  await waitFor(() => expect(document.getElementById('settings-digital-ft8-ft4')).toBeTruthy())
  const section = document.getElementById('settings-digital-ft8-ft4')!
  return [...section.querySelectorAll('.settings-featgroup-title')].map((el) => el.textContent ?? '')
}

describe('Settings ▸ FT8 / FT4 sub-group headings follow the language', () => {
  it('renders the two transmit sub-group headings in Russian', async () => {
    installCatalog('ru', RU)
    setLocale('ru')
    const titles = await ftHeadings()
    expect(titles).toContain(RU['settings.digital.transmit.title'])
    expect(titles).toContain(RU['settings.digital.autoCq.title'])
    expect(titles).not.toContain(EN['settings.digital.transmit.title'])
    expect(titles).not.toContain(EN['settings.digital.autoCq.title'])
  })

  it('and in English when English is chosen', async () => {
    const titles = await ftHeadings()
    expect(titles.slice(0, 2)).toEqual(['Transmit & Sequencing', 'Auto-CQ & Caller Selection'])
  })
})
