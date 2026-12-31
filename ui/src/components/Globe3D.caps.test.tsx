// @vitest-environment jsdom
//
// THE CAPS AND OVALS ON THE 3-D GLOBE: the aurora layer turns itself on in a storm and draws OVATION's
// own edge, and none at all when OVATION is stale; the polar cap's approximate edge is
// a dashed line group only at a measured Kp; the cap and aurora chips sit in the chip stack. Each with
// a control. The pure rules are pinned in capsNow.test.ts and the 2-D map's in MapView.caps.test.tsx.
//
// The react-globe.gl stub is the one Globe3D.sky.test.tsx uses (jsdom has no WebGL); Globe3D is the
// REAL component.
import { describe, it, expect, vi, beforeEach, afterEach, beforeAll, afterAll } from 'vitest'
import { forwardRef, useEffect, useImperativeHandle } from 'react'
import { render, cleanup, act, fireEvent } from '@testing-library/react'
import type { PropagationSnapshot } from '../types'
import type * as THREE_NS from 'three'

// Times print in UTC and local (features/zoneTime). This file pins UTC so both sides read alike
// and the expected strings stay plain; zoneTime.test.ts proves the local side in other zones.
const ZONE_PRIOR_TZ = process.env.TZ
beforeAll(() => {
  process.env.TZ = 'UTC'
})
afterAll(() => {
  if (ZONE_PRIOR_TZ === undefined) delete process.env.TZ
  else process.env.TZ = ZONE_PRIOR_TZ
})

