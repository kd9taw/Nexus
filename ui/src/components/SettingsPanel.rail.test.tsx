// @vitest-environment jsdom
//
// THE LEFT SIDE OF SETTINGS: the list, its foot, and on a phone the button it waits behind (which of the two is drawn is the
// style sheet's: settings-frame.test.ts, and the Settings probe). And the folds inside a page: only on a page that needs them.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent } from '@testing-library/react'
import type { FeaturesApi } from '../useFeatures'
import { SettingsPanel } from './SettingsPanel'
import { SETTINGS_TABS } from '../settings/registry'
import { pageRow } from './settingsPages.testkit'
import defaults from '../settings/defaults.json'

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

let station: Record<string, unknown> = {}
const openOn = async (over: Record<string, unknown>) => {
  station = { ...structuredClone(defaults), mycall: 'KD9TAW', mygrid: 'EN52', ...over }
  renderPanel()
  await screen.findByRole('tab', { name: 'You' })
}

beforeEach(() => {
  localStorage.clear()
  api.get('setSettings').mockImplementation(async (s: Record<string, unknown>) => {
    station = structuredClone(s)
    return {}
  })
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
    Promise.resolve(structuredClone(station)),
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

const all = () => screen.getByRole('button', { name: /^All settings/ })
const rail = () => document.getElementById('settings-rail')!

describe('the list behind "All settings"', () => {
  it('opens with the keys in it, and shuts on the page picked, with the keys on the button, which names the page', async () => {
    await openOn({})
    expect(all().getAttribute('aria-expanded')).toBe('false')
    expect(all().textContent).toBe('All settingsMy station')
    fireEvent.click(all())
    expect(all().getAttribute('aria-expanded')).toBe('true')
    expect(rail().hasAttribute('data-open')).toBe(true)
    expect(document.activeElement?.getAttribute('role')).toBe('tab')
    // Walking with the arrows does not shut it.
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' })
    expect(selectedTab()).toBe('You')
    expect(rail().hasAttribute('data-open')).toBe(true)
    // A fold opened is not a page picked.
    fireEvent.click(document.querySelector('.settings-tabfold')!)
    expect(rail().hasAttribute('data-open')).toBe(true)
    fireEvent.click(pageRow('Look'))
    expect(rail().hasAttribute('data-open')).toBe(false)
    expect(all().textContent).toBe('All settingsLook')
    expect(document.activeElement).toBe(all())
  })

  it('"What I changed" is picked like a page', async () => {
    await openOn({ popupCorner: 'top-left' })
    fireEvent.click(all())
    fireEvent.click(document.querySelector('.settings-changed-row')!)
    expect(rail().hasAttribute('data-open')).toBe(false)
    expect(all().textContent).toBe('All settingsWhat I changed')
  })

  it('"Always show help" stands at the foot of the list, after every page, and nowhere else', async () => {
    await openOn({})
    const always = screen.getAllByRole('switch', { name: 'Always show help' })
    expect(always).toHaveLength(1)
    expect(rail().contains(always[0])).toBe(true)
    expect(rail().lastElementChild!.contains(always[0])).toBe(true)
  })
})

describe('a fold inside a page', () => {
  it('stands only on a page that shows more than twelve settings at once', async () => {
    const radio = { bands: [], rigModel: 3073, rigConn: 'serial', enabled: true }
    await openOn({ rigModel: 3073, radios: [{ ...radio, id: 0, name: 'One' }, { ...radio, id: 1, name: 'Two' }] })
    const folded: string[] = []
    for (const p of SETTINGS_TABS) {
      fireEvent.click(pageRow(p.label))
      const page = document.querySelector('.settings-scroll')!
      if (!page.querySelector('.settings-group-toggle')) continue
      folded.push(p.id)
      expect(page.querySelectorAll('.settings-field').length, p.id).toBeGreaterThan(12)
    }
    expect(folded).toEqual(['radio'])
  })
})
