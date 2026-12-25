// @vitest-environment jsdom
//
// SET BESIDE A PASSWORD SAVES THE NAME WITH IT (#754). SET used to keep the password and say "saved" while the user name
// in the box above waited for Apply; leaving Settings then dropped the name, and the lookup said no login was set up.
// Each service whose login is a name and a secret is held to the same promises here. Stand-ins only.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, cleanup, fireEvent, act } from '@testing-library/react'
import { findPageRow } from './settingsPages.testkit'
import { SettingsPanel } from './SettingsPanel'
import { pushToast } from '../toast'
import { SETTINGS_TABS } from '../settings/registry'
import { openSettled } from './settingsSave.testkit'
import { t } from '../i18n'
import { LOGIN_NAMES } from '../settings/howSaves'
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
vi.mock('../toast', async (importOriginal) => {
  const { failureText } = await importOriginal<typeof import('../toast')>()
  const pushToast = vi.fn()
  return {
    pushToast,
    failureText,
    withErrorToast: async (fn: () => Promise<unknown>, words: string) => {
      try {
        return await fn()
      } catch (err) {
        pushToast(failureText(words, err), 'error')
        return null
      }
    },
  }
})
const stream = vi.hoisted(() => ({ on: false, watched: false, driving: false }))
vi.mock('../remote-native/stream-input', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  isStreamInput: () => stream.on,
}))
vi.mock('../remote-native/stream-watched', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useStreamWatched: () => stream.watched,
}))
vi.mock('../features/durableStore', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  drivesAnotherStation: () => stream.driving,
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
  const features = {
    enabled: () => true,
    setEnabled: vi.fn(),
    all: () => [],
    profile: 'full',
    setProfile: vi.fn(),
  } as unknown as FeaturesApi
  const page = (radio: number) => (
    <SettingsPanel
      target={target}
      activeRadioId={radio}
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
  const r = render(page(0))
  return { ...r, showRadio: (radio: number) => r.rerender(page(radio)) }
}


// jsdom has none; a deep link scrolls to its section.
Element.prototype.scrollIntoView = () => {}

beforeEach(() => {
  localStorage.clear()
  Object.assign(stream, { on: false, watched: false, driving: false })
  vi.mocked(pushToast).mockClear()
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
    station = structuredClone(s)
    return {}
  })
  api.get('updateRadioProfile').mockImplementation(async (id: number, patch: Record<string, unknown>) => {
    station = { ...station, radios: (station.radios as { id: number }[]).map((r) => (r.id === id ? { ...r, ...patch } : r)) }
    return {}
  })
  api.get('testCat').mockResolvedValue({ ok: true, detail: '14.074' })
})
afterEach(cleanup)

const openTab = async (id: string) => {
  const label = SETTINGS_TABS.find((t) => t.id === id)!.label
  fireEvent.click(await findPageRow(label))
}

const SECRET = 'FAKE-PASSWORD'
const turns = () => act(async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0)) })
const type = (el: HTMLInputElement, text: string) => {
  el.focus()
  for (let i = 1; i <= text.length; i++) fireEvent.change(el, { target: { value: text.slice(0, i) } })
}
const boxOf = (key: string): HTMLInputElement => {
  const label = [...document.querySelectorAll('.settings-label')].find((l) => l.textContent?.trim() === t(key as never))
  const el = label?.closest('.settings-field')?.querySelector('input')
  if (!el) throw new Error('no box: ' + t(key as never))
  return el as HTMLInputElement
}
/** Type the secret and press the SET beside it. */
const pressSet = async (pw: HTMLInputElement) => {
  type(pw, SECRET)
  fireEvent.click([...pw.closest('.settings-input-row')!.querySelectorAll('button')].find((b) => b.textContent === t('settings.confirmations.credential.set.action'))!)
  await turns()
}
const said = () => vi.mocked(pushToast).mock.calls.map((c) => String(c[0]))
const good = () => vi.mocked(pushToast).mock.calls.filter((c) => c[1] === 'success').map((c) => String(c[0]))
const bar = () => document.querySelector('.settings-savebar')?.textContent ?? ''
/** The secret went to the keychain's own command and nowhere else. */
const secretOnlyIn = (cmd: string) => {
  for (const [name, spy] of Object.entries(api.spies)) {
    if (name !== cmd) expect(JSON.stringify(spy.mock.calls), name).not.toContain(SECRET)
  }
  expect(said().join()).not.toContain(SECRET)
}

