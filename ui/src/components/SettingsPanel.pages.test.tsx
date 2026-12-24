// @vitest-environment jsdom
//
// EVERY SECTION IS DRAWN, ONCE, ON ITS PAGE. The registry says which page a section is on and in what order; this opens
// each of the 24 pages as an operator does and reads what is really there, so a section nobody draws, one drawn on two
// pages, and a control left outside every section are all seen.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor, act } from '@testing-library/react'
import { pageRow } from './settingsPages.testkit'
import { SettingsPanel } from './SettingsPanel'
import { SETTINGS_SECTIONS, SETTINGS_TABS } from '../settings/registry'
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

// Every export of `../api`, derived from the real module (the SettingsPanel.status pattern).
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
  enabled: {},
  isOn: () => true,
  profile: 'full',
} as unknown as FeaturesApi

beforeEach(() => {
  for (const spy of Object.values(api.spies)) {
    spy.mockClear()
    spy.mockImplementation(() => Promise.resolve(null))
  }
  for (const list of ['getRigModels', 'getAllRigModels', 'getSerialPortsDetailed', 'getBandPlan', 'getCredentialsStatus', 'getConnectionLog', 'detectRigs', 'contestWindows'])
    api.get(list).mockImplementation(() => Promise.resolve([]))
  api.get('getAudioDevices').mockImplementation(() => Promise.resolve({ input: [], output: [] }))
  api.get('appVersion').mockImplementation(() => Promise.resolve('1.27.0'))
  api.get('getSettings').mockImplementation(() =>
    Promise.resolve({ ...defaultSettings, mycall: 'KD9TAW', mygrid: 'EN52', qrzUsername: 'KD9TAW', rigModel: 3073, rigModelName: 'IC-7300' } as never),
  )
  Element.prototype.scrollIntoView = vi.fn()
})
afterEach(cleanup)

async function open() {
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
      theme="light"
      onThemeChange={() => {}}
      night={'off' as never}
      onNightChange={() => {}}
      palette={{} as never}
      onPaletteChange={() => {}}
      motion={'system' as never}
      onMotionChange={() => {}}
    />,
  )
  await screen.findByRole('tab', { name: 'You' })
}
/** Drawn only while something else is so: a Field Day event picked, another contest picked, this computer driving a
 *  station over the network, two radios. Each is in a test below. */
const SOMETIMES = ['field-day', 'contest-station', 'this-computer', 'radio-routing']
const go = (name: string) => fireEvent.click(pageRow(name))
/** The section an element is, by the anchor a link to it scrolls to. */
const sectionOf = (el: HTMLElement) =>
  SETTINGS_SECTIONS.find((s) => el.id === `settings-${s.id}` || (s.parent && el.id === s.id))?.id
/** What the open page draws, by section: the settings its controls write, in page order. */
const drawn = () =>
  [...document.querySelectorAll<HTMLElement>('.settings-slot [id]')].filter((el) => sectionOf(el)).map((el) => ({
    id: sectionOf(el)!,
    slot: el.closest<HTMLElement>('.settings-slot')?.dataset.slot,
    settings: [...el.querySelectorAll<HTMLElement>('[data-setting]')].map((c) => c.dataset.setting!),
    text: el.textContent ?? '',
  }))
async function page(id: string) {
  go(SETTINGS_TABS.find((t) => t.id === id)!.label)
  const first = SETTINGS_SECTIONS.find((s) => s.tab === id && !SOMETIMES.includes(s.id))!
  await waitFor(() => expect(document.getElementById(`settings-${first.id}`)).not.toBeNull())
}

const expected = (tab: string, also: string[] = [], not: string[] = SOMETIMES) =>
  SETTINGS_SECTIONS.filter((s) => s.tab === tab && (!not.includes(s.id) || also.includes(s.id)))
const settle = () => act(async () => { await Promise.resolve() })

describe('the pages of Settings', () => {
  it('draw every section once, on its own page, in the order of the registry', async () => {
    // Two radios, so the bands of each and the rules between them are drawn.
    const radios = [0, 1].map((id) => ({ ...defaultSettings.radios[0], id, name: `Radio ${id + 1}` }))
    api.get('getSettings').mockImplementation(() => Promise.resolve({ ...defaultSettings, mycall: 'KD9TAW', mygrid: 'EN52', radios, activeRadio: 0 } as never))
    await open()
    expect(SETTINGS_TABS).toHaveLength(24)
    const at = new Map<string, string[]>()
    for (const tab of SETTINGS_TABS) {
      await page(tab.id)
      const here = drawn()
      for (const d of here) at.set(d.id, [...(at.get(d.id) ?? []), tab.id])
      // The fixture has a Field Day event picked, so its card is on the page.
      expect(here.map((d) => d.id), tab.label).toEqual(expected(tab.id, ['field-day', 'radio-routing']).map((s) => s.id))
      for (const d of here) {
        const def = SETTINGS_SECTIONS.find((s) => s.id === d.id)!
        expect(d.slot, `${d.id} stands in its own place`).toBe(def.parent ? (SETTINGS_SECTIONS.find((s) => s.id === def.parent)!.parent ?? def.parent) : d.id)
      }
      // Nothing to set stands outside a section, where no link, search or list would reach it.
      // Setup health and the wizard's button, at the head of Radio, are no settings.
      const outside = [...document.querySelectorAll<HTMLElement>('.settings-cards :is(input, select, textarea, button)')]
        .filter((el) => !el.closest('.settings-section') && !(tab.id === 'radio' && el.closest('[data-slot="page-head"]')))
      expect(outside.map((el) => el.outerHTML.slice(0, 120)), tab.label).toEqual([])
    }
    for (const s of SETTINGS_SECTIONS)
      if (!['contest-station', 'this-computer'].includes(s.id)) expect(at.get(s.id), s.id).toEqual([s.tab])
  }, 60_000)

  it("draws Your station data for another contest, and Field Day's own card then not", async () => {
    api.get('getSettings').mockImplementation(() => Promise.resolve({ ...defaultSettings, mycall: 'KD9TAW', mygrid: 'EN52', fdEvent: 'cqww' } as never))
    await open()
    await page('contesting')
    expect(drawn().map((d) => d.id)).toEqual(expected('contesting', ['contest-station']).map((s) => s.id))
  })

  it('draws This computer on a computer that drives a station, on its page', async () => {
    api.get('clientStatus').mockImplementation(() => Promise.resolve({ station: '192.168.1.20:42075', phase: 'live', reason: null }))
    await open()
    await settle()
    await page('app')
    expect(drawn().map((d) => d.id)).toEqual(expected('app', ['this-computer']).map((s) => s.id))
  })
})

