// @vitest-environment jsdom
//
// #637: THE ALERT SOUNDS SECTION IN SETTINGS. One place for how the alert sounds and the cues play:
// Spots & Alerts ▸ Alert sounds holds the volume of them all, a beep switch for each of the four alerts
// (so the pop-up can stay while the beep goes) and a tone per sound. What they do to the sounds is
// alerts.sounds.test.ts; this file pins the operator's half. The fixture is the shipped
// `defaultSettings.json`, which carries none of the six keys, as every existing install's file
// does, and from it the section must show the sounds as they always were. Then the save round
// trip, because a control the panel shows but never writes looks like one that works until the
// next launch.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor, act, within } from '@testing-library/react'
import { saveAll } from './settingsSave.testkit'
import { SettingsPanel } from './SettingsPanel'
import type { FeaturesApi } from '../useFeatures'
import defaultSettings from './__fixtures__/defaultSettings.json'
import { setSoundsOutputRefused } from '../alerts'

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
// The off note's Linux line (below) follows the platform; every other test runs off Linux.
const host = vi.hoisted(() => ({ linux: false }))
vi.mock('../platform', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  get IS_LINUX() {
    return host.linux
  },
}))
vi.mock('../toast', () => ({
  pushToast: vi.fn(),
  withErrorToast: vi.fn(async (fn: () => Promise<unknown>) => fn()),
}))

const radio = {
  id: 0,
  name: 'Radio 1',
  enabled: true,
  serialPort: 'COM3',
  baud: 38400,
  rigModel: 3081,
  rigModelName: 'Icom IC-9700',
  rigConn: 'serial',
  rigAddr: '',
  rigctldPort: 4532,
  rotctldPort: 4533,
  icomNativeCat: true,
  audioIn: 'in-0',
  audioOut: 'out-0',
  txLevel: 0.25,
  rxGain: 1,
  pttMethod: 'cat',
  rotatorModel: 0,
  rotatorPort: '',
  rotatorBaud: 9600,
  rotatorHost: '',
  nativeScope: 'auto',
  bands: [],
}

/** ⚠️ Deliberately the shipped fixture, which carries none of the sound settings: the settings
 *  file of every install that predates them. `stored` is what a later file adds. */
let stored: Record<string, unknown> = {}
function settingsDoc() {
  return {
    ...defaultSettings,
    ...stored,
    ...radio,
    mycall: 'KD9TAW',
    mygrid: 'EN52',
    activeRadio: 0,
    radios: [radio],
  } as never
}

const features: FeaturesApi = {
  enabled: () => true,
  setEnabled: vi.fn(),
  all: () => [],
  profile: 'full',
  setProfile: vi.fn(),
} as unknown as FeaturesApi