const c = 'settings.confirmations.'
const LOGINS = [
  ['qrz', 'qrzUsername', `${c}qrz.username.label`, `${c}qrz.password.placeholder`, 'setQrzPassword', 'settings.connections.qrz.password.saved'],
  ['hamqth', 'hamqthUsername', `${c}hamqth.username.label`, `${c}hamqth.password.placeholder`, 'setHamqthPassword', 'settings.connections.hamqth.password.saved'],
  ['lotw', 'lotwUsername', `${c}lotw.username.label`, `${c}lotw.password.placeholder`, 'setLotwPassword', 'settings.connections.lotw.password.saved'],
  ['eqsl', 'eqslUsername', `${c}eqsl.username.label`, `${c}eqsl.password.placeholder`, 'setEqslPassword', 'settings.connections.eqsl.password.saved'],
  ['clublog', 'clublogEmail', `${c}clublog.email.label`, `${c}clublog.password.placeholder`, 'setClublogPassword', 'settings.connections.clublog.password.saved'],
  ['cloudlog', 'cloudlogUrl', `${c}cloudlog.url.label`, `${c}cloudlog.apiKey.placeholder`, 'setCloudlogKey', 'settings.connections.cloudlog.key.saved'],
] as const

it('every service whose login waits for Apply is tried below', () => {
  expect(Object.keys(LOGIN_NAMES).sort()).toEqual([...LOGINS.map(([group]) => group), 'radio'].sort())
  for (const [group, key] of LOGINS) expect(LOGIN_NAMES[group]).toEqual([key])
})

describe.each(LOGINS)('SET on the %s login', (_group, key, nameLabel, secretBox, cmd, savedWords) => {
  const VALUE = key === 'cloudlogUrl' ? 'https://log.example.invalid' : 'lz0test@example.invalid'
  const EMPTY = { lotwUsername: '', eqslUsername: '', qrzUsername: '', hamqthUsername: '', clublogEmail: '', cloudlogUrl: '', eqslUpload: false, clublogUpload: false }
  const open = async (held: Record<string, unknown> = {}) => {
    const r = openOn({ ...EMPTY, ...held } as never)
    await turns()
    await openTab('uploads')
    await turns()
    openSettled()
    await turns()
    return r
  }
  const secret = () => document.querySelector<HTMLInputElement>(`input[placeholder="${t(secretBox as never)}"]`)!
  const nothingStored = () => {
    expect(api.get(cmd)).not.toHaveBeenCalled()
    expect(station[key]).toBe('')
    expect([station.eqslUpload, station.clublogUpload]).toEqual([false, false])
    expect(good()).toEqual([])
    expect(secret().value, 'the password stays in its box, to press Set again').toBe(SECRET)
  }

  it('keeps the name with it: typed, SET, left at once', async () => {
    const r = await open()
    type(boxOf(nameLabel), VALUE)
    await pressSet(secret())
    r.unmount()
    await turns()
    expect(station[key]).toBe(VALUE)
    expect(api.get(cmd).mock.calls.map((a) => a[0])).toEqual([SECRET])
    expect(Math.min(...api.get('setSettings').mock.invocationCallOrder), 'the name first').toBeLessThan(api.get(cmd).mock.invocationCallOrder[0])
    expect(good()).toEqual([t('settings.saving.saved', { name: t(nameLabel as never) }), t(savedWords as never)])
    expect(said().some((m) => m.startsWith('Not s'))).toBe(false)
    secretOnlyIn(cmd)
  })
  it('with the name saved before, keeps the password alone', async () => {
    await open({ [key]: VALUE })
    await pressSet(secret())
    expect(api.get(cmd).mock.calls.map((a) => a[0])).toEqual([SECRET])
    expect(good()).toEqual([t(savedWords as never)])
  })
  it.each([['empty', ''], ['only spaces', '  ']])('with the name box %s, asks for it and stores nothing', async (_what, typed) => {
    await open()
    if (typed) type(boxOf(nameLabel), typed)
    await pressSet(secret())
    nothingStored()
    expect(said().join()).toContain(t('settings.confirmations.credential.nameFirst', { names: t(nameLabel as never) }))
    secretOnlyIn(cmd)
  })
  it('when the station refuses the name, says why and stores nothing', async () => {
    await open()
    type(boxOf(nameLabel), VALUE)
    api.get('setSettings').mockRejectedValue('the settings file is read-only')
    await pressSet(secret())
    nothingStored()
    expect(said().join()).toContain(t('settings.saving.refused', { names: t(nameLabel as never) }))
    expect(said().join()).toContain('the settings file is read-only')
  })
  it('when the keychain refuses, never says the password is saved', async () => {
    await open()
    type(boxOf(nameLabel), VALUE)
    api.get(cmd).mockRejectedValue("couldn't save to the system keychain: locked")
    await pressSet(secret())
    expect(good()).not.toContain(t(savedWords as never))
    expect(said().join()).toContain("couldn't save to the system keychain: locked")
    expect(secret().value).toBe(SECRET)
    expect([station.eqslUpload, station.clublogUpload]).toEqual([false, false])
    secretOnlyIn(cmd)
  })
  it.each(['on', 'watched', 'driving'] as const)('where no password may be set (%s), the name is not saved either', async (how) => {
    await open()
    type(boxOf(nameLabel), VALUE)
    type(secret(), SECRET)
    if (how !== 'on') {
      // Another change on the page draws it again.
      stream[how] = true
      type(secret(), SECRET)
    }
    stream.on = how === 'on'
    fireEvent.click([...secret().closest('.settings-input-row')!.querySelectorAll('button')][0])
    stream.on = false
    await turns()
    nothingStored()
    expect(said().join()).toContain(t(how === 'driving' ? 'client.refused.shackOnly' : 'remote.lan.keysLockedWhileStreamed'))
  })
  it('sends nothing that waits in another group', async () => {
    const [other, otherLabel] = key === 'lotwUsername' ? ['qrzUsername', `${c}qrz.username.label`] : ['lotwUsername', `${c}lotw.username.label`]
    await open()
    type(boxOf(otherLabel), 'waits')
    type(boxOf(nameLabel), VALUE)
    await pressSet(secret())
    expect(station[key]).toBe(VALUE)
    expect(station[other]).toBe('')
    expect(bar()).toContain(t(otherLabel as never))
  })
})

