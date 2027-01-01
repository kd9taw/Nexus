// @vitest-environment jsdom
//
// THE COASTS AND BORDERS ON THE NIGHT SIDE OF A DARK MAP. The night shading lies over the whole base map, and on a dark one
// it took the coasts down with the land (1.1 to 1.4 : 1 in full night). So a dark map draws its coasts, borders and state
// lines on a canvas of their own, lays that over the ground where they always stood, and once more over the night side. Each
// line is still drawn once, and that canvas is drawn again only when the base map is. How far a coast then stands off the
// night land is features/mapStyle.test.ts's to say; how it looks, a picture's.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, cleanup, act, fireEvent } from '@testing-library/react'

const feeds = vi.hoisted(() => ({ sats: null as unknown }))
vi.mock('../api', () => ({
  getAurora: vi.fn(async () => null),
  getDeclination: vi.fn(async () => null),
  getPca: vi.fn(async () => null),
  getSatellites: vi.fn(async () => feeds.sats),
  getLogStats: vi.fn(async () => null),
  getOtaMapSpots: vi.fn(async () => []),
  getPotaActivator: vi.fn(async () => ({ calls: [], parks: [] })),
}))

import { GREYLINE_INK, MapView, NIGHT_INK, NIGHT_LINES } from './MapView'
import { DEFAULT_LAYERS } from '../features/mapLayerTable'
import { DUSK_MAP } from '../features/mapStyle'
import { STANDARD_MAP } from '../features/skins'
import { terminator } from '../mapGeo'

vi.setConfig({ testTimeout: 15_000 })

class RO {
  observe() {}
  unobserve() {}
  disconnect() {}
}

/** What a canvas took since it was last cleared. `mode`: how it was laid on, `clips`: how many clips held then, and `holes`
 *  the circles and boxes cut out of them. */
type Op = { k: string; mode: string; ink: string; alpha: number; src?: HTMLCanvasElement; clips: number; holes: number[][]; path: string }
const opsOf = new Map<HTMLCanvasElement, { ops: Op[]; clears: number }>()
function recorder(canvas: HTMLCanvasElement) {
  const log = { ops: [] as Op[], clears: 0 }
  opsOf.set(canvas, log)
  const t: Record<string | symbol, unknown> = { globalAlpha: 1 }
  let arcs: number[][] = []
  let path: string[] = []
  let state = { clips: 0, holes: [] as number[][] }
  const stack: [typeof state, unknown][] = []
  return new Proxy(t, {
    get: (_, k) => {
      if (k in t) return t[k]
      if (k === 'canvas') return canvas
      return (...a: unknown[]) => {
        if (k === 'clearRect') {
          log.ops = []
          log.clears++
        }
        if (k === 'beginPath') arcs = path = []
        if (k === 'moveTo' || k === 'lineTo') path = [...path, `${Number(a[0]).toFixed(1)},${Number(a[1]).toFixed(1)}`]
        if (k === 'arc') arcs.push(a.slice(0, 3) as number[])
        if (k === 'rect' && (a[0] || a[1])) arcs.push(a as number[])
        if (k === 'save') stack.push([state, t.globalAlpha])
        if (k === 'restore') [state, t.globalAlpha] = stack.pop()!
        if (k === 'clip') state = { clips: state.clips + 1, holes: a[0] === 'evenodd' ? [...state.holes, ...arcs] : state.holes }
        if (k === 'fill' || k === 'stroke' || k === 'drawImage')
          log.ops.push({ k, mode: String(t.globalCompositeOperation ?? 'source-over'), ink: String(k === 'fill' ? t.fillStyle : t.strokeStyle), alpha: Number(t.globalAlpha), src: k === 'drawImage' ? (a[0] as HTMLCanvasElement) : undefined, clips: state.clips, holes: state.holes, path: path.join(' ') })
        return k === 'measureText' ? { width: 30 } : { addColorStop() {} }
      }
    },
  })
}

