// @vitest-environment jsdom
//
// WHERE AN UNDO GOES. It puts back what the station held just before the save, on the radio (and the "My station"
// profile) that save was for, or nothing at all and says so: another window, the cockpit or Remote may have changed the
// value, the radio or the profile since.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent, act } from '@testing-library/react'
import { findPageRow } from './settingsPages.testkit'
import { SettingsPanel } from './SettingsPanel'
import { pushToast } from '../toast'
import { SETTINGS_TABS } from '../settings/registry'
import type { FeaturesApi } from '../useFeatures'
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

const panel = (activeRadioId = 0, target?: string) => {
  const features = {
    enabled: () => true,
    setEnabled: vi.fn(),
    all: () => [],
    profile: 'full',
    setProfile: vi.fn(),
  } as unknown as FeaturesApi
  return (
    <SettingsPanel
      target={target}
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
}

/** Open Settings on `held`: the settings the form loads, and holds from then on. */
function openOn(held: Partial<Settings> = {}, target?: string) {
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
    qrzLogbookUpload: false,
    lotwUsername: 'KD9TAW',
    eqslUsername: 'KD9TAW',
    ...held,
  })
  return render(panel(0, target))
}


// jsdom has none; a deep link scrolls to its section.
Element.prototype.scrollIntoView = () => {}

beforeEach(() => {
  vi.mocked(pushToast).mockClear()
  localStorage.clear()
  for (const spy of Object.values(api.spies)) {
    spy.mockClear()
    spy.mockResolvedValue(null)
  }
  for (const name of ['getRigModels', 'getAllRigModels', 'getSerialPorts', 'getSerialPortsDetailed', 'getBandPlan', 'getPortlessRigModels', 'contestWindows']) {
    api.get(name).mockResolvedValue([])
  }
  for (const name of ['getCredentialsStatus', 'getConnectionLog', 'detectRigs', 'getAssistanceJournal', 'getCatCwUnprovenRigModels', 'getCatCwNoMorseRigModels', 'getPttMicDataRigModels']) api.get(name).mockResolvedValue([])
  api.get('appVersion').mockResolvedValue('1.27.0')
  api.get('getAudioDevices').mockResolvedValue({ input: ['in-0', 'other-in'].map((name) => ({ name, label: name })), output: ['out-0', 'other-out'].map((name) => ({ name, label: name })) })
  api.get('getSettings').mockImplementation(async () => structuredClone(station))
  api.get('setSettings').mockImplementation(async (s: Record<string, unknown>) => {
    // The station's own rule: the radio fields go to the radio the save names, and the flat ones are the radio in use's.
    const own = (r: Record<string, unknown>) => Object.fromEntries([...Object.keys(FTDX10), 'ratedWatts', 'ratedWattsTyped'].filter((k) => !['id', 'name', 'enabled', 'bands'].includes(k)).map((k) => [k, r[k]]))
    const radios = (station.radios as Record<string, unknown>[]).map((r) => (r.id === s.activeRadio ? { ...r, ...own(s) } : r))
    station = structuredClone({ ...s, radios, activeRadio: station.activeRadio })
    station = { ...station, ...own(radios.find((r) => r.id === station.activeRadio)!) }
    return {}
  })
  api.get('updateRadioProfile').mockImplementation(async (id: number, patch: Record<string, unknown>) => {
    station = { ...station, radios: (station.radios as { id: number }[]).map((r) => (r.id === id ? { ...r, ...patch } : r)) }
    return {}
  })
  api.get('testCat').mockResolvedValue({ ok: true, detail: '14.074' })
})
afterEach(cleanup)

const saves = () => api.get('setSettings').mock.calls.map((c) => c[0] as Settings)
const rest = () => act(() => new Promise((r) => setTimeout(r, 60)))
const openTab = async (id: string) => {
  const label = SETTINGS_TABS.find((t) => t.id === id)!.label
  fireEvent.click(await findPageRow(label))
}
const box = (key: string) => document.querySelector<HTMLInputElement>(`[data-setting="${key}"]`)!
/** Typed as fingers do: focus, one change per letter, still in the box. */
const type = (el: HTMLInputElement, text: string) => {
  el.focus()
  for (let i = 1; i <= text.length; i++) fireEvent.change(el, { target: { value: text.slice(0, i) } })
}
const toasts = () => vi.mocked(pushToast).mock.calls.map((c) => String(c[0])).join('\n')
const radioOf = (id: number) => (station.radios as Record<string, unknown>[]).find((r) => r.id === id)!
const editIc = async () => {
  await openTab('radio')
  const all = screen.getAllByRole('button').filter((b) => /edit/i.test(b.getAttribute('aria-label') ?? b.textContent ?? ''))
  const b = all[all.length - 1]
  if (!b) throw new Error('no edit: ' + all.map((x) => x.getAttribute('aria-label') ?? x.textContent).join('|'))
  fireEvent.click(b)
  await rest()
}

