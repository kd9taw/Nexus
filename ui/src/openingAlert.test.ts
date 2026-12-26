import { describe, it, expect } from 'vitest'
import { openingToastSpec, openingsToAnnounce, standingWords } from './openingAlert'
import type { OpeningView } from './types'

function opening(over: Partial<OpeningView>): OpeningView {
  return {
    band: '6m',
    mode: 'Sporadic-E',
    octant: 'SE',
    bearingDeg: 135,
    maxKm: 1316,
    probability: 0.9,
    stations: 14,
    confidence: 'Strong',
    confidenceScore: 0.9,
    reciprocalPairs: 6,
    anomalyZ: 56,
    onsetSecs: 60,
    isNew: true,
    note: '',
    ...over,
  }
}

describe('openingToastSpec', () => {
  it('goes loud for a strong Sporadic-E opening', () => {
    const s = openingToastSpec(opening({}), 'metric')
    expect(s.prominent).toBe(true)
    expect(s.beepHz).toBe(760)
    expect(s.message).toContain('SPORADIC-E')
    expect(s.message).toContain('NOW')
  })

  // REGRESSION (operator 2026-08-05): "the 6m opening detection is too liberal…
  // it's misfiring on openings where I tune and hear nothing."
  //
  // The gate fix (opening.rs `raw_open`) suppresses the openings that were not
  // real. This is the other half: an opening that IS real in the data can still
  // be inaudible tuning by ear, because every input to the detector is a
  // reception report from a decoder — PSK Reporter, the operator's own FT8
  // roster, CW/RTTY RBN — and a −22 dB FT8 decode is not a signal you can hear.
  // The backend already scores that honestly and the toast threw the score away:
  // the identical drop-everything wording fired at confidence 0.97 (14 stations)
  // and at 0.67 (2 stations). Only Strong confidence earns "point SE NOW".
  it('does not shout about a thin-evidence opening', () => {
    const s = openingToastSpec(
      opening({ stations: 2, anomalyZ: 4.2, confidence: 'Likely', confidenceScore: 0.5 }),
      'metric',
    )
    expect(s.prominent).toBe(false)
    expect(s.beepHz).toBeNull()
    expect(s.message).not.toContain('NOW')
    // …and it says WHY it is hedged, rather than just being quieter.
    expect(s.message).toContain('2 stns')
    expect(s.message.toLowerCase()).toContain('ear')
    // The opening is still announced — this is a label, not a filter. The gate
    // is what suppresses non-openings.
    expect(s.message).toContain('6m')
    expect(s.message).toContain('Sporadic-E')
  })

  it('hedges F2 and Aurora on thin evidence too, by the same rule', () => {
    for (const mode of ['F2', 'Aurora']) {
      const s = openingToastSpec(opening({ mode, confidenceScore: 0.4, stations: 2 }), 'metric')
      expect(s.prominent, mode).toBe(false)
      expect(s.beepHz, mode).toBeNull()
    }
  })

  it('leaves the already-quiet tiers alone', () => {
    // Tropo is capped at Marginal by the backend (geometry-only v1), so gating
    // its wording on confidence would silence EVERY tropo opening. It is already
    // a quiet, informative toast and must keep its own text.
    const s = openingToastSpec(opening({ mode: 'Tropo', confidenceScore: 0.5, maxKm: 900 }), 'metric')
    expect(s.prominent).toBe(false)
    expect(s.message).toContain('tropo opening')
    expect(s.message).toContain('900 km')
  })

  // Every tier that names a distance names it in the operator's units. The toasts used to carry
  // a literal "km" and the raw kilometres whatever Settings ▸ Units said. 900 km is 559 mi.
  it('states the distance in the units the operator chose, on every tier that names one', () => {
    const cases: [string, Partial<OpeningView>][] = [
      ['Sporadic-E', {}],
      ['F2', { mode: 'F2' }],
      ['Tropo', { mode: 'Tropo', confidenceScore: 0.5 }],
      ['thin evidence', { confidenceScore: 0.4, stations: 2 }],
    ]
    for (const [name, over] of cases) {
      const o = opening({ maxKm: 900, ...over })
      const miles = openingToastSpec(o, 'imperial').message
      expect(miles, name).toContain('~559 mi')
      expect(miles, name).not.toContain('km')
      expect(openingToastSpec(o, 'metric').message, name).toContain('~900 km')
    }
  })
})

describe('openingsToAnnounce', () => {
  const T0 = 1_765_800_000
  const COOL = 10 * 60_000
  // The station as it answers every reader now: new for ten minutes, with its start.
  const at = (s: number) => [opening({ openedUtc: T0, isNew: s < 600, onsetSecs: s })]
  const told = (memory: Map<string, number>, s: number) => openingsToAnnounce(at(s), memory, (T0 + s) * 1000, COOL).length

  it('tells each window once, whoever asks first', () => {
    const [main, popOut] = [new Map<string, number>(), new Map<string, number>()]
    let [mainTold, popOutTold] = [0, 0]
    for (let s = 0; s < 3600; s += 10) {
      popOutTold += told(popOut, s)
      if (s % 30 === 20) mainTold += told(main, s)
    }
    expect([mainTold, popOutTold]).toEqual([1, 1])
  })
  it('tells the next opening of the same band, and no opening twice when its mode is read anew', () => {
    const memory = new Map<string, number>()
    expect(told(memory, 0)).toBe(1)
    const now = (T0 + 60) * 1000
    expect(openingsToAnnounce([opening({ openedUtc: T0, mode: 'F2' })], memory, now, COOL)).toHaveLength(0)
    expect(openingsToAnnounce([opening({ openedUtc: T0 + 1200 })], memory, now + 1_200_000, COOL)).toHaveLength(1)
  })
  it('does not tell it again when the hold-off is over and the station still calls it new', () => {
    const memory = new Map<string, number>()
    expect(told(memory, 0)).toBe(1)
    const later = (T0 + 900) * 1000
    expect(openingsToAnnounce([opening({ openedUtc: T0, isNew: true })], memory, later, COOL)).toHaveLength(0)
    expect(openingsToAnnounce([opening({ openedUtc: T0 + 890, isNew: true })], memory, later, COOL), 'control: the next one').toHaveLength(1)
  })
  it('says nothing for a band only listed as open, or one that opened long before this window did', () => {
    expect(openingsToAnnounce([opening({ openedUtc: null, isNew: false })], new Map(), T0 * 1000, COOL)).toHaveLength(0)
    expect(told(new Map(), 700)).toBe(0)
  })
  it('an older station gives no start: by band and mode, held off for the cooldown', () => {
    const memory = new Map<string, number>()
    const old = [opening({})]
    expect(openingsToAnnounce(old, memory, T0 * 1000, COOL)).toHaveLength(1)
    expect(openingsToAnnounce(old, memory, T0 * 1000 + COOL - 1, COOL)).toHaveLength(0)
    expect(openingsToAnnounce(old, memory, T0 * 1000 + COOL, COOL)).toHaveLength(1)
  })
})

describe('standingWords', () => {
  it('says of a listed band what is known of its usual, and nothing of an opening', () => {
    expect(standingWords({ standing: 'unknown' })).toBe('Active; whether it is more than usual is not known')
    expect(standingWords({ standing: 'usual' })).toBe('Active, no more than usual')
    expect(standingWords({ standing: 'above' })).toBe('More active than usual; since when is not known')
    expect(standingWords({ standing: 'quiet' })).toBe('Too little heard in the last ten minutes; it may have closed')
    expect([standingWords({ standing: null }), standingWords({})]).toEqual([null, null])
  })
})
