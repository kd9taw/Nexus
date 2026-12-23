// @vitest-environment jsdom
//
// THE APRS MAP AS A LOCAL PICTURE: it opens on what is heard and is never moved by a station that comes later;
// rings, a scale and grid squares in the operator's units; internet-only stations that pile up become one counted
// circle (features/aprsMapView holds the rule; this holds what the map does with it); the street map is offered once;
// and an unchanged picture is not painted again.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ComponentProps } from 'react'
import type { AprsStation } from '../api'
import type { NeedTag, Station } from '../types'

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

class RO {
  observe() {}
  unobserve() {}
  disconnect() {}
}
let texts: Array<{ text: string; x: number; y: number }> = []
let lines: Array<{ ink: string; dash: number[]; pts: Array<[number, number]> }> = []
/** Every pass of the live canvas: the draw starts each with one clearRect. */
let paints = 0
function recordingContext(canvas: HTMLCanvasElement) {
  const state: Record<string | symbol, unknown> = {}
  let path: Array<[number, number]> = []
  let dash: number[] = []
  return new Proxy(state, {
    get: (t, k) => {
      if (k in t) return t[k]
      if (k === 'canvas') return canvas
      return (...a: unknown[]) => {
        if (k === 'clearRect' && canvas.isConnected) {
          paints++
          texts = []
          lines = []
        }
        if (k === 'setLineDash') dash = a[0] as number[]
        if (k === 'beginPath') path = []
        if (k === 'moveTo' || k === 'lineTo') path.push([Number(a[0]), Number(a[1])])
        if (k === 'stroke') lines.push({ ink: String(t.strokeStyle), dash: dash.slice(), pts: path.slice() })
        if (k === 'fillText') texts.push({ text: String(a[0]), x: Number(a[1]), y: Number(a[2]) })
        if (k === 'measureText') return { width: String(a[0]).length * 6 }
        return { addColorStop() {} }
      }
    },
  })
}

const W = 1000
const H = 800
const NOW = Math.floor(Date.now() / 1000)
// EM28's centre: the operator.
const HOME = { lat: 38.5, lon: -95 }
beforeEach(() => {
  localStorage.clear()
  localStorage.setItem('nexus.units', 'imperial')
  texts = []
  lines = []
  paints = 0
  ;(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = RO
  ;(globalThis as unknown as { Path2D: unknown }).Path2D = class {
    moveTo() {}
    lineTo() {}
    closePath() {}
    arc() {}
    rect() {}
    bezierCurveTo() {}
    quadraticCurveTo() {}
    addPath() {}
  }
  const ctxs = new WeakMap<HTMLCanvasElement, unknown>()
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
    if (!ctxs.has(this)) ctxs.set(this, recordingContext(this))
    return ctxs.get(this) as RenderingContext
  })
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => W)
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(() => H)
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

/** A station `north` / `east` km from home. */
function at(call: string, north: number, east: number, over: Partial<AprsStation> = {}): AprsStation {
  return {
    call,
    lat: HOME.lat + north / 111.2,
    lon: HOME.lon + east / (111.2 * Math.cos((HOME.lat * Math.PI) / 180)),
    symbolTable: '/',
    symbolCode: '-',
    kind: 'position',
    text: '',
    speedKnots: null,
    courseDeg: null,
    path: [],
    raw: '',
    lastHeardUnix: NOW - 30,
    lastRfUnix: NOW - 30,
    lastInetUnix: null,
    sourceKind: 'rf',
    packets: 3,
    firstHeardUnix: NOW - 900,
    wx: null,
    ...over,
  }
}
const inet = (call: string, north: number, east: number, over: Partial<AprsStation> = {}) =>
  at(call, north, east, { sourceKind: 'inet', lastRfUnix: null, lastInetUnix: NOW - 30, ...over })
const LOCAL = [at('W0AAA', 20, 5), at('W0BBB', -25, 10), at('W0CCC', 5, -30), at('W0DDD', -12, -14)]