const feeds = vi.hoisted(() => ({ aurora: null as unknown, pca: null as unknown, kpForecast: { points: [] } as unknown, arrival: null as unknown }))
vi.mock('../api', () => ({
  getAurora: vi.fn(async () => feeds.aurora),
  getPca: vi.fn(async () => feeds.pca),
  getSatellites: vi.fn(async () => null),
  getSatTrackStatus: vi.fn(async () => null),
  getKpForecast: vi.fn(async () => feeds.kpForecast),
  // The 2-D map's own feeds, for the test that unticks on the map and then opens the globe.
  getDeclination: vi.fn(async () => null),
  getLogStats: vi.fn(async () => null),
  getOtaMapSpots: vi.fn(async () => []),
  getPotaActivator: vi.fn(async () => ({ calls: [], parks: [] })),
  getArrivalOutlook: vi.fn(async () => feeds.arrival ?? { watch: null, model: null, l1: null, rationale: null }),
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
    // Invertible: x = longitude, y = latitude, z = altitude — where a marker went, read back.
    getCoords: (lat: number, lng: number, alt = 0) => ({ x: lng, y: lat, z: alt }),
    scene: () => scene,
    postProcessingComposer: () => ({ addPass() {}, passes: [] }),
    camera: () => ({ near: 0.05, updateProjectionMatrix: () => {} }),
    controls: () => controls,
    // What globeWebgl.tsx hands back when the globe goes (globeWebgl.test.tsx tests that part).
    renderer: () => renderer,
    // globe.gl's getter: where the camera is (its setter form is the same call with arguments).
    pointOfView: () => ({ lat: 0, lng: 0, altitude: 2.2 }),
    paused: false,
    frames: 0,
    pauseAnimation: () => {
      fake.paused = true
    },
    resumeAnimation: () => {
      fake.paused = false
      fake.frames++
    },
  }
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
import { getPca } from '../api'
import { MapView } from './MapView'
import * as ReactGlobe from 'react-globe.gl'
import * as THREE from 'three'
import { t } from '../i18n'
import { auroraDismissal, kpLabel, setAuroraDismissal } from '../capsNow'
import { loadGlobeLayers, saveGlobeLayers } from '../features/globeLayers'
import type { AuroraOval, PcaView } from '../types'
import { auroraInk, inkCss } from '../alertColors'

type FakeGlobe = { paused: boolean; frames: number; scene: () => THREE_NS.Scene }
const fake = (ReactGlobe as unknown as { __fake: FakeGlobe }).__fake

class RO {
  observe() {}
  unobserve() {}
  disconnect() {}
}

beforeEach(() => {
  vi.mocked(getPca).mockImplementation(async () => feeds.pca as never)
  fake.paused = false
  fake.frames = 0
  feeds.aurora = null
  feeds.pca = null
  feeds.kpForecast = { points: [] }
  feeds.arrival = null
  localStorage.clear()
  ;(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = RO
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
    () =>
      new Proxy({ getExtension: () => null } as Record<string | symbol, unknown>, {
        get: (t, k) => (k in t ? t[k] : () => ({ addColorStop() {} })),
      }) as unknown as RenderingContext,
  )
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
  // A wide window, where the Layers panel these tests click in starts open (useViewport publishes the width).
  document.documentElement.style.setProperty('--vw-eff', '1600px')
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(600)
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(400)
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.useRealTimers()
  const s = fake.scene()
  for (const o of [...s.children]) s.remove(o)
})

const NOW = Date.UTC(2026, 9, 31, 1, 30)
const NOW_S = NOW / 1000
const snap = (kp: number) =>
  ({
    source: 'live',
    asOf: NOW_S,
    spots: [],
    openings: [],
    dxpeditions: { workableNow: [] },
    spaceWx: { sfi: 150, kp, aIndex: 5, xrayClass: 'B2.0', flare: false, xrayLong: 2e-7, fetched: true, sfiAt: NOW_S - 3600, kpAt: NOW_S - 120, xrayAt: NOW_S - 60, aDay: NOW_S - 86400 },
  }) as unknown as PropagationSnapshot

async function mount(kp: number) {
  vi.useFakeTimers({ now: NOW })
  let r!: ReturnType<typeof render>
  await act(async () => {
    r = render(<Globe3D myGrid="EN52" myCall="" prop={snap(kp)} selectedCall={null} onSelectCall={() => {}} stations={[]} xrayLong={2e-7} />)
  })
  await act(async () => {
    await vi.advanceTimersByTimeAsync(10)
  })
  return r
}
const group = (name: string) => fake.scene().children.find((o) => o.name === name) as THREE_NS.Group | undefined
const layer = (name: string) => fake.scene().children.find((o) => o.name === name && o.visible)
type Field = THREE_NS.Mesh<THREE_NS.BufferGeometry, THREE_NS.ShaderMaterial>
/** How many cells of the aurora's picture are lit: 0 when it is hidden or absent. */
const auroraDots = () => {
  const px = (layer('field:aurora') as Field | undefined)?.material.uniforms.field.value.image.data as Uint16Array | undefined
  return px ? px.filter((v, i) => i % 4 === 3 && v > 0).length : 0
}
const dashed = (g: THREE_NS.Group) => (g.children[0] as THREE_NS.Line).material instanceof THREE.LineDashedMaterial

const ring = (lat: number): [number, number][] => [[-170, lat], [-90, lat], [0, lat], [90, lat], [170, lat]]
const LATS = Array.from({ length: 24 }, () => 60)
const OVAL: AuroraOval = {
  points: [{ lat: 66, lon: -100, prob: 50 }],
  observedAt: NOW_S - 20 * 60,
  forecastAt: NOW_S + 40 * 60,
  edge: { north: LATS, south: LATS.map((l) => -l) },
}
const PCA: PcaView = {
  j10: 150,
  a30Day: 1.5,
  a30Night: 0.8,
  cutoffDeg: 60,
  points: [{ lat: 72, lon: -100, db30: 1.4 }],
  protonsAt: NOW_S - 300,
  sScale: 2,
  sepRecoveryH: 24.235,
  protonEvent: true,
  protonEventUntil: NOW_S - 300 + 30 * 60,
  protonWhy: 'held',
  edge: [ring(62), ring(-62)],
}

describe('the aurora oval on the 3-D globe', () => {
  it('a storm turns the layer on and draws OVATION’s own edge, solid, with the chip saying why', async () => {
    feeds.aurora = OVAL
    const r = await mount(6)
    const g = group('auroraEdge')
    expect(g, 'the edge line group').toBeDefined()
    expect(auroraDots(), 'CONTROL: the current OVATION’s dots are drawn').toBeGreaterThan(0)
    expect(g!.children.length).toBe(2)
    expect(dashed(g!)).toBe(false)
    expect(r.container.querySelector('.wx-chip-stack .aurora-chip')!.textContent).toContain(
      t('map.aurora.chip.storm', { why: kpLabel({ kp: 6, source: 'estimated', at: NOW_S - 120 }) }),
    )
  })

  it('a stale OVATION draws no oval line and no dots, even in a storm, and the chip says it is out of date', async () => {
    feeds.aurora = { ...OVAL, forecastAt: NOW_S - 3600 }
    const r = await mount(6)
    expect(group('auroraEdge')).toBeUndefined()
    expect(auroraDots(), 'no aurora point cloud drawn').toBe(0)
    expect(r.container.querySelector('.aurora-chip')!.textContent).toContain(t('map.aurora.chip.stale', { time: '00:30 UTC · 00:30 local' }))
  })

  it('CONTROL — no storm and the layer off: no edge, no chip', async () => {
    feeds.aurora = OVAL
    const r = await mount(3)
    expect(group('auroraEdge')).toBeUndefined()
    expect(r.container.querySelector('.aurora-chip')).toBeNull()
  })
})

describe('an undated oval on the 3-D globe', () => {
  it('fails closed: no dots and no line, even in a storm, and the chip says its time is unknown', async () => {
    feeds.aurora = { points: OVAL.points, observedAt: null, forecastAt: null }
    const r = await mount(6)
    expect(auroraDots()).toBe(0)
    expect(group('auroraEdge')).toBeUndefined()
    expect(r.container.querySelector('.aurora-chip')!.textContent).toContain(t('map.aurora.chip.undated'))
  })
})

describe('the polar cap on the 3-D globe', () => {
  it('draws the approximate edge dashed at a measured Kp, with the cap chip', async () => {
    feeds.pca = PCA
    const r = await mount(3)
    const g = group('capEdge')
    expect(g).toBeDefined()
    expect(dashed(g!)).toBe(true)
    expect(r.container.querySelector('.wx-chip-stack .pca-chip')!.textContent).toContain(t('map.pca.head', { scale: 2, db: '1.4' }))
  })

  it('a proton reading 2 h old draws no cap, no edge and no chip on the globe', async () => {
    feeds.pca = { ...PCA, protonsAt: NOW_S - 7200, protonEvent: false, protonEventUntil: null, protonWhy: 'stale' }
    const r = await mount(3)
    expect(group('capEdge')).toBeUndefined()
    expect(r.container.querySelector('.pca-chip')).toBeNull()
    const c = fake.scene().children.find((o) => o.name === 'cloud:pca') as THREE_NS.Points | undefined
    expect(c?.visible ?? false, 'no cap shading').toBe(false)
  })

  it('CONTROL — without a measured Kp there is no edge line', async () => {
    feeds.pca = { ...PCA, cutoffDeg: null, edge: null }
    const r = await mount(3)
    expect(group('capEdge')).toBeUndefined()
    expect(r.container.querySelector('.pca-chip')).not.toBeNull()
  })
})

describe('round 3: the storm rule and the untick on the 3-D globe', () => {
  it('NOAA’s measured Kp 6 (a period that ended 90 min ago) beside an estimate of 3 turns the layer on, said as measured', async () => {
    const start = NOW_S - 90 * 60 - 3 * 3600
    feeds.kpForecast = { points: [{ timeUnix: start, kp: 6, kind: 'observed', noaaScale: null }] }
    feeds.aurora = OVAL
    const r = await mount(3)
    expect(group('auroraEdge'), 'the layer is on').toBeDefined()
    expect(r.container.querySelector('.aurora-chip')!.textContent).toContain(
      t('map.aurora.chip.storm', { why: kpLabel({ kp: 6, source: 'measured', at: start, until: start + 3 * 3600 }) }),
    )
  })

  it('an operator who had the aurora on and unticks it during a storm gets it off in one click, and it stays off', async () => {
    saveGlobeLayers({ ...loadGlobeLayers(true), aurora: true })
    feeds.aurora = OVAL
    const r = await mount(6)
    const box = () =>
      [...r.container.querySelectorAll('.globe3d-layers label')]
        .find((l) => l.textContent?.includes(t('globe.layer.aurora')))!
        .querySelector('input') as HTMLInputElement
    expect(box().checked).toBe(true)
    await act(async () => {
      fireEvent.click(box())
    })
    expect(box().checked).toBe(false)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(11 * 60_000)
    })
    expect(box().checked).toBe(false)
    expect(group('auroraEdge')).toBeUndefined()
  })
})

