// @vitest-environment jsdom
//
// HOW SETTINGS SAVES. A switch or a list at once, a typed box on Enter or on leaving it, the radio's connection, the
// sound devices and the logins only on Apply, a transmit safety value only on its own Save. Each promise below is one
// way a half-made change could reach the radio, or a transmit guard could move by itself.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent, act, waitFor, within } from '@testing-library/react'
import { findPageRow } from './settingsPages.testkit'
import { SettingsPanel } from './SettingsPanel'
import { pushToast } from '../toast'
import { t } from '../i18n'
import { SETTINGS_TABS } from '../settings/registry'
import { noteWaiting, takeLeftWaiting } from '../settings/waitingNote'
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
  return render(
    <SettingsPanel
      target={target}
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


// jsdom has none; a deep link scrolls to its section.
Element.prototype.scrollIntoView = () => {}

beforeEach(() => {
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
const field = (label: RegExp | string) => screen.getByLabelText(label, { selector: 'input, select' }) as HTMLInputElement

describe('ordinary settings', () => {
  it('a switch saves at once, says so, and Undo puts it back', async () => {
    openOn({ disableTxAfter73: false })
    await openTab('ft')
    fireEvent.click(box('disableTxAfter73'))
    expect(await screen.findByText(/Saved: Disable TX after sending 73/)).toBeTruthy()
    expect(station.disableTxAfter73).toBe(true)
    expect(saves()).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    await rest()
    expect(station.disableTxAfter73).toBe(false)
  })

  it('a typed box saves once, on leaving it, never per letter', async () => {
    openOn({ opName: '' })
    await openTab('station')
    const name = await screen.findByLabelText(/^Operator name/)
    type(name as HTMLInputElement, 'Sam')
    await rest()
    expect(saves()).toHaveLength(0)
    fireEvent.blur(name)
    await rest()
    expect(saves()).toHaveLength(1)
    expect(station.opName).toBe('Sam')
  })

  it('…or on Enter', async () => {
    openOn({ opName: '' })
    await openTab('station')
    const name = await screen.findByLabelText(/^Operator name/)
    type(name as HTMLInputElement, 'Sam')
    fireEvent.keyDown(name, { key: 'Enter', code: 'Enter' })
    await rest()
    expect(station.opName).toBe('Sam')
  })

  it('the antenna type saves at once with its usual gain, a typed gain on leaving the box, and nothing else moves', async () => {
    openOn()
    await openTab('antenna')
    fireEvent.change(await screen.findByLabelText('Antenna type'), { target: { value: 'dipole' } })
    await rest()
    expect(saves()).toHaveLength(1)
    expect([station.antennaKind, station.antTypeGainDbi, station.antTxGainDbi]).toEqual(['dipole', 2.15, 0])
    const gain = field('Antenna gain (dBi)')
    expect(gain.value).toBe('2.15')
    type(gain, '1.5')
    await rest()
    expect(saves()).toHaveLength(1)
    fireEvent.blur(gain)
    await rest()
    expect(saves()).toHaveLength(2)
    expect([station.antTypeGainDbi, station.antTxGainDbi]).toEqual([0, 1.5])
    expect(station.stationProfiles ?? []).toEqual([])
  })

  it('one antenna gain and the station power are in view on Antenna and rotator, the antenna before the rotator', async () => {
    openOn({ antTxGainDbi: 6, antRxGainDbi: 4, stationPowerW: 100, txLevel: 0.4 })
    await openTab('antenna')
    expect((await screen.findByLabelText('Antenna gain (dBi)') as HTMLInputElement).value).toBe('6')
    expect(screen.queryByLabelText(/RX antenna gain/)).toBeNull()
    const [antenna, rotator] = ['antenna-gain', 'rotator'].map((id) => document.getElementById(`settings-${id}`)!)
    expect(antenna.compareDocumentPosition(rotator) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    // No rotator set up is one line too, until it is opened.
    const shown = () => ['textbox', 'spinbutton', 'combobox', 'checkbox'].flatMap((r) => within(rotator).queryAllByRole(r)).length
    expect(shown()).toBe(0)
    fireEvent.click(screen.getByRole('button', { name: 'Change: Rotator' }))
    expect(shown()).toBeGreaterThan(10)
    const power = field('Station power (W)')
    expect(power.value).toBe('100')
    type(power, '50')
    fireEvent.blur(power)
    await rest()
    expect([station.stationPowerW, station.txLevel, station.antRxGainDbi]).toEqual([50, 0.4, 4])
    for (const live of ['setTxLevel', 'setRadioTxLevel']) expect(api.spies[live]?.mock.calls ?? []).toEqual([])
  })

  // A box that does not take what is in it is not saved, and a number box without a step takes whole numbers only.
  it('a decimal station power is saved', async () => {
    openOn({}, 'amplifier')
    await waitFor(() => expect(document.querySelector('#station-power')).not.toBeNull())
    const el = document.querySelector<HTMLInputElement>('#station-power')!
    type(el, '2.5')
    fireEvent.blur(el)
    await rest()
    expect(station.stationPowerW).toBe(2.5)
  })

  // #817: on SSB the measured figure swings with the voice. The choice is the one field there always was.
  it('the logged power is a choice, measured unless you pick your Station power, and it saves at once', async () => {
    openOn({ stationPowerW: 200 }, 'amplifier')
    const pick = (await screen.findByRole('combobox', { name: 'Power logged with each contact' })) as HTMLSelectElement
    expect([...pick.options].map((o) => o.text)).toEqual(['Measured', 'My Station power'])
    expect(pick.selectedOptions[0].text).toBe('Measured')
    fireEvent.change(pick, { target: { value: 'station' } })
    await rest()
    expect([station.logStationPowerWithAmp, station.stationPowerW]).toEqual([true, 200])
    fireEvent.change(pick, { target: { value: 'measured' } })
    await rest()
    expect(station.logStationPowerWithAmp).toBe(false)
  })

  // The engine logs the measured figure while there is no Station power to log: the page says so, where the list is.
  it('says that the measured power is logged while My Station power is picked and there is none', async () => {
    openOn({ stationPowerW: null }, 'amplifier')
    const pick = (await screen.findByRole('combobox', { name: 'Power logged with each contact' })) as HTMLSelectElement
    // Drawn all the time, so its coming and going moves nothing on the page.
    const line = screen.getByText('Until you enter your Station power above, the measured power is logged.')
    const shown = () => getComputedStyle(line).visibility !== 'hidden'
    expect(pick.nextElementSibling).toBe(line)
    expect(shown()).toBe(false)
    fireEvent.change(pick, { target: { value: 'station' } })
    expect(shown()).toBe(true)
    const watts = screen.getByLabelText('Station power (W)')
    fireEvent.change(watts, { target: { value: '200' } })
    expect(shown()).toBe(false)
    fireEvent.change(watts, { target: { value: '0' } }) // which the engine takes for none
    expect(shown()).toBe(true)
    fireEvent.change(pick, { target: { value: 'measured' } })
    expect(shown()).toBe(false)
  })

  it('an antenna gain kept from the old RX box shows, says so, and becomes a typed gain only by typing', async () => {
    openOn({ antRxGainDbi: 6 })
    await openTab('antenna')
    const gain = (await screen.findByLabelText('Antenna gain (dBi)')) as HTMLInputElement
    expect(gain.value).toBe('6')
    expect(screen.getByText(/from the RX box Nexus had before/)).toBeTruthy()
    // Looked at and left: nothing is saved.
    gain.focus()
    fireEvent.blur(gain)
    await rest()
    expect(saves()).toHaveLength(0)
    // A type picked beside it fills nothing in over it, and it is still no typed TX gain.
    fireEvent.change(field('Antenna type'), { target: { value: 'dipole' } })
    await rest()
    expect([station.antTxGainDbi, station.antTypeGainDbi, station.antRxGainDbi]).toEqual([0, 0, 6])
    expect(gain.value).toBe('6')
    // Cleared: it stays cleared, and the old value stays in the file.
    fireEvent.change(gain, { target: { value: '' } })
    fireEvent.blur(gain)
    await rest()
    expect(gain.value).toBe('')
    expect([station.antTxGainDbi, station.antRxGainDbi]).toEqual([0, 6])
  })

  // Key by key, as Chrome takes it: a lone "-" reads as empty and "1." as 1, both still in the box, and where the page
  // writes something else into the box the next key goes behind that. A 0 written over the "-" saved -5 as 5, and the
  // antenna pointed wrong.
  const keyIn = (el: HTMLInputElement, text: string) => {
    let shown = ''
    for (const c of ['', ...text]) {
      shown += c
      const reads = shown.replace(/\.$/, '').replace(/^-$/, '')
      fireEvent.change(el, { target: { value: reads } })
      if (el.value !== reads) shown = el.value
    }
    fireEvent.blur(el)
  }
  const ROTATOR = [
    ['Azimuth calibration trim (degrees)', 'rotCalAzDeg'],
    ['Elevation calibration trim (degrees)', 'rotCalElDeg'],
    ['Azimuth tolerance (degrees)', 'rotTolAzDeg'],
    ['Elevation tolerance (degrees)', 'rotTolElDeg'],
  ]
  it.each(ROTATOR)('a rotator number is saved as it is typed, its minus and decimals too: %s', async (label, key) => {
    for (const text of key.startsWith('rotCal') ? ['-5', '-1.5', '-0.5', '1.5', '0'] : ['0.5', '3', '0']) {
      openOn({ rotatorHost: '127.0.0.1:4533', [key]: 7 }, 'rotator')
      keyIn(await screen.findByLabelText<HTMLInputElement>(label), text)
      await rest()
      expect([text, station[key]]).toEqual([text, Number(text)])
      cleanup()
    }
  })

  it.each(ROTATOR)('a rotator number left empty or at a lone "-" is not saved, nor sent along with another setting: %s', async (label, key) => {
    for (const text of ['', '-']) {
      openOn({ rotatorHost: '127.0.0.1:4533', [key]: 7 }, 'rotator')
      api.get('setSettings').mockClear()
      keyIn(await screen.findByLabelText<HTMLInputElement>(label), text)
      await rest()
      expect([text, saves()]).toEqual([text, []])
      expect(screen.getByText(/^Not saved/)).toBeTruthy()
      fireEvent.click(screen.getByLabelText(t('settings.rotator.flip.aria')))
      await rest()
      expect([text, saves().map((s) => s[key as 'rotCalAzDeg'])]).toEqual([text, [7]])
      cleanup()
    }
  })

  it('says under the gain, not behind the "?", that a typed one can be sent, and the help claims no "only"', async () => {
    openOn({ antTxGainDbi: 6 })
    await openTab('antenna')
    const line = await screen.findByText(/a gain you type here is sent/)
    expect(line.closest('[hidden]')).toBeNull()
    expect(line.closest('.settings-field')).toBe(field('Antenna gain (dBi)').closest('.settings-field'))
    expect(document.getElementById('settings-antenna-gain')!.textContent).not.toMatch(/predictions only/)
  })

  it('the settled rotator line names what moves the rotator by itself, and nothing while that is as shipped', async () => {
    const line = () => document.querySelector('.settings-settled[data-group="rotator"] .settings-settled-values')!.textContent
    const ROTATOR = { rotatorModel: 601, rotatorPort: 'COM5', rotatorBaud: 9600 }
    const with_ = async (held: Partial<Settings>) => {
      openOn({ ...ROTATOR, ...held })
      await openTab('antenna')
      await waitFor(() => expect(line()).toContain('COM5'))
      const words = line()
      cleanup()
      return words
    }
    const plain = await with_({})
    expect(await with_({ rotPostPass: 'stop', rotAllowFlip: false })).toBe(plain)
    expect(await with_({ rotPostPass: 'park' })).toBe(`${plain} · After a pass: Park`)
    expect(await with_({ rotPostPass: 'ready', rotAllowFlip: true })).toBe(`${plain} · After a pass: Ready · Allow flip: on`)
  })

  it('a list walked with a held arrow saves where it ends, once', async () => {
    openOn({ units: 'auto' } as Partial<Settings>)
    await openTab('station')
    const units = (await screen.findByLabelText('Units')) as HTMLSelectElement
    const values = [...units.options].map((o) => o.value).filter((v) => v !== units.value)
    for (const value of values) {
      fireEvent.keyDown(units, { key: 'ArrowDown', code: 'ArrowDown' })
      fireEvent.change(units, { target: { value } })
    }
    await rest()
    expect(saves()).toHaveLength(0)
    fireEvent.keyUp(units, { key: 'ArrowDown', code: 'ArrowDown' })
    await rest()
    expect(saves()).toHaveLength(1)
    expect(station.units).toBe(values[values.length - 1])
  })

  it('an empty callsign is not saved, and does not stop another setting', async () => {
    openOn({ opName: '' })
    await openTab('station')
    const call = await screen.findByLabelText(/^Callsign/)
    fireEvent.change(call, { target: { value: '' } })
    fireEvent.blur(call)
    await rest()
    expect(saves()).toHaveLength(0)
    const name = screen.getByLabelText(/^Operator name/)
    type(name as HTMLInputElement, 'Sam')
    fireEvent.blur(name)
    await rest()
    expect([station.mycall, station.opName]).toEqual(['KD9TAW', 'Sam'])
  })

  it('a number the box does not take is not saved, and stops nothing else', async () => {
    openOn({ cqMaxCalls: 8, disableTxAfter73: false })
    await openTab('ft')
    type(box('cqMaxCalls'), '100')
    fireEvent.blur(box('cqMaxCalls'))
    await rest()
    expect(saves()).toHaveLength(0)
    expect(screen.getByRole('alert').textContent).toMatch(/Stop CQ after N calls/)
    expect(screen.getByRole('button', { name: 'Put back' })).toBeTruthy()
    fireEvent.click(box('disableTxAfter73'))
    await rest()
    expect([station.disableTxAfter73, station.cqMaxCalls]).toEqual([true, 8])
  })

  it('a refused save says so, is not sent again by itself, and Try again sends it', async () => {
    openOn({ disableTxAfter73: false })
    await openTab('ft')
    api.get('setSettings').mockRejectedValueOnce('The disk is full')
    fireEvent.click(box('disableTxAfter73'))
    expect(await screen.findByText('The disk is full')).toBeTruthy()
    await rest()
    expect(saves()).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await rest()
    expect(station.disableTxAfter73).toBe(true)
  })
})

describe('⛔ nothing half-set reaches the radio or a sound device', () => {
  it('port and baud wait for Apply, through another setting saved meanwhile, and go as one change', async () => {
    openOn({}, 'rig-control')
    const port = await screen.findByLabelText(/^Serial Port/, { selector: 'input, select' })
    fireEvent.change(port, { target: { value: 'COM7' } })
    fireEvent.blur(port)
    fireEvent.change(field(/^Baud/), { target: { value: '19200' } })
    await rest()
    expect(saves()).toHaveLength(0)
    expect(screen.getByText(/Nothing has been sent to the radio/).textContent).toMatch(/COM3 → COM7.*38,400 → 19,200/)
    await openTab('ft')
    fireEvent.click(box('disableTxAfter73'))
    await rest()
    expect(saves()).toHaveLength(1)
    expect([station.serialPort, station.baud]).toEqual(['COM3', 38400])
    fireEvent.click(screen.getByRole('button', { name: 'Apply and test' }))
    await rest()
    expect(saves()).toHaveLength(2)
    expect([station.serialPort, station.baud]).toEqual(['COM7', 19200])
    expect(api.get('testCat')).toHaveBeenCalledTimes(1)
    expect(screen.queryByText(/Nothing has been sent to the radio/)).toBeNull()
  })

  it('a sound device waits with the radio’s connection, and one Apply sends both', async () => {
    openOn({}, 'audio')
    fireEvent.change(await screen.findByLabelText(/^Output Device/, { selector: 'select' }), { target: { value: 'other-out' } })
    fireEvent.change(field(/^Serial Port/), { target: { value: 'COM7' } })
    fireEvent.blur(field(/^Serial Port/))
    await rest()
    expect(saves()).toHaveLength(0)
    expect([station.serialPort, station.audioOut]).toEqual(['COM3', 'out-0'])
    fireEvent.click(screen.getByRole('button', { name: 'Apply and test' }))
    await rest()
    expect(saves()).toHaveLength(1)
    expect([station.serialPort, station.audioOut]).toEqual(['COM7', 'other-out'])
  })

  it('the answer to another save leaves a waiting change waiting', async () => {
    const plain = { dataModesPlainSsb: false }
    openOn({ ...plain, radios: [{ ...FTDX10, ...plain }, IC7300] } as never, 'rig-control')
    await screen.findByLabelText(/^Serial Port/, { selector: 'input, select' })
    const ssb = () => {
      const shut = screen.queryByRole('button', { name: /Advanced/, expanded: false })
      if (shut) fireEvent.click(shut)
      return screen.getByRole('switch', { name: /plain SSB/ })
    }
    fireEvent.click(ssb())
    await openTab('ft')
    fireEvent.click(box('disableTxAfter73'))
    await rest()
    expect(saves()).toHaveLength(1)
    expect(saves()[0]).toMatchObject(plain)
    await openTab('radio')
    expect(ssb().getAttribute('aria-checked')).toBe('true')
    fireEvent.click(screen.getByRole('button', { name: 'Apply and test' }))
    await rest()
    expect(saves()[1]).toMatchObject({ dataModesPlainSsb: true })
  })

  it('every save sends the settings the station holds, none missing and none new, and never touches TX', async () => {
    openOn({}, 'rig-control')
    const held = Object.keys(station).sort()
    const port = await screen.findByLabelText(/^Serial Port/, { selector: 'input, select' })
    fireEvent.change(port, { target: { value: 'COM7' } })
    fireEvent.blur(port)
    await openTab('ft')
    fireEvent.click(box('disableTxAfter73'))
    await rest()
    fireEvent.click(screen.getByRole('button', { name: 'Apply and test' }))
    await rest()
    expect(saves()).toHaveLength(2)
    for (const sent of saves()) expect(Object.keys(sent).filter((k) => sent[k as keyof Settings] !== undefined).sort()).toEqual(held)
    expect(api.get('setTxEnabled')).not.toHaveBeenCalled()
  })

  it('the settled line says what is in use until the Apply', async () => {
    openOn({}, 'rig-control')
    // A link to the section opens the group.
    await screen.findByRole('button', { name: 'Done: Radio and its sound' })
    const line = () => document.querySelector('.settings-settled[data-group="radio"]')!.textContent
    const port = field(/^Serial Port/)
    fireEvent.change(port, { target: { value: 'COM7' } })
    fireEvent.blur(port)
    await rest()
    expect(line()).toMatch(/COM3/)
    fireEvent.click(screen.getByRole('button', { name: 'Apply and test' }))
    await rest()
    expect(line()).toMatch(/COM7/)
  })

  it('Discard puts the page back and sends nothing', async () => {
    openOn({}, 'rig-control')
    const port = await screen.findByLabelText(/^Serial Port/, { selector: 'input, select' })
    fireEvent.change(port, { target: { value: 'COM7' } })
    fireEvent.blur(port)
    await rest()
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }))
    await rest()
    expect(field(/^Serial Port/).value).toBe('COM3')
    expect(saves()).toHaveLength(0)
  })

  it('closing Settings with something waiting sends nothing and names it, without its value', async () => {
    const page = openOn({}, 'rig-control')
    const port = await screen.findByLabelText(/^Serial Port/, { selector: 'input, select' })
    fireEvent.change(port, { target: { value: 'COM7' } })
    fireEvent.blur(port)
    await rest()
    expect(localStorage.getItem('nexus.settings.waiting')).toBe('["Serial Port"]')
    page.unmount()
    await rest()
    expect(saves()).toHaveLength(0)
    expect(vi.mocked(pushToast).mock.calls.map((c) => c[0]).join()).toMatch(/Not sent.*Serial Port/)
    expect(localStorage.getItem('nexus.settings.waiting')).toBeNull()
  })
})

describe('nothing typed is lost without a word', () => {
  const said = () => vi.mocked(pushToast).mock.calls.map((c) => String(c[0])).join('\n')
  beforeEach(() => vi.mocked(pushToast).mockClear())
  const tooMany = async () => {
    type(box('cqMaxCalls'), '100')
    fireEvent.blur(box('cqMaxCalls'))
    await rest()
  }

  it('a value outside its box\'s limits is named as Settings closes, with the reason', async () => {
    const page = openOn({ cqMaxCalls: 8 })
    await openTab('ft')
    await tooMany()
    page.unmount()
    await rest()
    expect(station.cqMaxCalls).toBe(8)
    expect(said()).toMatch(/^Not saved, because Nexus did not take it: Stop CQ after N calls\. The old value stays\. ./)
    expect(vi.mocked(pushToast).mock.calls).toHaveLength(1)
  })

  it('so is one the station refuses only after Settings is gone, once, with what it said', async () => {
    const page = openOn({ cqMaxCalls: 8 })
    await openTab('ft')
    api.get('setSettings').mockRejectedValueOnce('The disk is full')
    type(box('cqMaxCalls'), '9')
    page.unmount()
    await rest()
    expect(saves()).toHaveLength(1)
    expect(station.cqMaxCalls).toBe(8)
    expect(said()).toMatch(/Stop CQ after N calls.*The disk is full/)
    expect(vi.mocked(pushToast).mock.calls).toHaveLength(1)
  })

  it('and nothing is said of one that was saved, put back or typed right in the end', async () => {
    const page = openOn({ cqMaxCalls: 8 })
    await openTab('ft')
    await tooMany()
    type(box('cqMaxCalls'), '9')
    page.unmount()
    await rest()
    expect(station.cqMaxCalls).toBe(9)
    expect(said()).toBe('')
  })

  it('a refused value of the station stays through a change of radio, and Try again still asks for it', async () => {
    openOn({ cqMaxCalls: 8 })
    await openTab('ft')
    api.get('setSettings').mockRejectedValueOnce('The disk is full')
    type(box('cqMaxCalls'), '9')
    fireEvent.blur(box('cqMaxCalls'))
    await rest()
    await openTab('radio')
    const edit = screen.getAllByRole('button', { name: /edit/i })
    fireEvent.click(edit[edit.length - 1])
    await rest()
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await rest()
    expect(station.cqMaxCalls).toBe(9)
  })

  it('one of the radio that leaves the page is named', async () => {
    openOn({ radios: [{ ...FTDX10, ratedWatts: 100 }, { ...IC7300, ratedWatts: 5 }], ratedWatts: 100 } as never)
    await openTab('power')
    api.get('setSettings').mockRejectedValueOnce('The disk is full')
    const w = screen.getByLabelText(/^Rated/, { selector: 'input' }) as HTMLInputElement
    type(w, '50')
    fireEvent.blur(w)
    await rest()
    await openTab('radio')
    const edit = screen.getAllByRole('button', { name: /edit/i })
    fireEvent.click(edit[edit.length - 1])
    await rest()
    expect(said()).toMatch(/Not saved, because Nexus did not take it: Rated/)
  })
})

describe('after a crash with something waiting', () => {
  it('the next start names it once, and a damaged note is no note', () => {
    noteWaiting(['Serial Port', 'Baud'])
    expect(takeLeftWaiting()).toEqual(['Serial Port', 'Baud'])
    expect(takeLeftWaiting()).toEqual([])
    localStorage.setItem('nexus.settings.waiting', '{"a":')
    expect(takeLeftWaiting()).toEqual([])
    expect(api.get('setSettings')).not.toHaveBeenCalled()
  })
})

describe('⛔ a transmit safety value changes only by its own Save', () => {
  it('not by leaving the box, Enter, another save, another Apply, Test CAT or closing Settings', async () => {
    const page = openOn({ txWatchdogMin: 12, disableTxAfter73: false })
    await openTab('power')
    type(box('txWatchdogMin'), '2')
    fireEvent.keyDown(box('txWatchdogMin'), { key: 'Enter', code: 'Enter' })
    fireEvent.blur(box('txWatchdogMin'))
    await rest()
    expect(saves()).toHaveLength(0)
    expect(screen.getByText('Not saved yet. Nexus still uses 12.')).toBeTruthy()
    await openTab('ft')
    fireEvent.click(box('disableTxAfter73'))
    await rest()
    expect([station.disableTxAfter73, station.txWatchdogMin]).toEqual([true, 12])
    await openTab('radio')
    fireEvent.click(screen.getAllByRole('button', { name: /Test CAT/ })[0])
    await rest()
    expect(api.get('testCat')).toHaveBeenCalled()
    expect(station.txWatchdogMin).toBe(12)
    page.unmount()
    await rest()
    expect(station.txWatchdogMin).toBe(12)
  })

  it('its Save saves it, and Keep puts the old one back', async () => {
    openOn({ txWatchdogMin: 12 })
    await openTab('power')
    type(box('txWatchdogMin'), '15')
    fireEvent.click(screen.getByRole('button', { name: 'Keep 12' }))
    await rest()
    expect(box('txWatchdogMin').value).toBe('12')
    type(box('txWatchdogMin'), '15')
    fireEvent.click(screen.getByRole('button', { name: 'Save 15' }))
    await rest()
    expect(station.txWatchdogMin).toBe(15)
    expect(saves()).toHaveLength(1)
  })

  it('its Save refuses a number the box does not take, and says why', async () => {
    openOn({ txWatchdogMin: 12 })
    await openTab('power')
    type(box('txWatchdogMin'), '15')
    fireEvent.change(box('txWatchdogMin'), { target: { value: '-3' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save -3' }))
    await rest()
    expect(saves()).toHaveLength(0)
    expect(screen.getByRole('alert').textContent).toMatch(/Tx Watchdog/)
    // Put right, it saves.
    fireEvent.change(box('txWatchdogMin'), { target: { value: '15' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save 15' }))
    await rest()
    expect(station.txWatchdogMin).toBe(15)
  })

  it('a held key presses a safety switch once', async () => {
    openOn({ disableTxAfter73: false })
    await openTab('ft')
    const sw = box('disableTxAfter73')
    expect(fireEvent.keyDown(sw, { key: 'Enter', code: 'Enter' })).toBe(true)
    expect(fireEvent.keyDown(sw, { key: 'Enter', code: 'Enter', repeat: true })).toBe(false)
  })

  it('a wheel over a number box or a list with the keyboard on it is taken by the page', async () => {
    openOn({ txWatchdogMin: 12 })
    await openTab('power')
    box('txWatchdogMin').focus()
    expect(fireEvent.wheel(box('txWatchdogMin'), { deltaY: 100 })).toBe(false)
    await openTab('station')
    box('licenseClass').focus()
    expect(fireEvent.wheel(box('licenseClass'), { deltaY: 100 })).toBe(false)
  })

  it('the licence class waits for its Save, however the list is moved', async () => {
    openOn({ licenseClass: 'general' })
    await openTab('station')
    await screen.findByLabelText(/^Callsign/)
    fireEvent.change(box('licenseClass'), { target: { value: 'extra' } })
    fireEvent.blur(box('licenseClass'))
    await rest()
    expect(station.licenseClass).toBe('general')
    fireEvent.click(screen.getByRole('button', { name: /^Save Amateur Extra|^Save .*Extra/ }))
    await rest()
    expect(station.licenseClass).toBe('extra')
  })
})

describe('after an Apply, a limit\'s Save, a Discard or an Undo', () => {
  const OSN = { takePart: false, showScores: false, consented: true, figures: false, notices: true, watchFields: null, sendHeard: false }
  const osn = () => station.osn as Record<string, unknown>
  const line = () => document.querySelector<HTMLElement>('.settings-saveline')!
  const said = () => line().textContent
  const press = async (b: Element) => {
    act(() => (b as HTMLElement).focus())
    fireEvent.click(b, { detail: 1 })
    await rest()
  }
  const named = (name: string | RegExp) => screen.getByRole('button', { name })
  const undo = () => screen.queryByRole('button', { name: 'Undo' })
  const eqslName = () =>
    [...document.querySelectorAll('.settings-label')].find((l) => l.textContent?.trim() === t('settings.confirmations.eqsl.username.label'))!
      .closest('.settings-field')!.querySelector('input')!
  const sharing = (name: string) => screen.getByRole('switch', { name })
  /** Another switch, saved before: its line is the older one. */
  const older = async () => {
    await openTab('ft')
    await press(box('disableTxAfter73'))
    expect(said()).toBe('Saved: Disable TX after sending 73')
  }
  const limit = async (v: string) => {
    await openTab('power')
    type(box('tuneTimeoutSecs'), v)
    await rest()
  }

  describe('the bar says what was saved', () => {
    it('sharing turned on and applied: named, with no Undo and nothing of the older save', async () => {
      openOn({ osn: { ...OSN, showScores: true }, disableTxAfter73: false } as never)
      await older()
      await openTab('spots')
      await press(sharing('Share how my calls end'))
      await press(named('Apply'))
      expect(osn().takePart).toBe(true)
      expect(said()).toBe('Saved: Share how my calls end is now On.')
      expect(undo()).toBeNull()
    })
    it('several switches applied together, one of them turned on by another: all named', async () => {
      openOn({ osn: OSN } as never)
      await openTab('spots')
      await press(sharing('Share how my calls end'))
      await press(sharing('Show scores'))
      await press(named('Apply'))
      expect(said()).toBe('Saved: Share how my calls end, Show scores, Share what my radio decodes, Use the band figures')
    })
    it('a limit: its name and value, and its Undo puts back that limit and nothing else', async () => {
      openOn({ disableTxAfter73: false, tuneTimeoutSecs: 12 })
      await older()
      await limit('25')
      await press(named('Save 25'))
      expect(said()).toBe('Saved: Tune timeout (s) is now 25.')
      await press(undo()!)
      expect([station.tuneTimeoutSecs, station.disableTxAfter73]).toEqual([12, true])
      expect(box('tuneTimeoutSecs').value).toBe('12')
      expect(document.querySelectorAll('.settings-notsaved')).toHaveLength(0)
      expect(said()).toBe('Saved: Tune timeout (s) is now 12.')
    })
    it('a limit changed elsewhere since: its Undo changes nothing and says so', async () => {
      openOn({ tuneTimeoutSecs: 12 })
      await limit('25')
      await press(named('Save 25'))
      station = { ...station, tuneTimeoutSecs: 30 }
      await press(undo()!)
      expect(station.tuneTimeoutSecs).toBe(30)
      expect(box('tuneTimeoutSecs').value).toBe('30')
      expect(said()).not.toMatch(/Saved/)
    })
    it('a limit in percent', async () => {
      openOn({ maxPowerPhone: 1 } as never)
      await openTab('power')
      type(box('maxPowerPhone'), '25')
      await rest()
      await press(named('Save 25%'))
      expect(station.maxPowerPhone).toBe(0.25)
      expect(said()).toBe('Saved: Max power, Phone is now 25%.')
    })
    it('one box of a group by its name, several by the group\'s', async () => {
      openOn({ rigModel: 1042 }, 'rig-control')
      const port = await screen.findByLabelText(/^Serial Port/, { selector: 'input, select' })
      fireEvent.change(port, { target: { value: 'COM7' } })
      await rest()
      await press(named('Apply and test'))
      expect(said()).toMatch(/^Saved: Serial Port.* is now COM7\.$/)
      fireEvent.change(field(/^Serial Port/), { target: { value: 'COM8' } })
      fireEvent.change(field(/^Baud/), { target: { value: '9600' } })
      await rest()
      await press(named('Apply and test'))
      expect([station.serialPort, station.baud]).toEqual(['COM8', 9600])
      expect(said()).toBe('Saved: Radio and its sound: FTDX10')
      expect(undo()).toBeNull()
    })
    it('refused: no older line beside the reason', async () => {
      openOn({ disableTxAfter73: false, tuneTimeoutSecs: 12 })
      await older()
      await limit('25')
      api.get('setSettings').mockRejectedValueOnce('The disk is full')
      await press(named('Save 25'))
      expect(screen.getByRole('alert').textContent).toBe('The disk is full')
      expect(said()).not.toMatch(/Saved/)
      expect(undo()).toBeNull()
    })
    it('a sharing switch turned off: said, and no Undo that would turn it on', async () => {
      openOn({ osn: { ...OSN, takePart: true }, disableTxAfter73: false } as never)
      await older()
      await openTab('spots')
      await press(sharing('Share how my calls end'))
      expect(osn().takePart).toBe(false)
      expect(said()).toBe('Saved: Share how my calls end is now Off.')
      expect(undo()).toBeNull()
    })
    it('two switches saved as one: both named, as Undo puts both back', async () => {
      openOn({ disableTxAfter73: false, cqPauseSecs: 5, cqMaxCalls: 8 } as never)
      await openTab('ft')
      const real = api.get('setSettings').getMockImplementation() as (...a: unknown[]) => unknown
      let go = () => {}
      api.get('setSettings').mockImplementationOnce((...a: unknown[]) => new Promise((r) => { go = () => r(real(...a)) }))
      type(box('cqMaxCalls'), '9')
      fireEvent.blur(box('cqMaxCalls'))
      await rest()
      await press(box('disableTxAfter73'))
      type(box('cqPauseSecs'), '7')
      fireEvent.blur(box('cqPauseSecs'))
      await rest()
      await act(async () => go())
      await rest()
      expect([station.disableTxAfter73, station.cqPauseSecs]).toEqual([true, 7])
      expect(saves()).toHaveLength(2)
      expect(said()).toMatch(/^Saved: (?=.*Disable TX after sending 73)(?=.*, W)/)
      await press(undo()!)
      expect([station.disableTxAfter73, station.cqPauseSecs, station.cqMaxCalls]).toEqual([false, 5, 9])
    })
  })

  describe('the keyboard stays where it was, and the result is in a live line', () => {
    it('Apply, Discard, Undo and Put back: on the bar\'s line', async () => {
      openOn({ eqslUsername: 'a', disableTxAfter73: false })
      await openTab('uploads')
      const user = eqslName
      expect(line().getAttribute('role')).toBe('status')
      const same = line()
      fireEvent.change(user(), { target: { value: 'b' } })
      await rest()
      await press(named('Apply'))
      expect(document.activeElement).toBe(line())
      expect(said()).toMatch(/is now b\.$/)
      fireEvent.change(user(), { target: { value: 'c' } })
      await rest()
      await press(named('Discard'))
      expect(document.activeElement).toBe(line())
      expect(said()).toMatch(/^Put back: /)
      await older()
      await press(undo()!)
      expect(document.activeElement).toBe(line())
      api.get('setSettings').mockRejectedValueOnce('The disk is full')
      await press(box('disableTxAfter73'))
      await press(named('Put back'))
      expect(document.activeElement).toBe(line())
      expect(said()).toMatch(/^Put back: Disable TX after sending 73/)
      expect(line(), 'one line, never drawn anew: a new one is not read out').toBe(same)
    })
    it('a limit\'s Save and Keep: back in its box', async () => {
      openOn({ tuneTimeoutSecs: 12 })
      await limit('25')
      await press(named('Save 25'))
      expect(document.activeElement).toBe(box('tuneTimeoutSecs'))
      await limit('30')
      await press(named('Keep 25'))
      expect(document.activeElement).toBe(box('tuneTimeoutSecs'))
      expect(said()).toBe('Put back: Tune timeout (s)')
    })
    it('an Apply greyed while it is saved gives the keyboard to the line; one moved on since is left where it is', async () => {
      openOn({ eqslUsername: 'a' })
      await openTab('uploads')
      const real = api.get('setSettings').getMockImplementation() as (...a: unknown[]) => unknown
      let go = () => {}
      api.get('setSettings').mockImplementationOnce((...a: unknown[]) => new Promise((r) => { go = () => r(real(...a)) }))
      const user = eqslName()
      fireEvent.change(user, { target: { value: 'b' } })
      await rest()
      await press(named('Apply'))
      act(() => user.focus())
      await act(async () => go())
      await rest()
      expect(station.eqslUsername).toBe('b')
      expect(document.activeElement).toBe(user)
    })
  })

  it('an OFF still being stored is said beside a setting that was refused', async () => {
    openOn({ osn: { ...OSN, takePart: true, showScores: true } } as never)
    await openTab('ft')
    api.get('setSettings').mockRejectedValueOnce('The disk is full')
    await press(box('disableTxAfter73'))
    expect(said(), 'CONTROL: refused').toMatch(/^Not saved: /)
    await openTab('spots')
    const real = api.get('setSettings').getMockImplementation() as (...a: unknown[]) => unknown
    let go = () => {}
    api.get('setSettings').mockImplementationOnce((...a: unknown[]) => new Promise((r) => { go = () => r(real(...a)) }))
    await press(sharing('Share how my calls end'))
    expect(said()).toMatch(/^Not saved: .* Saving…$/)
    await act(async () => go())
    await rest()
    expect(osn().takePart).toBe(false)
    expect(said()).not.toMatch(/Saving…/)
  })

  it('an OFF still being stored asks for no Apply', async () => {
    openOn({ osn: { ...OSN, takePart: true, showScores: true } } as never)
    await openTab('spots')
    const real = api.get('setSettings').getMockImplementation() as (...a: unknown[]) => unknown
    let go = () => {}
    api.get('setSettings').mockImplementationOnce((...a: unknown[]) => new Promise((r) => { go = () => r(real(...a)) }))
    await press(sharing('Share how my calls end'))
    const bar = () => document.querySelector('.settings-savebar')!.textContent
    expect(bar()).not.toMatch(/Not applied yet/)
    expect(screen.queryByRole('button', { name: 'Apply' })).toBeNull()
    expect(said()).toBe('Saving…')
    await act(async () => go())
    await rest()
    expect(osn().takePart).toBe(false)
    expect(bar()).not.toMatch(/Not applied yet/)
  })
})
