// @vitest-environment jsdom
//
// A BUTTON SENDS WHAT STOOD ON IT WHEN IT WAS PRESSED. Saves go one at a time, so a press can wait for the one before it;
// with a slow disk or a busy station that is seconds, and the page goes on being used. Every writer in Settings is tried
// here behind a save that is still being written, with its box or switch changed after the press: the station gets what
// was pressed, and what was changed since waits and is shown. Stand-ins only.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, cleanup, fireEvent, act, waitFor } from '@testing-library/react'
import { findPageRow } from './settingsPages.testkit'
import { SettingsPanel } from './SettingsPanel'
import { pushToast } from '../toast'
import { SETTINGS_TABS } from '../settings/registry'
import { openSettled } from './settingsSave.testkit'
import { t } from '../i18n'
import { APPLY_GROUPS, SAFETY, type ApplyGroup } from '../settings/howSaves'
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
vi.mock('../confirm', async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), confirmDialog: async () => true }))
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
      radio={{ swrScaleVerified: true } as never}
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

const turns = () => act(async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0)) })
const boxOf = (key: string): HTMLInputElement => {
  const label = [...document.querySelectorAll('.settings-label')].find((l) => l.textContent?.trim() === t(key as never))
  const el = label?.closest('.settings-field')?.querySelector<HTMLInputElement>('input, textarea')
  if (!el) throw new Error('no box: ' + t(key as never))
  return el as HTMLInputElement
}
const said = () => vi.mocked(pushToast).mock.calls.map((c) => String(c[0]))
const wait = (n = 60) => act(() => new Promise((r) => setTimeout(r, n)))
const real = (cmd: string) => api.get(cmd).getMockImplementation() as (...a: unknown[]) => Promise<unknown>
// Saves of a window go one after another: one left without an answer would hold up the next test's.
const held: (() => void)[] = []
afterEach(async () => {
  held.splice(0).forEach((go) => go())
  await wait()
})
/** The next `cmd` is not answered until the returned function is called. */
const holdNext = (cmd: string) => {
  const was = real(cmd)
  let go = () => {}
  api.get(cmd).mockImplementationOnce((...a: unknown[]) => new Promise((ok, no) => { go = () => void Promise.resolve(was(...a)).then(ok, no) }))
  held.push(() => go())
  return async () => {
    await act(async () => go())
    await wait()
  }
}
const box = (key: string) => document.querySelector<HTMLInputElement>(`[data-setting="${key}"]`)!
const set = (el: Element, value: string) => fireEvent.change(el, { target: { value } })
const page = async (id: string) => {
  await openTab(id)
  await turns()
  openSettled()
  await turns()
}
const applyOf = (group: string) => document.querySelector<HTMLButtonElement>(`.settings-waits[data-group=${group}] .settings-save`)
const button = (key: string) => [...document.querySelectorAll('button')].find((b) => b.textContent === t(key as never))!
const waitsInBar = (group: string) => document.querySelector(`.settings-waits[data-group=${group}]`)?.textContent ?? ''
const saves = () => api.get('setSettings').mock.calls.map((x) => x[0] as Record<string, unknown>)
const c = 'settings.confirmations.'
/** An Apply of another login, its save not answered yet. */
const slowSave = async (with_: 'qrz' | 'eqsl' = 'qrz') => {
  await page('uploads')
  set(boxOf(`${c}${with_}.username.label`), 'lz0test')
  const go = holdNext('setSettings')
  fireEvent.click(applyOf(with_)!)
  await wait()
  expect(api.get('setSettings')).toHaveBeenCalledTimes(1)
  return go
}

