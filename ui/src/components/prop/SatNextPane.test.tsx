// @vitest-environment jsdom
//
// THE NEXT PASS, as a board draws it: one sentence, the countdown, where it rises, peaks and sets, and its
// track across the sky. It reads the same pass list as the pass time line (features/conditions/satPlan).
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

const fx = vi.hoisted(() => ({ view: null as unknown, detail: null as unknown, asked: [] as string[] }))
vi.mock('../../api', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getSatellites: vi.fn(async () => fx.view),
  getSatDetail: vi.fn(async (name: string) => {
    fx.asked.push(name)
    return fx.detail
  }),
}))

import { SatNextPane, skyPoint } from './SatNextPane'
import { forgetSatPlan } from '../../features/conditions/useSatPlan'
import { paneById } from '../connect/panes'
import type { PaneContext } from '../connect/paneContext'

const NOW = Date.UTC(2026, 10, 25, 15, 11, 0) / 1000
const pass = (name: string, inSec: number, durSec: number, maxElDeg: number) => ({ name, norad: 44909, aosUnix: NOW + inSec, losUnix: NOW + inSec + durSec, maxElDeg, aosAzDeg: 12, losAzDeg: 208, status: 'alive' })
const RS = pass('RS-44', 724, 1020, 61)
const VIEW = { tleAgeDays: 0.3, birds: [{ name: 'RS-44', norad: 44909, classes: ['linear'] }], passes: [RS, pass('ISS', 3000, 600, 38)], excluded: [] }
/** Rise in the north, peak 61° in the east, set in the south-west. */
const TRACK: [number, number, number][] = [[RS.aosUnix, 12, 0], [RS.aosUnix + 300, 50, 35], [RS.aosUnix + 510, 98, 61], [RS.aosUnix + 760, 170, 30], [RS.losUnix, 208, 0]]
const DETAIL = { name: 'RS-44', norad: 44909, status: 'alive', transmitters: [], dataFetchedAt: null, pass: RS, passTrack: TRACK }

beforeEach(() => {
  localStorage.clear()
  forgetSatPlan()
  fx.asked = []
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
  const r = render(<SatNextPane />)
  await act(async () => {})
  await act(async () => {})
  return r
}
const figures = (c: HTMLElement) => Object.fromEntries([...c.querySelectorAll('.satnext-fig')].map((f) => [f.querySelector('.satnext-label')!.textContent, f.querySelector('.satnext-val')!.textContent]))

describe('the sky plot’s geometry', () => {
  it('north is up and east is right; the zenith is the centre and the horizon the rim', () => {
    expect(skyPoint(0, 90)).toEqual([50, 50])
    const [nx, ny] = skyPoint(0, 0)
    expect([Math.round(nx), Math.round(ny)]).toEqual([50, 6])
    const [ex, ey] = skyPoint(90, 0)
    expect([Math.round(ex), Math.round(ey)]).toEqual([94, 50])
    const [sx, sy] = skyPoint(180, 45)
    expect([Math.round(sx), Math.round(sy)]).toEqual([50, 72])
  })
})

describe('the Next pass box', () => {
  it('says the pass in a sentence and counts down to its rise, to the second', async () => {
    fx.view = VIEW
    fx.detail = DETAIL
    const { container } = await mount()
    expect(container.querySelector('.satnext-line')!.textContent).toBe('RS-44 rises in 12 min: 17 min long, 61° at its highest.')
    expect(figures(container)).toEqual({ 'Rises in': '12:04', Highest: '61° at 15:31 UTC · 15:31 local, az 98°', Rises: '15:23 UTC · 15:23 local, 12° N', Sets: '15:40 UTC · 15:40 local, 208° SW' })
    expect(fx.asked).toEqual(['RS-44'])
  })

  it('draws the pass across the sky: its track, where it rises and where it sets', async () => {
    fx.view = VIEW
    fx.detail = DETAIL
    const { container } = await mount()
    const sky = container.querySelector('svg.satnext-sky')!
    expect(sky.querySelector('.satnext-track')!.getAttribute('points')!.trim().split(' ')).toHaveLength(TRACK.length)
    const [ax, ay] = skyPoint(12, 0)
    expect(sky.querySelector('.satnext-aos')!.getAttribute('cx')).toBe(ax.toFixed(1))
    expect(sky.querySelector('.satnext-aos')!.getAttribute('cy')).toBe(ay.toFixed(1))
    // Not up yet: no bird on the plot.
    expect(sky.querySelector('.satnext-bird')).toBeNull()
  })

  it('while the pass is in progress it counts down to its set and shows where the bird is', async () => {
    vi.setSystemTime(new Date((RS.aosUnix + 510) * 1000))
    fx.view = VIEW
    fx.detail = DETAIL
    const { container } = await mount()
    expect(container.querySelector('.satnext-line')!.textContent).toBe('RS-44 is up now: 9 min left, 61° at its highest.')
    expect(figures(container)['Sets in']).toBe('08:30')
    const [bx, by] = skyPoint(98, 61)
    expect(container.querySelector('.satnext-bird')!.getAttribute('cx')).toBe(bx.toFixed(1))
    expect(container.querySelector('.satnext-bird')!.getAttribute('cy')).toBe(by.toFixed(1))
  })

  it('with no sky track for this pass it still says the pass, and draws no made-up arc', async () => {
    fx.view = VIEW
    fx.detail = { ...DETAIL, pass: pass('RS-44', 40000, 600, 10), passTrack: [[NOW + 40000, 1, 0]] }
    const { container } = await mount()
    expect(container.querySelector('.satnext-line')).not.toBeNull()
    expect(container.querySelector('.satnext-track')).toBeNull()
    expect(figures(container).Highest).toBe('61°')
  })

  it('with nothing coming it is the box’s one line, and it holds no control', async () => {
    const basic = paneById('satNext')!.basic({} as PaneContext)
    expect(basic).toBe('The next satellite pass over your grid: when it rises, how high it gets and its track across the sky.')
    fx.view = null
    expect((await mount()).container.textContent).toBe(basic)
    cleanup()
    forgetSatPlan()
    fx.view = VIEW
    fx.detail = DETAIL
    expect((await mount()).container.querySelectorAll('button, a, input, select, [role=button], [tabindex]')).toHaveLength(0)
  })
})
