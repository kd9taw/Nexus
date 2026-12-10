// @vitest-environment jsdom
// #637: the alert sounds' volume, tone and beep switches. Every sound here is a WebAudio
// oscillator, so the tests stand a recording AudioContext in for the real one and read back what
// each sound asked of it: the waveform, the pitch and the loudest gain it ramps to.
//
// The first block is the baseline: what every sound asked for before any of the three existed.
// An operator who touches nothing must go on hearing exactly that.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as alerts from './alerts'
import { pushToast } from './toast'
import type { NeededAlert } from './alerts'
import type { DecodeRow, Settings } from './types'

vi.mock('./toast', () => ({ pushToast: vi.fn() }))
const toasts = vi.mocked(pushToast)

interface Voice {
  wave: string
  /** The pitches asked for, in order: one for a steady tone, two for a chirp. */
  hz: number[]
  /** The loudest gain the envelope ramps to. */
  peak: number
  /** When the note was made, in ms of (fake) timer time from the start of the sound. */
  at: number
  /** The gain envelope as asked: each `[gain, audio time]` point, in order. */
  env: Array<[number, number]>
  /** The audio times of the pitch points, in order (a chirp ramps to its second pitch at one). */
  hzAt: number[]
  /** The audio times the oscillator was started and stopped at. */
  start: number
  stop: number
  /** Stopped at once, before its end (a stop with no time). */
  cut?: boolean
}
let voices: Voice[] = []
/** The oscillators handed out, in order, as the code under test holds them. */
let madeOsc: object[] = []
let soundStart = 0

class FakeAudioContext {
  state = 'running'
  currentTime = 0
  destination = {}
  createOscillator() {
    const v: Voice = { wave: 'sine', hz: [], peak: 0, at: Date.now() - soundStart, env: [], hzAt: [], start: -1, stop: -1 }
    voices.push(v)
    const point = (hz: number, t: number) => {
      v.hz.push(hz)
      v.hzAt.push(t)
    }
    const frequency = {
      set value(hz: number) {
        v.hz.push(hz)
      },
      setValueAtTime: point,
      exponentialRampToValueAtTime: point,
    }
    const osc = {
      set type(w: string) {
        v.wave = w
      },
      frequency,
      connect() {},
      start(t: number) {
        v.start = t
      },
      stop(t?: number) {
        if (t === undefined) v.cut = true
        else v.stop = t
      },
    }
    madeOsc.push(osc)
    return osc
  }
  createGain() {
    // The gain belongs to the oscillator made just before it, as every sound builds them.
    const v = voices[voices.length - 1]
    const ramp = (g: number, t: number) => {
      if (!(g > 0)) throw new RangeError('an exponential ramp cannot reach 0')
      v.peak = Math.max(v.peak, g)
      v.env.push([Number(g.toFixed(4)), Number(t.toFixed(4))])
    }
    return { gain: { setValueAtTime: ramp, exponentialRampToValueAtTime: ramp }, connect() {} }
  }
}

const heard = () =>
  voices.map((v) => ({ wave: v.wave, hz: v.hz.map((f) => Math.round(f)), peak: Number(v.peak.toFixed(4)) }))
/** When each note of the last sound played, and the shape of its envelope: `at` ms after the sound
 * began, the gain points as `[gain, seconds]`, the pitch points' times, and its start and stop. */
const timing = () => voices.map(({ at, env, hzAt, start, stop }) => ({ at, env, hzAt, start, stop }))
const sine = (peak: number, ...hz: number[]) => ({ wave: 'sine', hz, peak })

function needed(kind: NeededAlert['kind']): NeededAlert {
  return { kind, call: 'JA1ABC', entity: 'Japan', grid: null, tier: null, watch: kind === 'watch' ? 'JA' : null, work: null }
}
const decode = (n: number) => ({ from: `K${n}ABC`, message: `CQ K${n}ABC`, freqHz: 1000 + n, mine: false }) as unknown as DecodeRow
let batch = 0
/** One fresh decode batch with the tick on: the tick is not exported, so it is heard this way. */
const tick = () => alerts.processDecodes([decode(++batch)], { soundDecodeTick: true, announceVerbosity: 'off' } as unknown as Settings)

/** The sound settings of this build; absent on the starting code, which has none to set. */
const set = (s: Record<string, unknown> | null) =>
  (alerts as unknown as { setAlertSounds: (s: Record<string, unknown> | null) => void }).setAlertSounds(s)

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('AudioContext', FakeAudioContext)
  ;(window as unknown as { AudioContext: unknown }).AudioContext = FakeAudioContext
  voices = []
  toasts.mockClear()
})
afterEach(() => {
  ;(alerts as unknown as { setAlertSounds?: (s: null) => void }).setAlertSounds?.(null)
  vi.useRealTimers()
})

