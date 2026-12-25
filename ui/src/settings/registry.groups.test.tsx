// @vitest-environment jsdom
//
// THE GROUPS THE REGISTRY DECLARES ARE THE GROUPS THE PANEL DRAWS. A section that shows its named
// groups as cards (titled .settings-featgroup directly in its fieldset) declares them, in order, in
// registry.ts `groups`; the section list, the search and a deep link to a group all read that list, so a
// group added, renamed or moved in the JSX without the registry is caught here, as legends are.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, cleanup, fireEvent, waitFor } from '@testing-library/react'
import { findPageRow } from '../components/settingsPages.testkit'
import { SettingsPanel } from '../components/SettingsPanel'
import type { FeaturesApi } from '../useFeatures'
import defaultSettings from '../components/__fixtures__/defaultSettings.json'
import { SETTINGS_SECTIONS, SETTINGS_TABS } from './registry'

const CONDITIONAL = new Set(['this-computer', 'field-day', 'field-day-identity'])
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
  fireEvent.click(await findPageRow(name))
  await waitFor(() => expect(document.getElementById(fieldset)).not.toBeNull())
}


describe('every section\'s groups', () => {
  it('have unique, anchor-safe ids of the form <section>--<slug>', () => {
    const ids = SETTINGS_SECTIONS.flatMap((s) => (s.groups ?? []).map((g) => g.id))
    expect(new Set(ids).size).toBe(ids.length)
    for (const s of SETTINGS_SECTIONS) for (const g of s.groups ?? []) expect(g.id, g.id).toMatch(new RegExp(`^${s.id}--[a-z0-9-]+$`))
  })

  it.each(SETTINGS_TABS.map((tb) => [tb.label, tb.id] as const))('%s: the panel draws exactly the declared groups, in order', async (label, id) => {
    const first = SETTINGS_SECTIONS.find((s) => s.tab === id && !s.parent && !CONDITIONAL.has(s.id))!
    await openTab(label, `settings-${first.id}`)
    for (const s of SETTINGS_SECTIONS.filter((x) => x.tab === id && !x.parent)) {
      const fs = document.getElementById(`settings-${s.id}`)
      if (!fs) continue
      const drawn = [...fs.querySelectorAll(':scope > .settings-featgroup > .settings-featgroup-title')].map((t) => t.textContent!.trim())
      expect(drawn, s.id).toEqual((s.groups ?? []).map((g) => g.label))
      // A section with groups, or with sections of its own, draws them as cards.
      const nested = SETTINGS_SECTIONS.some((x) => x.parent === s.id && !x.advanced)
      expect(fs.hasAttribute('data-cards'), `${s.id} data-cards`).toBe(drawn.length > 0 || nested)
    }
  })
})
