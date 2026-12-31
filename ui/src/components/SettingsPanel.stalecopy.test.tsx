// @vitest-environment jsdom
//
// A SETTINGS SAVE SENDS WHAT THE OPERATOR CHANGED, OVER THE LIVE SETTINGS. The form holds every
// field, as it was when Settings opened. Saving it whole wrote each field the operator had NOT
// touched back to that value, over whatever had changed since: "use one radio" chosen in the launch
// picker (Settings can be the view restored under it at launch), a seat swap in the pop-out
// scoreboard, the dial the rig had been tuned to — which the radio loop then commands, so the rig
// jumped back. Four saves send the form: Save, on the radio being operated and while another radio
// is being edited, and the two confirmation downloads, which save first so the download uses the
// account on screen. The backend here is a live one: a read returns what it holds NOW, and a save
// replaces it, so "changed elsewhere" is a change to `station` after the form has loaded.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor, within, type ByRoleMatcher } from '@testing-library/react'
import { pageRow } from './settingsPages.testkit'
import { openSettled, saveAll, saveAll as pressSaves } from './settingsSave.testkit'
import { SettingsPanel } from './SettingsPanel'
import { openService } from './serviceLine.testkit'
import { EN } from '../i18n/en'
import { SETTINGS_SECTIONS, SETTINGS_TABS } from '../settings/registry'
import type { FeaturesApi } from '../useFeatures'
import type { Settings } from '../types'
import defaultSettings from './__fixtures__/defaultSettings.json'
import { pickContest } from './__fixtures__/pickContest'

// THE BUDGET (2026-10-09). The slowest case here, "Save: 'use one radio' chosen after Settings opened…", takes 0.52 s
// and 0.48 s on one core (two runs); a loaded full suite on this box has run cases up to 20 times slower than one
// core, past vitest's 5 s default. 15 s is the house budget; a test that hangs still fails, after 15 s.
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

/** Open Settings on `held`: the settings the form loads, and holds from then on. */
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
    qrzLogbookUpload: false,
    lotwUsername: 'KD9TAW',
    eqslUsername: 'KD9TAW',
    ...held,
  })
  const features = {
    enabled: () => true,
    setEnabled: vi.fn(),
    all: () => [],
    profile: 'full',
    setProfile: vi.fn(),
  } as unknown as FeaturesApi
  render(
    <SettingsPanel
      target="station"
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

/** Something outside Settings changes the station's settings after the form has loaded. */
const changedElsewhere = (change: Partial<Settings>) => {
  station = { ...station, ...structuredClone(change) }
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
  vi.restoreAllMocks()
})

/** The form has loaded: the Station tab shows the station's callsign. */
const loaded = () => screen.findAllByDisplayValue('KD9TAW')

/** The operator's own edit, on a tab with no radio in it: QRZ auto-upload on. */
async function turnOnQrzUpload() {
  fireEvent.click(screen.getByRole('tab', { name: 'Uploads and lookups' }))
  await openService('QRZ')
  fireEvent.click(await screen.findByRole('switch', { name: /Auto-upload QSOs to QRZ/ }))
}

/** Everything on the page saved. */
async function save() {
  await saveAll()
  await waitFor(() => expect(api.get('setSettings')).toHaveBeenCalled())
}

const saves: [string, () => Promise<void>][] = [
  ['Save', async () => {
    await turnOnQrzUpload()
    await save()
  }],
  ['Save while another radio is being edited', async () => {
    fireEvent.click(screen.getByRole('tab', { name: 'Radio' }))
    fireEvent.click((await screen.findAllByRole('button', { name: 'Edit' }))[0])
    await screen.findByText(/Editing IC-7300/)
    await turnOnQrzUpload()
    await save()
  }],
  ['Download confirmations (LoTW)', async () => {
    await turnOnQrzUpload()
    const writes = api.get('setSettings').mock.calls.length
    await openService('LoTW')
    fireEvent.click(await screen.findByRole('button', { name: 'Download confirmations' }))
    await waitFor(() => expect(api.get('setSettings').mock.calls.length).toBe(writes + 1))
  }],
  ['Sync eQSL now', async () => {
    await turnOnQrzUpload()
    const writes = api.get('setSettings').mock.calls.length
    await openService('eQSL')
    fireEvent.click(await screen.findByRole('button', { name: 'Sync eQSL now' }))
    await waitFor(() => expect(api.get('setSettings').mock.calls.length).toBe(writes + 1))
  }],
]

