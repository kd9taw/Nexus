// THE BAND LADDER: for 10 m, 6 m, 2 m and 70 cm, what each way a VHF band opens is doing now. A measured
// opening beats everything; without one each way says the most it honestly can.
import { describe, expect, it } from 'vitest'
import type { PropagationSnapshot } from '../../types'
import { LADDER_BANDS, LADDER_WAYS, bandLadder, firstOpen, unclassifiedOpening } from './bandLadder'

const NOV = Date.UTC(2026, 10, 25, 15, 11, 0)
const JUN = Date.UTC(2026, 5, 20, 15, 0, 0)
const opening = (band: string, mode: string, octant = 'SE', stations = 9) => ({ band, mode, octant, bearingDeg: 135, maxKm: 1800, probability: 0.8, stations, confidence: 'Strong', confidenceScore: 0.8, reciprocalPairs: 0, anomalyZ: 3, onsetSecs: 600, isNew: false, note: '' })
const adv = (band: string, modeled: string) => ({ band, tier: 'Quiet', score: 0, nHearMe: 0, nIHear: 0, bestRegion: null, confidence: 'Low', reason: '', modeled })
const prop = (over: Record<string, unknown> = {}, nowMs = NOV): PropagationSnapshot =>
  ({
    source: 'live',
    asOf: nowMs / 1000,
    openings: [],
    advisory: { headline: '', banners: [], bands: [adv('10m', 'Open'), adv('6m', 'Closed')] },
    spaceWx: { sfi: 140, kp: 2, aIndex: 5, xrayClass: 'B1', flare: false, fetched: true, sfiAt: nowMs / 1000 - 60, kpAt: nowMs / 1000 - 60, xrayAt: nowMs / 1000 - 60 },
    ...over,
  }) as unknown as PropagationSnapshot

