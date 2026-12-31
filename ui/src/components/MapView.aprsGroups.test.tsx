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
import ways_ from '../__fixtures__/aprs-ways.json'

/** Every observer there is, so a test can give the map another box (`box`). */
const observers = new Set<() => void>()
class RO {
  hear: () => void
  constructor(cb: (entries: unknown[]) => void) {
    this.hear = () => cb([])
  }
  observe() {
    observers.add(this.hear)
  }
  unobserve() {}
  disconnect() {
    observers.delete(this.hear)
  }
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
        // As a browser does: the whole screen was lost to this one.
        if (k === 'createRadialGradient' && !a.every(Number.isFinite)) throw new TypeError('The provided double value is non-finite.')
        if (k === 'measureText') return { width: String(a[0]).length * 6 }
        return { addColorStop() {} }
      }
    },
  })
}

const W = 1000
const H = 800
/** The map's box now. */
let box = { w: W, h: H }
async function resize(w: number, h: number) {
  box = { w, h }
  act(() => observers.forEach((hear) => hear()))
  await settle()
}
const NOW = Math.floor(Date.now() / 1000)
// EM28's centre: the operator.
const HOME = { lat: 38.5, lon: -95 }
beforeEach(() => {
  localStorage.clear()
  localStorage.setItem('nexus.units', 'imperial')
  texts = []
  lines = []
  paints = 0
  box = { w: W, h: H }
  observers.clear()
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
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => box.w)
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(() => box.h)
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

// Its toolbar can take the whole height of a small window or board cell: the map then has a width and no height, and a
// zoom worked out from that is no number. It stayed in the view, and a larger window did not bring the map back.
describe('pulled flat', () => {
  const press = async (name: string) => { fireEvent.click(screen.getByRole('button', { name })); await settle() }
  const picture = (c: HTMLElement) => ({ scale: scale(c), px: c.querySelector<HTMLElement>('.aprs-scale span')?.style.width, at: LOCAL.map((a) => label(a.call)) })
  for (const projection of ['globe', 'world', 'aeqd'] as const) {
    for (const [how, w, h] of [['no height', W, 0], ['no width', 0, H], ['neither', 0, 0]] as const) {
      it(`opened with ${how}, it fits the stations once it has a size, on ${projection}`, async () => {
        const open = await mount({ projection })
        const want = picture(open.container)
        expect(want.at.every((p) => p && Number.isFinite(p.x) && Number.isFinite(p.y))).toBe(true)
        cleanup()
        box = { w, h }
        const v = await mount({ projection })
        await resize(W, H)
        expect(picture(v.container)).toEqual(want)
      })

      it(`with ${how} for a while, it comes back to the same place and reach, on ${projection}`, async () => {
        const v = await mount({ projection })
        await press('Zoom out')
        const c = v.container.querySelector('.map-canvas-wrap > canvas:not([aria-hidden])')!
        fireEvent.pointerDown(c, { clientX: 500, clientY: 400, pointerId: 1 })
        fireEvent.pointerMove(c, { clientX: 540, clientY: 420, pointerId: 1 })
        fireEvent.pointerUp(c, { clientX: 540, clientY: 420, pointerId: 1 })
        await settle()
        const was = picture(v.container)
        expect(was.scale).toMatch(/ mi$/)
        await resize(w, h)
        await v.again({ aprs: [...LOCAL, at('W0NEW', 9, 9)] })
        await v.again({ aprs: LOCAL })
        await resize(W, H)
        expect(picture(v.container)).toEqual(was)
      })
    }

    it(`its buttons count while it is flat, on ${projection}`, async () => {
      const v = await mount({ projection })
      const local = picture(v.container)
      await press('Region')
      const region = picture(v.container)
      expect(region.scale).not.toBe(local.scale)
      await resize(W, 0)
      await press('Local')
      await resize(W, H)
      expect(picture(v.container)).toEqual(local)
      // In to the closest there is, where a limit taken from no size would throw it out again.
      for (let i = 0; i < 20; i++) await press('Zoom in')
      const closest = picture(v.container)
      await resize(W, 0)
      await press('Zoom in')
      await resize(W, H)
      expect(picture(v.container)).toEqual(closest)
    })

    it(`it keeps its reach when the map is changed to ${projection} while it is flat`, async () => {
      const from = projection === 'aeqd' ? 'globe' : 'aeqd'
      const v = await mount({ projection: from })
      await v.again({ projection })
      const want = picture(v.container)
      cleanup()
      const u = await mount({ projection: from })
      await resize(W, 0)
      await u.again({ projection })
      await resize(W, H)
      expect(picture(u.container)).toEqual(want)
    })
  }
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
  const OP: [number, number] = [W / 2, H / 2]
  const near = (a: [number, number], b: [number, number], within = 1) => Math.hypot(a[0] - b[0], a[1] - b[1]) < within
  /** Where a station stands, `north` / `east` km from the operator, by the scale of the map. */
  const place = (c: HTMLElement, north: number, east: number): [number, number] => {
    const bar = c.querySelector<HTMLElement>('.aprs-scale span')!
    const perKm = parseFloat(bar.style.width) / (parseFloat(bar.textContent!) * 1.609344)
    return [W / 2 + east * perKm, H / 2 - north * perKm]
  }
  /** The lines of the packet's way: the accent's, of two points or more. A solid one says direct, a long dash carried
   *  on, dots a leg whose way is not known. */
  const ways = () => lines.filter((l) => l.ink === '#5eead4' && l.pts.length >= 2)
  const said = () => texts.find((x) => / · \d{3}°/.test(x.text))?.text ?? ''
  const pick = (over: Partial<AprsStation>, more: Partial<ComponentProps<typeof MapView>> = {}) =>
    mount({ aprs: [...LOCAL, DIGI, at('W0SEL', 25, 25, over)], selectedAprs: 'W0SEL', ...more })

  // Every kind of packet, as the engine hands it on: engine.rs holds it to the same table.
  const table = ways_.cases as unknown as Array<{ name: string; stations: AprsStation[]; pick: string; words: string | null; line: string }>
  it('knows every kind of packet the table was written for', () => expect(table.length).toBeGreaterThanOrEqual(37))
  for (const c of table)
    it(`says and draws the way its packet came: ${c.name}`, async () => {
      const heard = c.stations.map((a) => ({ ...at(a.call, 0, 0), ...a, lastRfUnix: a.rfLast?.atUnix ?? null, lastInetUnix: a.sourceKind === 'rf' ? null : a.lastHeardUnix }))
      const { container } = await mount({ aprs: [...LOCAL, ...(heard.some((a) => a.call === 'W0DIG-1') ? [] : [DIGI]), ...heard], selectedAprs: c.pick, aprsNowSec: ways_.now })
      expect(said().replace(/^.*?° · /, '')).toBe(c.words ?? '')
      const kind = (l: { dash: number[] }) => (l.dash.length === 0 ? 'solid' : l.dash[0] > 4 ? 'dashed' : 'broken')
      const drawn = ways().map(kind)
      expect(drawn.includes('broken') ? 'broken' : (drawn[0] ?? 'none')).toBe(c.line)
      // Whatever is drawn starts at the station picked and touches no object's place.
      for (const a of heard.filter((x) => x.objectBy)) {
        const [x, y] = place(container, (a.lat! - HOME.lat) * 111.2, (a.lon! - HOME.lon) * 111.2 * Math.cos((HOME.lat * Math.PI) / 180))
        for (const l of ways()) for (const p of l.pts) expect(near(p, [x, y], 12)).toBe(false)
      }
    })
  /** A position the radio heard in the station's own frame, over this path. */
  const came = (path: string[], ago = 30): Partial<AprsStation> => {
    const r = { atUnix: NOW - ago, how: 'heard' as const, by: null, path }
    return { posFrom: r, rfLast: r }
  }
  it('through a digipeater that has moved since: by the place it had', async () => {
    const mobile = at('W0DIG-1', 15, 15, { track: [{ ...at('', 5, 20), atUnix: NOW - 100 }, { ...at('', 15, 15), atUnix: NOW - 30 }].map(({ lat, lon, atUnix }) => ({ lat: lat!, lon: lon!, atUnix })) })
    const { container } = await mount({ aprs: [...LOCAL, mobile, at('W0SEL', 25, 25, came(['W0DIG-1*'], 200))], selectedAprs: 'W0SEL' })
    const line = ways().find((l) => near(l.pts[0], place(container, 25, 25), 6))!
    expect(near(line.pts[1], place(container, 5, 20), 6)).toBe(true)
  })

  it('direct: one solid line to you', async () => {
    const { container } = await pick(came(['WIDE1-1']))
    expect(ways().map((l) => [l.dash.length, l.pts.length])).toEqual([[0, 2]])
    expect(near(ways()[0].pts[0], place(container, 25, 25), 6)).toBe(true)
    expect(near(ways()[0].pts[1], OP)).toBe(true)
  })
  it('carried on: a dashed line through the digipeater', async () => {
    const { container } = await pick(came(['W0DIG-1*', 'WIDE2-1']))
    expect(ways()).toHaveLength(1)
    expect(ways()[0].dash.length).toBe(2)
    expect(ways()[0].pts).toHaveLength(3)
    expect(near(ways()[0].pts[1], place(container, 15, 15), 6)).toBe(true)
    expect(near(ways()[0].pts[2], OP)).toBe(true)
  })
  it('is never joined across a digipeater whose place is unknown', async () => {
    const { container } = await pick(came(['W0DIG-1*', 'W0XXX-3*']))
    const digi = place(container, 15, 15)
    const full = Math.hypot(digi[0] - OP[0], digi[1] - OP[1])
    // The leg that is known is drawn; from the digipeater on there are two short dotted ends and a question mark.
    expect(ways().some((l) => near(l.pts[0], place(container, 25, 25), 6) && near(l.pts[1], digi, 6))).toBe(true)
    const ends = ways().filter((l) => !near(l.pts[1], digi, 6) || !near(l.pts[0], place(container, 25, 25), 6))
    expect(ends.length).toBeGreaterThan(0)
    for (const l of ends) for (let i = 1; i < l.pts.length; i++) expect(Math.hypot(l.pts[i][0] - l.pts[i - 1][0], l.pts[i][1] - l.pts[i - 1][1])).toBeLessThan(full / 2)
    expect(texts.filter((x) => x.text === '?')).toHaveLength(1)
  })
  it('a digipeater the filter hides is still where it is', async () => {
    const all = [...LOCAL, DIGI, at('W0SEL', 25, 25, came(['W0DIG-1*']))]
    await mount({ aprs: all.filter((a) => a !== DIGI), aprsRoster: all, selectedAprs: 'W0SEL' })
    expect(said()).toMatch(/ · via W0DIG-1$/)
    expect(ways()[0].pts).toHaveLength(3)
  })
  it('from a Nexus that does not say which way its last radio packet came: no line and no claim', async () => {
    await pick({ path: ['W0DIG-1', 'WIDE2-1'] })
    expect(said()).toMatch(/ mi · \d{3}°$/)
    expect(ways()).toEqual([])
  })
  const inetPos = { atUnix: NOW - 30, how: 'inet' as const, by: null, path: [] }
  for (const [name, over, says] of [
    ['a digipeated packet, its internet copy after it', { sourceKind: 'both', lastInetUnix: NOW - 28, ...came(['W0DIG-1*', 'WIDE1*', 'WIDE2-1']) }, /heard on RF \+ APRS-IS \d+s ago · via W0DIG-1$/],
    ['a position from the internet, the radio long ago', { sourceKind: 'both', lastInetUnix: NOW - 30, ...came([], 3000), posFrom: inetPos }, /· reported by APRS-IS \d+s ago · position from APRS-IS \d+s ago · heard on RF 50m ago$/],
    ['one inside another station’s frame', { posFrom: { ...inetPos, how: 'relayed', by: 'W0GAT' }, rfLast: { ...inetPos, how: 'relayed', by: 'W0GAT' } }, /· relayed by W0GAT \d+s ago$/],
    ['an object', { objectBy: 'W0PUT', ...came([]) }, /· heard on RF \d+s ago · placed by W0PUT$/],
  ] as Array<[string, Partial<AprsStation>, RegExp]>) it(`the hover says the same way: ${name}`, async () => {
    const { container } = await pick(over, { selectedAprs: null })
    const c = container.querySelector('.map-canvas-wrap > canvas:not([aria-hidden])')!
    vi.spyOn(c, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: W, height: H, right: W, bottom: H, x: 0, y: 0, toJSON() {} })
    const [x, y] = place(container, 25, 25)
    fireEvent.pointerMove(c, { clientX: x, clientY: y })
    await settle()
    expect(container.querySelector('.map-hover')!.textContent).toMatch(says)
  })
})

