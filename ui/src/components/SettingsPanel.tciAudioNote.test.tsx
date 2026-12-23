// @vitest-environment jsdom
//
// #582: ON THE TCI CONNECTION, WITH AUDIO OVER TCI ON (AS IT SHIPS), SETTINGS ▸ RADIO ▸ AUDIO SAYS SO.
//
// Receive and transmit audio travel in the TCI session then, so the two sound cards in Audio are not
// in use, and nothing there said it: a tester went looking for a switch that was already on. Pinned
// here: the note shows only on TCI with Audio over TCI on and a server to dial, with a way to the switch; the two pickers
// are marked not in use (dimmed, with the reason) but stay on screen and usable; on TCI with the
// switch off, and on any other connection, the section is as it was.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react'
import { SettingsPanel } from './SettingsPanel'
import type { FeaturesApi } from '../useFeatures'
import defaultSettings from './__fixtures__/defaultSettings.json'
import { t } from '../i18n'

vi.setConfig({ testTimeout: 15_000 })

const api = vi.hoisted(() => {
  const spies: Record<string, ReturnType<typeof vi.fn>> = {}
  const get = (name: string) => {
    if (!spies[name]) spies[name] = vi.fn(() => Promise.resolve(null))
    return spies[name]
  }
  return { spies, get }
})

// Mock EVERY export of `../api`, derived from the real module.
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

const FTDX10 = {
  id: 0,
  name: 'FTDX10',
  enabled: true,
  serialPort: 'COM3',
  baud: 38400,
  rigModel: 1042,
  rigModelName: 'Yaesu FTDX10',
  rigConn: 'serial',
  rigAddr: '',
  omnirigSlot: 1,
  rigctldPort: 4532,
  rotctldPort: 4533,
  icomNativeCat: false,
  audioIn: 'in-0',
  audioOut: 'out-0',
  txLevel: 1,
  rxGain: 1,
  pttMethod: 'cat',
  rotatorModel: 0,
  rotatorPort: '',
  rotatorBaud: 9600,
  rotatorHost: '',
  nativeScope: 'auto',
  bands: [],
  flexRadioIp: '',
  flexNativePan: false,
  flexNativeAudio: false,
  icomLanHost: '',
  icomLanUser: '',
  icomLanPort: 50001,
  tciHost: '127.0.0.1',
  tciPort: 50001,
  tciTrx: 0,
  tciDialect: 'auto',
  tciAudio: true,
  tciPan: false,
  tciSpots: false,
}

function settingsWith(radios: (typeof FTDX10)[]) {
  return {
    ...defaultSettings,
    ...FTDX10,
    mycall: 'KD9TAW',
    mygrid: 'EN52',
    activeRadio: 0,
    radios,
    band: '20m',
    dialMhz: 14.074,
    sideband: 'USB',
  } as never
}

const features: FeaturesApi = {
  enabled: () => true,
  setEnabled: vi.fn(),
  all: () => [],
  profile: 'full',
  setProfile: vi.fn(),
} as unknown as FeaturesApi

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
  api.get('appVersion').mockImplementation(() => Promise.resolve('1.6.1'))
  // jsdom has no scrollIntoView; the spy records which element a link scrolls to.
  Element.prototype.scrollIntoView = vi.fn()
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const TCI = { ...FTDX10, rigConn: 'tci', rigModel: 7, rigModelName: 'TCI', tciPort: 40001 }

/** Open Settings ▸ Radio on a station whose one radio is `radio`. */
async function openRadio(radio: typeof FTDX10) {
  // The active radio's fields are the flat ones the form reads, as a load of this station gives them.
  api.get('getSettings').mockImplementation(() => Promise.resolve({ ...(settingsWith([radio]) as object), ...radio }))
  renderPanel()
  fireEvent.click(await screen.findByRole('tab', { name: 'Sound' }))
  await screen.findByText(t('settings.audio.input.label'))
}