describe('a transmit safety value: Save sends the number on the button', () => {
  // [setting, page, as pressed, typed after it, at the station]
  const ROWS = [
    ['licenseClass', 'station', 'general', 'extra', 'general', 'extra'],
    ['maxPowerPhone', 'power', '40', '90', 0.4, '90'],
    ['maxPowerCw', 'power', '30', '80', 0.3, '80'],
    ['maxPowerDigital', 'power', '20', '70', 0.2, '70'],
    ['swrStopThreshold', 'power', '2', '9', 2, '9'],
    ['tuneTimeoutSecs', 'power', '15', '60', 15, '60'],
    ['txWatchdogMin', 'power', '4', '30', 4, '30'],
    ['js8IdleWatchdogMin', 'js8', '10', '50', 10, '50'],
  ] as const
  it('every one of them is a row here', () => {
    expect(ROWS.map((r) => r[0]).sort()).toEqual(Object.keys(SAFETY).sort())
  })
  it.each(ROWS)('%s', async (key, tab, pressed, later, stored, shown) => {
    openOn({ qrzUsername: '', swrStopEnabled: true } as never)
    await turns()
    const go = await slowSave()
    await page(tab)
    set(box(key), pressed)
    await wait()
    const save = document.querySelector<HTMLButtonElement>('.settings-notsaved .settings-save')!
    const button_ = save.textContent!.replace(/^Save /, '')
    fireEvent.click(save)
    await wait()
    set(box(key), later)
    await go()
    expect(station[key]).toBe(stored)
    expect(saves().map((s) => s[key]).filter((v) => v !== saves()[0][key]), 'nothing else ever sent').toEqual([stored])
    expect(box(key).value, 'what was typed since stays').toBe(shown)
    expect(document.querySelectorAll('.settings-notsaved'), 'and is shown as waiting').toHaveLength(1)
    expect(document.querySelector('.settings-saveline')!.textContent, 'the bar names what was saved').toBe(
      t('settings.saving.savedAs', { name: t(SAFETY[key]!), value: button_ }),
    )
  })
  it('two Saves one after the other: both in order, the last stands', async () => {
    openOn({ qrzUsername: '' } as never)
    await turns()
    const go = await slowSave()
    await page('power')
    const press = async (v: string) => {
      set(box('tuneTimeoutSecs'), v)
      await wait()
      fireEvent.click(document.querySelector<HTMLButtonElement>('.settings-notsaved .settings-save')!)
      await wait()
    }
    await press('15')
    await press('20')
    await go()
    expect(saves().map((s) => s.tuneTimeoutSecs)).toEqual([12, 15, 20])
    expect(document.querySelectorAll('.settings-notsaved')).toHaveLength(0)
  })
  it('Save, then Keep the old value before its turn: nothing is sent', async () => {
    openOn({ qrzUsername: '' } as never)
    await turns()
    const go = await slowSave()
    await page('power')
    set(box('tuneTimeoutSecs'), '15')
    await wait()
    fireEvent.click(document.querySelector<HTMLButtonElement>('.settings-notsaved .settings-save')!)
    await wait()
    fireEvent.click(document.querySelector<HTMLButtonElement>('.settings-notsaved .settings-refresh')!)
    await go()
    expect(station.tuneTimeoutSecs).toBe(12)
    expect(box('tuneTimeoutSecs').value).toBe('12')
  })
})

