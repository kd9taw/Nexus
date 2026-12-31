// @vitest-environment jsdom
//
// ONE RADIO PICKED, EVERYTHING OF IT ON ONE PAGE: its connection and, right under it, its sound. They change together,
// under one Change and one Apply, and the page always says whose they are.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, cleanup, fireEvent, waitFor, within, act } from '@testing-library/react'
import { findPageRow } from './settingsPages.testkit'
import { saveAll } from './settingsSave.testkit'
import { SettingsPanel, radioPatch } from './SettingsPanel'
import { confirmDialog } from '../confirm'
import type { RadioProfilePatch } from '../api'
import type { RadioStatus } from '../types'
import type { FeaturesApi } from '../useFeatures'
import defaultSettings from './__fixtures__/defaultSettings.json'

// The house budget (see SettingsPanel.radiorouting.test.tsx): a loaded full suite runs cases far
// slower than one core does.
vi.setConfig({ testTimeout: 15_000 })

const api = vi.hoisted(() => {
  const spies: Record<string, ReturnType<typeof vi.fn>> = {}
  const get = (name: string) => {
    if (!spies[name]) spies[name] = vi.fn(() => Promise.resolve(null))
    return spies[name]
  }
  return { spies, get }
})

// Every export of `../api`, derived from the real module (the radiorouting test says why).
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
vi.mock('../confirm', () => ({ confirmDialog: vi.fn(async () => true) }))

// The patch fields typed, so `radioPatch` accepts both; anything else rides along untyped.
type Profile = Partial<RadioProfilePatch> & Record<string, unknown> & { id: number }
type Station = Partial<RadioProfilePatch> &
  Record<string, unknown> & { radios: Profile[]; activeRadio: number }

const FT710: Profile = {
  id: 0,
  name: 'FT-710',
  enabled: true,
  serialPort: '/dev/cu.usbserial-01A10000',
  baud: 38400,
  rigModel: 1049,
  rigModelName: 'Yaesu FT-710',
  rigConn: 'serial',
  rigAddr: '',
  rigctldPort: 4534,
  rotctldPort: 4535,
  icomNativeCat: false,
  audioIn: 'USB Audio Device',
  audioOut: 'USB Audio Device',
  txLevel: 0.5,
  rxGain: 1,
  pttMethod: 'cat',
  rotatorModel: 0,
  rotatorPort: '',
  rotatorBaud: 9600,
  rotatorHost: '',
  nativeScope: 'auto',
  bands: [],
}
const FT991A: Profile = {
  ...FT710,
  id: 1,
  name: 'FT-991A',
  serialPort: '/dev/cu.usbserial-00A20000',
  baud: 9600,
  rigModel: 1035,
  rigModelName: 'Yaesu FT-991',
  rigctldPort: 4536,
  rotctldPort: 4537,
  audioIn: 'USB Audio CODEC',
  audioOut: 'USB Audio CODEC',
}

/** What the engine holds. Read and written only through the mocked verbs below. */
let station: Station

const copy = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T

/** `Settings::sync_flat_from_active`: the flat rig fields describe the operating radio. */
function mirrorActive(s: Station): Station {
  const active = s.radios.find((r) => r.id === s.activeRadio)
  return active ? { ...s, ...radioPatch(active) } : s
}

function profile(id: number): Profile {
  const p = station.radios.find((r) => r.id === id)
  if (!p) throw new Error(`no radio ${id}`)
  return p
}

/** The stateful half of the engine these flows go through, with the engine's own rules:
 *  `apply_settings` folds a payload's flat rig fields into the radio its `activeRadio` names and
 *  keeps the live roster and active radio; `update_radio_profile` patches one profile in place;
 *  `add_radio` appends `RadioProfile::default()` with fresh ports; neither add nor remove switches
 *  the operating radio. */