/** Play one sound to its end and say what it asked of the audio context. */
function play(fn: () => void) {
  voices = []
  madeOsc = []
  soundStart = Date.now()
  fn()
  vi.runAllTimers()
  return heard()
}

describe('with nothing set, every sound is as it always was', () => {
  it('the cues: TX key and unkey, the decode tick, the CW turn chirp, the log prompt', () => {
    expect(play(() => alerts.txEarcon(true))).toEqual([sine(0.18, 660), sine(0.18, 880)])
    expect(play(() => alerts.txEarcon(false))).toEqual([sine(0.18, 880), sine(0.18, 560)])
    expect(play(tick)).toEqual([sine(0.05, 340)])
    expect(play(() => alerts.turnEarcon())).toEqual([sine(0.08, 1200, 1600)])
    expect(play(() => alerts.logPromptEarcon())).toEqual([sine(0.18, 1319), sine(0.18, 988)])
  })

  it('the alerts: my call, a new DXCC, a rare grid, a watch hit, a CQ, a new park', () => {
    expect(play(() => alerts.showNeededAlert(needed('myCall')))).toEqual([sine(0.18, 880)])
    expect(play(() => alerts.showNeededAlert(needed('newDxcc')))).toEqual([sine(0.18, 520), sine(0.18, 780)])
    expect(play(() => alerts.showNeededAlert(needed('rareGrid')))).toEqual([sine(0.18, 740), sine(0.18, 1110)])
    expect(play(() => alerts.showNeededAlert(needed('watch')))).toEqual([sine(0.18, 520), sine(0.18, 780)])
    expect(play(() => alerts.showNeededAlert(needed('cq')))).toEqual([sine(0.18, 620)])
    expect(play(() => alerts.showFreshParks(['US-0001']))).toEqual([sine(0.18, 880), sine(0.18, 1320)])
    expect(play(() => alerts.showNeededAlert(needed('newGrid'))), 'a plain new grid never beeped').toEqual([])
  })

  it('the sounds of other features: a bare beep and a bare double beep', () => {
    expect(play(() => alerts.beep(990))).toEqual([sine(0.18, 990)])
    expect(play(() => alerts.doubleBeep(990))).toEqual([sine(0.18, 990), sine(0.18, 1485)])
  })

  it('each note keeps its timing: when it starts, its attack, its decay and its stop', () => {
    // One alert note: 10 ms attack to its peak, gone by 220 ms, the oscillator stopped at 240 ms.
    const beepNote = (at: number, peak: number, hzAt: number[] = []) => ({
      at,
      env: [[0.0001, 0], [peak, 0.01], [0.0001, 0.22]],
      hzAt,
      start: 0,
      stop: 0.24,
    })
    play(() => alerts.beep(990))
    expect(timing()).toEqual([beepNote(0, 0.18)])
    play(() => alerts.doubleBeep(990))
    expect(timing()).toEqual([beepNote(0, 0.18), beepNote(130, 0.18)])
    play(() => alerts.txEarcon(true))
    expect(timing()).toEqual([beepNote(0, 0.18), beepNote(110, 0.18)])
    play(() => alerts.txEarcon(false))
    expect(timing()).toEqual([beepNote(0, 0.18), beepNote(110, 0.18)])
    play(() => alerts.logPromptEarcon())
    expect(timing()).toEqual([beepNote(0, 0.18), beepNote(120, 0.18)])
    play(() => alerts.aosEarcon())
    expect(timing()).toEqual([beepNote(0, 0.18), beepNote(120, 0.18), beepNote(240, 0.18)])
    // The decode tick: 8 ms attack, gone by 70 ms, stopped at 80 ms.
    play(tick)
    expect(timing()).toEqual([{ at: 0, env: [[0.0001, 0], [0.05, 0.008], [0.0001, 0.07]], hzAt: [], start: 0, stop: 0.08 }])
    // The CW turn chirp: 10 ms attack, gone by 120 ms, stopped at 130 ms; the glide reaches its top at 120 ms.
    play(() => alerts.turnEarcon())
    expect(timing()).toEqual([{ at: 0, env: [[0.0001, 0], [0.08, 0.01], [0.0001, 0.12]], hzAt: [0, 0.12], start: 0, stop: 0.13 }])
  })

  it('a settings file from before the sound settings changes none of it', () => {
    set({ alertMyCall: true, soundTxState: true })
    expect(play(() => alerts.showNeededAlert(needed('myCall')))).toEqual([sine(0.18, 880)])
    expect(play(() => alerts.txEarcon(true))).toEqual([sine(0.18, 660), sine(0.18, 880)])
    expect(play(tick)).toEqual([sine(0.05, 340)])
  })
})

