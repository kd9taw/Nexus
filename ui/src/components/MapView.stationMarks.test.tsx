// @vitest-environment jsdom
//
// THE STATIONS' MARKS ON THE FLAT MAPS, as the real MapView draws them: each canvas keeps what was drawn on it since it
// was last cleared, and the tests read the discs, rings and words off that. A QUIET map keeps its full-size marks; a
// crowded one fits each to its own grid square, until zooming in gives the square room again. The rules themselves are
// pure (features/mapMarks); whether the coasts show between the marks is a picture's to say.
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

import { MapView, invalidateCssVarCache } from './MapView'
import { needColor } from '../features/mapMarks'
import { DEFAULT_LAYERS } from '../features/mapLayerTable'
import type { MapSpot, NeedTag, PropagationSnapshot, Station } from '../types'

vi.setConfig({ testTimeout: 15_000 })

class RO {
  observe() {}
  unobserve() {}
  disconnect() {}
}

/** The inks the map reads, each told from every other. */
const INK = { '--snr-strong': '#00ff01', '--snr-marginal': '#ffff02', '--snr-weak': '#ff0003', '--text-faint': '#555504', '--text-dim': '#aaaa05', '--accent': '#0000f6', '--text': '#fffff7' }

type Circle = { x: number; y: number; r: number; ink: string; alpha: number; n: number }
type Word = { text: string; x: number; y: number; ink: string; n: number }
interface Drawn {
  discs: Circle[]
  rings: Circle[]
  words: Word[]
}
const drawn = new WeakMap<HTMLCanvasElement, Drawn>()
/** A letter is 6 px wide here. */
const LETTER = 6
function recorder(canvas: HTMLCanvasElement) {
  const empty = (): Drawn => ({ discs: [], rings: [], words: [] })
  drawn.set(canvas, empty())
  const t: Record<string | symbol, unknown> = { globalAlpha: 1 }
  let arc: { x: number; y: number; r: number } | null = null
  let n = 0
  return new Proxy(t, {
    get: (_, k) => {
      if (k in t) return t[k]
      if (k === 'canvas') return canvas
      return (...a: number[]) => {
        const d = drawn.get(canvas)!
        if (k === 'clearRect') drawn.set(canvas, empty())
        if (k === 'beginPath') arc = null
        if (k === 'arc') arc = { x: a[0], y: a[1], r: a[2] }
        if (arc && (k === 'fill' || k === 'stroke')) (k === 'fill' ? d.discs : d.rings).push({ ...arc, ink: String(k === 'fill' ? t.fillStyle : t.strokeStyle), alpha: Number(t.globalAlpha), n: n++ })
        if (k === 'fillText') d.words.push({ text: String(a[0]), x: a[1], y: a[2], ink: String(t.fillStyle), n: n++ })
        if (k === 'measureText') return { width: LETTER * String(a[0]).length }
        return { addColorStop() {} }
      }
    },
  })
}

// A map 1000 x 560 draws its marks at scale 1; on the Globe a degree at its middle is then about 5 px.
const W = 1000
const H = 560
beforeEach(() => {
  localStorage.clear()
  const off = Object.fromEntries(Object.keys(DEFAULT_LAYERS).map((k) => [k, { visible: k === 'stations' || k === 'liveSpots' }]))
  localStorage.setItem('nexus.connect.intents', JSON.stringify({ dx: { layers: off } }))
  ;(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = RO
  for (const [k, v] of Object.entries(INK)) document.documentElement.style.setProperty(k, v)
  invalidateCssVarCache()
  const ctxs = new WeakMap<HTMLCanvasElement, unknown>()
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
    if (!ctxs.has(this)) ctxs.set(this, recorder(this))
    return ctxs.get(this) as RenderingContext
  })
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(W)
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(H)
})
afterEach(async () => {
  await act(async () => {})
  cleanup()
  vi.restoreAllMocks()
  document.documentElement.removeAttribute('style')
  invalidateCssVarCache()
})

const at = (call: string, grid: string, over: Partial<Station> = {}): Station =>
  ({ call, grid, snr: -10, lastHeardSlot: 1, heardCount: 2, presence: 'active', worked: false, ...over }) as unknown as Station
/** The grid square at a place. */
const square = (lat: number, lon: number) =>
  String.fromCharCode(65 + Math.floor((lon + 180) / 20), 65 + Math.floor((lat + 90) / 10)) + Math.floor(((lon + 180) % 20) / 2) + Math.floor((lat + 90) % 10)
/** `n` stations round the operator (EN52), one to a square, in the three strengths. */
const round = (n: number): Station[] =>
  Array.from({ length: n }, (_, i) => at(`K${i}`, square(32.5 + (i % 21), -119 + 2 * Math.floor(i / 21)), { snr: [-10, -20, -30][i % 3] })).filter((s) => s.grid !== 'EN52')

