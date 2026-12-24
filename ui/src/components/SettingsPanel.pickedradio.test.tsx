// @vitest-environment jsdom
//
// EVERYTHING ON THE RADIO PAGE IS THE PICKED RADIO'S, its serial lines, split, scope source and headphone monitor
// included: each shows that radio's own value and is saved on that radio. For a radio that is not in use nothing goes
// to the radio in use, and the station's settings are not saved at all (that save empties the messages waiting to go
// out). ⛔ Only what the operator changed is sent: a keying line held wrongly keys a transmitter, so no default and no
// old copy of one is ever written.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, cleanup, fireEvent, waitFor, within, act } from '@testing-library/react'
import { findPageRow } from './settingsPages.testkit'
import { openSettled, saveAll } from './settingsSave.testkit'
import { SettingsPanel, radioPatch } from './SettingsPanel'
import type { RadioProfilePatch } from '../api'
import { sliderToLevel } from './listeningLevel'
import type { FeaturesApi } from '../useFeatures'
import defaultSettings from './__fixtures__/defaultSettings.json'

// The house budget (see SettingsPanel.radiorouting.test.tsx): a loaded full suite runs cases far
// slower than one core does.
vi.setConfig({ testTimeout: 15_000 })

const api = vi.hoisted(() => {
  const spies: Record<string, ReturnType<typeof vi.fn>> = {}
  const get = (name: string) => {
    if (!spies[name]) spies[name] = vi.fn(() => Promise.resolve(null))
    return spies[name]
  }
  return { spies, get }
})

// Every export of `../api`, derived from the real module (the radiorouting test says why).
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
vi.mock('../confirm', () => ({ confirmDialog: vi.fn(async () => true) }))

type Profile = Partial<RadioProfilePatch> & Record<string, unknown> & { id: number }
type Station = Record<string, unknown> & { radios: Profile[]; activeRadio: number }

const base = {
  enabled: true, baud: 38400, rigModel: 1049, rigModelName: 'Yaesu FT-710', rigConn: 'serial', rigAddr: '',
  icomNativeCat: false, audioIn: 'USB Audio Device', audioOut: 'USB Audio Device', txLevel: 0.5, rxGain: 1,
  pttMethod: 'cat', rotatorModel: 0, rotatorPort: '', rotatorBaud: 9600, rotatorHost: '', nativeScope: 'auto', bands: [],
}
/** Each radio's own, no value the same on both. */
const A = {
  catRtsKeysPtt: false, catSerialHandshake: 'none', catPttLineState: 'low', splitMode: 'rig' as const, splitDetectEnabled: false,
  scopeSource: 'sdrconnect', sdrconnectHost: '192.0.2.1', sdrconnectPort: 5001, sdrconnectFollow: 'centre',
  monitorEnabled: true, monitorDevice: 'Headphones A', monitorLevel: 0.25,
}
const B = {
  catRtsKeysPtt: true, catSerialHandshake: 'hardware', catPttLineState: 'high', splitMode: 'fakeit' as const, splitDetectEnabled: true,
  scopeSource: 'sdrconnect', sdrconnectHost: '192.0.2.2', sdrconnectPort: 5002, sdrconnectFollow: 'scroll',
  monitorEnabled: true, monitorDevice: 'Headphones B', monitorLevel: 0.75,
}
type Own = keyof typeof A
const OWN = Object.keys(A) as Own[]
const FT710: Profile = { ...base, id: 0, name: 'FT-710', serialPort: '/dev/ttyUSB0', rigctldPort: 4534, rotctldPort: 4535, ...A }
const FT991A: Profile = { ...base, id: 1, name: 'FT-991A', serialPort: '/dev/ttyUSB1', rigctldPort: 4536, rotctldPort: 4537, ...B }

let station: Station
const copy = <T,>(v: T): T => JSON.parse(JSON.stringify(v)) as T
const own = (s: Record<string, unknown>) => Object.fromEntries(OWN.filter((k) => s[k] !== undefined).map((k) => [k, s[k]]))
const flat = (s: Record<string, unknown>) => ({ ...radioPatch(s as Partial<RadioProfilePatch>), ...own(s) })
const radio = (id: number) => station.radios.find((r) => r.id === id)!