describe('Apply sends the group as it stood', () => {
  const LAN = { ...FTDX10, rigConn: 'icomlan', rigModel: 3092, rigModelName: 'Icom IC-7760', icomLanHost: '192.0.2.10', icomLanUser: 'net', icomLanPort: 50001 }
  // [group, page, setting, the box's label, as pressed, typed after it]
  const ROWS: [ApplyGroup, string, string, string, string, string][] = [
    ['radio', 'radio', 'icomLanHost', 'settings.rigControl.icomLan.host.label', '192.0.2.50', '192.0.2.5'],
    ['rotator', 'antenna', 'rotatorHost', 'settings.rotator.external.label', '192.0.2.50:4533', '192.0.2.5'],
    ['amplifier', 'power', 'ampPort', 'settings.amplifier.host.label', '192.0.2.50', '192.0.2.5'],
    ['lotw', 'uploads', 'lotwUsername', `${c}lotw.username.label`, 'lz0one', 'lz'],
    ['eqsl', 'uploads', 'eqslUsername', `${c}eqsl.username.label`, 'lz0one', 'lz'],
    ['qrz', 'uploads', 'qrzUsername', `${c}qrz.username.label`, 'lz0one', 'lz'],
    ['clublog', 'uploads', 'clublogEmail', `${c}clublog.email.label`, 'one@example.invalid', 'one@'],
    ['cloudlog', 'uploads', 'cloudlogUrl', `${c}cloudlog.url.label`, 'https://log.example.invalid', 'https://log'],
    ['hamqth', 'uploads', 'hamqthUsername', `${c}hamqth.username.label`, 'lz0one', 'lz'],
    ['programs', 'programs', 'wsjtxUdpAddr', '#wsjtxUdpAddr', '192.0.2.50:2237', '192.0.2.5'],
    ['js8Api', 'js8', 'js8ApiTcpPort', 'settings.js8.api.tcpPort.label', '2555', '25'],
    ['aprsIs', 'aprs', 'aprsIsHost', 'settings.aprs.is.host.label', 'aprs.example.invalid', 'aprs.ex'],
    ['address', 'contesting', 'contestAddress', 'settings.contestPick.address.label', '1 Main Street', '1 M'],
    ['club', 'contesting', 'fdHostPort', 'settings.fdClub.hostPort.label', '7373', '73'],
  ]
  const at = (label: string) => (label.startsWith('#') ? box(label.slice(1)) : boxOf(label))
  it('every group is a row here, or the network below', () => {
    expect([...ROWS.map((r) => r[0]), 'osn'].sort()).toEqual(Object.keys(APPLY_GROUPS).sort())
  })
  it.each(ROWS)('%s', async (group, tab, key, label, pressed, later) => {
    openOn({ ...LAN, radios: [LAN, IC7300], eqslUsername: '', qrzUsername: '', ampModel: 'kpa', ampPort: '192.0.2.9:1500', rotatorModel: 2, aprsIsEnabled: true, js8ApiTcp: true, fdHostEnable: true, fdPositionName: 'CW tent', wsjtxUdp: true } as never)
    await turns()
    if (group === 'address') api.get('getFdRuleset').mockResolvedValue({ event: 'arrlfd', addressHeaders: ['ADDRESS'] })
    const go = await slowSave(group === 'qrz' ? 'eqsl' : 'qrz')
    await page(tab)
    const before = station[key]
    set(at(label), pressed)
    await wait()
    fireEvent.click(applyOf(group)!)
    await wait()
    set(at(label), later)
    await go()
    const whole = key === 'ampPort' ? `${pressed}:1500` : pressed
    expect(String(station[key])).toBe(whole)
    expect(saves().map((s) => s[key]).filter((v) => v !== before).map(String), 'nothing else ever sent').toEqual([whole])
    expect(at(label).value).toBe(later)
    expect(waitsInBar(group)).toContain(t('settings.saving.notApplied'))
  })
  it('Apply, then Discard before its turn: nothing is sent', async () => {
    openOn({ qrzUsername: '', eqslUsername: '' } as never)
    await turns()
    const go = await slowSave()
    set(boxOf(`${c}eqsl.username.label`), 'lz0one')
    await wait()
    fireEvent.click(applyOf('eqsl')!)
    await wait()
    fireEvent.click(document.querySelector<HTMLButtonElement>('.settings-waits[data-group=eqsl] .settings-refresh')!)
    await go()
    expect(station.eqslUsername).toBe('')
  })
  it('Apply of one radio, and the station switched to another before its turn: it goes to the radio it was pressed for', async () => {
    const r = openOn({ ...LAN, radios: [LAN, IC7300], qrzUsername: '' } as never)
    await turns()
    const go = await slowSave()
    await page('radio')
    set(boxOf('settings.rigControl.icomLan.host.label'), '192.0.2.50')
    await wait()
    fireEvent.click(applyOf('radio')!)
    await wait()
    station = { ...station, ...IC7300, activeRadio: 1, icomLanHost: '' }
    r.showRadio(1)
    await go()
    await turns()
    // The station puts a save's radio settings on the radio the save names.
    const sent = saves().filter((s) => s.icomLanHost === '192.0.2.50')
    expect(sent.map((s) => s.activeRadio).filter((id) => id !== 0)).toEqual([])
    expect(JSON.stringify((station.radios as unknown[])[1])).not.toContain('192.0.2.50')
    expect(sent.length > 0 || said().some((m) => m.startsWith('Not sent')), 'saved, or said').toBe(true)
  })
  it('another radio picked for editing: the Apply pressed before it goes first, to its own radio', async () => {
    openOn({ ...LAN, radios: [LAN, IC7300], qrzUsername: '' } as never)
    await turns()
    const go = await slowSave()
    await page('radio')
    set(boxOf('settings.rigControl.icomLan.host.label'), '192.0.2.50')
    await wait()
    fireEvent.click(applyOf('radio')!)
    await wait()
    fireEvent.click([...document.querySelectorAll('button')].filter((b) => b.textContent === 'Edit').pop()!)
    await wait()
    await go()
    await turns()
    expect(station.icomLanHost).toBe('192.0.2.50')
    expect(JSON.stringify((station.radios as unknown[])[1])).not.toContain('192.0.2.50')
    expect(said().join()).not.toContain('Not sent')
  })
})

