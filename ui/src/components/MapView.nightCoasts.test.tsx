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

/** What a canvas took since it was last cleared. `mode`: how it was laid on, `clips`: how many clips held then, `shapes` the
 *  circles and boxes of its path and `rule` what a fill was told to do where they overlap. */
type Op = { k: string; mode: string; ink: string; alpha: number; src?: HTMLCanvasElement; clips: number; shapes: number[][]; rule: unknown; path: string }
const opsOf = new Map<HTMLCanvasElement, { ops: Op[]; clears: number; clips: number }>()
function recorder(canvas: HTMLCanvasElement) {
  const log = { ops: [] as Op[], clears: 0, clips: 0 }
  opsOf.set(canvas, log)
  const t: Record<string | symbol, unknown> = { globalAlpha: 1 }
  let arcs: number[][] = []
  let path: string[] = []
  let state = { clips: 0 }
  const stack: [typeof state, unknown][] = []
  return new Proxy(t, {
    get: (_, k) => {
      if (k in t) return t[k]
      if (k === 'canvas') return canvas
      return (...a: unknown[]) => {
        if (k === 'clearRect') {
          log.ops = []
          log.clips = 0
          log.clears++
        }
        if (k === 'beginPath') arcs = path = []
        if (k === 'moveTo' || k === 'lineTo') path = [...path, `${Number(a[0]).toFixed(1)},${Number(a[1]).toFixed(1)}`]
        if (k === 'arc') arcs.push(a as number[])
        if (k === 'rect' && (a[0] || a[1])) arcs.push(a as number[])
        if (k === 'save') stack.push([state, t.globalAlpha])
        if (k === 'restore') [state, t.globalAlpha] = stack.pop()!
        if (k === 'clip') state = { clips: state.clips + 1 }
        if (k === 'clip') log.clips++
        if (k === 'fill' || k === 'stroke' || k === 'drawImage')
          log.ops.push({ k, mode: String(t.globalCompositeOperation ?? 'source-over'), ink: String(k === 'fill' ? t.fillStyle : t.strokeStyle), alpha: Number(t.globalAlpha), src: k === 'drawImage' ? (a[0] as HTMLCanvasElement) : undefined, clips: state.clips, shapes: arcs, rule: k === 'fill' ? a[0] : undefined, path: path.join(' ') })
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
      expect(ops[laid[0]]).toMatchObject({ alpha: NIGHT_LINES, clips: 0 })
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

  it('a light style gives the picture back, and a dark one after it makes its own', async () => {
    const m = await map()
    const [, cut] = m.kept()
    await m.again({ theme: 'light' })
    expect(m.kept(), 'CONTROL: a light map').toHaveLength(1)
    await m.again({ theme: 'dark' })
    expect(m.kept()).toHaveLength(2)
    expect(m.kept()[1].c).not.toBe(cut.c)
  })
})

describe('the satellites’ marks and names stay clear of them', () => {
  const S = NOW / 1000
  /** `n` birds round the world, or all at one place; each goes 2° east a minute. */
  const birds = (n: number, together = false) => ({
    passes: [],
    birds: Array.from({ length: n }, (_, i) => {
      const [lat, lon] = together ? [51, 10] : [((i * 37) % 120) - 60, ((i * 71) % 340) - 170]
      return { name: `SAT-${i}`, norad: 30000 + i, lat, lon, altKm: 420, footprintKm: 2200, amateur: true, status: 'alive', classes: ['fm'], track: [-1, 0, 1].map((k) => [S + 60 * k, lat, lon + 2 * k]) }
    }),
  })
  const withSats = async (sats: object) => {
    feeds.sats = sats
    const m = await map({ on: ['daynight', 'coast', 'states', 'sats'] })
    const laid = () => m.main().ops.filter((o) => o.k === 'drawImage').pop()!
    return { ...m, laid, cut: () => opsOf.get(laid().src!)! }
  }

  it('a mark and its name are taken out of the picture that is laid', async () => {
    const m = await withSats(birds(1))
    expect(m.laid()).toMatchObject({ alpha: NIGHT_LINES, clips: 0 })
    expect(m.cut().ops.map((o) => [o.k, o.mode, o.alpha])).toEqual([['drawImage', 'source-over', 1], ['fill', 'destination-in', 1], ['fill', 'destination-out', 1]])
    const [mark, name, ...more] = m.cut().ops[2].shapes
    expect(more).toEqual([])
    expect(mark[2]).toBeGreaterThanOrEqual(11)
    // The name stands right of the mark, on its line.
    expect(name[0]).toBeGreaterThan(mark[0])
    expect(name[0]).toBeLessThan(mark[0] + 20)
    expect(name[1]).toBeLessThan(mark[1])
    expect(name[1] + name[3]).toBeGreaterThan(mark[1])
  })

  it('marks and names that overlap stay cut out where they do', async () => {
    const m = await withSats(birds(3, true))
    const out = m.cut().ops.filter((o) => o.mode === 'destination-out')
    expect(out).toHaveLength(1)
    expect(out[0].shapes).toHaveLength(6)
    // In one fill, two shapes add up only if they turn the same way: every circle as it comes, every box right and down.
    expect(out[0].rule).not.toBe('evenodd')
    for (const s of out[0].shapes) expect(s.length === 4 ? s[2] > 0 && s[3] > 0 : s.length === 5 || !s[5], JSON.stringify(s)).toBe(true)
  })

  it('the work on whole pictures is the same for 3 satellites and for 300', async () => {
    const work = async (n: number) => {
      const m = await withSats(birds(n))
      const [main, cut] = [m.main(), m.cut()]
      const got = { clips: main.clips, laid: main.ops.filter((o) => o.k === 'drawImage').length, cut: cut.ops.length + cut.clips }
      expect(cut.ops[2]?.shapes.length ?? 2 * n, 'CONTROL: every mark and name').toBe(2 * n)
      cleanup()
      return got
    }
    expect(await work(300)).toEqual(await work(3))
  })

  it('redraws within a second, as under a moving pointer, do not make the picture again; the birds’ next second does', async () => {
    const m = await withSats(birds(40))
    const [clears, draws, lines] = [m.cut().clears, m.main().clears, m.of(m.laid().src!).clears]
    for (const ms of [200, 400, 600, 800]) {
      vi.setSystemTime(NOW + ms)
      await m.again({ stations: [{ call: 'K1A', grid: `EM${ms / 10}`, snr: -5, presence: 'active' }] })
    }
    expect(m.main().clears, 'CONTROL: it redrew').toBeGreaterThanOrEqual(draws + 4)
    expect(m.cut().clears).toBe(clears)
    const [before] = m.cut().ops[2].shapes
    vi.setSystemTime(NOW + 1_100)
    await m.again({ stations: [] })
    expect(m.cut().clears).toBe(clears + 1)
    expect(m.cut().ops[2].shapes[0][0], 'it moved on').toBeGreaterThan(before[0])
    expect(m.of(m.laid().src!).clears).toBe(lines)
  })
})
