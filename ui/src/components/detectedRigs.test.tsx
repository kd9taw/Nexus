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
import { act, render, renderHook, cleanup, waitFor, fireEvent, screen, within } from '@testing-library/react'
import type { DetectedRig } from '../types'
import { useLateSoundCard } from './detectedRigs'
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
  const held = { ...station, radios: [{ ...RADIO, ...on }], ...on }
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

// SENT HERE BY THE MESSAGE a radio plugged in raises (usePlugInMessage), and a list that renews itself.
describe('a radio plugged in', () => {
  let plugged: () => void = () => {}
  beforeEach(() => {
    vi.stubGlobal('__TAURI__', { event: { listen: async (_: string, fn: () => void) => ((plugged = fn), () => {}) } })
  })
  afterEach(() => vi.unstubAllGlobals())

  it('Set it up opens the Setup wizard on the rig step with that device filled in', async () => {
    list('FTDX10')
    const cat = found.find((r) => r.civSide)!.portName
    render(
      <SetupWizard settings={structuredClone(station) as never} onApply={onApply} onTestCat={onTestCat as never} onProveTx={onProveTx} onSkip={vi.fn()} plugIn={{ port: cat }} />,
    )
    const row = await waitFor(() => document.querySelector('.wizard-detect-row.sel') ?? expect.fail('no row is taken'))
    expect(flat(row)).toContain(cat)
    for (const f of [onApply, onTestCat, api.get('probeCatPorts')]) expect(f).not.toHaveBeenCalled()
  })

  for (const [name, open, rows] of [
    ['the Setup wizard', openWizard, '.wizard-detect-row'],
    ['Settings', openSettings, '.rig-detect'],
  ] as const) {
    it(`${name}: the open list renews itself`, async () => {
      await open()
      await waitFor(() => expect(document.querySelectorAll(rows)).toHaveLength(0))
      list('FTDX10')
      plugged()
      await waitFor(() => expect(document.querySelectorAll(rows)).toHaveLength(1))
    })
  }

  it('Settings lists the devices Nexus does not ask about, and Ask again takes one back', async () => {
    let quiet = [{ row: 1, name: 'Yaesu', port: 'COM5' }, { row: 2, name: '', port: 'COM9' }]
    api.get('quietUsbDevices').mockImplementation(async () => quiet)
    api.get('askAgainAboutUsbDevice').mockImplementation(async (row: number) => (quiet = quiet.filter((q) => q.row !== row)))
    try {
      await openSettings()
      const group = await screen.findByRole('group', { name: /does not ask about/ })
      expect(within(group).getAllByRole('listitem').map(flat)).toEqual(['Yaesu on COM5Ask again', 'serial cable on COM9Ask again'])
      fireEvent.click(within(group).getByRole('button', { name: 'Ask again about Yaesu on COM5' }))
      await waitFor(() => expect(within(group).getAllByRole('listitem')).toHaveLength(1))
      fireEvent.click(within(group).getByRole('button', { name: /Ask again/ }))
      await waitFor(() => expect(screen.queryByRole('group', { name: /does not ask about/ })).toBeNull())
    } finally {
      api.get('quietUsbDevices').mockImplementation(async () => null)
    }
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

// WHAT KEYS THE RADIO that a click brings in. The radio set up before may have keyed by a line on a
// port of its own, and the test and every transmission would then open that port and key that radio.
const OLD = { serialPort: 'COM9', baud: 115200, rigModel: 3073, rigModelName: 'Icom IC-7300' }
const STARTS: [name: string, on: Record<string, unknown>, before: string | null][] = [
  ['nothing set up yet', {}, 'VOX (no keying)'],
  ['a radio keyed by RTS on COM12', { ...OLD, pttMethod: 'rts', pttSerialPort: 'COM12' }, 'Serial RTS'],
  ['a radio keyed by RTS on its own CAT port', { ...OLD, pttMethod: 'rts', pttSerialPort: '' }, 'Serial RTS'],
  ['a radio keyed by DTR on COM12', { ...OLD, pttMethod: 'dtr', pttSerialPort: 'COM12' }, 'Serial DTR'],
  ['a radio keyed over CAT', { ...OLD, pttMethod: 'cat', pttSerialPort: '' }, null],
  ['a radio keyed over CAT, COM12 left in the box', { ...OLD, pttMethod: 'cat', pttSerialPort: 'COM12' }, null],
  ['a radio on VOX', { ...OLD, pttMethod: 'vox', pttSerialPort: '' }, 'VOX (no keying)'],
  ['a radio without CAT, keyed by RTS on COM12', { pttMethod: 'rts', pttSerialPort: 'COM12' }, 'Serial RTS'],
  ['a radio without CAT, keyed by DTR on COM12', { pttMethod: 'dtr', pttSerialPort: 'COM12' }, 'Serial DTR'],
]
/** The serial ports a radio with these settings has opened: its CAT port, and a keying line's own. */
const opened = (s: Record<string, unknown>) =>
  [...new Set([s.serialPort, s.pttMethod === 'rts' || s.pttMethod === 'dtr' ? s.pttSerialPort || s.serialPort : s.serialPort])]

describe('what keys the radio that a click brings in', () => {
  beforeEach(() => {
    api.get('getRigModels').mockImplementation(async () => [...MODELS, [3011, 'Icom IC-706MKIIG']])
    api.get('testCat').mockImplementation(async () => ({ ok: true, detail: 'the radio answered' }))
  })
  const NOW_CAT = /Keying now goes over CAT\. Before: /
  const testCat = () => screen.getByRole('button', { name: /Test CAT/ }) as HTMLButtonElement
  const nothingDone = () => {
    for (const name of ['probeCatPorts', 'testCat', 'setSettings', 'updateRadioProfile', 'setTune'])
      expect(api.get(name), name).not.toHaveBeenCalled()
    for (const f of [onTestCat, onApply, onProveTx]) expect(f).not.toHaveBeenCalled()
  }

  const SCREENS = {
    'the Setup wizard': {
      open: openWizard,
      click: (row: HTMLElement) => fireEvent.click(row),
      models: () => screen.getByLabelText(/Which radio is this/) as HTMLSelectElement,
      /** What is saved once Test CAT is pressed. */
      test: async (on: Record<string, unknown>) => {
        fireEvent.click(testCat())
        await waitFor(() => expect(onTestCat).toHaveBeenCalledTimes(1))
        return { ...station, ...on, ...(onTestCat.mock.calls[0][0] as object) } as Record<string, unknown>
      },
    },
    Settings: {
      open: openSettings,
      click: (row: HTMLElement) => fireEvent.click(within(row).getByRole('button', { name: 'Use this' })),
      models: () => screen.getByRole('combobox', { name: 'Rig Model' }) as HTMLSelectElement,
      test: async (on: Record<string, unknown>) => {
        let held: Record<string, unknown> = { ...station, ...on, radios: [{ ...RADIO, ...on }] }
        const keep = (o: object) => {
          held = { ...held, ...o }
        }
        api.get('getSettings').mockImplementation(async () => structuredClone(held))
        api.get('setSettings').mockImplementation(async (n: object) => keep(n))
        api.get('updateRadioProfile').mockImplementation(async (_id: number, p: object) => keep(p))
        fireEvent.click(testCat())
        await waitFor(() => expect(api.get('testCat')).toHaveBeenCalledTimes(1))
        return held
      },
    },
  }

  for (const [where, s] of Object.entries(SCREENS)) {
    const pick = async (model: string) => {
      await waitFor(() => expect(within(s.models()).getByText(/FTDX10/)).toBeTruthy())
      fireEvent.change(s.models(), { target: { value: model } })
    }
    for (const [name, on, before] of STARTS) {
      it(`${where}: after ${name}: CAT, and the clicked port is the only one opened`, async () => {
        list('FTDX10')
        const [row] = await (await s.open(on))()
        s.click(row)
        await pick('1042')
        // Said on the page before anything is saved, and only where it was something else.
        const said = screen.queryAllByText(NOW_CAT).map(flat)
        nothingDone()
        const saved = await s.test(on)
        expect({ port: saved.serialPort, model: saved.rigModel, ptt: saved.pttMethod, opened: opened(saved), said }).toEqual({
          port: 'COM5',
          model: 1042,
          ptt: 'cat',
          opened: ['COM5'],
          said: before ? [`Keying now goes over CAT. Before: ${before}.`] : [],
        })
      })
    }

    it(`${where}: a radio USB names takes the old radio's keying off as well`, async () => {
      list('IC-7300')
      const on = { ...OLD, rigModel: 1035, rigModelName: 'Yaesu FT-991', pttMethod: 'rts', pttSerialPort: 'COM12' }
      const [row] = await (await s.open(on))()
      s.click(row)
      expect(screen.getByText(NOW_CAT)).toBeTruthy()
      nothingDone()
      const saved = await s.test(on)
      expect([saved.rigModel, saved.pttMethod]).toEqual([3073, 'cat'])
      expect(opened(saved)).toEqual([found[0].portName])
    })

    it(`${where}: a radio USB names takes off the line of a radio without CAT`, async () => {
      list('IC-7300')
      const on = { pttMethod: 'rts', pttSerialPort: 'COM12' }
      const [row] = await (await s.open(on))()
      s.click(row)
      expect(screen.getAllByText(NOW_CAT).map(flat)).toEqual(['Keying now goes over CAT. Before: Serial RTS.'])
      nothingDone()
      const saved = await s.test(on)
      expect([saved.rigModel, saved.pttMethod]).toEqual([3073, 'cat'])
      expect(opened(saved)).toEqual([found[0].portName])
    })

    it(`${where}: CONTROL: with no CAT port saved, a line on the clicked port itself stays`, async () => {
      for (const line of ['COM5', '']) {
        list('FTDX10')
        const on = { pttMethod: 'rts', pttSerialPort: line }
        const [row] = await (await s.open(on))()
        s.click(row)
        await pick('1042')
        expect(screen.queryByText(NOW_CAT), line).toBeNull()
        const saved = await s.test(on)
        expect([saved.pttMethod, saved.pttSerialPort], line).toEqual(['rts', line])
        expect(opened(saved), line).toEqual(['COM5'])
        cleanup()
        onTestCat.mockClear()
        api.get('testCat').mockClear()
      }
    })

    it(`${where}: CONTROL: the radio already set up on that port keeps its own keying line`, async () => {
      list('FTDX10')
      const on = { ...OLD, serialPort: 'COM5', rigModel: 1042, rigModelName: 'Yaesu FTDX10', pttMethod: 'rts', pttSerialPort: 'COM6' }
      const [row] = await (await s.open(on))()
      s.click(row)
      expect(screen.queryByText(NOW_CAT)).toBeNull()
      const saved = await s.test(on)
      expect([saved.rigModel, saved.pttMethod, saved.pttSerialPort]).toEqual([1042, 'rts', 'COM6'])
    })
  }

  it('Settings: a radio USB names leaves the network connection of the radio before it', async () => {
    list('IC-7300')
    const on = { ...OLD, serialPort: '', rigConn: 'network', rigAddr: '127.0.0.1:5002', rigModel: 2036, pttMethod: 'cat' }
    const [row] = await (await openSettings(on))()
    SCREENS.Settings.click(row)
    const saved = await SCREENS.Settings.test(on)
    expect([saved.rigConn, saved.serialPort, saved.rigModel]).toEqual(['serial', found[0].portName, 3073])
  })

  it('Settings: a second click keeps the RTS picked since the first, and Discard brings the old keying back', async () => {
    list('FTDX10')
    const [row] = await (await openSettings({ ...OLD, pttMethod: 'dtr', pttSerialPort: 'COM12' }))()
    const ptt = () => screen.getByRole('combobox', { name: 'PTT Method' }) as HTMLSelectElement
    SCREENS.Settings.click(row)
    expect(ptt().value).toBe('cat')
    fireEvent.change(ptt(), { target: { value: 'rts' } })
    expect(screen.queryByText(NOW_CAT)).toBeNull()
    SCREENS.Settings.click(row)
    expect(ptt().value).toBe('rts')
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }))
    expect(ptt().value).toBe('dtr')
    expect((document.querySelector('[data-setting=pttSerialPort]') as HTMLInputElement).value).toBe('COM12')
    expect(screen.queryByText(NOW_CAT)).toBeNull()
  })

  it('Settings: a station keyed through a cable of its own is told, and can pick that line back', async () => {
    list('FTDX10')
    const on = { pttMethod: 'rts', pttSerialPort: 'COM12' }
    const [row] = await (await openSettings(on))()
    SCREENS.Settings.click(row)
    expect(screen.getByText('Keying now goes over CAT. Before: Serial RTS.')).toBeTruthy()
    await waitFor(() => expect(within(SCREENS.Settings.models()).getByText(/FTDX10/)).toBeTruthy())
    fireEvent.change(SCREENS.Settings.models(), { target: { value: '1042' } })
    fireEvent.change(screen.getByRole('combobox', { name: 'PTT Method' }), { target: { value: 'rts' } })
    expect(screen.queryByText(NOW_CAT)).toBeNull()
    SCREENS.Settings.click(row)
    const saved = await SCREENS.Settings.test(on)
    expect([saved.serialPort, saved.rigModel, saved.pttMethod, saved.pttSerialPort]).toEqual(['COM5', 1042, 'rts', 'COM12'])
  })

  it('the Setup wizard: a radio CAT cannot key asks how it is keyed, and never takes the old radio’s line', async () => {
    list('FTDX10')
    const [row] = await (await openWizard({ ...OLD, pttMethod: 'rts', pttSerialPort: 'COM12' }))()
    fireEvent.click(row)
    await waitFor(() => expect(within(SCREENS['the Setup wizard'].models()).getByText(/IC-706/)).toBeTruthy())
    fireEvent.change(SCREENS['the Setup wizard'].models(), { target: { value: '3011' } })
    const group = screen.getByRole('group', { name: 'How does your interface key the radio?' })
    const pressed = within(group).getAllByRole('button').filter((b) => b.getAttribute('aria-pressed') === 'true')
    expect(pressed.map(flat)).toEqual([])
    expect((screen.getByRole('button', { name: /Next/ }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('the Setup wizard: says what Finish does without a model, and hides the old radio’s answer', async () => {
    list('FTDX10')
    render(
      <SetupWizard
        settings={structuredClone({ ...station, ...HELD }) as never}
        radio={{ catOk: true, catDetail: '14.074 MHz', rxLevel: 0, txEnabled: false } as never}
        onApply={onApply}
        onTestCat={onTestCat as never}
        onProveTx={onProveTx}
        onSkip={vi.fn()}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: /Next/ }))
    const [row] = await scan(/Detect my radio/, '.wizard-detect-row')
    const health = () => flat(screen.getByRole('status', { name: 'Setup health' }))
    const WITHOUT = 'Without a model, Finish saves this port with no radio on it.'
    expect(health(), 'CONTROL: the radio in use answers').toContain('Rig responding')
    expect(screen.queryByText(WITHOUT)).toBeNull()
    fireEvent.click(row)
    expect(screen.getAllByText(WITHOUT)).toHaveLength(1)
    expect(health()).toContain('Rig untested')
    await waitFor(() => expect(within(SCREENS['the Setup wizard'].models()).getByText(/FTDX10/)).toBeTruthy())
    fireEvent.change(SCREENS['the Setup wizard'].models(), { target: { value: '1042' } })
    expect(screen.queryByText(WITHOUT)).toBeNull()
    expect(health(), 'still the old radio until this one is tested').toContain('Rig untested')
    fireEvent.click(testCat())
    await waitFor(() => expect(health()).toContain('Rig responding'))
  })

  it('Settings: a radio that is not in use: only its page changes, and the sentence names its button', async () => {
    list('FTDX10')
    const one = { ...RADIO, ...OLD, id: 0, name: 'Radio 1', pttMethod: 'rts', pttSerialPort: 'COM12' }
    const two = { ...RADIO, id: 1, name: 'Radio 2' }
    const held = { ...station, ...one, activeRadio: 0, radios: [one, two] }
    const rows = await openSettings(held)
    fireEvent.click(await screen.findByRole('button', { name: /Edit/ }))
    const [row] = await rows()
    SCREENS.Settings.click(row)
    expect(screen.getAllByText('Pick your model, then press Apply.').length).toBeGreaterThan(0)
    await waitFor(() => expect(within(SCREENS.Settings.models()).getByText(/FTDX10/)).toBeTruthy())
    fireEvent.change(SCREENS.Settings.models(), { target: { value: '1042' } })
    fireEvent.click(screen.getByRole('button', { name: 'Apply' }))
    await waitFor(() => expect(api.get('updateRadioProfile')).toHaveBeenCalled())
    for (const [id, p] of api.get('updateRadioProfile').mock.calls) {
      expect(id).toBe(1)
      expect(p).toMatchObject({ serialPort: 'COM5', rigModel: 1042, pttMethod: 'cat' })
    }
    for (const [n] of api.get('setSettings').mock.calls)
      expect((n as { radios?: unknown[] }).radios?.[0] ?? one).toMatchObject({ serialPort: 'COM9', pttMethod: 'rts', pttSerialPort: 'COM12' })
    expect(api.get('testCat'), 'the radio in use is not asked').not.toHaveBeenCalled()
  })
})

// ITS SOUND CARD. Which one it is, is told in Rust by where the card is plugged in (tempo-audio's
// sound_lists.rs); here, what the operator reads of it and what a click fills in.
describe('the sound card of a radio Nexus found', () => {
  const CARDS = {
    input: [{ name: 'plughw:CARD=CODEC,DEV=0', label: 'USB AUDIO CODEC' }, { name: 'Headset in', label: 'Headset in' }, { name: 'Box in', label: 'Box in' }],
    output: [{ name: 'Speakers (USB AUDIO CODEC)', label: 'Speakers (USB AUDIO CODEC)' }, { name: 'Headset out', label: 'Headset out' }, { name: 'Box out', label: 'Box out' }],
  }
  const ITS = { soundCard: 'found', suggestedAudio: CARDS.input[0].name, suggestedAudioOut: CARDS.output[0].name } as const
  const LIKELY = { soundCard: 'likely', suggestedAudio: 'Box in', suggestedAudioOut: 'Box out' } as const
  const radio = (over: Partial<DetectedRig>) => {
    list('IC-7300')
    found = [{ ...found[0], ...over }]
  }
  beforeEach(() => {
    api.get('getAudioDevices').mockImplementation(async () => CARDS)
    api.get('getRigModels').mockImplementation(async () => MODELS)
  })
  afterEach(() => vi.useRealTimers())

  const SCREENS = {
    'the Setup wizard': {
      open: openWizard,
      click: (row: HTMLElement) => fireEvent.click(row),
      pickers: ['Audio in', 'Audio out'],
    },
    Settings: {
      open: openSettings,
      click: (row: HTMLElement) => fireEvent.click(within(row).getByRole('button', { name: 'Use this' })),
      pickers: ['Input Device (RX)', 'Output Device (TX)'],
    },
  }
  for (const [where, s] of Object.entries(SCREENS)) {
    const picker = (i: number) =>
      screen.getAllByText(s.pickers[i]).map((e) => e.closest('label')?.querySelector('select')).find(Boolean) as HTMLSelectElement
    const picked = () => [picker(0).value, picker(1).value]

    it(`${where}: says which card is its own, that there is none, or that the system does not say`, async () => {
      const rows = await s.open()
      for (const [over, says] of [
        [ITS, 'Its sound card: USB AUDIO CODEC'],
        [LIKELY, "The only sound card here that looks like a radio's: Box in. Check that it is the right one."],
        [{ soundCard: 'missing' }, 'No sound card found on its USB connection. Choose your sound devices yourself.'],
        [{ soundCard: 'unclear' }, 'The system does not say which sound card belongs to it. Choose your sound devices yourself.'],
      ] as const) {
        radio(over)
        const [row] = await rows()
        await waitFor(() => expect(flat(row)).toContain(says))
      }
      // Its sound devices are picked already.
      radio({ soundCard: 'unclear', knownRadio: 'Shack rig' })
      expect(flat((await rows())[0])).not.toContain('sound')
    })

    it(`${where}: a click fills in its card, each side from its own list`, async () => {
      radio(ITS)
      const [row] = await (await s.open())()
      s.click(row)
      expect(picked()).toEqual([ITS.suggestedAudio, ITS.suggestedAudioOut])
    })

    it(`${where}: a click fills in the only card that looks like a radio's`, async () => {
      radio(LIKELY)
      const [row] = await (await s.open({ audioIn: 'Headset in', audioOut: 'Headset out' }))()
      s.click(row)
      expect(picked()).toEqual(['Box in', 'Box out'])
    })

    it(`${where}: a card without a way to transmit never puts its receive name there`, async () => {
      radio({ ...ITS, suggestedAudioOut: null })
      const [row] = await (await s.open({ audioOut: 'Headset out' }))()
      s.click(row)
      expect(picked()).toEqual([ITS.suggestedAudio, 'Headset out'])
    })

    it(`${where}: a card not known leaves the sound devices as they were`, async () => {
      for (const soundCard of ['missing', 'unclear'] as const) {
        radio({ soundCard })
        const [row] = await (await s.open({ audioIn: 'Headset in', audioOut: 'Headset out' }))()
        s.click(row)
        expect(picked(), soundCard).toEqual(['Headset in', 'Headset out'])
        cleanup()
      }
    })

    describe('a card that shows up later than the port', () => {
      const later = async (
        between: () => void = () => {},
        first: Partial<DetectedRig> = { soundCard: 'missing' },
        then: Partial<DetectedRig> = ITS,
      ) => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true })
        radio(first)
        const [row] = await (await s.open({ audioIn: 'Headset in', audioOut: 'Headset out' }))()
        s.click(row)
        between()
        radio(then)
        await act(async () => vi.advanceTimersByTime(3_100))
        await act(async () => {})
      }
      it(`${where}: is filled in when it comes, and the row says so`, async () => {
        await later()
        await waitFor(() => expect(picked()).toEqual([ITS.suggestedAudio, ITS.suggestedAudioOut]))
        expect(screen.getByText('Its sound card: USB AUDIO CODEC')).toBeTruthy()
        for (const name of ['probeCatPorts', 'testCat', 'setSettings', 'updateRadioProfile']) expect(api.get(name), name).not.toHaveBeenCalled()
      })
      it(`${where}: takes the place of the only card that looked like a radio's`, async () => {
        await later(() => expect(picked()).toEqual(['Box in', 'Box out']), LIKELY)
        await waitFor(() => expect(picked()).toEqual([ITS.suggestedAudio, ITS.suggestedAudioOut]))
      })
      it(`${where}: a box that comes first is filled in, and its own card after it`, async () => {
        await later(undefined, undefined, LIKELY)
        await waitFor(() => expect(picked()).toEqual(['Box in', 'Box out']))
        radio(ITS)
        await act(async () => vi.advanceTimersByTime(5_000))
        await waitFor(() => expect(picked()).toEqual([ITS.suggestedAudio, ITS.suggestedAudioOut]))
      })
      it(`${where}: never over a sound device the operator picked meanwhile`, async () => {
        await later(() => fireEvent.change(picker(0), { target: { value: '' } }))
        expect(screen.getByText('Its sound card: USB AUDIO CODEC')).toBeTruthy()
        expect(picked()).toEqual(['', 'Headset out'])
      })
    })
  }

  // After Apply the page must not say that there is a change again.
  it('the same card found again is not filled in again', async () => {
    vi.useFakeTimers()
    const page = { serialPort: 'COM9', audioIn: 'Box in', audioOut: 'Box out' }
    const [look, fill] = [vi.fn(async () => [{ ...found[0], ...LIKELY }]), vi.fn()]
    const { result } = renderHook(() => useLateSoundCard(look, () => page, fill))
    radio(LIKELY)
    result.current(found[0], page)
    await act(async () => vi.advanceTimersByTimeAsync(8_100))
    expect(look).toHaveBeenCalledTimes(2)
    expect(fill).not.toHaveBeenCalled()
  })
})