describe('a save of the form keeps what changed elsewhere since Settings opened', () => {
  it.each(saves)("%s: 'use one radio' chosen after Settings opened stays chosen", async (_, saveTheForm) => {
    openOn({ simultaneousRadios: true })
    await loaded()
    changedElsewhere({ simultaneousRadios: false })
    await saveTheForm()
    expect(station.qrzLogbookUpload).toBe(true)
    expect(station.simultaneousRadios).toBe(false)
  })

  it.each(saves)('%s: the frequency the radio was tuned to since stays where it is', async (_, saveTheForm) => {
    openOn({ dialMhz: 14.074, band: '20m', sideband: 'USB' })
    await loaded()
    changedElsewhere({ dialMhz: 7.03, band: '40m', sideband: 'LSB' })
    await saveTheForm()
    expect(station.qrzLogbookUpload).toBe(true)
    expect([station.dialMhz, station.band, station.sideband]).toEqual([7.03, '40m', 'LSB'])
  })

  it('a seat swap made in the pop-out scoreboard keeps the new operator', async () => {
    openOn({ fdOperator: 'K1ABC' })
    await loaded()
    changedElsewhere({ fdOperator: 'W9XYZ' })
    await turnOnQrzUpload()
    await save()
    expect(station.qrzLogbookUpload).toBe(true)
    expect(station.fdOperator).toBe('W9XYZ')
  })
})

describe('Settings ▸ Spots and alerts ▸ Open Spotting Network saves its own edits and no more', () => {
  const YES = { takePart: true, showScores: true, consented: true, figures: true, notices: true, watchFields: ['JO'] }
  const osnSwitch = async (name: string) => {
    fireEvent.click(screen.getByRole('tab', { name: 'Spots and alerts' }))
    return screen.findByRole('switch', { name })
  }

  it('a watch list changed elsewhere stays, and only the notices switch moves', async () => {
    openOn({ osn: YES })
    await loaded()
    changedElsewhere({ osn: { ...YES, watchFields: ['JO', 'PM'] } })
    fireEvent.click(await osnSwitch('Opening and closing notices'))
    await save()
    expect(station.osn).toEqual({ ...YES, watchFields: ['JO', 'PM'], notices: false })
  })

  it('and when the form goes whole, the network’s settings still do not', async () => {
    openOn({ osn: YES })
    await loaded()
    changedElsewhere({ ...IC7300, activeRadio: 1, osn: { ...YES, watchFields: ['PM'] } })
    await turnOnQrzUpload()
    await save()
    expect(station.osn).toEqual({ ...YES, watchFields: ['PM'] })
  })

  it('a switch turned off and on before Save does not bring the band figures with it', async () => {
    const notNow = { takePart: false, showScores: true, consented: true, figures: false }
    openOn({ osn: notNow })
    await loaded()
    const scores = await osnSwitch('Show scores')
    fireEvent.click(scores)
    fireEvent.click(scores)
    expect(screen.getByRole('switch', { name: 'Show scores' }).getAttribute('aria-checked')).toBe('true')
    await turnOnQrzUpload()
    await save()
    expect(station.osn).toEqual(notNow)
  })
})

describe('the yes to the band figures, through the real Settings', () => {
  const YES = { takePart: true, showScores: true, consented: true, figures: true, notices: true, watchFields: ['JO'] }
  const osnSwitch = (name: string) => screen.getByRole('switch', { name })
  const openApp = async (osn: Settings['osn']) => {
    openOn({ osn })
    await loaded()
    fireEvent.click(screen.getByRole('tab', { name: 'Spots and alerts' }))
    await screen.findByRole('switch', { name: 'Show scores' })
  }

  it('a switch tried and turned off again before Save stores no consent and no yes', async () => {
    const never = { takePart: false, showScores: false, consented: false, figures: false, notices: true, watchFields: null }
    await openApp(never)
    fireEvent.click(osnSwitch('Share how my calls end'))
    fireEvent.click(osnSwitch('Share how my calls end'))
    await turnOnQrzUpload()
    await save()
    expect(station.osn).toEqual(never)
  })

  it('"Stop using the band figures" and Save stops them and nothing else', async () => {
    await openApp(YES)
    fireEvent.click(screen.getByRole('button', { name: 'Stop using the band figures' }))
    await save()
    expect(station.osn).toEqual({ ...YES, figures: false })
  })

  it('both switches off and Save ends the yes', async () => {
    await openApp(YES)
    fireEvent.click(osnSwitch('Share how my calls end'))
    fireEvent.click(osnSwitch('Show scores'))
    await save()
    expect(station.osn).toEqual({ ...YES, takePart: false, showScores: false, figures: false })
  })

  // A no on "Share what my radio decodes" is the operator's own answer, and the form keeps it until Save. The
  // section is drawn only while its page shows, and the form outlives it: leaving the tab (the section's own
  // "Station settings" link does) and coming back must not forget that the no was given, or another switch
  // turns it back into a yes and Save sends the decodes. Fresh start, and from a saved yes.
  it.each([
    ['fresh start', { takePart: false, showScores: false, consented: false }, ['Show scores']],
    [
      'saved yes',
      { takePart: true, showScores: false, consented: true, figures: true, sendHeard: true },
      ['Share how my calls end', 'Show scores', 'Share how my calls end'],
    ],
  ] as const)('a no on the decodes survives leaving its page and coming back (%s)', async (_, osn, clicks) => {
    await openApp(osn)
    if (!osn.takePart) fireEvent.click(osnSwitch('Share how my calls end'))
    const heard = () => osnSwitch('Share what my radio decodes')
    expect(heard().getAttribute('aria-checked'), 'control: decodes on before the no').toBe('true')
    fireEvent.click(heard())
    expect(heard().getAttribute('aria-checked'), 'control: the no').toBe('false')
    // Leave the page and come back: the section is drawn again, the form keeps its edits.
    fireEvent.click(screen.getByRole('tab', { name: 'You' }))
    await loaded()
    expect(screen.queryByRole('switch', { name: 'Show scores' }), 'control: the section left the screen').toBeNull()
    fireEvent.click(screen.getByRole('tab', { name: 'Spots and alerts' }))
    await screen.findByRole('switch', { name: 'Show scores' })
    for (const name of clicks) fireEvent.click(osnSwitch(name))
    expect(heard().getAttribute('aria-checked'), 'the no was re-ticked after the section was drawn again').toBe('false')
    await save()
    expect((station.osn as Settings['osn'])?.sendHeard, 'Save sent the decodes after a no').not.toBe(true)
  })
})