describe('zooming with the wheel', () => {
  /** How far the view reaches from the middle to the nearer edge, km. */
  const reach = (c: HTMLElement) => {
    const bar = c.querySelector<HTMLElement>('.aprs-scale span')!
    return ((parseFloat(bar.textContent!) * 1.609344) / parseFloat(bar.style.width)) * (H / 2)
  }
  for (const projection of ['globe', 'world', 'aeqd'] as const)
    it(`one notch in goes in, from the fitted view and from a closer one, on ${projection}`, async () => {
      const { container } = await mount({ projection, aprs: [at('W0AAA', 6, 2), at('W0BBB', -8, 3), at('W0CCC', 2, -9)] })
      const notch = async () => { fireEvent.wheel(container.querySelector('.map-canvas-wrap > canvas:not([aria-hidden])')!, { deltaY: -100 }); await settle() }
      const fitted = reach(container)
      await notch()
      expect(reach(container)).toBeCloseTo(fitted / 1.15, 1)
      for (let i = 0; i < 3; i++) fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }))
      await settle()
      const closer = reach(container)
      await notch()
      expect(reach(container)).toBeLessThan(closer)
    })
})

describe('with no grid set', () => {
  const later = [at('W0ONE', 0, 0), at('W0TWO', 100, 0), at('W0TRE', 104, 5), at('W0FOR', 98, -5), at('W0FIV', 101, 3)]
  for (const name of ['Local', 'Center'])
    it(`${name} goes to the middle of the stations there are now, at the first press`, async () => {
      const v = await mount({ myGrid: '', aprs: [later[0]] })
      await v.again({ myGrid: '', aprs: later })
      const press = async () => { fireEvent.click(screen.getByRole('button', { name })); await settle(); return [scale(v.container), JSON.stringify(texts)] }
      const once = await press()
      expect(await press()).toEqual(once)
    })
})

