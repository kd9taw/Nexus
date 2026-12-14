// The Logbook's LoTW signpost: when it shows, and that its link lands on LoTW's own settings.
import { describe, it, expect } from 'vitest'
import { LOTW_SETTINGS_TARGET, lotwSetUp } from './lotwSetUp'
import { resolveTarget } from '../settings/registry'
import type { StationProfile } from '../types'

const NONE = { lotwUsername: '', lotwStationLocation: '', lotwUseAdifLocation: false }

describe('lotwSetUp', () => {
  it('is false while no username, no Station Location and no signing from the log is given', () => {
    expect(lotwSetUp(NONE)).toBe(false)
    expect(lotwSetUp({ ...NONE, lotwUsername: '   ', lotwStationLocation: ' ' })).toBe(false)
  })
  it('is true once any one of them is given', () => {
    expect(lotwSetUp({ ...NONE, lotwUsername: 'k1abc' })).toBe(true)
    expect(lotwSetUp({ ...NONE, lotwStationLocation: 'Home' })).toBe(true)
    expect(lotwSetUp({ ...NONE, lotwUseAdifLocation: true })).toBe(true)
  })
  it("is true for a station that names its Station Location only in a station profile, as an upload accepts", () => {
    const profile = (lotwLocation: string) =>
      ({ id: 'portable', name: 'Portable', call: 'K1ABC', grid: '', lotwLocation }) as unknown as StationProfile
    expect(lotwSetUp({ ...NONE, stationProfiles: [] })).toBe(false)
    expect(lotwSetUp({ ...NONE, stationProfiles: [profile(''), profile('  ')] })).toBe(false)
    expect(lotwSetUp({ ...NONE, stationProfiles: [profile(''), profile('Portable kit')] })).toBe(true)
  })
})

describe('the signpost link', () => {
  it("lands on the LoTW group of Settings' Confirmations section, on the Services tab", () => {
    expect(resolveTarget(LOTW_SETTINGS_TARGET)).toEqual({
      tab: 'services',
      section: 'confirmations',
      group: 'confirmations--lotw',
    })
  })
})