const noStations: Station[] = []
const noNeeds = new Map<string, NeedTag>()
type P = Partial<ComponentProps<typeof MapView>>
const el = (p: P) => (
  <MapView
    embedded={{ aprs: true }}
    aprs={LOCAL}
    aprsNowSec={NOW}
    aprsLabels
    myGrid="EM28"
    myCall="KD9TAW"
    theme="dark"
    stations={noStations}
    prop={null}
    selectedCall={null}
    onSelectCall={() => {}}
    needByCall={noNeeds}
    projection="globe"
    {...p}
  />
)
const settle = () =>
  act(async () => {
    for (let i = 0; i < 4; i++) await Promise.resolve()
  })
async function mount(p: P = {}) {
  const v = render(el(p))
  await settle()
  return { ...v, again: async (q: P) => { v.rerender(el({ ...p, ...q })); await settle() } }
}
const label = (call: string) => texts.find((x) => x.text === call)
/** How far a station is drawn from the middle of the map, by its label (within a symbol of it). */
const out = (call: string) => Math.hypot(label(call)!.x - W / 2, label(call)!.y - H / 2)
const scale = (c: HTMLElement) => c.querySelector('.aprs-scale')?.textContent

describe('the APRS map opens on what is heard', () => {
  for (const projection of ['globe', 'world', 'aeqd'] as const) {
    it(`fits the stations, on ${projection}`, async () => {
      await mount({ projection })
      // The farthest, 30 km out, stands well out towards the edge and inside it.
      expect(out('W0CCC')).toBeGreaterThan(H * 0.25)
      expect(out('W0CCC')).toBeLessThan(H * 0.55)
    })
  }

  it('a station that comes later never moves it', async () => {
    const v = await mount()
    const was = label('W0AAA')!
    // 90 km out: a view fitted now would reach three times as far.
    await v.again({ aprs: [...LOCAL, at('W0FAR', 90, 0)] })
    expect(label('W0AAA')).toEqual(was)
    expect(label('W0FAR')).toBeUndefined()
  })

  it('opened with nothing heard, it fits once, when the first are, and not over a view set by hand', async () => {
    const v = await mount({ aprs: [] })
    await v.again({ aprs: LOCAL })
    expect(out('W0CCC')).toBeGreaterThan(H * 0.25)
    cleanup()
    const u = await mount({ aprs: [] })
    fireEvent.click(screen.getByRole('button', { name: 'Zoom out' }))
    const s = scale(u.container)
    await u.again({ aprs: LOCAL })
    expect(scale(u.container)).toBe(s)
  })

  it('with no grid set, a new station does not move the map either', async () => {
    const v = await mount({ myGrid: '' })
    const was = label('W0AAA')!
    await v.again({ myGrid: '', aprs: [...LOCAL, at('W0NEW', 60, 40)] })
    expect(label('W0AAA')).toEqual(was)
  })

  it('Region shows the wide area and Local comes back to the stations', async () => {
    const v = await mount()
    const was = label('W0CCC')!
    const near = scale(v.container)
    fireEvent.click(screen.getByRole('button', { name: 'Region' }))
    await settle()
    expect(scale(v.container)).not.toBe(near)
    fireEvent.click(screen.getByRole('button', { name: 'Local' }))
    await settle()
    expect(scale(v.container)).toBe(near)
    expect(label('W0CCC')).toEqual(was)
  })

  it('keeps its reach from one projection to the next', async () => {
    const v = await mount()
    const near = scale(v.container)
    expect(near).toMatch(/ mi$/)
    await v.again({ projection: 'aeqd' })
    expect(scale(v.container)).toBe(near)
  })
})

describe('its rings, its scale and its squares', () => {
  it('are in the operator’s units', async () => {
    const v = await mount()
    expect(scale(v.container)).toMatch(/^\d+ mi$/)
    expect(texts.some((x) => /^\d+ mi$/.test(x.text))).toBe(true)
    expect(texts.some((x) => /km/.test(x.text))).toBe(false)
    cleanup()
    localStorage.setItem('nexus.units', 'metric')
    const m = await mount()
    expect(scale(m.container)).toMatch(/^\d+ km$/)
    expect(texts.some((x) => /^\d+ km$/.test(x.text))).toBe(true)
    expect(texts.some((x) => / mi$/.test(x.text))).toBe(false)
  })

  it('draw no ring where no grid is set: that would invent a station', async () => {
    const v = await mount({ myGrid: '' })
    expect(texts.some((x) => /^\d+ mi$/.test(x.text))).toBe(false)
    expect(scale(v.container)).toMatch(/ mi$/)
  })
})