describe('what the operator changed in the form is what is saved', () => {
  it('over a change made elsewhere to the same field', async () => {
    // Three different values, so the save can be told apart from both the form's load and the
    // change made elsewhere.
    openOn({ fdOperator: 'K1ABC' })
    await loaded()
    changedElsewhere({ fdOperator: 'W9XYZ' })
    fireEvent.click(pageRow('Contests'))
    fireEvent.change(await screen.findByDisplayValue('K1ABC'), { target: { value: 'N0AAA' } })
    await save()
    expect(station.fdOperator).toBe('N0AAA')
  })

  it('and when the radio being operated changed under the form, the form goes whole', async () => {
    // The flat rig fields describe the radio `activeRadio` names: the backend folds them into
    // that radio's profile. After a switch the form has not caught up with, the live flat fields
    // describe the OTHER radio, and a mix of the two would stamp one radio's ports onto the
    // other. So the form is sent as it stands, and the backend's own rule for a form that
    // describes a radio other than the active one applies.
    openOn()
    await loaded()
    changedElsewhere({ ...IC7300, activeRadio: 1 })
    await turnOnQrzUpload()
    await save()
    expect(station.qrzLogbookUpload).toBe(true)
    expect([station.activeRadio, station.serialPort, station.rigModel]).toEqual([0, 'COM3', 1042])
  })
})