describe('one far station the internet reports first', () => {
  it('does not set the opening: the first ones nearby do', async () => {
    const far = inet('N0FAR', 2000, 0)
    const v = await mount({ aprs: [far] })
    expect(Number(/\d+/.exec(scale(v.container)!)![0])).toBeLessThan(100)
    await v.again({ aprs: [far, ...LOCAL] })
    expect(out('W0CCC')).toBeGreaterThan(H * 0.25)
  })
  it('one the radio heard that far does: that is what this radio hears', async () => {
    await mount({ aprs: [at('N0FAR', 2000, 0)] })
    expect(label('N0FAR')).toBeDefined()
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

  // Every station stands on one spot then, and a press would close in on a place worked out from no scale.
  it('are no circle while the map has no height: there is no place to close in on', async () => {
    const v = await mount({ aprs: [...LOCAL, ...pile(14, 0.25)] })
    const was = { n: counts(), scale: scale(v.container) }
    expect(was.n.length).toBeGreaterThan(0)
    await resize(W, 0)
    expect(counts()).toEqual([])
    await resize(W, H)
    expect({ n: counts(), scale: scale(v.container) }).toEqual(was)
  })

  it('on one position, a press lists them, and picking one selects it', async () => {
    const onSelectAprs = vi.fn()
    const v = await mount({ aprs: [...LOCAL, ...pile(5, 0)], onSelectAprs })
    const s = scale(v.container)
    // What a press does is said before it: these no zoom can part.
    expect(groups()[0].getAttribute('aria-label')).toBe('Internet-only stations here: 5. Press to list them.')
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
