// @vitest-environment jsdom
//
// THE REGIONAL PRESET OF THE BEAM MAP: on a board whose question is about a few hundred to a few thousand
// kilometres round the grid (the park boards, 6 m), the beam map opens with about 2,700 km from the grid to
// its short edge, and Reset returns there. Every other board's beam map opens on the whole Earth.
// Harness: MapView.beam.test.tsx's (the real component and a canvas that accepts every call), with the
// projection builder watched so the zoom the map really projects with is what is read.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, cleanup, act, fireEvent } from '@testing-library/react'

vi.mock('../api', () => ({
  getAurora: vi.fn(async () => null),
  getDeclination: vi.fn(async () => null),
  getPca: vi.fn(async () => null),
  getSatellites: vi.fn(async () => null),
  getLogStats: vi.fn(async () => null),
  getOtaMapSpots: vi.fn(async () => []),
  getPotaActivator: vi.fn(async () => ({ calls: [], parks: [] })),
  readRotatorState: vi.fn(async () => null),
}))
const seen = vi.hoisted(() => ({ zooms: [] as { kind: string; zoom: number }[] }))
vi.mock('../mapGeo', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../mapGeo')>()
  return {
    ...actual,
    makeProjection: (...a: Parameters<typeof actual.makeProjection>) => {
      seen.zooms.push({ kind: a[0], zoom: a[4]?.zoom ?? 1 })
      return actual.makeProjection(...a)
    },
  }
})

import { MapView } from './MapView'
import { REGIONAL_EDGE_KM, beamZoomFor, makeProjection, project } from '../mapGeo'
import { destination } from '../features/conditions/reach'
import { boardBeamZoom } from '../features/conditions/conditionsBoards'

class RO {
  observe() {}
  unobserve() {}
  disconnect() {}
}
beforeEach(() => {
  localStorage.clear()
  seen.zooms = []
  ;(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = RO
  const ctx = new Proxy({} as Record<string | symbol, unknown>, {
    get: (_t, k) => {
      if (k === 'measureText') return () => ({ width: 0 })
      return () => ({ addColorStop() {} })
    },
    set: () => true,
  })
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => ctx as unknown as RenderingContext)
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => 600)
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(() => 400)
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const lastZoom = (kind: string) => seen.zooms.filter((z) => z.kind === kind).slice(-1)[0]?.zoom
async function mount(props: { projection: 'aeqd' | 'world'; homeZoom?: number }) {
  let r!: ReturnType<typeof render>
  const el = (p: typeof props) => (
    <MapView myGrid="EN52" myCall="" theme={'dark' as never} stations={[]} prop={null} selectedCall={null} onSelectCall={() => {}} needByCall={new Map()} intent="pota" {...p} />
  )
  await act(async () => {
    r = render(el(props))
  })
  await act(async () => {
    await new Promise((res) => setTimeout(res, 20))
  })
  return { ...r, again: async (p: typeof props) => { await act(async () => r.rerender(el(p))); await act(async () => { await new Promise((res) => setTimeout(res, 20)) }) } }
}

describe('the Regional preset of the beam map', () => {
  it('the zoom puts the regional distance at the map’s short edge, whatever the map’s size', () => {
    const me = { lat: 42.5, lon: -89 }
    for (const [w, h] of [[600, 400], [940, 396], [500, 900]] as const) {
      const p = makeProjection('aeqd', me, w, h, { zoom: beamZoomFor(REGIONAL_EDGE_KM), rotate: null, panX: 0, panY: 0 })
      for (const bearing of [0, 90, 200]) {
        const [x, y] = project(p, destination(me.lat, me.lon, bearing, REGIONAL_EDGE_KM))!
        expect(Math.hypot(x - w / 2, y - h / 2), `${w}×${h} at ${bearing}°`).toBeCloseTo(Math.min(w, h) / 2, 0)
      }
    }
    expect(REGIONAL_EDGE_KM).toBeGreaterThanOrEqual(2400)
    expect(REGIONAL_EDGE_KM).toBeLessThanOrEqual(3000)
  })

  it('the park boards and 6m/VHF are regional; DX chase, Contest and the rest open on the whole Earth', () => {
    for (const id of ['pota', 'vhf', 'rove'] as const) expect(boardBeamZoom(id), id).toBe(beamZoomFor(REGIONAL_EDGE_KM))
    for (const id of ['dx', 'contest', 'sats', 'bandwatch', 'prop'] as const) expect(boardBeamZoom(id), id).toBeUndefined()
    expect(boardBeamZoom(null)).toBeUndefined()
  })

  it('the beam map opens at its home zoom, and Reset returns to it after a zoom out', async () => {
    const home = beamZoomFor(REGIONAL_EDGE_KM)
    const { container } = await mount({ projection: 'aeqd', homeZoom: home })
    expect(lastZoom('aeqd')).toBe(home)
    await act(async () => fireEvent.click(container.querySelector('[aria-label="Zoom out"]')!))
    expect(lastZoom('aeqd')).toBeLessThan(home)
    await act(async () => fireEvent.click(container.querySelector('.map-reset')!))
    expect(lastZoom('aeqd')).toBe(home)
  })

  it('without a home zoom the beam map opens on the whole Earth, and the flat map never takes the beam’s', async () => {
    const whole = await mount({ projection: 'aeqd' })
    expect(lastZoom('aeqd')).toBe(1)
    whole.unmount()
    seen.zooms = []
    await mount({ projection: 'world', homeZoom: beamZoomFor(REGIONAL_EDGE_KM) })
    expect(lastZoom('world')).toBe(1)
  })

  it('a board switch on the same view moves the map to the new board’s home', async () => {
    const home = beamZoomFor(REGIONAL_EDGE_KM)
    const m = await mount({ projection: 'aeqd', homeZoom: home })
    expect(lastZoom('aeqd')).toBe(home)
    await m.again({ projection: 'aeqd' })
    expect(lastZoom('aeqd')).toBe(1)
  })
})