describe('SET on the Icom network radio', () => {
  const l = 'settings.rigControl.icomLan.'
  const IC7760 = { ...FTDX10, rigModel: 3092, rigModelName: 'Icom IC-7760', icomLanHost: '', icomLanUser: '', icomLanPort: 50001 }
  const ON_LAN = { ...IC7760, rigConn: 'icomlan', icomLanHost: '192.0.2.10', icomLanUser: 'old-user' }
  const secret = () => document.querySelector<HTMLInputElement>(`input[placeholder="${t('settings.rigControl.icomLan.password.placeholder')}"]`)!
  const conn = () => [...document.querySelectorAll('select')].find((s) => [...s.options].some((o) => o.value === 'icomlan'))!
  const open = async (active: Record<string, unknown>, other: Record<string, unknown> = IC7300) => {
    const r = openOn({ ...active, radios: [active, other] } as never)
    await turns()
    await openTab('radio')
    await turns()
    openSettled()
    await turns()
    return r
  }
  const pick = async () => {
    fireEvent.change(conn(), { target: { value: 'icomlan' } })
    await turns()
  }

  const first = (...keys: string[]) => t('settings.rigControl.icomLan.password.applyFirst', { names: keys.map((k) => t(`${l}${k}.label` as never)).join(', ') })
  const nothingStored = () => {
    expect(api.get('setIcomLanPassword')).not.toHaveBeenCalled()
    expect(api.get('setSettings')).not.toHaveBeenCalled()
    expect(api.get('updateRadioProfile')).not.toHaveBeenCalled()
    expect(api.get('testCat')).not.toHaveBeenCalled()
    expect(good()).toEqual([])
    expect(secret().value, 'the password stays in its box').toBe(SECRET)
  }
  it('with the address and the user applied, keeps the password and connects to nothing', async () => {
    await open(ON_LAN)
    await pressSet(secret())
    expect(api.get('setIcomLanPassword').mock.calls).toEqual([[0, SECRET]])
    expect(api.get('setSettings')).not.toHaveBeenCalled()
    expect(api.get('testCat')).not.toHaveBeenCalled()
    expect(good()).toEqual([t('settings.rigControl.icomLan.password.setDone')])
    secretOnlyIn('setIcomLanPassword')
  })
  it.each([
    ['connected that way', ON_LAN, 0],
    ['not connected that way yet', IC7760, 0],
  ])('on a radio %s, with its address and user waiting for Apply, stores nothing and says what comes first', async (_what, radio) => {
    await open(radio)
    await pick()
    type(boxOf(`${l}host.label`), '192.0.2.20')
    type(boxOf(`${l}user.label`), 'net-user')
    await pressSet(secret())
    nothingStored()
    expect(said().join()).toContain(first('host', 'user'))
    expect(bar()).toContain(t(`${l}host.label` as never))
  })
  it('the same for the port alone', async () => {
    await open(ON_LAN)
    type(boxOf(`${l}port.label`), '50011')
    await pressSet(secret())
    nothingStored()
    expect(said().join()).toContain(first('port'))
  })
  it('Apply under way and the address corrected: the corrected one still waits for its own Apply', async () => {
    await open(IC7760)
    await pick()
    type(boxOf(`${l}host.label`), '192.0.2.20')
    type(boxOf(`${l}user.label`), 'net-user')
    const go = hold('setSettings')
    apply()
    await turns()
    type(boxOf(`${l}host.label`), '192.0.2.99')
    await pressSet(secret())
    await go()
    expect([station.rigConn, station.icomLanHost]).toEqual(['icomlan', '192.0.2.20'])
    expect(api.get('setIcomLanPassword')).not.toHaveBeenCalled()
    expect(said().join()).toContain(first('host'))
  })
  it('keeps it for the radio that is picked, not the one in use', async () => {
    await open(FTDX10, { ...ON_LAN, id: 1, name: 'Shack 7760', rigctldPort: 4534, rotctldPort: 4535 })
    fireEvent.click([...document.querySelectorAll('button')].find((b) => b.textContent === 'Edit')!)
    await turns()
    openSettled()
    await pressSet(secret())
    expect(api.get('setIcomLanPassword').mock.calls).toEqual([[1, SECRET]])
    expect(api.get('setSettings')).not.toHaveBeenCalled()
  })
  it('the address changed in another window: nothing is stored', async () => {
    await open(ON_LAN)
    station = { ...station, icomLanHost: '192.0.2.77' }
    await pressSet(secret())
    nothingStored()
    expect(said().join()).toContain('192.0.2.77' === boxOf(`${l}host.label`).value ? t(`${l}host.label` as never) : 'the box must show the station address')
  })
  it.each([
    ['no address', '', 'net-user', () => t('settings.confirmations.credential.nameFirst', { names: t(`${l}host.label` as never) })],
    ['no user name', '192.0.2.20', '', () => t('settings.confirmations.credential.nameFirst', { names: t(`${l}user.label` as never) })],
    ['neither', '', '', () => t('settings.confirmations.credential.nameFirst', { names: `${t(`${l}host.label` as never)}, ${t(`${l}user.label` as never)}` })],
    ['an address that is none', 'my-radio', 'net-user', () => t('settings.radio.check.icomLanAddress', { example: '192.168.1.50' })],
  ])('with %s, says so and stores nothing', async (_what, host, user, words) => {
    await open(IC7760)
    await pick()
    if (host) type(boxOf(`${l}host.label`), host)
    if (user) type(boxOf(`${l}user.label`), user)
    await pressSet(secret())
    expect(api.get('setIcomLanPassword')).not.toHaveBeenCalled()
    expect(api.get('setSettings')).not.toHaveBeenCalled()
    expect(said().join()).toContain(words())
    expect(good()).toEqual([])
  })
})

