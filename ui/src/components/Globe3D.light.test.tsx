// @vitest-environment jsdom
//
// THE 3-D GLOBE DRAWS LIGHT, NOT DOTS. The aurora is curtains on its oval, every station heard a pool of light on the
// ground, and each of these promises is held here, in the scene the REAL component builds:
//   · no storm and no chance from NOAA: no curtains; a storm colors them by its strength;
//   · each color of the legend is on its layer: a needed station's pool has the need's color, a spot's its band's;
//   · a layer switched off, or its data gone, takes its light with it;
//   · who hears me and who I hear are fine lines of light in the key's two colors, one mesh, whole and still unless
//     the light may move; a roster that says the same again rebuilds nothing, and a line comes and goes softly;
//   · the light moves at most AMBIENT_RATES[0] frames a second, not at all with reduced motion or unseen, and as
//     seldom as the graphics card needs: one bad moment never slows it for good.
// Not one dot cloud is left in the scene. The pixels (never white, soft, the lines readable) are the globeglow probe's,
// in real Chrome. The react-globe.gl stub is Globe3D.caps.test.tsx's (jsdom has no WebGL).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { forwardRef, useEffect, useImperativeHandle } from 'react'
import { render, cleanup, act } from '@testing-library/react'
import type * as THREE_NS from 'three'

