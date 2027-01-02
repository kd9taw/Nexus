// @vitest-environment jsdom
//
// THE WHEEL ZOOMS AT THE POINTER on the World and Beam maps: the place under it stays under it. The Globe, the + and the −
// buttons and a map that follows a station zoom as they did, and a reset or a newly opened map stands centered.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, cleanup, act, fireEvent } from '@testing-library/react'

vi.mock('../api', () => ({
  getAurora: vi.fn(async () => null),
  getDeclination: vi.fn(async () => null),
  getPca: vi.fn(async () => null),
  getSatellites: vi.fn(async () => null),
  getLogStats: vi.fn(async () => null),
  getOtaMapSpots: vi.fn(async () => []),
  getPotaActivator: vi.fn(async () => ({ calls: [], parks: [] })),
}))

import { MapView } from './MapView'
import { DEFAULT_LAYERS } from '../features/mapLayerTable'
import { gridToLatLon } from '../grid'
import { makeProjection, project } from '../mapGeo'
import { t } from '../i18n'
import type { Station } from '../types'
import { recording } from './mapLightHarness'

vi.setConfig({ testTimeout: 15_000 })
const W = 1000
const H = 560
class RO {
  observe() {}
  unobserve() {}
  disconnect() {}
}
let rec = recording()
/** How large the page is drawn: the interface's own scale. */
let scale = 1
beforeEach(() => {
  localStorage.clear()
  scale = 1
  ;(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = RO
  rec = recording()
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(rec.getContext as never)
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(W)
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(H)
  vi.spyOn(HTMLCanvasElement.prototype, 'getBoundingClientRect').mockImplementation(() => ({ left: 30, top: 50, width: W * scale, height: H * scale, right: 30 + W * scale, bottom: 50 + H * scale, x: 30, y: 50, toJSON() {} }))
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

type Kind = 'globe' | 'world' | 'aeqd'
const ME = gridToLatLon('EN52')!
const GRIDS = ['JN58', 'GG66', 'EM12']
const STATIONS = GRIDS.map((grid, i) => ({ call: `K${i}`, grid, snr: -5, presence: 'active' }) as unknown as Station)
const layers = Object.fromEntries(Object.keys(DEFAULT_LAYERS).map((k) => [k, { visible: k === 'stations' }]))

async function map(projection: Kind, over: object = {}) {
  localStorage.setItem('nexus.connect.intents', JSON.stringify({ dx: { layers } }))
  const el = (kind: Kind) => <MapView myGrid="EN52" myCall="" theme="dark" stations={STATIONS} prop={null} selectedCall={null} onSelectCall={() => {}} needByCall={new Map()} intent="dx" projection={kind} {...over} />
  let r!: ReturnType<typeof render>
  await act(async () => void (r = render(el(projection))))
  const canvas = r.container.querySelector('.map-canvas-wrap > canvas') as HTMLCanvasElement
  const home = (kind: Kind, i: number) => project(makeProjection(kind, ME, W, H), gridToLatLon(GRIDS[i])!)!
  return {
    home: (i: number) => home(projection, i),
    /** How far the mark nearest to (x, y) is from it. */
    off: ([x, y]: [number, number]) => Math.min(...rec.opsOf(canvas).filter((o) => o.k === 'arc').map((o) => Math.hypot((o.a[0] as number) - x, (o.a[1] as number) - y))),
    wheel: ([x, y]: [number, number], more: object) => act(async () => void fireEvent.wheel(canvas, { clientX: 30 + x * scale, clientY: 50 + y * scale, ...more })),
    press: (name: string) => act(async () => void fireEvent.click(r.getByRole('button', { name }))),
    turn: async (kind: Kind) => {
      await act(async () => r.rerender(el(kind)))
      return (i: number) => home(kind, i)
    },
  }
}
/** Where a place lands when the map grows `f` times about `at`. */
const grown = (p: [number, number], at: [number, number], f: number): [number, number] => [at[0] + (p[0] - at[0]) * f, at[1] + (p[1] - at[1]) * f]
const MIDDLE: [number, number] = [W / 2, H / 2]

describe('the wheel zooms at the pointer', () => {
  for (const kind of ['world', 'aeqd'] as const)
    for (const s of [1, 1.5])
      it(`the place under it stays within 1 px, in and out, and the rest opens round it (${kind}, the page at ${s})`, async () => {
        scale = s
        const m = await map(kind)
        const [a, b] = [m.home(0), m.home(1)]
        expect(m.off(a), 'CONTROL: the station is drawn there').toBeLessThan(0.5)
        for (let n = 1; n <= 5; n++) {
          await m.wheel(a, { deltaY: -100 })
          expect(m.off(a), `step ${n}`).toBeLessThan(1)
          expect(m.off(grown(b, a, 1.15 ** n)), `another station, step ${n}`).toBeLessThan(1)
        }
        for (let n = 0; n < 5; n++) await m.wheel(a, { deltaY: 100 })
        expect(m.off(a)).toBeLessThan(1)
        expect(m.off(b)).toBeLessThan(1)
      })

  it('with a touchpad too: small steps, a pinch, and a swipe to the side does nothing', async () => {
    const m = await map('world')
    const [a, b] = [m.home(0), m.home(1)]
    for (const more of [{ deltaX: 40, deltaY: 0 }, { deltaX: -40, deltaY: 0 }]) await m.wheel(a, more)
    expect(m.off(b), 'a swipe to the side').toBeLessThan(0.5)
    for (let n = 0; n < 6; n++) await m.wheel(a, n % 2 ? { deltaY: -1.5 } : { deltaY: -2, ctrlKey: true })
    expect(m.off(a)).toBeLessThan(1)
    expect(m.off(grown(b, a, 1.15 ** 6))).toBeLessThan(1)
  })

  it('at the closest zoom a further step moves nothing', async () => {
    const m = await map('world')
    const a = m.home(0)
    for (let n = 0; n < 40; n++) await m.wheel(a, { deltaY: -100 })
    await m.wheel([a[0] + 200, a[1]], { deltaY: -100 })
    expect(m.off(a)).toBeLessThan(1)
  })
})

describe('what zooms as it did', () => {
  it('the + and the −: about the middle', async () => {
    for (const kind of ['world', 'aeqd'] as const) {
      const m = await map(kind)
      await m.press(t('map.zoom.in'))
      expect(m.off(grown(m.home(0), MIDDLE, 1.3)), kind).toBeLessThan(1)
      await m.press(t('map.zoom.out'))
      expect(m.off(m.home(0)), kind).toBeLessThan(1)
      cleanup()
    }
  })

  it('the Globe: about the middle, wherever the pointer is', async () => {
    const m = await map('globe')
    const p = m.home(2)
    expect(m.off(p), 'CONTROL').toBeLessThan(0.5)
    await m.wheel([700, 100], { deltaY: -100 })
    expect(m.off(grown(p, MIDDLE, 1.15))).toBeLessThan(1)
  })

  it('a reset, or another projection, stands centered', async () => {
    const m = await map('world')
    const a = m.home(0)
    for (let n = 0; n < 4; n++) await m.wheel(a, { deltaY: -100 })
    expect(m.off(m.home(1)), 'CONTROL: it moved').toBeGreaterThan(5)
    await m.press(t('map.reset.label'))
    expect(m.off(m.home(1))).toBeLessThan(0.5)
    for (let n = 0; n < 4; n++) await m.wheel(a, { deltaY: -100 })
    const home = await m.turn('aeqd')
    expect(m.off(home(0))).toBeLessThan(0.5)
  })
})