describe('the volume scales every sound', () => {
  it('half volume halves each gain, cues and alerts and other features alike', () => {
    set({ soundVolumePct: 50 })
    expect(play(() => alerts.showNeededAlert(needed('myCall')))).toEqual([sine(0.09, 880)])
    expect(play(tick)).toEqual([sine(0.025, 340)])
    expect(play(() => alerts.turnEarcon())).toEqual([sine(0.04, 1200, 1600)])
    expect(play(() => alerts.doubleBeep(990))).toEqual([sine(0.09, 990), sine(0.09, 1485)])
  })

  it('goes above the old level, to twice it and no further', () => {
    set({ soundVolumePct: 200 })
    expect(play(() => alerts.beep(880))).toEqual([sine(0.36, 880)])
    set({ soundVolumePct: 5000 })
    expect(play(() => alerts.beep(880))).toEqual([sine(0.36, 880)])
  })

  it('zero plays nothing at all, and the pop-up still shows', () => {
    set({ soundVolumePct: 0 })
    expect(play(() => alerts.showNeededAlert(needed('myCall')))).toEqual([])
    expect(play(tick)).toEqual([])
    expect(toasts).toHaveBeenCalledTimes(1)
  })

  it('a value that is not a number is the old level', () => {
    for (const junk of ['loud', null, Number.NaN, -5]) {
      set({ soundVolumePct: junk })
      expect(play(() => alerts.beep(880)), String(junk)).toEqual(junk === -5 ? [] : [sine(0.18, 880)])
    }
  })
})

describe('a beep switched off keeps its pop-up', () => {
  const cases = [
    ['alertMyCallSound', 'myCall'],
    ['alertNewSound', 'newDxcc'],
    ['alertNewSound', 'rareGrid'],
    ['alertCqSound', 'cq'],
  ] as const
  for (const [key, kind] of cases) {
    it(`${key} off: ${kind} is silent and still pops up`, () => {
      set({ [key]: false })
      expect(play(() => alerts.showNeededAlert(needed(kind)))).toEqual([])
      expect(toasts).toHaveBeenCalledTimes(1)
      // CONTROL: on again, the same alert beeps.
      set({ [key]: true })
      expect(play(() => alerts.showNeededAlert(needed(kind))).length).toBeGreaterThan(0)
    })
  }

  it('potaNewActivationSound off: a new park is silent and still pops up', () => {
    set({ potaNewActivationSound: false })
    expect(play(() => alerts.showFreshParks(['US-0001']))).toEqual([])
    expect(toasts).toHaveBeenCalledTimes(1)
  })

  it('each switch silences its own alert and no other; a watch hit follows none of them', () => {
    set({ alertMyCallSound: false, alertNewSound: false, alertCqSound: false, potaNewActivationSound: false })
    expect(play(() => alerts.showNeededAlert(needed('watch')))).toEqual([sine(0.18, 520), sine(0.18, 780)])
    expect(play(() => alerts.txEarcon(true))).toEqual([sine(0.18, 660), sine(0.18, 880)])
    set({ alertCqSound: false })
    expect(play(() => alerts.showNeededAlert(needed('myCall')))).toEqual([sine(0.18, 880)])
  })
})

describe('a tone is chosen per sound', () => {
  it('higher and lower move the pitch and keep the pattern', () => {
    set({ soundTones: { myCall: 'high', newOne: 'low' } })
    expect(play(() => alerts.showNeededAlert(needed('myCall')))).toEqual([sine(0.18, 1320)])
    expect(play(() => alerts.showNeededAlert(needed('newDxcc')))).toEqual([sine(0.18, 347), sine(0.18, 520)])
    // …and a sound with no choice of its own is untouched.
    expect(play(() => alerts.showNeededAlert(needed('cq')))).toEqual([sine(0.18, 620)])
  })

  it('bright and buzzer change the waveform; the buzzer is trimmed, a square wave being louder', () => {
    set({ soundTones: { cq: 'bright', pota: 'buzzer' } })
    expect(play(() => alerts.showNeededAlert(needed('cq')))).toEqual([{ wave: 'triangle', hz: [620], peak: 0.18 }])
    expect(play(() => alerts.showFreshParks(['US-0001']))).toEqual([
      { wave: 'square', hz: [880], peak: 0.072 },
      { wave: 'square', hz: [1320], peak: 0.072 },
    ])
  })

  it('reaches each cue: TX, the decode tick, the CW turn chirp, the log prompt', () => {
    set({ soundTones: { txState: 'high', decodeTick: 'high', cwTurn: 'high', logPrompt: 'high' } })
    expect(play(() => alerts.txEarcon(true))).toEqual([sine(0.18, 990), sine(0.18, 1320)])
    expect(play(tick)).toEqual([sine(0.05, 510)])
    expect(play(() => alerts.turnEarcon())).toEqual([sine(0.08, 1800, 2400)])
    expect(play(() => alerts.logPromptEarcon())).toEqual([sine(0.18, 1979), sine(0.18, 1482)])
  })

  it('a tone this build does not know, or a map that is not one, is the standard tone', () => {
    set({ soundTones: { myCall: 'kazoo' } })
    expect(play(() => alerts.showNeededAlert(needed('myCall')))).toEqual([sine(0.18, 880)])
    set({ soundTones: 'high' })
    expect(play(() => alerts.showNeededAlert(needed('myCall')))).toEqual([sine(0.18, 880)])
  })

  it('volume and tone multiply', () => {
    set({ soundVolumePct: 50, soundTones: { cq: 'buzzer' } })
    expect(play(() => alerts.showNeededAlert(needed('cq')))).toEqual([{ wave: 'square', hz: [620], peak: 0.036 }])
  })
})