describe('round 4: one untick for the whole storm, on the 3-D globe too', () => {
  const box = (c: HTMLElement) =>
    [...c.querySelectorAll('.globe3d-layers label')]
      .find((l) => l.textContent?.includes(t('globe.layer.aurora')))!
      .querySelector('input') as HTMLInputElement
  const globe = (kp: number) => <Globe3D myGrid="EN52" myCall="" prop={snap(kp)} selectedCall={null} onSelectCall={() => {}} stations={[]} xrayLong={2e-7} />

  it('G4: an untick of the storm’s layer survives a remount during the same storm', async () => {
    feeds.aurora = OVAL
    const r = await mount(6)
    expect(box(r.container).checked).toBe(true)
    await act(async () => {
      fireEvent.click(box(r.container))
    })
    cleanup()
    const r2 = await mount(6)
    expect(box(r2.container).checked).toBe(false)
    expect(group('auroraEdge')).toBeUndefined()
  })

  it('an untick on the 2-D map holds when the 3-D globe opens, in the same storm', async () => {
    feeds.aurora = OVAL
    vi.useFakeTimers({ now: NOW })
    let m!: ReturnType<typeof render>
    await act(async () => {
      m = render(
        <MapView myGrid="EN52" myCall="" theme={'dark' as never} stations={[]} prop={snap(6)} selectedCall={null} onSelectCall={() => {}} needByCall={new Map()} intent="dx" projection="world" />,
      )
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10)
    })
    const mapBox = [...m.container.querySelectorAll('.map-layer')]
      .find((r) => r.textContent?.includes(t('map.layer.aurora.label')))!
      .querySelector('input') as HTMLInputElement
    expect(mapBox.checked, 'CONTROL: the storm had it on').toBe(true)
    await act(async () => {
      fireEvent.click(mapBox)
    })
    cleanup()
    const r = await mount(6)
    expect(box(r.container).checked).toBe(false)
  })

  it('an untick on a quiet day does not stop the next storm turning the layer on', async () => {
    saveGlobeLayers({ ...loadGlobeLayers(true), aurora: true })
    feeds.aurora = OVAL
    const r = await mount(3)
    await act(async () => {
      fireEvent.click(box(r.container))
    })
    expect(box(r.container).checked).toBe(false)
    await act(async () => {
      r.rerender(globe(6))
    })
    expect(box(r.container).checked, 'the storm turns it on').toBe(true)
  })

  it('measured Kp 4 beside an estimate of 6.3 turns it on, said as the estimate', async () => {
    feeds.kpForecast = { points: [{ timeUnix: NOW_S - 90 * 60 - 3 * 3600, kp: 4, kind: 'observed', noaaScale: null }] }
    feeds.aurora = OVAL
    const r = await mount(6.3)
    expect(group('auroraEdge')).toBeDefined()
    expect(r.container.querySelector('.aurora-chip')!.textContent).toContain(
      t('map.aurora.chip.storm', { why: kpLabel({ kp: 6.3, source: 'estimated', at: NOW_S - 120 }) }),
    )
  })
})

