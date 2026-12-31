// @vitest-environment jsdom
//
// THE 3-D GLOBE DRAWS LIGHT, NOT DOTS. The aurora is curtains on its oval, every station heard a pool of light on the
// ground, and each of these promises is held here, in the scene the REAL component builds:
//   · no storm and no chance from NOAA: no curtains; a storm colors them by its strength;
//   · each color of the legend is on its layer: a needed station's pool has the need's color, a spot's its band's;
//   · a layer switched off, or its data gone, takes its light with it;
//   · the light moves at most AMBIENT_RATES[0] frames a second, not at all with reduced motion or unseen, and it
//     stops by itself on a computer whose frames are too slow.
// Not one dot cloud is left in the scene. The pixels (never white, soft, the lines readable) are the globeglow probe's,
// in real Chrome. The react-globe.gl stub is Globe3D.caps.test.tsx's (jsdom has no WebGL).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { forwardRef, useEffect, useImperativeHandle } from 'react'
import { render, cleanup, act } from '@testing-library/react'
import type * as THREE_NS from 'three'

const feeds = vi.hoisted(() => ({ aurora: null as unknown }))
vi.mock('../api', () => ({
  getAurora: vi.fn(async () => feeds.aurora),
  getPca: vi.fn(async () => null),
  getSatellites: vi.fn(async () => null),
  getSatTrackStatus: vi.fn(async () => null),
  getKpForecast: vi.fn(async () => ({ points: [] })),
  getArrivalOutlook: vi.fn(async () => ({ watch: null, model: null, l1: null, rationale: null })),
}))
vi.mock('three/examples/jsm/postprocessing/UnrealBloomPass.js', () => ({
  UnrealBloomPass: class {
    setSize() {}
    dispose() {}
  },
}))
vi.mock('react-globe.gl', async () => {
  const THREE = await import('three')
  const scene = new THREE.Scene()
  const fake = {
    lights: () => [],
    getCoords: (lat: number, lng: number, alt = 0) => ({ x: lng, y: lat, z: alt }),
    scene: () => scene,
    postProcessingComposer: () => ({ addPass() {}, passes: [] }),
    camera: () => ({ near: 0.05, updateProjectionMatrix: () => {} }),
    controls: () => controls,
    renderer: () => renderer,
    pointOfView: () => ({ lat: 0, lng: 0, altitude: 2.2 }),
    paused: false,
    frames: 0,
    /** What one frame takes, in ms of the test's clock. */
    cost: 0,
    clock: 0,
    pauseAnimation: () => {
      fake.paused = true
    },
    resumeAnimation: () => {
      fake.paused = false
      fake.frames++
      fake.clock += fake.cost
    },
  }
  const controls = Object.assign(new THREE.EventDispatcher<Record<string, object>>(), { autoRotate: false, autoRotateSpeed: 0, connect() {}, disconnect() {} })
  const renderer = { domElement: document.createElement('canvas'), getContext: () => ({ isContextLost: () => false }), dispose() {}, forceContextLoss() {} }
  const Globe = forwardRef<unknown, Record<string, unknown>>(function Globe(props, ref) {
    useImperativeHandle(ref, () => fake, [])
    useEffect(() => {
      ;(props.onGlobeReady as (() => void) | undefined)?.()
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [])
    return <div data-testid="globe" />
  })
  return { default: Globe, __fake: fake }
})

import Globe3D from './Globe3D'
import * as ReactGlobe from 'react-globe.gl'
import * as THREE from 'three'
import { needColor } from './MapView'
import { bandColor } from '../bandColors'
import { auroraCurtainInks } from '../alertColors'
import { AMBIENT_RATES, AMBIENT_SHARE, CURTAIN_TALL } from '../features/globeLight'
import { loadGlobeLayers, saveGlobeLayers } from '../features/globeLayers'
import type { AuroraOval, NeedTag, PropagationSnapshot, Station } from '../types'

type FakeGlobe = { paused: boolean; frames: number; cost: number; clock: number; scene: () => THREE_NS.Scene }
const fake = (ReactGlobe as unknown as { __fake: FakeGlobe }).__fake
type Light = THREE_NS.Mesh<THREE_NS.BufferGeometry, THREE_NS.ShaderMaterial>

class RO {
  observe() {}
  unobserve() {}
  disconnect() {}
}

const NOW = Date.UTC(2026, 9, 31, 1, 30)
const NOW_S = NOW / 1000
const spot = (call: string, lat: number, lon: number, band: string) => ({ call, lat, lon, band, heardMe: false, ageSecs: 60, time: NOW_S, approx: false, freqMhz: null, mode: null })
const snap = (kp: number, spots: unknown[] = []) =>
  ({
    source: 'live',
    asOf: NOW_S,
    spots,
    openings: [],
    dxpeditions: { workableNow: [] },
    spaceWx: { sfi: 150, kp, aIndex: 5, xrayClass: 'B2.0', flare: false, xrayLong: 2e-7, fetched: true, sfiAt: NOW_S - 3600, kpAt: NOW_S - 120, xrayAt: NOW_S - 60, aDay: NOW_S - 86400 },
  }) as unknown as PropagationSnapshot
const LATS = Array.from({ length: 24 }, () => 60)
const OVAL: AuroraOval = { points: [{ lat: 66, lon: -100, prob: 50 }], observedAt: NOW_S - 20 * 60, forecastAt: NOW_S + 40 * 60, edge: { north: LATS, south: LATS.map((l) => -l) } }
const st = (call: string, grid: string, worked = false) => ({ call, grid, snr: -10, worked }) as unknown as Station
/** Three squares: one with a new country in it, one heard and not needed, one where everybody is worked. */
const ROSTER = [st('K1AA', 'EN52'), st('K1AB', 'EN52'), st('JA1XX', 'PM95'), st('DL1AA', 'JO62', true)]
const NEEDS = new Map<string, NeedTag>([['JA1XX', 'NewEntity']])

interface Opts {
  kp?: number
  stations?: Station[]
  needs?: Map<string, NeedTag>
  spots?: unknown[]
}
const view = ({ kp = 3, stations = [], needs = new Map(), spots = [] }: Opts = {}) => (
  <Globe3D myGrid="EN52" myCall="" prop={snap(kp, spots)} selectedCall={null} onSelectCall={() => {}} stations={stations} needByCall={needs} xrayLong={2e-7} />
)
async function mount(o: Opts = {}) {
  let r!: ReturnType<typeof render>
  await act(async () => {
    r = render(view(o))
  })
  await act(async () => {
    await vi.advanceTimersByTimeAsync(10)
  })
  return r
}
const named = (name: string) => fake.scene().children.find((o) => o.name === name) as Light | undefined
const shown = (name: string) => {
  const m = named(name)
  return m?.visible ? m : undefined
}
/** The linear color a pool layer holds for the pool at `lat`, `lng`. */
const tintAt = (m: Light, lat: number, lng: number) => {
  const pos = m.geometry.getAttribute('position')
  const tint = m.geometry.getAttribute('tint')
  for (let i = 0; i < pos.count; i++) if (Math.abs(pos.getX(i) - lat) < 0.01 && Math.abs(pos.getY(i) - lng) < 0.01) return [tint.getX(i), tint.getY(i), tint.getZ(i)]
  return null
}
const linear = (hex: string) => new THREE.Color(hex).toArray().map((v) => expect.closeTo(v, 4))
const ink = (rgb: readonly number[]) => new THREE.Color().setRGB(rgb[0] / 255, rgb[1] / 255, rgb[2] / 255, THREE.SRGBColorSpace).toArray().map((v) => expect.closeTo(v, 4))
/** Frames drawn over ten seconds once the opening has settled, and whether the light's moment moved. */
const tenSeconds = async (of = 'light:heard') => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(20_000)
  })
  const [frames, time] = [fake.frames, named(of)!.material.uniforms.time.value]
  await act(async () => {
    await vi.advanceTimersByTimeAsync(10_000)
  })
  return { frames: fake.frames - frames, moved: named(of)!.material.uniforms.time.value !== time }
}

