// @vitest-environment jsdom
//
// FREQUENCIES WITH DOPPLER, as a board draws it: how far the downlink moves across the next pass, then each
// live transmitter's legs at the rise, the closest approach and the set. features/conditions/satDoppler
// holds the arithmetic; the range rates are the station's.
import { afterEach, beforeEach, describe, expect, it, vi, beforeAll, afterAll } from 'vitest'
import { act, cleanup, render } from '@testing-library/react'

// Times print in UTC and local (features/zoneTime). This file pins UTC so both sides read alike
// and the expected strings stay plain; zoneTime.test.ts proves the local side in other zones.
const ZONE_PRIOR_TZ = process.env.TZ
beforeAll(() => {
  process.env.TZ = 'UTC'
})
afterAll(() => {
  if (ZONE_PRIOR_TZ === undefined) delete process.env.TZ
  else process.env.TZ = ZONE_PRIOR_TZ
})

const fx = vi.hoisted(() => ({ view: null as unknown, detail: null as unknown }))
vi.mock('../../api', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getSatellites: vi.fn(async () => fx.view),
  getSatDetail: vi.fn(async () => fx.detail),
}))

import { SatDopplerPane } from './SatDopplerPane'
import { forgetSatPlan } from '../../features/conditions/useSatPlan'
import { paneById } from '../connect/panes'
import type { PaneContext } from '../connect/paneContext'

const NOW = Date.UTC(2026, 10, 25, 15, 11, 0) / 1000
const RS = { name: 'RS-44', norad: 44909, aosUnix: NOW + 724, losUnix: NOW + 1744, maxElDeg: 61, aosAzDeg: 12, losAzDeg: 208, status: 'alive' }
const VIEW = { tleAgeDays: 0.3, birds: [{ name: 'RS-44', norad: 44909, classes: ['linear'] }], passes: [RS], excluded: [] }
const t = (over: Record<string, unknown>) => ({ description: 'x', alive: true, mode: 'SSB', uplinkLowHz: null, downlinkLowHz: null, invert: false, uplinkHighHz: null, downlinkHighHz: null, uplinkMode: null, downlinkMode: null, kind: 'Transponder', ...over })
const LINEAR = t({ description: 'Mode V/U Linear Transponder', invert: true, downlinkLowHz: 435_610_000, downlinkHighHz: 435_670_000, uplinkLowHz: 145_935_000, uplinkHighHz: 145_995_000 })
const BEACON = t({ description: 'CW Beacon', mode: 'CW', kind: 'Transmitter', downlinkLowHz: 435_605_000 })
const DETAIL = { name: 'RS-44', norad: 44909, status: 'alive', transmitters: [BEACON, LINEAR], dataFetchedAt: NOW - 3600, transmittersCovered: true, pass: RS, passTrack: [], passRates: [[RS.aosUnix, -6], [RS.aosUnix + 510, 0], [RS.losUnix, 6]] }

beforeEach(() => {
  localStorage.clear()
  forgetSatPlan()
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(NOW * 1000))
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  fx.view = null
  fx.detail = null
})
async function mount() {
  const r = render(<SatDopplerPane />)
  await act(async () => {})
  await act(async () => {})
  return r
}
const basic = () => paneById('satDoppler')!.basic({} as PaneContext)

describe('Frequencies with Doppler', () => {
  it('says how far the downlink moves across the pass, then each transmitter’s legs at the three instants', async () => {
    fx.view = VIEW
    fx.detail = DETAIL
    const { container } = await mount()
    expect(container.querySelector('.satdop-line')!.textContent).toBe('Across this pass the 435.640 MHz downlink of RS-44 moves 17.4 kHz: high at the rise, low at the set.')
    expect([...container.querySelectorAll('.satdop-head th')].map((h) => h.textContent)).toEqual(['', 'Rises 15:23 UTC · 15:23 local', 'Closest 15:31 UTC · 15:31 local', 'Sets 15:40 UTC · 15:40 local'])
    const blocks = [...container.querySelectorAll('.satdop-tx')]
    // What can be worked comes before the beacon.
    expect(blocks.map((b) => b.querySelector('.satdop-name')!.textContent)).toEqual(['Mode V/U Linear Transponder · SSB · inverting', 'CW Beacon · CW'])
    const legs = (b: Element) => [...b.querySelectorAll('tr:not(.satdop-what)')].map((r) => [...r.children].map((c) => c.textContent))
    expect(legs(blocks[0])).toEqual([
      ['Down', '435.6487', '435.6400', '435.6313'],
      ['Up', '145.9621', '145.9650', '145.9679'],
    ])
    // A beacon has nothing to transmit to: one row.
    expect(legs(blocks[1])).toEqual([['Down', '435.6137', '435.6050', '435.5963']])
  })

  it('without the station’s range rates for this pass there is no table: nothing is estimated', async () => {
    fx.view = VIEW
    fx.detail = { ...DETAIL, passRates: undefined }
    expect((await mount()).container.textContent).toBe(basic())
    cleanup()
    forgetSatPlan()
    // The detail is for another pass of the bird.
    fx.detail = { ...DETAIL, pass: { ...RS, aosUnix: RS.aosUnix + 6000, losUnix: RS.losUnix + 6000 } }
    expect((await mount()).container.textContent).toBe(basic())
  })

  it('says so when the bird lists no live transmitter, or its frequencies have not been fetched', async () => {
    fx.view = VIEW
    fx.detail = { ...DETAIL, transmitters: [{ ...LINEAR, alive: false }] }
    expect((await mount()).container.textContent).toBe('No live transmitter is listed for RS-44.')
    cleanup()
    forgetSatPlan()
    fx.detail = { ...DETAIL, transmitters: [], transmittersCovered: false }
    expect((await mount()).container.textContent).toBe('The frequencies of RS-44 have not been fetched yet.')
  })

  it('with nothing coming it is the box’s one line, and it holds no control', async () => {
    expect(basic()).toBe('Where to listen and transmit on the next pass, at its rise, its closest approach and its set.')
    expect((await mount()).container.textContent).toBe(basic())
    cleanup()
    forgetSatPlan()
    fx.view = VIEW
    fx.detail = DETAIL
    expect((await mount()).container.querySelectorAll('button, a, input, select, [role=button], [tabindex]')).toHaveLength(0)
  })
})
