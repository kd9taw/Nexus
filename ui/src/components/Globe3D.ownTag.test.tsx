// @vitest-environment jsdom
//
// YOUR OWN STATION ON THE 3-D GLOBE: the 2-D maps' callsign tag, drawn with each frame of the scene, gone while the
// station is behind the globe, and never in the pointer's way; and the globe's keys, which stand after the globe in
// the page (before it, its canvas was painted over them). `react-globe.gl` is a stub with a real three.js scene and
// camera; the frame is the scene's own `onBeforeRender`, called as the renderer calls it.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { forwardRef, useEffect, useImperativeHandle } from 'react'
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import type { ComponentProps } from 'react'
import * as THREE from 'three'

vi.mock('../api', () => ({
  getAurora: vi.fn(async () => []),
  getPca: vi.fn(async () => null),
  getSatellites: vi.fn(async () => null),
  getSatTrackStatus: vi.fn(async () => null),
}))
vi.mock('three/examples/jsm/postprocessing/UnrealBloomPass.js', () => ({
  UnrealBloomPass: class {
    setSize() {}
    dispose() {}
  },
}))
/** three-globe's own placing of a latitude and longitude on its sphere of radius 100. */
const coords = vi.hoisted(() => (lat: number, lng: number, alt = 0) => {
  const phi = ((90 - lat) * Math.PI) / 180
  const theta = ((90 - lng) * Math.PI) / 180
  const r = 100 * (1 + alt)
  return { x: r * Math.sin(phi) * Math.cos(theta), y: r * Math.cos(phi), z: r * Math.sin(phi) * Math.sin(theta) }
})
const scene = vi.hoisted(() => ({ now: null as unknown }))
type Dot = { call: string; lat: number; lng: number; __threeObjHtml: THREE.Object3D }
/** The spots handed to the globe, each with its scene object as three-globe hangs it on. */
const dots = vi.hoisted(() => ({ now: [] as unknown[] }))
vi.mock('react-globe.gl', async () => {
  const T = await import('three')
  scene.now = new T.Scene()
  const controls = Object.assign(new T.EventDispatcher<Record<string, object>>(), { autoRotate: false, autoRotateSpeed: 0, connect() {}, disconnect() {} })
  const fake = {
    lights: () => [],
    getCoords: coords,
    toGeoCoords: ({ x, y, z }: { x: number; y: number; z: number }) => ({ lat: 90 - (Math.acos(y / Math.hypot(x, y, z)) * 180) / Math.PI, lng: 90 - (Math.atan2(z, x) * 180) / Math.PI }),
    scene: () => scene.now,
    postProcessingComposer: () => ({ addPass() {}, passes: [] }),
    camera: () => ({ near: 0.05, updateProjectionMatrix: () => {} }),
    controls: () => controls,
    renderer: () => ({ domElement: document.createElement('canvas'), getContext: () => ({ isContextLost: () => false }), dispose() {}, forceContextLoss() {} }),
    pointOfView: () => ({ lat: 0, lng: 0, altitude: 2.2 }),
    pauseAnimation() {},
    resumeAnimation() {},
  }
  const Globe = forwardRef<unknown, Record<string, unknown>>(function Globe(props, ref) {
    useImperativeHandle(ref, () => fake, [])
    useEffect(() => {
      ;(props.onGlobeReady as () => void)()
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [])
    dots.now = props.htmlElementsData as unknown[]
    for (const d of dots.now as Dot[]) {
      if (d.__threeObjHtml) continue
      const p = coords(d.lat, d.lng, props.htmlAltitude as number)
      d.__threeObjHtml = new T.Object3D()
      d.__threeObjHtml.position.set(p.x, p.y, p.z)
    }
    return <div data-testid="globe" />
  })
  return { default: Globe }
})

import Globe3D from './Globe3D'
import { css, loadSheets } from '../cssCascade.testkit'

let ops: { k: string; a: unknown[]; ink?: unknown; alpha?: unknown }[] = []
beforeEach(() => {
  localStorage.clear()
  ops = []
  ;(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  const ctxs = new WeakMap<HTMLCanvasElement, unknown>()
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
    if (!ctxs.has(this)) {
      const own = () => this.classList.contains('globe3d-own')
      ctxs.set(this, new Proxy({ getExtension: () => null } as Record<string | symbol, unknown>, {
        get: (t, k) => (k in t ? t[k] : (...a: unknown[]) => {
          if (own() && k === 'clearRect') ops = []
          if (own()) ops.push({ k: String(k), a, ink: t.strokeStyle, alpha: t.globalAlpha })
          return k === 'measureText' ? { width: String(a[0]).length * 7 } : { addColorStop() {} }
        }),
      }))
    }
    return ctxs.get(this) as RenderingContext
  })
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(800)
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(600)
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

async function mount(props: Partial<ComponentProps<typeof Globe3D>> = {}) {
  let view!: ReturnType<typeof render>
  await act(async () => {
    view = render(<Globe3D myGrid="EN52" myCall="W1ABC" prop={null} selectedCall={null} onSelectCall={() => {}} {...props} />)
  })
  return view.container
}
/** One frame, the camera over (lat, lon). */
function frame(lat: number, lon: number) {
  const cam = new THREE.PerspectiveCamera(50, 800 / 600, 0.1, 2000)
  const c = coords(lat, lon, 2.2)
  cam.position.set(c.x, c.y, c.z)
  cam.lookAt(0, 0, 0)
  cam.updateMatrixWorld()
  const s = scene.now as THREE.Scene
  ;(s.onBeforeRender as unknown as (r: unknown, s: unknown, c: unknown) => void)(null, s, cam)
}
const spotsAt = (...at: [string, number, number][]) => ({
  prop: {
    source: 'live', asOf: 1, openings: [], dxpeditions: { workableNow: [] },
    spots: at.map(([call, lat, lon]) => ({ call, lat, lon, band: '20m', heardMe: false, ageSecs: 60, approx: false, freqMhz: 14.074, mode: 'FT8' })),
  } as never,
})
const tags = () => ops.flatMap((o, i) => (o.k === 'roundRect' ? [String(ops.slice(i).find((x) => x.k === 'fillText')?.a[0])] : []))

describe('the callsign tag on the 3-D globe', () => {
  it('stands at the station, and moves with the camera', async () => {
    await mount()
    frame(42.5, -89)
    expect(tags()).toEqual(['W1ABC'])
    const at = () => ops.find((o) => o.k === 'arc')!.a.slice(0, 2) as number[]
    const [x, y] = at()
    // Under the camera: the middle of the globe.
    expect(Math.hypot(x - 400, y - 300)).toBeLessThan(8)
    frame(42.5, -60)
    expect(at()[0], 'the camera went east, so the station is to the west').toBeLessThan(x - 30)
  })
  it('is gone while the station is behind the globe', async () => {
    await mount()
    frame(-42.5, 91)
    expect(ops.some((o) => o.k === 'clearRect')).toBe(true)
    expect(tags()).toEqual([])
    expect(ops.some((o) => o.k === 'arc')).toBe(false)
  })
  it('carries the grid without a call, and is not there without a grid', async () => {
    await mount({ myCall: '' })
    frame(42.5, -89)
    expect(tags()).toEqual(['EN52'])
    cleanup()
    await mount({ myGrid: '' })
    frame(42.5, -89)
    expect(tags()).toEqual([])
  })
  it('gives way to a spot where it would stand', async () => {
    const pill = () => ops.find((o) => o.k === 'roundRect')!.a as number[]
    await mount()
    frame(42.5, -89)
    const above = pill()
    cleanup()
    const spots = [{ call: 'K9XYZ', lat: 49, lon: -89, band: '20m', heardMe: false, ageSecs: 60, approx: false, freqMhz: 14.074, mode: 'FT8' }]
    await mount({ prop: { source: 'live', asOf: 1, spots, openings: [], dxpeditions: { workableNow: [] } } as never })
    frame(42.5, -89)
    expect(pill()).not.toEqual(above)
  })
  it('gives way to a spot past the edge of the globe, which its height keeps in sight', async () => {
    const pill = () => ops.find((o) => o.k === 'roundRect')!.a as number[]
    // The camera is over 7.5 S, 50 degrees from the station, so the tag stands across the globe's edge (71.8 degrees out);
    // a spot, raised over the ground, is in sight to 79.9.
    await mount()
    frame(-7.5, -89)
    const [x, y, w, h] = pill()
    cleanup()
    await mount(spotsAt(['K9XYZ', 67, -89]))
    frame(-7.5, -89)
    const cam = new THREE.PerspectiveCamera(50, 800 / 600, 0.1, 2000)
    const c = coords(-7.5, -89, 2.2)
    cam.position.set(c.x, c.y, c.z)
    cam.lookAt(0, 0, 0)
    cam.updateMatrixWorld()
    const p = (dots.now as Dot[])[0].__threeObjHtml.position.clone().project(cam)
    const [px, py] = [((p.x + 1) / 2) * 800, ((1 - p.y) / 2) * 600]
    expect(px > x && px < x + w && py > y && py < y + h, 'the spot is where the tag would stand').toBe(true)
    const [x2, y2, w2, h2] = pill()
    expect(Math.hypot(Math.max(x2 - px, 0, px - x2 - w2), Math.max(y2 - py, 0, py - y2 - h2))).toBeGreaterThan(7)
  })
  it('each frame shows the spots in sight of the camera, and no others', async () => {
    await mount(spotsAt(['NEAR', 42.5, -89], ['EDGE', 42.5 - 78, -89], ['PAST', 42.5 - 82, -89], ['FAR', -42.5, 91]))
    const all = dots.now as Dot[]
    expect(all).toHaveLength(4)
    // As the globe's opening turn can leave them: worked out for another view.
    for (const d of all) d.__threeObjHtml.visible = d.call === 'FAR' || d.call === 'PAST'
    frame(42.5, -89)
    const shown = () => all.filter((d) => d.__threeObjHtml.visible).map((d) => d.call)
    expect(shown()).toEqual(['NEAR', 'EDGE'])
    frame(-42.5, 91)
    expect(shown()).toEqual(['FAR'])
  })
  it('its canvas and the keys come after the globe in the page', async () => {
    const c = await mount()
    const globe = c.querySelector('[data-testid="globe"]')!
    for (const sel of ['.globe3d-own', '.map-legend'])
      expect(globe.compareDocumentPosition(c.querySelector(sel)!) & Node.DOCUMENT_POSITION_FOLLOWING, sel).toBeTruthy()
  })
  it('neither its canvas nor the keys take the pointer from the globe', async () => {
    loadSheets()
    const c = await mount()
    // `pointer-events` is inherited: the nearest element up the page that sets it decides.
    const takes = (el: Element | null): boolean => {
      for (let e = el; e; e = e.parentElement) {
        const v = css(e, 'pointer-events')
        if (v && v !== 'inherit') return v !== 'none'
      }
      return true
    }
    const own = [c.querySelector('.globe3d-own')!, ...c.querySelectorAll('.globe3d-keys, .globe3d-keys *')]
    expect(own.length).toBeGreaterThan(5)
    for (const el of own) expect(takes(el), el.className).toBe(false)
    expect(takes(c.querySelector('[data-testid="globe"]')), 'the globe does').toBe(true)
  })
})

describe("the openings' names on the 3-D globe", () => {
  const live = (...openings: object[]) => ({ prop: { source: 'live', asOf: 1, spots: [], openings, dxpeditions: { workableNow: [] } } as never })
  const o = { band: '20m', mode: 'Unknown', octant: 'E', bearingDeg: 90, maxKm: 9000, typicalKm: 2000, stations: 12 }
  /** The middle of each tag that reads "20m open": the band, then the rest. */
  const named = () => ops.flatMap((o, i) => {
    const [band, kind] = ops.slice(i).filter((x) => x.k === 'fillText').map((x) => x.a[0])
    const [x, y, w, h] = o.a as number[]
    return o.k === 'roundRect' && band === '20m' && kind === 'open' ? [[x + w / 2, y + h / 2]] : []
  })

  it('stand on the wedge while any of it shows, your station behind the globe or not, and go with the last of it', async () => {
    localStorage.setItem('nexus.units', 'metric')
    const page = await mount(live(o))
    frame(42.5, -89)
    expect(named()).toHaveLength(1)
    const [x, y] = named()[0]
    // On its name, and between it and the station: the wedge's own card.
    const canvas = document.createElement('canvas')
    page.querySelector('.globe3d-wrap')!.append(canvas)
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 800, height: 600 } as DOMRect)
    const card = () => page.querySelector('.map-hover')?.textContent ?? null
    for (const [px, py] of [[x, y], [400 + (x - 400) / 2, 300 + (y - 300) / 2]]) {
      fireEvent.pointerMove(canvas, { clientX: px, clientY: py })
      expect(card()).toContain('20m open · E (90°) · 12 stations')
    }
    fireEvent.pointerMove(canvas, { clientX: 200, clientY: 300 })
    expect(card(), 'CONTROL: west of the station there is no wedge').toBeNull()
    // From 100 degrees east of the station, only the far end shows.
    frame(10, 15)
    expect(tags(), 'CONTROL: the station is behind the globe').toEqual(['20m'])
    expect(named(), 'the far end is named').toHaveLength(1)
    frame(-42.5, 91)
    expect(named(), 'and gone with the wedge').toEqual([])
  })

  /** The boxes drawn, by the first word on each. */
  const boxes = () => Object.fromEntries(ops.flatMap((o, i) => {
    const [x, y, w, h] = o.a as number[]
    return o.k === 'roundRect' ? [[String(ops.slice(i).find((x) => x.k === 'fillText')?.a[0]), { x0: x, y0: y, x1: x + w, y1: y + h }]] : []
  }))
  const apart = (a: Record<string, number>, b: Record<string, number>) => a.x0 >= b.x1 || a.x1 <= b.x0 || a.y0 >= b.y1 || a.y1 <= b.y0

  it('keep off the callsign tag, which takes a side off the wedge, in every direction', async () => {
    for (const maxKm of [800, 2_400]) for (let bearingDeg = 0; bearingDeg < 360; bearingDeg += 45) {
      await mount(live({ ...o, bearingDeg, typicalKm: maxKm, maxKm }))
      frame(42.5, -89)
      const { W1ABC: own, '20m': name } = boxes()
      expect(apart(own, name), `${bearingDeg} degrees, ${maxKm} km`).toBe(true)
      // The place 500 km out along the wedge, which a tag on the side it runs to would hide.
      const [r, b] = [(500 / 6371) * 100, (bearingDeg * Math.PI) / 180]
      const px = 300 / Math.tan((25 * Math.PI) / 180) / 220
      const [x, y] = [400 + Math.sin(b) * r * px, 300 - Math.cos(b) * r * px]
      for (const t of [own, name]) expect(x > t.x0 && x < t.x1 && y > t.y0 && y < t.y1, `${bearingDeg} degrees, ${maxKm} km: the wedge in sight`).toBe(false)
      cleanup()
    }
  })
  it('keep off the callsign tag with short openings all round the station, too', async () => {
    await mount(live(...Array.from({ length: 8 }, (_, i) => ({ ...o, band: ['80m', '40m', '30m', '20m', '17m', '15m', '12m', '10m'][i], bearingDeg: i * 45, maxKm: 800, typicalKm: 800 }))))
    frame(42.5, -89)
    const { W1ABC: own, ...names } = boxes()
    expect(Object.keys(names)).toHaveLength(8)
    for (const [band, name] of Object.entries(names)) expect(apart(own, name), band).toBe(true)
  })
  it('keep off a panel that stands where one would', async () => {
    await mount(live(o))
    frame(42.5, -89)
    const free = boxes()['20m']
    cleanup()
    ;(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
      constructor(private readonly tell: () => void) {}
      observe() { this.tell() }
      unobserve() {}
      disconnect() {}
    }
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const [x, y, w, h] = this.classList.contains('globe3d-wrap') || this.tagName === 'CANVAS' ? [0, 0, 800, 600]
        : this.parentElement?.classList.contains('globe3d-wrap') && !this.dataset.testid ? [free.x0, free.y0, free.x1 - free.x0, free.y1 - free.y0] : [0, 0, 0, 0]
      return { left: x, top: y, right: x + w, bottom: y + h, width: w, height: h, x, y } as DOMRect
    })
    await mount(live(o))
    frame(42.5, -89)
    expect(apart(boxes()['20m'], free), 'clear of the panel').toBe(true)
  })

  it('from a station by the date line and from the Arctic, the fill in the scene is the whole wedge, all of it above the ground', async () => {
    for (const [grid, bearingDeg] of [['RE78', 60], ['JQ78', 0]] as const) {
      await mount({ myGrid: grid, ...live({ ...o, bearingDeg, typicalKm: 5_000 }) })
      const mesh = (scene.now as THREE.Scene).children.find((c) => c.name === 'openingFill:Unknown') as THREE.Mesh
      const at = (i: number) => new THREE.Vector3().fromBufferAttribute(mesh.geometry.attributes.position as THREE.BufferAttribute, mesh.geometry.index!.getX(i))
      let area = 0
      for (let i = 0; i < mesh.geometry.index!.count; i += 3) {
        const n = at(i + 1).sub(at(i)).cross(at(i + 2).sub(at(i)))
        expect(n.dot(at(i)), 'faces out').toBeGreaterThan(0)
        expect(at(i).add(at(i + 1)).add(at(i + 2)).length() / 3, 'above the ground').toBeGreaterThan(100)
        area += n.length() / 2
      }
      const whole = (2 * Math.PI * 100.6 ** 2 * (1 - Math.cos(5000 / 6371))) / 8
      expect(area / whole, grid).toBeGreaterThan(0.995)
      expect(area / whole, grid).toBeLessThan(1.005)
      cleanup()
    }
  })
})

