// @vitest-environment jsdom
//
// THE ANSWER ON "SHARE WHAT MY RADIO DECODES" LIVES EXACTLY AS LONG AS THE FORM. SettingsPanel keeps the operator's
// own answer on the decodes switch beside the form, so that a no given there is not re-ticked by another switch.
// Several places replace the whole form and its saved copy from disk: Restore a backup, Reset all settings, the
// active radio changing under Settings, Make active, and Load profile. An answer that survived them acted on a
// form it was never given to: a yes given before "Reset all settings" was stored by the next Save of the factory
// form, and a no given before a restore unticked the restored yes as soon as Show scores was pressed. Each case gives
// an answer, reloads the form, and checks the answer is gone; each has a control without the earlier answer.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react'
import { saveAll } from './settingsSave.testkit'
import { SettingsPanel } from './SettingsPanel'
import type { FeaturesApi } from '../useFeatures'
import type { Settings } from '../types'
import defaultSettings from './__fixtures__/defaultSettings.json'

// The house budget: a loaded full suite on this box has run cases many times slower than one core.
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
// Restore, Reset and Make active (with unsaved changes) each ask first; the operator says yes.
vi.mock('../confirm', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  return { ...actual, confirmDialog: vi.fn(async () => true) }
})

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
}
const IC7300 = {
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

let station: Record<string, unknown> = {}

const features = {
  enabled: () => true,
  setEnabled: vi.fn(),
  all: () => [],
  profile: 'full',
  setProfile: vi.fn(),
} as unknown as FeaturesApi

const panel = (activeRadioId: number) => (
  <SettingsPanel
    target="station"
    activeRadioId={activeRadioId}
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

/** Open Settings on `held`: the settings the form loads. */
function openOn(held: Partial<Settings> = {}) {
  station = structuredClone({
    ...defaultSettings,
    ...FTDX10, // the flat mirror describes the ACTIVE radio
    mycall: 'KD9TAW',
    mygrid: 'EN52',
    activeRadio: 0,
    radios: [FTDX10, IC7300],
    band: '20m',
    dialMhz: 14.074,
    sideband: 'USB',
    ...held,
  })
  return render(panel(0))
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
  api.get('getAssistanceJournal').mockImplementation(() => Promise.resolve([]))
  api.get('getSettings').mockImplementation(() => Promise.resolve(structuredClone(station)))
  api.get('setSettings').mockImplementation((s: Record<string, unknown>) => {
    station = structuredClone(s)
    return Promise.resolve(null)
  })
})
afterEach(() => {
  cleanup()
  localStorage.removeItem('nexus.profiles')
  vi.restoreAllMocks()
})

/** The form has loaded: the Station tab shows the station's callsign. */
const loaded = () => screen.findAllByDisplayValue('KD9TAW')

/** Everything on the page saved. */
async function save() {
  await saveAll()
  await waitFor(() => expect(api.get('setSettings')).toHaveBeenCalled())
}

describe('the decodes answer does not outlive the form', () => {
  const YESH = { takePart: true, showScores: true, consented: true, figures: true, notices: true, watchFields: ['JO'], sendHeard: true }
  const NEVER = { takePart: false, showScores: false, consented: false, figures: false, notices: true, watchFields: null }
  const osnSwitch = (name: string) => screen.getByRole('switch', { name })
  const heard = () => osnSwitch('Share what my radio decodes')
  const toApp = async () => {
    fireEvent.click(screen.getByRole('tab', { name: 'Spots and alerts' }))
    await screen.findByRole('switch', { name: 'Show scores' })
  }
  const openApp = async (osn: Settings['osn']) => {
    const r = openOn({ osn })
    await loaded()
    await toApp()
    return r
  }
  /** A no on the decodes switch, from a saved yes: at the station at once. */
  const sayNo = async () => {
    fireEvent.click(heard())
    expect(heard().getAttribute('aria-checked'), 'the no took').toBe('false')
    await waitFor(() => expect((station.osn as Settings['osn'])?.sendHeard).toBe(false))
  }
  /** The form reloaded from disk shows the decodes as saved there. */
  const reloadedTo = async (before: number, sendHeard: boolean) => {
    await waitFor(() => expect(api.get('getSettings').mock.calls.length).toBeGreaterThan(before))
    await waitFor(() => expect(heard().getAttribute('aria-checked')).toBe(String(sendHeard)))
  }
  /** Show scores off and on: the switch that re-applied an old answer to the new form. */
  const scoresOffAndOn = () => {
    fireEvent.click(osnSwitch('Show scores'))
    fireEvent.click(osnSwitch('Show scores'))
  }
  const restore = async (osn: Settings['osn']) => {
    api.get('importSettingsBundle').mockImplementation(() => {
      station = { ...station, osn: structuredClone(osn) }
      return Promise.resolve({ settings: station })
    })
    const before = api.get('getSettings').mock.calls.length
    fireEvent.click(screen.getByRole('tab', { name: 'Nexus itself' }))
    await waitFor(() => expect(document.querySelector('input[type="file"][accept*="json"]')).not.toBeNull())
    const input = document.querySelector('input[type="file"][accept*="json"]') as HTMLInputElement
    const file = new File(['{}'], 'b.json', { type: 'application/json' })
    fireEvent.change(input, { target: { files: [file] } })
    await toApp()
    await reloadedTo(before, !!osn?.sendHeard && !!osn?.takePart)
  }
  const reset = async () => {
    api.get('resetSettings').mockImplementation(() => {
      station = { ...station, osn: structuredClone(NEVER) }
      return Promise.resolve({})
    })
    const before = api.get('getSettings').mock.calls.length
    fireEvent.click(screen.getByRole('tab', { name: 'Nexus itself' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Reset all settings…' }))
    await waitFor(() => expect(api.get('getSettings').mock.calls.length).toBeGreaterThan(before))
    await toApp()
    await waitFor(() => expect(screen.queryByRole('switch', { name: 'Share what my radio decodes' })).toBeNull())
  }

  for (const giveNo of [false, true]) {
    it(`restore of a saved yes: Show scores off and on keeps the restored yes (${giveNo ? 'after a no in the old form' : 'CONTROL'})`, async () => {
      await openApp(YESH)
      if (giveNo) await sayNo()
      await restore(YESH)
      scoresOffAndOn()
      expect(heard().getAttribute('aria-checked'), 'a no from the replaced form acted on the restored one').toBe('true')
    })
  }

  for (const giveYes of [false, true]) {
    it(`reset to defaults, then Show scores first and Save (${giveYes ? 'after a yes in the old form' : 'CONTROL'})`, async () => {
      await openApp(NEVER)
      if (giveYes) {
        fireEvent.click(osnSwitch('Share how my calls end'))
        fireEvent.click(heard())
        fireEvent.click(heard())
        expect(heard().getAttribute('aria-checked'), 'the yes took').toBe('true')
      }
      await reset()
      fireEvent.click(osnSwitch('Show scores'))
      await save()
      expect((station.osn as Settings['osn'])?.sendHeard, 'a yes from the reset form was stored').not.toBe(true)
      // What it would do later: turning outcomes on drew the decodes ticked, and the next Save sent them.
      fireEvent.click(osnSwitch('Share how my calls end'))
      expect(heard().getAttribute('aria-checked'), 'later outcomes-on finds decodes ticked').toBe('false')
    })
  }

  for (const giveNo of [false, true]) {
    it(`the active radio changes under Settings: the reloaded yes survives Show scores off and on (${giveNo ? 'after a no in the old form' : 'CONTROL'})`, async () => {
      const { rerender } = await openApp(YESH)
      if (giveNo) await sayNo()
      // Elsewhere (the launch picker, the header) the station moves to the other radio; Settings follows it.
      station = { ...station, ...IC7300, activeRadio: 1, osn: structuredClone(YESH) }
      const before = api.get('getSettings').mock.calls.length
      rerender(panel(1))
      await reloadedTo(before, true)
      scoresOffAndOn()
      expect(heard().getAttribute('aria-checked'), 'a no from the replaced form acted on the reloaded one').toBe('true')
    })
  }

  for (const giveNo of [false, true]) {
    it(`Make active: the reloaded yes survives Show scores off and on (${giveNo ? 'after a no in the old form' : 'CONTROL'})`, async () => {
      await openApp(YESH)
      if (giveNo) await sayNo()
      api.get('setActiveRadio').mockImplementation(() => {
        station = { ...station, ...IC7300, activeRadio: 1, osn: structuredClone(YESH) }
        return Promise.resolve(structuredClone(station))
      })
      fireEvent.click(screen.getByRole('tab', { name: 'Radio' }))
      const before = api.get('getSettings').mock.calls.length
      fireEvent.click(await screen.findByRole('button', { name: 'Make active' }))
      await waitFor(() => expect(api.get('setActiveRadio')).toHaveBeenCalledWith(1))
      await waitFor(() => expect(api.get('getSettings').mock.calls.length).toBeGreaterThan(before))
      await toApp()
      await reloadedTo(before, true)
      scoresOffAndOn()
      expect(heard().getAttribute('aria-checked'), 'a no from the replaced form acted on the reloaded one').toBe('true')
    })
  }

  // Load profile. A profile never imports the network's table, so the loaded form's is the station's as on disk
  // (an unsaved edit to it is dropped): a wholesale reload of that table like the ones above.
  const loadProfile = async () => {
    fireEvent.click(screen.getByRole('tab', { name: 'Radio' }))
    const sel = (await screen.findByRole('option', { name: 'Home' })).closest('select') as HTMLSelectElement
    fireEvent.change(sel, { target: { value: 'Home' } })
    const before = api.get('getSettings').mock.calls.length
    fireEvent.click(screen.getByRole('button', { name: 'Load' }))
    await waitFor(() => expect(api.get('getSettings').mock.calls.length).toBeGreaterThan(before))
    await waitFor(() => expect(api.get('setSettings')).toHaveBeenCalled())
    await toApp()
  }
  const seedProfile = () =>
    localStorage.setItem('nexus.profiles', JSON.stringify([{ name: 'Home', settings: { ...defaultSettings, osn: YESH } }]))

  for (const giveYes of [false, true]) {
    it(`Load profile, then Show scores and Save: no yes is stored (${giveYes ? 'after a yes in the old form' : 'CONTROL'})`, async () => {
      seedProfile()
      await openApp(NEVER)
      if (giveYes) {
        fireEvent.click(osnSwitch('Share how my calls end'))
        fireEvent.click(heard())
        fireEvent.click(heard())
        expect(heard().getAttribute('aria-checked'), 'the yes took').toBe('true')
      }
      await loadProfile()
      expect(screen.queryByRole('switch', { name: 'Share what my radio decodes' }), 'form osn back to disk (outcomes off)').toBeNull()
      fireEvent.click(osnSwitch('Show scores'))
      await save()
      expect.soft((station.osn as Settings['osn'])?.sendHeard, 'a yes from before the profile load was stored').not.toBe(true)
      fireEvent.click(osnSwitch('Share how my calls end'))
      expect.soft(heard().getAttribute('aria-checked'), 'later outcomes-on finds decodes ticked').toBe('false')
    })
  }

  for (const giveNo of [false, true]) {
    it(`Load profile: the loaded yes survives Show scores off and on (${giveNo ? 'after a no in the old form' : 'CONTROL'})`, async () => {
      seedProfile()
      await openApp(YESH)
      if (giveNo) await sayNo()
      // Said yes to again elsewhere: what the profile load reads.
      station = { ...station, osn: structuredClone(YESH) }
      await loadProfile()
      expect(heard().getAttribute('aria-checked'), 'form osn back to disk yes').toBe('true')
      scoresOffAndOn()
      expect(heard().getAttribute('aria-checked'), 'a no from before the profile load acted on the loaded form').toBe('true')
    })
  }

  it('Load profile the moment after a no: the no stays', async () => {
    seedProfile()
    await openApp(YESH)
    fireEvent.click(heard())
    await loadProfile()
    await waitFor(() => expect(heard().getAttribute('aria-checked')).toBe('false'))
    expect((station.osn as Settings['osn'])?.sendHeard).toBe(false)
  })
})