const NOW = Date.UTC(2026, 11, 31, 23, 0)
beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date', 'setInterval', 'clearInterval'] })
  localStorage.clear()
  opsOf.clear()
  feeds.sats = null
  ;(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = RO
  const ctxs = new WeakMap<HTMLCanvasElement, unknown>()
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
    if (!ctxs.has(this)) ctxs.set(this, recorder(this))
    return ctxs.get(this) as RenderingContext
  })
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1000)
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(560)
})
afterEach(async () => {
  await act(async () => {})
  cleanup()
  vi.restoreAllMocks()
  vi.useRealTimers()
})

type Kind = 'globe' | 'world' | 'aeqd'
async function map({ on = ['daynight', 'coast', 'states'], opacity = {}, ...over }: { on?: string[]; opacity?: Record<string, number> } & Partial<Parameters<typeof MapView>[0]> = {}) {
  const layers = Object.fromEntries(Object.keys(DEFAULT_LAYERS).map((k) => [k, { visible: on.includes(k), ...(k in opacity ? { opacity: opacity[k] } : {}) }]))
  localStorage.setItem('nexus.connect.intents', JSON.stringify({ dx: { layers } }))
  const el = (more: object) => <MapView myGrid="EN52" myCall="" theme="dark" stations={[]} prop={null} selectedCall={null} onSelectCall={() => {}} needByCall={new Map()} intent="dx" projection="world" {...over} {...more} />
  let r!: ReturnType<typeof render>
  await act(async () => void (r = render(el({}))))
  const canvas = r.container.querySelector('.map-canvas-wrap > canvas') as HTMLCanvasElement
  const coast = (over.theme === 'light' ? STANDARD_MAP : DUSK_MAP)['--map-coast']
  const strokes = (c: HTMLCanvasElement) => opsOf.get(c)!.ops.filter((o) => o.k === 'stroke' && o.ink === coast).length
  return {
    canvas,
    main: () => opsOf.get(canvas)!,
    /** The pictures the map is laid from, each with the coast strokes it holds. */
    kept: () => [...new Set(opsOf.get(canvas)!.ops.flatMap((o) => (o.src ? [o.src] : [])))].map((c) => ({ c, coasts: strokes(c), clears: opsOf.get(c)!.clears })),
    /** The whole lines a picture cut to the night was made from. */
    of: (cut: HTMLCanvasElement) => {
      const c = opsOf.get(cut)!.ops.find((o) => o.src)!.src!
      return { c, coasts: strokes(c), clears: opsOf.get(c)!.clears }
    },
    again: (more: object) => act(async () => r.rerender(el(more))),
    wheel: () => act(async () => void fireEvent.wheel(canvas, { deltaY: -100 })),
  }
}
const CAPS = terminator(NOW).caps.length

