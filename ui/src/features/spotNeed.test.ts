import { expect, it } from 'vitest'
import { spotNeed } from './needs'
import type { SpotRow } from '../types'

const spot = (patch: Partial<SpotRow> = {}): SpotRow => ({
  call: 'JA1ABC', entity: 'Japan', zone: 25, band: '20m', freqMhz: 14.074, mode: 'Digital', submode: 'FT8',
  spotter: 'K1TTT', corroborators: [], ageSecs: 30, comment: '', licensed: true, ...patch,
})

it('turns a Spots row into the Needed-board row the Work path takes', () => {
  expect(spotNeed(spot())).toEqual({
    call: 'JA1ABC', entity: 'Japan', band: '20m', zone: 25, tags: [], priority: 0, headline: '', mode: 'FT8', freqMhz: 14.074,
  })
})

it("keeps the skimmer's own mode, and falls back to the frequency class without one that names a screen", () => {
  expect(spotNeed(spot({ submode: 'FT4' })).mode).toBe('FT4')
  expect(spotNeed(spot({ submode: 'RTTY' })).mode).toBe('RTTY')
  expect(spotNeed(spot({ mode: 'Phone', submode: 'RTTY' })).mode).toBe('RTTY')
  expect(spotNeed(spot({ mode: 'Phone', submode: 'PSK31' }))).toMatchObject({ mode: 'Digital', exactMode: 'PSK31' })
  expect(spotNeed(spot({ mode: 'Phone', submode: 'JT65' })).mode).toBe('Phone')
  expect(spotNeed(spot({ mode: 'CW', submode: null })).mode).toBe('CW')
})
