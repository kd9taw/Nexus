// The rating and its "typed by the operator" mark are one answer: power goes with what is shared
// only where a rating was entered. A station profile saved before the mark existed carries
// `ratedWatts` alone, so loading it must not pair its figure with the mark of the form it lands on.
import { describe, it, expect } from 'vitest'
import { mergeProfile } from './profiles'
import type { Settings } from './types'

describe('a station profile brings its rating and the typed mark together', () => {
  it('a profile that carries the mark brings it, either way', () => {
    const current = { ratedWatts: 10, ratedWattsTyped: true } as Settings
    const untouched = mergeProfile(current, { ratedWatts: 100, ratedWattsTyped: false } as Settings)
    expect([untouched.ratedWatts, untouched.ratedWattsTyped]).toEqual([100, false])
    const typed = mergeProfile(
      { ratedWatts: 100, ratedWattsTyped: false } as Settings,
      { ratedWatts: 100, ratedWattsTyped: true } as Settings,
    )
    expect([typed.ratedWatts, typed.ratedWattsTyped]).toEqual([100, true])
  })

  it('an older profile with a rating and no mark loads as not typed', () => {
    const current = { ratedWatts: 10, ratedWattsTyped: true } as Settings
    const m = mergeProfile(current, { ratedWatts: 100 } as Settings)
    expect(m.ratedWatts).toBe(100)
    expect(m.ratedWattsTyped, 'an untouched 100 from an old profile reads as typed').toBe(false)
  })

  it('a profile with no rating at all leaves the rating and its mark alone', () => {
    const current = { ratedWatts: 10, ratedWattsTyped: true } as Settings
    const m = mergeProfile(current, { mycall: 'KD9TAW' } as Settings)
    expect([m.ratedWatts, m.ratedWattsTyped]).toEqual([10, true])
  })
})
