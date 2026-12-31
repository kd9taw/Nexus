// THE PASSES A BOARD PLANS WITH: what is up or coming inside the planning window, the ★ birds' when the ★
// filter is on, soonest first, each with what its bird is worked with.
import { describe, expect, it } from 'vitest'
import type { SatView } from '../../types'
import { PLAN_HOURS, barOf, plannedPasses } from './satPlan'

const NOW = 1_800_000_000
const pass = (name: string, inMin: number, durMin: number, maxElDeg: number, norad?: number) => ({ name, norad, aosUnix: NOW + inMin * 60, losUnix: NOW + (inMin + durMin) * 60, maxElDeg, aosAzDeg: 10, losAzDeg: 200 })
const view = {
  birds: [
    { name: 'RS-44', norad: 44909, classes: ['linear'] },
    { name: 'ISS', norad: 25544, classes: ['fm', 'digital'] },
    { name: 'BEACONSAT', norad: 1, classes: ['beacon'] },
    { name: 'OLDSAT', norad: 2 },
  ],
  passes: [pass('ISS', 31, 10, 38, 25544), pass('RS-44', -5, 17, 61, 44909), pass('BEACONSAT', 40, 9, 50, 1), pass('OLDSAT', 60, 8, 20, 2), pass('RS-44', 9 * 60, 20, 30, 44909), pass('ISS', -30, 10, 12, 25544)],
} as unknown as SatView
const none = { names: new Set<string>(), norads: new Set<number>() }

describe('the passes a board plans with', () => {
  it('keeps what is up or coming inside the window, soonest first, and drops what has set', () => {
    const p = plannedPasses(view, NOW, none, false)
    expect(p.map((x) => `${x.name}@${Math.round((x.aosUnix - NOW) / 60)}`)).toEqual(['RS-44@-5', 'ISS@31', 'BEACONSAT@40', 'OLDSAT@60'])
    expect(PLAN_HOURS).toBe(8)
  })

  it('each pass carries what its bird is worked with; a bird the catalogue never classified carries nothing', () => {
    const p = plannedPasses(view, NOW, none, false)
    expect(p.find((x) => x.name === 'RS-44')!.classes).toEqual(['linear'])
    expect(p.find((x) => x.name === 'OLDSAT')!.classes).toBeNull()
  })

  it('the ★ filter keeps the ★ birds; with nothing starred it keeps every bird that can be worked', () => {
    expect(plannedPasses(view, NOW, { names: new Set(['ISS']), norads: new Set() }, true).map((x) => x.name)).toEqual(['ISS'])
    // No stars: the beacon-only bird leaves; the unclassified one stays (absent is never a guess).
    expect(plannedPasses(view, NOW, none, true).map((x) => x.name)).toEqual(['RS-44', 'ISS', 'OLDSAT'])
  })

  it('a weather satellite, receive only, is offered only once it is a ★', () => {
    const withMeteor = {
      birds: [...view.birds, { name: 'METEOR-M2 4', norad: 59051, classes: [], receiveOnly: true }],
      passes: [pass('METEOR-M2 4', 5, 14, 80, 59051), ...view.passes],
    } as unknown as SatView
    for (const favOnly of [true, false])
      expect(plannedPasses(withMeteor, NOW, none, favOnly)).toEqual(plannedPasses(view, NOW, none, favOnly))
    const star = { names: new Set(['METEOR-M2 4']), norads: new Set([59051]) }
    expect(plannedPasses(withMeteor, NOW, star, true).map((x) => x.name)).toEqual(['METEOR-M2 4'])
  })

  it('a bar starts where the pass does on the window and is as long as the pass, clipped to the window', () => {
    const span = PLAN_HOURS * 3600
    const b = barOf(pass('ISS', 120, 12, 38), NOW)
    expect(b.left).toBeCloseTo((120 * 60) / span, 6)
    expect(b.width).toBeCloseTo((12 * 60) / span, 6)
    // In progress: it starts at now and is as long as what is left.
    const up = barOf(pass('RS-44', -5, 17, 61), NOW)
    expect(up.left).toBe(0)
    expect(up.width).toBeCloseTo((12 * 60) / span, 6)
    // Running past the window's end: clipped at it.
    const late = barOf(pass('X', PLAN_HOURS * 60 - 4, 10, 20), NOW)
    expect(late.left + late.width).toBeCloseTo(1, 6)
    // The higher pass is the stronger bar, and a pass at the horizon is still visible.
    expect(barOf(pass('A', 1, 5, 90), NOW).strength).toBe(1)
    expect(barOf(pass('A', 1, 5, 0), NOW).strength).toBeGreaterThan(0.2)
    expect(barOf(pass('A', 1, 5, 61), NOW).strength).toBeGreaterThan(barOf(pass('A', 1, 5, 19), NOW).strength)
  })
})