describe('the radio, asked', () => {
  const inRadio = async (held: Record<string, unknown> = {}) => {
    openOn({ ...FTDX10, serialPort: 'COM3', qrzUsername: '', ...held } as never)
    await turns()
    const go = await slowSave()
    await page('radio')
    return go
  }
  const port = () => boxOf('settings.rigControl.serialPort.label')
  const FOUND = { found: true, portName: 'COM7', baud: 19200, model: 1042, modelName: 'Yaesu FTDX10', modelSeeded: true, detail: 'COM7 answered' }
  it('Test CAT saves the connection as it stood, then asks', async () => {
    const go = await inRadio()
    set(port(), 'COM8')
    await wait()
    fireEvent.click(button('settings.rigControl.testCat.action'))
    await wait()
    set(port(), 'COM')
    await go()
    await turns()
    expect(station.serialPort).toBe('COM8')
    expect(api.get('testCat')).toHaveBeenCalledTimes(1)
    expect(port().value).toBe('COM')
    expect(waitsInBar('radio')).toContain(t('settings.saving.notApplied'))
  })
  it('Auto-test saves what it found and the connection as it was pressed; a box typed in since keeps its value and waits', async () => {
    openOn({ ...FTDX10, rigConn: 'network', rigAddr: '192.0.2.9:4532' } as never)
    await turns()
    await page('radio')
    fireEvent.change([...document.querySelectorAll('select')].find((x) => ['serial', 'network'].every((v) => [...x.options].some((o) => o.value === v)))!, { target: { value: 'serial' } })
    await turns()
    let answer = (_: unknown) => {}
    api.get('probeCatPorts').mockImplementation(() => new Promise((r) => { answer = r }))
    fireEvent.click(button('settings.rigControl.serialPort.autoTest.action'))
    await wait()
    set(port(), 'COM9')
    await wait()
    await act(async () => answer(FOUND))
    await turns()
    expect([station.rigConn, station.serialPort, station.baud]).toEqual(['serial', 'COM7', 19200])
    expect(saves().map((s) => s.serialPort)).toEqual(['COM7'])
    expect(port().value).toBe('COM9')
    expect(waitsInBar('radio')).toContain(t('settings.saving.notApplied'))
  })
  it('an Apply pressed after the search is the later press, also while the search waits for a save to end', async () => {
    const go = await inRadio()
    set(port(), 'COM9')
    await wait()
    api.get('probeCatPorts').mockImplementation(async () => FOUND)
    fireEvent.click(button('settings.rigControl.serialPort.autoTest.action'))
    await wait()
    fireEvent.click(applyOf('radio')!)
    await go()
    await turns()
    expect(api.get('probeCatPorts'), 'CONTROL: it searched').toHaveBeenCalled()
    expect(station.serialPort, 'saved').toBe('COM9')
  })

  it('an earlier Apply and a later one: each its own, in the order they were pressed', async () => {
    const go = await inRadio()
    set(port(), 'COM8')
    await wait()
    fireEvent.click(button('settings.rigControl.testCat.action'))
    await wait()
    set(boxOf('settings.rigControl.serialPort.label'), 'COM11')
    await wait()
    fireEvent.click(applyOf('radio')!)
    await go()
    await turns()
    expect(saves().map((s) => s.serialPort)).toEqual(expect.arrayContaining(['COM8']))
    expect(station.serialPort, 'saved').toBe('COM11')
    expect(waitsInBar('radio')).toBe('')
  })

  it('turned on and applied, turned off again and applied while the first is still under way: off is what the station gets', async () => {
    const go = await inRadio({ catRtsKeysPtt: false })
    expect(station.catRtsKeysPtt, 'CONTROL').toBe(false)
    set(port(), 'COM8')
    fireEvent.click(rts())
    await wait()
    fireEvent.click(applyOf('radio')!)
    await wait()
    fireEvent.click(rts())
    await wait()
    fireEvent.click(applyOf('radio')!)
    await go()
    await turns()
    expect(saves().map((s) => s.catRtsKeysPtt)).toEqual(expect.arrayContaining([true]))
    expect(station.catRtsKeysPtt, 'saved').toBe(false)
    expect(waitsInBar('radio')).toBe('')
  })

  it('and with that second Apply refused: a third one still sends the off', async () => {
    const go = await inRadio({ catRtsKeysPtt: false })
    set(port(), 'COM8')
    fireEvent.click(rts())
    await wait()
    fireEvent.click(applyOf('radio')!)
    await wait()
    fireEvent.click(rts())
    await wait()
    const store = real('setSettings')
    let refused = 0
    api.get('setSettings').mockImplementation(async (next: { serialPort: string; catRtsKeysPtt: boolean }) => {
      if (next.serialPort === 'COM8' && !next.catRtsKeysPtt && refused++ === 0) throw 'refused by the station'
      return store(next)
    })
    fireEvent.click(applyOf('radio')!)
    await wait()
    set(boxOf('settings.rigControl.serialPort.label'), 'COM11')
    await wait()
    fireEvent.click(applyOf('radio')!)
    await go()
    await turns()
    expect([refused, saves()[1].catRtsKeysPtt], 'CONTROL: the first was on, the second refused').toEqual([1, true])
    expect([station.serialPort, station.catRtsKeysPtt], 'saved').toEqual(['COM11', false])
  })

  it('the same with the search for the port as the second press', async () => {
    openOn({ ...FTDX10, serialPort: 'COM3', catRtsKeysPtt: false } as never)
    await turns()
    await page('radio')
    const answer = await asked('testCat')
    fireEvent.click(rts())
    await wait()
    const go = holdNext('setSettings')
    await apply()
    fireEvent.click(rts())
    await wait()
    await answer({ ok: true, detail: '' })
    api.get('probeCatPorts').mockImplementation(async () => FOUND)
    fireEvent.click(button('settings.rigControl.serialPort.autoTest.action'))
    await wait()
    await go()
    await turns()
    expect(station.serialPort, 'CONTROL: what it found is saved').toBe('COM7')
    expect(station.catRtsKeysPtt, 'saved').toBe(false)
    expect(waitsInBar('radio')).toBe('')
  })

  const rts = () => box('catRtsKeysPtt')
  /** The radio is being asked, by Test CAT or by the search for its port, and has not answered. */
  const asked = async (cmd: 'testCat' | 'probeCatPorts') => {
    let answer = (_: unknown) => {}
    api.get(cmd).mockImplementation(() => new Promise((r) => { answer = r }))
    held.push(() => answer({ ok: true, found: false, detail: '' }))
    fireEvent.click(button(cmd === 'testCat' ? 'settings.rigControl.testCat.action' : 'settings.rigControl.serialPort.autoTest.action'))
    await wait()
    return async (with_: unknown) => {
      await act(async () => answer(with_))
      await turns()
      await wait()
    }
  }
  const apply = async () => {
    fireEvent.click(applyOf('radio')!)
    await wait()
  }
  it.each(['testCat', 'probeCatPorts'] as const)('Apply while %s runs: saved at once, and no second test', async (cmd) => {
    openOn({ catRtsKeysPtt: false } as never)
    await turns()
    await page('radio')
    const answer = await asked(cmd)
    const tests = api.get('testCat').mock.calls.length
    fireEvent.click(rts())
    await wait()
    expect(applyOf('radio')!.textContent, 'the button names no test it will not make').toBe(t('settings.saving.apply'))
    await apply()
    expect(station.catRtsKeysPtt).toBe(true)
    expect(waitsInBar('radio')).toBe('')
    expect(api.get('testCat')).toHaveBeenCalledTimes(tests)
    await answer({ ok: true, found: false, detail: 'x' })
    expect(station.catRtsKeysPtt).toBe(true)
  })
  it('Apply pressed as the search waits for an earlier save: no test beside the search', async () => {
    const go = await inRadio({ catRtsKeysPtt: false })
    await asked('probeCatPorts')
    fireEvent.click(rts())
    await wait()
    await apply()
    await go()
    await turns()
    expect(station.catRtsKeysPtt).toBe(true)
    expect(api.get('testCat')).not.toHaveBeenCalled()
  })
  it('a box that waited as the search was pressed, changed and applied while it ran: the search does not write the old value back', async () => {
    openOn({ catRtsKeysPtt: false } as never)
    await turns()
    await page('radio')
    fireEvent.click(rts())
    await wait()
    const answer = await asked('probeCatPorts')
    fireEvent.click(rts())
    if (!box('catPttLineState')) document.querySelectorAll('.settings-scroll .settings-group-toggle[aria-expanded="false"]').forEach((b) => fireEvent.click(b))
    set(box('catPttLineState'), 'low')
    await wait()
    await apply()
    expect([station.catRtsKeysPtt, station.catPttLineState]).toEqual([false, 'low'])
    const before = saves().length
    await answer(FOUND)
    expect(station.serialPort).toBe('COM7')
    expect(saves().slice(before).map((s) => s.catRtsKeysPtt), 'never sent again').not.toContain(true)
    expect(station.catRtsKeysPtt).toBe(false)
    expect(rts().checked).toBe(false)
  })
  it('a box that waited as the search was pressed and was put back since: its old value is not sent', async () => {
    openOn({ catRtsKeysPtt: false } as never)
    await turns()
    await page('radio')
    fireEvent.click(rts())
    await wait()
    const answer = await asked('probeCatPorts')
    fireEvent.click(rts())
    await wait()
    await answer(FOUND)
    expect(station.serialPort).toBe('COM7')
    expect(saves().map((s) => s.catRtsKeysPtt)).not.toContain(true)
  })
  it('a port applied while the search ran stays: what the search found is said and not saved over it', async () => {
    openOn()
    await turns()
    await page('radio')
    const answer = await asked('probeCatPorts')
    set(port(), 'COM12')
    await wait()
    await apply()
    expect(station.serialPort).toBe('COM12')
    await answer(FOUND)
    expect([station.serialPort, station.baud]).toEqual(['COM12', 38400])
    expect(port().value).toBe('COM12')
    expect(waitsInBar('radio')).toBe('')
    expect(document.querySelector('form')!.textContent).toContain('COM7 answered')
  })
})

