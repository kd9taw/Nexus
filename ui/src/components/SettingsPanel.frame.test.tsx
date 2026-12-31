// @vitest-environment jsdom
//
// THE TAB LIST, AS THE PANEL DRAWS IT: the twenty-three tabs down the side in the registry's four
// groups (Station, Modes, Logging, Program), one tablist the keyboard walks with the arrow keys, and
// the open tab's sections as cards in one scroller. The groups are not tabs: no role, no link target.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor, within } from '@testing-library/react'
import { findPageRow, pageRow } from './settingsPages.testkit'
import { SettingsPanel } from './SettingsPanel'
import type { FeaturesApi } from '../useFeatures'
import defaultSettings from './__fixtures__/defaultSettings.json'
import { SETTINGS_TABS } from '../settings/registry'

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


// jsdom lays nothing out and has no scrollIntoView; the keys and the list call it as a browser has it.
Element.prototype.scrollIntoView = Element.prototype.scrollIntoView ?? (() => {})

const open = async () => {
  await openTab('You', 'settings-operator-radio')
  return screen.getByRole('tablist')
}

describe('the Settings tab list', () => {
  it('is one vertical tablist holding the 23 tabs in the registry\'s four groups, in order', async () => {
    const list = await open()
    expect(list.getAttribute('aria-orientation')).toBe('vertical')
    const groups = [...list.querySelectorAll(':scope > .settings-tabgroup')]
    expect(groups.map((g) => g.getAttribute('data-group'))).toEqual(['station', 'modes', 'logging', 'program'])
    pageRow('CW') // the mode pages are in a fold until it is pressed
    for (const g of groups) {
      const want = SETTINGS_TABS.filter((t) => t.group === g.getAttribute('data-group')).length
      expect(within(g as HTMLElement).getAllByRole('tab'), g.getAttribute('data-group')!).toHaveLength(want)
    }
    expect(within(list).getAllByRole('tab')).toHaveLength(23)
  })

  it('walks the tabs with the arrow keys, Home and End, opening and focusing each', async () => {
    const list = await open()
    const tabs = () => within(list).getAllByRole('tab', { hidden: true })
    const first = tabs()[0]
    fireEvent.click(first)
    first.focus()
    fireEvent.keyDown(first, { key: 'ArrowDown' })
    await waitFor(() => expect(tabs()[1].getAttribute('aria-selected')).toBe('true'))
    expect(document.activeElement).toBe(tabs()[1])
    fireEvent.keyDown(tabs()[1], { key: 'End' })
    await waitFor(() => expect(tabs()[22].getAttribute('aria-selected')).toBe('true'))
    fireEvent.keyDown(tabs()[22], { key: 'ArrowDown' })
    // Past the end it wraps to the first, as a tablist does.
    await waitFor(() => expect(tabs()[0].getAttribute('aria-selected')).toBe('true'))
    fireEvent.keyDown(tabs()[0], { key: 'ArrowUp' })
    await waitFor(() => expect(tabs()[22].getAttribute('aria-selected')).toBe('true'))
    fireEvent.keyDown(tabs()[22], { key: 'Home' })
    await waitFor(() => expect(tabs()[0].getAttribute('aria-selected')).toBe('true'))
  })

  it('lists the open tab\'s sections and their named groups beside the cards, and a click lands there', async () => {
    await openTab('JS8', 'settings-js8')
    const list = await screen.findByRole('navigation', { name: 'Sections of this tab' })
    await waitFor(() => expect(within(list).getAllByRole('link').map((r) => r.textContent)).toContain('Lists and marks'))
    const rows = within(list).getAllByRole('link')
    expect(rows[0].textContent).toBe('JS8')
    const target = document.getElementById('settings-js8--lists-and-marks')
    expect(target, 'the group card carries its anchor').not.toBeNull()
    const spy = vi.fn()
    target!.scrollIntoView = spy
    fireEvent.click(rows.find((r) => r.textContent === 'Lists and marks')!)
    await waitFor(() => expect(spy).toHaveBeenCalled())
  })

  it('on RTTY and PSK, the settings RTTY and PSK keep outside their groups are one card each, not one per field', async () => {
    await openTab('RTTY and PSK', 'settings-rtty')
    for (const id of ['settings-rtty', 'settings-psk']) {
      const kids = [...document.getElementById(id)!.children].map((c) => (c.tagName === 'LEGEND' ? 'legend' : c.className))
      expect(kids.filter((k) => k !== 'legend' && k !== 'settings-featgroup'), id).toEqual(['settings-cardrun'])
    }
  })

  it('draws the open tab\'s sections as cards in one scroller', async () => {
    await openTab('Radio', 'settings-radios')
    const cards = document.querySelector('.settings-scroll > .settings-cards')
    expect(cards).not.toBeNull()
    expect(cards!.querySelector(':scope > .settings-slot > #settings-radios')).not.toBeNull()
  })
})
