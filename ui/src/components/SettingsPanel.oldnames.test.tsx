// @vitest-environment jsdom
//
// THE OLD NAMES ON SCREEN: what the search box answers when an operator types the name of a page or section that the old
// Settings had, where Enter takes them, and the "Was under" lines. What was where is registry.oldNames.test.ts's.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, waitFor, fireEvent } from '@testing-library/react'
import { SettingsPanel } from './SettingsPanel'
import type { FeaturesApi } from '../useFeatures'
import defaultSettings from './__fixtures__/defaultSettings.json'

// THE BUDGET (2026-10-09). The slowest case here, "finds Rig & CAT by com port — a phrase absent from…", takes 0.24 s
// and 0.31 s on one core (two runs); a loaded full suite on this box has run cases up to 20 times slower than one
// core, past vitest's 5 s default. 15 s is the house budget; a test that hangs still fails, after 15 s.
vi.setConfig({ testTimeout: 15_000 })

const api = vi.hoisted(() => {
  const spies: Record<string, ReturnType<typeof vi.fn>> = {}
  const get = (name: string) => {
    if (!spies[name]) spies[name] = vi.fn(() => Promise.resolve(null))
    return spies[name]
  }
  return { spies, get }
})

// Mock EVERY export of `../api`, derived from the real module rather than a hand-kept list.
//
// The list was the problem: a verb missing from it made the panel THROW ON MOUNT ("No export is
// defined on the mock"), which presents as a behaviour regression in whichever test happened to
// run -- not as the out-of-date mock it actually is. Reading the real module's export names makes
// that failure impossible by construction.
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

function renderPanel(target?: string, onSaved?: () => void) {
  return render(
    <SettingsPanel
      target={target}
      onSaved={onSaved}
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

/** Which tab is selected, by the rail's own aria state. */
const selectedTab = () =>
  screen.getAllByRole('tab').find((t) => t.getAttribute('aria-selected') === 'true')?.textContent

beforeEach(() => {
  // The list-returning verbs must hand back real shapes: the panel maps over them on first
  // render, so a bare `null` from the default spy crashes FrequencyControl before a single tab
  // exists to assert on.
  api.get('getRigModels').mockImplementation(() => Promise.resolve([]))
  api.get('getAllRigModels').mockImplementation(() => Promise.resolve([]))
  api.get('getSerialPortsDetailed').mockImplementation(() => Promise.resolve([]))
  api.get('getBandPlan').mockImplementation(() => Promise.resolve([]))
  api.get('getAudioDevices').mockImplementation(() => Promise.resolve({ input: [], output: [] }))
  api.get('getCredentialsStatus').mockImplementation(() => Promise.resolve([]))
  api.get('getConnectionLog').mockImplementation(() => Promise.resolve([]))
  api.get('detectRigs').mockImplementation(() => Promise.resolve([]))
  api.get('appVersion').mockImplementation(() => Promise.resolve('1.2.6'))
  api.get('getSettings').mockImplementation(() =>
    Promise.resolve({ ...defaultSettings, mycall: 'KD9TAW', mygrid: 'EN52' } as never),
  )
  // jsdom has no layout engine, so scrollIntoView is not implemented. Spy on the prototype so
  // the assertion is "the panel ASKED to scroll the right element", which is the behaviour that
  // matters — the browser owns the rest.
  Element.prototype.scrollIntoView = vi.fn()
})
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})



const type = async (words: string) => {
  const box = await screen.findByRole('combobox', { name: /find a setting/i })
  fireEvent.change(box, { target: { value: words } })
  return box
}

describe('an old name typed in the search box', () => {
  it('is told where it went, page by page, before any other result', async () => {
    renderPanel()
    await type('services')
    const answer = document.querySelector('.settings-search-results > li')!
    expect(answer.textContent).toMatch(/“Services” was a page of the old Settings\. It is now in: Uploads and lookups.*Other programs/)
    fireEvent.pointerDown(screen.getByRole('option', { name: 'Other programs' }))
    await waitFor(() => expect(selectedTab()).toBe('Other programs'))
  })

  it('Enter opens the first of them, and the arrows walk to the next', async () => {
    renderPanel()
    fireEvent.keyDown(await type('services'), { key: 'Enter' })
    await waitFor(() => expect(selectedTab()).toBe('Uploads and lookups'))
    const box = await type('services')
    fireEvent.keyDown(box, { key: 'ArrowDown' })
    const next = screen.getAllByRole('option', { selected: true })
    expect(next).toHaveLength(1)
    const name = next[0].textContent
    fireEvent.keyDown(box, { key: 'Enter' })
    await waitFor(() => expect(selectedTab()).toBe(name))
  })

  it('the results after it are still reached by key, each marked once', async () => {
    renderPanel()
    const box = await type('sound')
    const all = screen.getAllByRole('option')
    for (let i = 0; i < all.length; i++) {
      expect(screen.getAllByRole('option', { selected: true })).toEqual([all[i]])
      fireEvent.keyDown(box, { key: 'ArrowDown' })
    }
    // Round again to the first: the radio's sound.
    fireEvent.keyDown(box, { key: 'Enter' })
    await waitFor(() => expect(selectedTab()).toBe('Radio'))
  })
})

describe('"Was under"', () => {
  it('stands at the head of a page, and not on the front page', async () => {
    renderPanel()
    await screen.findByRole('tab', { name: 'You' })
    expect(document.querySelector('.settings-was')).toBeNull()
    fireEvent.click(screen.getByRole('tab', { name: 'Power and safety' }))
    expect(document.querySelector('.settings-scroll > .settings-was')!.textContent).toBe('Was under: Radio, FT8 / FT4')
  })

  it('stands under a help text while its ? is open', async () => {
    renderPanel()
    fireEvent.click(await screen.findByRole('tab', { name: 'Spots and alerts' }))
    const section = document.getElementById('settings-spot-sources')!
    expect(section.querySelector('.settings-was')).toBeNull()
    const ask = section.querySelector<HTMLElement>('.settings-help-btn')!
    fireEvent.click(ask)
    expect([...section.querySelectorAll('.settings-was')].map((e) => e.textContent)).toEqual(['Was under: Services ▸ Integrations & Feeds'])
    fireEvent.click(ask)
    expect(section.querySelector('.settings-was')).toBeNull()
  })
})