/** The Audio section's two sound-card pickers, by their labels. */
const pickers = () =>
  [t('settings.audio.input.label'), t('settings.audio.output.label')].map((label) => {
    const at = Array.from(document.querySelectorAll('#settings-audio .settings-label')).find((n) => n.textContent === label)
    expect(at, `precondition: ${label} is in Audio`).toBeTruthy()
    return at!.closest('.settings-field') as HTMLElement
  })
const note = () => document.querySelector('#settings-audio [data-tci-audio-note]')
const NOT_IN_USE = () => t('settings.audio.tci.notInUse')

describe('#582 Audio says when audio comes over TCI', () => {
  it('on TCI with Audio over TCI on: the note, with a way to the switch, and both pickers marked not in use', async () => {
    await openRadio(TCI)
    expect(note(), 'the note').toBeTruthy()
    expect(note()!.textContent).toContain('Audio comes over TCI from your SDR program')
    const link = note()!.querySelector('button.settings-linkbtn')
    expect(link, 'a way to the switch').toBeTruthy()
    expect(link!.textContent).toContain('Audio over TCI')
    // The link goes to Rig control, the section that holds the Audio over TCI switch.
    expect(document.getElementById('settings-rig-control'), 'precondition: Rig control is on another page').toBeNull()
    const scroll = vi.mocked(Element.prototype.scrollIntoView)
    scroll.mockClear()
    fireEvent.click(link!)
    await waitFor(() => expect(document.getElementById('settings-rig-control')).toBeTruthy())
    const rigControl = document.getElementById('settings-rig-control')
    await waitFor(() => expect(scroll.mock.contexts, 'the link scrolls to Rig control').toContain(rigControl))
    expect(rigControl!.hasAttribute('data-folded'), 'Rig control is open').toBe(false)
    expect(
      Array.from(rigControl!.querySelectorAll('.settings-label')).some(
        (l) => l.textContent === t('settings.rigControl.tci.audio.label'),
      ),
      'the Audio over TCI switch is in the section the link opens',
    ).toBe(true)
    fireEvent.click(screen.getByRole('tab', { name: 'Sound' }))
    await screen.findByText(t('settings.audio.input.label'))
    for (const field of pickers()) {
      expect(field.hasAttribute('data-not-in-use'), 'marked not in use').toBe(true)
      expect(field.textContent).toContain(NOT_IN_USE())
      // Still there, and still usable: a choice is kept for when the switch goes off.
      const select = field.querySelector('select') as HTMLSelectElement
      expect(select).toBeTruthy()
      expect(select.disabled).toBe(false)
    }
  })
  it('the switch is ON for a radio saved before it existed: the note shows', async () => {
    const { tciAudio: _gone, ...older } = TCI
    void _gone
    await openRadio(older as typeof FTDX10)
    expect(note()).toBeTruthy()
  })
  it('on TCI with Audio over TCI off: no note, and the pickers are as they were', async () => {
    await openRadio({ ...TCI, tciAudio: false })
    expect(note()).toBeNull()
    for (const field of pickers()) {
      expect(field.hasAttribute('data-not-in-use')).toBe(false)
      expect(field.textContent).not.toContain(NOT_IN_USE())
    }
  })
  it('on TCI with no server to dial (no host, port 0, or model None): no note, as the engine uses the sound cards', async () => {
    for (const radio of [
      { ...TCI, tciHost: '  ' },
      { ...TCI, tciPort: 0 },
      { ...TCI, rigModel: 0 },
    ]) {
      await openRadio(radio)
      expect(note(), JSON.stringify(radio)).toBeNull()
      cleanup()
    }
  })
  it('on any other connection: no note, and the pickers are as they were', async () => {
    await openRadio(FTDX10)
    expect(note()).toBeNull()
    for (const field of pickers()) {
      expect(field.hasAttribute('data-not-in-use')).toBe(false)
      expect(field.textContent).not.toContain(NOT_IN_USE())
    }
  })
})