describe('round 5: the globe’s own clearing of the storm’s untick', () => {
  const box = (c: HTMLElement) =>
    [...c.querySelectorAll('.globe3d-layers label')]
      .find((l) => l.textContent?.includes(t('globe.layer.aurora')))!
      .querySelector('input') as HTMLInputElement
  const globe = (kp: number) => <Globe3D myGrid="EN52" myCall="" prop={snap(kp)} selectedCall={null} onSelectCall={() => {}} stations={[]} xrayLong={2e-7} />

  it('R5: the globe mounting on a quiet sky keeps a held untick (it has seen no storm end)', async () => {
    setAuroraDismissal(true)
    feeds.aurora = OVAL
    await mount(3)
    expect(auroraDismissal()).toBe(true)
  })

  it('the storm ends with the globe on screen (no App here): the untick goes, and the next storm turns the layer on', async () => {
    feeds.aurora = OVAL
    const r = await mount(6)
    await act(async () => {
      fireEvent.click(box(r.container))
    })
    expect(auroraDismissal()).toBe(true)
    await act(async () => {
      r.rerender(globe(3))
    })
    expect(auroraDismissal(), 'the globe saw the storm end').toBe(false)
    await act(async () => {
      r.rerender(globe(6))
    })
    expect(box(r.container).checked, 'a new storm, no untick yet').toBe(true)
  })
})

describe('round 7: on the 3-D globe the held event goes AT its until', () => {
  it('until 30 s after a tick, polls failing: held 1 s before, gone 1 s after', async () => {
    feeds.pca = { ...PCA, protonsAt: NOW_S + 90 - 30 * 60, protonEventUntil: NOW_S + 90 }
    const r = await mount(3)
    vi.mocked(getPca).mockImplementation(async () => {
      throw new Error('link down')
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(89_000 - 10)
    })
    expect(r.container.querySelector('.pca-chip'), 'held at until − 1 s').not.toBeNull()
    expect(group('capEdge'), 'CONTROL: the edge is drawn').toBeDefined()
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2_000)
    })
    expect(r.container.querySelector('.pca-chip'), 'gone at until + 1 s, before the next tick').toBeNull()
    expect(group('capEdge')).toBeUndefined()
  })
})