function installStation(radios: Profile[], activeRadio = 0) {
  station = mirrorActive(
    copy({ ...defaultSettings, mycall: 'KD9TAW', mygrid: 'EN52', radios, activeRadio } as Station),
  )
  api.get('getSettings').mockImplementation(async () => copy(station))
  api.get('setSettings').mockImplementation(async (s: Station) => {
    const formActive = s.radios?.length ? s.activeRadio : station.activeRadio
    const radios = station.radios.map((r) => (r.id === formActive ? { ...r, ...radioPatch(s) } : r))
    station = mirrorActive({ ...copy(s), radios, activeRadio: station.activeRadio })
    return {}
  })
  api.get('updateRadioProfile').mockImplementation(async (id: number, patch: Profile) => {
    station = mirrorActive({
      ...station,
      radios: station.radios.map((r) => (r.id === id ? { ...r, ...copy(patch), id } : r)),
    })
    return {}
  })
  api.get('addRadio').mockImplementation(async () => {
    const id = Math.max(...station.radios.map((r) => r.id)) + 1
    const used = station.radios.flatMap((r) => [r.rigctldPort, r.rotctldPort])
    let port = 4534
    while (used.includes(port)) port += 1
    station = {
      ...station,
      radios: [
        ...station.radios,
        {
          id,
          name: `Radio ${station.radios.length + 1}`,
          enabled: true,
          pttMethod: 'vox',
          rigModel: 0,
          rigModelName: 'None / VOX',
          serialPort: '',
          baud: 38400,
          rigConn: 'serial',
          rigAddr: '',
          rigctldPort: port,
          rotctldPort: port + 1,
          icomNativeCat: false,
          audioIn: '',
          audioOut: '',
          txLevel: 0.9,
          rxGain: 1,
          rotatorModel: 0,
          rotatorPort: '',
          rotatorBaud: 9600,
          rotatorHost: '',
          nativeScope: 'auto',
          bands: [],
        },
      ],
    }
    return {}
  })
  api.get('removeRadio').mockImplementation(async (id: number) => {
    station = { ...station, radios: station.radios.filter((r) => r.id !== id) }
    return {}
  })
  // `set_tx_level` / `set_rx_gain` set the live drive and gain of the radio in use: the flat field
  // and that radio's profile together.
  const inUse = (edit: Partial<Profile>) =>
    station.radios.map((r) => (r.id === station.activeRadio ? { ...r, ...edit } : r))
  api.get('setTxLevel').mockImplementation(async (level: number) => {
    station = { ...station, txLevel: level, radios: inUse({ txLevel: level }) }
    return {}
  })
  api.get('setRxGain').mockImplementation(async (gain: number) => {
    station = { ...station, rxGain: gain, radios: inUse({ rxGain: gain }) }
    return {}
  })
}

const features: FeaturesApi = {
  enabled: () => true,
  setEnabled: vi.fn(),
  all: () => [],
  profile: 'full',
  setProfile: vi.fn(),
} as unknown as FeaturesApi

/** The panel with radio 0 in use, unless told another; `radio` is the live status the app hands it (the cockpit's Pwr). */
function panel(radio?: Partial<RadioStatus>, activeRadioId = 0) {
  return (
    <SettingsPanel
      activeRadioId={activeRadioId}
      radio={radio as RadioStatus | undefined}
      scale={1 as never}
      scaleMode={'auto' as never}
      scaleCap={1 as never}
      onScaleModeChange={() => {}}
      onScaleCapChange={() => {}}
      density={'comfortable' as never}
      onDensityChange={() => {}}
      onResetLayout={() => {}}
      features={features}
    />
  )
}

function renderPanel(radio?: Partial<RadioStatus>, activeRadioId = 0) {
  return render(panel(radio, activeRadioId))
}

beforeEach(() => {
  for (const spy of Object.values(api.spies)) {
    spy.mockClear()
    spy.mockImplementation(() => Promise.resolve(null))
  }
  // Reset, not clear: a queued once-answer a test did not consume must not answer the next test.
  vi.mocked(confirmDialog).mockReset()
  vi.mocked(confirmDialog).mockImplementation(async () => true)
  api.get('getRigModels').mockImplementation(() => Promise.resolve([]))
  api.get('getAllRigModels').mockImplementation(() => Promise.resolve([]))
  api.get('getSerialPortsDetailed').mockImplementation(() => Promise.resolve([]))
  api.get('getBandPlan').mockImplementation(() => Promise.resolve([]))
  const cards = ['USB Audio CODEC', 'USB Audio Device'].map((name) => ({ name, label: name }))
  api.get('getAudioDevices').mockImplementation(() => Promise.resolve({ input: cards, output: cards }))
  api.get('getCredentialsStatus').mockImplementation(() => Promise.resolve([]))
  api.get('detectRigs').mockImplementation(() => Promise.resolve([]))
  api.get('appVersion').mockImplementation(() => Promise.resolve('1.18.0'))
})
afterEach(cleanup)

const page = () => document.querySelector('.settings-cards')!
const at = (id: string) => document.getElementById(`settings-${id}`)!
const pick = async (name: string) => {
  const card = [...document.querySelectorAll<HTMLElement>('.radio-card')].find((c) => c.querySelector('input')!.value === name)!
  await act(async () => {
    fireEvent.click(within(card).getByRole('button', { name: 'Edit' }))
    await new Promise((r) => setTimeout(r, 0))
  })
}
const box = (section: string, label: RegExp) =>
  within(at(section)).getByRole('combobox', { name: label }) as HTMLSelectElement
const open = async (radios: Profile[] = [FT710, FT991A], radio?: Partial<RadioStatus>) => {
  installStation(radios)
  renderPanel(radio)
  fireEvent.click(await findPageRow('Radio'))
  await waitFor(() => expect(at('rig-control')).toBeTruthy())
}
const change = () => fireEvent.click(within(at('rig-control')).getByRole('button', { name: /^Change/ }))

