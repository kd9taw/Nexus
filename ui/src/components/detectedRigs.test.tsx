// @vitest-environment jsdom
//
// WHAT THE OPERATOR READS ABOUT A DETECTED USB DEVICE, in the Setup wizard and in Settings.
//
// The lists are the Rust suite's own (crates/tempo-audio/tests/fixtures/usb-lists.json): it proves
// that a list of USB devices gives `rows`, and this file proves that those rows read as `says`, on
// BOTH screens. So each radio is followed from what the system reports to the sentence.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, cleanup, waitFor, fireEvent, screen, within } from '@testing-library/react'
import type { DetectedRig } from '../types'
import defaultSettings from './__fixtures__/defaultSettings.json'
import type { FeaturesApi } from '../useFeatures'
import { SetupWizard } from './SetupWizard'
import { SettingsPanel } from './SettingsPanel'

vi.setConfig({ testTimeout: 60_000 })

interface Row {
  port: string
  model?: number
  device?: string
  interface?: string
  looksLike?: string[]
  cat?: boolean
  pair?: string
  keys?: boolean
  unknown?: boolean
}
interface Case {
  id: string
  system: string
  ports: { name: string; product: string }[]
  rows: Row[]
  says: string[]
}
const CASES: Case[] = JSON.parse(
  readFileSync(join(__dirname, '../../../crates/tempo-audio/tests/fixtures/usb-lists.json'), 'utf8'),
)

/** The name Nexus' own list gives a model: read from the sentence's first half. */
const rig = (c: Case, r: Row, i: number): DetectedRig => ({
  portName: r.port,
  vid: 0,
  pid: 0,
  product: c.ports[i].product,
  manufacturer: '',
  suggestedModel: r.model ?? null,
  suggestedModelName: r.model == null ? null : c.says.find((s) => s.includes(r.port))!.split(' | ')[0],
  chip: 'CHIP',
  driverNote: null,
  driverUrl: null,
  driverBundled: true,
  suggestedAudio: null,
  suggestedAudioOut: null,
  interfaceName: r.interface ?? null,
  interfacePttMethod: r.interface ? 'rts' : null,
  interfaceSharesCatPort: null,
  interfaceNote: null,
  civSide: r.cat ?? null,
  pairPort: r.pair ?? null,
  secondKeys: r.keys ?? false,
  knownRadio: null,
  deviceName: r.device ?? null,
  looksLike: r.looksLike ?? [],
  purposeUnknown: r.unknown ?? false,
  usbReport: `USB facts ${i + 1}`,
})

const api = vi.hoisted(() => {
  const spies: Record<string, ReturnType<typeof vi.fn>> = {}
  const get = (name: string) => {
    if (!spies[name]) spies[name] = vi.fn(() => Promise.resolve(null))
    return spies[name]
  }
  return { get }
})
vi.mock('../api', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  const mod: Record<string, unknown> = {}
  for (const name of Object.keys(actual))
    mod[name] = typeof actual[name] === 'function' ? api.get(name) : actual[name]
  return mod
})

let found: DetectedRig[] = []
const RADIO = {
  id: 0, name: 'Radio 1', enabled: true, serialPort: '', baud: 38400, rigModel: 0, rigModelName: '', rigConn: 'serial',
  rigAddr: '', audioIn: '', audioOut: '', pttMethod: 'vox', pttSerialPort: '', bands: [],
}
const station = { ...defaultSettings, ...RADIO, mycall: 'N0CALL', mygrid: 'EN52', activeRadio: 0, radios: [RADIO] }

beforeEach(() => {
  found = []
  for (const name of ['getRigModels', 'getAllRigModels', 'getSerialPortsDetailed', 'getBandPlan', 'getCredentialsStatus', 'discoverFlex'])
    api.get(name).mockImplementation(async () => [])
  api.get('getSettings').mockImplementation(async () => structuredClone(station))
  api.get('getAudioDevices').mockImplementation(async () => ({ input: [], output: [] }))
  api.get('tciProbe').mockImplementation(async () => ({ host: '', resolved: true, tried: [], found: null }))
  api.get('detectRigs').mockImplementation(async () => found)
  for (const name of ['probeCatPorts', 'testCat', 'setSettings', 'updateRadioProfile']) api.get(name).mockClear()
  onApply.mockClear()
  onTestCat.mockClear()
})
afterEach(() => cleanup())