const field = (label: RegExp) => screen.getByLabelText(label, { selector: 'input, select' }) as HTMLInputElement
const watts = () => field(/^Rated/)
const pitch = () => field(/^Sidetone pitch/)
const undo = () => screen.queryByRole('button', { name: 'Undo' })
/** A radio switched somewhere else: the station first, this page once it is told (`page.rerender`). */
const switchTo = (id: number) => {
  const { id: _id, name: _name, bands: _bands, enabled: _enabled, ...flat } = radioOf(id)
  station = { ...station, ...flat, activeRadio: id }
}
/** Hold the next call of this verb until the returned function lets it go. */
const hold = (verb: string): (() => Promise<void>) => {
  const real = api.get(verb).getMockImplementation() as (...a: unknown[]) => unknown
  let go = () => {}
  api.get(verb).mockImplementationOnce((...a: unknown[]) => new Promise((r) => { go = () => r(real(...a)) }))
  return () => act(async () => { go(); await new Promise((r) => setTimeout(r, 60)) })
}
/** One radio of 100 W in use and one of 5 W, on Power and safety. */
const twoPowers = async () => {
  const page = openOn({ radios: [{ ...FTDX10, ratedWatts: 100 }, { ...IC7300, ratedWatts: 5, ratedWattsTyped: true }], ratedWatts: 100 } as never)
  await openTab('power')
  return page
}
const rated = async (w: string) => {
  type(watts(), w)
  fireEvent.blur(watts())
  await rest()
}

describe('an Undo belongs to one radio', () => {
  it('and is gone once another is picked for editing', async () => {
    await twoPowers()
    await rated('50')
    expect(undo()).toBeTruthy()
    await editIc()
    expect(undo()).toBeNull()
    expect(radioOf(1).ratedWatts).toBe(5)
  })

  it('and once another is made active', async () => {
    await twoPowers()
    await rated('50')
    api.get('setActiveRadio').mockImplementation(async (id: number) => {
      switchTo(id)
      return {}
    })
    await openTab('radio')
    const make = screen.getAllByRole('button').filter((x) => /make active/i.test(x.getAttribute('aria-label') ?? x.textContent ?? ''))
    fireEvent.click(make[make.length - 1])
    await rest()
    expect(station.activeRadio).toBe(1)
    expect(undo()).toBeNull()
    expect(station.ratedWatts).toBe(5)
  })

  it('a switch made elsewhere while the save is still running: never offered on the new radio, whose page is its own', async () => {
    const page = await twoPowers()
    // The page is told of the switch and asks for the new radio's settings; the operator changes the one still shown.
    switchTo(1)
    const read = hold('getSettings')
    page.rerender(panel(1))
    await rest()
    const save = hold('setSettings')
    await rated('50')
    await read()
    await save()
    await rest()
    expect(watts().value).toBe('5')
    expect(undo()).toBeNull()
    // Nor does the page read the other radio's connection as a change waiting on this one.
    expect(document.querySelector('.settings-savebar')!.textContent).not.toMatch(/Not applied yet/)
    expect([radioOf(1).ratedWatts, station.serialPort]).toEqual([5, 'COM9'])
  })

  it('pressed as the radio is being switched elsewhere: not written to the new one', async () => {
    const page = await twoPowers()
    await rated('50')
    const read = hold('getSettings')
    fireEvent.click(undo()!)
    await rest()
    switchTo(1)
    page.rerender(panel(1))
    await read()
    await rest()
    expect(station.ratedWatts).toBe(5)
    expect(radioOf(1).ratedWatts).toBe(5)
    expect(watts().value).toBe('5')
    expect(undo()).toBeNull()
  })

  it('pressed, and another radio picked before the station answers: done on its own radio first', async () => {
    await twoPowers()
    await rated('50')
    const read = hold('getSettings')
    fireEvent.click(undo()!)
    await editIc()
    await read()
    await rest()
    expect([radioOf(0).ratedWatts, radioOf(1).ratedWatts]).toEqual([100, 5])
    expect(undo()).toBeNull()
  })

  it('the station on another radio already, this page not told yet: nothing written, and said', async () => {
    await twoPowers()
    await rated('50')
    switchTo(1)
    const before = saves().length
    fireEvent.click(undo()!)
    await rest()
    expect(saves()).toHaveLength(before)
    expect([radioOf(0).ratedWatts, radioOf(1).ratedWatts]).toEqual([50, 5])
    expect(toasts()).toMatch(/Not undone: Rated power.*no longer on this page/)
  })

  it('another radio picked while the save is still running: its page is offered no Undo of the first', async () => {
    await twoPowers()
    const save = hold('setSettings')
    await rated('50')
    await editIc()
    await save()
    await rest()
    expect([radioOf(0).ratedWatts, radioOf(1).ratedWatts]).toEqual([50, 5])
    expect(undo()).toBeNull()
  })

  it('of a radio picked and not in use goes to that radio, and the one in use hears nothing', async () => {
    await twoPowers()
    await editIc()
    await openTab('power')
    await rated('50')
    expect(radioOf(1).ratedWatts).toBe(50)
    fireEvent.click(undo()!)
    await rest()
    expect(radioOf(1).ratedWatts).toBe(5)
    expect(station.ratedWatts).toBe(100)
    expect(saves()).toHaveLength(0)
  })
})

