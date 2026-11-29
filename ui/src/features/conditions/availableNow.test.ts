// AVAILABLE NOW: what the spots would add to the running contest, band by band, by the contest's own
// marks (features/contestSpotMarks). Nothing here decides a dupe or a multiplier.
import { describe, expect, it } from 'vitest'
import type { SpotRow } from '../../types'
import type { SpotContestMark } from '../contestSpotMarks'
import { availableNow } from './availableNow'

const spot = (call: string, band: string, over: Partial<SpotRow> = {}): SpotRow =>
  ({ call, entity: '', zone: 0, band, freqMhz: 14.02, mode: 'CW', spotter: 'W3LPL', corroborators: [], ageSecs: 60, comment: '', licensed: true, ...over }) as SpotRow
const MARKS: Record<string, SpotContestMark> = {
  // Worked already on this band and mode: counts for nothing.
  'K1DUP|20m': { dupe: true, mults: [], predicted: [] },
  'ZD7BG|15m': { dupe: false, mults: [{ id: 'zone', value: '36' }, { id: 'country', value: 'ZD7' }], predicted: [] },
  '5Z4VJ|15m': { dupe: false, mults: [{ id: 'country', value: '5Z' }], predicted: [] },
  // The same multiplier from a second station on the band is one multiplier, two stations.
  '5Z4XX|15m': { dupe: false, mults: [{ id: 'country', value: '5Z' }], predicted: [] },
  'TF3CW|20m': { dupe: false, mults: [{ id: 'zone', value: '40' }], predicted: [] },
  'W9HIS|20m': { dupe: false, mults: [], predicted: [{ id: 'county', value: 'COOK' }] },
}
const marker = (s: SpotRow) => MARKS[`${s.call}|${s.band}`] ?? null

describe('Available now', () => {
  const rows = [
    spot('K1DUP', '20m'), spot('ZD7BG', '15m', { ageSecs: 30 }), spot('5Z4VJ', '15m', { ageSecs: 400 }), spot('5Z4XX', '15m'), spot('TF3CW', '20m'),
    spot('W9HIS', '20m'), spot('K2NEW', '20m'), spot('K2NEW', '20m'), spot('K3ANY', '40m'), spot('4U1UN', '20m', { beacon: 'ncdxf' }), spot('W1OFF', ''),
  ]
  const a = availableNow(rows, marker)

  it('counts the stations not yet worked and the distinct multipliers on each band, low band first', () => {
    expect(a.bands).toEqual([
      { band: '40m', stations: 1, mults: 0, predicted: 0 },
      { band: '20m', stations: 3, mults: 1, predicted: 1 },
      { band: '15m', stations: 3, mults: 3, predicted: 0 },
    ])
  })

  it('a dupe, a beacon and a spot off the band plan count for nothing; a station spotted twice is one station', () => {
    expect(a.bands.find((b) => b.band === '20m')!.stations).toBe(3)
    expect(a.bands.some((b) => b.band === '')).toBe(false)
  })

  it('the richest band is the one with the most multipliers, the most stations when none has any', () => {
    expect(a.richest).toBe('15m')
    expect(availableNow([spot('A', '40m'), spot('B', '40m'), spot('C', '20m')], () => null).richest).toBe('40m')
    expect(availableNow([], marker).richest).toBeNull()
    expect(availableNow([spot('K1DUP', '20m')], marker)).toEqual({ bands: [], richest: null, list: [] })
  })

  it('lists the stations that would add a multiplier, a confirmed one before a predicted one, the freshest first', () => {
    expect(a.list.map((m) => `${m.call} ${m.band} ${m.mults.map((x) => `${x.id} ${x.value}`).join('+')}${m.predicted ? '?' : ''}`)).toEqual([
      'ZD7BG 15m zone 36+country ZD7',
      '5Z4XX 15m country 5Z',
      'TF3CW 20m zone 40',
      '5Z4VJ 15m country 5Z',
      'W9HIS 20m county COOK?',
    ])
  })
})