/** The station's own rules: a whole save goes to the radio its `activeRadio` names, a radio's edit to that radio (a field it does not
 *  carry stays as stored), and the flat fields are the radio in use's. */
function install(radios: Profile[] = [FT710, FT991A]) {
  const mirror = (s: Station): Station => ({ ...s, ...flat(s.radios.find((r) => r.id === s.activeRadio)!) })
  station = mirror(copy({ ...defaultSettings, mycall: 'KD9TAW', mygrid: 'EN52', radios, activeRadio: 0 } as unknown as Station))
  api.get('getSettings').mockImplementation(async () => copy(station))
  api.get('setSettings').mockImplementation(async (s: Station) => {
    station = mirror({ ...copy(s), activeRadio: station.activeRadio, radios: station.radios.map((r) => (r.id === s.activeRadio ? { ...r, ...flat(s) } : r)) })
    return {}
  })
  api.get('updateRadioProfile').mockImplementation(async (id: number, patch: Profile) => {
    station = mirror({ ...station, radios: station.radios.map((r) => (r.id === id ? { ...r, ...copy(patch), id } : r)) })
    return {}
  })
}

const features = { enabled: () => true, setEnabled: vi.fn(), all: () => [], profile: 'full', setProfile: vi.fn() } as unknown as FeaturesApi

beforeEach(() => {
  for (const spy of Object.values(api.spies)) {
    spy.mockClear()
    spy.mockImplementation(() => Promise.resolve(null))
  }
  for (const list of ['getRigModels', 'getAllRigModels', 'getSerialPortsDetailed', 'getBandPlan', 'getCredentialsStatus', 'detectRigs']) {
    api.get(list).mockImplementation(() => Promise.resolve([]))
  }
  const cards = ['Headphones A', 'Headphones B', 'USB Audio Device'].map((name) => ({ name, label: name }))
  api.get('getAudioDevices').mockImplementation(() => Promise.resolve({ input: cards, output: cards }))
  api.get('appVersion').mockImplementation(() => Promise.resolve('1.27.0'))
})
afterEach(cleanup)

