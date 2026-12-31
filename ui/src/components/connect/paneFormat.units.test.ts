// The Connect boxes' Basic sentences follow the units setting, exactly as their Expert renders do.
//
// Each of these sentences carried a literal "km" in its catalog entry and was handed the raw
// kilometres, so an Imperial operator read kilometres in the one-line view of the Getting Out box
// and of the opening boxes. The box context carries the resolved units (`PaneContext.units`, read
// once per window by `usePaneContext`), and every distance reaches its sentence already formatted
// with its unit by `fmtDistanceKm`.
import { afterEach, describe, it, expect, vi } from 'vitest'
import { esNowcastLine, getoutLine, openingsLine } from './paneFormat'
import type { PaneContext } from './paneContext'
import type { GettingOut, HeardMe, OpeningView } from '../../types'
import type { Units } from '../../units'
import { vhfGettingOut } from '../../features/conditions/vhfOnly'

// 965 km is 600 mi; 644 km is 400 mi.
const heard = (call: string, octant: string, km: number): HeardMe => ({
  call,
  grid: null,
  band: '20m',
  snr: -12,
  bearingDeg: 0,
  km,
  octant,
  ageSecs: 60,
})

const opening = (over: Partial<OpeningView> = {}): OpeningView => ({
  band: '6m',
  mode: 'Sporadic-E',
  octant: 'SW',
  bearingDeg: 225,
  maxKm: 965,
  probability: 0.9,
  stations: 5,
  confidence: 'Strong',
  confidenceScore: 0.9,
  reciprocalPairs: 2,
  anomalyZ: 12,
  onsetSecs: 120,
  isNew: false,
  note: '',
  ...over,
})

const ctx = (units: Units, over: Partial<PaneContext>): PaneContext =>
  ({ units, prop: null, getout: null, ...over }) as unknown as PaneContext

describe('the Getting Out Basic line', () => {
  const getout: GettingOut = { count: 2, maxKm: 965, reports: [heard('DL1AA', 'NE', 965), heard('G4XYZ', 'E', 644)] }

  it('puts the direction summary’s distance in miles under Imperial and km under Metric', () => {
    expect(getoutLine(ctx('imperial', { getout }))).toBe(
      '2 hearing you — strongest toward NE (~600 mi); little/nothing to the N/SE/S/SW/W/NW.',
    )
    expect(getoutLine(ctx('metric', { getout }))).toBe(
      '2 hearing you — strongest toward NE (~965 km); little/nothing to the N/SE/S/SW/W/NW.',
    )
  })

  it('says how far the furthest receiver is in the chosen unit when no direction can be named', () => {
    // No report carries a usable octant, so there is no direction summary and the line falls back
    // to the box's own furthest distance.
    const furthestOnly: GettingOut = { count: 2, maxKm: 965, reports: [] }
    expect(getoutLine(ctx('imperial', { getout: furthestOnly }))).toBe('2 hearing you — furthest 600 mi.')
    expect(getoutLine(ctx('metric', { getout: furthestOnly }))).toBe('2 hearing you — furthest 965 km.')
  })

  // A Start fresh time narrows the count, so the sentence says from when — with a count as well as
  // with none.
  it('names the Start fresh time whenever the count is narrowed', () => {
    const getoutSince = Date.UTC(2026, 9, 30, 14, 5, 30) / 1000
    expect(getoutLine(ctx('metric', { getout, getoutSince }))).toBe(
      '2 hearing you since 14:05:30 UTC — strongest toward NE (~965 km); little/nothing to the N/SE/S/SW/W/NW.',
    )
    const furthestOnly: GettingOut = { count: 2, maxKm: 965, reports: [] }
    expect(getoutLine(ctx('metric', { getout: furthestOnly, getoutSince }))).toBe(
      '2 hearing you since 14:05:30 UTC — furthest 965 km.',
    )
    expect(getoutLine(ctx('metric', { getout: { count: 0, maxKm: 0, reports: [] }, getoutSince }))).toBe(
      'No reception reports since 14:05:30 UTC yet — call CQ, then watch who hears you.',
    )
    expect(getoutLine(ctx('metric', { getout: furthestOnly, getoutSince: null })), 'control: no start').toBe(
      '2 hearing you — furthest 965 km.',
    )
  })
})

describe('the opening Basic lines', () => {
  const prop = { openings: [opening()] } as unknown as PaneContext['prop']

  it('Openings: the reach of the opening in the chosen unit', () => {
    expect(openingsLine(ctx('imperial', { prop }))).toBe('6m OPEN SW — ~600 mi, 5 stns.')
    expect(openingsLine(ctx('metric', { prop }))).toBe('6m OPEN SW — ~965 km, 5 stns.')
  })

  it('a band that is only listed as open says so after either line', () => {
    const listed = { openings: [{ ...opening(), standing: 'unknown' }] } as unknown as PaneContext['prop']
    const words = 'Active; whether it is more than usual is not known.'
    expect(openingsLine(ctx('metric', { prop: listed }))).toBe(`6m OPEN SW — ~965 km, 5 stns. ${words}`)
    expect(esNowcastLine(ctx('metric', { prop: listed }))).toBe(`6m OPEN SW — ~965 km Sporadic-E, 5 stns. ${words}`)
  })

  it('Es nowcast: the reach of the Es opening in the chosen unit', () => {
    expect(esNowcastLine(ctx('imperial', { prop }))).toBe('6m OPEN SW — ~600 mi Sporadic-E, 5 stns.')
    expect(esNowcastLine(ctx('metric', { prop }))).toBe('6m OPEN SW — ~965 km Sporadic-E, 5 stns.')
  })
})

describe('the Sporadic-E line with no opening', () => {
  afterEach(() => vi.useRealTimers())
  const line = (myGrid: string, nowMs: number) => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(nowMs))
    return esNowcastLine(ctx('metric', { myGrid }))
  }
  const SEASON = 'Es season: watch 50.313 for sudden 6m DX.'
  const QUIET = '6m quiet — outside Es season.'
  const JUNE = Date.UTC(2026, 5, 21, 12)
  const DECEMBER = Date.UTC(2026, 11, 21, 12)

  it('follows the station’s own summer', () => {
    expect([line('EN52', JUNE), line('EN52', DECEMBER)]).toEqual([SEASON, QUIET])
    expect([line('KG33', JUNE), line('KG33', DECEMBER)]).toEqual([QUIET, SEASON])
  })
})

describe('the Getting Out line on the 6m/VHF board', () => {
  // The board is handed only the reports on 6 m and up (features/conditions/vhfOnly); HF reports it left out
  // must not read as "nobody hears you".
  const hfOnly: GettingOut = { count: 2, maxKm: 965, reports: [heard('DL1AA', 'NE', 965), heard('G4XYZ', 'E', 644)] }
  it('says there are no 6 m reports yet, not that there are no reports at all', () => {
    const line = getoutLine(ctx('metric', { intent: 'vhf', getoutSixUp: true, getout: vhfGettingOut(hfOnly) }))
    expect(line).toContain('6 m and up')
    expect(line).not.toBe(getoutLine(ctx('metric', { intent: 'dx', getout: { count: 0, maxKm: 0, reports: [] } })))
  })
})
