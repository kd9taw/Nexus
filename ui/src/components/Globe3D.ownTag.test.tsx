// @vitest-environment jsdom
//
// YOUR OWN STATION ON THE 3-D GLOBE: the 2-D maps' callsign tag, drawn with each frame of the scene, gone while the
// station is behind the globe, and never in the pointer's way; and the globe's keys, which stand after the globe in
// the page (before it, its canvas was painted over them). `react-globe.gl` is a stub with a real three.js scene and
// camera; the frame is the scene's own `onBeforeRender`, called as the renderer calls it.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { forwardRef, useEffect, useImperativeHandle } from 'react'
import { act, cleanup, render } from '@testing-library/react'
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
vi.mock('react-globe.gl', async () => {
  const T = await import('three')
  scene.now = new T.Scene()
  const controls = Object.assign(new T.EventDispatcher<Record<string, object>>(), { autoRotate: false, autoRotateSpeed: 0, connect() {}, disconnect() {} })
  const fake = {
    lights: () => [],
    getCoords: coords,
    scene: () => scene.now,
    postProcessingComposer: () => ({ addPass() {}, passes: [] }),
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
    return <div data-testid="globe" />
  })
  return { default: Globe }
})

import Globe3D from './Globe3D'
import { css, loadSheets } from '../cssCascade.testkit'

let ops: { k: string; a: unknown[] }[] = []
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
          if (own()) ops.push({ k: String(k), a })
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