describe('a big-event day on a narrow globe: two chips and "+N more"', () => {
  const WATCH_IN_FORCE = {
    watch: { serial: 7, code: 'WATA20', issued: NOW_S - 3600, days: [], comment: null, window: [NOW_S - 3600, NOW_S + 86_400], maxG: 2 },
    model: null,
    l1: null,
    rationale: null,
  }
  const stackOf = (c: HTMLElement) => c.querySelector('.wx-chip-stack') as HTMLElement

  it('a proton event, a storm and a watch at once: the cap and aurora chips show, the watch is behind "+1 more"', async () => {
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(300)
    feeds.pca = PCA
    feeds.aurora = OVAL
    feeds.arrival = WATCH_IN_FORCE
    const r = await mount(6)
    expect(stackOf(r.container).querySelector('.pca-chip')).not.toBeNull()
    expect(stackOf(r.container).querySelector('.aurora-chip')).not.toBeNull()
    expect(stackOf(r.container).querySelector('.arrival-chip')).toBeNull()
    const more = stackOf(r.container).querySelector('.wx-chip-more') as HTMLButtonElement
    expect(more.textContent).toBe(t('map.wx.more', { n: 1 }))
    fireEvent.click(more)
    await act(async () => {})
    expect(document.querySelector('.ui-dialog.wx-more-dialog .arrival-chip')!.textContent).toContain('G2 watch')
  })

  it('CONTROL — the same sky on a wide globe shows all three chips and no "+N more"', async () => {
    feeds.pca = PCA
    feeds.aurora = OVAL
    feeds.arrival = WATCH_IN_FORCE
    const r = await mount(6)
    expect(stackOf(r.container).querySelector('.arrival-chip')).not.toBeNull()
    expect(stackOf(r.container).querySelector('.wx-chip-more')).toBeNull()
  })
})

describe('closing the proton and aurora cards on the 3-D globe', () => {
  const closeAll = async (c: HTMLElement) => {
    for (const x of [...c.querySelectorAll('.wx-card-x')]) await act(async () => void fireEvent.click(x))
  }
  it('leaves the aurora drawn, and each comes back for a stronger event', async () => {
    feeds.aurora = OVAL
    feeds.pca = PCA
    let r = await mount(6)
    const up = () => ['.pca-chip', '.aurora-chip'].map((k) => r.container.querySelector(k) !== null)
    expect(up()).toEqual([true, true])
    await closeAll(r.container)
    expect(up()).toEqual([false, false])
    expect(auroraDots(), 'the layer stays on').toBeGreaterThan(0)
    r.unmount()
    r = await mount(7)
    expect(up(), 'G3 now, the protons as they were').toEqual([false, true])
    r.unmount()
    feeds.pca = { ...PCA, sScale: 3 }
    r = await mount(6)
    expect(up()).toEqual([true, true])
  })
})

// THE LAYERS NEVER ADD UP TO A GLARE. An operator's globe had a white patch over the whole U.S.: every dot layer was added as
// light, and an evening's decodes stand on a few grid squares. The pixels are the globeglow probe's (real Chrome).
describe('no layer adds up its dots', () => {
  it('a pixel takes the brightest dot on it, never their sum: decodes, MUF and the polar cap', async () => {
    feeds.pca = PCA
    saveGlobeLayers({ ...loadGlobeLayers(true), decodes: true, muf: true, pca: true })
    vi.useFakeTimers({ now: NOW })
    const stations = Array.from({ length: 300 }, (_, i) => ({ call: `K${i}`, grid: 'EN52', snr: -10 }))
    await act(async () => {
      render(
        <Globe3D myGrid="EN52" myCall="" prop={snap(3)} selectedCall={null} onSelectCall={() => {}} stations={stations as never} xrayLong={2e-7} muf={[{ lat: 40, lon: -105, mufMhz: 12 } as never]} />,
      )
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10)
    })
    const clouds = fake.scene().children.filter((o) => o.name.startsWith('cloud:') && o.visible) as THREE_NS.Points[]
    expect(clouds.map((c) => c.name).sort()).toEqual(['cloud:decodes', 'cloud:muf', 'cloud:pca'])
    for (const c of clouds) {
      const m = c.material as THREE_NS.PointsMaterial
      expect([m.blending, m.blendEquation, m.premultipliedAlpha], c.name).toEqual([THREE.CustomBlending, THREE.MaxEquation, true])
    }
  })
  it('the band heat and the aurora are blended over the ground, and lie under the lines and dots', async () => {
    feeds.aurora = OVAL
    saveGlobeLayers({ ...loadGlobeLayers(true), heat: true })
    vi.useFakeTimers({ now: NOW })
    const spots = Array.from({ length: 400 }, (_, i) => ({ call: `K${i}`, lat: 37.6, lon: -91.87, band: '40m', heardMe: false, ageSecs: 60, time: NOW_S, approx: true, freqMhz: null, mode: null }))
    await act(async () => {
      render(<Globe3D myGrid="EN52" myCall="" prop={{ ...snap(6), spots } as never} selectedCall={null} onSelectCall={() => {}} stations={[]} xrayLong={2e-7} />)
    })
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10)
    })
    for (const name of ['field:heat', 'field:aurora']) {
      const f = layer(name) as Field
      expect(f, name).toBeDefined()
      expect([f.material.blending, f.material.depthWrite], name).toEqual([THREE.NormalBlending, false])
      expect(f.renderOrder, name).toBeLessThan(0)
    }
  })
})

