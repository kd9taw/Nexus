// @vitest-environment jsdom
//
// WHAT SETTINGS SAYS ABOUT OTHER PROGRAMS TRANSMITTING IS TRUE, and said where the switch is. With both ways of sharing
// the radio off, a program on the WSJT-X UDP link can still answer a station or send free text, and either turns TX on
// (`Engine::answer_udp_reply`): Power and safety says so, and never that no other program can key the radio.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, cleanup, fireEvent, waitFor } from '@testing-library/react'
import { keepsWhatItIsSent } from './settingsSave.testkit'
import { SettingsPanel } from './SettingsPanel'
import type { FeaturesApi } from '../useFeatures'
import type { Settings } from '../types'
import defaultSettings from './__fixtures__/defaultSettings.json'
import { EN } from '../i18n/en'

// The house budget: a loaded full suite has run cases far slower than one core.
vi.setConfig({ testTimeout: 15_000 })

const api = vi.hoisted(() => {
  const spies: Record<string, ReturnType<typeof vi.fn>> = {}
  const get = (name: string) => {
    if (!spies[name]) spies[name] = vi.fn(() => Promise.resolve(null))
    return spies[name]
  }
  return { spies, get }
})

// Every export of `../api`, derived from the real module.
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

/** What the station holds: the shipped settings with a callsign, and whatever a case puts over them. */
let stored: Partial<Settings> = {}

beforeEach(() => {
  stored = {}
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
  api.get('appVersion').mockImplementation(() => Promise.resolve('1.19.0'))
  api.get('getSettings').mockImplementation(() =>
    Promise.resolve({ ...defaultSettings, mycall: 'KD9TAW', mygrid: 'EN52', ...stored } as never),
  )
  keepsWhatItIsSent(api)
  // The panel scrolls to the section it opens at; jsdom has no layout to scroll.
  Element.prototype.scrollIntoView = vi.fn()
})
afterEach(cleanup)

async function openAt(section: string) {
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
      theme={'dark' as never}
      onThemeChange={() => {}}
      onResetLayout={() => {}}
      features={features}
      motion={'system' as never}
      onMotionChange={() => {}}
      target={section}
    />,
  )
  return waitFor(() => {
    const el = document.getElementById(`settings-${section}`)
    expect(el).not.toBeNull()
    return el!
  })
}

const OFF = { catBroker: false, tciServer: false }

describe('Who else may transmit', () => {
  it('promises nothing about programs on the WSJT-X UDP link', async () => {
    stored = { ...OFF, wsjtxUdp: true, wsjtxUdpAcceptOtherComputers: false }
    const at = await openAt('who-may-transmit')
    expect(at.textContent).toContain(EN['settings.group.whoMayTransmit.none'])
    expect(at.textContent).toContain('A program on the WSJT-X UDP link can answer a station or send free text, and that turns TX on.')
    expect(at.textContent).not.toMatch(/no other program/i)
    expect(at.textContent).not.toContain('on another computer')
  })

  it('names the other computers while their requests are taken, and only with the link on', async () => {
    stored = { ...OFF, wsjtxUdp: true, wsjtxUdpAcceptOtherComputers: true }
    expect((await openAt('who-may-transmit')).textContent).toContain('So can a program on another computer: “Accept requests from other computers” is on.')
    cleanup()
    stored = { ...OFF, wsjtxUdp: false, wsjtxUdpAcceptOtherComputers: true }
    const at = await openAt('who-may-transmit')
    expect(at.textContent).not.toContain('UDP')
    expect(at.textContent).not.toContain('on another computer')
  })

  // `docs/guide/share-the-radio.md`, "Roads around Nexus": that address is the radio's own CAT helper.
  it('says a direct address goes around Nexus, where Other programs shows one', async () => {
    const two = [0, 1].map((id) => ({ ...(defaultSettings as unknown as Settings).radios![0], id, name: `Radio ${id}` }))
    stored = { ...OFF, catBroker: true, catBrokerPtt: false, radios: two }
    expect((await openAt('who-may-transmit')).textContent).toContain('direct address goes around Nexus')
    cleanup()
    stored = { ...stored, radios: two.slice(0, 1) }
    expect((await openAt('who-may-transmit')).textContent).not.toContain('direct address')
  })

  it('says it beside a sharing switch that is on, too', async () => {
    stored = { ...OFF, catBroker: true, wsjtxUdp: true }
    const at = await openAt('who-may-transmit')
    expect(at.textContent).not.toContain(EN['settings.group.whoMayTransmit.none'])
    expect(at.textContent).toContain('WSJT-X UDP link')
  })
})

describe('Other programs says whether the ones that share the radio may key it', () => {
  it.each([
    ['rig-sharing', { ...OFF, catBroker: true, catBrokerPtt: true }, '“Other programs may key transmit” is on.'],
    ['rig-sharing', { ...OFF, catBroker: true, catBrokerPtt: false }, '“Other programs may key transmit” is off.'],
    ['tci-share', { ...OFF, tciServer: true, tciServerTx: true }, '“Programs on TCI may transmit” is on.'],
    ['tci-share', { ...OFF, tciServer: true, tciServerTx: false }, '“Programs on TCI may transmit” is off.'],
  ])('%s with %o', async (section, held, words) => {
    stored = held
    const at = await openAt(section)
    expect(at.textContent).toContain(words)
    fireEvent.click([...at.querySelectorAll<HTMLElement>('.settings-linkbtn')].find((b) => b.textContent === 'Settings ▸ Power and safety')!)
    await waitFor(() => expect(document.getElementById('settings-who-may-transmit')).not.toBeNull())
  })

  it.each(['rig-sharing', 'tci-share'])('%s says nothing of it while that sharing is off', async (section) => {
    stored = OFF
    expect((await openAt(section)).textContent).not.toMatch(/may (key )?transmit”/)
  })
})
