// @vitest-environment jsdom
//
// Rated power, and whether the operator typed it. The field shows 100 W on every radio before
// anyone touches it, so the figure alone cannot tell a typed 100 from an untouched one; the
// decodes record sends power only with a rating the operator entered. Editing the field marks
// it typed, the mark rides both the station-wide save and the per-radio patch, and a save that
// never touched the field sends no mark it did not load.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react'
import { SettingsPanel, radioPatch } from './SettingsPanel'
import type { FeaturesApi } from '../useFeatures'
import defaultSettings from './__fixtures__/defaultSettings.json'

// The house budget: a loaded full suite has run cases far slower than one core, past vitest's 5 s
// default. A test that hangs still fails, after 15 s.
vi.setConfig({ testTimeout: 15_000 })

const api = vi.hoisted(() => {
  const spies: Record<string, ReturnType<typeof vi.fn>> = {}
  const get = (name: string) => {
    if (!spies[name]) spies[name] = vi.fn(() => Promise.resolve(null))
    return spies[name]
  }
  return { spies, get }
})

// Mock EVERY export of `../api`, derived from the real module (the flexperradio pattern — a
// hand-kept list makes the panel throw on mount when a verb is added).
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

/** The ACTIVE radio. Its config is what a station-wide write must carry in the flat mirror. */
/** Newest call to a mocked api verb. (`Array.prototype.at` is outside this project's lib
 *  target, so index explicitly.) */
function lastCall(name: string): unknown[] | undefined {
  const calls = api.get(name).mock.calls
  return calls.length ? (calls[calls.length - 1] as unknown[]) : undefined
}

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
  ampModel: 'kpa',
  ampPort: '',
  ampFollowBand: false,
  ratedWatts: 100,
}
/** The NON-ACTIVE radio the operator clicks Edit on — the state the bug lives in. */
const SECOND = {
  ...FTDX10,
  id: 1,
  name: 'IC-7300',
  serialPort: 'COM9',
  rigModel: 3073,
  rigModelName: 'Icom IC-7300',
  rigctldPort: 4534,
  rotctldPort: 4535,
  audioIn: 'in-1',
  audioOut: 'out-1',
}

function settingsFixture(active: Record<string, unknown> = FTDX10) {
  return {
    ...defaultSettings,
    ...active, // the flat mirror describes the ACTIVE radio
    mycall: 'N0CALL',
    mygrid: 'EN52',
    activeRadio: 0,
    radios: [active, SECOND],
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
  api.get('getConnectionLog').mockImplementation(() => Promise.resolve([]))
  api.get('detectRigs').mockImplementation(() => Promise.resolve([]))
  api.get('appVersion').mockImplementation(() => Promise.resolve('1.6.1'))
  api.get('getSettings').mockImplementation(() => Promise.resolve(settingsFixture()))
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

/** The footer Save (`type="submit"`) — other sections carry their own "Save …" buttons. */
function clickSave() {
  const save = screen
    .getAllByRole('button', { name: 'Save' })
    .find((b) => (b as HTMLButtonElement).type === 'submit')!
  fireEvent.click(save)
}


async function ratedPower() {
  fireEvent.click(await screen.findByRole('tab', { name: 'Power and safety' }))
  return (await screen.findByRole('spinbutton', { name: /^Rated power/ })) as HTMLInputElement
}

async function saved(): Promise<Record<string, unknown>> {
  clickSave()
  await waitFor(() => expect(api.get('setSettings')).toHaveBeenCalled())
  return lastCall('setSettings')![0] as Record<string, unknown>
}

describe('Settings: Rated power, typed or untouched', () => {
  it('a 100 W rating the operator types is saved as typed', async () => {
    renderPanel()
    const input = await ratedPower()
    expect(input.value).toBe('100')
    // Typing over the figure shown: select it, type 1, 10, 100.
    for (const v of ['1', '10', '100']) fireEvent.change(input, { target: { value: v } })
    const payload = await saved()
    expect(payload.ratedWatts).toBe(100)
    expect(payload.ratedWattsTyped).toBe(true)
  })

  it('an untouched 100 is saved as not typed, though other fields change', async () => {
    renderPanel()
    const input = await ratedPower()
    expect(input.value).toBe('100')
    fireEvent.change(await screen.findByRole('slider', { name: 'Amplifier TX delay' }), {
      target: { value: '120' },
    })
    const payload = await saved()
    expect(payload.ampTxDelayMs).toBe(120) // CONTROL: the save carried the form
    expect(payload.ratedWatts).toBe(100)
    expect(payload.ratedWattsTyped).toBeFalsy()
  })

  it('a rating typed earlier stays typed through a save that does not touch it', async () => {
    const typed = { ...FTDX10, ratedWattsTyped: true }
    api.get('getSettings').mockImplementation(() => Promise.resolve(settingsFixture(typed)))
    renderPanel()
    await ratedPower()
    fireEvent.change(await screen.findByRole('slider', { name: 'Amplifier TX delay' }), {
      target: { value: '120' },
    })
    const payload = await saved()
    expect(payload.ratedWattsTyped).toBe(true)
  })

  it('rides the per-radio patch, not typed when the form has no mark', () => {
    expect(radioPatch({ ratedWatts: 100, ratedWattsTyped: true }).ratedWattsTyped).toBe(true)
    expect(radioPatch({ ratedWatts: 100 }).ratedWattsTyped).toBe(false)
    expect(radioPatch({}).ratedWattsTyped).toBe(false)
  })
})