function renderPanel() {
  return render(
    <SettingsPanel
      activeRadioId={0}
      radio={undefined}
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

beforeEach(() => {
  for (const spy of Object.values(api.spies)) {
    spy.mockClear()
    spy.mockImplementation(() => Promise.resolve(null))
  }
  api.get('getSettings').mockImplementation(() => Promise.resolve(settingsDoc()))
  api.get('getRigModels').mockImplementation(() => Promise.resolve([]))
  api.get('getAllRigModels').mockImplementation(() => Promise.resolve([]))
  api.get('getSerialPortsDetailed').mockImplementation(() => Promise.resolve([]))
  api.get('getBandPlan').mockImplementation(() => Promise.resolve([]))
  api.get('getAudioDevices').mockImplementation(() => Promise.resolve({ input: [], output: [] }))
  api.get('getCredentialsStatus').mockImplementation(() => Promise.resolve([]))
  api.get('detectRigs').mockImplementation(() => Promise.resolve([]))
  api.get('appVersion').mockImplementation(() => Promise.resolve('1.0.1'))
  api.get('getDxccEntityNames').mockImplementation(() =>
    Promise.resolve(['France', 'Fed. Rep. of Germany', 'Japan', 'United States']),
  )
})
afterEach(cleanup)


async function openSounds() {
  renderPanel()
  fireEvent.click(await screen.findByRole('tab', { name: 'Spots and alerts' }))
  const legend = (await screen.findAllByText('Alert sounds')).find((el) => el.tagName === 'LEGEND')!
  return legend.closest('fieldset') as HTMLFieldSetElement
}

const volume = () => screen.getByRole('slider', { name: 'Alert sound volume' }) as HTMLInputElement
const beep = (sound: string) =>
  screen.getByText(`${sound}: beep`).closest('label')?.querySelector('button[role="switch"]') as HTMLButtonElement
const tone = (sound: string) => screen.getByRole('combobox', { name: `${sound}: tone` }) as HTMLSelectElement

const ALERTS = ['My call', 'New DXCC and grid alerts', 'CQ calls', 'New POTA activation']
const CUES = ['TX / RX earcon', 'Decode-batch tick', 'CW turn sound', 'Log prompt sound']

async function clickSave() {
  await saveAll()
}
const lastSaved = () => {
  const calls = api.get('setSettings').mock.calls
  return calls[calls.length - 1][0] as Record<string, unknown>
}
async function save() {
  const before = api.get('setSettings').mock.calls.length
  await clickSave()
  await waitFor(() => expect(api.get('setSettings').mock.calls.length).toBeGreaterThan(before))
  return lastSaved()
}

beforeEach(() => {
  stored = {}
})

describe('the Alert sounds section in Settings (#637)', () => {
  it('is its own section of Spots & Alerts and holds every sound control', async () => {
    const section = await openSounds()
    expect(section.id).toBe('settings-alert-sounds')
    expect(section.contains(volume())).toBe(true)
    for (const sound of ALERTS) expect(section.contains(beep(sound)), sound).toBe(true)
    for (const sound of [...CUES, ...ALERTS]) expect(section.contains(tone(sound)), sound).toBe(true)
  })

  it('says when a sound goes out on the air without a press on the "?", which the other text needs', async () => {
    await openSounds()
    expect(screen.getByText(/How the alert sounds and the cues play/).closest('[hidden]'), 'control: behind the "?"').not.toBeNull()
    expect(screen.getByText(/Any sound here can go out on the air/).closest('[hidden]')).toBeNull()
  })

  it.each(['file', 'voice'])('says how long and how often on the air right under a sound as soon as it is set to %s', async (choice) => {
    await openSounds()
    const more = () => screen.queryByText(/A file with pauses can key it again after each pause/)
    expect(more()).toBeNull()
    fireEvent.change(tone('CQ calls'), { target: { value: choice } })
    expect(more()?.closest('[hidden]')).toBeNull()
    expect(more()?.closest('.settings-field')?.contains(tone('CQ calls')), 'under the menu just used').toBe(true)
    // Once on the page, under the first such sound (`more` fails on two).
    fireEvent.change(tone('My call'), { target: { value: choice } })
    expect(more()?.closest('.settings-field')?.contains(tone('My call'))).toBe(true)
    fireEvent.change(tone('My call'), { target: { value: 'standard' } })
    expect(more()?.closest('.settings-field')?.contains(tone('CQ calls'))).toBe(true)
    fireEvent.change(tone('CQ calls'), { target: { value: 'low' } })
    expect(more()).toBeNull()
  })

  it('shows the sounds as they always were from a settings file that has never heard of them', async () => {
    await openSounds()
    expect(volume().value, 'an old settings file changed the volume').toBe('100')
    for (const sound of ALERTS) expect(beep(sound).getAttribute('aria-checked'), sound).toBe('true')
    for (const sound of [...CUES, ...ALERTS]) {
      expect(tone(sound).value, sound).toBe('standard')
      expect(Array.from(tone(sound).options, (o) => o.value)).toEqual(
        ['standard', 'low', 'high', 'bright', 'buzzer', 'file', ...(sound === 'Decode-batch tick' ? [] : ['voice'])],
      )
    }
  })

  it('saved untouched, writes nothing that changes a sound', async () => {
    await openSounds()
    // Any edit makes the form saveable; the volume put back is the sounds as they were.
    fireEvent.change(volume(), { target: { value: '60' } })
    fireEvent.change(volume(), { target: { value: '100' } })
    const doc = await save()
    expect(doc.soundVolumePct).toBe(100)
    expect(doc.soundTones ?? {}).toEqual({})
    for (const key of ['alertMyCallSound', 'alertNewSound', 'alertCqSound', 'potaNewActivationSound'])
      expect(doc[key], key).not.toBe(false)
  })

  it('writes the volume', async () => {
    await openSounds()
    fireEvent.change(volume(), { target: { value: '40' } })
    expect(screen.getByText('40%')).toBeTruthy()
    expect((await save()).soundVolumePct, '40% never reached the saved document').toBe(40)
  })

  it('writes each beep switch to its own key, off and back on, and leaves the alert on', async () => {
    await openSounds()
    const keys = ['alertMyCallSound', 'alertNewSound', 'alertCqSound', 'potaNewActivationSound']
    for (const [i, sound] of ALERTS.entries()) {
      fireEvent.click(beep(sound))
      expect(beep(sound).getAttribute('aria-checked'), sound).toBe('false')
      const doc = await save()
      expect(doc[keys[i]], `${sound}: off never reached the saved document`).toBe(false)
      for (const other of keys.filter((k) => k !== keys[i])) expect(doc[other], `${sound} wrote ${other}`).not.toBe(false)
      expect(doc.alertMyCall, 'the beep switch turned the alert itself off').toBe(defaultSettings.alertMyCall)
      expect(doc.alertNew).toBe(defaultSettings.alertNew)
      fireEvent.click(beep(sound))
      expect((await save())[keys[i]], `${sound}: on again`).toBe(true)
    }
  })

  it('writes a chosen tone under its sound, and no entry when put back to Standard', async () => {
    await openSounds()
    fireEvent.change(tone('My call'), { target: { value: 'high' } })
    fireEvent.change(tone('Log prompt sound'), { target: { value: 'buzzer' } })
    expect((await save()).soundTones).toEqual({ myCall: 'high', logPrompt: 'buzzer' })
    fireEvent.change(tone('My call'), { target: { value: 'standard' } })
    expect((await save()).soundTones).toEqual({ logPrompt: 'buzzer' })
  })

  it('a file of the operator\'s own: chosen, tested, saved under its sound', async () => {
    const section = await openSounds()
    const button = (name: string) => within(section).queryByRole('button', { name })
    expect(button('Choose a WAV file for My call'), 'not before it is asked for').toBeNull()
    fireEvent.change(tone('My call'), { target: { value: 'file' } })
    expect(within(section).getByText('No file chosen')).toBeTruthy()
    expect(button('Test the sound for My call'), 'nothing to test yet').toBeNull()
    api.get('pickJs8SoundFile').mockImplementation(() => Promise.resolve('C:\\Sounds\\call.wav'))
    fireEvent.click(button('Choose a WAV file for My call')!)
    expect(await within(section).findByText('call.wav')).toBeTruthy()
    api.get('alertSoundSamples').mockImplementation(() => Promise.resolve({ rate: 8000, samples: [1] }))
    fireEvent.click(button('Test the sound for My call')!)
    await waitFor(() => expect(api.get('alertSoundSamples')).toHaveBeenLastCalledWith('C:\\Sounds\\call.wav'))
    // Each change saves itself a moment later, so the two may come in one save or in two.
    await clickSave()
    const saved = () => Object.assign({}, ...api.get('setSettings').mock.calls.map((c) => c[0])) as Record<string, unknown>
    await waitFor(() => expect(saved().soundFiles).toEqual({ myCall: 'C:\\Sounds\\call.wav' }))
    expect(saved().soundTones).toEqual({ myCall: 'file' })
  })

  it('cancelling the file picker changes nothing', async () => {
    stored = { soundTones: { cq: 'file' }, soundFiles: { cq: '/s/cq.wav' } }
    const section = await openSounds()
    fireEvent.click(within(section).getByRole('button', { name: 'Choose a WAV file for CQ calls' }))
    await waitFor(() => expect(api.get('pickJs8SoundFile')).toHaveBeenCalled())
    expect(within(section).getByText('cq.wav')).toBeTruthy()
  })

  it('a spoken sound can be tested and needs no file', async () => {
    const section = await openSounds()
    fireEvent.change(tone('My call'), { target: { value: 'voice' } })
    expect(within(section).queryByRole('button', { name: 'Choose a WAV file for My call' })).toBeNull()
    api.get('alertSpeechSamples').mockImplementation(() => Promise.resolve({ rate: 8000, samples: [1] }))
    fireEvent.click(within(section).getByRole('button', { name: 'Test the sound for My call' }))
    expect((await save()).soundTones).toEqual({ myCall: 'voice' })
    await waitFor(() => expect(api.get('alertSpeechSamples')).toHaveBeenLastCalledWith('Calling you', 'en'))
  })

  it('on a computer driving the station a file is not chosen here; the voice is', async () => {
    stored = { stationOnlySettings: ['soundFiles'], soundTones: { cq: 'file' } }
    const section = await openSounds()
    expect(tone('CQ calls').value).toBe('file')
    expect(within(section).queryByRole('button', { name: 'Choose a WAV file for CQ calls' })).toBeNull()
    const option = (v: string) => Array.from(tone('My call').options).find((o) => o.value === v)!
    expect([option('file').disabled, option('voice').disabled]).toEqual([true, false])
  })

  // Spoken or a file there is the standard tone (alertClips.ts), so the menu says it over the two, before one is
  // chosen, and a line under the menu while one is.
  it('the menu says that a file and the voice play the standard tone on a computer driving a station', async () => {
    const HERE = 'Plays the standard tone on this computer'
    const under = (sound: string) =>
      Array.from(tone(sound).querySelectorAll('optgroup')).map((g) => [g.label, ...Array.from(g.querySelectorAll('option')).map((o) => o.value)])
    const line = (sound: string) => tone(sound).closest('.settings-field')!.querySelector('[data-standard-here]')?.textContent ?? null
    stored = { soundTones: { cq: 'voice' } }
    await openSounds()
    expect([under('CQ calls'), line('CQ calls')], 'at the station').toEqual([[], null])
    cleanup()
    api.get('clientStatus').mockImplementation(() => Promise.resolve({ station: 'shack', phase: 'live', reason: null } as never))
    stored = { stationOnlySettings: ['soundFiles'], soundTones: { cq: 'voice', decodeTick: 'file' } }
    await openSounds()
    await waitFor(() => expect(line('CQ calls')).toBe(HERE))
    expect(line('Decode-batch tick')).toBe(HERE)
    expect(line('My call'), 'not of a built-in tone').toBeNull()
    for (const sound of [...ALERTS, ...CUES]) {
      expect(under(sound), sound).toEqual([[HERE, 'file', ...(sound === 'Decode-batch tick' ? [] : ['voice'])]])
    }
    expect(tone('CQ calls').selectedOptions[0].text).toBe('Spoken')
  })

  it('shows what a settings file stores, and keeps an entry it does not know', async () => {
    stored = {
      soundVolumePct: 150,
      alertCqSound: false,
      soundTones: { cq: 'low', myCall: 'kazoo', doorbell: 'high' },
    }
    await openSounds()
    expect(volume().value).toBe('150')
    expect(beep('CQ calls').getAttribute('aria-checked')).toBe('false')
    expect(beep('My call').getAttribute('aria-checked')).toBe('true')
    expect(tone('CQ calls').value).toBe('low')
    expect(tone('My call').value, 'a tone this build does not know shows as Standard').toBe('standard')
    fireEvent.change(tone('CW turn sound'), { target: { value: 'bright' } })
    expect((await save()).soundTones).toEqual({ cq: 'low', myCall: 'kazoo', doorbell: 'high', cwTurn: 'bright' })
  })
})

// #637: the output hold (alerts.ts `setSoundsOutputRefused`) silences every beep while this
// computer's default output is, or may be, a TX audio device, and before the station first answers.
// Without a word here the volume and tone menus would seem to do nothing, so the section says why
// and how to get them back, and says nothing while the sounds are allowed.
describe('the Alert sounds section says when the sounds are off for the radio\'s sake (#637)', () => {
  const offNote = (section: HTMLElement) => section.querySelector('[data-sounds-off]')
  afterEach(() => {
    setSoundsOutputRefused(null)
    host.linux = false
  })

  it('says nothing while the sounds are allowed', async () => {
    setSoundsOutputRefused(null)
    const section = await openSounds()
    expect(offNote(section)).toBeNull()
  })

  it('says the output is the radio\'s transmit audio, and how to get them back', async () => {
    setSoundsOutputRefused('txDevice')
    const section = await openSounds()
    const note = offNote(section)
    expect(note?.textContent).toMatch(/Alert sounds are off: this computer’s sound output is your radio’s transmit audio/)
    expect(note?.textContent).toMatch(/default output/)
  })

  it('names the TX audio setting when the radio transmits from the system default', async () => {
    setSoundsOutputRefused('txDefault')
    const section = await openSounds()
    expect(offNote(section)?.textContent).toMatch(/Settings ▸ Radio ▸ Audio ▸ Output Device \(TX\)/)
  })

  it('says the output may be the radio\'s when Nexus cannot tell', async () => {
    setSoundsOutputRefused('txUnsure')
    const section = await openSounds()
    expect(offNote(section)?.textContent).toMatch(/cannot tell this computer’s sound output apart from a radio’s transmit audio/)
  })

  // Every radio's TX audio device counts, one not in use included (tempo_audio's
  // tx_audio_devices lists them all), and Radio ▸ Audio edits only the radio in use: the line
  // names where another radio's is set, or following it can leave the sounds off.
  it('says another radio\'s TX audio counts too, and where it is set', async () => {
    setSoundsOutputRefused('txDefault')
    const section = await openSounds()
    const text = offNote(section)?.textContent ?? ''
    expect(text).toMatch(/one you are not using/)
    expect(text).toMatch(/Settings ▸ Radio ▸ Radios/)
  })

  // Before the first answer the platform's own reason is not known yet: the line must say
  // nothing about any one platform, on any of them.
  it('says nothing platform-specific before the first answer, on any platform', async () => {
    for (const linux of [false, true]) {
      host.linux = linux
      setSoundsOutputRefused('unknown')
      const section = await openSounds()
      const text = offNote(section)?.textContent ?? ''
      expect(text, `linux=${linux}`).toMatch(/Alert sounds are off until Nexus has checked/)
      expect(text, `linux=${linux}`).not.toMatch(/Linux|sound server/)
      cleanup()
    }
  })

  // On Linux the window's default output is the sound server's `default`, which no TX audio
  // device can be proven different from (tempo_audio notify_sound: Server against a card is
  // unsure, against the server the same), so EVERY reason there ends the same way: choosing
  // another default output, or naming the radio's card instead of "System default", leaves the
  // sounds off. The line says what does bring them back, never a fix that does not work there.
  it('on Linux, says what brings them back there instead of a fix that does not work', async () => {
    host.linux = true
    for (const why of ['txDevice', 'txDefault', 'txUnsure']) {
      setSoundsOutputRefused(why)
      const section = await openSounds()
      const text = offNote(section)?.textContent ?? ''
      expect(text, why).toMatch(/on Linux/)
      expect(text, why).toMatch(/choosing a different output does not change that/)
      expect(text, why).toMatch(/sends its transmit audio through this computer’s sound cards or has an Output Device \(TX\) set/)
      expect(text, why).not.toMatch(/To hear them, (make a different sound card|pick the radio’s own sound card)/)
      cleanup()
    }
  })

  it('off Linux, keeps the way back that works there', async () => {
    host.linux = false
    setSoundsOutputRefused('txDevice')
    const section = await openSounds()
    const text = offNote(section)?.textContent ?? ''
    expect(text).toMatch(/make a different sound card this computer’s default output/)
    expect(text).not.toMatch(/Linux/)
  })

  it('follows the station\'s answer while the section is open', async () => {
    setSoundsOutputRefused('unknown')
    const section = await openSounds()
    expect(offNote(section)).not.toBeNull()
    act(() => setSoundsOutputRefused(null))
    expect(offNote(section), 'the note stayed after the sounds were allowed').toBeNull()
    act(() => setSoundsOutputRefused('txDevice'))
    expect(offNote(section)).not.toBeNull()
  })
})
