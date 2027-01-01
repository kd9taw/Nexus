// @vitest-environment jsdom
//
// ON THE 2-D GLOBE, A MARKER ON THE FAR SIDE OF THE PLANET IS NOT DRAWN THROUGH IT.
//
// d3 clips a PATH at the globe's horizon, but projects a lone POINT from the far side straight
// through the sphere onto the near face. Measured in Chrome: a 20 m spot in Sydney, on a globe
// centred on EN52, 133° away and behind the planet, was drawn over the eastern Pacific. Each point
// marker and point label below now asks mapGeo's `inView()` first. Each layer gets one point on the
// far side, which must not draw, and one on the near side, which must — so a check that hid
// everything could not pass either. The flat maps show the whole world, so there the far point IS
// drawn: the control that proves the test can see it at all.
//
// jsdom has no 2-D canvas, so every canvas gets a context that records its calls. MapView is the
// REAL component.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, cleanup, act, fireEvent, screen } from '@testing-library/react'
import type { MapSpot, OpeningView, PropagationSnapshot, SatView, Station, WorkableCard } from '../types'
import type { AprsStation } from '../api'

const feeds = vi.hoisted(() => ({
  sats: null as unknown,
  aurora: null as unknown,
  pca: null as unknown,
}))
vi.mock('../api', () => ({
  getAurora: vi.fn(async () => feeds.aurora),
  getDeclination: vi.fn(async () => null),
  getPca: vi.fn(async () => feeds.pca),
  getSatellites: vi.fn(async () => feeds.sats),
  getLogStats: vi.fn(async () => null),
  getOtaMapSpots: vi.fn(async () => []),
  getPotaActivator: vi.fn(async () => ({ calls: [], parks: [] })),
}))

import { MapView } from './MapView'
import { destinationPoint, flareField, inView, makeProjection, project, type MapView3 } from '../mapGeo'
import { bearingDeg, gridToLatLon, haversineKm, type LatLon } from '../grid'
import { ribbonLines } from '../features/pathRibbon'

class RO {
  observe(_el?: Element) {}
  unobserve() {}
  disconnect() {}
}

/** Every call a canvas's context took, in order. */
type Op = { k: string; a: unknown[]; alpha?: unknown }
const opsOf = new Map<HTMLCanvasElement, Op[]>()
/** How wide the recording context measures a text, per character: 0 unless a test sets it. */
let charW = 0
function recordingContext(canvas: HTMLCanvasElement) {
  const ops: Op[] = []
  opsOf.set(canvas, ops)
  const store: Record<string | symbol, unknown> = {}
  return new Proxy(store, {
    get: (t, k) => {
      if (k in t) return t[k]
      if (k === 'canvas') return canvas
      return (...a: unknown[]) => {
        ops.push({ k: String(k), a, alpha: store.globalAlpha })
        if (k === 'measureText') return { width: charW * String(a[0]).length }
        if (k === 'createImageData') return { width: a[0], data: new Uint8ClampedArray((a[0] as number) * (a[1] as number) * 4) }
        return { addColorStop() {} }
      }
    },
  })
}

let W = 600
let H = 400
/** EN52's centre, which the map is centred on. */
const ME = gridToLatLon('EN52')!
/** Sydney: 133° from EN52 — behind a globe centred there. */
const FAR: LatLon = { lat: -33.87, lon: 151.21 }
/** Chicago: on the face of that globe. */
const NEAR: LatLon = { lat: 41.88, lon: -87.63 }
const HOME: MapView3 = { zoom: 1, rotate: null, panX: 0, panY: 0 }
const DUSK = Date.UTC(2026, 8, 19, 18, 0)

