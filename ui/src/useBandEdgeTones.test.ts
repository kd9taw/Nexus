// @vitest-environment jsdom
// The band-edge tones (#637): the ding back into band and the dong past an edge are Nexus beeps
// like the alerts, so Settings ▸ Spots & Alerts ▸ Alert sounds ▸ Volume reaches them, and at 0%
// they are silent with every other beep. A recording AudioContext stands in for the real one, and
// each note is read back on one timeline (seconds from the crossing), so a tone timed by the audio
// clock and one timed by a timer are compared as heard.
import { renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setAlertSounds } from './alerts'
import { useBandEdgeTones } from './useBandEdgeTones'

interface Heard {
  wave: string
  hz: number
  /** `[gain, seconds from the crossing]`, in order. */
  env: Array<[number, number]>
  start: number
  stop: number
}
let heard: Heard[] = []
let crossedAt = 0

/** When each note in `heard` was made, in seconds from the crossing (timer time). */
let madeAt: number[] = []

class FakeAudioContext {
  state = 'running'
  currentTime = 0
  destination = {}
  createOscillator() {
    const v: Heard = { wave: 'sine', hz: 0, env: [], start: -1, stop: -1 }
    heard.push(v)
    madeAt.push((Date.now() - crossedAt) / 1000)
    const at = (t: number) => Number((madeAt[madeAt.length - 1] + t).toFixed(4))
    return {
      set type(w: string) {
        v.wave = w
      },
      frequency: {
        set value(hz: number) {
          v.hz = hz
        },
      },
      connect: (n: unknown) => n,
      start: (t: number) => void (v.start = at(t)),
      stop: (t: number) => void (v.stop = at(t)),
    }
  }
  createGain() {
    // The gain belongs to the note made just before it, as every sound builds them.
    const v = heard[heard.length - 1]
    const made = madeAt[madeAt.length - 1]
    const point = (g: number, t: number) => {
      if (!(g > 0)) throw new RangeError('an exponential ramp cannot reach 0')
      v.env.push([Number(g.toFixed(4)), Number((made + t).toFixed(4))])
    }
    return { gain: { setValueAtTime: point, exponentialRampToValueAtTime: point }, connect: (n: unknown) => n }
  }
}

/** Cross the band edge once (in band → out, or back) and say every note it played. */
function cross(inBand: boolean): Heard[] {
  const { rerender } = renderHook(({ allowed }) => useBandEdgeTones(allowed, true), {
    initialProps: { allowed: !inBand },
  })
  heard = []
  madeAt = []
  crossedAt = Date.now()
  rerender({ allowed: inBand })
  vi.runAllTimers()
  return heard
}

const note = (hz: number, from: number, peak: number, attack: number, end: number): Heard => ({
  wave: 'sine',
  hz,
  env: [
    [0.0001, from],
    [peak, Number((from + attack).toFixed(4))],
    [0.0001, Number((from + end).toFixed(4))],
  ],
  start: from,
  stop: Number((from + end).toFixed(4)),
})

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('AudioContext', FakeAudioContext)
  ;(window as unknown as { AudioContext: unknown }).AudioContext = FakeAudioContext
  heard = []
})
afterEach(() => {
  setAlertSounds(null)
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('the band-edge tones', () => {
  it('with nothing set, sound as they always did', () => {
    expect(cross(true)).toEqual([note(660, 0, 0.16, 0.012, 0.13), note(988, 0.11, 0.16, 0.012, 0.18)])
    expect(cross(false)).toEqual([note(440, 0, 0.16, 0.012, 0.15), note(294, 0.14, 0.16, 0.012, 0.28)])
  })

  it('follow the alert sound volume', () => {
    setAlertSounds({ soundVolumePct: 50 } as Parameters<typeof setAlertSounds>[0])
    expect(cross(true).map((n) => n.env[1][0])).toEqual([0.08, 0.08])
    setAlertSounds({ soundVolumePct: 200 } as Parameters<typeof setAlertSounds>[0])
    expect(cross(false).map((n) => n.env[1][0])).toEqual([0.32, 0.32])
  })

  it('are silent at 0%, as every other beep is', () => {
    setAlertSounds({ soundVolumePct: 0 } as Parameters<typeof setAlertSounds>[0])
    expect(cross(true)).toEqual([])
    expect(cross(false)).toEqual([])
    // CONTROL: back at 100% the same crossing is heard.
    setAlertSounds({ soundVolumePct: 100 } as Parameters<typeof setAlertSounds>[0])
    expect(cross(true)).toHaveLength(2)
  })
})