// EVERY SECTION'S EDIT STILL SAVES. Save now sends only what the form changed, so an edit made
// somewhere the comparison cannot see would never reach the station. One real control per section
// of the settings registry, edited the way the operator edits it, while the station's value of the
// same field is changed elsewhere as well: the save must carry the EDIT, not what the form loaded
// and not what the station holds. A switch has two values, so there the edit differs from the
// station's value only because it was left where the form loaded it. The sections that never save
// through the form are named with the writer they use instead, and every registry section is in
// exactly one of the two lists.
describe('an edit made in any section of Settings is saved', () => {
  /** The section's own element: its fieldset, or a group's box. */
  const inSection = async (id: string) => {
    const at = await waitFor(() => {
      const el = document.getElementById(`settings-${id}`)
      if (!el) throw new Error(`section ${id} is not on screen`)
      return el
    })
    openSettled()
    return within(at)
  }
  const clickIn = (id: string, role: ByRoleMatcher, name: string | RegExp) => async () => {
    fireEvent.click((await inSection(id)).getByRole(role, { name }))
  }
  const setIn = (id: string, role: ByRoleMatcher, name: string | RegExp, value: string) => async () => {
    fireEvent.change((await inSection(id)).getByRole(role, { name }), { target: { value } })
  }
  /** A service on Uploads and lookups or Other programs: one line, opened first. */
  const onLine = (id: string, name: string, edit: () => Promise<void>) => async () => {
    await inSection(id)
    await openService(name)
    await edit()
  }
  /** A group that renders its fields only once opened. */
  const opened = (id: string, edit: () => Promise<void>) => async () => {
    fireEvent.click((await inSection(id)).getByRole('button', { expanded: false }))
    await edit()
  }

  interface SectionEdit {
    section: string
    /** The settings the form loads, and the change made elsewhere before Save. */
    load: Partial<Settings>
    elsewhere: Partial<Settings>
    edit: () => Promise<void>
    /** Where the edit lands, and what it must be. */
    saved: (s: Record<string, unknown>) => unknown
    expected: unknown
  }
  /** One field: as loaded, as changed elsewhere, as the edit must save it. */
  const field = (key: keyof Settings, loaded: unknown, live: unknown, expected: unknown) => ({
    load: { [key]: loaded } as Partial<Settings>,
    elsewhere: { [key]: live } as Partial<Settings>,
    saved: (s: Record<string, unknown>) => s[key],
    expected,
  })
  const macros = defaultSettings.macros as unknown as Settings['macros']

  const EDITS: SectionEdit[] = [
    { section: 'operator-radio', ...field('mygrid', 'EN52', 'EN61', 'FN31'), edit: setIn('operator-radio', 'textbox', /^Grid/, 'FN31') },
    { section: 'radios', ...field('simultaneousRadios', false, false, true), edit: clickIn('radios', 'checkbox', 'Run all radios at the same time') },
    { section: 'rig-control', ...field('pttMethod', 'cat', 'rts', 'vox'), edit: setIn('rig-control', 'combobox', /^PTT Method/, 'vox') },
    { section: 'rig-more', ...field('wheelTuneSensitivity', 1, 0.5, 1.5), edit: setIn('rig-more', 'slider', 'Mouse-wheel tuning sensitivity', '1.5') },
    { section: 'rig-advanced', ...field('dataModesPlainSsb', false, false, true), edit: opened('rig-advanced', clickIn('rig-advanced', 'switch', /^Data modes use plain SSB/)) },
    { section: 'audio', ...field('audioIn', 'in-0', 'in-setup', ''), edit: setIn('audio', 'combobox', /^Input Device/, '') },
    { section: 'computer-microphone', ...field('pcMic', false, false, true), edit: clickIn('computer-microphone', 'switch', "Use this computer's microphone") },
    { section: 'headphone-monitor', ...field('monitorEnabled', false, false, true), edit: clickIn('headphone-monitor', 'checkbox', 'Play receive audio on this computer') },
    { section: 'scope-source', ...field('scopeSource', 'radio', 'radio', 'sdrconnect'), edit: setIn('scope-source', 'combobox', /^Draw the scope from/, 'sdrconnect') },
    { section: 'satellite-doppler', ...field('satDopplerOff', false, false, true), edit: clickIn('satellite-doppler', 'checkbox', 'Enable satellite Doppler correction') },
    {
      section: 'rotator',
      ...field('rotatorPort', '', 'COM5', 'COM7'),
      load: { rotatorModel: 601, rotatorPort: '' }, // the port field shows once a rotator is chosen
      edit: setIn('rotator', 'textbox', 'Rotator serial port', 'COM7'),
    },
    { section: 'amplifier', ...field('ampModel', '', 'kpa', 'spe'), edit: setIn('amplifier', 'combobox', 'Amplifier', 'spe') },
    { section: 'transmit-limits', ...field('bandEdgeTones', true, true, false), edit: clickIn('transmit-limits', 'switch', /^Band-edge tones/) },
    { section: 'power', ...field('tunePowerPct', 10, 15, 20), edit: setIn('power', 'spinbutton', /^Tune power \(%\)/, '20') },
    { section: 'who-may-transmit', ...field('catBrokerPtt', false, false, true), load: { catBroker: true, catBrokerPtt: false }, edit: clickIn('who-may-transmit', 'switch', /^Other programs may key/) },
    { section: 'rig-sharing', ...field('catBroker', false, false, true), edit: clickIn('rig-sharing', 'switch', /^Share this radio/) },
    { section: 'tci-share', ...field('tciServer', false, false, true), edit: clickIn('tci-share', 'switch', 'Share by TCI') },
    { section: 'other-logs', ...field('freedvLog', false, false, true), edit: clickIn('other-logs', 'switch', /^Accept contacts other programs log/) },
    { section: 'digital-ft8-ft4', ...field('cqMaxCalls', 5, 7, 9), edit: async () => {
      fireEvent.change(document.querySelector('#settings-digital-ft8-ft4 [data-setting="cqMaxCalls"]')!, { target: { value: '9' } })
    } },
    { section: 'jt65', ...field('jt65Submode', 0, 1, 2), edit: setIn('jt65', 'combobox', /^Submode \(tone spacing\)/, '2') },
    { section: 'msk144', ...field('msk144PeriodS', 15, 10, 30), edit: setIn('msk144', 'combobox', /^T\/R period/, '30') },
    { section: 'beacons-wspr-fst4w', ...field('beaconPowerDbm', 23, 27, 30), edit: setIn('beacons-wspr-fst4w', 'spinbutton', /^Transmit power \(dBm\)/, '30') },
    { section: 'fst4', ...field('fst4PeriodS', 120, 60, 300), edit: setIn('fst4', 'combobox', /^T\/R period/, '300') },
    { section: 'q65', ...field('q65PeriodS', 60, 30, 120), edit: setIn('q65', 'combobox', /^T\/R period/, '120') },
    {
      section: 'quick-reply-macros',
      load: { macros: { ...macros, chat: ['73'] } },
      elsewhere: { macros: { ...macros, chat: ['GL'] } },
      saved: (s) => (s.macros as Settings['macros']).chat,
      expected: ['TNX', '73'],
      edit: setIn('quick-reply-macros', 'textbox', /^Chat/, 'TNX, 73'),
    },
    { section: 'phone', ...field('phoneMode', 'ssb', 'ssb', 'fm'), edit: setIn('phone', 'combobox', /^Phone mode/, 'fm') },
    { section: 'cw', ...field('cwPitchHz', 600, 650, 700), edit: setIn('cw', 'spinbutton', /^Sidetone pitch \(Hz\)/, '700') },
    { section: 'rtty', ...field('rttyRxAutoArm', true, true, false), edit: clickIn('rtty', 'switch', /^Start receiving when RTTY opens/) },
    { section: 'psk', ...field('pskRxAutoArm', true, true, false), edit: clickIn('psk', 'switch', /^Start receiving when PSK opens/) },
    { section: 'js8', ...field('js8Speed', 1, 2, 3), edit: setIn('js8', 'combobox', /^Transmit speed/, '3') },
    { section: 'sstv', ...field('sstvRxAutoArm', true, true, false), edit: clickIn('sstv', 'switch', /^Start receiving when SSTV opens/) },
    { section: 'aprs', ...field('aprsComment', 'Nexus APRS', 'Mobile', 'Portable'), edit: setIn('aprs', 'textbox', /^Beacon comment/, 'Portable') },
    {
      section: 'working-frequencies',
      ...field('workingFrequencies', [], [{ band: '40m', mode: 'FT8', mhz: 7.074 }], [{ band: '20m', mode: 'FT8', mhz: 14.074 }]),
      edit: clickIn('working-frequencies', 'button', 'Add override'),
    },
    { section: 'pounce', ...field('pounceThreshold', 'off', 'atno', 'atnoOrZone'), edit: setIn('pounce', 'combobox', /^Alert me for/, 'atnoOrZone') },
    { section: 'alerts', ...field('alertMyCall', true, true, false), edit: clickIn('alerts', 'switch', /^My call/) },
    { section: 'alert-sounds', ...field('alertCqSound', true, true, false), edit: clickIn('alert-sounds', 'switch', /^CQ calls/) },
    { section: 'screen-reader', ...field('announceVerbosity', 'needed', 'off', 'all'), edit: setIn('screen-reader', 'combobox', /^Announce decodes/, 'all') },
    { section: 'logbook-history', ...field('historySnapshotDays', 90, 30, 45), edit: setIn('logbook-history', 'spinbutton', /^Keep deleted contacts/, '45') },
    { section: 'callbook', ...field('callbookCacheDays', 30, 60, 14), edit: setIn('callbook', 'spinbutton', /^Keep answers for/, '14') },
    { section: 'connections-b4', ...field('b4MatchMode', false, false, true), edit: clickIn('connections-b4', 'switch', /^Match mode too/) },
    { section: 'wsjtx-udp', ...field('wsjtxUdp', false, false, true), edit: onLine('wsjtx-udp', 'WSJT-X', clickIn('wsjtx-udp', 'switch', /^WSJT-X UDP API/)) },
    { section: 'hrd-logging', ...field('hrdLogging', false, false, true), edit: onLine('hrd-logging', 'HRD Logbook', async () => {
      fireEvent.click((await inSection('hrd-logging')).getAllByRole('switch')[0])
    }) },
    { section: 'spot-sources', ...field('clusterSsid', '', '5', '7'), edit: async () => {
      const row = (await inSection('spot-sources')).getByText(EN['settings.integrations.clusterSsid.label'], { selector: '.settings-label' })
      fireEvent.change(row.closest('.settings-field')!.querySelector('input')!, { target: { value: '7' } })
    } },
    { section: 'propagation', ...field('openingRegional', false, false, true), edit: clickIn('propagation', 'switch', /./) },
    { section: 'fault-logs', ...field('writeAllTxt', false, false, true), edit: clickIn('fault-logs', 'switch', /ALL\.TXT/) },
    { section: 'qso-recording', ...field('saveQsoWav', false, false, true), edit: clickIn('qso-recording', 'switch', /./) },
    { section: 'antenna-gain', ...field('antTxGainDbi', 0, 3, 6), edit: setIn('antenna-gain', 'spinbutton', 'Antenna gain (dBi)', '6') },
    { section: 'dxkeeper', ...field('dxkeeperHost', '', '10.0.0.2', '10.0.0.9'), edit: onLine('dxkeeper', 'DXKeeper (DXLab Suite)', setIn('dxkeeper', 'textbox', /^DXKeeper host/, '10.0.0.9')) },
    { section: 'adif-tcp', ...field('adifTcpHost', '', '10.0.0.2', '10.0.0.9'), edit: onLine('adif-tcp', EN['settings.adifTcp.legend'], setIn('adif-tcp', 'textbox', /^Logger host/, '10.0.0.9')) },
    { section: 'n3fjp', ...field('n3fjpHost', '', '10.0.0.2', '10.0.0.9'), edit: onLine('n3fjp', EN['settings.n3fjp.legend'], setIn('n3fjp', 'textbox', /^N3FJP host/, '10.0.0.9')) },
    { section: 'open-spotting-network', ...field('osn', { takePart: false, showScores: false }, { takePart: false, showScores: false }, { takePart: true, showScores: false, consented: true, figures: true, sendHeard: true }), edit: clickIn('open-spotting-network', 'switch', 'Share how my calls end') },
    { section: 'n1mm', ...field('n1mmAddr', '', '10.0.0.2:12060', '10.0.0.9:12060'), edit: onLine('n1mm', EN['settings.n1mm.legend'], setIn('n1mm', 'textbox', /^N1MM contact broadcast address/, '10.0.0.9:12060')) },
    { section: 'lotw-users', ...field('lotwMaxAgeDays', 365, 90, 180), edit: setIn('lotw-users', 'spinbutton', /^Count as a LoTW user/, '180') },
    { section: 'confirmations', ...field('lotwUsername', 'KD9TAW', 'KD9TAW/P', 'KD9TAW/M'), edit: onLine('confirmations', 'LoTW', setIn('confirmations', 'textbox', /^LoTW username/, 'KD9TAW/M')) },
    { section: 'contest-pick', ...field('fdEvent', 'arrlfd', 'wfd', 'ohqp'), edit: async () => {
      await inSection('contest-pick')
      pickContest('Ohio QSO Party')
    } },
    // Your station data is a contest's group, so a contest is the pick it loads with.
    { section: 'contest-station', ...field('contestQthState', '', 'WI', 'IL'), load: { contestQthState: '', fdEvent: 'ohqp' }, elsewhere: { contestQthState: 'WI', fdEvent: 'ohqp' }, edit: setIn('contest-station', 'textbox', /^State or province/, 'il') },
    { section: 'contest-category', ...field('unassistedMode', false, false, true), edit: clickIn('contest-category', 'switch', 'Declare an unassisted contest entry') },
    { section: 'scp-call-history', ...field('scpEnabled', true, true, false), edit: clickIn('scp-call-history', 'switch', 'Super Check Partial') },
    { section: 'contest-keys', ...field('contestEsmCw', false, false, true), edit: clickIn('contest-keys', 'switch', 'ESM in the CW cockpit') },
    { section: 'field-day', ...field('fdClass', '1A', '3A', '2A'), edit: setIn('field-day', 'textbox', /^FD Class/, '2a') },
    { section: 'field-day-identity', ...field('fdOperator', 'K1ABC', 'W9XYZ', 'N0AAA'), edit: setIn('field-day-identity', 'textbox', /^Operator at the key/, 'N0AAA') },
    {
      section: 'field-day-club',
      ...field('fdEventName', '', 'Club FD', 'Nexus FD'),
      // No accessible name on this input (its label is a <span> in a <div>): found by that caption.
      edit: async () => {
        const input = (await inSection('field-day-club'))
          .getByText('Event name', { selector: '.settings-label' })
          .closest('.settings-field')!
          .querySelector('input') as HTMLInputElement
        fireEvent.change(input, { target: { value: 'Nexus FD' } })
      },
    },
    { section: 'connect-web', ...field('connectWeb', false, false, true), edit: clickIn('connect-web', 'switch', 'Serve Conditions on the local network') },
  ]

  /** Sections whose controls never save through the form, and what they save through instead. */
  const NOT_THE_FORM: Record<string, string> = {
    'home-chain': 'nothing: it shows how the station stands, and its presses go to other sections',
    'home-needs': 'nothing: links to the lines that cure a fault',
    'home-safety': 'nothing: the values as saved, and a link',
    'home-checks': 'nothing: read-outs and links',
    'remote-access': 'its own pairing and access verbs',
    'computer-sound': 'nothing of its own: a heading over two sections that each have a row above',
    'weak-signal': 'nothing of its own: a heading over five sections that each have a row above',
    profiles: 'named configurations kept on this computer; Load merges one over a fresh read',
    'orbital-elements': 'the orbital-element download and import verbs',
    connections: 'the credential verbs; the rest is connection status',
    'callsign-state': 'a download verb',
    'country-file': 'a download verb',
    'contest-rules-updates': 'a download verb',
    'iota-list': 'its own consent verb, kept beside the downloaded list',
    workspace: 'display preferences kept on this computer',
    theme: 'display preferences kept on this computer',
    colours: 'display preferences kept on this computer',
    highlighting: 'the decode highlighting list, a display preference kept on this computer',
    'waterfall-scopes': 'display preferences kept on this computer',
    'map-globe': 'display preferences kept on this computer',
    windows: 'whether the windows open at the last quit reopen at start, kept on this computer',
    'logbook-display': 'the Logbook columns’ one writer, and the station card kept on this computer',
    'radio-routing': 'the band and rule verbs, each saved at once',
    'log-line': 'the QSY wipe, kept on this computer',
    performance: 'display preferences kept on this computer',
    'app-updates': 'setBetaUpdates, the beta channel’s one writer',
    'start-at-sign-in': 'setLaunchAtLogin, the login entry’s one writer',
    'this-computer': 'setClientAudio, kept in this computer’s own file and never sent to the station',
    'data-folder': 'setDataFolder',
    'log-copy': 'kept beside the log, through its own verbs',
    'shared-log': 'the share, stop-sharing and stop-logging verbs, each asked first',
    configurations: 'the backup, restore and reset verbs',
    // Contest mode, the one field it saved through the form, is on the Contests page now.
    'about-nexus': 'nothing: the legal notices',
    features: 'which sections show and the goal profile, kept on this computer (useFeatures)',
  }

  it('names every section of the registry exactly once', () => {
    const named = [...EDITS.map((e) => e.section), ...Object.keys(NOT_THE_FORM)].sort()
    expect(named).toEqual(SETTINGS_SECTIONS.map((s) => s.id).sort())
  })

  it.each(EDITS)('$section', async ({ section, load, elsewhere, edit, saved, expected }) => {
    openOn(load)
    await loaded()
    changedElsewhere(elsewhere)
    const tab = SETTINGS_SECTIONS.find((s) => s.id === section)!.tab
    fireEvent.click(pageRow(SETTINGS_TABS.find((t) => t.id === tab)!.label))
    await edit()
    await save()
    expect(saved(station)).toEqual(expected)
  })
})