describe('several pressed while a save is under way, and one of them refused', () => {
  const bar = () => document.querySelector('.settings-savebar')!.textContent!
  const swr = () => box('swrStopEnabled')
  const host = () => [...document.querySelectorAll<HTMLButtonElement>('[role=switch]')].find((b) => /Host a club/.test(b.closest('.settings-field, label')?.textContent ?? ''))!
  const press = async (el: Element) => {
    fireEvent.click(el, { detail: 1 })
    await wait()
  }
  it('refused by a check of the page: only that one is held and named, with its reason', async () => {
    openOn({ qrzUsername: '', fdHostEnable: false, fdPositionName: '', swrStopEnabled: false } as never)
    await turns()
    const go = await slowSave()
    await page('contesting')
    await press(host())
    await page('power')
    await press(swr())
    await go()
    await wait()
    expect([station.swrStopEnabled, station.fdHostEnable]).toEqual([true, false])
    expect(bar()).toContain('Not saved: Host a club event.')
    expect(document.querySelector('.settings-error')!.textContent).toBe(t('settings.save.fdPositionName'))
  })
  it('refused by the station: the others are saved, whichever was pressed first', async () => {
    openOn({ qrzUsername: '', swrStopEnabled: false, disableTxAfter73: false, cqMaxCalls: 10 } as never)
    await turns()
    const take = real('setSettings')
    const go = await slowSave()
    api.get('setSettings').mockImplementation(async (s: Record<string, unknown>) => {
      if (s.disableTxAfter73) throw 'not that one'
      return take(s)
    })
    await page('ft')
    await press(box('disableTxAfter73'))
    set(box('cqMaxCalls'), '44')
    fireEvent.blur(box('cqMaxCalls'))
    await page('power')
    await press(swr())
    await go()
    await wait()
    expect([station.swrStopEnabled, station.cqMaxCalls, station.disableTxAfter73]).toEqual([true, 44, false])
    expect(document.querySelector('.settings-error')!.textContent).toBe('not that one')
    expect(bar()).toContain(t('settings.saving.putBack'))
    expect(bar()).not.toContain('SWR')
  })
  it('two that only go together, refused one after the other, are asked again once the first is in', async () => {
    openOn({ qrzUsername: '', fdHostEnable: false, fdPositionName: '', disableTxAfter73: false } as never)
    await turns()
    const take = real('setSettings')
    const go = await slowSave()
    api.get('setSettings').mockImplementation(async (s: Record<string, unknown>) => {
      if (s.disableTxAfter73) throw 'not that one'
      return take(s)
    })
    await page('ft')
    await press(box('disableTxAfter73'))
    await page('contesting')
    await press(host())
    const name = [...document.querySelectorAll('input')].find((i) => i.closest('.settings-field')?.textContent?.includes('Position name'))!
    set(name, 'CW tent')
    fireEvent.blur(name)
    await go()
    await wait()
    expect([station.fdHostEnable, station.fdPositionName, station.disableTxAfter73]).toEqual([true, 'CW tent', false])
  })
})