/** The hold this build has; absent on the starting code. */
const hold = alerts as unknown as {
  setSoundsOnAir?: (keyed: boolean) => void
  setSoundsOutputRefused?: (why: string | null) => void
}
const onAir = (keyed: boolean) => hold.setSoundsOnAir!(keyed)
const refused = (why: string | null) => hold.setSoundsOutputRefused!(why)

describe('no beep plays while anything is keyed', () => {
  afterEach(() => {
    hold.setSoundsOnAir?.(false)
    hold.setSoundsOutputRefused?.(null)
  })

  it('every sound is silent on the air, and the pop-up still shows', () => {
    onAir(true)
    expect(play(() => alerts.beep(990))).toEqual([])
    expect(play(() => alerts.doubleBeep(990))).toEqual([])
    expect(play(tick)).toEqual([])
    expect(play(() => alerts.turnEarcon())).toEqual([])
    expect(play(() => alerts.logPromptEarcon())).toEqual([])
    expect(play(() => alerts.aosEarcon())).toEqual([])
    expect(play(() => alerts.bandEdgeTone(false))).toEqual([])
    expect(play(() => alerts.showNeededAlert(needed('myCall')))).toEqual([])
    expect(play(() => alerts.showFreshParks(['US-0001']))).toEqual([])
    expect(toasts).toHaveBeenCalledTimes(2)
    // CONTROL: unkeyed, the same sounds are heard.
    onAir(false)
    expect(play(() => alerts.beep(990))).toEqual([sine(0.18, 990)])
    expect(play(() => alerts.bandEdgeTone(false))).toHaveLength(2)
  })

  it('the key-down earcon is never heard; the unkey earcon is, once unkeyed', () => {
    onAir(true)
    expect(play(() => alerts.txEarcon(true))).toEqual([])
    onAir(false)
    expect(play(() => alerts.txEarcon(false))).toEqual([sine(0.18, 880), sine(0.18, 560)])
  })

  it('a sound under way when the radio keys is cut, and its later notes are not played', () => {
    voices = []
    madeOsc = []
    alerts.doubleBeep(990) // the first note sounds now, the second 130 ms later
    expect(voices).toHaveLength(1)
    onAir(true)
    expect(voices[0].cut, 'the note sounding at key-down is stopped at once').toBe(true)
    vi.runAllTimers()
    expect(voices, 'the second note never starts').toHaveLength(1)
  })

  it('a note that ended on its own is not touched again at key-down', () => {
    voices = []
    madeOsc = []
    alerts.beep(990)
    const made = voices[0]
    // The real context fires `ended` when the note stops; the fake does it by hand.
    ;(madeOsc[0] as { onended?: () => void }).onended?.()
    onAir(true)
    expect(made.cut).toBeUndefined()
  })
})

describe('no beep plays when this window\'s output may be a TX audio device', () => {
  afterEach(() => hold.setSoundsOutputRefused?.(null))

  for (const why of ['txDevice', 'txDefault', 'txUnsure', 'unknown']) {
    it(`${why}: silent, and heard again once the output is cleared`, () => {
      refused(why)
      expect(play(() => alerts.beep(990))).toEqual([])
      expect(play(() => alerts.bandEdgeTone(true))).toEqual([])
      expect(play(() => alerts.txEarcon(false))).toEqual([])
      refused(null)
      expect(play(() => alerts.beep(990))).toEqual([sine(0.18, 990)])
    })
  }

  it('a sound under way when the output turns out to be a TX device is cut', () => {
    voices = []
    madeOsc = []
    alerts.beep(990)
    refused('txDevice')
    expect(voices[0].cut).toBe(true)
  })
})
