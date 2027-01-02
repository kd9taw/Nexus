// @vitest-environment jsdom
//
// THE AURORA AND THE POLAR CAP AS LIGHT ON THE FLAT MAPS, through the map itself: each is one picture laid once, in the
// storm's color, with NOAA's edge line and its name over it as before, and worked out again only when the view, the data or
// the storm changes. What the picture holds is features/flatLight.test.ts's to say.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, cleanup, act, fireEvent } from '@testing-library/react'

const feeds = vi.hoisted(() => ({ aurora: null as unknown, pca: null as unknown }))
vi.mock('../api', () => ({
  getAurora: vi.fn(async () => feeds.aurora),
  getDeclination: vi.fn(async () => null),
  getPca: vi.fn(async () => feeds.pca),
  getSatellites: vi.fn(async () => null),
  getLogStats: vi.fn(async () => null),
  getOtaMapSpots: vi.fn(async () => []),
  getPotaActivator: vi.fn(async () => ({ calls: [], parks: [] })),
}))

import { MapView } from './MapView'
import { auroraEdgeInk, inkCss } from '../alertColors'
import { AURORA_LIGHT, CAP_LIGHT } from '../features/flatLight'
import { DEFAULT_LAYERS } from '../features/mapLayerTable'
import { t } from '../i18n'
import { grid, lightOf, lit, maxOpacity, recording } from './mapLightHarness'

vi.setConfig({ testTimeout: 15_000 })
const NOW = Date.UTC(2026, 11, 31, 23, 0)
const S = NOW / 1000
const W = 1000
const H = 560

class RO {
  observe() {}
  unobserve() {}
  disconnect() {}
}
let rec = recording()
beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] })
  localStorage.clear()
  ;(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = RO
  document.documentElement.setAttribute('data-viewport', 'lg')
  rec = recording()
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(rec.getContext as never)
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(W)
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(H)
  const edge = Array.from({ length: 24 }, () => 60)
  feeds.aurora = { points: grid(64, 72, 2, 80), observedAt: S - 1200, forecastAt: S + 2400, edge: { north: edge, south: edge.map((l) => -l) } }
  feeds.pca = { j10: 1000, a30Day: 20, a30Night: 10, cutoffDeg: 60, points: grid(66, 88, 4, 20).map(({ lat, lon, prob }) => ({ lat, lon, db30: prob })), protonsAt: S - 300, sScale: 3, protonEvent: true, protonEventUntil: S + 1500, protonWhy: 'held', edge: null }
})
afterEach(async () => {
  await act(async () => {})
  cleanup()
  document.documentElement.removeAttribute('data-viewport')
  vi.restoreAllMocks()
  vi.useRealTimers()
})

const KINDS = ['globe', 'world', 'aeqd'] as const
async function map({ on = ['aurora'], opacity = {}, ...over }: { on?: string[]; opacity?: Record<string, number> } & Partial<Parameters<typeof MapView>[0]> = {}) {
  const layers = Object.fromEntries(Object.keys(DEFAULT_LAYERS).map((k) => [k, { visible: on.includes(k), ...(k in opacity ? { opacity: opacity[k] } : {}) }]))
  localStorage.setItem('nexus.connect.intents', JSON.stringify({ dx: { layers } }))
  const el = (more: object) => <MapView myGrid="EN52" myCall="" theme="dark" stations={[]} prop={null} selectedCall={null} onSelectCall={() => {}} needByCall={new Map()} intent="dx" projection="world" {...over} {...more} />
  let r!: ReturnType<typeof render>
  await act(async () => void (r = render(el({}))))
  await act(async () => {})
  const canvas = r.container.querySelector('.map-canvas-wrap > canvas') as HTMLCanvasElement
  return { canvas, ops: () => rec.opsOf(canvas), again: (more: object) => act(async () => r.rerender(el(more))), wheel: () => act(async () => void fireEvent.wheel(canvas, { deltaY: -100 })) }
}
const kp = (k: number) => ({ source: 'live', asOf: S, spots: [], openings: [], dxpeditions: { workableNow: [] }, insights: [],
  spaceWx: { sfi: 150, kp: k, aIndex: 5, xrayClass: 'B2.0', flare: false, xrayLong: 2e-7, fetched: true, sfiAt: S - 3600, kpAt: S - 120, xrayAt: S - 60, aDay: S - 86400 } }) as never

