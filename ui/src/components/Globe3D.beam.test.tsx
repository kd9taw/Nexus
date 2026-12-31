// @vitest-environment jsdom
//
// THE BEAM HEADING ON THE 3-D GLOBE: the flat maps' layer. A line from the station the way the rotator says it points,
// near white on a thin dark edge, and the beam's two sides dashed. Off until it is ticked, and off it never asks the
// rotator; without a reported heading it draws nothing and its row says why. A new heading is one new frame, the same
// heading none, and every line it drew is disposed. The library is a stub, the scene a real THREE.Scene and Globe3D the
// real component (the Globe3D.ribbon.test harness).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { forwardRef, useEffect, useImperativeHandle } from 'react'
import { render, cleanup, act, fireEvent } from '@testing-library/react'
import * as THREE from 'three'
import { Line2 } from 'three/examples/jsm/lines/Line2.js'

const rot = vi.hoisted(() => ({ az: 135 as number | null, fails: false }))
const readRotatorState = vi.hoisted(() =>
  vi.fn(async () => {
    if (rot.fails) throw new Error('no answer')
    return { azDeg: rot.az, reading: 'position' }
  }),
)
vi.mock('../api', () => ({
  getAurora: vi.fn(async () => null),
  getPca: vi.fn(async () => null),
  getSatellites: vi.fn(async () => null),
  getSatTrackStatus: vi.fn(async () => null),
  readRotatorState,
}))
vi.mock('three/examples/jsm/postprocessing/UnrealBloomPass.js', () => ({
  UnrealBloomPass: class {
    setSize() {}
    dispose() {}
  },
}))
vi.mock('react-globe.gl', async () => {
  const THREE = await import('three')
  const controls = Object.assign(new THREE.EventDispatcher<Record<string, object>>(), { autoRotate: false, autoRotateSpeed: 0, connect() {}, disconnect() {} })
  const renderer = { domElement: document.createElement('canvas'), getContext: () => ({ isContextLost: () => false }), dispose() {}, forceContextLoss() {} }
  const scene = new THREE.Scene()
  const fake = {
    frames: 0,
    scene: () => scene,
    lights: () => [],
    getCoords: (lat: number, lng: number, alt = 0) => {
      const phi = ((90 - lat) * Math.PI) / 180
      const theta = ((90 - lng) * Math.PI) / 180
      const r = 100 * (1 + alt)
      return { x: r * Math.sin(phi) * Math.cos(theta), y: r * Math.cos(phi), z: r * Math.sin(phi) * Math.sin(theta) }
    },
    postProcessingComposer: () => ({ addPass() {}, passes: [] }),
    camera: () => ({ near: 0.05, updateProjectionMatrix: () => {} }),
    controls: () => controls,
    renderer: () => renderer,
    pointOfView: () => ({ lat: 0, lng: 0, altitude: 2.2 }),
    pauseAnimation: () => {},
    resumeAnimation: () => {
      fake.frames++
    },
  }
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
import { GLOBE_BLOOM_THRESHOLD } from '../features/globeBasemap'
import { loadGlobeLayers, saveGlobeLayers } from '../features/globeLayers'
import { MAP_LAYERS } from '../features/conditions/mapLayers'
import { ROTATOR_POLL_MS } from '../features/rotorTargets'
import { bearingDeg, haversineKm } from '../grid'
import { t } from '../i18n'

const fake = (ReactGlobe as unknown as { __fake: { frames: number; scene: () => THREE.Scene } }).__fake
const scene = fake.scene()

let disposed: Set<unknown>
beforeEach(() => {
  scene.clear()
  localStorage.clear()
  localStorage.setItem('nexus.connect.layersPanel.collapsed', '0')
  document.documentElement.setAttribute('data-motion', 'reduce')
  readRotatorState.mockClear()
  rot.az = 135
  rot.fails = false
  ;(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  const ctx = new Proxy({ getExtension: () => null } as Record<string | symbol, unknown>, {
    get: (t, k) => (k in t ? t[k] : () => ({ addColorStop() {}, width: 40 })),
  })
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => ctx as unknown as RenderingContext)
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(600)
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(400)
  disposed = new Set()
  for (const P of [THREE.Material.prototype, THREE.BufferGeometry.prototype]) {
    const was = P.dispose
    vi.spyOn(P, 'dispose').mockImplementation(function (this: THREE.Material & THREE.BufferGeometry) {
      disposed.add(this)
      was.call(this)
    })
  }
  vi.useFakeTimers({ now: Date.UTC(2026, 11, 31, 15) })
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.useRealTimers()
  document.documentElement.removeAttribute('data-motion')
})

const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))
async function mount(on = true) {
  if (on) saveGlobeLayers({ ...loadGlobeLayers(true), beam: true })
  const r = render(<Globe3D myGrid="EN52" myCall="" onSelectCall={() => {}} stations={[]} prop={null} selectedCall={null} />)
  await pass(10)
  return r
}
const lines = (name: string) => (scene.getObjectByName(name)?.children ?? []) as Line2[]
const beam = () => scene.children.filter((c) => c.name.startsWith('beam')).flatMap((g) => g.children as Line2[])
/** Where a line runs, as [km from the station, bearing from it] at each of its points but the first. */
const QTH = { lat: 42.5, lon: -89 }
function run(l: Line2) {
  const end = l.geometry.getAttribute('instanceEnd')
  return Array.from({ length: end.count }, (_, i) => {
    const v = new THREE.Vector3(end.getX(i), end.getY(i), end.getZ(i)).normalize()
    const to = { lat: (Math.asin(v.y) * 180) / Math.PI, lon: 90 - (Math.atan2(v.z, v.x) * 180) / Math.PI }
    return { km: haversineKm(QTH, to), bearing: bearingDeg(QTH, to) }
  })
}
const row = (r: ReturnType<typeof render>) => {
  const tip = MAP_LAYERS.find((l) => l.id === 'beam')!.tip()
  return [...r.container.querySelectorAll<HTMLLabelElement>('.globe3d-layers label')].find((l) => l.title === tip)
}

