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

import { MARKER_HALO, MapView, invalidateCssVarCache } from './MapView'
import { bandColor } from '../bandColors'
import { HEARD_ON_LIGHT, needColor } from '../features/mapMarks'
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

type Circle = { x: number; y: number; r: number; ink: string; alpha: number; n: number; lw: number }
type Word = { text: string; x: number; y: number; ink: string; halo: string; n: number }
type Plate = { x0: number; y0: number; x1: number; y1: number; ink: string; alpha: number; n: number }
interface Drawn {
  discs: Circle[]
  rings: Circle[]
  words: Word[]
  plates: Plate[]
}
const drawn = new WeakMap<HTMLCanvasElement, Drawn>()
/** A letter is 6 px wide here. */
const LETTER = 6
function recorder(canvas: HTMLCanvasElement) {
  const empty = (): Drawn => ({ discs: [], rings: [], words: [], plates: [] })
  drawn.set(canvas, empty())
  const t: Record<string | symbol, unknown> = { globalAlpha: 1 }
  let arc: { x: number; y: number; r: number } | null = null
  let rect: number[] | null = null
  let n = 0
  return new Proxy(t, {
    get: (_, k) => {
      if (k in t) return t[k]
      if (k === 'canvas') return canvas
      return (...a: number[]) => {
        const d = drawn.get(canvas)!
        if (k === 'clearRect') drawn.set(canvas, empty())
        if (k === 'beginPath') arc = rect = null
        if (k === 'arc') arc = { x: a[0], y: a[1], r: a[2] }
        if (arc && (k === 'fill' || k === 'stroke')) (k === 'fill' ? d.discs : d.rings).push({ ...arc, ink: String(k === 'fill' ? t.fillStyle : t.strokeStyle), alpha: Number(t.globalAlpha), n: n++, lw: Number(t.lineWidth) })
        if (k === 'roundRect') rect = a
        if (rect && k === 'fill') d.plates.push({ x0: rect[0], y0: rect[1], x1: rect[0] + rect[2], y1: rect[1] + rect[3], ink: String(t.fillStyle), alpha: Number(t.globalAlpha), n: n++ })
        if (k === 'fillText') d.words.push({ text: String(a[0]), x: a[1], y: a[2], ink: String(t.fillStyle), halo: String(t.strokeStyle), n: n++ })
        if (k === 'measureText') return { width: LETTER * String(a[0]).length }
        return { addColorStop() {} }
      }
    },
  })
}

// A map 1000 x 560 draws its marks at scale 1; on the Globe a degree at its middle is then about 5 px.
const W = 1000
const H = 560
/** A degree at the Globe's middle at its opening view, px. */
const DEGREE = 4.5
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
/** What a station neither needed nor worked is filled with, by signal and by need. */
const PLAIN = [...SIGNAL, INK['--text-dim']]
const sizes = (c: Circle[], inks = PLAIN) => [...new Set(c.filter((d) => inks.includes(d.ink)).map((d) => +d.r.toFixed(3)))].sort()
/** A degree on screen, off the marks themselves: two squares one above the other at the middle of the map. */
const degree = (d: Drawn) => {
  const mid = d.discs.filter((c) => PLAIN.includes(c.ink)).sort((a, b) => Math.hypot(a.x - W / 2, a.y - H / 2) - Math.hypot(b.x - W / 2, b.y - H / 2))
  return Math.min(...mid.slice(1, 9).map((c) => Math.hypot(c.x - mid[0].x, c.y - mid[0].y)))
}

/** The same at the Globe's middle after `steps` of zooming in: a step is 1.15. */
const degreeAfter = (steps: number) => DEGREE * 1.15 ** steps