/** The next answers of `cmd` wait for `go`; what it does, it does then. */
const hold = (cmd: string) => {
  const real = api.get(cmd).getMockImplementation() as (...a: unknown[]) => unknown
  const waiting: (() => void)[] = []
  let open = false
  api.get(cmd).mockImplementation(async (...a: unknown[]) => {
    if (!open) await new Promise<void>((r) => waiting.push(r))
    return real?.(...a) ?? null
  })
  return async () => {
    open = true
    waiting.splice(0).forEach((r) => r())
    await turns()
  }
}
const apply = () => fireEvent.click([...document.querySelectorAll<HTMLButtonElement>('.settings-savebar button')].find((b) => /^Apply/.test(b.textContent ?? ''))!)
const changedSince = (key: string) => t('settings.confirmations.credential.changedSince', { names: t(key as never) })

describe('what was in the login boxes as SET was pressed is what counts', () => {
  const EQSL = `${c}eqsl.username.label`
  const pw = () => document.querySelector<HTMLInputElement>(`input[placeholder="${t(`${c}eqsl.password.placeholder`)}"]`)!
  const ON = t('settings.connections.eqsl.password.saved')
  /** The name the station held at each call of the keychain's command. */
  const keptUnder: unknown[] = []
  const open = async () => {
    keptUnder.length = 0
    const r = openOn({ eqslUsername: 'before', hamqthUsername: '', eqslUpload: false } as never)
    await turns()
    await openTab('uploads')
    await turns()
    openSettled()
    await turns()
    api.get('setEqslPassword').mockImplementation(async () => { keptUnder.push(station.eqslUsername); return null })
    return r
  }
  /** Another login's Apply is under way: its save waits for `go`. */
  const busy = async () => {
    const go = hold('setSettings')
    type(boxOf(`${c}hamqth.username.label`), 'someone')
    apply()
    await turns()
    expect(api.get('setSettings'), 'CONTROL: a save is under way').toHaveBeenCalledTimes(1)
    return go
  }
  const nothingKept = () => {
    expect(keptUnder).toEqual([])
    expect(good()).not.toContain(ON)
    expect(station.eqslUpload).toBe(false)
    expect(station.eqslUsername).toBe('before')
    expect(said().join()).toContain(changedSince(EQSL))
    expect(pw().value, 'the password stays in its box').toBe(SECRET)
  }

  it.each([['emptied', ''], ['typed again part way', 'oth']])('the name %s while another save is under way: nothing is kept, and it says why', async (_what, now) => {
    await open()
    const go = await busy()
    type(boxOf(EQSL), 'right')
    await pressSet(pw())
    fireEvent.change(boxOf(EQSL), { target: { value: now } })
    await go()
    nothingKept()
  })
  it('the radio switched as SET waits: never the old name', async () => {
    const r = await open()
    const go = await busy()
    type(boxOf(EQSL), 'right')
    await pressSet(pw())
    // The switch reads the page again as soon as nothing is being saved.
    fireEvent.change(boxOf(EQSL), { target: { value: 'before' } })
    station = { ...station, activeRadio: 1, ...IC7300 }
    r.showRadio(1)
    await go()
    nothingKept()
  })
  it('the name changed in another window: nothing is kept, and the box shows the name the station has', async () => {
    await open()
    station = { ...station, eqslUsername: 'other-window' }
    await pressSet(pw())
    expect(keptUnder).toEqual([])
    expect(good()).toEqual([])
    expect(said().join()).toContain(changedSince(EQSL))
    expect(boxOf(EQSL).value).toBe('other-window')
    await pressSet(pw())
    expect(keptUnder, 'pressed again, with that name on screen').toEqual(['other-window'])
  })
  it('the name changed elsewhere while the question about old contacts is open: nothing is kept', async () => {
    await open()
    const go = hold('uploadBacklog')
    type(boxOf(EQSL), 'right')
    await pressSet(pw())
    expect(station.eqslUsername, 'CONTROL: the name is saved').toBe('right')
    station = { ...station, eqslUsername: 'other-window' }
    await go()
    expect(keptUnder).toEqual([])
    expect(good()).not.toContain(ON)
  })
  it('the name changed elsewhere while the keychain is slow: never said to be saved or on', async () => {
    await open()
    const go = hold('setEqslPassword')
    type(boxOf(EQSL), 'right')
    await pressSet(pw())
    station = { ...station, eqslUsername: 'other-window' }
    await go()
    expect(good()).not.toContain(ON)
    expect(said().join()).toContain(changedSince(EQSL))
  })
  it('a second SET on the same login waits for the first: the later password is the one kept', async () => {
    await open()
    const go = hold('setEqslPassword')
    type(boxOf(EQSL), 'first')
    await pressSet(pw())
    type(boxOf(EQSL), 'second')
    type(pw(), 'FAKE-SECOND')
    fireEvent.click([...pw().closest('.settings-input-row')!.querySelectorAll('button')][0])
    await turns()
    expect(api.get('setEqslPassword').mock.calls.map((a) => a[0]), 'the first is not answered yet').toEqual([SECRET])
    expect(station.eqslUsername).toBe('first')
    await go()
    expect(api.get('setEqslPassword').mock.calls.map((a) => a[0])).toEqual([SECRET, 'FAKE-SECOND'])
    expect(keptUnder).toEqual(['first', 'second'])
  })
  it('a SET refused at once in between does not let the next one overtake the first', async () => {
    await open()
    const go = hold('setEqslPassword')
    type(boxOf(EQSL), 'right')
    await pressSet(pw())
    fireEvent.change(boxOf(EQSL), { target: { value: '' } })
    await pressSet(pw())
    type(boxOf(EQSL), 'right')
    await pressSet(pw())
    expect(api.get('setEqslPassword').mock.calls.length, 'the first is still being written').toBe(1)
    await go()
    expect(api.get('setEqslPassword').mock.calls.length, 'then the last').toBe(2)
  })
  it('another password typed while the keychain is slow stays in its box', async () => {
    await open()
    const go = hold('setEqslPassword')
    await pressSet(pw())
    type(pw(), 'FAKE-SECOND')
    await go()
    expect(good()).toContain(ON)
    expect(pw().value).toBe('FAKE-SECOND')
  })
})