const onApply = vi.fn()
const onTestCat = vi.fn(async (_draft: unknown) => ({ ok: true, detail: 'the radio answered' }))
const onProveTx = vi.fn()

const flat = (el: Element) => (el.textContent ?? '').replace(/\s+/g, ' ').trim()

/** Opens the screen on its detect list; the answer scans again and gives the rows on screen. */
async function openWizard(on: Record<string, unknown> = {}) {
  render(
    <SetupWizard
      settings={structuredClone({ ...station, ...on }) as never}
      onApply={onApply}
      onTestCat={onTestCat as never}
      onProveTx={onProveTx}
      onSkip={vi.fn()}
    />,
  )
  fireEvent.click(screen.getByRole('button', { name: /Next/ })) // → rig step
  return () => scan(/Detect my radio/, '.wizard-detect-row')
}
async function openSettings(on: Record<string, unknown> = {}) {
  const held = { ...station, ...on, radios: [{ ...RADIO, ...on }] }
  api.get('getSettings').mockImplementation(async () => structuredClone(held))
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
  fireEvent.click(await screen.findByRole('tab', { name: 'Radio' }))
  await screen.findByText('Connection')
  return () => scan(/Detect my radio/, '.rig-detect')
}
async function scan(button: RegExp, rows: string): Promise<HTMLElement[]> {
  const action = await screen.findByRole('button', { name: button })
  await waitFor(() => expect((action as HTMLButtonElement).disabled).toBe(false))
  const before = api.get('detectRigs').mock.calls.length
  fireEvent.click(action)
  await waitFor(() => {
    expect(api.get('detectRigs').mock.calls.length).toBe(before + 1)
    expect((action as HTMLButtonElement).disabled).toBe(false)
  })
  return [...document.querySelectorAll<HTMLElement>(rows)]
}

const list = (id: string, system = 'Windows') => {
  const c = CASES.find((x) => x.id.startsWith(id) && x.system === system)!
  found = c.rows.map((r, i) => rig(c, r, i))
  return c
}

describe('a detected USB device, as the operator reads it', () => {
  for (const [name, open] of [
    ['the Setup wizard', openWizard],
    ['Settings', openSettings],
  ] as const) {
    it(`${name}: every list of USB devices reads as the sentences written beside it`, async () => {
      expect(CASES.length).toBeGreaterThan(20)
      const rows = await open()
      for (const c of CASES) {
        found = c.rows.map((r, i) => rig(c, r, i))
        const got = (await rows()).map(flat)
        expect(got, `${c.id} on ${c.system}`).toHaveLength(c.says.length)
        for (const says of c.says) {
          const [who, where] = says.split(' | ')
          const [port, side] = where.split(' · ')
          expect(
            got.filter((g) => g.startsWith(who) && g.includes(port) && (!side || g.includes(side))),
            `${c.id} on ${c.system}: ${says}\n${got.join('\n')}`,
          ).toHaveLength(1)
        }
      }
    })

    it(`${name}: a second port is shown and cannot be chosen for CAT`, async () => {
      list('only the second port')
      const [row] = await (await open())()
      expect(flat(row)).toContain('second port, not for CAT')
      expect(row.tagName).not.toBe('BUTTON')
      expect(within(row).queryByRole('button')).toBeNull()
    })

    it(`${name}: a radio already set up has its own name`, async () => {
      list('FTDX10')
      found = found.map((r) => (r.civSide ? { ...r, knownRadio: 'Shack rig' } : r))
      const got = await (await open())()
      expect(got).toHaveLength(1)
      expect(flat(got[0])).toContain('Your Shack rig')
      expect(flat(got[0])).toContain('COM5 is CAT, COM6 is keying')
      expect(flat(got[0])).not.toContain('Other makers')
    })

    it(`${name}: the copy button copies the USB facts of every port, and says what it copies`, async () => {
      list('FTDX10')
      const writeText = vi.fn(async () => {})
      vi.stubGlobal('navigator', Object.assign(Object.create(navigator), { clipboard: { writeText } }))
      try {
        await (await open())()
        expect(screen.getByText(/Not the serial number, your callsign or any port or file path/)).toBeTruthy()
        fireEvent.click(screen.getByRole('button', { name: 'Copy USB details' }))
        await screen.findByText('USB details copied.')
        expect(writeText).toHaveBeenCalledWith('USB facts 1\nUSB facts 2')
      } finally {
        vi.unstubAllGlobals()
      }
    })
  }

  it('looking at the list tries no port and changes nothing', async () => {
    list('FTDX10')
    await (await openSettings())()
    cleanup()
    await (await openWizard())()
    expect(api.get('probeCatPorts')).not.toHaveBeenCalled()
  })
})

