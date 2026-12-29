// @vitest-environment jsdom
//
// "KEEP MY RF POWER WHEN THE BAND OR MODE CHANGES" (#707). An FT-991A brings back the power it last had on a band or in
// a mode; with this on, Nexus sends the one set in Nexus again. Off as shipped, each radio's own, seen only by the owner
// of such a radio, and the line about amplifiers is always on the page beside it. What the radio is sent is held in
// tempo-audio (service/tests/level_hold.rs).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react'
import { SettingsPanel } from './SettingsPanel'
import type { FeaturesApi } from '../useFeatures'
import { mergeProfile } from '../profiles'
import type { Settings } from '../types'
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

const rig = (id: number, name: string, rigModel: number) => ({
  id, name, rigModel, rigModelName: name, enabled: true, serialPort: `COM${id + 3}`, baud: 38400, rigConn: 'serial',
  rigAddr: '', rigctldPort: 4540 + id, rotctldPort: 4550 + id, pttMethod: 'cat', bands: [], keepSetPower: false,
})
const FT991A = rig(0, 'Yaesu FT-991A', 1035)
const FTDX10 = rig(0, 'Yaesu FTDX10', 1042)

const settings = (radios: ReturnType<typeof rig>[]) =>
  ({ ...defaultSettings, ...radios[0], mycall: 'KD9TAW', mygrid: 'EN52', activeRadio: 0, radios }) as unknown as Settings

const LABEL = 'Keep my RF power when the band or mode changes'

async function open(radios: ReturnType<typeof rig>[]) {
  api.get('getSettings').mockImplementation(() => Promise.resolve(settings(radios)))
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
      features={{ enabled: () => true, setEnabled: vi.fn(), all: () => [], profile: 'full', setProfile: vi.fn() } as unknown as FeaturesApi}
    />,
  )
  fireEvent.click(await screen.findByRole('tab', { name: 'Power and safety' }))
  await screen.findByText('Tune power (%)')
}

beforeEach(() => {
  for (const spy of Object.values(api.spies)) {
    spy.mockClear()
    spy.mockImplementation(() => Promise.resolve(null))
  }
  for (const name of ['getRigModels', 'getAllRigModels', 'getSerialPortsDetailed', 'getBandPlan', 'getCredentialsStatus', 'getConnectionLog', 'detectRigs']) {
    api.get(name).mockImplementation(() => Promise.resolve([]))
  }
  api.get('getAudioDevices').mockImplementation(() => Promise.resolve({ input: [], output: [] }))
  api.get('appVersion').mockImplementation(() => Promise.resolve('1.6.1'))
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('keeping the RF power over a band or mode change', () => {
  it('is off on an FT-991A, with the amplifier line in view, and saves the moment it is turned on', async () => {
    await open([FT991A])
    const sw = screen.getByRole('switch', { name: LABEL })
    expect(sw.getAttribute('aria-checked')).toBe('false')
    const line = screen.getByText(/can overdrive the amplifier/)
    expect(sw.closest('.settings-field')!.contains(line)).toBe(true)
    expect(line.closest('[hidden]')).toBeNull()
    fireEvent.click(sw)
    expect(sw.getAttribute('aria-checked')).toBe('true')
    await waitFor(() => expect(api.get('setSettings')).toHaveBeenCalled())
    expect((api.get('setSettings').mock.lastCall![0] as Settings).keepSetPower).toBe(true)
  })

  it('is not shown for any other radio', async () => {
    await open([FTDX10])
    expect(screen.queryByRole('switch', { name: LABEL })).toBeNull()
    expect(screen.queryByText(/can overdrive the amplifier/)).toBeNull()
  })

  it('never comes with a saved profile', () => {
    const now = settings([FT991A])
    expect(mergeProfile(now, { ...now, cwPitchHz: 710, keepSetPower: true })).toMatchObject({ cwPitchHz: 710, keepSetPower: false })
    expect(mergeProfile({ ...now, keepSetPower: true }, now).keepSetPower).toBe(true)
  })
})
