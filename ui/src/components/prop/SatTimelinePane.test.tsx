// @vitest-environment jsdom
//
// THE PASS TIME LINE, as a board draws it: the next pass in a sentence, then one bar per pass on the next
// eight hours. features/conditions/satPlan holds which passes and where each bar stands.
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

const fx = vi.hoisted(() => ({ view: null as unknown }))
vi.mock('../../api', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getSatellites: vi.fn(async () => fx.view),
}))

import { SatTimelinePane } from './SatTimelinePane'
import { forgetSatPlan } from '../../features/conditions/useSatPlan'
import { paneById } from '../connect/panes'
import type { PaneContext } from '../connect/paneContext'

const NOW = Date.UTC(2026, 10, 25, 15, 11, 0) / 1000
const pass = (name: string, inMin: number, durMin: number, maxElDeg: number, norad: number) => ({ name, norad, aosUnix: NOW + inMin * 60, losUnix: NOW + (inMin + durMin) * 60, maxElDeg, aosAzDeg: 12, losAzDeg: 208, status: 'alive' })
const VIEW = {
  tleAgeDays: 0.3,
  birds: [{ name: 'RS-44', norad: 44909, classes: ['linear'] }, { name: 'ISS', norad: 25544, classes: ['fm', 'digital'] }, { name: 'SO-50', norad: 27607, classes: ['fm'] }],
  passes: [pass('RS-44', 12, 17, 61, 44909), pass('ISS', 51, 10, 38, 25544), pass('SO-50', 89, 12, 24, 27607), pass('RS-44', 9 * 60, 20, 30, 44909)],
  excluded: [],
}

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
})

async function mount() {
  const r = render(<SatTimelinePane />)
  await act(async () => {})
  return r
}

describe('the pass time line', () => {
  it('says the next pass first, then one row per pass inside the eight hours, soonest first', async () => {
    fx.view = VIEW
    const { container } = await mount()
    expect(container.querySelector('.satline-next')!.textContent).toBe('Next: RS-44 in 12 min, max 61° N→SW.')
    const rows = [...container.querySelectorAll('.satline-row')]
    expect(rows.map((r) => r.querySelector('.satline-name')!.textContent)).toEqual(['RS-44', 'ISS', 'SO-50'])
    expect(rows.map((r) => r.querySelector('.satline-what')!.textContent)).toEqual(['61° · linear', '38° · FM repeater · digital', '24° · FM repeater'])
  })

  it('a bar stands where its pass does on the line, as long as the pass, and stronger the higher it gets', async () => {
    fx.view = VIEW
    const { container } = await mount()
    const bars = [...container.querySelectorAll<HTMLElement>('.satline-bar')]
    const span = 8 * 3600
    expect(parseFloat(bars[0].style.left)).toBeCloseTo(((12 * 60) / span) * 100, 1)
    expect(parseFloat(bars[0].style.width)).toBeCloseTo(((17 * 60) / span) * 100, 1)
    expect(Number(bars[0].style.opacity)).toBeGreaterThan(Number(bars[2].style.opacity))
    // The line's hours, in UTC, from now.
    // Each mark is the UTC time with this computer's under it (the file pins UTC, so they agree).
    const ticks = [...container.querySelectorAll('.satline-tick')]
    expect(ticks.map((t) => t.firstElementChild!.textContent)).toEqual(['15:11', '17:11', '19:11', '21:11'])
    expect(ticks.map((t) => t.querySelector('.satline-tick-local')!.textContent)).toEqual(['15:11', '17:11', '19:11', '21:11'])
  })

  it('with no elements, or nothing inside the eight hours, it is the box’s one line', async () => {
    const basic = paneById('satTimeline')!.basic({} as PaneContext)
    expect(basic).toBe('Satellite passes over your grid, on a line of the next 8 hours.')
    fx.view = null
    expect((await mount()).container.textContent).toBe(basic)
    cleanup()
    forgetSatPlan()
    fx.view = { ...VIEW, passes: [pass('RS-44', 9 * 60, 20, 30, 44909)] }
    expect((await mount()).container.textContent).toBe(basic)
  })

  it('holds no control: it plans, and nothing on it arms a track or tunes', async () => {
    fx.view = VIEW
    const { container } = await mount()
    expect(container.querySelectorAll('button, a, input, select, [role=button], [tabindex]')).toHaveLength(0)
  })
})
