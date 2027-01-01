// @vitest-environment jsdom
//
// The receive level's sentence in Settings ▸ Radio ▸ Audio: it stands under the level, speaks of the sound card
// that is heard, and is not there where no sound card is, or where the card did not open.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, render, screen, cleanup, fireEvent } from '@testing-library/react'
import { SettingsPanel } from './SettingsPanel'
import { setRemoteStation } from '../features/durableStore'
import { rxLevelLineOn } from '../features/rxLevelLine'
import type { FeaturesApi } from '../useFeatures'
import defaultSettings from './__fixtures__/defaultSettings.json'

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

function renderPanel(radio: Record<string, unknown> = {}) {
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
      radio={{ transmitting: false, rxLevel: 0.001, rigMode: 'PKTUSB', ...radio } as never}
    />,
  )
}

const CODEC = 'Microphone (USB Audio CODEC)'
const INPUTS = [CODEC, 'Microphone (Webcam)'].map((name) => ({ name, label: name }))

let settings: Record<string, unknown>

beforeEach(() => {
  for (const spy of Object.values(api.spies)) {
    spy.mockClear()
    spy.mockImplementation(() => Promise.resolve(null))
  }
  api.get('getRigModels').mockImplementation(() => Promise.resolve([]))
  api.get('getAllRigModels').mockImplementation(() => Promise.resolve([]))
  api.get('getSerialPortsDetailed').mockImplementation(() => Promise.resolve([]))
  api.get('getBandPlan').mockImplementation(() => Promise.resolve([]))
  api.get('getCredentialsStatus').mockImplementation(() => Promise.resolve([]))
  api.get('getConnectionLog').mockImplementation(() => Promise.resolve([]))
  api.get('detectRigs').mockImplementation(() => Promise.resolve([]))
  api.get('appVersion').mockImplementation(() => Promise.resolve('1.0.0'))
  api.get('getAudioDevices').mockImplementation(() => Promise.resolve({ input: INPUTS, output: [] }))
  api.get('getRxLevelAdvice').mockImplementation(() => Promise.resolve({ state: 'quiet', byGain: false }))
  settings = { ...defaultSettings, mycall: 'KD9TAW', mygrid: 'EN52', rigModel: 3073, rigConn: 'serial', audioIn: CODEC }
  api.get('getSettings').mockImplementation(() => Promise.resolve(settings as never))
})
afterEach(cleanup)

const openRadioTab = async () =>
  fireEvent.click(await screen.findByRole('tab', { name: 'Radio' }))

const words = () => document.querySelector('.rx-advice-words')?.textContent ?? null
const open = async (radio?: Record<string, unknown>) => {
  renderPanel(radio)
  await openRadioTab()
  await screen.findByText('RX Level')
  await act(async () => void (await new Promise((done) => setTimeout(done, 50))))
}
const NAMED = 'Too quiet. Turn up ACC/USB AF Output Level (SET > Connectors) on your IC-7300.'

describe('the receive level in Settings', () => {
  it('has its sentence in the same field, and the way to RX Gain', async () => {
    // jsdom has none: nothing is laid out.
    Element.prototype.scrollIntoView ??= () => {}
    await open()
    expect(words()).toBe(NAMED)
    const field = document.querySelector('.rx-advice')!.parentElement!
    expect(field.querySelector('[role="meter"]')).not.toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'RX Gain' }))
    expect(document.activeElement).toBe(screen.getByRole('slider', { name: 'RX capture gain' }))
  })

  it('says to apply an input that is picked and not in use yet', async () => {
    await open()
    const input = [...document.querySelectorAll('select')].find((s) => s.value === CODEC)!
    fireEvent.change(input, { target: { value: 'Microphone (Webcam)' } })
    expect(words()).toBe('Press Apply and test to hear the input picked above.')
    fireEvent.change(input, { target: { value: CODEC } })
    expect(words()).not.toBe('Press Apply and test to hear the input picked above.')
  })

  it("asks for the radio's card where the computer's default input is heard", async () => {
    settings.audioIn = ''
    await open()
    expect(words()).toBe("Nexus hears this computer's default input. Pick your radio's sound card above.")
  })

  it('is not there when the card did not open: that is said already', async () => {
    await open({ audioError: 'no such device' })
    expect(words()).toBeNull()
    expect(screen.getByRole('alert').textContent).toContain('no such device')
  })

  it('is not there when the audio comes over TCI, or from the Flex itself', async () => {
    Object.assign(settings, { rigConn: 'tci', tciAudio: true, tciHost: '127.0.0.1', tciPort: 50001 })
    await open()
    expect(words()).toBeNull()
    cleanup()
    Object.assign(settings, { rigConn: 'network', rigModel: 2036, flexRadioIp: '192.0.2.7', flexNativeCat: true, flexNativeAudio: true })
    await open()
    expect(words()).toBeNull()
  })

  it('has the switch for the same advice while operating, on at first, kept on this computer', async () => {
    localStorage.clear()
    await open()
    const box = screen.getByRole('checkbox', { name: 'Level advice while operating' }) as HTMLInputElement
    expect(box.checked).toBe(true)
    fireEvent.click(box)
    expect(box.checked).toBe(false)
    expect(rxLevelLineOn()).toBe(false)
    expect(api.get('setSettings')).not.toHaveBeenCalled()
    fireEvent.click(box)
    expect(rxLevelLineOn()).toBe(true)
  })

  it('has no such switch on a computer that drives the station from elsewhere', async () => {
    setRemoteStation(true)
    try {
      await open()
      expect(screen.queryByRole('checkbox', { name: 'Level advice while operating' })).toBeNull()
    } finally {
      setRemoteStation(false)
    }
  })
})