beforeEach(() => {
  fake.paused = false
  fake.frames = 0
  fake.cost = 0
  fake.clock = 0
  feeds.aurora = null
  localStorage.clear()
  for (const o of [...fake.scene().children]) fake.scene().remove(o)
  ;(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = RO
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
    () =>
      new Proxy({ getExtension: () => null } as Record<string | symbol, unknown>, {
        get: (t, k) => (k in t ? t[k] : () => ({ addColorStop() {} })),
      }) as unknown as RenderingContext,
  )
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
  document.documentElement.style.setProperty('--vw-eff', '1600px')
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(600)
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(400)
  vi.useFakeTimers({ now: NOW })
  // The clock a frame's cost is read on: the test's timers, plus what the frames themselves took.
  const t0 = Date.now()
  vi.spyOn(performance, 'now').mockImplementation(() => Date.now() - t0 + fake.clock)
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.useRealTimers()
  document.documentElement.removeAttribute('data-motion')
})

describe('the aurora’s curtains', () => {
  it('a quiet sky, the layer off: none', async () => {
    feeds.aurora = OVAL
    await mount({ kp: 3 })
    expect(shown('light:curtains')).toBeUndefined()
  })
  it('a storm with NOAA’s chances: curtains, with light where the chance is', async () => {
    feeds.aurora = OVAL
    await mount({ kp: 6 })
    const c = shown('light:curtains')!
    expect(c).toBeDefined()
    const glow = c.geometry.getAttribute('glow')
    expect([...(glow.array as Float32Array)].some((v) => v > 0)).toBe(true)
  })
  it('a storm, but NOAA has no chance anywhere: none', async () => {
    feeds.aurora = { ...OVAL, points: [] }
    await mount({ kp: 6 })
    expect(shown('light:curtains')).toBeUndefined()
  })
  it('the chances gone at the next reading: the curtains go', async () => {
    feeds.aurora = OVAL
    await mount({ kp: 6 })
    expect(shown('light:curtains'), 'CONTROL').toBeDefined()
    feeds.aurora = { ...OVAL, points: [] }
    await act(async () => {
      await vi.advanceTimersByTimeAsync(600_000)
    })
    expect(shown('light:curtains')).toBeUndefined()
  })
  it('their colors and height are the storm’s now: green with violet tops in a G2-less sky, crimson and taller at Kp 8', async () => {
    feeds.aurora = OVAL
    saveGlobeLayers({ ...loadGlobeLayers(true), aurora: true })
    const r = await mount({ kp: 2 })
    const u = () => named('light:curtains')!.material.uniforms
    expect((u().low.value as THREE_NS.Color).toArray()).toEqual(ink(auroraCurtainInks(0).low))
    expect((u().top.value as THREE_NS.Color).toArray()).toEqual(ink(auroraCurtainInks(0).top))
    expect(u().tall.value).toBe(CURTAIN_TALL[0])
    const calm = (u().low.value as THREE_NS.Color).clone()
    expect(calm.g, 'calm is green').toBeGreaterThan(calm.r)
    await act(async () => {
      r.rerender(view({ kp: 8 }))
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10)
    })
    expect((u().low.value as THREE_NS.Color).toArray()).toEqual(ink(auroraCurtainInks(4).low))
    expect(u().tall.value).toBe(CURTAIN_TALL[4])
    const storm = u().low.value as THREE_NS.Color
    expect(storm.r, 'a strong storm is crimson').toBeGreaterThan(storm.g)
    expect(u().tall.value).toBeGreaterThan(CURTAIN_TALL[0])
  })
})

