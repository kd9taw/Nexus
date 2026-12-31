// @vitest-environment jsdom
//
// THE STATION THE 3-D GLOBE FOLLOWS: the 2-D map's rule (MapView.station.test) on the globe. The library is a stub,
// the scene a real THREE.Scene and Globe3D the real component (the Globe3D.ribbon.test harness).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { forwardRef, useEffect, useImperativeHandle } from 'react'
import { render, cleanup, act, fireEvent } from '@testing-library/react'
import * as THREE from 'three'
import { Line2 } from 'three/examples/jsm/lines/Line2.js'
import type { MapSpot, PropagationSnapshot, Station } from '../types'

vi.mock('../api', () => ({
  getAurora: vi.fn(async () => []),
  getPca: vi.fn(async () => null),
  getSatellites: vi.fn(async () => null),
  getSatTrackStatus: vi.fn(async () => null),
  rotatorBearingToCall: vi.fn(async () => {
    throw 'unknownStation'
  }),
}))
vi.mock('three/examples/jsm/postprocessing/UnrealBloomPass.js', () => ({
  UnrealBloomPass: class {
    setSize() {}
    dispose() {}
  },
}))

vi.mock('react-globe.gl', async () => {
  const THREE = await import('three')
  const controls = Object.assign(new THREE.EventDispatcher<Record<string, object>>(), {
    autoRotate: false,
    autoRotateSpeed: 0,
    connect() {},
    disconnect() {},
  })
  const renderer = {
    domElement: document.createElement('canvas'),
    getContext: () => ({ isContextLost: () => false }),
    dispose() {},
    forceContextLoss() {},
  }
  const scene = new THREE.Scene()
  const fake = {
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
    resumeAnimation: () => {},
  }
  const Globe = forwardRef<unknown, Record<string, unknown>>(function Globe(props, ref) {
    useImperativeHandle(ref, () => fake, [])
    useEffect(() => {
      ;(props.onGlobeReady as (() => void) | undefined)?.()
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [])
    return <div data-testid="globe" data-spots={(props.htmlElementsData as unknown[]).length} />
  })
  return { default: Globe, __scene: scene }
})

import Globe3D from './Globe3D'
import * as api from '../api'
import { publishStation, seatOf } from '../features/mapStation'
import { MAP_LAYERS } from '../features/conditions/mapLayers'
import { globeWithoutOthers, loadGlobeLayers } from '../features/globeLayers'
import { t } from '../i18n'
import * as ReactGlobe from 'react-globe.gl'

vi.setConfig({ testTimeout: 15_000 })

const scene = (ReactGlobe as unknown as { __scene: THREE.Scene }).__scene

class RO {
  observe() {}
  unobserve() {}
  disconnect() {}
}

beforeEach(() => {
  scene.clear()
  localStorage.clear()
  // The Layers panel open: a small window starts with it folded.
  localStorage.setItem('nexus.connect.layersPanel.collapsed', '0')
  ;(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = RO
  const ctx = new Proxy({ getExtension: () => null, measureText: () => ({ width: 40 }), fillText: (w: string) => void written.push(w) } as Record<string | symbol, unknown>, {
    get: (t, k) => (k in t ? t[k] : () => ({ addColorStop() {} })),
  })
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => ctx as unknown as RenderingContext)
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(600)
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(400)
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const DL = { call: 'DL1ABC', lat: 51, lon: 7, band: '20m', heardMe: true, ageSecs: 60, approx: false, freqMhz: 14.074, mode: 'FT8', entity: 'Germany' } as unknown as MapSpot
const JA = { call: 'JA1XYZ', grid: 'PM95', snr: -10, lastHeardSlot: 1, heardCount: 2, presence: 'active', worked: false } as unknown as Station
const PROP = { source: 'live', asOf: 1, spots: [DL], openings: [], dxpeditions: { workableNow: [] } } as unknown as PropagationSnapshot

const written: string[] = []
/** The words over the globe in one frame, seen from above the station: the overlay draws as the scene is drawn. */
const words = () => {
  const at = new THREE.Vector3()
  const [lat, lon] = [-33.5, 151]
  const phi = ((90 - lat) * Math.PI) / 180
  const theta = ((90 - lon) * Math.PI) / 180
  at.set(300 * Math.sin(phi) * Math.cos(theta), 300 * Math.cos(phi), 300 * Math.sin(phi) * Math.sin(theta))
  const cam = new THREE.PerspectiveCamera(50, 1.5, 1, 1000)
  cam.position.copy(at)
  cam.lookAt(0, 0, 0)
  cam.updateMatrixWorld()
  written.length = 0
  scene.onBeforeRender(null as never, null as never, cam, null as never, null as never, null as never)
  return [...written]
}
/** The long path: the globe's one dashed line of its kind. */
const longPaths = () => {
  let n = 0
  scene.traverse((o) => void (o instanceof Line2 && o.material.dashed && n++))
  return n
}
/** The decodes' cloud on screen, and how many spots the globe is given. */
const decodes = () => scene.getObjectByName('light:heard')?.visible ?? false
const spots = () => Number(document.querySelector<HTMLElement>('[data-testid="globe"]')!.dataset.spots)
async function globe(over: Partial<Parameters<typeof Globe3D>[0]> = {}) {
  const r = render(<Globe3D myGrid="EN52" myCall="" onSelectCall={() => {}} stations={[JA]} prop={PROP} selectedCall={null} {...over} />)
  await act(async () => {})
  const label = (id: string) => {
    const l = MAP_LAYERS.find((x) => x.id === id)!
    return [...r.container.querySelectorAll('label')].find((x) => x.title === l.tip()) as HTMLLabelElement | undefined
  }
  return { r, label, tick: (id: string) => act(async () => void fireEvent.click(label(id)!.querySelector('input')!)) }
}
const tell = (...a: Parameters<typeof publishStation>) => act(async () => publishStation(...a))

describe('the station the globe follows', () => {
  it('draws both paths and the mark for a contact, with a tick to turn them off', async () => {
    const g = await globe()
    const none = longPaths()
    await tell('contact', seatOf('VK2ABC', 'QF56'))
    expect(longPaths()).toBe(none + 1)
    expect(words()).toContain('VK2ABC')
    await g.tick('paths')
    expect(longPaths()).toBe(none)
    expect(words()).not.toContain('VK2ABC')
    await g.tick('paths')
    await tell('contact', null)
    expect(longPaths()).toBe(none)
    expect(words()).not.toContain('VK2ABC')
  })

  it('says approximate in words where only the country is known, and not where the grid is', async () => {
    vi.mocked(api.rotatorBearingToCall).mockResolvedValue({ pointed: { bearing: 260, to: 'country', grid: null, country: 'Australia' }, km: 15000 } as never)
    await globe()
    await tell('contact', seatOf('VK9ZZ'))
    await act(async () => {})
    expect(words()).toContain(`VK9ZZ (${t('map.path.approx')})`)
    await tell('contact', seatOf('VK2ABC', 'QF56'))
    expect(words()).toContain('VK2ABC')
  })

  it('Only the station you work leaves out every layer made of other stations', async () => {
    const heard = vi.fn()
    const g = await globe({ onLayerNotes: heard })
    const others = ['liveSpots', 'stations', 'txPaths', 'rxPaths', 'dxped', 'heat']
    for (const k of [...others, 'onlyStation']) if (!g.label(k)!.querySelector('input')!.checked) await g.tick(k)
    const stored = loadGlobeLayers(true)
    const drawn = globeWithoutOthers(stored)
    for (const k of others) {
      expect(heard.mock.lastCall![0][k], k).toBe(t('map.layer.why.hidden'))
      const key = MAP_LAYERS.find((l) => l.id === k)!.globe!
      expect([k, stored[key], drawn[key]]).toEqual([k, true, false])
    }
  })

  it('Only the station you work takes every other mark off and keeps the ticks', async () => {
    const g = await globe()
    await tell('contact', seatOf('VK2ABC', 'QF56'))
    expect([decodes(), spots()]).toEqual([true, 1])
    await g.tick('onlyStation')
    expect([decodes(), spots()]).toEqual([false, 0])
    expect(words()).toContain('VK2ABC')
    expect(loadGlobeLayers(true).spots).toBe(true)
    await g.tick('onlyStation')
    expect([decodes(), spots()]).toEqual([true, 1])
    await g.tick('onlyStation')
    await tell('contact', null)
    expect(g.r.container.querySelector('.map-empty-hint')?.textContent).toBe(t('map.onlyStation.nobody'))
  })

  it('gives every row a tip, and a layer that is on with nothing to draw its reason', async () => {
    const heard = vi.fn()
    const g = await globe({ prop: { ...PROP, spots: [] }, stations: [], onLayerNotes: heard })
    const rows = [...g.r.container.querySelectorAll<HTMLLabelElement>('.globe3d-layers label')].filter((l) => l.querySelector('input[type=checkbox]'))
    const tips = MAP_LAYERS.filter((l) => l.globe).map((l) => l.tip())
    for (const tip of tips) expect(rows.map((x) => x.title)).toContain(tip)
    expect(g.label('liveSpots')!.parentElement!.textContent).toContain(t('map.layer.why.noSpots'))
    expect(heard.mock.lastCall![0].paths).toBe(t('map.layer.why.noStation'))
  })

  it('says so when the station answers that it has no proton reading, and no satellites', async () => {
    const heard = vi.fn()
    const g = await globe({ onLayerNotes: heard })
    for (const k of ['pca', 'sats']) if (!g.label(k)!.querySelector('input')!.checked) await g.tick(k)
    expect(heard.mock.lastCall![0].pca).toBe(t('map.layer.pca.none'))
    expect(heard.mock.lastCall![0].sats).toBe(t('map.layer.why.noSats'))
  })

  it('before the first answer and offline, a layer has no data yet, and never states a fact', async () => {
    const never = () => new Promise<never>(() => {})
    for (const f of [api.getAurora, api.getPca, api.getSatellites]) vi.mocked(f as () => Promise<never>).mockImplementation(never)
    for (const prop of [null, { ...PROP, source: 'offline', spots: [] }]) {
      const heard = vi.fn()
      const g = await globe({ prop: prop as never, stations: [], muf: [], xrayLong: null, onLayerNotes: heard })
      for (const k of ['liveSpots', 'heat', 'txPaths', 'dxped', 'openings', 'flare', 'muf', 'sats', 'pca', 'aurora']) {
        if (!g.label(k)!.querySelector('input')!.checked) await g.tick(k)
        expect([k, heard.mock.lastCall![0][k]]).toEqual([k, t('map.layer.why.noData')])
      }
      g.r.unmount()
    }
  })
})
