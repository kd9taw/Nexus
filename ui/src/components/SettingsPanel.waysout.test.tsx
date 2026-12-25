// @vitest-environment jsdom
//
// EVERY WAY A TYPED VALUE CAN LEAVE THE PAGE UNSAVED: another radio, another "My station" profile, a configuration
// profile, a backup, a reset, the page closed, Nexus closed. Each time the value is named, by the one road they share
// (`takePage` in SettingsPanel.tsx; for a Nexus that closes, the note in settings/waitingNote.ts).
import { EN } from '../i18n/en'
import { DE } from '../i18n/de'
import { ES } from '../i18n/es'
import { FR } from '../i18n/fr'
import { IT } from '../i18n/it'
import { JA } from '../i18n/ja'
import { RU } from '../i18n/ru'
import { ZH } from '../i18n/zh'
import { ZH_HANT } from '../i18n/zh-hant'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { cloneElement } from 'react'
import { t } from '../i18n'
import { render, screen, cleanup, fireEvent, act, within } from '@testing-library/react'
import { findPageRow } from './settingsPages.testkit'
import { SettingsPanel } from './SettingsPanel'
import { pushToast } from '../toast'
import { confirmDialog } from '../confirm'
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

vi.mock('../confirm', () => ({ confirmDialog: vi.fn(async () => true) }))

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

const field = (label: RegExp) => screen.getByLabelText(label, { selector: 'input, select' }) as HTMLInputElement
const pitch = () => field(/^Sidetone pitch/)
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

const refuse = async () => {
  await openTab('ft')
  type(box('cqMaxCalls'), '100')
  fireEvent.blur(box('cqMaxCalls'))
  await rest()
}
/** A switch to another radio at the station: made there, then told to this page. */
const elsewhere = async (page: ReturnType<typeof openOn>, id: number) => {
  switchTo(id)
  page.rerender(panel(id))
  await rest()
}
const makeActive = async () => {
  await openTab('radio')
  fireEvent.click(screen.getAllByRole('button').filter((b) => /make active/i.test(b.getAttribute('aria-label') ?? b.textContent ?? '')).slice(-1)[0])
  await rest()
}
const baud = () => screen.getByLabelText(/^Baud/, { selector: 'input, select' }) as HTMLInputElement
const openRadioBoxes = async () => {
  await openTab('radio')
  document.querySelectorAll<HTMLElement>('.settings-scroll .settings-group-toggle[aria-expanded="false"]').forEach((b) => fireEvent.click(b))
  const change = screen.queryAllByRole('button', { name: /^Change/ })[0]
  if (change) fireEvent.click(change)
  await rest()
}
const waitBaud = async () => {
  await openRadioBoxes()
  fireEvent.change(baud(), { target: { value: '9600' } })
  await rest()
}
const note = () => localStorage.getItem('nexus.settings.waiting') ?? ''
beforeEach(() => {
  vi.mocked(pushToast).mockClear()
  vi.mocked(confirmDialog).mockReset().mockResolvedValue(true)
  api.get('setActiveRadio').mockImplementation(async (id: number) => {
    switchTo(id)
    return {}
  })
})

