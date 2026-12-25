// @vitest-environment jsdom
//
// WHAT NEXUS DID NOT DO STAYS ON THE SCREEN. A page that saves each change as it is made says "Saved" at its foot; a
// removal, restore or reset the station refused, and a change that did not reach the main file (another window's newer
// change was kept, or it was the last radio), must be said in the same place, and not only in a pop-up that goes, or in
// the Connections log on another page.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, render, screen, cleanup, fireEvent, waitFor, within } from '@testing-library/react'
import { SettingsPanel } from './SettingsPanel'
import { ConfirmHost } from '../confirm'
import type { FeaturesApi } from '../useFeatures'
import defaultSettings from './__fixtures__/defaultSettings.json'

vi.setConfig({ testTimeout: 15_000 })

const api = vi.hoisted(() => {
  const spies: Record<string, ReturnType<typeof vi.fn>> = {}
  return { spies, get: (name: string) => (spies[name] ??= vi.fn(() => Promise.resolve(null))) }
})
vi.mock('../api', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  return Object.fromEntries(Object.entries(actual).map(([name, v]) => [name, typeof v === 'function' ? api.get(name) : v]))
})

const FTDX10 = {
  id: 0, name: 'FTDX10', enabled: true, serialPort: 'COM3', baud: 38400, rigModel: 1042, rigModelName: 'Yaesu FTDX10',
  rigConn: 'serial', rigAddr: '', rigctldPort: 4532, rotctldPort: 4533, icomNativeCat: false, audioIn: 'in-0',
  audioOut: 'out-0', txLevel: 1, rxGain: 1, pttMethod: 'cat', rotatorModel: 0, rotatorPort: '', rotatorBaud: 9600,
  rotatorHost: '', nativeScope: 'auto', bands: [],
}
const IC9700 = { ...FTDX10, id: 1, name: 'IC-9700', serialPort: 'COM7', rigModel: 3081, rigctldPort: 4534 }
const station = { ...defaultSettings, ...FTDX10, mycall: 'KD9TAW', mygrid: 'EN52', activeRadio: 0, radios: [FTDX10, IC9700] }

const NOT_REMOVED = "Nothing was changed: the folder that keeps radio 1's number was not made (disk full)."
const OUTDONE =
  'the name "IC-705" could not be saved for the radio picker and the other radio windows: another Nexus window changed it later, and that change was kept. To try again, change the name, then change it back.'
const LAST =
  'the removal of the radio "IC-9700" could not be saved for the radio picker and the other radio windows: it is the last radio there. To try again, add another radio first, then remove it again.'

let log: { tsUnix: number; connector: string; level: string; message: string }[] = []
// Every test's lines are later than the one before's: what was dismissed stays dismissed while Nexus runs.
let clock = 1_800_000_000
const say = (message: string, connector = 'Settings', level = 'error') =>
  (log = [{ tsUnix: ++clock, connector, level, message }, ...log])

const panel = () =>
  render(
    <>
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
      />
      <ConfirmHost />
    </>,
  )
/** What stands at the foot of Settings about things that were not done. */
const refusals = () => [...document.querySelectorAll('.settings-refusals [role="alert"]')].map((e) => e.textContent)

beforeEach(() => {
  log = []
  for (const spy of Object.values(api.spies)) spy.mockReset().mockImplementation(() => Promise.resolve(null))
  for (const list of ['getRigModels', 'getAllRigModels', 'getSerialPortsDetailed', 'getBandPlan', 'getCredentialsStatus', 'detectRigs'])
    api.get(list).mockImplementation(() => Promise.resolve([]))
  api.get('getAudioDevices').mockImplementation(() => Promise.resolve({ input: [], output: [] }))
  api.get('appVersion').mockImplementation(() => Promise.resolve('1.27.0'))
  api.get('getSettings').mockImplementation(() => Promise.resolve(structuredClone(station)))
  api.get('getConnectionLog').mockImplementation(() => Promise.resolve(log))
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

async function remove() {
  fireEvent.click(await screen.findByRole('tab', { name: 'Radio' }))
  const button = (await screen.findAllByRole('button', { name: 'Remove' })).find((b) => !(b as HTMLButtonElement).disabled)!
  fireEvent.click(button)
  fireEvent.click(await screen.findByRole('button', { name: 'Remove radio' }))
}

describe('a refusal is said at the foot of Settings and stays', () => {
  it('a removal the disk refused', async () => {
    api.get('removeRadio').mockImplementation(() => Promise.reject(NOT_REMOVED))
    panel()
    await remove()
    await waitFor(() => expect(refusals()).toEqual([expect.stringContaining(NOT_REMOVED)]))
    // Pressed again and done: the old refusal is gone.
    api.get('removeRadio').mockImplementation(() => Promise.resolve({}))
    await remove()
    await waitFor(() => expect(refusals()).toEqual([]))
  })

  it('a restore the disk refused', async () => {
    api.get('importSettingsBundle').mockImplementation(() => Promise.reject(NOT_REMOVED))
    const { container } = panel()
    fireEvent.click(await screen.findByRole('tab', { name: 'Nexus itself' }))
    const file = new File(['{}'], 'nexus-backup.json', { type: 'application/json' })
    fireEvent.change(container.querySelector('input[type="file"][accept*="json"]')!, { target: { files: [file] } })
    fireEvent.click(await screen.findByRole('button', { name: 'Restore' }))
    await waitFor(() => expect(refusals()).toEqual([expect.stringContaining(NOT_REMOVED)]))
  })
})

describe('a change that did not reach the main file is said at the foot of Settings', () => {
  it.each([['another window changed it later', OUTDONE], ['the last radio is kept', LAST]])('%s', async (_what, line) => {
    vi.useFakeTimers({ shouldAdvanceTime: true })
    panel()
    await screen.findByRole('tab', { name: 'Radio' })
    expect(refusals()).toEqual([])
    say(line)
    await act(() => vi.advanceTimersByTimeAsync(5_000))
    expect(refusals()).toEqual([line])
    // It stays until the operator puts it away, and then stays away.
    await act(() => vi.advanceTimersByTimeAsync(60_000))
    expect(refusals()).toEqual([line])
    fireEvent.click(within(document.querySelector<HTMLElement>('.settings-refusals')!).getByRole('button', { name: 'Dismiss' }))
    expect(refusals()).toEqual([])
    await act(() => vi.advanceTimersByTimeAsync(10_000))
    expect(refusals()).toEqual([])
  })

  it('also when it came after Settings was closed', async () => {
    say(LAST)
    panel()
    await waitFor(() => expect(refusals()).toEqual([LAST]))
  })

  it('CONTROL: no line of another connection, and none that is no failure', async () => {
    say('QRZ said no', 'QRZ')
    say('saved', 'Settings', 'ok')
    panel()
    await waitFor(() => expect(api.get('getConnectionLog')).toHaveBeenCalled())
    await act(async () => {})
    expect(refusals()).toEqual([])
  })
})