describe('the stations heard are pools of light, in the legend’s colors', () => {
  it('there is not one dot cloud in the scene', async () => {
    feeds.aurora = OVAL
    await mount({ kp: 6, stations: ROSTER, needs: NEEDS, spots: [spot('W1AW', 41.7, -72.7, '40m')] })
    const points: string[] = []
    fake.scene().traverse((o) => {
      if ((o as THREE_NS.Points).isPoints && o.name) points.push(o.name)
    })
    expect(points).toEqual([])
  })
  it('one pool for each grid square heard, however many stations are in it', async () => {
    await mount({ stations: ROSTER, needs: NEEDS })
    expect(shown('light:heard')!.geometry.getAttribute('position').count / 4).toBe(3)
  })
  it('a needed station’s square has a pool in the need’s color, and only that square', async () => {
    await mount({ stations: ROSTER, needs: NEEDS })
    const needed = shown('light:needed')!
    expect(needed.geometry.getAttribute('position').count / 4).toBe(1)
    // PM95: 35.5° N, 139° E.
    expect(tintAt(needed, 35.5, 139)).toEqual(linear(needColor('NewEntity')!))
  })
  it('CONTROL: nobody needed, no need pool', async () => {
    await mount({ stations: ROSTER })
    expect(shown('light:needed')).toBeUndefined()
  })
  it('a square where every station is worked is dimmer than one with a station not yet worked', async () => {
    await mount({ stations: ROSTER })
    const heard = shown('light:heard')!
    const lum = (c: number[] | null) => 0.2126 * c![0] + 0.7152 * c![1] + 0.0722 * c![2]
    // JO62: 52.5° N, 13° E; EN52: 42.5° N, 89° W.
    expect(lum(tintAt(heard, 52.5, 13))).toBeLessThan(lum(tintAt(heard, 42.5, -89)))
  })
  it('a spot’s pool has its band’s color, and many on one place are one pool', async () => {
    await mount({ spots: [spot('W1AW', 41.7, -72.7, '40m'), spot('W1XX', 41.7, -72.7, '40m'), spot('K6AA', 34, -118, '20m')] })
    const spots = shown('light:spots')!
    expect(spots.geometry.getAttribute('position').count / 4).toBe(2)
    expect(tintAt(spots, 41.7, -72.7)).toEqual(linear(bandColor('40m')))
    expect(tintAt(spots, 34, -118)).toEqual(linear(bandColor('20m')))
  })
})