describe('another radio takes the page', () => {
  it('switched elsewhere: what waits and what was refused are both named, on every switch, not only the first', async () => {
    const page = openOn({ cqMaxCalls: 8 })
    await rest()
    await makeActive()
    page.rerender(panel(1))
    await rest()
    await elsewhere(page, 0)
    await refuse()
    await waitBaud()
    vi.mocked(pushToast).mockClear()
    await elsewhere(page, 1)
    expect(toasts()).toMatch(/Not saved, because Nexus did not take it: Stop CQ/)
    expect(toasts()).toMatch(/Not sent, because it was still waiting: Baud/)
    vi.mocked(pushToast).mockClear()
    await elsewhere(page, 0)
    expect(toasts()).toBe('')
  })

  it('made active here: what the question named is not named again, what was refused is', async () => {
    const page = openOn({ cqMaxCalls: 8 })
    await rest()
    await refuse()
    await waitBaud()
    await makeActive()
    page.rerender(panel(1))
    await rest()
    expect(confirmDialog).toHaveBeenCalledTimes(1)
    expect(station.activeRadio).toBe(1)
    expect(toasts()).toMatch(/Stop CQ/)
    expect(toasts()).not.toMatch(/Baud/)
    // That answer was for that switch: the same value typed again and lost elsewhere is named.
    await elsewhere(page, 0)
    await waitBaud()
    await elsewhere(page, 1)
    expect(toasts()).toMatch(/Baud/)
  })

  it('a "Make active" the station refused leaves nothing agreed: the next switch elsewhere names what waits', async () => {
    const page = openOn()
    await rest()
    await waitBaud()
    api.get('setActiveRadio').mockResolvedValueOnce(null)
    await makeActive()
    vi.mocked(pushToast).mockClear()
    await elsewhere(page, 1)
    expect(toasts()).toMatch(/Baud/)
  })

  it('a network password typed and not Set is named too', async () => {
    const lan = { rigConn: 'icomlan', rigModel: 3081, icomLanHost: '10.0.0.5', icomLanUser: 'shack' }
    const page = openOn({ ...lan, radios: [{ ...FTDX10, ...lan }, { ...IC7300, ...lan }] } as never)
    await rest()
    await openRadioBoxes()
    type(screen.getByLabelText(/^Network password/, { selector: 'input' }) as HTMLInputElement, 'pretend')
    await elsewhere(page, 1)
    expect(toasts()).toMatch(/Not sent, because it was still waiting: Network password/)
    expect(toasts()).not.toMatch(/pretend/)
  })
})

describe('the station is given other settings', () => {
  it('another "My station" profile: a callsign refused or still being typed is named as the profile\'s takes its box', async () => {
    const home = { id: 'home', name: 'Home', callsign: 'KD9TAW', grid: 'EN52' }
    const profiles = { activeStationProfile: 'home', stationProfiles: [home, { ...home, id: 'cabin', name: 'Cabin' }] }
    const page = openOn(profiles as never)
    const at = (id: string) => cloneElement(panel(0), { activeStationProfile: id } as never)
    page.rerender(at('home'))
    await openTab('station')
    const call = () => screen.getByLabelText(/^Callsign/, { selector: 'input' }) as HTMLInputElement
    type(call(), 'W1AW')
    station = { ...station, activeStationProfile: 'cabin', mycall: 'KD9TAW/P' }
    page.rerender(at('cabin'))
    await rest()
    expect(call().value).toBe('KD9TAW/P')
    expect(toasts()).toMatch(/Callsign/)
    expect(station.mycall).toBe('KD9TAW/P')
  })

  it('a reset names what was refused', async () => {
    openOn({ cqMaxCalls: 8 })
    await rest()
    await refuse()
    api.get('resetSettings').mockImplementation(async () => ({}))
    await openTab('app')
    fireEvent.click(await screen.findByRole('button', { name: /Reset all settings/ }))
    await rest()
    expect(toasts()).toMatch(/Stop CQ/)
  })
})

describe('a search for the radio\'s port', () => {
  it('keeps what was typed while it ran, and never fills in another radio\'s port', async () => {
    const page = openOn({ cwPitchHz: 650 })
    await rest()
    await openRadioBoxes()
    let found = (_: unknown) => {}
    api.get('probeCatPorts').mockImplementation(() => new Promise((r) => { found = r }))
    const answer = { found: true, portName: 'COM7', baud: 19200, modelSeeded: true, detail: 'COM7 answers' }
    const search = () => screen.getByRole('button', { name: /Auto-test|Find.*port/i })
    fireEvent.click(search())
    await rest()
    await openTab('cw')
    api.get('setSettings').mockRejectedValueOnce('The disk is full')
    type(pitch(), '600')
    fireEvent.blur(pitch())
    await rest()
    await act(async () => { found(answer); await new Promise((r) => setTimeout(r, 60)) })
    expect(pitch().value).toBe('600')
    expect(station.serialPort).toBe('COM7')

    await openRadioBoxes()
    fireEvent.click(search())
    await rest()
    await elsewhere(page, 1)
    await act(async () => { found({ ...answer, portName: 'COM8' }); await new Promise((r) => setTimeout(r, 60)) })
    expect(radioOf(1).serialPort).toBe('COM9')
    expect(radioOf(0).serialPort).toBe('COM7')
  })
})