describe('a crowded map fits each mark to its grid square', () => {
  const needs: Record<string, NeedTag> = { K30: 'NewBand', K4: 'NewEntity', K59: 'NewMode' }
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
    expect(deg).toBeCloseTo(DEGREE, 1)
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
    const shown = d.discs.filter((c) => c.x > 0 && c.x < W && c.y > 0 && c.y < H && PLAIN.includes(c.ink))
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

describe('a needed station’s call is written only where there is room, the strongest need first', () => {
  /** Every seventh of the crowd is needed, in turn for each reason. */
  const TAGS: NeedTag[] = ['NewBand', 'NewMode', 'NewEntity', 'NewZone', 'Confirm', 'NewIota']
  const MANY = Object.fromEntries(round(450).filter((_, i) => i % 7 === 0).map((s, i) => [s.call, TAGS[i % TAGS.length]]))
  /** The need rings: the rings round a mark, not the one inside a "confirm". */
  const needRings = (d: Drawn) => d.rings.filter((c) => TAGS.some((t) => needColor(t) === c.ink) && d.discs.some((o) => o.x === c.x && o.y === c.y && o.r < c.r))
  const calls = (d: Drawn) => d.words.filter((w) => /^(K|XE)\d/.test(w.text))
  /** The room a call takes: its letters, 12 px high. */
  const room = (w: Word) => ({ x0: w.x, x1: w.x + LETTER * w.text.length, y0: w.y - 6, y1: w.y + 6 })
  const clash = (a: Word, b: Word) => ((p, q) => p.x0 < q.x1 && q.x0 < p.x1 && p.y0 < q.y1 && q.y0 < p.y1)(room(a), room(b))

  it('in a crowd no two calls lie on each other, every needed station keeps its ring, and zooming in writes more of them', async () => {
    const m = await map(round(450), { needs: MANY })
    const far = calls(m.now())
    expect(far.length).toBeGreaterThan(5)
    expect(far.length, 'CONTROL: there was not room for all').toBeLessThan(Object.keys(MANY).length)
    expect(far.flatMap((a, i) => far.slice(i + 1).filter((b) => clash(a, b)).map((b) => `${a.text} on ${b.text}`))).toEqual([])
    const ringed = needRings(m.now()).length
    expect(ringed).toBe(Object.keys(MANY).length)
    await m.zoomIn(8)
    const near = calls(m.now()).filter((w) => w.x > 0 && w.x < W && w.y > 0 && w.y < H).length
    const inView = needRings(m.now()).filter((c) => c.x > 0 && c.x < W && c.y > 0 && c.y < H).length
    expect(near / inView).toBeGreaterThan(far.length / ringed)
  })

  it('of two that collide the stronger need is written, in whichever order they were heard', async () => {
    const pair = [at('K1WEAK', 'EN43'), at('K1STRONG', 'EN42')]
    const needs: Record<string, NeedTag> = { K1WEAK: 'NewMode', K1STRONG: 'NewEntity' }
    for (const heard of [pair, [...pair].reverse()]) {
      expect(calls((await map(heard, { needs })).now()).map((w) => w.text)).toEqual(['K1STRONG'])
      cleanup()
    }
  })

  it('the selected station’s call is always written, needed or not, by need and by signal', async () => {
    const pair = [at('K1SEL', 'EN43'), at('K1STRONG', 'EN42')]
    const m = await map(pair, { needs: { K1STRONG: 'NewEntity' }, selectedCall: 'K1SEL' })
    expect(calls(m.now()).map((w) => [w.text, w.ink])).toEqual([['K1SEL', INK['--accent']]])
    await act(async () => void fireEvent.click(m.r.getByRole('button', { name: 'Signal' })))
    expect(calls(m.now()).map((w) => [w.text, w.ink])).toEqual([['K1SEL', INK['--accent']]])
  })

  it('in a crowd each stands on a plate in its halo’s ink, over every mark; a quiet map has no plates', async () => {
    const d = (await map(round(450), { needs: MANY })).now()
    const last = Math.max(...d.discs.filter((c) => PLAIN.includes(c.ink)).map((c) => c.n))
    for (const w of calls(d)) {
      const plate = d.plates.find((p) => p.x0 <= w.x && p.x1 >= w.x + LETTER * w.text.length && p.y0 <= w.y - 5 && p.y1 >= w.y + 5)
      expect(plate, `${w.text} has no plate`).toBeDefined()
      expect(plate!.ink).toBe(w.halo)
      expect(plate!.n).toBeLessThan(w.n)
      expect(plate!.n).toBeGreaterThan(last)
      expect(plate!.alpha).toBeGreaterThan(0.3)
    }
    cleanup()
    const quiet = (await map(round(60), { needs: { K30: 'NewBand' } })).now()
    expect(calls(quiet).map((w) => w.text)).toEqual(['K30'])
    const k30 = calls(quiet)[0]
    expect(quiet.plates.filter((p) => p.x0 <= k30.x && p.x1 > k30.x && p.y0 <= k30.y && p.y1 >= k30.y)).toEqual([])
  })
})

describe('stations that share one point (every station of a square stands on its middle)', () => {
  /** What stands on one point, in the order heard: a plain one, a worked one and two needed, the strongest neither first nor last. */
  const SHARED = [at('K1PLAIN', 'EM48'), at('K1MODE', 'EM48'), at('K1ATNO', 'EM48'), at('K1WKD', 'EM48', { worked: true }), at('K1HRD', 'EM48')]
  const needs: Record<string, NeedTag> = { K1ATNO: 'NewEntity', K1MODE: 'NewMode' }
  const orders = { 'as heard': SHARED, 'the other way round': [...SHARED].reverse() }
  const point = (d: Drawn) => d.discs.find((c) => c.ink === needColor('NewEntity'))!

  for (const [name, stations] of Object.entries(orders)) {
    it(`the strongest need is drawn last, and is the one a click and a hover take (${name})`, async () => {
      const m = await map(stations, { needs })
      const p = point(m.now())
      const here = m.now().discs.filter((c) => Math.hypot(c.x - p.x, c.y - p.y) < 1).sort((a, b) => a.n - b.n)
      expect(here.map((c) => c.ink)).toEqual([INK['--text-faint'], ...here.slice(1, -2).map(() => INK['--text-dim']), needColor('NewMode'), needColor('NewEntity')])
      await m.hover(p.x + 1, p.y)
      expect(m.card()).toContain('K1ATNO')
      await m.click(p.x + 1, p.y)
      expect(m.picked.mock.lastCall).toEqual(['K1ATNO'])
    })
  }

  it('a station whose need has no color on the map never lies over a new DXCC there, nor takes its click', async () => {
    for (const tag of ['Wanted', 'NewState', 'NewGrid', 'NewPark'] as const) {
      const m = await map([at('K1ATNO', 'EM48'), at('K1PALE', 'EM48')], { needs: { K1ATNO: 'NewEntity', K1PALE: tag } })
      const p = point(m.now())
      const here = m.now().discs.filter((c) => Math.hypot(c.x - p.x, c.y - p.y) < 1).sort((a, b) => a.n - b.n)
      expect(here.map((c) => c.ink), tag).toEqual([INK['--text-dim'], needColor('NewEntity')])
      await m.click(p.x, p.y)
      expect(m.picked.mock.lastCall, tag).toEqual(['K1ATNO'])
      cleanup()
    }
  })

  it('with nothing needed there, the one a click takes is still the one drawn last', async () => {
    for (const snrs of [[-10, -20, -30], [-30, -20, -10]]) {
      const m = await map(snrs.map((snr, i) => at(`K${i}`, 'EM48', { snr })))
      const top = m.now().discs.filter((c) => PLAIN.includes(c.ink)).sort((a, b) => b.n - a.n)[0]
      await m.click(top.x, top.y)
      const call = m.picked.mock.lastCall![0] as string
      expect({ 5: -10, 4: -20, 3: -30 }[top.r]).toBe(snrs[Number(call.slice(1))])
      cleanup()
    }
  })

  it('a click nearer to another point still takes that one, needed or not', async () => {
    const m = await map([at('K1ATNO', 'EM48'), at('K1PLAIN', 'EM47')], { needs })
    const plain = m.now().discs.find((c) => PLAIN.includes(c.ink))!
    await m.click(plain.x, plain.y + 1)
    expect(m.picked.mock.lastCall).toEqual(['K1PLAIN'])
  })

  const numbers = (d: Drawn) => d.words.filter((w) => /^\d+$/.test(w.text))
  it('a point with three or more says how many once a square is 12 px, and not before', async () => {
    const m = await map([...SHARED, at('K2A', 'EN61'), at('K2B', 'EN61')], { needs })
    expect(numbers(m.now())).toEqual([])
    await m.zoomIn(5)
    expect(degreeAfter(5), 'CONTROL: a square is still under 12 px').toBeLessThan(12)
    expect(numbers(m.now())).toEqual([])
    await m.zoomIn(3)
    expect(degreeAfter(8)).toBeGreaterThan(12)
    expect(numbers(m.now()).map((w) => w.text)).toEqual(['5'])
  })

  it('a number never lies on a call nor on another number', async () => {
    // Four to a square, and every fifth square needed.
    const squares = round(200)
    const crowd = squares.flatMap((s, i) => [s, ...[1, 2, 3].map((k) => at(`${s.call}X${k}`, s.grid!, { snr: -10 - 10 * ((i + k) % 3) }))])
    const m = await map(crowd, { needs: Object.fromEntries(squares.filter((_, i) => i % 5 === 0).map((s, i) => [s.call, (['NewBand', 'NewEntity', 'NewMode'] as const)[i % 3]])) })
    await m.zoomIn(9)
    const inView = (w: Word) => w.x > 0 && w.x < W && w.y > 0 && w.y < H
    const words = m.now().words.filter((w) => inView(w) && /^K?\d+$/.test(w.text))
    expect(words.filter((w) => w.text === '4').length).toBeGreaterThan(20)
    expect(words.filter((w) => w.text !== '4').length).toBeGreaterThan(5)
    const box = (w: Word) => ({ x0: w.x, x1: w.x + LETTER * w.text.length, y0: w.y - 4, y1: w.y + 4 })
    const on = words.flatMap((a, i) => words.slice(i + 1).filter((b) => ((p, q) => p.x0 < q.x1 && q.x0 < p.x1 && p.y0 < q.y1 && q.y0 < p.y1)(box(a), box(b))).map((b) => `${a.text} on ${b.text}`))
    expect(on).toEqual([])
  })
})

describe('live spots that share one point (spots without a grid all stand on the middle of their country)', () => {
  it('a hover and a double click take the one drawn on top, in whichever order they came', async () => {
    const spot = (call: string, band: string, freqMhz: number) => ({ call, lat: 20.5, lon: -99, band, heardMe: false, ageSecs: 60, approx: true, freqMhz, mode: 'CW', entity: 'Mexico' }) as unknown as MapSpot
    const pair = [spot('XE1A', '40m', 7.01), spot('XE1B', '20m', 14.01)]
    for (const spots of [pair, [...pair].reverse()]) {
      const work = vi.fn()
      const m = await map([], { prop: { source: 'live', asOf: 1, spots, openings: [], dxpeditions: { workableNow: [] } } as unknown as PropagationSnapshot, onWorkSpot: work })
      const here = m.now().discs.filter((c) => spots.some((s) => bandColor(s.band) === c.ink)).sort((a, b) => a.n - b.n)
      expect(here).toHaveLength(2)
      const top = spots.find((s) => bandColor(s.band) === here[1].ink)!
      await m.hover(here[1].x, here[1].y)
      expect(m.card()).toContain(top.call)
      const canvas = m.r.container.querySelector('.map-canvas-wrap > canvas') as HTMLCanvasElement
      await act(async () => void fireEvent.doubleClick(canvas, { clientX: here[1].x, clientY: here[1].y }))
      expect(work.mock.lastCall?.[0]).toMatchObject({ call: top.call, freqMhz: top.freqMhz })
      cleanup()
    }
  })
})

describe('"confirm" is gray, as heard and worked are: its shape tells it', () => {
  const trio = (snr: number) => [at('K1CONF', 'EM48', { snr }), at('K1HRD', 'EN61', { snr }), at('K1WKD', 'EM59', { snr, worked: true })]
  const needs: Record<string, NeedTag> = { K1CONF: 'Confirm' }
  /** Each mark without its hue: how large its disc is, and whether a dark middle stands in a ring of another ink inside it. */
  const shapes = (d: Drawn) =>
    d.discs.filter((c) => c.alpha > 0 && [...PLAIN, INK['--text-faint'], MARKER_HALO, needColor('Confirm')].includes(c.ink) && Math.hypot(c.x - W / 2, c.y - H / 2) > 8)
      .map((c) => ({ r: c.r, open: c.ink === MARKER_HALO && d.rings.some((o) => o.x === c.x && o.y === c.y && o.ink !== MARKER_HALO && o.r < c.r) }))

  it('an open ring as large as it was filled, at every strength, and no other mark is open', async () => {
    for (const [snr, r] of [[-10, 7.5], [-20, 6.5], [-30, 5.5]]) {
      const d = (await map(trio(snr), { needs })).now()
      expect(shapes(d).filter((s) => s.open)).toEqual([{ r, open: true }])
      expect(shapes(d).filter((s) => !s.open)).toHaveLength(2)
      // The ring inside it and the need ring round it, both in its own gray; nothing of it is filled with that gray.
      const ink = needColor('Confirm')!
      expect(d.discs.filter((c) => c.ink === ink)).toEqual([])
      expect(d.rings.filter((c) => c.ink === ink).map((c) => c.r > r)).toEqual([false, true])
      cleanup()
    }
  })

  it('in a crowd too, and with the station selected', async () => {
    const d = (await map([...round(450), at('K1CONF', 'EK09')], { needs, selectedCall: 'K1CONF' })).now()
    expect(shapes(d).filter((s) => s.open).map((s) => s.r)).toEqual([2.8])
  })

  it('by signal it is filled, in its signal’s color, as every station is', async () => {
    const m = await map(trio(-10), { needs })
    await act(async () => void fireEvent.click(m.r.getByRole('button', { name: 'Signal' })))
    expect(shapes(m.now())).toEqual([5, 5, 5].map((r) => ({ r, open: false })))
  })
})

describe('by need, a station neither needed nor worked is one pale ink, "heard"', () => {
  const ALL = [at('K1A', 'EM48', { snr: -5 }), at('K1B', 'EN61', { snr: -15 }), at('K1C', 'EM59', { snr: -25 }), at('K1D', 'EN31', { worked: true }), at('K1E', 'EM29')]
  const needs: Record<string, NeedTag> = { K1E: 'NewBand' }
  const inks = (d: Drawn) => d.discs.filter((c) => [...PLAIN, INK['--text-faint'], needColor('NewBand')].includes(c.ink) && Math.hypot(c.x - W / 2, c.y - H / 2) > 8).map((c) => [c.ink, c.r, c.alpha])

  it('at every signal, its size still the signal; the needed and the worked as they were', async () => {
    const pale = INK['--text-dim']
    expect(inks((await map(ALL, { needs })).now()).sort()).toEqual([[INK['--text-faint'], 5, 0.5], [pale, 3, 1], [pale, 4, 1], [pale, 5, 1], [needColor('NewBand'), 7.5, 1]].sort())
  })

  it('by signal nothing changes: every station in its signal’s color, needed and worked too', async () => {
    const m = await map(ALL, { needs })
    await act(async () => void fireEvent.click(m.r.getByRole('button', { name: 'Signal' })))
    const [strong, marginal, weak] = SIGNAL
    expect(inks(m.now()).sort()).toEqual([[strong, 5, 1], [strong, 5, 1], [strong, 5, 1], [marginal, 4, 1], [weak, 3, 1]].sort())
  })
})

// On a light map the dark palette's pale ink is lost by day and the light palette's dark one at night, so "heard" is one
// ink of its own there, and the dark edge every mark has draws it on the day side (features/mapStyle.test.ts has the
// contrast). The map decides, not the theme: a light map under the dark theme has it, a dark map under the light one not.
describe('on a light map "heard" is a pale dot in a dark edge', () => {
  const ALL = [at('K1A', 'EM48', { snr: -5 }), at('K1B', 'EN61', { snr: -15 }), at('K1C', 'EM59', { snr: -25 }), at('K1D', 'EN31', { worked: true }), at('K1E', 'EM29')]
  const needs: Record<string, NeedTag> = { K1E: 'NewBand' }
  const pale = (d: Drawn) => d.discs.filter((c) => c.ink === HEARD_ON_LIGHT)
  const light = { theme: 'light' as const }

  for (const projection of ['globe', 'world', 'aeqd'] as const)
    it(`at every signal, each in its own edge; the needed and the worked as they were (${projection})`, async () => {
      const d = (await map(ALL, { needs, projection, ...light })).now()
      expect(pale(d).map((c) => c.r).sort()).toEqual([3, 4, 5])
      for (const c of pale(d)) expect(d.rings.filter((o) => o.x === c.x && o.y === c.y).map((o) => [o.r, o.ink])).toEqual([[c.r, MARKER_HALO]])
      expect(d.discs.filter((c) => c.ink === INK['--text-dim'])).toEqual([])
      expect(d.discs.filter((c) => c.ink === INK['--text-faint']).map((c) => c.alpha)).toEqual([0.5])
      expect(d.discs.filter((c) => c.ink === needColor('NewBand')).map((c) => c.r)).toEqual([7.5])
    })

  it('in a crowd its edge, which is all that draws it by day, stays at 0.8 px or more', async () => {
    const d = (await map(round(450), light)).now()
    const small = pale(d)
    expect(Math.max(...small.map((c) => c.r)), 'CONTROL: a crowd').toBeLessThan(3)
    expect(small.length).toBeGreaterThan(400)
    const edges = d.rings.filter((o) => o.ink === MARKER_HALO && small.some((c) => c.x === o.x && c.y === o.y))
    expect(Math.min(...edges.map((o) => o.lw))).toBe(0.8)
  })

  it('the map decides, not the theme; by signal nothing changes', async () => {
    const styled = async (style: string, theme: 'light' | 'dark') => {
      localStorage.setItem('nexus.map.style', style)
      const d = (await map(ALL, { needs, theme })).now()
      cleanup()
      return [pale(d).length, d.discs.filter((c) => c.ink === INK['--text-dim']).length]
    }
    expect(await styled('atlas', 'dark')).toEqual([3, 0])
    expect(await styled('dusk', 'light')).toEqual([0, 3])
    expect(await styled('night', 'light')).toEqual([0, 3])
    localStorage.removeItem('nexus.map.style')
    const m = await map(ALL, { needs, ...light })
    await act(async () => void fireEvent.click(m.r.getByRole('button', { name: 'Signal' })))
    expect(pale(m.now())).toEqual([])
  })
})