const at = (id: string) => document.getElementById(`settings-${id}`)!
const panel = (activeRadioId = 0) => (
  <SettingsPanel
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
const open = async (radios?: Profile[]) => {
  install(radios)
  const page = render(panel())
  fireEvent.click(await findPageRow('Radio'))
  await waitFor(() => expect(at('rig-control')).toBeTruthy())
  unfold()
  return page
}
/** Draw what is folded away on the page: the settled connection and the rarer settings' group. */
const unfold = () => {
  openSettled()
  document.querySelectorAll<HTMLButtonElement>('.settings-group-toggle[aria-expanded="false"]').forEach((b) => fireEvent.click(b))
}
const pick = async (name: string) => {
  const card = [...document.querySelectorAll<HTMLElement>('.radio-card')].find((c) => c.querySelector('input')!.value === name)!
  await act(async () => {
    fireEvent.click(within(card).getByRole('button', { name: 'Edit' }))
    await new Promise((r) => setTimeout(r, 0))
  })
}

/** Where each stands (the page it is on and its card), what it shows and how an operator changes it. */
type Control = { page: 'Radio' | 'Microphone'; shows: () => unknown; set: () => void; to: unknown }
const select = (find: () => HTMLElement, to: string): Pick<Control, 'shows' | 'set' | 'to'> => ({
  shows: () => (find() as HTMLSelectElement).value,
  set: () => fireEvent.change(find(), { target: { value: to } }),
  to,
})
const inCard = (id: string) => within(at(id))
const control = (name: Own): Control => {
  const setting = () => document.querySelector<HTMLInputElement>(`[data-setting="${name}"]`)!
  const split = () => inCard('rig-more').getByRole('group', { name: 'Split operation' })
  const detect = () => inCard('rig-more').getByRole('switch', { name: /^Follow the radio's split/ })
  const listen = () => inCard('headphone-monitor').getByRole('checkbox', { name: 'Play receive audio on this computer' }) as HTMLInputElement
  const level = () => inCard('headphone-monitor').getByRole('slider', { name: 'Receive listening level' }) as HTMLInputElement
  const typed = (find: () => HTMLElement, to: string) => {
    const c = select(find, to)
    return { ...c, set: () => { fireEvent.focus(find()); c.set(); fireEvent.blur(find()) } }
  }
  const scope = inCard.bind(null, 'scope-source')
  const all: Record<Own, Control> = {
    catRtsKeysPtt: { page: 'Radio', shows: () => setting().checked, set: () => fireEvent.click(setting()), to: false },
    catSerialHandshake: { page: 'Radio', ...select(setting, 'xonxoff') },
    catPttLineState: { page: 'Radio', ...select(setting, 'untouched') },
    splitMode: {
      page: 'Radio',
      shows: () => ({ None: 'none', Rig: 'rig', 'Fake It': 'fakeit' })[split().querySelector('[aria-pressed="true"]')!.textContent!],
      set: () => fireEvent.click(within(split()).getByRole('button', { name: 'None' })),
      to: 'none',
    },
    splitDetectEnabled: { page: 'Radio', shows: () => detect().getAttribute('aria-checked') === 'true', set: () => fireEvent.click(detect()), to: false },
    scopeSource: { page: 'Radio', ...select(() => scope().getAllByRole('combobox')[0], 'radio') },
    sdrconnectHost: { page: 'Radio', ...typed(() => scope().getByRole('textbox'), '192.0.2.9') },
    sdrconnectPort: { page: 'Radio', ...typed(() => scope().getByRole('spinbutton'), '5009'), shows: () => Number((scope().getByRole('spinbutton') as HTMLInputElement).value), to: 5009 },
    sdrconnectFollow: { page: 'Radio', ...select(() => scope().getAllByRole('combobox')[1], 'centre') },
    monitorEnabled: { page: 'Microphone', shows: () => listen().checked, set: () => fireEvent.click(listen()), to: false },
    monitorDevice: { page: 'Microphone', ...select(() => inCard('headphone-monitor').getByRole('combobox'), 'USB Audio Device') },
    monitorLevel: {
      page: 'Microphone',
      shows: () => sliderToLevel(Number(level().value)),
      set: () => { fireEvent.pointerDown(level()); fireEvent.change(level(), { target: { value: '1' } }); fireEvent.pointerUp(level()) },
      to: 1,
    },
  }
  return all[name]
}
const goTo = async (page: Control['page']) => {
  // On a page of its own, unless it stands on the Radio page already open.
  if (page === 'Microphone' && !at('headphone-monitor')) {
    fireEvent.click(await findPageRow('Microphone and headphones'))
    await waitFor(() => expect(at('headphone-monitor')).toBeTruthy())
  }
  unfold()
}

describe("the picked radio's own settings", () => {
  it.each(OWN)('%s shows and saves the radio picked, and nothing goes to the radio in use', async (name) => {
    const c = control(name)
    await open()
    await goTo(c.page)
    expect(c.shows()).toEqual(A[name])
    if (c.page !== 'Radio') fireEvent.click(await findPageRow('Radio'))
    await pick('FT-991A')
    await goTo(c.page)
    expect(c.shows()).toEqual(B[name])

    const before = copy(station)
    c.set()
    await saveAll()
    expect(radio(1)).toEqual({ ...before.radios[1], ...radioPatch(before.radios[1] as Partial<RadioProfilePatch>), [name]: c.to })
    expect(radio(0)).toEqual(before.radios[0])
    // The whole save is what tells the radio in use anything; it does not run.
    expect(api.get('setSettings')).not.toHaveBeenCalled()
    // Of these settings, the one changed and no other.
    const [id, sent] = api.get('updateRadioProfile').mock.calls[0] as [number, Record<string, unknown>]
    expect(id).toBe(1)
    expect(own(sent)).toEqual({ [name]: c.to })
  })

  it.each(OWN)('%s of the radio in use is saved as before', async (name) => {
    const c = control(name)
    await open()
    await goTo(c.page)
    c.set()
    // A value this radio already has is no change: the switches of radio A stand the other way round.
    const to = typeof A[name] === 'boolean' ? !A[name] : c.to === A[name] ? undefined : c.to
    await saveAll()
    if (to === undefined) return
    expect(radio(0)[name]).toEqual(to)
    expect(api.get('setSettings')).toHaveBeenCalled()
    expect(api.get('updateRadioProfile')).not.toHaveBeenCalled()
    expect(own(radio(1))).toEqual(B)
  })

  it.each(['auto', 'none'])('the way out a shut radio\'s button names, handshake %s: set for that radio, not for the one in use', async (to) => {
    await open()
    await pick('FT-991A')
    expect(control('catSerialHandshake').shows()).toBe('hardware')
    const before = copy(station)
    fireEvent.change(document.querySelector('[data-setting="catSerialHandshake"]')!, { target: { value: to } })
    await saveAll()
    expect(radio(1).catSerialHandshake).toBe(to)
    expect(radio(0)).toEqual(before.radios[0])
    expect(station.catSerialHandshake).toBe(before.catSerialHandshake)
    expect(api.get('setSettings')).not.toHaveBeenCalled()
  })

  it('RTS ticked in another window since is not written back by this one', async () => {
    await open()
    await pick('FT-991A')
    // The other window: FT-991A's RTS keying off, its keying line left alone.
    station.radios[1] = { ...radio(1), catRtsKeysPtt: false, catPttLineState: 'untouched' }
    control('splitMode').set()
    await saveAll()
    expect(own(radio(1))).toEqual({ ...B, splitMode: 'none', catRtsKeysPtt: false, catPttLineState: 'untouched' })
  })

  it('a radio that states none of its own shows none of the radio shown before, and is written none', async () => {
    const bare = Object.fromEntries(Object.entries(FT991A).filter(([k]) => !(OWN as string[]).includes(k))) as Profile
    await open([FT710, bare])
    await pick('FT-991A')
    expect(control('catSerialHandshake').shows()).toBe('auto')
    expect(control('catPttLineState').shows()).toBe('auto')
    expect(control('splitMode').shows()).toBe('none')
    control('splitDetectEnabled').set()
    await saveAll()
    expect(own(radio(1))).toEqual({ splitDetectEnabled: true })
  })

  it.each([['still in use', 0], ['no longer in use, switched in another window', 1]])(
    "a setting of the station's saved while another radio is picked leaves both radios' own alone, the first %s",
    async (_, inUse) => {
      await open()
      await pick('FT-991A')
      station = { ...station, ...flat(radio(inUse)), activeRadio: inUse }
      fireEvent.change(inCard('rig-more').getByRole('combobox', { name: /^Read the sub receiver/ }), { target: { value: 'off' } })
      await saveAll()
      expect(station.subReadMode).toBe('off')
      expect(own(radio(0))).toEqual(A)
      expect(own(radio(1))).toEqual(B)
    },
  )

  it("Undo puts a value back on the radio it was changed on, never on another one", async () => {
    await open()
    const undo = () => [...document.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === 'Undo')
    control('splitMode').set()
    await saveAll()
    expect(undo(), 'offered on the radio it was changed on').toBeTruthy()
    await pick('FT-991A')
    expect(undo()).toBeUndefined()
    expect(own(radio(1))).toEqual(B)
    control('splitMode').set()
    await saveAll()
    fireEvent.click(undo()!)
    await saveAll()
    expect(radio(1).splitMode).toBe('fakeit')
    expect(radio(0).splitMode).toBe('none')
  })

  it('a switch of radio in the cockpit takes the offer away too', async () => {
    const page = await open()
    const undo = () => [...document.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === 'Undo')
    control('splitMode').set()
    await saveAll()
    expect(undo()).toBeTruthy()
    station = { ...station, ...flat(radio(1)), activeRadio: 1 }
    page.rerender(panel(1))
    await waitFor(() => expect(control('splitMode').shows()).toBe('fakeit'))
    expect(undo()).toBeUndefined()
  })

  it('says whose they are: the picked radio, in use or not', async () => {
    await open()
    const notes = () => ['rig-control', 'scope-source', 'rig-more'].flatMap((id) => [...at(id).querySelectorAll('[data-this-radio]')].map((n) => n.textContent))
    expect(at('scope-source').querySelector('legend')!.textContent).toContain('FT-710, in use')
    expect(new Set(notes())).toEqual(new Set(["This radio's own (FT-710): each radio keeps its own setting here."]))
    await pick('FT-991A')
    expect(at('scope-source').querySelector('legend')!.textContent).toContain('FT-991A, not in use')
    expect(new Set(notes())).toEqual(new Set(["This radio's own (FT-991A): each radio keeps its own setting here."]))
    expect(at('radios').textContent).not.toContain('always belong to the radio in use')
  })
})