describe('the page is left', () => {
  it('a box still open as another page takes its place is saved', async () => {
    const page = openOn({ cqMaxCalls: 8 })
    await openTab('ft')
    type(box('cqMaxCalls'), '9')
    page.rerender(panel(0, 'operator-radio'))
    await rest()
    expect(box('cqMaxCalls')).toBeNull()
    expect(station.cqMaxCalls).toBe(9)
  })

  it('Settings closed: a password typed and not Set is named, never shown', async () => {
    const page = openOn()
    await openTab('uploads')
    document.querySelectorAll<HTMLElement>('.service-line[aria-expanded=false]').forEach((x) => fireEvent.click(x))
    type(screen.getByLabelText(/^LoTW password/, { selector: 'input' }) as HTMLInputElement, 'pretend')
    page.unmount()
    await rest()
    expect(toasts()).toMatch(/Not sent, because it was still waiting: LoTW password/)
    expect(toasts() + note()).not.toMatch(/pretend/)
  })

  it('a "My station" profile typed and not saved is named, and one put away by its own Cancel is not', async () => {
    const home = { id: 'home', name: 'Home', call: 'KD9TAW', grid: 'EN52' }
    openOn({ activeStationProfile: 'home', stationProfiles: [home] } as never)
    await openTab('station')
    const open = async () => {
      fireEvent.click(screen.getByRole('button', { name: /add.*profile|new profile/i }))
      type(within(screen.getByRole('group', { name: /profiles/i })).getAllByRole('textbox')[0] as HTMLInputElement, 'Cabin')
    }
    await open()
    fireEvent.click(within(screen.getByRole('group', { name: /profiles/i })).getByRole('button', { name: 'Cancel' }))
    await openTab('cw')
    expect(toasts()).toBe('')
    await openTab('station')
    await open()
    expect(note()).toMatch(/profiles/)
    await openTab('cw')
    expect(toasts()).toMatch(/Not sent.*profiles/)
    expect(note()).toBe('')
  })
})

describe('Nexus itself closes, restarts for an update, or crashes: nothing here runs any more', () => {
  it('the note already holds what waits, what was refused, a box still open and a password not Set', async () => {
    openOn({ cqMaxCalls: 8, cwPitchHz: 650 })
    await refuse()
    expect(note()).toMatch(/Stop CQ/)
    await waitBaud()
    expect(note()).toMatch(/Baud/)
    await openTab('cw')
    type(pitch(), '600')
    expect(note()).toMatch(/Sidetone pitch/)
    await openTab('uploads')
    document.querySelectorAll<HTMLElement>('.service-line[aria-expanded=false]').forEach((x) => fireEvent.click(x))
    type(screen.getByLabelText(/^LoTW password/, { selector: 'input' }) as HTMLInputElement, 'pretend')
    expect(note()).toMatch(/LoTW password/)
    expect(note()).not.toMatch(/pretend|9600|"100"/)
    // Saved since: no longer in it.
    await rest()
    expect(note()).not.toMatch(/Sidetone pitch/)
  })

  it('and still holds a box being saved as Settings closes, until the station has it', async () => {
    const page = openOn({ cqMaxCalls: 8 })
    await openTab('ft')
    const answer = hold('setSettings')
    type(box('cqMaxCalls'), '9')
    page.unmount()
    await rest()
    expect(note()).toMatch(/Stop CQ/)
    await answer()
    expect(note()).toBe('')
    expect(toasts()).toBe('')
  })

  it('and nothing once all is saved', async () => {
    openOn({ cqMaxCalls: 8 })
    await openTab('ft')
    type(box('cqMaxCalls'), '9')
    fireEvent.blur(box('cqMaxCalls'))
    await rest()
    expect(station.cqMaxCalls).toBe(9)
    expect(note()).toBe('')
  })
})

describe('a station profile saved, and its page left before the answer', () => {
  const PROFILES = { activeStationProfile: 'home', stationProfiles: [{ id: 'home', name: 'Home', call: 'KD9TAW', grid: 'EN52' }] }
  const editor = () => screen.getByRole('group', { name: t('settings.stationProfiles.title') })
  const nameBox = () => within(editor()).getAllByRole('textbox')[0] as HTMLInputElement
  const typed = async () => {
    openOn(PROFILES as never)
    await openTab('station')
    fireEvent.click(screen.getByRole('button', { name: t('settings.stationProfiles.add') }))
    type(nameBox(), 'Portable')
    api.get('saveStationProfile').mockImplementation(async () => ({}))
  }
  const save = () => fireEvent.click(within(editor()).getByRole('button', { name: t('settings.stationProfiles.save') }))
  it('is not called unsent, and stays in the note until it is answered', async () => {
    await typed()
    const go = hold('saveStationProfile')
    save()
    await openTab('cw')
    await rest()
    expect(toasts()).not.toContain('Not sent')
    expect(note()).toContain(t('settings.stationProfiles.title'))
    await go()
    expect(toasts()).not.toContain('Not sent')
    expect(note()).toBe('')
  })
  it('something typed after its Save is named as the editor shuts, once', async () => {
    await typed()
    const go = hold('saveStationProfile')
    save()
    fireEvent.change(nameBox(), { target: { value: 'Portable 2' } })
    await go()
    await openTab('cw')
    await rest()
    expect(toasts().match(/Not sent/g)).toHaveLength(1)
  })
})