// A RADIO'S OWN SETTINGS ARE CHANGED ELSEWHERE TOO: the radio setup's "Audio and keying" step writes
// a radio's sound cards and keying through the per-radio verb while this form is open. Saving the
// form sent the radio it describes whole, so its copy of each of that radio's fields went back over
// the newer ones — a sound card picked in the setup was gone at the next Save of anything at all.
// The per-radio verb here is a live one too: it applies the patch to that radio, and to the flat
// copy when the radio is the one in use, as `Engine::update_radio_profile` does.
describe("a radio's settings changed elsewhere survive a save of the form", () => {
  const applyToRadio = (id: number, change: Record<string, unknown>) => {
    const radios = (station.radios as Record<string, unknown>[]).map((r) => (r.id === id ? { ...r, ...structuredClone(change) } : r))
    station = { ...station, radios, ...(station.activeRadio === id ? structuredClone(change) : {}) }
  }
  beforeEach(() => {
    api.get('updateRadioProfile').mockImplementation((id: number, patch: Record<string, unknown>) => {
      applyToRadio(id, patch)
      return Promise.resolve(null)
    })
  })
  const radioNamed = (id: number) => (station.radios as Record<string, unknown>[]).find((r) => r.id === id)!
  const editIc7300 = async () => {
    fireEvent.click(screen.getByRole('tab', { name: 'Radio' }))
    fireEvent.click((await screen.findAllByRole('button', { name: 'Edit' }))[0])
    await screen.findByText(/Editing IC-7300/)
  }
  /** The footer Save, and the whole of it: the per-radio write follows the settings write. */
  const saveAll = async () => {
    await save()
    await screen.findByText(/^Saved/)
  }

  it('the radio being edited, not the one in use: its transmit sound card set elsewhere stays', async () => {
    openOn()
    await loaded()
    await editIc7300()
    applyToRadio(1, { audioOut: 'out-setup' })
    await turnOnQrzUpload()
    await saveAll()
    expect(station.qrzLogbookUpload).toBe(true)
    expect(radioNamed(1).audioOut).toBe('out-setup')
  })

  it('the radio in use: its transmit sound card set elsewhere stays', async () => {
    openOn()
    await loaded()
    applyToRadio(0, { audioOut: 'out-setup' })
    await turnOnQrzUpload()
    await saveAll()
    expect(station.qrzLogbookUpload).toBe(true)
    expect([radioNamed(0).audioOut, station.audioOut]).toEqual(['out-setup', 'out-setup'])
  })

  it("the operator's own edit of the radio is saved, and only that field of it", async () => {
    openOn()
    await loaded()
    await editIc7300()
    applyToRadio(1, { audioIn: 'in-setup', pttMethod: 'vox' })
    fireEvent.click(screen.getByRole('tab', { name: 'Radio' }))
    fireEvent.change(within(await waitFor(() => { const el = document.getElementById('settings-audio'); expect(el).not.toBeNull(); return el! })).getAllByRole('combobox')[1], { target: { value: '' } })
    // Only the radio's own save goes out: nothing of the station's changed.
    await pressSaves()
    await waitFor(() => expect([radioNamed(1).audioOut, radioNamed(1).audioIn, radioNamed(1).pttMethod]).toEqual(['', 'in-setup', 'vox']))
    // …and the radio in use is not touched by it.
    expect([radioNamed(0).audioOut, station.audioOut]).toEqual(['out-0', 'out-0'])
  })

  // The two confirmation downloads save the form first, station-wide only. With another radio open
  // for Edit, the form's copy of the radio in use differs from the radio on the form, so every field
  // where the two radios differ read as a change and the copy went back over the radio in use: the
  // cockpit's drive and a sound card set since, reverted by a download.
  it.each([['Download confirmations'], ['Sync eQSL now']])(
    '%s while another radio is open for Edit leaves the radio in use as it is now',
    async (button) => {
      openOn({ radios: [FTDX10, { ...IC7300, txLevel: 0.8 }] as never })
      await loaded()
      await editIc7300()
      applyToRadio(0, { txLevel: 0.5, audioOut: 'out-setup' })
      await turnOnQrzUpload()
      const writes = api.get('setSettings').mock.calls.length
      await openService(button === 'Sync eQSL now' ? 'eQSL' : 'LoTW')
      fireEvent.click(await screen.findByRole('button', { name: button }))
      await waitFor(() => expect(api.get('setSettings').mock.calls.length).toBe(writes + 1))
      expect(station.qrzLogbookUpload).toBe(true)
      expect([station.txLevel, station.audioOut, station.serialPort, station.rigModel]).toEqual([0.5, 'out-setup', 'COM3', 1042])
      expect([radioNamed(0).txLevel, radioNamed(0).audioOut]).toEqual([0.5, 'out-setup'])
    },
  )

  it("a sound card set in the radio setup shows in the form, and the form's next Save keeps it", async () => {
    openOn()
    await loaded()
    await editIc7300()
    fireEvent.click(screen.getByRole('button', { name: 'Set up radios…' }))
    await screen.findByRole('heading', { name: 'Your radios' })
    while (!screen.queryByRole('heading', { name: 'Audio and keying' })) fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    fireEvent.change(screen.getAllByRole('combobox', { name: 'Output Device (TX)' })[1], { target: { value: '' } })
    while (screen.queryByRole('button', { name: 'Next' })) fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    fireEvent.click(screen.getByRole('button', { name: 'Finish' }))
    await waitFor(() => expect(radioNamed(1).audioOut).toBe(''))
    fireEvent.click(screen.getByRole('tab', { name: 'Radio' }))
    const tx = () => within(document.getElementById('settings-audio')!).getAllByRole('combobox')[1] as HTMLSelectElement
    await waitFor(() => expect(tx().value).toBe(''))
    await turnOnQrzUpload()
    await saveAll()
    expect([station.qrzLogbookUpload, radioNamed(1).audioOut]).toEqual([true, ''])
  })
})

