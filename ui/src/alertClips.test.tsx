// @vitest-environment jsdom
// #637: the operator's own WAV files and the spoken words, from the settings to the sound. The
// station's commands are answered at the Tauri bridge and WebAudio is a recording stand-in, so
// what is read, what plays, at which level and what cuts it are the shipped code's own.
import { act, cleanup, render, renderHook, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { __resetAlertClipsForTest, testOwnSound, useAlertClips } from './alertClips'
import * as alerts from './alerts'
import type { NeededAlert, SoundClip } from './alerts'
import { subscribeSnapshot } from './api'
import { Toasts } from './components/Toasts'
import { installCatalog, setLocale } from './i18n'
import { DE } from './i18n/de'
import { dismissToast, subscribeToasts, type Toast } from './toast'
import type { Settings } from './types'

interface Played {
  /** The clip's first sample, ×32768: which clip it is. `null` for a built-in note. */
  clip: number | null
  level: number
  rate?: number
  cut: boolean
  end: () => void
}
let played: Played[] = []
let ctxState = 'running'
class FakeAudioContext {
  currentTime = 0
  destination = {}
  get state() {
    return ctxState
  }
  resume() {
    return Promise.resolve()
  }
  createBuffer(_channels: number, length: number, rate: number) {
    const data = new Float32Array(length)
    return { rate, getChannelData: () => data }
  }
  private source(clip: () => number | null, rate: () => number | undefined) {
    const source = { onended: null as null | (() => void), connect() {}, stop: (t?: number) => t === undefined && (mine.cut = true) }
    const mine: Played = { clip: null, level: 0, cut: false, end: () => source.onended?.() }
    return Object.assign(source, {
      start() {
        mine.clip = clip()
        mine.rate = rate()
        mine.level = lastGain
        played.push(mine)
      },
    })
  }
  createOscillator() {
    return Object.assign(this.source(() => null, () => undefined), {
      type: 'sine',
      frequency: { value: 0, setValueAtTime() {}, exponentialRampToValueAtTime() {} },
    })
  }
  createBufferSource() {
    const s: { buffer: null | { rate: number; getChannelData: () => Float32Array } } = Object.assign(
      this.source(
        () => Math.round(s.buffer!.getChannelData()[0] * 32768),
        () => s.buffer!.rate,
      ),
      { buffer: null },
    )
    return s
  }
  createGain() {
    lastGain = 0
    return {
      gain: {
        set value(v: number) {
          lastGain = v
        },
        setValueAtTime() {},
        exponentialRampToValueAtTime() {},
      },
      connect() {},
    }
  }
}
let lastGain = 0

/** The station's disk and this computer's voice: the first sample names the clip. */
const FILES: Record<string, SoundClip | string> = {}
let voice: (words: string, lang: string) => Promise<SoundClip>
const WORDS: Record<string, number> = { 'Calling you': 101, 'New one': 102, 'Rare grid': 103, Logged: 104, 'Log this contact': 105, Receiving: 106 }
let radio: Record<string, unknown> = {}
let output: string | null = null
const bridge = vi.fn((cmd: string, args?: Record<string, string>) => {
  if (cmd === 'alert_sound_samples') {
    const f = FILES[args!.file] ?? 'missing'
    return typeof f === 'string' ? Promise.reject(f) : Promise.resolve(f)
  }
  if (cmd === 'alert_speech_samples') return voice(args!.words, args!.lang)
  if (cmd === 'get_snapshot') return Promise.resolve({ radio })
  if (cmd === 'ui_sounds_refused') return Promise.resolve(output)
  return Promise.reject(new Error(`unexpected ${cmd}`))
})

let toasts: Toast[] = []
let unsubscribe = () => {}
const flush = () => vi.advanceTimersByTimeAsync(0)
const RX = { transmitting: false, txBusyReason: null, rigKeyed: false }

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('AudioContext', FakeAudioContext)
  ;(window as unknown as { AudioContext: unknown }).AudioContext = FakeAudioContext
  ;(window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = { invoke: bridge }
  setLocale('en')
  played = []
  ctxState = 'running'
  radio = { ...RX }
  output = null
  for (const k of Object.keys(FILES)) delete FILES[k]
  FILES['/s/call.wav'] = { rate: 22050, samples: [7, 7] }
  FILES['/s/cq.wav'] = { rate: 8000, samples: [8, 8] }
  voice = (words) => Promise.resolve({ rate: 16000, samples: [WORDS[words] ?? 999, 0] })
  bridge.mockClear()
  __resetAlertClipsForTest()
  unsubscribe = subscribeToasts((all) => (toasts = all))
})
afterEach(() => {
  cleanup()
  for (const x of [...toasts]) dismissToast(x.id)
  unsubscribe()
  alerts.setSoundsOnAir(false)
  alerts.setSoundsOnAir(true)
  alerts.setSoundsOnAir(false)
  alerts.setSoundsOutputRefused(null)
  alerts.setAlertSounds(null)
  alerts.setOwnClips({ files: {}, words: {} })
  delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

/** The App's own two effects on a settings document, its clips ready. */
async function use(doc: Record<string, unknown>) {
  const settings = doc as unknown as Settings
  alerts.setAlertSounds(settings)
  const hook = renderHook(({ s }) => useAlertClips(s), { initialProps: { s: settings } })
  await vi.advanceTimersByTimeAsync(5)
  return hook
}
const needed = (kind: NeededAlert['kind']): NeededAlert => ({ kind, call: 'JA1ABC', entity: null, grid: null, tier: null, watch: null, work: null })
const alert = (kind: NeededAlert['kind']) => alerts.showNeededAlert(needed(kind))
const clips = () => played.map((p) => p.clip)
const errors = () => toasts.filter((x) => x.kind === 'error').map((x) => x.message)

const FILE = { soundTones: { myCall: 'file' }, soundFiles: { myCall: '/s/call.wav' } }
const VOICE = { soundTones: { myCall: 'voice', newOne: 'voice', logPrompt: 'voice', txState: 'voice' } }

describe('the operator\'s own file and the spoken words', () => {
  it('a chosen file plays for its sound alone, in place of the tone, at its own rate', async () => {
    await use(FILE)
    alert('myCall')
    expect(played.map(({ clip, rate, level }) => ({ clip, rate, level }))).toEqual([{ clip: 7, rate: 22050, level: 1 }])
    played = []
    alert('cq')
    expect(clips(), 'another sound keeps its tone').toEqual([null])
  })

  it('a spoken alert says what happened: calling you, new one, rare grid, logged, to be logged, receiving', async () => {
    await use(VOICE)
    const says = (fn: () => void) => {
      played = []
      fn()
      const heard = clips()
      played.forEach((p) => p.end())
      return heard
    }
    expect(says(() => alert('myCall'))).toEqual([101])
    expect(says(() => alert('newDxcc'))).toEqual([102])
    expect(says(() => alert('rareGrid'))).toEqual([103])
    expect(says(() => alerts.logPromptEarcon(true))).toEqual([104])
    expect(says(() => alerts.logPromptEarcon())).toEqual([105])
    expect(says(() => alerts.txEarcon(false))).toEqual([106])
  })

  it('nothing chosen asks the station for nothing and plays the tones', async () => {
    await use({ soundTones: { myCall: 'high' }, soundFiles: { myCall: '/s/call.wav' } })
    alert('myCall')
    expect(clips()).toEqual([null])
    expect(bridge).not.toHaveBeenCalled()
  })

  it('the decode tick has a file and no voice', async () => {
    await use({ soundTones: { decodeTick: 'voice' } })
    expect(bridge).not.toHaveBeenCalled()
    expect(alerts.soundChoiceOf('decodeTick', 'voice')).toBe('standard')
    expect(alerts.soundChoiceOf('decodeTick', 'file')).toBe('file')
  })

  it('the volume scales both, never past full scale, and 0 silences them', async () => {
    FILES['/s/call.wav'] = { rate: 8000, samples: [16384, 0] }
    await use({ ...FILE, soundVolumePct: 50 })
    alert('myCall')
    alerts.setAlertSounds({ ...FILE, soundVolumePct: 200 } as unknown as Settings)
    played[0].end()
    alert('myCall')
    expect(played.map((p) => p.level)).toEqual([0.5, 2])
    FILES['/s/call.wav'] = { rate: 8000, samples: [32767, 0] }
    cleanup()
    played[1].end()
    await use({ ...FILE, soundVolumePct: 200 })
    alert('myCall')
    expect(played[2].level).toBeCloseTo(1, 3)
    played = []
    alerts.setSoundsOnAir(true)
    alerts.setSoundsOnAir(false)
    alerts.setAlertSounds({ ...FILE, soundVolumePct: 0 } as unknown as Settings)
    alert('myCall')
    expect(played).toEqual([])
  })

  it('one is said after the other, each once, never on top of another', async () => {
    await use(VOICE)
    alert('newDxcc')
    alert('newDxcc')
    alert('myCall')
    alert('myCall')
    expect(clips()).toEqual([102])
    played[0].end()
    expect(clips()).toEqual([102, 101])
    played[1].end()
    expect(clips()).toEqual([102, 101])
  })
})

describe('⛔ no file and no word goes into a transmission', () => {
  const KEYED: Array<[string, Record<string, unknown>]> = [
    ['an FT over', { ...RX, transmitting: true }],
    ['a voice, CW, tune, RTTY, PSK or SSTV over', { ...RX, txBusyReason: 'voice' }],
    ['the rig keyed by its own PTT', { ...RX, rigKeyed: true }],
  ]
  for (const [choice, doc] of [['a file', FILE], ['a voice', VOICE]] as const) {
    for (const [what, keyed] of KEYED) {
      it(`${what}: ${choice} sounding is cut, what waits is dropped, and none starts until it is over`, async () => {
        await use({ ...doc, soundTones: { ...doc.soundTones, cq: 'file' }, soundFiles: { myCall: '/s/call.wav', cq: '/s/cq.wav' } })
        const stop = subscribeSnapshot(() => {})
        await vi.advanceTimersByTimeAsync(300)
        alert('myCall')
        alert('cq')
        expect(played.length, 'control: receiving, it is heard').toBe(1)
        expect(played[0].cut).toBe(false)
        radio = keyed
        await vi.advanceTimersByTimeAsync(300)
        expect(played[0].cut, 'still sounding on the air').toBe(true)
        played[0].end()
        alert('myCall')
        alert('cq')
        await vi.advanceTimersByTimeAsync(3000)
        expect(played.length, 'something started on the air').toBe(1)
        radio = { ...RX }
        await vi.advanceTimersByTimeAsync(300)
        expect(played.length, 'a sound held back came later').toBe(1)
        alert('myCall')
        expect(played.length, 'control: receiving again').toBe(2)
        played[1].end()
        expect(played.length, 'what waited at key-down came after it').toBe(2)
        stop()
      })
    }

    it(`${choice} is cut, and none starts, while the output may be a radio's transmit audio`, async () => {
      await use(doc)
      const stop = subscribeSnapshot(() => {})
      alert('myCall')
      expect(played, 'before the first answer').toEqual([])
      await flush()
      alert('myCall')
      expect(played.length, 'control: a clear answer').toBe(1)
      output = 'txDevice'
      await vi.advanceTimersByTimeAsync(5000)
      expect(played[0].cut).toBe(true)
      alert('myCall')
      expect(played.length).toBe(1)
      stop()
    })
  }

  it('one made ready while the radio is on the air waits for the next alert, never plays by itself', async () => {
    alerts.setSoundsOnAir(true)
    await use(VOICE)
    expect(played).toEqual([])
    alerts.setSoundsOnAir(false)
    await vi.advanceTimersByTimeAsync(1000)
    expect(played).toEqual([])
  })

  it('Test is held as well, and says why nothing is heard', async () => {
    alerts.setSoundsOnAir(true)
    await testOwnSound('myCall', '/s/call.wav', 1)
    await testOwnSound('myCall', null, 1)
    alerts.setSoundsOnAir(false)
    alerts.setSoundsOutputRefused('txDefault')
    await testOwnSound('myCall', '/s/call.wav', 1)
    expect(played).toEqual([])
    const said = toasts.map((x) => x.message)
    expect(said.filter((m) => m.includes('while you transmit')).length).toBe(2)
    expect(said.filter((m) => m.includes('the alert sounds are off')).length).toBe(1)
    alerts.setSoundsOutputRefused(null)
    await testOwnSound('myCall', '/s/call.wav', 0.25)
    expect(played.map((p) => [p.clip, p.level]), 'control').toEqual([[7, 0.25]])
  })
})

describe('what cannot be played is said once, and the standard tone plays', () => {
  for (const [why, words] of [
    ['missing', 'it is not there'],
    ['tooLarge', 'it is larger than 10 MB'],
    ['notWav', 'it is not a WAV file'],
    ['badFormat', 'its format is not one Nexus can play'],
    ['network', 'it is on another computer'],
  ]) {
    it(`a file: ${why}`, async () => {
      FILES['/s/call.wav'] = why
      const hook = await use(FILE)
      expect(errors().length).toBe(1)
      expect(errors()[0]).toContain('call.wav')
      expect(errors()[0]).toContain(words)
      alert('myCall')
      alert('myCall')
      expect(clips()).toEqual([null, null])
      hook.rerender({ s: { ...FILE } as unknown as Settings })
      await vi.advanceTimersByTimeAsync(5)
      expect(errors().length, 'said again on the next save').toBe(1)
    })
  }

  it('a file put right plays from the next save on', async () => {
    const good = FILES['/s/call.wav']
    FILES['/s/call.wav'] = 'missing'
    const hook = await use(FILE)
    FILES['/s/call.wav'] = good
    hook.rerender({ s: { ...FILE } as unknown as Settings })
    await vi.advanceTimersByTimeAsync(5)
    alert('myCall')
    expect(clips()).toEqual([7])
  })

  it('a computer with no voice for the language: once for all the sounds, and the tones', async () => {
    voice = () => Promise.reject('noVoice')
    await use(VOICE)
    expect(errors().length).toBe(1)
    expect(errors()[0]).toContain('no voice for the language')
    alert('myCall')
    expect(clips()).toEqual([null])
    expect(alerts.txEarcon(false), 'a tone is not speech').toBe(false)
  })

  it('no file chosen yet, or a station\'s file this computer does not have: the tone, and no message', async () => {
    await use({ soundTones: { myCall: 'file' }, soundFiles: {} })
    alert('myCall')
    expect(clips()).toEqual([null])
    expect(errors()).toEqual([])
  })

  it('a browser asks for neither and plays the tones', async () => {
    delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__
    await use({ ...VOICE })
    alert('myCall')
    expect(clips()).toEqual([null])
    expect(errors()).toEqual([])
  })
})

describe('the words are in the language Nexus is set to', () => {
  it('asks for them in it, and again when it changes', async () => {
    const asked: string[] = []
    voice = (words, lang) => {
      asked.push(`${lang}: ${words}`)
      return Promise.resolve({ rate: 16000, samples: [1] })
    }
    installCatalog('de', DE)
    await use({ soundTones: { myCall: 'voice' } })
    await act(async () => {
      setLocale('de')
      await vi.advanceTimersByTimeAsync(5)
    })
    expect(asked).toEqual(['en: Calling you', 'de: Sie werden gerufen'])
  })
})

describe('a screen reader is not told what Nexus has just said', () => {
  /** What a screen reader is told as the pop-ups appear: the live regions' text. */
  const told = async () => {
    await vi.advanceTimersByTimeAsync(100)
    return Array.from(document.querySelectorAll('[role="status"][aria-live="assertive"], [role="status"][aria-live="polite"]'), (el) =>
      (el.textContent ?? '').replace(/\u200b/g, '').trim(),
    ).filter(Boolean)
  }

  it('spoken: the pop-up is on the screen and silent', async () => {
    render(<Toasts />)
    await use(VOICE)
    alert('myCall')
    expect(await told()).toEqual([])
    expect(screen.getByText(/JA1ABC is calling you/)).toBeTruthy()
  })

  for (const [what, before] of [
    ['a tone', () => {}],
    ['held on the air', () => alerts.setSoundsOnAir(true)],
    ['an audio output not running yet', () => (ctxState = 'suspended')],
  ] as const) {
    it(`not spoken (${what}): the reader is told as ever`, async () => {
      render(<Toasts />)
      await use(what === 'a tone' ? {} : VOICE)
      before()
      alert('myCall')
      expect((await told()).join()).toContain('JA1ABC is calling you')
    })
  }
})