describe('the aurora’s color is the storm’s, on the globe as on the flat map', () => {
  const lineInk = () => ((group('auroraEdge')!.children[0] as THREE_NS.Line).material as THREE_NS.LineBasicMaterial).color.getHexString()
  const inkHex = (g: number) => new THREE.Color(inkCss(auroraInk(g))).getHexString()
  it('NOAA’s watch over a quiet field is the calm green; Kp 8 is deep crimson, on the oval and the card, with a rose edge', async () => {
    feeds.aurora = OVAL
    feeds.arrival = { watch: { serial: 1, code: '', issued: NOW_S, days: [], comment: null, window: null, maxG: 4 }, model: null, l1: null, rationale: null }
    let r = await mount(2)
    expect(lineInk()).toBe(inkHex(0))
    const calm = (layer('field:aurora') as Field).material.uniforms.ink.value.getHexString()
    expect((r.container.querySelector('.aurora-chip') as HTMLElement).style.borderLeftColor).toBe(inkCss(auroraInk(0)))
    cleanup()
    for (const o of [...fake.scene().children]) fake.scene().remove(o)
    r = await mount(8)
    expect(lineInk(), 'the crimson oval has a rose edge, which reads on the dark side').toBe(inkHex(2))
    expect((layer('field:aurora') as Field).material.uniforms.ink.value.getHexString()).toBe(inkHex(4))
    expect(calm).not.toBe(inkHex(4))
    expect((r.container.querySelector('.aurora-chip') as HTMLElement).style.borderLeftColor).toBe(inkCss(auroraInk(4)))
  })
})

describe('the aurora shimmers one frame a second, and not at all when nobody sees it or motion is reduced', () => {
  const uniforms = () => (layer('field:aurora') as Field).material.uniforms
  /** Frames drawn over 10 s (inside one minute of the globe's slow clock), once the opening has settled. */
  const tenSeconds = async () => {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_000)
    })
    const [frames, time] = [fake.frames, uniforms().time.value]
    for (let i = 0; i < 10; i++) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1_000)
      })
    }
    return { frames: fake.frames - frames, moved: uniforms().time.value !== time }
  }
  it('shown: ten frames in ten seconds', async () => {
    feeds.aurora = OVAL
    await mount(6)
    expect(uniforms().shimmer.value).toBeGreaterThan(0)
    expect(await tenSeconds()).toEqual({ frames: 10, moved: true })
  })
  it('reduced motion, the system’s or the app’s: still, and no frame', async () => {
    feeds.aurora = OVAL
    document.documentElement.setAttribute('data-motion', 'reduce')
    try {
      await mount(6)
      expect(uniforms().shimmer.value).toBe(0)
      expect(await tenSeconds()).toEqual({ frames: 0, moved: false })
    } finally {
      document.documentElement.removeAttribute('data-motion')
    }
  })
  it('a hidden window: no frame', async () => {
    feeds.aurora = OVAL
    await mount(6)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_000)
    })
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
    document.dispatchEvent(new Event('visibilitychange'))
    expect(await tenSeconds()).toEqual({ frames: 0, moved: false })
  })
  it('CONTROL: with the layer off the globe draws nothing', async () => {
    feeds.aurora = OVAL
    await mount(3)
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20_000)
    })
    const frames = fake.frames
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000)
    })
    expect(fake.frames - frames).toBe(0)
  })
})