describe('a confirmation download', () => {
  it.each([
    ['lotw', 'lotwUsername', 'downloadLotwReport', 'settings.confirmations.lotw.sync.action'],
    ['eqsl', 'eqslUsername', 'downloadEqslReport', 'settings.confirmations.eqsl.sync.action'],
  ] as const)('%s signs in with the name that stood there', async (group, key, cmd, label) => {
    openOn({ qrzUsername: '', lotwUsername: 'before', eqslUsername: 'before' } as never)
    await turns()
    const go = await slowSave()
    set(boxOf(`${c}${group}.username.label`), 'lz0one')
    await wait()
    const under: unknown[] = []
    api.get(cmd).mockImplementation(async () => { under.push(station[key]); return null })
    fireEvent.click(button(label))
    await wait()
    set(boxOf(`${c}${group}.username.label`), 'lz')
    await go()
    await turns()
    expect(under).toEqual(['lz0one'])
    expect(waitsInBar(group)).toContain(t('settings.saving.notApplied'))
  })
})

describe('the network', () => {
  const YES = { takePart: true, showScores: true, consented: true, figures: true, notices: true, watchFields: null, sendHeard: true }
  const NO = { ...YES, takePart: false, showScores: false, figures: false, sendHeard: false }
  const osn = () => station.osn as typeof YES
  const LABEL = { takePart: 'osn.settings.takePart.label', showScores: 'osn.settings.showScores.label', sendHeard: 'osn.settings.heard.label', notices: 'osn.settings.notices.label' } as const
  const sw = (k: keyof typeof LABEL) => [...document.querySelectorAll<HTMLButtonElement>('.osn-choice [role=switch]')].find((b) => b.closest('label')?.textContent?.includes(t(LABEL[k])))!
  const drawn = (k: keyof typeof LABEL) => sw(k)?.getAttribute('aria-checked')
  const press = async (el: Element) => {
    fireEvent.click(el, { detail: 1 })
    await wait()
  }
  it('off, and on again while the off is on its way: on only with an Apply of its own', async () => {
    openOn({ osn: YES } as never)
    await turns()
    await page('spots')
    const go = holdNext('setSettings')
    await press(sw('takePart'))
    expect(applyOf('osn'), 'an off asks for no Apply').toBeNull()
    fireEvent.click(sw('takePart'))
    await go()
    expect(osn().takePart).toBe(false)
    expect([drawn('takePart'), waitsInBar('osn')]).toEqual(['true', expect.stringContaining(t('settings.saving.notApplied'))])
  })
  it('Show scores on, Apply, then Share on: only Show scores goes on', async () => {
    openOn({ osn: NO, qrzUsername: '' } as never)
    await turns()
    const go = await slowSave()
    await page('spots')
    await press(sw('showScores'))
    await press(applyOf('osn')!)
    await press(sw('takePart'))
    await go()
    expect(osn()).toMatchObject({ showScores: true, takePart: false, sendHeard: false })
    expect(waitsInBar('osn')).toContain(t('settings.saving.notApplied'))
  })
  it.each(['takePart', 'showScores'] as const)('%s on, Apply, and off again before its turn: it never goes on', async (k) => {
    openOn({ osn: NO, qrzUsername: '' } as never)
    await turns()
    const go = await slowSave()
    await page('spots')
    await press(sw(k))
    await press(applyOf('osn')!)
    await press(sw(k))
    await go()
    await turns()
    expect(saves().some((s) => (s.osn as typeof YES)[k])).toBe(false)
    expect(osn()).toMatchObject({ [k]: false, sendHeard: false, figures: false })
  })
  it.each(['sendHeard', 'notices'] as const)('%s off after an Apply of both switches: that Apply does not send it', async (k) => {
    openOn({ osn: { ...NO, notices: true }, qrzUsername: '' } as never)
    await turns()
    const go = await slowSave()
    await page('spots')
    await press(sw('takePart'))
    await press(applyOf('osn')!)
    await press(sw(k))
    await go()
    await turns()
    expect(osn()).toMatchObject({ takePart: true, [k]: false })
  })
  it.each(['takePart', 'showScores', 'sendHeard', 'notices'] as const)('%s off, refused by the station: drawn on, which is true, the reason said, one press tries again', async (k) => {
    openOn({ osn: YES } as never)
    await turns()
    await page('spots')
    api.get('setSettings').mockRejectedValueOnce('the disk is full')
    await press(sw(k))
    expect(osn()[k]).toBe(true)
    expect(drawn(k)).toBe('true')
    expect(said().join()).toContain(t('settings.saving.refused', { names: t(LABEL[k]) }))
    expect(said().join()).toContain('the disk is full')
    expect(waitsInBar('osn'), 'nothing waits').toBe('')
    await press(sw(k))
    expect(osn()[k]).toBe(false)
    expect(drawn(k)).toBe('false')
  })
  it('the last switch off, refused: the figures and the decodes are drawn as they are too', async () => {
    openOn({ osn: { ...YES, showScores: false } } as never)
    await turns()
    await page('spots')
    api.get('setSettings').mockRejectedValueOnce('the disk is full')
    await press(sw('takePart'))
    expect(osn()).toMatchObject({ takePart: true, figures: true, sendHeard: true })
    expect([drawn('takePart'), drawn('sendHeard')]).toEqual(['true', 'true'])
    expect(document.querySelector('.osn-choice')!.textContent).toContain(t('osn.settings.figures.stop'))
    expect(waitsInBar('osn')).toBe('')
  })
  it('off refused with another switch waiting to go on: that one still waits', async () => {
    openOn({ osn: { ...YES, showScores: false } } as never)
    await turns()
    await page('spots')
    await press(sw('showScores'))
    api.get('setSettings').mockRejectedValueOnce('the disk is full')
    await press(sw('takePart'))
    expect([drawn('takePart'), drawn('showScores'), osn().showScores]).toEqual(['true', 'true', false])
    expect(waitsInBar('osn')).toContain(t('settings.saving.notApplied'))
  })
})