describe('the ring round a rare grid on the 3-D globe', () => {
  const AMBER = '#f5a524'
  const VIOLET = '#c084fc'
  const heard = (...at: [string, string | null, string?][]) => ({
    stations: at.map(([grid, gridRarity, presence = 'active'], i) => ({ call: `K${i}AA`, grid, gridRarity, presence, snr: -5, lastHeardSlot: 1, heardCount: 1, worked: false })) as never,
  })
  const spotted = (lat: number, lon: number, gridRarity: string | null, ageSecs = 60) => ({
    prop: { source: 'live', asOf: 1, openings: [], dxpeditions: { workableNow: [] }, spots: [{ call: 'K9XYZ', lat, lon, band: '20m', heardMe: false, ageSecs, approx: false, freqMhz: 14.074, mode: 'FT8', gridRarity }] } as never,
  })
  /** Every dashed circle of the last frame. */
  const rings = () => {
    let dash: number[] = []
    let arc: number[] = []
    return ops.flatMap((o) => {
      if (o.k === 'setLineDash') dash = o.a[0] as number[]
      if (o.k === 'arc') arc = o.a as number[]
      return o.k === 'stroke' && dash.length > 0 ? [{ x: arc[0], y: arc[1], r: arc[2], ink: o.ink, alpha: o.alpha }] : []
    })
  }
  /** One frame from `up` globe radii over (lat, lon). */
  const from = (up: number, lat: number, lon: number) => {
    const cam = new THREE.PerspectiveCamera(50, 800 / 600, 0.1, 2000)
    const c = coords(lat, lon, up)
    cam.position.set(c.x, c.y, c.z)
    cam.lookAt(0, 0, 0)
    cam.updateMatrixWorld()
    ;((scene.now as THREE.Scene).onBeforeRender as unknown as (r: unknown, s: unknown, c: unknown) => void)(null, scene.now, cam)
  }
  // The markers' own size on a map of this size.
  const S = 600 / 560

  it('stands round a rare square and a rare spot in the flat maps’ inks, and round no other', async () => {
    await mount({ ...heard(['EM12', 'rare'], ['EL58', 'ultraRare'], ['EN52', 'common'], ['EN61', null]), ...spotted(30, -100, 'rare') })
    frame(35, -95)
    expect(rings().map((r) => r.ink).sort()).toEqual([VIOLET, AMBER, AMBER].sort())
  })
  it('one ring a square, however many stations are in it, and one with a spot on the same square', async () => {
    await mount({ ...heard(['EM12', 'rare'], ['EM12ab', 'rare'], ['EM12', 'rare']), ...spotted(32.5, -97, 'rare') })
    frame(35, -95)
    expect(rings()).toHaveLength(1)
  })
  it('is gone while its square is behind the globe', async () => {
    await mount(heard(['EM12', 'rare']))
    frame(35, -95)
    expect(rings(), 'CONTROL').toHaveLength(1)
    frame(-35, 85)
    expect(rings()).toHaveLength(0)
  })
  it('is there without a grid of your own', async () => {
    await mount({ myGrid: '', ...heard(['EM12', 'rare']) })
    frame(35, -95)
    expect(rings()).toHaveLength(1)
  })
  it('is 11 px across from far out, grows with its square close up, and stops at 22 px; a spot’s stays at 11', async () => {
    await mount({ ...heard(['EM12', 'rare']) })
    const across = (up: number) => (from(up, 32.5, -97), (rings()[0].r * 2) / S)
    expect(across(3.2)).toBeCloseTo(11, 5)
    const mid = across(0.7)
    expect(mid).toBeGreaterThan(12)
    expect(mid).toBeLessThan(21)
    expect(across(0.05)).toBeCloseTo(22, 5)
    cleanup()
    await mount(spotted(32.5, -97, 'rare'))
    expect(across(0.05)).toBeCloseTo(11, 5)
  })
  it.each([['active', 60, 1], ['idle', 700, 0.75], ['stale', 1900, 0.5]] as const)('fades with age: %s, or %i s old, at %f', async (presence, ageSecs, share) => {
    await mount({ ...heard(['EM12', 'rare', presence]), ...spotted(40, -100, 'rare', ageSecs) })
    frame(35, -95)
    expect(rings().map((r) => r.alpha)).toEqual([share, share])
  })
  it('goes with its layer', async () => {
    localStorage.setItem('nexus.connect.globe3d.layers', JSON.stringify({ decodes: false }))
    await mount({ ...heard(['EM12', 'rare']), ...spotted(40, -100, 'ultraRare') })
    frame(35, -95)
    expect(rings().map((r) => r.ink)).toEqual([VIOLET])
  })
})