describe('SET pressed, and Settings left before the answer', () => {
  const EQSL = `${c}eqsl.username.label`
  const pw = () => document.querySelector<HTMLInputElement>(`input[placeholder="${t(`${c}eqsl.password.placeholder`)}"]`)!
  const lost = () => said().filter((m) => m.startsWith('Not sent'))
  const note = () => localStorage.getItem('nexus.settings.waiting') ?? ''
  const open = async () => {
    const r = openOn({ eqslUsername: '' } as never)
    await turns()
    await openTab('uploads')
    await turns()
    openSettled()
    await turns()
    type(boxOf(EQSL), 'right')
    return r
  }
  it.each(['setSettings', 'setEqslPassword'])('%s still under way: only what really happened is said', async (cmd) => {
    const r = await open()
    const go = hold(cmd)
    await pressSet(pw())
    r.unmount()
    await turns()
    expect(lost()).toEqual([])
    expect(note(), 'a Nexus that closes now still says it at its next start').toContain(t(`${c}eqsl.password.label`))
    await go()
    expect(station.eqslUsername).toBe('right')
    expect(good()).toContain(t('settings.connections.eqsl.password.saved'))
    expect(lost()).toEqual([])
    expect(note()).toBe('')
  })
  it('refused after that: the reason is said, once, and never "saved"', async () => {
    const r = await open()
    api.get('setEqslPassword').mockRejectedValue('the keychain is locked')
    const go = hold('setEqslPassword')
    await pressSet(pw())
    r.unmount()
    await go()
    expect(said().filter((m) => m.includes('the keychain is locked'))).toHaveLength(1)
    expect(good()).not.toContain(t('settings.connections.eqsl.password.saved'))
    expect(lost()).toEqual([])
  })
  it('something else typed and not Set is still named', async () => {
    const r = await open()
    const go = hold('setEqslPassword')
    await pressSet(pw())
    type(document.querySelector<HTMLInputElement>(`input[placeholder="${t(`${c}lotw.password.placeholder`)}"]`)!, 'FAKE-OTHER')
    r.unmount()
    await turns()
    expect(lost()).toHaveLength(1)
    expect(lost()[0]).toContain(t(`${c}lotw.password.label`))
    expect(lost()[0]).not.toContain(t(`${c}eqsl.password.label`))
    await go()
  })
  it('an Apply under way is not called unsent either', async () => {
    const r = await open()
    const go = hold('setSettings')
    apply()
    await turns()
    r.unmount()
    await go()
    expect(station.eqslUsername).toBe('right')
    expect(lost()).toEqual([])
  })
  it('an Apply refused after that says so', async () => {
    const r = await open()
    api.get('setSettings').mockRejectedValue('the disk is full')
    const go = hold('setSettings')
    apply()
    await turns()
    r.unmount()
    await go()
    expect(said().filter((m) => m.includes(t(EQSL)) && m.includes('the disk is full'))).toHaveLength(1)
  })
})