describe('the beam heading on the 3-D globe', () => {
  it('has a row in Layers, off by default: it draws nothing and never asks the rotator; ticked, it draws', async () => {
    const r = await mount(false)
    expect(row(r)?.textContent).toContain(t('map.layer.beam.label'))
    const box = () => row(r)!.querySelector('input')!
    expect(box().checked).toBe(false)
    expect(beam()).toHaveLength(0)
    expect(readRotatorState).not.toHaveBeenCalled()
    fireEvent.click(box())
    await pass(10)
    expect(beam().length).toBeGreaterThan(0)
    fireEvent.click(box())
    await pass(10)
    expect(beam(), 'and unticked, nothing').toHaveLength(0)
    const asked = readRotatorState.mock.calls.length
    await pass(3 * ROTATOR_POLL_MS)
    expect(readRotatorState.mock.calls.length, 'nor is the rotator asked').toBe(asked)
  })

  it.each([0, 135, 320])('runs along the reported bearing, %i degrees, from the station out to 12,000 km', async (az) => {
    rot.az = az
    await mount()
    const [line, ...more] = lines('beam')
    expect(more).toHaveLength(0)
    const at = run(line)
    expect(at[at.length - 1].km).toBeCloseTo(12000, -1)
    for (const p of at) expect(Math.abs(((p.bearing - az + 540) % 360) - 180), `${p.km} km out`).toBeLessThanOrEqual(1)
    // The sides: half the beam to each hand.
    const sides = lines('beam-sides').map((l) => run(l).pop()!.bearing)
    expect(sides.map((b) => Math.round((b - az + 540) % 360) - 180).sort((a, b) => a - b)).toEqual([-30, 30])
  })

  it('is a solid 2.5 px line near white on a darker, slightly wider one, with dashed 1.5 px sides', async () => {
    await mount()
    const look = (name: string) => {
      const m = lines(name)[0].material
      const { r, g, b } = m.color
      return { px: m.linewidth, dashed: m.dashed, light: 0.2126 * r + 0.7152 * g + 0.0722 * b }
    }
    const [line, edge, sides] = ['beam', 'beam-edge', 'beam-sides'].map(look)
    expect([line.px, line.dashed]).toEqual([2.5, false])
    expect([sides.px, sides.dashed]).toEqual([1.5, true])
    expect([edge.px, edge.dashed]).toEqual([4.5, false])
    expect(edge.light).toBeLessThan(0.02)
    for (const l of [line, sides]) {
      expect(l.light, 'near white').toBeGreaterThan(0.75)
      // Drawn over the ground, never added to it: below the threshold itself, it cannot be lifted over it.
      expect(l.light, 'and nothing the bloom spreads').toBeLessThan(GLOBE_BLOOM_THRESHOLD)
    }
    // The dark edge lies under the line.
    const names = scene.children.map((c) => c.name)
    expect(names.indexOf('beam-edge')).toBeLessThan(names.indexOf('beam'))
  })

  it.each(['no heading', 'no answer'])('with %s from the rotator: nothing is drawn, and the row says why', async (what) => {
    if (what === 'no answer') rot.fails = true
    else rot.az = null
    const r = await mount()
    expect(readRotatorState).toHaveBeenCalled()
    expect(beam()).toHaveLength(0)
    expect(row(r)!.parentElement!.textContent).toContain(t('map.layer.why.noBeam'))
    // The rotator is switched on.
    rot.fails = false
    rot.az = 90
    await pass(ROTATOR_POLL_MS)
    expect(beam().length).toBeGreaterThan(0)
    expect(row(r)!.parentElement!.textContent).not.toContain(t('map.layer.why.noBeam'))
  })

  it('a new heading is one frame and the old lines are disposed; the same heading draws and builds nothing', async () => {
    const r = await mount()
    await pass(5000)
    const first = beam()
    expect(first).toHaveLength(4)
    let frames = fake.frames
    await pass(3 * ROTATOR_POLL_MS)
    expect(beam(), 'the same heading').toEqual(first)
    expect(fake.frames - frames).toBe(0)
    // The clock's own tick draws the globe anew, and the beam's lines are still the ones they were.
    await pass(60_000)
    expect(fake.frames - frames).toBeGreaterThan(0)
    expect(beam().map((l, i) => l === first[i])).toEqual([true, true, true, true])
    rot.az = 140
    frames = fake.frames
    await pass(ROTATOR_POLL_MS)
    expect(fake.frames - frames, 'a new one').toBe(1)
    expect(beam()).toHaveLength(4)
    for (const l of first) for (const x of [l.geometry, l.material]) expect(disposed.has(x)).toBe(true)
    // The rotator gone: the line with it, never the last known heading.
    const last = beam()
    rot.fails = true
    await pass(ROTATOR_POLL_MS)
    expect(beam()).toHaveLength(0)
    for (const l of last) for (const x of [l.geometry, l.material]) expect(disposed.has(x)).toBe(true)
    r.unmount()
  })

  it('goes with the globe, disposed', async () => {
    const r = await mount()
    const last = beam()
    expect(last).toHaveLength(4)
    r.unmount()
    for (const l of last) for (const x of [l.geometry, l.material]) expect(disposed.has(x)).toBe(true)
  })
})