const feeds = vi.hoisted(() => ({ aurora: null as unknown, pca: null as unknown }))
vi.mock('../api', () => ({
  getAurora: vi.fn(async () => feeds.aurora),
  getPca: vi.fn(async () => feeds.pca),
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
    /** What drawing one frame holds the page up for, in ms of the test's clock. */
    cost: 0,
    clock: 0,
    /** What the graphics card then works on it for, the page going on meanwhile; null: a card that cannot say. */
    card: 5 as number | null,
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
  // As a browser's: `finish` returns at once, and only a fence knows when the card is done.
  const gl = {
    isContextLost: () => false,
    finish() {},
    flush() {},
    SYNC_STATUS: 1,
    SIGNALED: 2,
    fenceSync: () => (fake.card === null ? null : { at: Date.now() + fake.card }),
    getSyncParameter: (f: { at: number }) => (Date.now() >= f.at ? 2 : 3),
    deleteSync() {},
  }
  const renderer = { domElement: document.createElement('canvas'), getContext: () => gl, dispose() {}, forceContextLoss() {} }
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
import { needColor } from '../features/mapMarks'
import { t } from '../i18n'
import { bandColor } from '../bandColors'
import { auroraCurtainInks } from '../alertColors'
import { AMBIENT_RATES, CURTAIN_TALL } from '../features/globeLight'
import { LINE_FADE } from '../features/globeLines'
import { WASH_COVER, WASH_LIGHT } from '../features/globeFields'
import { subsolarPoint } from '../mapGeo'
import { loadGlobeLayers, saveGlobeLayers } from '../features/globeLayers'
import type { AuroraOval, NeedTag, PropagationSnapshot, Station } from '../types'

type FakeGlobe = { paused: boolean; frames: number; cost: number; clock: number; card: number | null; scene: () => THREE_NS.Scene }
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
const st = (call: string, grid: string, worked = false, presence: Station['presence'] = 'active') => ({ call, grid, snr: -10, worked, presence }) as unknown as Station
/** Three squares: one with a new country in it, one heard and not needed, one where everybody is worked. */
const ROSTER = [st('K1AA', 'EN52'), st('K1AB', 'EN52'), st('JA1XX', 'PM95'), st('DL1AA', 'JO62', true)]
const NEEDS = new Map<string, NeedTag>([['JA1XX', 'NewEntity']])

interface Opts {
  kp?: number
  stations?: Station[]
  needs?: Map<string, NeedTag>
  spots?: unknown[]
  prop?: PropagationSnapshot
  xray?: number
  selected?: string | null
}
const view = ({ kp = 3, stations = [], needs = new Map(), spots = [], prop = snap(kp, spots), xray = 2e-7, selected = null }: Opts = {}) => (
  <Globe3D myGrid="EN52" myCall="" prop={prop} selectedCall={selected} onSelectCall={() => {}} stations={stations} needByCall={needs} xrayLong={xray} />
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
/** The strength a pool layer holds for the pool at `lat`, `lng`. */
const powerAt = (m: Light, lat: number, lng: number) => {
  const pos = m.geometry.getAttribute('position')
  for (let i = 0; i < pos.count; i++) if (Math.abs(pos.getX(i) - lat) < 0.01 && Math.abs(pos.getY(i) - lng) < 0.01) return m.geometry.getAttribute('shape').getX(i)
  return NaN
}
const linear = (hex: string) => new THREE.Color(hex).toArray().map((v) => expect.closeTo(v, 4))
const ink = (rgb: readonly number[]) => new THREE.Color().setRGB(rgb[0] / 255, rgb[1] / 255, rgb[2] / 255, THREE.SRGBColorSpace).toArray().map((v) => expect.closeTo(v, 4))
/** Frames drawn over the next `secs` seconds, and whether the light's moment moved. */
const seconds = async (secs: number) => {
  const time = () => named('light:heard')!.material.uniforms.time.value
  const [frames, was] = [fake.frames, time()]
  await act(async () => {
    await vi.advanceTimersByTimeAsync(secs * 1000)
  })
  return { frames: fake.frames - frames, moved: time() !== was }
}
/** The same over ten seconds once the opening has settled. */
const tenSeconds = async () => {
  await seconds(20)
  return seconds(10)
}

beforeEach(() => {
  fake.paused = false
  fake.frames = 0
  fake.cost = 0
  fake.clock = 0
  fake.card = 5
  feeds.aurora = null
  feeds.pca = null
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

describe('an old station is a fainter light, in the flat maps’ steps', () => {
  // EN52: 42.5° N, 89° W.
  /** The next globe starts with an empty scene: the stub's is one for them all. */
  const anew = () => {
    cleanup()
    fake.scene().clear()
  }
  const heardAt = async (roster: Station[]) => {
    await mount({ stations: roster })
    return powerAt(shown('light:heard')!, 42.5, -89)
  }
  it.each([['idle', 0.75], ['stale', 0.5]] as const)('a square with one %s station: %f of its light at most, and still there', async (presence, share) => {
    const fresh = await heardAt([st('K1AA', 'EN52')])
    anew()
    const old = await heardAt([st('K1AA', 'EN52', false, presence)])
    expect(old).toBeLessThanOrEqual(fresh * share)
    expect(old).toBeGreaterThan(fresh * share * 0.8)
  })
  it('the freshest station decides: one heard just now among old ones is as bright as it is alone, or brighter', async () => {
    const alone = await heardAt([st('K1AA', 'EN52')])
    anew()
    const among = await heardAt([st('K1AB', 'EN52', false, 'stale'), st('K1AA', 'EN52'), st('K1AC', 'EN52', false, 'stale')])
    expect(among).toBeGreaterThanOrEqual(alone)
    anew()
    const three = await heardAt([st('K1AB', 'EN52'), st('K1AA', 'EN52'), st('K1AC', 'EN52')])
    expect(among, 'an old one counts for less than a fresh one').toBeLessThan(three)
  })
  it('a needed station’s color fades with that station, not with its neighbors', async () => {
    const needAt = async (roster: Station[]) => {
      await mount({ stations: roster, needs: NEEDS })
      return powerAt(shown('light:needed')!, 35.5, 139)
    }
    const fresh = await needAt([st('JA1XX', 'PM95')])
    anew()
    expect(await needAt([st('JA1XX', 'PM95', false, 'stale'), st('JA1YY', 'PM95')])).toBeCloseTo(fresh / 2, 5)
  })
  it.each([[599, 1], [600, 0.75], [1799, 0.75], [1800, 0.5]])('a spot %i s old: its pool at %f', async (ageSecs, share) => {
    const at = (secs: number) => ({ ...spot('W1AW', 41.7, -72.7, '40m'), ageSecs: secs })
    await mount({ spots: [at(0)] })
    const fresh = powerAt(shown('light:spots')!, 41.7, -72.7)
    anew()
    await mount({ spots: [at(ageSecs)] })
    const now = powerAt(shown('light:spots')!, 41.7, -72.7)
    expect(now).toBeLessThanOrEqual(fresh * share)
    expect(now).toBeGreaterThan(fresh * share * 0.8)
  })
})

describe('the key under the globe', () => {
  it('shows each station color as a small glow, the mark the globe draws, not as a dot', async () => {
    const r = await mount({ stations: ROSTER })
    const samples = [...r.container.querySelectorAll('.globe3d-keys .map-legend-dot')]
    expect(samples).toHaveLength(7) // zone and mode are a pair
    for (const s of samples) expect(s.classList.contains('glow')).toBe(true)
    expect((samples[0] as HTMLElement).style.background).toContain('radial-gradient')
    // "Heard" glows in the globe's own light for it, not in the flat maps' gray.
    const heard = [...r.container.querySelectorAll('.globe3d-keys .map-key')].find((k) => k.textContent === t('map.legend.heard'))!
    const rgb = /rgb\((\d+), (\d+), (\d+)\)/.exec((heard.querySelector('.map-legend-dot') as HTMLElement).style.background)!.slice(1).map(Number)
    const glow = new THREE.Color().setRGB(rgb[0] / 255, rgb[1] / 255, rgb[2] / 255, THREE.SRGBColorSpace).toArray()
    // EN52, where nobody is worked: 42.5° N, 89° W.
    tintAt(shown('light:heard')!, 42.5, -89)!.forEach((v, i) => expect(glow[i]).toBeCloseTo(v, 2))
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
  it.each([60, 120])('a computer that draws in software, %i ms a frame behind the page’s back: once a second, from the start', async (ms) => {
    fake.card = ms
    await mount({ stations: ROSTER })
    const opening = await seconds(10)
    // The globe's own opening keeps the loop awake for a moment; the light's frames come on top of that.
    expect(opening.frames, 'the first ten seconds').toBeLessThanOrEqual(12)
    expect(await tenSeconds()).toEqual({ frames: 10, moved: true })
  })
  it('an open band breathes, a frame a second of its own: the light rides on it, and no second frame is drawn', async () => {
    // Once a second, and never still at a frame.
    fake.card = null
    const open = { ...snap(3), openings: [{ band: '20m', mode: 'Unknown', octant: 'SW', bearingDeg: 230, maxKm: 3000, probability: 0.7, stations: 40, confidence: 'Likely', confidenceScore: 0.7, reciprocalPairs: 3, anomalyZ: 5, onsetSecs: 600, isNew: false, note: '' }] } as unknown as PropagationSnapshot
    await mount({ stations: ROSTER, prop: open })
    await seconds(20)
    // Second by second: the breath is a render, and those within one step are drawn as one.
    let frames = 0
    let moved = 0
    for (let i = 0; i < 20; i++) {
      const s = await seconds(0.5)
      frames += s.frames
      moved += Number(s.moved)
    }
    expect(moved).toBeGreaterThanOrEqual(10)
    expect(frames).toBeGreaterThanOrEqual(10)
    expect(frames).toBeLessThanOrEqual(11)
  })
  it('it gets slow later (another program takes the card): the motion gives way within five seconds, and comes back', async () => {
    await mount({ stations: ROSTER })
    expect((await tenSeconds()).frames, 'CONTROL').toBe(AMBIENT_RATES[0] * 10)
    fake.card = 120
    await seconds(5)
    expect((await seconds(10)).frames).toBeLessThanOrEqual(11)
    fake.card = 5
    await seconds(6)
    expect((await seconds(10)).frames).toBeGreaterThanOrEqual(AMBIENT_RATES[0] * 10 - 1)
  })
  it('a card that cannot draw even one a second in its share: still light, tried again now and then', async () => {
    fake.card = 800
    await mount({ stations: ROSTER })
    const still = await tenSeconds()
    expect(still.moved).toBe(false)
    expect(still.frames).toBeLessThanOrEqual(1)
    fake.card = 5
    await seconds(60)
    expect((await seconds(10)).frames, 'it moves again').toBeGreaterThanOrEqual(AMBIENT_RATES[0] * 10 - 1)
  })
  it('one stall of the page in the middle of a frame: the rate stays', async () => {
    await mount({ stations: ROSTER })
    await seconds(20)
    fake.cost = 1500
    await seconds(0.2)
    fake.cost = 0
    await seconds(1)
    expect(await seconds(10)).toEqual({ frames: AMBIENT_RATES[0] * 10, moved: true })
  })
  it('the busy moment the globe is built in does not count against the card', async () => {
    fake.cost = 400
    await mount({ stations: ROSTER })
    await seconds(2)
    fake.cost = 0
    expect(await tenSeconds()).toEqual({ frames: AMBIENT_RATES[0] * 10, moved: true })
  })
  it('the window hidden while the card works on a frame, its timers held up meanwhile: the rate stays', async () => {
    await mount({ stations: ROSTER })
    await seconds(20)
    const hidden = vi.spyOn(document, 'hidden', 'get')
    fake.card = 30_000
    await seconds(0.2)
    hidden.mockReturnValue(true)
    document.dispatchEvent(new Event('visibilitychange'))
    await seconds(30)
    fake.card = 5
    hidden.mockReturnValue(false)
    document.dispatchEvent(new Event('visibilitychange'))
    // The picture that fell behind is drawn first, with the loop awake.
    await seconds(20)
    expect((await seconds(10)).frames).toBeGreaterThanOrEqual(AMBIENT_RATES[0] * 10 - 1)
  })
  it('a card that cannot say when it is done: the slowest rate, never more', async () => {
    fake.card = null
    await mount({ stations: ROSTER })
    expect(await tenSeconds()).toEqual({ frames: AMBIENT_RATES[1] * 10, moved: true })
  })
})

describe('what a change draws', () => {
  it('a station needed now, with reduced motion: its color is drawn at once; the same needs again draw nothing', async () => {
    document.documentElement.setAttribute('data-motion', 'reduce')
    const r = await mount({ stations: ROSTER })
    await seconds(20)
    const push = async (needs: Map<string, NeedTag>) => {
      const frames = fake.frames
      await act(async () => {
        r.rerender(view({ stations: ROSTER, needs, prop: still }))
      })
      return fake.frames - frames
    }
    const still = snap(3)
    await push(new Map())
    // The new snapshot itself wakes the loop for a moment.
    await seconds(20)
    expect(await push(NEEDS)).toBe(1)
    expect(shown('light:needed')).toBeDefined()
    expect(await push(new Map(NEEDS)), 'the same needs in a new list').toBe(0)
  })
})

describe('a flare and a proton event lie over the ground as one thin veil', () => {
  const M1 = 1.5e-5
  /** What a layer covers of the ground at a place (0 to 1). */
  const coverAt = (name: string, lat: number, lng: number) => {
    const m = named(name)
    if (!m?.visible) return 0
    const { data, width, height } = (m.material.uniforms.field.value as THREE_NS.DataTexture).image as unknown as { data: Uint16Array; width: number; height: number }
    const x = Math.min(width - 1, Math.floor(((lng + 180) / 360) * width))
    const y = Math.min(height - 1, Math.floor(((lat + 90) / 180) * height))
    return THREE.DataUtils.fromHalfFloat(data[(y * width + x) * 4 + 3])
  }
  it('a flare: on the sunlit side, a thin veil, and gone with the flare', async () => {
    const r = await mount({ xray: M1 })
    const sun = subsolarPoint(NOW)
    // M1.5 is orange under the sun: 0.42 of white's light.
    expect(coverAt('field:flare', sun.lat, sun.lon)).toBeCloseTo(WASH_LIGHT / 0.42, 2)
    expect(coverAt('field:flare', -sun.lat, sun.lon + (sun.lon > 0 ? -180 : 180)), 'the night side').toBe(0)
    await act(async () => {
      r.rerender(view({ xray: 2e-7 }))
    })
    expect(coverAt('field:flare', sun.lat, sun.lon), 'the flare is over').toBe(0)
  })
  it('a proton event: the caps, the pole itself no more than their rim, and nothing between them', async () => {
    const points = [1, -1].flatMap((s) => Array.from({ length: 15 }, (_, i) => Array.from({ length: 90 }, (_, k) => ({ lat: s * (60 + i * 2), lon: k * 4 - 180, db30: 1.4 }))).flat())
    feeds.pca = { j10: 12, a30Day: 1.4, a30Night: 0.6, cutoffDeg: 58, points, protonsAt: NOW_S - 60, sScale: 1, sepRecoveryH: 30, protonEvent: true, protonEventUntil: NOW_S + 1700, protonWhy: 'held', edge: [] }
    await mount()
    for (const lat of [66, 78, 89, -89]) expect(coverAt('field:pca', lat, 20), `at ${lat}`).toBeCloseTo(WASH_COVER, 2)
    expect(coverAt('field:pca', 20, 20)).toBe(0)
  })
})

// WHO HEARS ME, WHO I HEAR: the signal lines. They were the library's dashed arcs, each its own material, racing all in
// step whenever the globe woke and frozen between. Now they are the light's: one mesh of fine whole lines.
describe('the signal lines are fine lines of light', () => {
  const heardMe = (call: string, lat: number, lon: number, ageSecs = 60) => ({ ...spot(call, lat, lon, '20m'), heardMe: true, ageSecs })
  const BERLIN = heardMe('DL1AA', 52.5, 13.5)
  /** Only the lines are light: no pools, no curtains. */
  const linesOnly = (more: Record<string, boolean> = {}) => saveGlobeLayers({ ...loadGlobeLayers(true), spots: false, decodes: false, muf: false, ...more })
  const lines = () => named('light:lines')
  const PER = 98
  const drawn = () => (lines()?.visible ? lines()!.geometry.getAttribute('position').count / PER : 0)
  const one = (name: string, k: number) => {
    const a = lines()!.geometry.getAttribute(name)
    return Array.from({ length: a.itemSize }, (_, c) => a.array[k * PER * a.itemSize + c])
  }
  const swell = () => lines()!.material.uniforms.time.value as number
  const over = async (secs: number) => {
    const [frames, was] = [fake.frames, swell()]
    await act(async () => {
      await vi.advanceTimersByTimeAsync(secs * 1000)
    })
    return { frames: fake.frames - frames, moved: swell() !== was }
  }

  it('a station that hears me: a line in the key’s green, the signal going out; one I hear: pale blue, coming in', async () => {
    linesOnly({ rxarcs: true })
    await mount({ spots: [BERLIN], stations: [st('JA1XX', 'PM95')] })
    expect(drawn()).toBe(2)
    expect(one('tint', 0).slice(0, 3)).toEqual(linear('#3ddc6a'))
    expect(one('life', 0)[2]).toBe(1)
    expect(one('tint', 1).slice(0, 3)).toEqual(linear('#8fb8d8'))
    expect(one('life', 1)[2]).toBe(-1)
  })
  it('an older report is a fainter line, by the flat maps’ own step', async () => {
    linesOnly()
    await mount({ spots: [BERLIN, heardMe('F1OLD', 48.5, 2, 900)] })
    expect([one('tint', 0)[3], one('tint', 1)[3]]).toEqual([1, expect.closeTo(0.6, 5)])
  })
  it('a station I heard a while ago is a fainter line than one I hear now, by the flat maps’ own step', async () => {
    linesOnly({ rxarcs: true })
    await mount({ stations: [st('JA1XX', 'PM95'), st('DL1AA', 'JO62', false, 'idle')] })
    expect(drawn()).toBe(2)
    expect([one('tint', 0)[3], one('tint', 1)[3]]).toEqual([1, expect.closeTo(0.55, 5)])
  })
  it('the station I work has its own path line, and no green line under it; without the path line it keeps the green one', async () => {
    const spots = [BERLIN, heardMe('JA1ZZ', 35, 139)]
    linesOnly()
    const r = await mount({ spots, selected: 'DL1AA' })
    expect(drawn()).toBe(1)
    // The one left ends in Japan, not in Berlin.
    expect(new THREE.Vector3(...Array.from({ length: 3 }, (_, c) => lines()!.geometry.getAttribute('position').array[(PER - 1) * 3 + c])).normalize().y).toBeCloseTo(Math.sin((35 * Math.PI) / 180), 3)
    r.unmount()
    for (const o of [...fake.scene().children]) fake.scene().remove(o)
    linesOnly({ paths: false })
    await mount({ spots, selected: 'DL1AA' })
    expect(drawn(), 'CONTROL').toBe(2)
  })
  it('the layers off: no line; nobody hears me: no line', async () => {
    linesOnly({ arcs: false, rxarcs: false })
    const r = await mount({ spots: [BERLIN], stations: [st('JA1XX', 'PM95')] })
    expect(drawn()).toBe(0)
    r.unmount()
    linesOnly()
    await mount({ spots: [spot('DL1AA', 52.5, 13.5, '20m')] })
    expect(drawn()).toBe(0)
  })
  it('shown: the light along them moves, at most the fastest rate', async () => {
    linesOnly()
    await mount({ spots: [BERLIN] })
    await over(20)
    expect(await over(10)).toEqual({ frames: AMBIENT_RATES[0] * 10, moved: true })
  })
  it('reduced motion: still, and no frame', async () => {
    document.documentElement.setAttribute('data-motion', 'reduce')
    linesOnly()
    await mount({ spots: [BERLIN] })
    await over(20)
    expect(await over(10)).toEqual({ frames: 0, moved: false })
    expect(swell()).toBe(0)
  })
  it('a hidden window: no frame, and the light where it was', async () => {
    linesOnly()
    await mount({ spots: [BERLIN] })
    await over(20)
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
    document.dispatchEvent(new Event('visibilitychange'))
    await over(20)
    expect(await over(10)).toEqual({ frames: 0, moved: false })
  })
  it('a computer that draws once a second: the lines stand still rather than hop', async () => {
    fake.card = 120
    linesOnly()
    await mount({ spots: [BERLIN] })
    await over(20)
    const slow = await over(10)
    expect(slow.frames).toBeLessThanOrEqual(11)
    expect(slow.moved).toBe(false)
  })
  it('the same report in a new snapshot: nothing is rebuilt and no frame drawn; a new report: the same material, new lines', async () => {
    document.documentElement.setAttribute('data-motion', 'reduce')
    linesOnly()
    const r = await mount({ spots: [BERLIN] })
    await over(20)
    const [geometry, material] = [lines()!.geometry, lines()!.material]
    const push = async (spots: unknown[]) => {
      const frames = fake.frames
      await act(async () => {
        r.rerender(view({ prop: snap(3, spots) }))
      })
      return fake.frames - frames
    }
    await push([{ ...BERLIN }])
    expect(lines()!.geometry, 'the same line in a new list').toBe(geometry)
    await push([{ ...BERLIN }, heardMe('JA1ZZ', 35, 139)])
    expect(lines()!.geometry).not.toBe(geometry)
    expect(lines()!.material, 'one shader for every roster').toBe(material)
    expect(drawn()).toBe(2)
  })
  it('a line goes: it stays for its fade, then it is gone; one comes: marked as new', async () => {
    linesOnly()
    const r = await mount({ spots: [BERLIN, heardMe('JA1ZZ', 35, 139)] })
    await over(20)
    expect(drawn()).toBe(2)
    await act(async () => {
      r.rerender(view({ prop: snap(3, [BERLIN, heardMe('VK2QQ', -33, 151)]) }))
    })
    expect(drawn(), 'the one that went is still drawn, fading').toBe(3)
    const when = lines()!.geometry.getAttribute('when')
    expect([when.array[0], when.array[1]], 'the one that stayed').toEqual([-1, -1])
    expect(when.array[PER * 2], 'the one that came').toBeGreaterThanOrEqual(0)
    expect(when.array[PER * 4 + 1], 'the one that went').toBeGreaterThanOrEqual(0)
    await over(LINE_FADE + 1)
    expect(drawn()).toBe(2)
    expect([...lines()!.geometry.getAttribute('when').array].every((v) => v === -1)).toBe(true)
  })
  it('with reduced motion a line is there or gone at once', async () => {
    document.documentElement.setAttribute('data-motion', 'reduce')
    linesOnly()
    const r = await mount({ spots: [BERLIN, heardMe('JA1ZZ', 35, 139)] })
    await act(async () => {
      r.rerender(view({ prop: snap(3, [BERLIN]) }))
    })
    expect(drawn()).toBe(1)
  })
  it('the key under the globe shows the two lines whole, as the globe draws them', async () => {
    const r = await mount({ spots: [BERLIN] })
    const samples = [...r.container.querySelectorAll('.globe3d-keys .map-legend-line')]
    expect(samples.map((s) => s.className)).toEqual(['map-legend-line tx whole', 'map-legend-line rx whole'])
  })
})