describe('the band ladder', () => {
  it('has a rung for every band and way, and marks the ways a band never opens by', () => {
    const l = bandLadder(prop(), NOV, 'EN52')!
    expect(LADDER_BANDS).toEqual(['10m', '6m', '2m', '70cm'])
    expect(LADDER_WAYS).toEqual(['es', 'f2', 'tropo', 'aurora', 'meteors'])
    for (const b of LADDER_BANDS) expect(Object.keys(l[b])).toEqual([...LADDER_WAYS])
    const na = (b: (typeof LADDER_BANDS)[number]) => LADDER_WAYS.filter((w) => l[b][w].kind === 'na')
    expect(na('10m')).toEqual(['tropo', 'aurora', 'meteors'])
    expect(na('6m')).toEqual([])
    expect(na('2m')).toEqual(['f2'])
    expect(na('70cm')).toEqual(['es', 'f2', 'aurora', 'meteors'])
  })

  it('a measured opening is the rung, whatever the season or the model says', () => {
    const l = bandLadder(prop({ openings: [opening('6m', 'Sporadic-E', 'S', 12), opening('2m', 'Tropo', 'E', 3), opening('10m', 'F2', 'SE', 20)] }), NOV, 'EN52')!
    expect(l['6m'].es).toEqual({ kind: 'open', octant: 'S', stations: 12 })
    expect(l['2m'].tropo).toEqual({ kind: 'open', octant: 'E', stations: 3 })
    expect(l['10m'].f2).toEqual({ kind: 'open', octant: 'SE', stations: 20 })
    // An opening of one kind says nothing about the band's other ways.
    expect(l['6m'].f2.kind).not.toBe('open')
    expect(firstOpen(l)).toEqual({ band: '6m', way: 'es' })
  })

  it('an opening whose stations have gone quiet is not called open here, where there is no room to say so', () => {
    const quiet = (mode: string) => prop({ openings: [{ ...opening('6m', mode), standing: 'quiet' }] })
    expect(bandLadder(quiet('Sporadic-E'), NOV, 'EN52')!['6m'].es).toEqual({ kind: 'offSeason' })
    expect(unclassifiedOpening(quiet('Unknown'))).toBeNull()
    expect(unclassifiedOpening(prop({ openings: [opening('6m', 'Unknown')] })), 'control').toBe('6m')
  })

  it('sporadic-E without an opening: in season in the northern summer, out of season outside it', () => {
    expect(bandLadder(prop({}, JUN), JUN, 'EN52')!['6m'].es).toEqual({ kind: 'season' })
    expect(bandLadder(prop(), NOV, 'EN52')!['6m'].es).toEqual({ kind: 'offSeason' })
  })

  it('and the other way round for a station south of the equator', () => {
    for (const band of ['10m', '6m', '2m'] as const) {
      expect(bandLadder(prop(), NOV, 'RE78')![band].es).toEqual({ kind: 'season' })
      expect(bandLadder(prop({}, JUN), JUN, 'RE78')![band].es).toEqual({ kind: 'offSeason' })
    }
  })

  it('F2 without an opening is the band model’s word, said as the model’s; a band the model does not cover has no data', () => {
    const l = bandLadder(prop(), NOV, 'EN52')!
    expect(l['10m'].f2).toEqual({ kind: 'model', state: 'open' })
    expect(l['6m'].f2).toEqual({ kind: 'no' })
    expect(bandLadder(prop({ advisory: { headline: '', banners: [], bands: [adv('10m', 'Marginal')] } }), NOV, 'EN52')!['10m'].f2).toEqual({ kind: 'model', state: 'marginal' })
    expect(bandLadder(prop({ advisory: { headline: '', banners: [], bands: [] } }), NOV, 'EN52')!['6m'].f2).toEqual({ kind: 'noData' })
  })

  it('aurora reads the measured Kp: possible from Kp 5, unlikely under it, no data when Kp is not a fresh reading', () => {
    expect(bandLadder(prop(), NOV, 'EN52')!['2m'].aurora).toEqual({ kind: 'kp', likely: false, kp: 2 })
    const storm = prop({ spaceWx: { sfi: 140, kp: 6, aIndex: 40, xrayClass: 'B1', flare: false, fetched: true, sfiAt: NOV / 1000, kpAt: NOV / 1000 - 60, xrayAt: NOV / 1000 } })
    expect(bandLadder(storm, NOV, 'EN52')!['6m'].aurora).toEqual({ kind: 'kp', likely: true, kp: 6 })
    const stale = prop({ spaceWx: { sfi: 140, kp: 6, aIndex: 40, xrayClass: 'B1', flare: false, fetched: false } })
    expect(bandLadder(stale, NOV, 'EN52')!['6m'].aurora).toEqual({ kind: 'noData' })
  })

  it('tropo has no forecast behind it, so without an opening it is no data, never a guess', () => {
    const l = bandLadder(prop(), NOV, 'EN52')!
    expect(l['2m'].tropo).toEqual({ kind: 'noData' })
    expect(l['70cm'].tropo).toEqual({ kind: 'noData' })
    expect(l['6m'].tropo).toEqual({ kind: 'noData' })
  })

  it('meteors: the shower the station names, as Best times names it; otherwise the random meteors of every morning', () => {
    const l = bandLadder(prop({ shower: 'Southern Delta Aquariids' }), NOV, 'EN52')!
    expect(l['6m'].meteors).toEqual({ kind: 'shower', name: 'Southern Delta Aquariids' })
    expect(l['2m'].meteors).toEqual({ kind: 'shower', name: 'Southern Delta Aquariids' })
    expect([l['10m'].meteors, l['70cm'].meteors]).toEqual([{ kind: 'na' }, { kind: 'na' }])
    expect(bandLadder(prop(), NOV, 'EN52')!['6m'].meteors).toEqual({ kind: 'random' })
  })

  it('has no shower dates of its own: at the Geminids’ peak a station that names none gets the random meteors', () => {
    const dec = Date.UTC(2026, 11, 14, 12, 0, 0)
    expect(bandLadder(prop({}, dec), dec, 'EN52')!['2m'].meteors).toEqual({ kind: 'random' })
  })

  it('an opening the station has not classified is found for the ladder’s bands, 6 m first', () => {
    expect(unclassifiedOpening(prop({ openings: [opening('2m', 'Unknown'), opening('6m', 'Unknown')] }))).toBe('6m')
    expect(unclassifiedOpening(prop({ openings: [opening('20m', 'Unknown'), opening('6m', 'Sporadic-E')] }))).toBeNull()
    expect(unclassifiedOpening(null)).toBeNull()
  })

  it('with no live snapshot there is no ladder, and with no opening nothing is first', () => {
    expect(bandLadder(null, NOV, 'EN52')).toBeNull()
    expect(bandLadder(prop({ source: 'offline' }), NOV, 'EN52')).toBeNull()
    expect(firstOpen(bandLadder(prop(), NOV, 'EN52')!)).toBeNull()
  })
})
