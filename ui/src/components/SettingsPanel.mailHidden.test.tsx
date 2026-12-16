// @vitest-environment jsdom
//
// MAIL IS HIDDEN UNTIL IT WORKS: Settings ▸ App ▸ Features offers no Mail switch, whatever the saved
// features say, unless this launch was started with NEXUS_MAIL_DEV=1 (the features hook's `mailDev`).
// The harness is SettingsPanel.experience.test.tsx's.
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { render, cleanup, waitFor } from '@testing-library/react'
import { SettingsPanel } from './SettingsPanel'
import defaultSettings from './__fixtures__/defaultSettings.json'
import type { FeaturesApi } from '../useFeatures'
import { ConfirmHost } from '../confirm'
import { EN } from '../i18n'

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


function makeFeatures(profile: string, enabled: Record<string, boolean> = {}, mailDev = false) {
  return {
    enabled,
    mailDev,
    isOn: () => true,
    toggle: vi.fn(),
    applyProfile: vi.fn(),
    applyProfiles: vi.fn(),
    profile,
    landing: 'operate',
    firstRun: false,
    dismissedReveals: [],
    dismissReveal: vi.fn(),
  } as unknown as FeaturesApi
}

function renderPanel(target: string, level: string | undefined, features = makeFeatures('everything')) {
  api.get('getSettings').mockImplementation(() =>
    Promise.resolve({
      ...defaultSettings,
      mycall: 'KD9TAW',
      mygrid: 'EN52',
      ...(level ? { experienceLevel: level } : {}),
    } as never),
  )
  render(
    <>
      <SettingsPanel
        target={target}
        activeRadioId={0}
        scale={1 as never}
        scaleMode={'auto' as never}
        scaleCap={1 as never}
        onScaleModeChange={() => {}}
        onScaleCapChange={() => {}}
        density="standard"
        onDensityChange={() => {}}
        onResetLayout={() => {}}
        features={features}
        highContrast={false}
        onHighContrastChange={() => {}}
        fieldMode={false}
        onFieldModeChange={() => {}}
      />
      <ConfirmHost />
    </>,
  )
  return features
}

beforeEach(() => {
  api.get('getRigModels').mockImplementation(() => Promise.resolve([]))
  api.get('getAllRigModels').mockImplementation(() => Promise.resolve([]))
  api.get('getSerialPortsDetailed').mockImplementation(() => Promise.resolve([]))
  api.get('getBandPlan').mockImplementation(() => Promise.resolve([]))
  api.get('getAudioDevices').mockImplementation(() => Promise.resolve({ input: [], output: [] }))
  api.get('getCredentialsStatus').mockImplementation(() => Promise.resolve([]))
  api.get('getConnectionLog').mockImplementation(() => Promise.resolve([]))
  api.get('detectRigs').mockImplementation(() => Promise.resolve([]))
  api.get('appVersion').mockImplementation(() => Promise.resolve('1.2.6'))
  api.get('setExperienceLevel').mockImplementation(() => Promise.resolve({} as never))
  Element.prototype.scrollIntoView = vi.fn()
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

const featureLabels = () =>
  [...document.querySelectorAll('#settings-features .settings-label')].map((el) => el.textContent)

describe('Settings ▸ App ▸ Features while Mail is hidden', () => {
  it('offers no Mail switch, even to a station whose saved features had it on', async () => {
    renderPanel('features', undefined, makeFeatures('custom', { mail: true, nowBar: true }))
    // Control: the Features section drew its switches, System's Now Bar among them.
    await waitFor(() => expect(featureLabels()).toContain(EN['features.nowBar.label']))
    expect(featureLabels()).not.toContain(EN['features.mail.label'])
  })

  it('with NEXUS_MAIL_DEV=1 at launch, the Mail switch is there as before', async () => {
    renderPanel('features', undefined, makeFeatures('custom', { mail: true, nowBar: true }, true))
    await waitFor(() => expect(featureLabels()).toContain(EN['features.mail.label']))
  })
})
