// @vitest-environment jsdom
//
// A NO ON "SHARE WHAT MY RADIO DECODES" IN SETTINGS, SAVED, IS THE ANSWER (an operator ruling; shell/osnRule.ts):
// the save marks the decodes page as answered, so it is never shown afterwards, in that launch or a later one. A no
// that is not saved is none, and a switch that stood off by itself and was never pressed is none either: that
// operator is still asked once. What the shell makes of the mark is AppShell.osnHeard.test.tsx's.
// The same rule holds for a no to the band figures ("Stop using the band figures"), saved: it answers the band
// figures page (an operator ruling; AppShell.osnFigures.test.tsx has the shell's half).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react'
import { SettingsPanel } from './SettingsPanel'
import { readOsnFiguresSeen, readOsnHeardSeen } from '../shell/osnRule'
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
/** The mark as it stands when the panel says it saved: the shell reads it right after. */
const markedAtSave: boolean[] = []
const figuresMarkedAtSave: boolean[] = []
const onSaved = () => {
  markedAtSave.push(readOsnHeardSeen())
  figuresMarkedAtSave.push(readOsnFiguresSeen())
}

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
    onSaved={onSaved}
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
  localStorage.clear()
  markedAtSave.length = 0
  figuresMarkedAtSave.length = 0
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
  vi.restoreAllMocks()
})

/** The form has loaded: the Station tab shows the station's callsign. */
const loaded = () => screen.findAllByDisplayValue('KD9TAW')

/** The footer Save (`type="submit"`) — other sections carry their own "Save …" buttons. */
async function save() {
  const writes = api.get('setSettings').mock.calls.length
  fireEvent.click(
    screen.getAllByRole('button', { name: 'Save' }).find((b) => (b as HTMLButtonElement).type === 'submit')!,
  )
  await waitFor(() => expect(api.get('setSettings').mock.calls.length).toBe(writes + 1))
}

describe('a no on the decodes switch, saved, is the answer', () => {
  const NEVER = { takePart: false, showScores: false, consented: false, figures: false, notices: true, watchFields: null }
  const CALLS = { ...NEVER, takePart: true, consented: true }
  const osnSwitch = (name: string) => screen.getByRole('switch', { name })
  const press = (name: string) => fireEvent.click(osnSwitch(name))
  const CALLS_SWITCH = 'Share how my calls end'
  const HEARD = 'Share what my radio decodes'
  const openApp = async (osn: Settings['osn']) => {
    const r = openOn({ osn })
    await loaded()
    fireEvent.click(screen.getByRole('tab', { name: 'Spots and alerts' }))
    await screen.findByRole('switch', { name: 'Show scores' })
    return r
  }
  const saved = async () => {
    await save()
    await waitFor(() => expect(markedAtSave.length).toBeGreaterThan(0))
  }
  const sendHeard = () => (station.osn as Settings['osn'])?.sendHeard === true

  it('taking part for the first time with the decodes turned off: marked by the time the save is told, and nothing sent', async () => {
    await openApp(NEVER)
    press(CALLS_SWITCH)
    press(HEARD)
    expect(readOsnHeardSeen(), 'not before the save').toBe(false)
    await saved()
    expect(sendHeard()).toBe(false)
    expect(markedAtSave).toEqual([true])
  })
  it('already sharing calls, the switch turned on and off again', async () => {
    await openApp(CALLS)
    press(HEARD)
    press(HEARD)
    await saved()
    expect(sendHeard()).toBe(false)
    expect(readOsnHeardSeen()).toBe(true)
  })
  it('a no given and not saved is no answer', async () => {
    const { unmount } = await openApp(NEVER)
    press(CALLS_SWITCH)
    press(HEARD)
    unmount()
    expect(readOsnHeardSeen()).toBe(false)
  })
  it('a save that fails is no answer', async () => {
    await openApp(NEVER)
    press(CALLS_SWITCH)
    press(HEARD)
    api.get('setSettings').mockImplementation(() => Promise.reject('refused'))
    await save()
    await screen.findByText('refused')
    expect(readOsnHeardSeen()).toBe(false)
  })
  it('a switch never pressed is no answer: one who had none in front of them is still asked', async () => {
    // "Show scores" already on, then the calls: the decodes switch appears, off by itself.
    await openApp({ ...NEVER, showScores: true, consented: true })
    press(CALLS_SWITCH)
    expect(osnSwitch(HEARD).getAttribute('aria-checked')).toBe('false')
    await saved()
    expect((station.osn as Settings['osn'])?.takePart).toBe(true)
    expect(readOsnHeardSeen()).toBe(false)
  })
  it('a yes is marked by the shell once it is saved, not here', async () => {
    await openApp(CALLS)
    press(HEARD)
    await saved()
    expect(sendHeard()).toBe(true)
    expect(readOsnHeardSeen()).toBe(false)
  })
})

describe('a no to the band figures, saved, is the answer', () => {
  const NEVER = { takePart: false, showScores: false, consented: false, figures: false, notices: true, watchFields: null }
  const SCORES = { ...NEVER, showScores: true, consented: true }
  const press = (name: string) => fireEvent.click(screen.getByRole('switch', { name }))
  const STOP = 'Stop using the band figures'
  const USE = 'Use the band figures'
  const button = (name: string) => fireEvent.click(screen.getByRole('button', { name }), { detail: 1 })
  const openApp = async (osn: Settings['osn']) => {
    const r = openOn({ osn })
    await loaded()
    fireEvent.click(screen.getByRole('tab', { name: 'Spots and alerts' }))
    await screen.findByRole('switch', { name: 'Show scores' })
    return r
  }
  const saved = async () => {
    await save()
    await waitFor(() => expect(figuresMarkedAtSave.length).toBeGreaterThan(0))
  }
  const figures = () => (station.osn as Settings['osn'])?.figures === true

  it('taking part for the first time with the figures stopped: marked by the time the save is told, and not in use', async () => {
    await openApp(NEVER)
    press('Share how my calls end')
    button(STOP)
    expect(readOsnFiguresSeen(), 'not before the save').toBe(false)
    await saved()
    expect(figures()).toBe(false)
    expect(figuresMarkedAtSave).toEqual([true])
  })
  it('in use, stopped', async () => {
    await openApp({ ...SCORES, figures: true })
    button(STOP)
    await saved()
    expect(figures()).toBe(false)
    expect(readOsnFiguresSeen()).toBe(true)
  })
  it('a no given and not saved is no answer', async () => {
    const { unmount } = await openApp(NEVER)
    press('Share how my calls end')
    button(STOP)
    unmount()
    expect(readOsnFiguresSeen()).toBe(false)
  })
  it('a save that fails is no answer', async () => {
    await openApp(NEVER)
    press('Share how my calls end')
    button(STOP)
    api.get('setSettings').mockImplementation(() => Promise.reject('refused'))
    await save()
    await screen.findByText('refused')
    expect(readOsnFiguresSeen()).toBe(false)
  })
  it('never pressed is no answer: the figures off beside "Show scores", or ended by both switches off', async () => {
    await openApp(SCORES)
    press('Share how my calls end')
    await saved()
    expect(readOsnFiguresSeen(), 'off by themselves').toBe(false)
    press('Share how my calls end')
    press('Show scores')
    await save()
    expect(readOsnFiguresSeen(), 'both switches off').toBe(false)
  })
  it('a yes is marked by the shell once they are in use, not here', async () => {
    await openApp(SCORES)
    button(USE)
    await saved()
    expect(figures()).toBe(true)
    expect(readOsnFiguresSeen()).toBe(false)
  })
})