describe('a dark map lays its coasts and borders once more over its night side', () => {
  for (const projection of ['globe', 'world', 'aeqd'] as Kind[])
    it(`over the shading, within the night, under the day/night line (${projection})`, async () => {
      const m = await map({ projection })
      const { ops } = m.main()
      const caps = ops.flatMap((o, i) => (o.k === 'fill' && o.ink === 'rgb(0, 0, 0)' && Math.abs(o.alpha - 0.3) < 1e-9 ? [i] : []))
      expect(caps).toHaveLength(CAPS)
      const laid = ops.flatMap((o, i) => (o.k === 'drawImage' && i > caps[CAPS - 1] ? [i] : []))
      expect(laid).toHaveLength(1)
      expect(ops[laid[0]]).toMatchObject({ alpha: NIGHT_LINES, clips: 0, holes: [] })
      const line = ops.findIndex((o) => o.k === 'stroke' && o.ink === GREYLINE_INK)
      expect(line).toBeGreaterThan(laid[0])
      // What is laid is the lines cut to the night, not a clip at every redraw.
      const cut = opsOf.get(ops[laid[0]].src!)!.ops
      expect(cut.map((o) => [o.k, o.mode, o.alpha])).toEqual([['drawImage', 'source-over', 1], ['fill', 'destination-in', 1]])
      expect(cut[1].path.length, 'CONTROL: a path').toBeGreaterThan(100)
      expect(cut[1].path, 'the whole night side, to the day/night line').toBe(ops[line].path)
      // It is the lines alone: the coasts and borders, and no ground.
      const lines = opsOf.get(cut[0].src!)!.ops
      expect(lines.length).toBeGreaterThan(0)
      expect(lines.every((o) => o.k === 'stroke' && [DUSK_MAP['--map-coast'], DUSK_MAP['--map-state']].includes(o.ink as never))).toBe(true)
    })

  it('each line is drawn once: on that picture, which the base map itself is laid from', async () => {
    const m = await map()
    const [base, cut] = m.kept()
    const lines = m.of(cut.c)
    const without = (await (cleanup(), map({ on: ['coast', 'states'] }))).kept()
    expect(without).toHaveLength(1)
    expect(base.coasts).toBe(0)
    expect(lines.coasts).toBe(without[0].coasts)
    expect(opsOf.get(base.c)!.ops.filter((o) => o.src === lines.c)).toMatchObject([{ alpha: 1 }])
  })

  it('it is drawn again only with the base map: a new station does not, a zoom does', async () => {
    const m = await map()
    const first = m.kept().map((k) => k.clears)
    const draws = m.main().clears
    for (const grid of ['EM48', 'FN31', 'DM79']) await m.again({ stations: [{ call: 'K1A', grid, snr: -5, presence: 'active' }] })
    expect(m.main().clears, 'CONTROL: it redrew').toBeGreaterThanOrEqual(draws + 3)
    expect(m.kept().map((k) => k.clears)).toEqual(first)
    await m.wheel()
    expect(m.kept().map((k) => k.clears)).toEqual(first.map((n) => n + 1))
  })

  it('as the night moves on the lines are cut again, and neither they nor the base map are drawn again', async () => {
    const m = await map()
    const [base, cut] = m.kept()
    const [lines, path] = [m.of(cut.c), opsOf.get(cut.c)!.ops[1].path]
    await act(async () => void vi.advanceTimersByTime(40 * 60_000))
    const [base2, cut2] = m.kept()
    expect(opsOf.get(cut.c)!.ops[1].path, 'the night of 40 minutes later').not.toBe(path)
    expect([base2.clears, m.of(cut.c).clears]).toEqual([base.clears, lines.clears])
    expect(cut2.clears).toBeGreaterThan(cut.clears)
  })

  it('fainter with the day/night layer’s strength', async () => {
    const m = await map({ opacity: { daynight: 0.5 } })
    expect(m.main().ops.filter((o) => o.k === 'drawImage').map((o) => o.alpha)).toEqual([1, 0.5 * NIGHT_LINES])
  })

  it('a light map, a map with the day/night layer off and one with neither coasts nor states are laid from one picture, as ever', async () => {
    for (const over of [{ theme: 'light' as const }, { on: ['coast', 'states'] }, { on: ['daynight'] }]) {
      const m = await map(over)
      expect(m.main().ops.filter((o) => o.k === 'drawImage'), JSON.stringify(over)).toHaveLength(1)
      const shaded = m.main().ops.filter((o) => o.k === 'fill' && (o.ink === NIGHT_INK || o.ink === 'rgb(0, 0, 0)')).length
      expect(shaded, 'CONTROL: shaded, or not').toBe(over.on?.includes('coast') ? 0 : CAPS)
      cleanup()
    }
  })

  it('a satellite keeps its mark and its name clear of them', async () => {
    feeds.sats = { passes: [], birds: [{ name: 'ISS', norad: 25544, lat: 51, lon: 10, altKm: 420, footprintKm: 2200, amateur: true, status: 'alive', classes: ['fm'], track: [] }] }
    const m = await map({ on: ['daynight', 'coast', 'states', 'sats'] })
    const last = m.main().ops.filter((o) => o.k === 'drawImage').pop()!
    expect(last.alpha).toBe(NIGHT_LINES)
    const [mark, name] = last.holes
    expect(last.holes).toHaveLength(2)
    expect(mark[2]).toBeGreaterThanOrEqual(11)
    // The name stands right of the mark, on its line.
    expect(name[0]).toBeGreaterThan(mark[0])
    expect(name[0]).toBeLessThan(mark[0] + 20)
    expect(name[1]).toBeLessThan(mark[1])
    expect(name[1] + name[3]).toBeGreaterThan(mark[1])
  })
})