describe('the key under the globe', () => {
  it('shows each station color as a small glow, the mark the globe draws, not as a dot', async () => {
    const r = await mount({ stations: ROSTER })
    const samples = [...r.container.querySelectorAll('.globe3d-keys .map-legend-dot')]
    expect(samples).toHaveLength(5)
    for (const s of samples) expect(s.classList.contains('glow')).toBe(true)
    expect((samples[0] as HTMLElement).style.background).toContain('radial-gradient')
  })
})

describe('a layer off, or its data gone, takes its light with it', () => {
  it('My decodes unticked: no pools for the roster; ticked: there', async () => {
    saveGlobeLayers({ ...loadGlobeLayers(true), decodes: false })
    const r = await mount({ stations: ROSTER, needs: NEEDS })
    expect([shown('light:heard'), shown('light:needed')]).toEqual([undefined, undefined])
    r.unmount()
    saveGlobeLayers({ ...loadGlobeLayers(true), decodes: true })
    await mount({ stations: ROSTER, needs: NEEDS })
    expect([shown('light:heard'), shown('light:needed')].map((m) => m !== undefined)).toEqual([true, true])
  })
  it('Spots unticked: no pools for the spots', async () => {
    saveGlobeLayers({ ...loadGlobeLayers(true), spots: false })
    await mount({ spots: [spot('W1AW', 41.7, -72.7, '40m')] })
    expect(shown('light:spots')).toBeUndefined()
  })
  it('the roster emptied (a band change): its light is gone', async () => {
    const r = await mount({ stations: ROSTER, needs: NEEDS })
    expect(shown('light:heard'), 'CONTROL').toBeDefined()
    await act(async () => {
      r.rerender(view({ stations: [] }))
    })
    expect([shown('light:heard'), shown('light:needed')]).toEqual([undefined, undefined])
  })
  it('the need gone (the station worked): its color is gone, the square stays lit', async () => {
    const r = await mount({ stations: ROSTER, needs: NEEDS })
    await act(async () => {
      r.rerender(view({ stations: ROSTER, needs: new Map() }))
    })
    expect([shown('light:heard') !== undefined, shown('light:needed')]).toEqual([true, undefined])
  })
})

describe('the light moves slowly, and only while somebody can see it', () => {
  it('shown: at most the fastest rate, and it moves', async () => {
    await mount({ stations: ROSTER })
    expect(await tenSeconds()).toEqual({ frames: AMBIENT_RATES[0] * 10, moved: true })
  })
  it('CONTROL: no light on the globe, no frame', async () => {
    saveGlobeLayers({ ...loadGlobeLayers(true), muf: false })
    await mount()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_000)
    })
    const frames = fake.frames
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000)
    })
    expect(fake.frames - frames).toBe(0)
  })
  it('reduced motion, the system’s or the app’s: still, and no frame', async () => {
    document.documentElement.setAttribute('data-motion', 'reduce')
    feeds.aurora = OVAL
    await mount({ kp: 6, stations: ROSTER })
    expect(await tenSeconds()).toEqual({ frames: 0, moved: false })
    expect([named('light:heard')!.material.uniforms.time.value, named('light:curtains')!.material.uniforms.time.value]).toEqual([0, 0])
  })
  it('a hidden window: no frame', async () => {
    await mount({ stations: ROSTER })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_000)
    })
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
    document.dispatchEvent(new Event('visibilitychange'))
    expect(await tenSeconds()).toEqual({ frames: 0, moved: false })
  })
  it('frames that cost too much: the rate steps down until they fit in their share', async () => {
    await mount({ stations: ROSTER })
    // Too slow for the fastest rate, fine for the next.
    fake.cost = (AMBIENT_SHARE * 1000) / AMBIENT_RATES[0] + 10
    const { frames } = await tenSeconds()
    expect(frames).toBeLessThanOrEqual(Math.ceil(AMBIENT_RATES[1] * 10))
    expect(frames, 'CONTROL: it still moves').toBeGreaterThan(0)
  })
  it('a computer that cannot draw them at all gets still light, for good', async () => {
    await mount({ stations: ROSTER })
    fake.cost = 800
    expect(await tenSeconds()).toEqual({ frames: 0, moved: false })
    fake.cost = 0
    // The globe's minute clock may draw a frame of its own in here; the light's moment is what must not move.
    expect((await tenSeconds()).moved, 'it is not tried again').toBe(false)
  })
})