describe('the radio and its sound on one page', () => {
  it('stands in the order an operator sets a radio up: the radios, the connection, its sound, then the rest', async () => {
    await open()
    const order = [...page().querySelectorAll('.settings-section')].map((s) => s.id.replace('settings-', ''))
    expect(order).toEqual(['radios', 'rig-control', 'audio', 'scope-source', 'rig-more', 'profiles', 'computer-sound', 'computer-microphone', 'headphone-monitor'])
  })

  it('picking the other radio changes the connection and the sound together, and both name it', async () => {
    await open()
    for (const s of ['rig-control', 'audio']) expect(at(s).querySelector('legend')!.textContent).toContain('FT-710, in use')
    await pick('FT-991A')
    for (const s of ['rig-control', 'audio']) expect(at(s).querySelector('legend')!.textContent).toContain('FT-991A, not in use')
    expect(box('audio', /^Input Device/).value).toBe('USB Audio CODEC')
    expect(box('audio', /^Output Device/).value).toBe('USB Audio CODEC')
    expect(at('rig-control').querySelector('.settings-settled')!.textContent).toContain('/dev/cu.usbserial-00A20000')
    expect(at('rig-control').querySelector('.settings-settled')!.textContent).toContain('USB Audio CODEC')
  })

  it('one Change opens the connection and the sound devices, and Done shuts both, for either radio', async () => {
    await open()
    expect(document.querySelectorAll('.settings-cards .settings-settled')).toHaveLength(1)
    const shut = () => [...page().querySelectorAll<HTMLElement>('.settings-waitsfor')].map((w) => w.hidden)
    expect(new Set(shut())).toEqual(new Set([true]))
    change()
    expect(new Set(shut())).toEqual(new Set([false]))
    fireEvent.click(within(at('rig-control')).getByRole('button', { name: /^Done/ }))
    expect(new Set(shut())).toEqual(new Set([true]))
    await pick('FT-991A')
    expect(new Set(shut())).toEqual(new Set([false]))
    fireEvent.click(within(at('rig-control')).getByRole('button', { name: /^Done/ }))
    expect(new Set(shut())).toEqual(new Set([true]))
  })

  it('a baud and a sound card changed together wait on one line and go to the picked radio in one press', async () => {
    await open()
    await pick('FT-991A')
    fireEvent.change(box('rig-control', /^Baud/), { target: { value: '19200' } })
    fireEvent.change(box('audio', /^Input Device/), { target: { value: 'USB Audio Device' } })
    const waits = document.querySelectorAll('.settings-savebar .settings-waits[data-group]')
    expect(waits).toHaveLength(1)
    expect(waits[0].textContent).toMatch(/Baud.*Input Device/)
    expect(profile(1)).toMatchObject({ baud: 9600, audioIn: 'USB Audio CODEC' })
    await saveAll()
    expect(profile(1)).toMatchObject({ baud: 19200, audioIn: 'USB Audio Device' })
    expect(profile(0)).toMatchObject({ baud: 38400, audioIn: 'USB Audio Device' })
  })

  it('a sound card alone is applied without asking the radio anything', async () => {
    await open()
    change()
    fireEvent.change(box('audio', /^Input Device/), { target: { value: 'USB Audio CODEC' } })
    expect(document.querySelector('.settings-savebar .settings-waits[data-group] .settings-save')!.textContent).toBe('Apply')
    await saveAll()
    expect(profile(0).audioIn).toBe('USB Audio CODEC')
    expect(api.get('testCat')).not.toHaveBeenCalled()
    fireEvent.change(box('rig-control', /^Baud/), { target: { value: '19200' } })
    expect(document.querySelector('.settings-savebar .settings-waits[data-group] .settings-save')!.textContent).toBe('Apply and test')
    await saveAll()
    expect(api.get('testCat')).toHaveBeenCalledTimes(1)
  })

  it('what follows the radio in use says so while another radio is picked', async () => {
    await open([FT710, FT991A], { txLevel: 0.5 })
    await pick('FT-991A')
    // Only what is heard does: the scope source, the split and the serial lines are the picked radio's.
    for (const id of ['rig-control', 'scope-source', 'rig-more']) expect(at(id).textContent).not.toContain('make it active')
    expect(at('audio').querySelector('[data-hears]')!.textContent).toContain('FT-710')
  })

  it('draws the band list of the picked radio only, behind its fold', async () => {
    await open()
    expect(page().querySelectorAll('.radio-band-coverage')).toHaveLength(0)
    fireEvent.click(within(at('radios')).getByRole('button', { name: 'Which radio for which band' }))
    const lists = () => [...page().querySelectorAll('.radio-band-coverage')]
    expect(lists()).toHaveLength(1)
    expect(lists()[0].textContent).toContain('FT-710')
    await pick('FT-991A')
    expect(lists()).toHaveLength(1)
    expect(lists()[0].textContent).toContain('FT-991A')
    await act(async () => { fireEvent.click(within(lists()[0] as HTMLElement).getByRole('button', { name: '2m' })) })
    expect(api.get('setRadioBands').mock.calls[0]?.[0]).toBe(1)
  })
})