beforeEach(() => {
  // The clock stands still, with the sun and the moon together over inland Queensland: a name on the map keeps off them, and by the
  // real clock a test here went red in the hours the moon stood where it looks for a name.
  vi.useFakeTimers({ now: Date.UTC(2026, 11, 9, 2, 20), toFake: ['Date'] })
  localStorage.clear()
  opsOf.clear()
  feeds.sats = null
  feeds.aurora = null
  feeds.pca = null
  charW = 0
  W = 600
  H = 400
  ;(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = RO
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
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

/** Only the layers a test names are on, besides the basemap: nothing else can land on the points. */
function layers(on: string[]): void {
  // Every layer that is on by default and draws on the globe's face, so `on` is all there is: the Sun and Moon
  // layer (on by default) strokes the sun's rays wherever the subsolar point faces the viewer.
  const off = ['daynight', 'rings', 'txPaths', 'heat', 'openings', 'muf', 'pca', 'flare', 'liveSpots', 'stations', 'paths', 'sunMoon']
  const table: Record<string, { visible: boolean }> = {}
  for (const k of off) table[k] = { visible: false }
  for (const k of on) table[k] = { visible: true }
  localStorage.setItem('nexus.connect.intents', JSON.stringify({ dx: { layers: table } }))
}

async function mount(over: Record<string, unknown> = {}) {
  let r!: ReturnType<typeof render>
  await act(async () => {
    r = render(
      <MapView
        myGrid="EN52"
        myCall=""
        theme={'dark' as never}
        stations={[]}
        prop={null}
        selectedCall={null}
        onSelectCall={() => {}}
        needByCall={new Map()}
        intent="dx"
        projection="globe"
        {...over}
      />,
    )
  })
  // The feeds a layer fetches for itself (satellites, aurora, PCA, CQ zones) land a tick later.
  await act(async () => {})
  await act(async () => {})
  return r
}

const mapCanvas = (c: HTMLElement) => c.querySelector('.map-canvas-wrap > canvas') as HTMLCanvasElement
/** Where `ll` lands — THROUGH the globe for a far-side point, which is where it must not be drawn. */
const at = (ll: LatLon, kind: 'globe' | 'world' = 'globe', view: MapView3 = HOME) =>
  project(makeProjection(kind, ME, W, H, view), ll)!
/** Did `canvas` draw anything anchored within half a pixel of (x, y)? A circle's centre, a path's
 *  point, a translation or a rectangle's corner; a text's position. */
function drewAt(canvas: HTMLCanvasElement, x: number, y: number, kinds?: string[]): boolean {
  return (opsOf.get(canvas) ?? []).some((o) => {
    if (kinds && !kinds.includes(o.k)) return false
    const xy =
      o.k === 'fillText' || o.k === 'strokeText'
        ? [o.a[1], o.a[2]]
        : ['arc', 'moveTo', 'lineTo', 'translate', 'fillRect', 'rect'].includes(o.k)
          ? [o.a[0], o.a[1]]
          : null
    return !!xy && Math.hypot((xy[0] as number) - x, (xy[1] as number) - y) < 0.5
  })
}
/** How much light (0 to 255) the last picture laid on `canvas` has at (x, y): the aurora's, or the polar cap's. */
function lightAt(canvas: HTMLCanvasElement, x: number, y: number): number {
  for (const o of [...(opsOf.get(canvas) ?? [])].reverse()) {
    const src = o.k === 'drawImage' ? (o.a[0] as HTMLCanvasElement) : null
    const put = src && (opsOf.get(src) ?? []).filter((p) => p.k === 'putImageData').pop()
    if (!src || !put) continue
    const img = put.a[0] as { width: number; data: Uint8ClampedArray }
    const step = (o.a[3] as number) / img.width
    return img.data[(Math.floor(y / step) * img.width + Math.floor(x / step)) * 4 + 3]
  }
  return 0
}
/** Is one of `ops` anchored within half a pixel of (x, y)? */
const drawAt = (ops: Op[], x: number, y: number) =>
  ops.some((o) => Math.hypot((o.a[0] as number) - x, (o.a[1] as number) - y) < 0.5)
/** Texts drawn on any canvas (the base map's labels live on its own offscreen canvas). */
const texts = () =>
  [...opsOf.values()].flat().filter((o) => o.k === 'fillText').map((o) => String(o.a[0]))

const station = (call: string, grid: string): Station =>
  ({ call, grid, snr: -10, lastHeardSlot: 1, heardCount: 2, presence: 'active', worked: false }) as unknown as Station
const spot = (call: string, ll: LatLon): MapSpot =>
  ({ call, lat: ll.lat, lon: ll.lon, band: '20m', heardMe: false, ageSecs: 60, approx: false, freqMhz: 14.074, mode: 'FT8', entity: 'X' }) as unknown as MapSpot
const snap = (over: Partial<PropagationSnapshot>): PropagationSnapshot =>
  ({
    source: 'live',
    asOf: 1,
    spots: [],
    openings: [],
    dxpeditions: { workableNow: [] },
    spaceWx: { sfi: 150, kp: 2, aIndex: 5, xrayClass: 'B2', flare: false, xrayLong: 1e-7 },
    insights: [],
    ...over,
  }) as unknown as PropagationSnapshot
/** A live opening from an older station, with no typical distance: its wedge spans `bearingDeg` ±22.5° from the QTH, out
 *  to `maxKm` or 5,000 km. */
const opening = (band: string, mode: string, bearingDeg: number, maxKm: number): OpeningView =>
  ({ band, mode, octant: 'N', bearingDeg, maxKm, probability: 0.8, stations: 3, confidence: 'Likely', confidenceScore: 0.8, reciprocalPairs: 1, anomalyZ: 4, onsetSecs: 600, isNew: false, note: '' }) as OpeningView
/** The corners of an opening's far edge, left to right, as the map has always sampled it: 17 across 45°. */
const farEdge = (o: OpeningView) => Array.from({ length: 17 }, (_, i) => destinationPoint(ME, o.bearingDeg - 22.5 + (45 * i) / 16, Math.min(o.maxKm, 5_000)))
/** Turn the globe to face `to`, as the operator drags it (0.32° per pixel at zoom 1), with everything drawn before
 *  forgotten. */
async function face(canvas: HTMLCanvasElement, to: LatLon): Promise<MapView3> {
  const [dx, dy] = [(ME.lon - to.lon) / 0.32, (to.lat - ME.lat) / 0.32]
  for (const ops of opsOf.values()) ops.length = 0
  await act(async () => {
    fireEvent.pointerDown(canvas, { clientX: 1000, clientY: 1000, pointerId: 1 })
    fireEvent.pointerMove(canvas, { clientX: 1000 + dx, clientY: 1000 + dy, pointerId: 1 })
    fireEvent.pointerUp(canvas, { clientX: 1000 + dx, clientY: 1000 + dy, pointerId: 1 })
  })
  return { ...HOME, rotate: [-ME.lon + dx * 0.32, -ME.lat - dy * 0.32] }
}
/** The path an area on `canvas` was drawn with, from the beginPath before its first point at `p` to its fill. */
function pathThrough(canvas: HTMLCanvasElement, p: [number, number]): Op[] {
  const ops = opsOf.get(canvas) ?? []
  const i = ops.findIndex((o) => (o.k === 'moveTo' || o.k === 'lineTo') && Math.hypot((o.a[0] as number) - p[0], (o.a[1] as number) - p[1]) < 0.5)
  if (i < 0) return []
  const fill = ops.findIndex((o, j) => j > i && o.k === 'fill')
  return ops.slice(ops.map((o) => o.k).lastIndexOf('beginPath', i), fill < 0 ? undefined : fill)
}
/** The tags on `canvas` that read `label`, an opening's band and kind, as [label, middle x, middle y] and their box. */
const tagsOf = (canvas: HTMLCanvasElement, label: string) => {
  const ops = opsOf.get(canvas) ?? []
  return ops.flatMap((o, i) => {
    if (o.k !== 'roundRect') return []
    const words = ops.slice(i, i + 40).filter((x) => x.k === 'fillText').slice(0, 2).map((x) => x.a[0])
    const [x, y, w, h] = o.a as number[]
    return words.join(' ') === label ? [{ a: [label, x + w / 2, y + h / 2] as [string, number, number], box: { x0: x, y0: y, x1: x + w, y1: y + h } }] : []
  })
}
/** How far a box is from a point: 0 where it holds it. */
const gap = (b: { x0: number; y0: number; x1: number; y1: number }, [x, y]: readonly [number, number]) =>
  Math.hypot(Math.max(b.x0 - x, 0, x - b.x1), Math.max(b.y0 - y, 0, y - b.y1))

describe('the control: this test can see the far point, where the map shows it', () => {
  it('on the flat map, which shows the whole world, the far station IS drawn', async () => {
    layers(['stations'])
    const r = await mount({ projection: 'world', stations: [station('VK2FAR', 'QF56'), station('W9NEAR', 'EN61')] })
    const far = at(gridToLatLon('QF56')!, 'world')
    expect(drewAt(mapCanvas(r.container), far[0], far[1], ['arc']), 'the far station, on the flat map').toBe(true)
  })
  it('and the far point really is behind the globe', () => {
    const proj = makeProjection('globe', ME, W, H, HOME)
    expect(inView('globe', proj, FAR), 'Sydney, behind a globe centred on EN52').toBe(false)
    expect(inView('globe', proj, NEAR), 'Chicago, on its face').toBe(true)
    expect(inView('world', makeProjection('world', ME, W, H, HOME), FAR), 'the flat maps have no far side').toBe(true)
  })
  it('on the flat map, an opening wedge is drawn to its far edge, and named there', async () => {
    layers(['openings'])
    const o = opening('20m', 'F2', 340, 4_000)
    const r = await mount({ projection: 'world', prop: snap({ openings: [o] }) })
    const tip = at(farEdge(o)[8], 'world')
    expect(drewAt(mapCanvas(r.container), tip[0], tip[1], ['moveTo', 'lineTo']), 'the far edge, on the flat map').toBe(true)
    const [tag] = tagsOf(mapCanvas(r.container), '20m F2')
    const [lon, lat] = makeProjection('world', ME, W, H, HOME).invert!([(tag.box.x0 + tag.box.x1) / 2, (tag.box.y0 + tag.box.y1) / 2])!
    expect(haversineKm(ME, { lat, lon }), 'its name, past the far edge').toBeGreaterThan(4_000)
    expect(gap(tag.box, tip), 'and near it').toBeLessThan(25)
  })
  it('a wedge that runs down the map has its name below its far edge, off the fill, solid at any strength of the layer', async () => {
    localStorage.setItem('nexus.connect.intents', JSON.stringify({ dx: { layers: { openings: { visible: true, opacity: 0.3 } } } }))
    charW = 6
    const o = opening('6m', 'Sporadic-E', 180, 2_400)
    const r = await mount({ projection: 'world', prop: snap({ openings: [o] }) })
    const canvas = mapCanvas(r.container)
    const tip = at(farEdge(o)[8], 'world')
    const [tag] = tagsOf(canvas, '6m Sporadic-E')
    expect(tag.box.y0, 'below the far edge').toBeGreaterThan(tip[1])
    expect(gap(tag.box, tip)).toBeLessThan(25)
    const ops = opsOf.get(canvas)!
    const i = ops.findIndex((op, j) => op.k === 'roundRect' && ops.slice(j).find((x) => x.k === 'fillText')?.a[0] === '6m')
    for (const op of ops.slice(i, i + 20).filter((x) => ['fill', 'stroke', 'fillText'].includes(x.k)).slice(0, 4)) expect(op.alpha ?? 1, op.k).toBe(1)
  })
  it('the callsign tag and the names keep apart, and the tag takes a side off a wedge that runs up the map', async () => {
    layers(['openings'])
    charW = 6
    const boxes = (r: { container: HTMLElement }) => {
      const ops = opsOf.get(mapCanvas(r.container))!
      const last = ops.slice(ops.map((o) => o.k).lastIndexOf('clearRect'))
      return last.flatMap((op, i) => {
        const [x, y, w, h] = op.a as number[]
        return op.k === 'roundRect' ? [{ text: String(last.slice(i).find((q) => q.k === 'fillText')?.a[0]), box: { x0: x, y0: y, x1: x + w, y1: y + h } }] : []
      })
    }
    const own = async (openings: OpeningView[]) => {
      const all = boxes(await mount({ myCall: 'W1ABC', prop: snap({ openings }) }))
      cleanup()
      return { own: all.find((b) => b.text === 'W1ABC')!.box, names: all.filter((b) => /^\d+m$/.test(b.text)) }
    }
    const place = at(destinationPoint(ME, 0, 1_000))
    expect(gap((await own([])).own, place), 'CONTROL: with no wedge it stands above, over this place').toBe(0)
    expect(gap((await own([opening('6m', 'Sporadic-E', 0, 2_400)])).own, place)).toBeGreaterThan(5)
    const round = await own(['80m', '40m', '30m', '20m', '17m', '15m', '12m', '10m'].map((band, i) => opening(band, 'F2', i * 45, 800)))
    expect(round.names).toHaveLength(8)
    for (const { text, box: b } of round.names) expect(b.x0 >= round.own.x1 || b.x1 <= round.own.x0 || b.y0 >= round.own.y1 || b.y1 <= round.own.y0, text).toBe(true)
  })
  it('a name keeps off a panel that stands where it would', async () => {
    layers(['openings'])
    charW = 6
    const props = { projection: 'world', prop: snap({ openings: [opening('6m', 'Sporadic-E', 180, 2_400)] }) }
    const free = tagsOf(mapCanvas((await mount(props)).container), '6m Sporadic-E').slice(-1)[0].box
    cleanup()
    // A real observer calls back once for each panel it starts on.
    vi.stubGlobal('ResizeObserver', class extends RO {
      constructor(private readonly tell: () => void) { super() }
      observe(el?: Element) { if (el?.parentElement?.classList.contains('map-canvas-wrap') && el.tagName !== 'CANVAS') this.tell() }
    })
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const [x, y, w, h] = this.classList.contains('map-canvas-wrap') ? [0, 0, W, H]
        : this.parentElement?.classList.contains('map-canvas-wrap') && this.tagName !== 'CANVAS' ? [free.x0, free.y0, free.x1 - free.x0, free.y1 - free.y0] : [0, 0, 0, 0]
      return { left: x, top: y, right: x + w, bottom: y + h, width: w, height: h, x, y } as DOMRect
    })
    const canvas = mapCanvas((await mount(props)).container)
    const { box } = tagsOf(canvas, '6m Sporadic-E').slice(-1)[0]
    expect(box.x0 >= free.x1 || box.x1 <= free.x0 || box.y0 >= free.y1 || box.y1 <= free.y0, 'clear of the panel').toBe(true)
  })
})

describe('on the Globe, a far-side marker is not drawn through the planet — and a near-side one is', () => {
  it('stations (my decodes)', async () => {
    layers(['stations'])
    const r = await mount({ stations: [station('VK2FAR', 'QF56'), station('W9NEAR', 'EN61')] })
    const canvas = mapCanvas(r.container)
    const far = at(gridToLatLon('QF56')!)
    const near = at(gridToLatLon('EN61')!)
    expect(drewAt(canvas, near[0], near[1], ['arc']), 'the near station').toBe(true)
    expect(drewAt(canvas, far[0], far[1], ['arc']), 'the far station, through the globe').toBe(false)
    fireEvent.pointerMove(canvas, { clientX: far[0], clientY: far[1] })
    expect(r.container.querySelector('.map-hover'), 'a card for a station behind the planet').toBeNull()
    fireEvent.pointerMove(canvas, { clientX: near[0], clientY: near[1] })
    expect(r.container.querySelector('.map-hover')?.textContent, 'CONTROL: the near station hovers').toContain('W9NEAR')
  })

  it('live spots', async () => {
    layers(['liveSpots'])
    const r = await mount({ prop: snap({ spots: [spot('VK2FAR', FAR), spot('W9NEAR', NEAR)] }) })
    const far = at(FAR)
    const near = at(NEAR)
    expect(drewAt(mapCanvas(r.container), near[0], near[1], ['arc']), 'the near spot').toBe(true)
    expect(drewAt(mapCanvas(r.container), far[0], far[1], ['arc']), 'the far spot, through the globe').toBe(false)
  })

  it('a far-side spot cannot be hovered through the globe either', async () => {
    layers(['liveSpots'])
    const r = await mount({ prop: snap({ spots: [spot('VK2FAR', FAR), spot('W9NEAR', NEAR)] }) })
    const canvas = mapCanvas(r.container)
    const far = at(FAR)
    fireEvent.pointerMove(canvas, { clientX: far[0], clientY: far[1] })
    expect(r.container.querySelector('.map-hover'), 'a card for a spot behind the planet').toBeNull()
    const near = at(NEAR)
    fireEvent.pointerMove(canvas, { clientX: near[0], clientY: near[1] })
    expect(r.container.querySelector('.map-hover')?.textContent, 'CONTROL: the near spot hovers').toContain('W9NEAR')
  })

  it('the band heat glow of the live spots', async () => {
    layers(['heat'])
    await mount({ prop: snap({ spots: [spot('VK2FAR', FAR), spot('W9NEAR', NEAR)] }) })
    // The glow's own offscreen canvas, a third of the map's size, and its last frame.
    const heat = [...opsOf.keys()].find((c) => c.width === Math.floor(W / 3) && c.height === Math.floor(H / 3))!
    const ops = opsOf.get(heat) ?? []
    const splats = ops.slice(ops.map((o) => o.k).lastIndexOf('clearRect')).filter((o) => o.k === 'arc')
    const near = at(NEAR)
    expect(drawAt(splats, near[0] / 3, near[1] / 3), 'CONTROL: the near spot glows').toBe(true)
    expect(splats.length, 'glows drawn: the near spot’s alone, none through the globe').toBe(1)
  })

  it('DXpeditions', async () => {
    layers(['dxped'])
    const card = (call: string, brg: number, km: number) =>
      ({ call, entity: 'X', need: 'Atno', band: '20m', bearingDeg: brg, distanceKm: km, octant: 'W', status: 'WorkNow', likelihood: 'Good', likelihoodScore: 0.7, liveConfirmed: false, howToCall: '', windowHint: '', priority: 1 }) as unknown as WorkableCard
    const r = await mount({ prop: snap({ dxpeditions: { workableNow: [card('FAR1X', 270, 15_000), card('NEAR1X', 90, 1_000)] } as never }) })
    const far = at(destinationPoint(ME, 270, 15_000))
    const near = at(destinationPoint(ME, 90, 1_000))
    expect(drewAt(mapCanvas(r.container), near[0], near[1], ['fillText']), 'the near DXpedition').toBe(true)
    expect(drewAt(mapCanvas(r.container), far[0], far[1], ['fillText']), 'the far DXpedition, through the globe').toBe(false)
  })

  it('parks on the air', async () => {
    layers(['ota'])
    const park = (activator: string, ll: LatLon) => ({ program: 'POTA', reference: 'X-0001', name: 'Park', activator, freqMhz: 14.074, mode: 'SSB', lat: ll.lat, lon: ll.lon, approx: false, ageSecs: 60, newRef: true })
    const r = await mount({ ota: [park('VK2FAR', FAR), park('W9NEAR', NEAR)] })
    // The triangle's apex, 5 px above the park.
    const far = at(FAR)
    const near = at(NEAR)
    expect(drewAt(mapCanvas(r.container), near[0], near[1] - 5, ['moveTo']), 'the near park').toBe(true)
    expect(drewAt(mapCanvas(r.container), far[0], far[1] - 5, ['moveTo']), 'the far park, through the globe').toBe(false)
  })

  it('APRS stations', async () => {
    layers(['aprs'])
    const now = 1_790_000_000
    const aprs = (call: string, ll: LatLon) =>
      ({ call, lat: ll.lat, lon: ll.lon, symbolTable: '/', symbolCode: '-', kind: 'position', text: '', speedKnots: null, courseDeg: null, path: [], raw: '', lastHeardUnix: now, lastRfUnix: now, lastInetUnix: null, sourceKind: 'rf', packets: 1, firstHeardUnix: now, wx: null }) as unknown as AprsStation
    const r = await mount({ aprs: [aprs('VK2FAR', FAR), aprs('W9NEAR', NEAR)], aprsNowSec: now })
    const far = at(FAR)
    const near = at(NEAR)
    expect(drewAt(mapCanvas(r.container), near[0], near[1], ['arc']), 'the near APRS station').toBe(true)
    expect(drewAt(mapCanvas(r.container), far[0], far[1], ['arc']), 'the far APRS station, through the globe').toBe(false)
  })

  it('satellites: the bird, and its trail', async () => {
    layers(['sats'])
    vi.useFakeTimers({ now: DUSK })
    const t0 = DUSK / 1000
    // Each bird's ground track: three points around its position, a minute apart, now in the middle.
    const track = (ll: LatLon): [number, number, number][] => [
      [t0 - 60, ll.lat - 1, ll.lon - 2],
      [t0, ll.lat, ll.lon],
      [t0 + 60, ll.lat + 1, ll.lon + 2],
    ]
    const bird = (name: string, ll: LatLon) => ({ name, norad: null, lat: ll.lat, lon: ll.lon, altKm: 420, footprintKm: 2200, track: track(ll), amateur: true, status: 'alive', classes: ['fm'] })
    feeds.sats = { tleAgeDays: 1, usableCount: 2, agingCount: 0, heldBackCount: 0, tleFetchedAt: 0, tleSource: 'bundled', birds: [bird('FARBIRD', FAR), bird('NEARBIRD', NEAR)] } as unknown as SatView
    const r = await mount()
    const canvas = mapCanvas(r.container)
    const far = at(FAR)
    const near = at(NEAR)
    expect(drewAt(canvas, near[0], near[1], ['translate']), 'the near bird').toBe(true)
    expect(drewAt(canvas, far[0], far[1], ['translate']), 'the far bird, through the globe').toBe(false)
    const farTrail = at({ lat: FAR.lat + 1, lon: FAR.lon + 2 })
    const nearTrail = at({ lat: NEAR.lat + 1, lon: NEAR.lon + 2 })
    expect(drewAt(canvas, nearTrail[0], nearTrail[1], ['lineTo']), 'the near bird’s track').toBe(true)
    expect(drewAt(canvas, farTrail[0], farTrail[1], ['lineTo']), 'the far bird’s track, through the globe').toBe(false)
  })

  it('a chased bird behind the globe: the part of its footprint on the face is still drawn', async () => {
    layers(['sats'])
    // 11 000 km west of EN52, 99° round the planet: the bird is behind the limb, and its 2 200 km
    // footprint reaches back over it. The footprint is an area, which the map clips at the horizon.
    const ll = destinationPoint(ME, 270, 11_000)
    const bird = { name: 'FARBIRD', norad: null, lat: ll.lat, lon: ll.lon, altKm: 420, footprintKm: 2200, track: [], amateur: true, status: 'alive', classes: ['fm'] }
    feeds.sats = { tleAgeDays: 1, usableCount: 1, agingCount: 0, heldBackCount: 0, tleFetchedAt: 0, tleSource: 'bundled', birds: [bird] } as unknown as SatView
    localStorage.setItem('nexus.sats.chasing', JSON.stringify(['FARBIRD']))
    const r = await mount()
    expect(inView('globe', makeProjection('globe', ME, W, H, HOME), ll), 'CONTROL: the bird is behind the globe').toBe(false)
    // A chased bird's footprint ring is the one dashed [4, 4].
    const ops = opsOf.get(mapCanvas(r.container)) ?? []
    const dash = ops.map((o) => o.k === 'setLineDash' && JSON.stringify(o.a[0]) === '[4,4]').lastIndexOf(true)
    const stroke = ops.findIndex((o, i) => i > dash && o.k === 'stroke')
    const ring = dash < 0 ? [] : ops.slice(dash, stroke).filter((o) => o.k === 'moveTo' || o.k === 'lineTo')
    expect(ring.length, 'the part of its footprint facing the viewer').toBeGreaterThan(0)
  })

  it('ionosonde MUF diamonds, drawn and hovered', async () => {
    layers(['muf'])
    const sonde = (ll: LatLon) => ({ lat: ll.lat, lon: ll.lon, mufMhz: 14, fof2Mhz: 5, ageSecs: 60, confidence: 1 })
    const r = await mount({ muf: [sonde(FAR), sonde(NEAR)] })
    const canvas = mapCanvas(r.container)
    // The diamond's top point, 3.8 px above the sonde.
    const far = at(FAR)
    const near = at(NEAR)
    expect(drewAt(canvas, near[0], near[1] - 3.8, ['moveTo']), 'the near sonde').toBe(true)
    expect(drewAt(canvas, far[0], far[1] - 3.8, ['moveTo']), 'the far sonde, through the globe').toBe(false)
    fireEvent.pointerMove(canvas, { clientX: far[0], clientY: far[1] })
    expect(r.container.querySelector('.map-hover'), 'a card for a sonde behind the planet').toBeNull()
  })

  it('the aurora oval', async () => {
    layers(['aurora'])
    // A current forecast: an undated oval draws nothing (capsNow `auroraPicture` fails closed).
    feeds.aurora = { points: [{ ...FAR, prob: 50 }, { ...NEAR, prob: 50 }], observedAt: null, forecastAt: Math.floor(Date.now() / 1000) + 1800 }
    const r = await mount()
    const far = at(FAR)
    const near = at(NEAR)
    expect(lightAt(mapCanvas(r.container), near[0], near[1]), 'the near aurora point').toBeGreaterThan(30)
    expect(lightAt(mapCanvas(r.container), far[0], far[1]), 'the far aurora point, through the globe').toBe(0)
  })

  it('the proton polar cap', async () => {
    layers(['pca'])
    // A held proton event (fresh, dated, S2; the shack's `protonEvent`): anything else draws no cap.
    feeds.pca = { j10: 100, a30Day: 5, a30Night: 2, cutoffDeg: 60, points: [{ ...FAR, db30: 5 }, { ...NEAR, db30: 5 }], protonsAt: Math.floor(Date.now() / 1000) - 300, protonEvent: true, protonEventUntil: Math.floor(Date.now() / 1000) + 1500 }
    const r = await mount()
    const far = at(FAR)
    const near = at(NEAR)
    expect(lightAt(mapCanvas(r.container), near[0], near[1]), 'the near PCA point').toBeGreaterThan(30)
    expect(lightAt(mapCanvas(r.container), far[0], far[1]), 'the far PCA point, through the globe').toBe(0)
  })

  it('the flare field: only the sunlit samples on the face of the globe are splatted', async () => {
    layers(['flare'])
    vi.useFakeTimers({ now: DUSK })
    await mount({ xrayLong: 2e-4 })
    const proj = makeProjection('globe', ME, W, H, HOME)
    const samples = flareField(DUSK, 2e-4)
    const facing = samples.filter((s) => inView('globe', proj, { lat: s.lat, lon: s.lon }))
    expect(samples.length - facing.length, 'CONTROL: at this hour part of the sunlit side is behind the globe').toBeGreaterThan(0)
    // The field's own offscreen canvas, a third of the map's size.
    const field = [...opsOf.keys()].find((c) => c.width === Math.floor(W / 3) && c.height === Math.floor(H / 3))!
    // The last frame the field was drawn in: everything after its last clear.
    const ops = opsOf.get(field) ?? []
    const last = ops.map((o) => o.k).lastIndexOf('clearRect')
    const splats = ops.slice(last).filter((o) => o.k === 'arc')
    expect(splats.length, 'splats drawn: one per sunlit sample the globe shows').toBe(facing.length)
  })

  it('my own QTH, when the globe is turned away from it (the satellite detail globe centres on the bird)', async () => {
    const bird = (name: string, ll: LatLon) => ({ name, norad: null, lat: ll.lat, lon: ll.lon, altKm: 420, footprintKm: 2200, track: [], amateur: true, status: 'alive', classes: ['fm'] })
    feeds.sats = { tleAgeDays: 1, usableCount: 1, agingCount: 0, heldBackCount: 0, tleFetchedAt: 0, tleSource: 'bundled', birds: [bird('FARBIRD', FAR), bird('NEARBIRD', NEAR)] } as unknown as SatView
    const qthMark = (c: HTMLCanvasElement, view: MapView3) => {
      const p = at(ME, 'globe', view)
      return (opsOf.get(c) ?? []).some((o) => o.k === 'arc' && Math.hypot((o.a[0] as number) - p[0], (o.a[1] as number) - p[1]) < 0.5)
    }
    const away = await mount({ embedded: { focusSat: 'FARBIRD' } })
    expect(qthMark(mapCanvas(away.container), { ...HOME, rotate: [-FAR.lon, -FAR.lat] }), 'the QTH, drawn through the globe').toBe(false)
    cleanup()
    opsOf.clear()
    const toward = await mount({ embedded: { focusSat: 'NEARBIRD' } })
    expect(qthMark(mapCanvas(toward.container), { ...HOME, rotate: [-NEAR.lon, -NEAR.lat] }), 'CONTROL: facing it, the QTH is drawn').toBe(true)
  })

  it('the long path of a selected station: the stretch behind the globe is not drawn across its face', async () => {
    layers(['stations', 'paths'])
    const r = await mount({ stations: [station('W9NEAR', 'EN61')], selectedCall: 'W9NEAR' })
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'LP' })))
    const canvas = mapCanvas(r.container)
    // The long path's own samples, as the map takes them (features/pathRibbon: the rest of the great
    // circle from the exact reciprocal bearing).
    const sll = gridToLatLon('EN61')!
    const proj = makeProjection('globe', ME, W, H, HOME)
    const samples = ribbonLines(ME, sll).find((l) => l.route === 'long')!.points
    const facing = samples.filter((s) => inView('globe', proj, s))
    expect(samples.length - facing.length, 'CONTROL: most of a long path is behind the globe').toBeGreaterThan(10)
    // The long path's stroke — its dashes are the [5, 4] pattern — draws one point per sample it
    // shows. Counted rather than looked up by position: near the horizon a point behind the globe and
    // one in front of it land on the same pixel, so "was something drawn there" cannot tell them apart.
    const ops = opsOf.get(canvas) ?? []
    const dash = ops.map((o) => o.k === 'setLineDash' && JSON.stringify(o.a[0]) === '[5,4]').lastIndexOf(true)
    const stroke = ops.findIndex((o, i) => i > dash && o.k === 'stroke')
    const drawn = ops.slice(dash, stroke).filter((o) => o.k === 'moveTo' || o.k === 'lineTo')
    expect(dash, 'CONTROL: the long path was drawn').toBeGreaterThan(-1)
    expect(drawn.length, 'points of the long path drawn: only those facing the viewer').toBe(facing.length)
    for (const s of facing) {
      const p = at(s)
      expect(drawAt(drawn, p[0], p[1]), `the facing sample at ${s.lat.toFixed(1)}, ${s.lon.toFixed(1)}`).toBe(true)
    }
  })

  it('a roster whose only station is behind the globe is not called empty', async () => {
    layers(['stations'])
    const hint = (c: HTMLElement) => [...c.querySelectorAll('.map-empty-hint')].find((e) => /Nothing decoded with a grid yet/.test(e.textContent ?? ''))
    const r = await mount({ stations: [station('VK2FAR', 'QF56')] })
    expect(hint(r.container), 'the empty line, with one located behind the planet').toBeUndefined()
    cleanup()
    const empty = await mount({ stations: [] })
    expect(hint(empty.container), 'CONTROL: with none located, the hint is there').toBeDefined()
  })

  it('the grid labels on the base map (Maidenhead fields)', async () => {
    // Big enough that a 20° field clears the 70 px the labels need.
    W = 1400
    H = 1000
    layers(['gridLabels'])
    await mount()
    expect(texts(), 'CONTROL: the near field is labelled').toContain('EN')
    expect(texts(), 'Sydney’s field, labelled through the globe').not.toContain('QF')
  })

  it('the grid-square labels of a zoomed-in globe (Maidenhead squares)', async () => {
    // A wall display, the globe turned to centre 45°S 0°E and zoomed in twice: a field this close
    // is labelled square by square, and some of its squares are behind the planet's limb.
    W = 3840
    H = 2160
    layers(['gridLabels'])
    const r = await mount()
    const canvas = mapCanvas(r.container)
    // The drag the map turns 0.32° per pixel at zoom 1: EN52's centre to 45°S 0°E.
    const dx = -278.125
    const dy = -273.4375
    fireEvent.pointerDown(canvas, { clientX: 1000, clientY: 1000, pointerId: 1 })
    fireEvent.pointerMove(canvas, { clientX: 1000 + dx, clientY: 1000 + dy, pointerId: 1 })
    fireEvent.pointerUp(canvas, { clientX: 1000 + dx, clientY: 1000 + dy, pointerId: 1 })
    const zoomIn = () => act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Zoom in' })))
    await zoomIn()
    // Only what is drawn at the final view counts.
    for (const ops of opsOf.values()) ops.length = 0
    await zoomIn()
    const view: MapView3 = { zoom: 1 * 1.3 * 1.3, rotate: [-ME.lon + dx * 0.32, -ME.lat - dy * 0.32], panX: 0, panY: 0 }
    const proj = makeProjection('globe', ME, W, H, view)
    const squares = [...new Set(texts().filter((t) => /^[A-R]{2}\d\d$/.test(t)))]
    expect(squares.length, 'CONTROL: zoomed in this far, the squares are labelled').toBeGreaterThan(0)
    // The fields labelled square by square, and every square of them that lands on the screen.
    const fields = new Set(squares.map((q) => q.slice(0, 2)))
    const onScreen: string[] = []
    for (const f of fields) {
      for (let i = 0; i < 100; i++) {
        const q = `${f}${Math.floor(i / 10)}${i % 10}`
        const p = project(proj, gridToLatLon(q)!)!
        if (p[0] >= 0 && p[0] <= W && p[1] >= 0 && p[1] <= H) onScreen.push(q)
      }
    }
    const behind = onScreen.filter((q) => !inView('globe', proj, gridToLatLon(q)!))
    expect(behind.length, 'CONTROL: some squares of those fields are behind the globe, over the screen').toBeGreaterThan(0)
    expect(squares.filter((q) => behind.includes(q)), 'squares labelled through the globe').toEqual([])
  })

  it('the CQ-zone numbers', async () => {
    layers(['cqzones'])
    const zone = (n: number, ll: LatLon) => ({
      type: 'Feature',
      properties: { cq_zone_number: n, cq_zone_name: `Z${n}`, cq_zone_name_loc: [ll.lat, ll.lon] },
      geometry: { type: 'Polygon', coordinates: [[[ll.lon - 1, ll.lat - 1], [ll.lon + 1, ll.lat - 1], [ll.lon + 1, ll.lat + 1], [ll.lon - 1, ll.lat - 1]]] },
    })
    vi.stubGlobal('fetch', vi.fn(async () => ({ json: async () => ({ type: 'FeatureCollection', features: [zone(30, FAR), zone(4, NEAR)] }) })))
    await mount()
    expect(texts(), 'CONTROL: the near zone is numbered').toContain('4')
    expect(texts(), 'the far zone, numbered through the globe').not.toContain('30')
  })

  it('the opening sectors: a wedge reaching behind the globe stops at its horizon, and is named on the part that shows', async () => {
    layers(['openings'])
    charW = 6
    // An opening to the east, 5,000 km (45°) long, on a globe turned until home is 60° from its middle: its far edge is behind.
    const o = opening('20m', 'F2', 90, 15_000)
    const r = await mount({ prop: snap({ openings: [o] }) })
    const canvas = mapCanvas(r.container)
    const view = await face(canvas, destinationPoint(ME, 270, 6_670))
    const proj = makeProjection('globe', ME, W, H, view)
    const edge = farEdge(o)
    expect(inView('globe', proj, ME), 'CONTROL: home faces the viewer').toBe(true)
    expect(edge.filter((ll) => inView('globe', proj, ll)), 'CONTROL: the whole far edge is behind the globe').toEqual([])
    // Between the two radials: a radial's own end lands on that radial's line, where its facing part is drawn.
    for (const ll of edge.slice(1, -1)) {
      const p = at(ll, 'globe', view)
      expect(drewAt(canvas, p[0], p[1], ['moveTo', 'lineTo']), `the far edge at ${ll.lat.toFixed(1)}, ${ll.lon.toFixed(1)}, through the globe`).toBe(false)
    }
    // What faces the viewer is still drawn: from the QTH out to the horizon, between the wedge's own radials.
    const wedge = pathThrough(canvas, at(ME, 'globe', view))
    expect(wedge.length, 'the facing part of the wedge, from the QTH').toBeGreaterThan(0)
    const R = (Math.min(W, H) / 2) * 0.92
    const limb = wedge
      .filter((op) => op.k === 'moveTo' || op.k === 'lineTo')
      .map((op) => [(op.a[0] as number) - W / 2, (op.a[1] as number) - H / 2] as const)
      .filter(([x, y]) => Math.abs(Math.hypot(x, y) - R) < 0.5)
    expect(limb.length, 'the facing part of the wedge, out to the horizon').toBeGreaterThan(0)
    const outside = limb.filter(([x, y]) => {
      const [lon, lat] = proj.invert!([W / 2 + x * 0.99999, H / 2 + y * 0.99999])!
      return Math.abs(bearingDeg(ME, { lat, lon }) - o.bearingDeg) > 25
    })
    expect(outside.length, "the horizon it fills to, between its radials (not the rest of the globe's)").toBe(0)
    // Its name: once a frame, inside the map, its middle on the wedge's own facing ground.
    const tags = tagsOf(canvas, '20m F2')
    expect(tags.length, 'named').toBeGreaterThan(0)
    for (const t of tags) {
      const b = t.box
      expect(b.x0 >= 0 && b.y0 >= 0 && b.x1 <= W && b.y1 <= H, 'inside the map').toBe(true)
      // Its far edge is behind the globe: its tag stands on the part that shows, or is joined to that by a line.
      const ops = opsOf.get(canvas) ?? []
      const on = ops.flatMap((op, i) => {
        const [from, to] = [op.a as number[], ops[i + 1]?.a as number[]]
        const starts = op.k === 'moveTo' && ops[i + 1]?.k === 'lineTo' && ops[i + 2]?.k === 'stroke' && from[0] >= b.x0 && from[0] <= b.x1 && from[1] >= b.y0 && from[1] <= b.y1
        return starts ? [proj.invert!([to[0], to[1]])!] : []
      })
      if (on.length === 0) on.push(proj.invert!([(b.x0 + b.x1) / 2, (b.y0 + b.y1) / 2])!)
      for (const [lon, lat] of on) expect(Math.abs(bearingDeg(ME, { lat, lon }) - o.bearingDeg), 'on the wedge').toBeLessThan(23)
    }
  })

  it('the opening sectors, on a globe turned away from the QTH: neither the wedge nor its tag', async () => {
    layers(['openings'])
    const o = opening('2m', 'Tropo', 90, 1_200)
    const r = await mount({ prop: snap({ openings: [o] }) })
    const canvas = mapCanvas(r.container)
    expect(drewAt(canvas, at(ME)[0], at(ME)[1], ['moveTo', 'lineTo']), 'CONTROL: facing the QTH, its wedge is drawn').toBe(true)
    expect(tagsOf(canvas, '2m Tropo').length, 'CONTROL: and named').toBeGreaterThan(0)
    // Australia, 140° from EN52.
    const view = await face(canvas, { lat: -25, lon: 135 - 360 })
    expect((opsOf.get(canvas) ?? []).some((op) => op.k === 'drawImage'), 'CONTROL: the turned globe was drawn').toBe(true)
    const proj = makeProjection('globe', ME, W, H, view)
    const corners = [ME, ...farEdge(o)]
    expect(corners.filter((ll) => inView('globe', proj, ll)), 'CONTROL: the whole wedge is behind the turned globe').toEqual([])
    for (const ll of corners) {
      const p = at(ll, 'globe', view)
      expect(drewAt(canvas, p[0], p[1], ['moveTo', 'lineTo']), `the wedge's corner at ${ll.lat.toFixed(1)}, ${ll.lon.toFixed(1)}, through the globe`).toBe(false)
    }
    expect(tagsOf(canvas, '2m Tropo'), 'its name, through the globe').toEqual([])
    const traced = (opsOf.get(canvas) ?? []).filter((op) => op.k === 'moveTo' || op.k === 'lineTo')
    expect(traced.length, 'any outline at all on the face of the turned globe, the wedge being wholly behind it').toBe(0)
  })

  it('the opening sectors, on a globe turned until only the end of a wedge shows: named there', async () => {
    layers(['openings'])
    charW = 6
    const o = opening('20m', 'F2', 90, 5_000)
    const r = await mount({ prop: snap({ openings: [o] }) })
    const canvas = mapCanvas(r.container)
    // 100° out along the wedge's own line: home is behind the globe, the far edge on its face.
    const view = await face(canvas, destinationPoint(ME, 90, 11_120))
    const proj = makeProjection('globe', ME, W, H, view)
    expect(inView('globe', proj, ME), 'CONTROL: the QTH is behind the turned globe').toBe(false)
    const tip = at(farEdge(o)[8], 'globe', view)
    expect(inView('globe', proj, farEdge(o)[8]), 'CONTROL: the far edge is on its face').toBe(true)
    const tags = tagsOf(canvas, '20m F2')
    expect(tags.length, 'the end of the wedge that shows, named').toBeGreaterThan(0)
    for (const t of tags) expect(gap(t.box, tip), 'at its far edge').toBeLessThan(25)
  })

  it('a hover on a wedge or on its name says what it is; a spot on it still says its own', async () => {
    layers(['openings', 'liveSpots'])
    localStorage.setItem('nexus.units', 'metric')
    charW = 6
    const o = { ...opening('20m', 'Unknown', 90, 9_000), octant: 'E', stations: 12, typicalKm: 2_000 }
    const r = await mount({ prop: snap({ openings: [o], spots: [spot('W9NEAR', destinationPoint(ME, 90, 1_100))] }) })
    const canvas = mapCanvas(r.container)
    const card = () => r.container.querySelector('.map-hover')?.textContent ?? null
    const over = (x: number, y: number) => fireEvent.pointerMove(canvas, { clientX: x, clientY: y })
    const mid = at(destinationPoint(ME, 90, 1_500))
    over(mid[0], mid[1])
    expect(card()).toBe('20m open · E (90°) · 12 stations\n8 of 10 stations are within 2000 km, the farthest is at 9000 km\nNexus cannot tell which kind of opening this is')
    const name = tagsOf(canvas, '20m open').slice(-1)[0]
    over(300, 390)
    expect(card(), 'CONTROL: off the wedge, no card').toBeNull()
    over(name.a[1] as number, name.a[2] as number)
    expect(card(), 'on its name').toContain('20m open')
    const near = at(destinationPoint(ME, 90, 1_100))
    over(near[0], near[1])
    expect(card(), 'a spot on the wedge wins').toContain('W9NEAR')
    expect(card()).not.toContain('20m open')
  })

  it('a click on a spot under a name selects the spot', async () => {
    layers(['openings', 'liveSpots'])
    charW = 6
    // So many spots on the wedge and past it that its name must stand on some.
    const spots = Array.from({ length: 1_600 }, (_, i) => spot(`W${i}X`, destinationPoint(ME, (i % 40) * 9, 100 + Math.floor(i / 40) * 130)))
    const onSelectCall = vi.fn()
    const r = await mount({ prop: snap({ openings: [opening('20m', 'F2', 90, 2_400)], spots }), onSelectCall })
    const canvas = mapCanvas(r.container)
    const { box } = tagsOf(canvas, '20m F2').slice(-1)[0]
    const under = spots.filter((s) => {
      const [x, y] = at(s)
      return x > box.x0 && x < box.x1 && y > box.y0 && y < box.y1
    })
    expect(under.length, 'CONTROL: the name covers spots').toBeGreaterThan(0)
    const [x, y] = at(under[0])
    fireEvent.pointerDown(canvas, { clientX: x, clientY: y, pointerId: 1 })
    fireEvent.pointerUp(canvas, { clientX: x, clientY: y, pointerId: 1 })
    expect(onSelectCall).toHaveBeenCalledWith(expect.stringMatching(/^W\d+X$/))
  })
})