describe('an Undo puts back what stood just before', () => {
  it('and not what this page had loaded, where another window changed it meanwhile', async () => {
    openOn({ cwPitchHz: 650 })
    await openTab('cw')
    station = { ...station, cwPitchHz: 710 }
    type(pitch(), '600')
    fireEvent.blur(pitch())
    await rest()
    expect(station.cwPitchHz).toBe(600)
    fireEvent.click(undo()!)
    await rest()
    expect(station.cwPitchHz).toBe(710)
    expect(pitch().value).toBe('710')
  })

  it('after Put back too, and the line says what it really was', async () => {
    openOn({ cwPitchHz: 650 })
    await screen.findAllByRole('tab')
    fireEvent.click(document.querySelector('.settings-changed-row')!)
    station = { ...station, cwPitchHz: 710 }
    const b = screen.getByRole('button', { name: /pitch.*back to the default/i })
    fireEvent.click(b)
    await rest()
    expect(b.closest('li')!.textContent).toMatch(/It was: 710/)
    fireEvent.click(undo()!)
    await rest()
    expect(station.cwPitchHz).toBe(710)
  })

  it('or nothing, and says so, where it was changed elsewhere since: the page then shows what stands', async () => {
    openOn({ cwPitchHz: 650 })
    await openTab('cw')
    type(pitch(), '600')
    fireEvent.blur(pitch())
    await rest()
    station = { ...station, cwPitchHz: 710 }
    fireEvent.click(undo()!)
    await rest()
    expect(station.cwPitchHz).toBe(710)
    expect(pitch().value).toBe('710')
    expect(toasts()).toMatch(/Not undone: .*itch/)
    expect(undo()).toBeNull()
  })

  it.each([
    ['of the station', 0],
    ['of a radio that is picked and not in use', 1],
  ])('set elsewhere between the question and the write, a value %s: nothing written, and said', async (_, picked) => {
    openOn({ cwPitchHz: 650, radios: [FTDX10, { ...IC7300, ratedWatts: 5, ratedWattsTyped: true }] } as never)
    if (picked) await editIc()
    await openTab(picked ? 'power' : 'cw')
    const el = picked ? watts() : pitch()
    type(el, picked ? '7' : '600')
    fireEvent.blur(el)
    await rest()
    const elsewhere = () => {
      station = picked
        ? { ...station, radios: [radioOf(0), { ...radioOf(1), ratedWatts: 9 }] }
        : { ...station, cwPitchHz: 710 }
    }
    // The first read asks; the second is the one the write is made from.
    const read = api.get('getSettings').getMockImplementation() as () => Promise<unknown>
    let n = 0
    api.get('getSettings').mockImplementation(async () => {
      if (++n === 2) elsewhere()
      return read()
    })
    vi.mocked(pushToast).mockClear()
    fireEvent.click(undo()!)
    await rest()
    expect(picked ? radioOf(1).ratedWatts : station.cwPitchHz).toBe(picked ? 9 : 710)
    expect((picked ? watts() : pitch()).value).toBe(picked ? '9' : '710')
    expect(toasts()).toMatch(/Not undone/)
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
    expect(undo()).toBeNull()
  })

  it('and never one "My station" profile\'s value on another', async () => {
    const home = { id: 'home', name: 'Home', callsign: 'KD9TAW', grid: 'EN52' }
    openOn({ opState: 'WI', activeStationProfile: 'home', stationProfiles: [home, { ...home, id: 'cabin', name: 'Cabin' }] } as never)
    await openTab('station')
    const st = (await screen.findByLabelText(/^(State|Your state)/, { selector: 'input, select' })) as HTMLInputElement
    fireEvent.focus(st)
    fireEvent.change(st, { target: { value: 'IL' } })
    fireEvent.blur(st)
    await rest()
    expect(station.opState).toBe('IL')
    // The other profile happens to hold the same state.
    station = { ...station, activeStationProfile: 'cabin' }
    fireEvent.click(undo()!)
    await rest()
    expect(station.opState).toBe('IL')
    expect(toasts()).toMatch(/Not undone/)
  })

  it('is not offered for a save that changed nothing at the station', async () => {
    openOn({ disableTxAfter73: false })
    await openTab('ft')
    station = { ...station, disableTxAfter73: true }
    // Set there already: this press changed nothing, and there is nothing to undo.
    fireEvent.click(box('disableTxAfter73'))
    await rest()
    expect(saves()).toHaveLength(1)
    expect(station.disableTxAfter73).toBe(true)
    expect(undo()).toBeNull()
  })
})