describe('the aurora on a flat map', () => {
  for (const projection of KINDS)
    it(`is one light at the layer’s strength, no dots, with NOAA’s edge and its name over it (${projection})`, async () => {
      const m = await map({ projection, opacity: { aurora: 0.5 } })
      const light = lightOf(rec, m.canvas)
      expect(light.length, 'laid once (on the World, once each side of its seam)').toBe(projection === 'world' ? 2 : 1)
      expect(light.every((o) => o.alpha === 0.5)).toBe(true)
      expect(maxOpacity(rec, light[0])).toBeCloseTo(AURORA_LIGHT.dark, 1)
      expect(lit(rec, light[0])).toBeGreaterThan(50)
      const last = m.ops().lastIndexOf(light[light.length - 1])
      const edge = m.ops().findIndex((o) => o.k === 'stroke' && o.ink === inkCss(auroraEdgeInk(0)))
      expect(edge).toBeGreaterThan(last)
      expect(m.ops().some((o) => o.k === 'fillText' && o.text === t('map.aurora.edge.label'))).toBe(true)
      expect(m.ops().filter((o) => o.k === 'arc' && o.r === 2.5)).toEqual([])
    })

  it('stale or missing, nothing is laid', async () => {
    for (const gone of [null, { ...(feeds.aurora as object), forecastAt: S - 6 * 3600 }, { ...(feeds.aurora as object), forecastAt: null, observedAt: null }, { ...(feeds.aurora as object), points: [] }]) {
      feeds.aurora = gone
      const m = await map()
      expect(lightOf(rec, m.canvas)).toEqual([])
      cleanup()
    }
  })

  for (const projection of KINDS)
    it(`ten redraws work it out not once more; the view, the data and the storm do (${projection})`, async () => {
      const m = await map({ projection })
      const puts = () => rec.puts
      const first = puts()
      expect(first, 'CONTROL: it was worked out').toBeGreaterThan(0)
      const draws = rec.clears(m.canvas)
      for (let i = 0; i < 10; i++) await m.again({ stations: [{ call: 'K1A', grid: `EM${10 + i}`, snr: -5, presence: 'active' }] })
      expect(rec.clears(m.canvas), 'CONTROL: it redrew').toBeGreaterThanOrEqual(draws + 10)
      expect(puts()).toBe(first)
      await m.wheel()
      // The World map lays the one picture of the Earth, whatever part of it is on screen.
      expect(puts()).toBe(projection === 'world' ? first : first + 1)
      const before = puts()
      await m.again({ prop: kp(7.67) })
      expect(puts(), 'a storm').toBeGreaterThan(before)
    })

  it('the storm’s color, and deeper on a light map', async () => {
    const color = async (over: object) => {
      const m = await map(over)
      const c = rec.brightest(lightOf(rec, m.canvas)[0].src!)
      cleanup()
      return c
    }
    const calm = await color({})
    const storm = await color({ prop: kp(8.33) })
    const day = await color({ theme: 'light' })
    expect(calm[1]).toBeGreaterThan(calm[0])
    expect(storm[0]).toBeGreaterThan(2 * storm[1])
    expect(day[1]).toBeLessThan(calm[1] * 0.8)
  })

  it('on the World map the picture on each side of its seam keeps to its own part of the map', async () => {
    const m = await map()
    const ops = m.ops()
    const parts = lightOf(rec, m.canvas).map((light) => {
      const before = ops.slice(0, ops.indexOf(light))
      const last = (k: string) => before.map((o) => o.k).lastIndexOf(k)
      expect(last('clip'), 'clipped').toBeGreaterThan(last('beginPath'))
      expect(last('restore'), 'and the clip still holds').toBeLessThan(last('clip'))
      const [x, , width, height] = before[last('rect')].a as number[]
      expect(height).toBe(H)
      return [x, x + width]
    })
    parts.sort((a, b) => a[0] - b[0])
    expect(parts).toHaveLength(2)
    expect(parts[0][1]).toBeCloseTo(parts[1][0], 6)
    expect(parts.every(([x0, x1]) => x1 - x0 > 50), 'CONTROL: both have a part').toBe(true)
  })
})

describe('the polar cap on a flat map', () => {
  for (const projection of KINDS)
    it(`is one even light too, no dots (${projection})`, async () => {
      const m = await map({ projection, on: ['pca'], opacity: { pca: 0.6 } })
      const light = lightOf(rec, m.canvas)
      expect(light.length).toBe(projection === 'world' ? 2 : 1)
      expect(light.every((o) => o.alpha === 0.6)).toBe(true)
      expect(maxOpacity(rec, light[0])).toBeCloseTo(CAP_LIGHT, 1)
      expect(m.ops().filter((o) => o.k === 'arc' && o.r === 3)).toEqual([])
    })
})