describe('what saves by itself', () => {
  it('a box still being typed in is not taken along by the save before it', async () => {
    openOn({ qrzUsername: '' } as never)
    await turns()
    await page('ft')
    const el = box('cqMaxCalls')
    const go = holdNext('setSettings')
    el.focus()
    set(el, '33')
    fireEvent.blur(el)
    await wait()
    el.focus()
    set(el, '4')
    await go()
    expect(saves().map((s) => s.cqMaxCalls)).toEqual([33])
    set(el, '44')
    fireEvent.blur(el)
    await wait()
    expect(saves().map((s) => s.cqMaxCalls)).toEqual([33, 44])
  })
  it('a box left behind a slow save, then typed in again: the value it was left with, then the last one', async () => {
    openOn({ qrzUsername: '' } as never)
    await turns()
    const go = await slowSave()
    await page('ft')
    const el = box('cqMaxCalls')
    el.focus()
    set(el, '33')
    fireEvent.blur(el)
    await wait()
    el.focus()
    set(el, '4')
    await go()
    expect(saves().slice(1).map((s) => s.cqMaxCalls)).toEqual([33])
    expect(el.value).toBe('4')
    fireEvent.blur(el)
    await wait()
    expect(station.cqMaxCalls).toBe(4)
  })
  it('an Apply waiting its turn does not close the box typed in after it', async () => {
    openOn({ qrzUsername: '', eqslUsername: '' } as never)
    await turns()
    const go = await slowSave()
    set(boxOf(`${c}eqsl.username.label`), 'lz0one')
    await wait()
    fireEvent.click(applyOf('eqsl')!)
    await wait()
    await page('ft')
    const el = box('cqMaxCalls')
    el.focus()
    set(el, '4')
    await go()
    expect(station.eqslUsername).toBe('lz0one')
    expect(saves().some((s) => s.cqMaxCalls === 4)).toBe(false)
  })
})