describe('an Open Spotting Network switch turned off', () => {
  const YES = { takePart: true, showScores: true, consented: true, figures: true, notices: true, watchFields: null, sendHeard: true }
  type Osn = typeof YES
  const osn = () => station.osn as Osn
  const sw = (key: string) => screen.getByRole('switch', { name: t(key as never) })
  const PART = 'osn.settings.takePart.label'
  const SCORES = 'osn.settings.showScores.label'
  const HEARD = 'osn.settings.heard.label'
  const NOTICES = 'osn.settings.notices.label'
  const press = (key: string) => fireEvent.click(sw(key))
  const figures = (which: 'use' | 'stop') => fireEvent.click(screen.getByRole('button', { name: t(`osn.settings.figures.${which}`) }), { detail: 1 })
  const bar = () => document.querySelector('.settings-savebar')?.textContent ?? ''
  const open = async (held: Partial<Osn> = {}, more: Partial<Settings> = {}) => {
    const r = openOn({ osn: { ...YES, ...held }, ...more } as never)
    await openTab('spots')
    await rest()
    return r
  }
  const apply = async () => {
    fireEvent.click([...document.querySelectorAll<HTMLButtonElement>('.settings-savebar button')].find((b) => /^Apply/.test(b.textContent ?? ''))!)
  }

  it.each([
    ['takePart', () => press(PART), { takePart: false }],
    ['showScores', () => press(SCORES), { showScores: false }],
    ['sendHeard', () => press(HEARD), { sendHeard: false }],
    ['figures', () => figures('stop'), { figures: false }],
    ['notices', () => press(NOTICES), { notices: false }],
  ])('%s: off at the station at once, without Apply, and nothing else changed', async (_key, off, left) => {
    await open()
    off()
    await rest()
    expect(osn()).toEqual({ ...YES, ...left })
    expect(bar()).not.toContain('Not applied yet')
  })
  // What the consent text says to press is the whole of it, in every language: no Apply is asked for, and none is needed.
  it.each([
    ['osn.consent.stop.step', 'osn.settings.figures.stop', () => figures('stop'), { figures: false }],
    ['osn.consent.stop.settings.figures', 'osn.settings.figures.stop', () => figures('stop'), { figures: false }],
    ['osn.consent.stop.heard.settings', HEARD, () => press(HEARD), { sendHeard: false }],
  ] as const)('%s: names the one control that stops it, and that control does', async (text, control, off, left) => {
    for (const [lang, cat] of Object.entries({ en: EN, de: DE, es: ES, fr: FR, it: IT, ja: JA, ru: RU, zh: ZH, 'zh-hant': ZH_HANT })) {
      const say = (key: string) => String((cat as Readonly<Record<string, unknown>>)[key])
      expect(say(text), lang).toContain(say(control))
      expect(say(text), lang).not.toContain(say('settings.saving.apply'))
    }
    await open()
    off()
    await rest()
    expect(osn()).toEqual({ ...YES, ...left })
    expect(bar()).not.toContain('Not applied yet')
  })
  it('both, and Settings left in the same moment: off, and nothing is called unsent', async () => {
    const r = await open()
    press(PART)
    press(SCORES)
    r.unmount()
    await rest()
    expect(osn()).toEqual({ ...YES, takePart: false, showScores: false, figures: false, sendHeard: false })
    expect(toasts()).not.toContain('Not sent')
    expect(note()).toBe('')
  })
  it('turned on again waits for Apply, and gives back only what stood before', async () => {
    await open({ figures: false, sendHeard: false })
    press(PART)
    press(SCORES)
    await rest()
    press(SCORES)
    press(PART)
    await rest()
    expect(osn()).toMatchObject({ takePart: false, showScores: false })
    expect(bar()).toContain('Not applied yet')
    await apply()
    await rest()
    expect(osn()).toEqual({ ...YES, figures: false, sendHeard: false })
  })
  it('the band figures stopped are not given back by a switch turned off and on', async () => {
    await open({ takePart: false, sendHeard: false })
    figures('stop')
    press(SCORES)
    await rest()
    press(SCORES)
    await apply()
    await rest()
    expect(osn()).toMatchObject({ showScores: true, figures: false })
  })
  it('one turned on beside it still waits', async () => {
    const r = await open({ showScores: false })
    press(SCORES)
    press(PART)
    await rest()
    expect(osn()).toMatchObject({ takePart: false, showScores: false, figures: false, sendHeard: false })
    r.unmount()
    await rest()
    expect(osn()).toMatchObject({ takePart: false, showScores: false })
    expect(toasts()).toContain('Not sent')
  })
  it('while the Apply that turns it on is under way: off is the last word', async () => {
    const r = await open({ takePart: false })
    press(PART)
    const go = hold('setSettings')
    await apply()
    await rest()
    press(PART)
    r.unmount()
    await go()
    await rest()
    expect(osn().takePart).toBe(false)
  })
  it('while another setting is held by a question: off at once, and the answer does not bring it back', async () => {
    let answer = (_yes: boolean) => {}
    vi.mocked(confirmDialog).mockImplementation(() => new Promise((r) => { answer = r }))
    const contest = { event: 'arrlfd', log: [], myCall: 'KD9TAW' }
    openOn({ osn: YES, fdActive: true } as never)
    cleanup()
    const r = render(cloneElement(panel(0), { fieldDay: contest } as never))
    await openTab('station')
    const call = screen.getAllByDisplayValue('KD9TAW')[0] as HTMLInputElement
    type(call, 'KD9TAX')
    fireEvent.blur(call)
    await rest()
    expect(confirmDialog, 'CONTROL: the question is open').toHaveBeenCalledTimes(1)
    await openTab('spots')
    press(PART)
    await rest()
    expect(osn().takePart, 'not held by the question').toBe(false)
    await act(async () => answer(true))
    await rest()
    expect(station.mycall).toBe('KD9TAX')
    expect(osn().takePart).toBe(false)
    expect(sw(PART).getAttribute('aria-checked')).toBe('false')
    r.unmount()
  })
  it('another window turned one on since: only the one pressed here goes off', async () => {
    await open({ showScores: false })
    station = { ...station, osn: { ...osn(), showScores: true } }
    press(HEARD)
    await rest()
    expect(osn()).toEqual({ ...YES, sendHeard: false })
  })
  it('refused by the station: said with the reason, and drawn on, which it still is', async () => {
    await open()
    api.get('setSettings').mockRejectedValueOnce('the disk is full')
    press(PART)
    await rest()
    expect(osn().takePart).toBe(true)
    expect(toasts()).toContain('the disk is full')
    expect(sw(PART).getAttribute('aria-checked')).toBe('true')
    expect(bar()).not.toContain('Not applied yet')
  })
  it('the station not asked to save what is off already', async () => {
    await open({ showScores: false })
    press(SCORES)
    press(SCORES)
    await rest()
    expect(api.get('setSettings')).not.toHaveBeenCalled()
  })
  it('nor to tidy a yes left beside two switches that are off, when one only waiting to go on is turned off again', async () => {
    await open({ takePart: false, showScores: false, figures: true, sendHeard: false })
    press(PART)
    press(HEARD)
    await rest()
    expect(api.get('setSettings')).not.toHaveBeenCalled()
    await apply()
    await rest()
    expect(api.get('setSettings')).toHaveBeenCalledTimes(1)
    expect(osn()).toMatchObject({ takePart: true, sendHeard: false })
  })
  it('with another radio picked on the page', async () => {
    await open()
    await openTab('radio')
    fireEvent.click(screen.getAllByRole('button').filter((b) => /^edit/i.test(b.getAttribute('aria-label') ?? b.textContent ?? '')).pop()!)
    await rest()
    await openTab('spots')
    press(PART)
    await rest()
    expect(osn().takePart).toBe(false)
    expect(api.get('updateRadioProfile')).not.toHaveBeenCalled()
  })
})