describe('the head of a page', () => {
  it('stands above every section: which radio the microphone is for, and which one is being edited', async () => {
    const radios = [{ ...defaultSettings.radios[0], id: 0, name: 'IC-7300' }, { ...defaultSettings.radios[0], id: 1, name: 'FTDX10' }]
    api.get('getSettings').mockImplementation(() => Promise.resolve({ ...defaultSettings, mycall: 'KD9TAW', radios, activeRadio: 0 } as never))
    await open()
    const head = () => document.querySelector('.settings-cards > [data-slot="page-head"]')!
    // Setup health stands with the radios, under the list to pick one from.
    await page('radio')
    expect(document.querySelector('.settings-cards')!.firstElementChild).toBe(head())
    expect(document.querySelector('#settings-radios .setup-health')).not.toBeNull()
    await page('microphone')
    expect(document.querySelector('#settings-computer-microphone > legend')!.textContent).toContain('IC-7300')
    // Nothing of it on a page with no radio's own fields, and nothing of the edit while there is none.
    for (const tab of ['cw', 'power', 'antenna', 'programs']) {
      await page(tab)
      expect(head().childElementCount, tab).toBe(0)
    }
    // Another radio being edited is said on every page that holds some of its fields.
    await page('radio')
    fireEvent.click(screen.getAllByRole('button', { name: 'Edit' })[0])
    await waitFor(() => expect(document.querySelector('.radio-editing-note')).not.toBeNull())
    for (const tab of ['power', 'antenna', 'programs', 'microphone']) {
      await page(tab)
      expect(head().textContent, tab).toContain('FTDX10')
    }
  }, 30_000)
})

describe('the settings that left their old page', () => {
  /** What the page writes under one name, and in which section it stands. */
  const holds = (name: string) => drawn().filter((d) => d.settings.includes(name)).map((d) => d.id)
  it.each([
    // [setting, page, section], each once under FT8 / FT4, Radio or Services.
    ['txWatchdogMin', 'power', 'transmit-limits'],
    ['tuneTimeoutSecs', 'power', 'transmit-limits'],
    ['swrStopEnabled', 'power', 'transmit-limits'],
    ['maxPowerDigital', 'power', 'transmit-limits'],
    ['catBrokerPtt', 'power', 'who-may-transmit'],
    ['ampTxDelayMs', 'power', 'amplifier'],
    ['catBroker', 'programs', 'rig-sharing'],
    ['tciServer', 'programs', 'tci-share'],
    ['freedvLog', 'programs', 'other-logs'],
    ['wsjtxUdp', 'programs', 'wsjtx-udp'],
  ])('%s is on %s, in %s, and nowhere else', async (setting, tab, section) => {
    await open()
    await page(tab)
    expect(holds(setting)).toEqual([section])
    for (const other of ['ft', 'radio', 'uploads', 'power', 'programs'].filter((t) => t !== tab)) {
      await page(other)
      expect(holds(setting), `${setting} on ${other}`).toEqual([])
    }
  }, 30_000)
})

describe('the twelve things people come to Settings for', () => {
  it.each([
    // [what, page, section, the words on the control]
    ['change the CAT port', 'radio', 'rig-control', 'Serial Port'],
    ['why nothing decodes', 'radio', 'audio', 'Input Device'],
    ['add a second radio', 'radio', 'radios', 'Add radio'],
    ['the LoTW password', 'uploads', 'confirmations', 'LoTW'],
    ['turn off one alert sound', 'spots', 'alert-sounds', 'New DXCC'],
    ['the transmit watchdog', 'power', 'transmit-limits', 'Tx Watchdog'],
    ['CW speed match', 'cw', 'cw', 'Speed match'],
    ['who hears me', 'spots', 'spot-sources', 'PSK Reporter'],
    ['night colours', 'appearance', 'theme', 'Night'],
    ['share the log', 'logbook', 'shared-log', 'Shared station log'],
    ['an antenna for a band', 'antenna', 'antenna-gain', 'Antenna gain'],
    ['a FlexRadio', 'radio', 'rig-control', 'FlexRadios on the network'],
  ])('%s: on its page, in its section', async (_, tab, section, words) => {
    await open()
    await page(tab)
    await settle()
    expect(drawn().find((d) => d.id === section)?.text ?? '', `${tab} ▸ ${section}`).toMatch(new RegExp(words, 'i'))
  })
})