it('a value put right as the page loaded starts no save of its own while a box is typed in', async () => {
  openOn({ rttyLowToneHz: 0 } as never)
  await turns()
  await page('station')
  const name = boxOf('settings.station.opName.label')
  name.focus()
  for (const text of ['A', 'An']) fireEvent.change(name, { target: { value: text } })
  await wait()
  expect(api.get('setSettings')).not.toHaveBeenCalled()
  fireEvent.blur(name)
  await wait()
  expect(saves().map((s) => [s.opName, s.rttyLowToneHz])).toEqual([['An', 2125]])
})

describe('a list pressed twice before the first press is answered', () => {
  const chip = (within: string, band: string) =>
    [...document.querySelectorAll<HTMLButtonElement>(`${within} .band-chip`)].find((b) => b.textContent === band)!
  /** The rules between radios are folded until they are asked for. */
  const rules = async () => {
    await page('radio')
    fireEvent.click(document.querySelector('#settings-radio-routing .settings-group-toggle')!)
    await turns()
  }
  const slow = (cmd: string, take: (...a: never[]) => void) =>
    api.get(cmd).mockImplementation(async (...a: unknown[]) => {
      await new Promise((r) => setTimeout(r, 40))
      take(...(a as never[]))
      return {}
    })
  it.each([
    ['the bands of a radio', '.radio-band-coverage', 'setRadioBands', () => (station.radios as { bands: string[] }[])[0].bands],
    ['the bands of a rule', '.routing-rule', 'setRoutingRules', () => (station.routingRules as { bands: string[] }[])[0].bands],
  ] as const)('%s: both are kept', async (_what, within, cmd, kept) => {
    openOn({ routingRules: [{ bands: [], mode: null, radio: 1 }] } as never)
    await turns()
    slow('setRadioBands', (id: number, bands: string[]) => {
      station = { ...station, radios: (station.radios as { id: number }[]).map((r) => (r.id === id ? { ...r, bands } : r)) }
    })
    slow('setRoutingRules', (rules: unknown) => { station = { ...station, routingRules: rules } })
    await rules()
    fireEvent.click(chip(within, '20m'))
    fireEvent.click(chip(within, '40m'))
    // Until the station has both, however long the two saves take here; then what the page makes of the answers.
    await waitFor(() => expect(kept()).toEqual(['20m', '40m']), { timeout: 10_000 })
    await turns()
    expect(api.get(cmd)).toHaveBeenCalledTimes(2)
    expect(kept()).toEqual(['20m', '40m'])
    expect([chip(within, '20m'), chip(within, '40m')].map((b) => b.getAttribute('aria-pressed'))).toEqual(['true', 'true'])
  })
  it('refused: the page shows what the station has', async () => {
    openOn()
    await turns()
    api.get('setRadioBands').mockRejectedValue('the disk is full')
    await rules()
    fireEvent.click(chip('.radio-band-coverage', '20m'))
    await waitFor(() => expect(said().join()).toContain('the disk is full'), { timeout: 10_000 })
    await turns()
    expect(chip('.radio-band-coverage', '20m').getAttribute('aria-pressed')).toBe('false')
    expect(said().join()).toContain('the disk is full')
  })
})

describe('whole-station writers', () => {
  it('Reset pressed after an Apply that waits: the Apply goes first, the reset stands', async () => {
    openOn({ qrzUsername: '', eqslUsername: '' } as never)
    await turns()
    api.get('resetSettings').mockImplementation(async () => {
      station = { ...station, eqslUsername: 'as shipped' }
      return {}
    })
    const go = await slowSave()
    set(boxOf(`${c}eqsl.username.label`), 'lz0one')
    await wait()
    fireEvent.click(applyOf('eqsl')!)
    await wait()
    await page('app')
    fireEvent.click(button('settings.configurations.reset.action'))
    await wait()
    await go()
    await turns()
    expect(api.get('resetSettings')).toHaveBeenCalledTimes(1)
    expect(station.eqslUsername).toBe('as shipped')
  })
})

describe('the search', () => {
  it('with one radio, offers nothing of the rules between radios, which are not on the page', async () => {
    openOn({ radios: [FTDX10] } as never)
    await turns()
    const search = document.querySelector<HTMLInputElement>('.settings-panel input[type=search], .settings-search input')!
    for (const key of ['settings.routing.policy.label', 'settings.routing.default.label', 'settings.routing.test.label', 'settings.radios.routing.title']) {
      fireEvent.focus(search)
      set(search, t(key as never))
      await turns()
      for (const hit of document.querySelectorAll('[role=option]')) {
        expect(hit.textContent, key).not.toContain(t(key as never))
      }
    }
  })
  it('with two, it lands on them', async () => {
    openOn()
    await turns()
    const search = document.querySelector<HTMLInputElement>('.settings-panel input[type=search], .settings-search input')!
    fireEvent.focus(search)
    set(search, t('settings.routing.policy.label'))
    await turns()
    fireEvent.pointerDown(document.querySelector('[role=option] button')!)
    await turns()
    expect(document.querySelector('form')!.textContent).toContain(t('settings.routing.policy.label'))
  })
})