describe('a picked station', () => {
  const DIGI = at('W0DIG-1', 15, 15, { symbolCode: '#' })
  const VIA = at('W0VIA', 25, 25, { path: ['W0DIG-1*', 'WIDE2-1'] })
  it('shows the way its packet came: itself, the digipeater that carried it, you', async () => {
    await mount({ aprs: [...LOCAL, DIGI, VIA], selectedAprs: 'W0VIA' })
    expect(texts.some((x) => / mi · \d{3}° · via W0DIG-1$/.test(x.text))).toBe(true)
    expect(lines.some((l) => l.pts.length === 3 && Math.hypot(l.pts[2][0] - W / 2, l.pts[2][1] - H / 2) < 1)).toBe(true)
  })
  it('does not name a digipeater that did not carry it', async () => {
    await mount({ aprs: [...LOCAL, DIGI, { ...VIA, path: ['W0DIG-1', 'WIDE2-1'] }], selectedAprs: 'W0VIA' })
    expect(texts.some((x) => /via W0DIG-1/.test(x.text))).toBe(false)
    expect(texts.some((x) => / · direct$/.test(x.text))).toBe(true)
  })
  it('heard only over the internet draws no line to you', async () => {
    await mount({ aprs: [...LOCAL, inet('W0NET', 22, 22)], selectedAprs: 'W0NET' })
    expect(texts.some((x) => / · reported by APRS-IS$/.test(x.text))).toBe(true)
    expect(lines.some((l) => l.pts.length === 2 && Math.hypot(l.pts[1][0] - W / 2, l.pts[1][1] - H / 2) < 1)).toBe(false)
  })
})