// A memory's repeater shift ends with its band (`rptrMemoryMhz`, the memory's frequency); one set by hand stays.
it('a repeater shift set by hand after a memory is no longer the memory’s', async () => {
  openOn({ phoneMode: 'fm', rptrShift: 'minus', ctcssToneHz: 100, rptrMemoryMhz: 146.94 })
  await loaded()
  fireEvent.click(pageRow('Phone'))
  fireEvent.change(await screen.findByRole('combobox', { name: /Repeater shift/ }), { target: { value: 'plus' } })
  await save()
  expect(station).toMatchObject({ rptrShift: 'plus', ctcssToneHz: 100, rptrMemoryMhz: 0 })
})

// The tone of a memory, changed: it still ends with the memory's band.
it('a CTCSS tone changed on a memory’s repeater stays the memory’s', async () => {
  openOn({ phoneMode: 'fm', rptrShift: 'minus', ctcssToneHz: 103.5, rptrMemoryMhz: 146.94 })
  await loaded()
  fireEvent.click(pageRow('Phone'))
  fireEvent.change(await screen.findByRole('combobox', { name: /CTCSS/ }), { target: { value: '100' } })
  await save()
  expect(station).toMatchObject({ rptrShift: 'minus', ctcssToneHz: 100, rptrMemoryMhz: 146.94 })
})