// A ROW WHOSE MODEL USB DOES NOT TELL. The click fills in its port and asks for the model. It never
// starts Auto-test, which opens every USB port, a radio's keying port too.
const BARE = 'a bare CP2102 cable'
const MODELS = [[3073, 'Icom IC-7300'], [1042, 'Yaesu FTDX10'], [1035, 'Yaesu FT-991']]
const HELD = { serialPort: 'COM9', baud: 115200, rigModel: 3073, rigModelName: 'Icom IC-7300', pttMethod: 'cat' }

describe('a click on a radio whose model is not known', () => {
  beforeEach(() => {
    api.get('getRigModels').mockImplementation(async () => MODELS)
  })
  const testCat = () => screen.getByRole('button', { name: /Test CAT/ }) as HTMLButtonElement
  const draft = async () => {
    fireEvent.click(testCat())
    await waitFor(() => expect(onTestCat).toHaveBeenCalledTimes(1))
    return onTestCat.mock.calls[0][0] as Record<string, unknown>
  }
  const rate = () => (screen.getByRole('combobox', { name: /^Baud/ }) as HTMLSelectElement).value
  const port = () => (document.querySelector('input[list="serial-port-list"]') as HTMLInputElement).value

  const SCREENS = [
    {
      name: 'the Setup wizard',
      open: openWizard,
      click: (row: HTMLElement) => fireEvent.click(row),
      models: () => screen.getByLabelText(/Which radio is this/) as HTMLSelectElement,
      says: /Pick your model, then press ⚡ Test CAT\./,
    },
    {
      name: 'Settings',
      open: openSettings,
      click: (row: HTMLElement) => fireEvent.click(within(row).getByRole('button', { name: 'Use this' })),
      models: () => screen.getByRole('combobox', { name: 'Rig Model' }) as HTMLSelectElement,
      says: /Pick your model, then press Apply and test\./,
    },
  ]
  for (const s of SCREENS) {
    for (const [what, id] of [['a two-port Yaesu', 'FTDX10'], ['a bare cable', BARE]] as const) {
      it(`${s.name}: ${what}: the port, the one sentence, and nothing opened`, async () => {
        list(id)
        const [row] = await (await s.open())()
        s.click(row)
        expect((await screen.findAllByText(s.says)).length).toBeGreaterThan(0)
        expect(api.get('probeCatPorts')).not.toHaveBeenCalled()
        expect(api.get('testCat')).not.toHaveBeenCalled()
        expect(api.get('setSettings')).not.toHaveBeenCalled()
        expect(onTestCat).not.toHaveBeenCalled()
        // No test without a model, and the keyboard is on the list that asks for it.
        expect(testCat().disabled).toBe(true)
        expect(document.activeElement).toBe(s.models())
        // A pick lets the test go, and the sentence goes with it.
        await waitFor(() => expect(within(s.models()).getByText(/FTDX10/)).toBeTruthy())
        fireEvent.change(s.models(), { target: { value: '1042' } })
        expect(testCat().disabled).toBe(false)
        expect(screen.queryByText(s.says)).toBeNull()
        // Auto-test is still there, as a button of its own.
        fireEvent.click(screen.getByRole('button', { name: /Auto-test/ }))
        await waitFor(() => expect(api.get('probeCatPorts')).toHaveBeenCalledTimes(1))
      })
    }
  }

  it('the Setup wizard: the model and speed of the radio set up on another port go, on this page only', async () => {
    list('FTDX10')
    const [row] = await (await openWizard(HELD))()
    fireEvent.click(row)
    expect(screen.getByText(/Selected: radio on COM5 @ 38400 baud/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Prove TX/ }), 'it would save a radio with no model and key it').toBeNull()
    expect(onApply).not.toHaveBeenCalled()
    await waitFor(() => expect(within(SCREENS[0].models()).getByText(/FTDX10/)).toBeTruthy())
    fireEvent.change(SCREENS[0].models(), { target: { value: '1042' } })
    expect(screen.getByRole('button', { name: /Prove TX/ }), 'CONTROL: offered again').toBeTruthy()
    expect(await draft()).toMatchObject({ serialPort: 'COM5', rigModel: 1042, baud: 38400 })
  })

  it('Settings: the same, and Discard returns the radio as it was', async () => {
    list('FTDX10')
    const [row] = await (await openSettings(HELD))()
    expect([port(), SCREENS[1].models().value, rate()], 'precondition').toEqual(['COM9', '3073', '115200'])
    SCREENS[1].click(row)
    expect([port(), SCREENS[1].models().value, rate()]).toEqual(['COM5', '0', '38400'])
    // Narrowed to the maker it looks like.
    expect([...SCREENS[1].models().options].map((o) => o.value)).toEqual(['0', '1042', '1035'])
    expect(api.get('setSettings')).not.toHaveBeenCalled()
    expect(api.get('updateRadioProfile')).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }))
    expect([port(), SCREENS[1].models().value, rate()]).toEqual(['COM9', '3073', '115200'])
  })

  it('Settings: a radio reached over the network is changed to the serial port that was clicked', async () => {
    list('FTDX10')
    const [row] = await (await openSettings({ ...HELD, serialPort: '', rigConn: 'network', rigAddr: '127.0.0.1:5002', rigModel: 2036 }))()
    SCREENS[1].click(row)
    expect([port(), SCREENS[1].models().value]).toEqual(['COM5', '0'])
  })

  it('a second click on the same row keeps the model picked since the first', async () => {
    list('FTDX10')
    for (const s of SCREENS) {
      const [row] = await (await s.open())()
      s.click(row)
      await waitFor(() => expect(within(s.models()).getByText(/FTDX10/)).toBeTruthy())
      fireEvent.change(s.models(), { target: { value: '1042' } })
      s.click(row)
      expect(s.models().value, s.name).toBe('1042')
      expect(testCat().disabled, s.name).toBe(false)
      cleanup()
    }
  })

  it('Settings: Test CAT after the pick saves the chosen port and searches no other', async () => {
    list('FTDX10')
    api.get('testCat').mockImplementation(async () => ({ ok: true, detail: 'the radio answered' }))
    const [row] = await (await openSettings(HELD))()
    SCREENS[1].click(row)
    fireEvent.change(SCREENS[1].models(), { target: { value: '1042' } })
    fireEvent.click(testCat())
    await waitFor(() => expect(api.get('testCat')).toHaveBeenCalledTimes(1))
    const sent = [...api.get('setSettings').mock.calls, ...api.get('updateRadioProfile').mock.calls].map((c) => JSON.stringify(c))
    expect(sent.length).toBeGreaterThan(0)
    expect(sent.join()).toContain('"serialPort":"COM5"')
    expect(api.get('probeCatPorts')).not.toHaveBeenCalled()
  })
})
