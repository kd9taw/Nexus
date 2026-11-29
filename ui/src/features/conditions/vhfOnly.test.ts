import { describe, it, expect } from 'vitest'
import type { GettingOut, HeardMe, MapSpot, OpeningEpisode, OpeningView, PropagationSnapshot } from '../../types'
import { sixUp, vhfEpisodes, vhfGettingOut, vhfSnapshot } from './vhfOnly'

const spot = (call: string, band: string) => ({ call, band, lat: 0, lon: 0, heardMe: false, ageSecs: 0, time: 0, approx: false }) as MapSpot
const heard = (call: string, band: string, km: number) => ({ call, band, km, grid: null, snr: 0, bearingDeg: 0, octant: 'N', ageSecs: 0 }) as HeardMe
const opening = (band: string) => ({ band }) as OpeningView

describe('the 6m/VHF board sees 6 m and up', () => {
  it('a band is VHF from 6 m up; 10 m, 8 m and an unknown label are not', () => {
    expect(['6m', '4m', '2m', '70cm'].map(sixUp)).toEqual([true, true, true, true])
    expect(['10m', '8m', '20m', '', 'junk'].map(sixUp)).toEqual([false, false, false, false, false])
  })

  it('the map is handed only the 6 m and up spots and openings; the rest of the snapshot passes through', () => {
    const prop = { source: 'live', spots: [spot('K1HF', '20m'), spot('K1SIX', '6m'), spot('K1TWO', '2m')], openings: [opening('15m'), opening('6m')], spaceWx: { kp: 2 } } as unknown as PropagationSnapshot
    const v = vhfSnapshot(prop)!
    expect(v.spots!.map((s) => s.call)).toEqual(['K1SIX', 'K1TWO'])
    expect(v.openings.map((o) => o.band)).toEqual(['6m'])
    expect(v.spaceWx).toBe(prop.spaceWx)
    // Nothing to cut: the same object.
    const vhf = { ...prop, spots: [spot('K1SIX', '6m')], openings: [] } as unknown as PropagationSnapshot
    expect(vhfSnapshot(vhf)).toBe(vhf)
    expect(vhfSnapshot(null)).toBeNull()
  })

  it('Getting out counts only the receivers hearing the operator on 6 m and up', () => {
    const g: GettingOut = { count: 3, maxKm: 9000, reports: [heard('DL1HF', '20m', 9000), heard('W9SIX', '6m', 1400), heard('W9TWO', '2m', 300)] }
    expect(vhfGettingOut(g)).toEqual({ count: 2, maxKm: 1400, reports: [g.reports[1], g.reports[2]] })
    const none = { count: 1, maxKm: 9000, reports: [heard('DL1HF', '20m', 9000)] }
    expect(vhfGettingOut(none)).toEqual({ count: 0, maxKm: 0, reports: [] })
  })

  it('the openings log keeps only the 6 m and up episodes', () => {
    const eps = [{ band: '20m' }, { band: '6m' }, { band: '2m' }] as OpeningEpisode[]
    expect(vhfEpisodes(eps).map((e) => e.band)).toEqual(['6m', '2m'])
  })
})
