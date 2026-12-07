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
}
let voices: Voice[] = []

class FakeAudioContext {
  state = 'running'
  currentTime = 0
  destination = {}
  createOscillator() {
    const v: Voice = { wave: 'sine', hz: [], peak: 0 }
    voices.push(v)
    const frequency = {
      set value(hz: number) {
        v.hz.push(hz)
      },
      setValueAtTime: (hz: number) => void v.hz.push(hz),
      exponentialRampToValueAtTime: (hz: number) => void v.hz.push(hz),
    }
    return {
      set type(w: string) {
        v.wave = w
      },
      frequency,
      connect() {},
      start() {},
      stop() {},
    }
  }
  createGain() {
    // The gain belongs to the oscillator made just before it, as every sound builds them.
    const v = voices[voices.length - 1]
    const ramp = (g: number) => {
      if (!(g > 0)) throw new RangeError('an exponential ramp cannot reach 0')
      v.peak = Math.max(v.peak, g)
    }
    return { gain: { setValueAtTime: ramp, exponentialRampToValueAtTime: ramp }, connect() {} }
  }
}

const heard = () => voices.map((v) => ({ ...v, hz: v.hz.map((f) => Math.round(f)), peak: Number(v.peak.toFixed(4)) }))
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
