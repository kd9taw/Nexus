// @vitest-environment jsdom
//
// THE SEARCH KNOWS EVERY NAME ON THE PAGES. Each page is drawn, over the radios and choices that show its settings, and
// every name on it is typed into the search whole: it answers with that setting, at the section it stands in. The same
// for the names in the source, and in nine languages: settingNames.test.ts.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, waitFor, fireEvent } from '@testing-library/react'
import type { FeaturesApi } from '../useFeatures'
import { SettingsPanel } from './SettingsPanel'
import { SETTINGS_SECTIONS, SETTINGS_TABS, resolveTarget } from '../settings/registry'
import { pageRow } from './settingsPages.testkit'
import defaults from '../settings/defaults.json'
import { searchNames } from '../settings/settingNames'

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

/** What is on a page beside the settings: a mark, and names the operator gave. */
const NO_NAME = new Set(['always on', 'One'])

describe('every name on the pages', () => {
  const two = { bands: [], rigModel: 0, rigConn: 'serial' }
  const shown: Record<string, unknown>[] = [
    {},
    { rigModel: 3073, rigConn: 'icomlan', phoneMode: 'fm', cwKeyer: 'winkeyer', rttyBackend: 'fsk', tciServer: true, scopeSource: 'sdrconnect', pcMic: true, ampModel: 'spe', fdScoreboard: true, connectWeb: true, remoteStream: true, dxkeeperHost: '127.0.0.1', radios: [{ ...two, id: 0, name: 'One' }, { ...two, id: 1, name: 'Two' }] },
    { rigModel: 2036, rigConn: 'network', flexRadioIp: '192.0.2.1', cwKeyer: 'serial', ampModel: 'spe', ampPort: 'COM9', flexNativePan: true, flexNativeCat: true, fdHostEnable: true, fdActive: true, fdEvent: 'arrlfd' },
    { rigConn: 'tci', rigModel: 0, fdActive: true, fdEvent: 'ilqp' },
    { rigModel: 1049, rigConn: 'serial' },
  ]
  it('is found, whole, at its section', async () => {
    const lost = new Set<string>()
    let seen = 0
    for (const over of shown) {
      await openOn(over)
      fireEvent.click(document.querySelector('.settings-help-always button')!)
      for (const p of SETTINGS_TABS) {
        fireEvent.click(pageRow(p.label))
        document.querySelectorAll('.settings-scroll .settings-group-toggle[aria-expanded="false"]').forEach((b) => fireEvent.click(b))
        document.querySelectorAll('.settings-scroll :is(.settings-label, .settings-toggle > span, .settings-check > span)').forEach((l) => {
          const copy = l.cloneNode(true) as Element
          copy.querySelectorAll('.settings-value, .settings-help-btn, .settings-changed-n').forEach((x) => x.remove())
          const name = copy.textContent!.replace(/\s+/g, ' ').trim()
          if (!name || NO_NAME.has(name)) return
          let e: Element | null = l
          while (e && !(e.id.startsWith('settings-') && resolveTarget(e.id.slice(9)))) e = e.parentElement
          const at = e!.id.slice(9).split('--')[0]
          seen++
          // The profile of these steps is the operator's own name.
          const typed = name.replace(/^(CW steps:).*/, '$1')
          if (!searchNames(typed).some((h) => h.exact && h.at.split('--')[0] === at)) lost.add(`${at}: ${name}`)
        })
      }
      cleanup()
    }
    expect(seen).toBeGreaterThan(1000)
    expect([...lost]).toEqual([])
  }, 120_000)
})

describe('in the box', () => {
  const ask = async (words: string) => {
    fireEvent.change(await screen.findByRole('combobox', { name: /find a setting/i }), { target: { value: words } })
    return screen.findAllByRole('option')
  }

  it('the setting itself is the first answer, says its page, and Enter goes there', async () => {
    await openOn({})
    const [first] = await ask('Stop transmitting when SWR is high')
    expect(first.textContent).toBe('Stop transmitting when SWR is highin Power and safety')
    fireEvent.keyDown(screen.getByRole('combobox', { name: /find a setting/i }), { key: 'Enter' })
    await waitFor(() => expect(selectedTab()).toBe('Power and safety'))
  })

  it('a page or section comes before a setting of the same name', async () => {
    // Two radios: the rules between them are on no page with one, and not offered then.
    await openOn({ radios: [{ id: 0, name: 'One', enabled: true, bands: [] }, { id: 1, name: 'Two', enabled: true, bands: [] }] })
    const wrong: string[] = []
    for (const s of SETTINGS_SECTIONS) {
      const [first] = await ask(s.label)
      const row = first.querySelector('.settings-search-hit')
      // An old page's name answers with its links, before everything else.
      if (!row) continue
      if (row.hasAttribute('data-name-hit') || !first.textContent!.startsWith(s.label)) wrong.push(`${s.label}: ${first.textContent}`)
    }
    expect(wrong).toEqual([])
  })

  it('the arrow keys walk every answer once, in the order they stand in', async () => {
    await openOn({})
    const all = await ask('port')
    const input = screen.getByRole('combobox', { name: /find a setting/i })
    const chosen = () => screen.getAllByRole('option').findIndex((o) => o.getAttribute('aria-selected') === 'true')
    expect(all.length).toBeGreaterThan(5)
    for (let i = 0; i < all.length; i++) {
      expect(chosen()).toBe(i)
      const scrolled = vi.mocked(Element.prototype.scrollIntoView).mockClear().mock
      fireEvent.keyDown(input, { key: 'ArrowDown' })
      expect(scrolled.contexts).toEqual([screen.getAllByRole('option')[(i + 1) % all.length]])
    }
    expect(chosen()).toBe(0)
  })

  it('a click on one goes to it, though its fold was shut', async () => {
    await openOn({})
    const hit = (await ask('Wheel tuning sens')).find((o) => o.textContent!.startsWith('Wheel tuning sensitivity'))!
    fireEvent.pointerDown(hit.querySelector('button')!)
    await waitFor(() => expect(selectedTab()).toBe('Radio'))
    await waitFor(() => expect(document.querySelector('#settings-rig-more')!.textContent).toContain('Wheel tuning sensitivity'))
  })
})