describe('internet-only stations that pile up', () => {
  const pile = (n: number, step: number) => Array.from({ length: n }, (_, i) => inet(`N0P${i}`, 10 + (i % 7) * step, 10 + Math.floor(i / 7) * step))
  const groups = () => within(screen.getByRole('group', { name: 'Grouped stations' })).queryAllByRole('button')
  const counts = () => groups().map((b) => Number(/\d+/.exec(b.getAttribute('aria-label')!)![0]))

  it('0, 2, 3 and 330 on one spot', async () => {
    for (const [n, want] of [[0, []], [2, []], [3, [3]], [330, [330]]] as Array<[number, number[]]>) {
      await mount({ aprs: [...LOCAL, ...pile(n, 0)] })
      expect(counts(), `${n} stations on one spot`).toEqual(want)
      cleanup()
    }
  })

  it('never takes in one the radio heard, the picked one or the operator’s own', async () => {
    const three = pile(3, 0)
    await mount({ aprs: [...LOCAL, ...three, at('W0RF', 10, 10), inet('KD9TAW-9', 10, 10), inet('N0SEL', 10, 10)], selectedAprs: 'N0SEL' })
    expect(counts()).toEqual([3])
    expect(texts.some((x) => x.text === '3')).toBe(true)
  })

  it('a press zooms in to the group, by mouse on the map and by the keyboard’s button alike', async () => {
    for (const how of ['mouse', 'button'] as const) {
      const v = await mount({ aprs: [...LOCAL, ...pile(14, 0.25)] })
      expect(groups().length).toBeGreaterThan(0)
      const s = scale(v.container)
      const n = texts.find((x) => /^\d+$/.test(x.text))!
      if (how === 'button') fireEvent.click(groups()[0])
      else {
        const c = v.container.querySelector('canvas')!
        vi.spyOn(c, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: W, height: H, right: W, bottom: H, x: 0, y: 0, toJSON() {} })
        fireEvent.pointerDown(c, { clientX: n.x, clientY: n.y, pointerId: 1 })
        fireEvent.pointerUp(c, { clientX: n.x, clientY: n.y, pointerId: 1 })
      }
      await settle()
      expect(scale(v.container), how).not.toBe(s)
      // Taken apart: the stations are on the map by name now.
      expect(texts.filter((x) => /^N0P\d+$/.test(x.text)).length, how).toBeGreaterThan(5)
      cleanup()
    }
  })

  it('on one position, a press lists them, and picking one selects it', async () => {
    const onSelectAprs = vi.fn()
    const v = await mount({ aprs: [...LOCAL, ...pile(5, 0)], onSelectAprs })
    const s = scale(v.container)
    fireEvent.click(groups()[0])
    await settle()
    expect(scale(v.container)).toBe(s)
    const list = screen.getByRole('dialog', { name: /5/ })
    expect(within(list).getAllByRole('listitem')).toHaveLength(5)
    fireEvent.click(within(list).getByRole('button', { name: 'N0P3' }))
    expect(onSelectAprs).toHaveBeenCalledWith('N0P3')
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})

describe('the street map is offered once', () => {
  const offer = () => screen.queryByRole('button', { name: 'Get street map' })
  it('zoomed in, with one button to the download sheet', async () => {
    const onOffer = vi.fn()
    await mount({ aprsStreetOffer: onOffer })
    expect(screen.getByText(/124 mi/)).toBeTruthy()
    fireEvent.click(offer()!)
    expect(onOffer).toHaveBeenCalledTimes(1)
  })
  it('not zoomed out, and not where the host has nothing to offer', async () => {
    await mount({ aprsStreetOffer: vi.fn() })
    fireEvent.click(screen.getByRole('button', { name: 'Region' }))
    expect(offer()).toBeNull()
    cleanup()
    await mount({ aprsStreetOffer: null })
    expect(offer()).toBeNull()
  })
  it('its X keeps it away for good', async () => {
    await mount({ aprsStreetOffer: vi.fn() })
    fireEvent.click(screen.getByRole('button', { name: 'Do not offer this again' }))
    expect(offer()).toBeNull()
    cleanup()
    await mount({ aprsStreetOffer: vi.fn() })
    expect(offer()).toBeNull()
  })
})

describe('the key', () => {
  it('stands in the strip under the map, one item for each thing the marks say', async () => {
    const { container } = await mount()
    const strip = container.querySelector('.map-body ~ .map-keys')!
    expect([...strip.querySelectorAll('.map-key')].map((k) => k.textContent)).toEqual([
      'On my radio',
      'Internet only',
      'Radio and internet',
      'Moving',
      'The ring empties with age',
      '5Grouped: press to open',
    ])
  })
})

describe('an unchanged picture', () => {
  it('is painted again when the browser has emptied the canvas, and when the window is shown again', async () => {
    const { container } = await mount()
    let was = paints
    fireEvent(container.querySelector('.map-canvas-wrap > canvas:not([aria-hidden])')!, new Event('contextrestored'))
    await settle()
    expect(paints).toBe(was + 1)
    was = paints
    fireEvent(document, new Event('visibilitychange'))
    await settle()
    expect(paints).toBe(was + 1)
  })
  it('is not painted again by the clock, and is once a station has aged', async () => {
    vi.useFakeTimers({ now: NOW * 1000 })
    await mount({ aprsNowSec: undefined })
    const was = paints
    await act(async () => void vi.advanceTimersByTime(10_000))
    expect(paints).toBe(was)
    // Ten minutes: painted as the ages move on, over and above the map's own minute clock, and not at every tick.
    const tenMinutes = async () => {
      const from = paints
      for (let i = 0; i < 300; i++) await act(async () => void vi.advanceTimersByTime(2000))
      return paints - from
    }
    const aged = await tenMinutes()
    cleanup()
    await mount({ aprsNowSec: undefined, aprs: [] })
    expect(aged).toBeGreaterThan((await tenMinutes()) + 3)
    expect(aged).toBeLessThan(60)
  })
})