async function map(stations: Station[], { needs = {}, ...over }: { needs?: Record<string, NeedTag> } & Partial<Parameters<typeof MapView>[0]> = {}) {
  const picked = vi.fn()
  let r!: ReturnType<typeof render>
  await act(async () => {
    r = render(
      <MapView myGrid="EN52" myCall="" theme={'dark' as never} stations={stations} prop={null} selectedCall={null} onSelectCall={picked} needByCall={new Map(Object.entries(needs))} intent="dx" projection="globe" {...over} />,
    )
  })
  const canvas = r.container.querySelector('.map-canvas-wrap > canvas') as HTMLCanvasElement
  const point = (x: number, y: number) => ({ clientX: x, clientY: y, pointerId: 1, button: 0 })
  return {
    r,
    picked,
    now: () => drawn.get(canvas)!,
    zoomIn: (steps: number) =>
      act(async () => {
        for (let i = 0; i < steps; i++) fireEvent.wheel(canvas, { deltaY: -100 })
      }),
    click: (x: number, y: number) =>
      act(async () => {
        canvas.setPointerCapture = () => {}
        fireEvent.pointerDown(canvas, point(x, y))
        fireEvent.pointerUp(canvas, point(x, y))
      }),
    hover: (x: number, y: number) => act(async () => void fireEvent.pointerMove(canvas, point(x, y))),
    card: () => r.container.querySelector('.map-hover')?.textContent ?? '',
  }
}
const SIGNAL = [INK['--snr-strong'], INK['--snr-marginal'], INK['--snr-weak']]
/** What a station neither needed nor worked is filled with. */
const PLAIN = [...SIGNAL]
const sizes = (c: Circle[], inks = PLAIN) => [...new Set(c.filter((d) => inks.includes(d.ink)).map((d) => +d.r.toFixed(3)))].sort()
/** A degree on screen, off the marks themselves: two squares one above the other at the middle of the map. */
const degree = (d: Drawn) => {
  const mid = d.discs.filter((c) => PLAIN.includes(c.ink)).sort((a, b) => Math.hypot(a.x - W / 2, a.y - H / 2) - Math.hypot(b.x - W / 2, b.y - H / 2))
  return Math.min(...mid.slice(1, 9).map((c) => Math.hypot(c.x - mid[0].x, c.y - mid[0].y)))
}

describe('a crowded map fits each mark to its grid square', () => {
  const needs: Record<string, NeedTag> = { K30: 'NewBand', K31: 'NewEntity', K32: 'NewMode' }
  const ofNeed = (d: Drawn, tag: NeedTag) => d.discs.filter((c) => c.ink === needColor(tag))

  it('a quiet map draws every mark at its full size', async () => {
    const d = (await map(round(70), { needs })).now()
    expect(sizes(d.discs)).toEqual([3, 4, 5])
    expect([ofNeed(d, 'NewBand')[0].r, ofNeed(d, 'NewEntity')[0].r, ofNeed(d, 'NewMode')[0].r]).toEqual([7.5, 6.5, 5.5])
    // Its need ring 2.5 px off it, its call 4 px.
    const one = ofNeed(d, 'NewBand')[0]
    expect(d.rings.filter((c) => c.ink === needColor('NewBand') && c.x === one.x).map((c) => c.r)).toEqual([10])
    expect(d.words.find((w) => w.text === 'K30')).toMatchObject({ x: one.x + 11.5, y: one.y })
  })

  it('at 450 marks none is wider than its square, a needed one never under 2.8 px and ringed', async () => {
    const d = (await map(round(450), { needs })).now()
    const deg = degree(d)
    expect(deg, 'CONTROL: a square is smaller than a mark at its full size').toBeLessThan(6)
    const seen = sizes(d.discs)
    expect(seen).toHaveLength(3) // still three sizes, still in the signal's order
    expect(2 * seen[2]).toBeLessThanOrEqual(deg)
    for (const tag of Object.values(needs)) {
      const [one] = ofNeed(d, tag)
      expect(one.r, tag).toBeGreaterThanOrEqual(2.8)
      expect(2 * one.r, tag).toBeLessThanOrEqual(Math.max(5.6, deg))
      expect(d.rings.some((c) => c.ink === needColor(tag) && c.x === one.x && c.r > one.r), `${tag} has no ring`).toBe(true)
    }
  })

  it('close up, where a square has room, every mark is back at its full size', async () => {
    const m = await map(round(450), { needs })
    await m.zoomIn(11)
    const d = m.now()
    expect(degree(d)).toBeGreaterThan(20)
    const shown = d.discs.filter((c) => c.x > 0 && c.x < W && c.y > 0 && c.y < H && SIGNAL.includes(c.ink))
    expect(shown.length, 'CONTROL: still a crowd').toBeGreaterThan(80)
    expect(sizes(d.discs)).toEqual([3, 4, 5])
    expect(ofNeed(d, 'NewBand')[0].r).toBe(7.5)
  })

  it('the spots shrink with the stations, and with them the ring of one that heard you', async () => {
    const spot = (call: string, lon: number, heardMe: boolean) => ({ call, lat: 20.5, lon, band: '20m', heardMe, ageSecs: 60, approx: false, freqMhz: 14.074, mode: 'FT8', entity: 'X' }) as unknown as MapSpot
    const prop = { source: 'live', asOf: 1, spots: [spot('XE1A', -99, false), spot('XE1B', -91, true)], openings: [], dxpeditions: { workableNow: [] } } as unknown as PropagationSnapshot
    const south = (d: Drawn) => d.discs.concat(d.rings).filter((c) => c.y > H / 2 + 90 && c.r > 0).map((c) => +c.r.toFixed(2))
    const quiet = south((await map([], { prop })).now())
    cleanup()
    const crowd = south((await map(round(450), { prop })).now())
    expect(Math.max(...quiet)).toBe(4.5)
    expect(crowd).toHaveLength(quiet.length)
    expect(Math.max(...crowd)).toBeLessThan(2.8)
  })

  it('a small mark is as easy to click as a large one', async () => {
    // A station away from the crowd, clicked 9 px off its middle.
    const m = await map([...round(450), at('XE1ZZ', 'EK09')])
    const lone = m.now().discs.filter((c) => PLAIN.includes(c.ink)).sort((a, b) => b.y - a.y)[0]
    expect(lone.r).toBeLessThan(5)
    await m.click(lone.x + 9, lone.y)
    expect(m.picked).toHaveBeenCalledWith('XE1ZZ')
  })
})
