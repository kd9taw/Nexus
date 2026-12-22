// @vitest-environment jsdom
//
// THE REACH RINGS' WORDS. A ring carries its band and nothing else, and its dashed skip zone line carries no
// words: the key under the map says what the two lines are. On a small map (the Beam map in a short cell) the
// rings crowd round the grid; their names must never land on one another, and each is haloed like every other
// map label so a band's light ink reads on the light theme's pale map. jsdom has no 2-D canvas, so the canvas
// gets a context that records its calls. MapView is the REAL component.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, cleanup, act } from '@testing-library/react'
import type { MufStation } from '../types'
import { destination } from '../features/conditions/reach'

const api = vi.hoisted(() => ({
  getAurora: vi.fn(async () => null),
  getDeclination: vi.fn(async () => null),
  getPca: vi.fn(async () => null),
  getSatellites: vi.fn(async () => null),
  getLogStats: vi.fn(async () => null),
  getOtaMapSpots: vi.fn(async () => []),
  getPotaActivator: vi.fn(async () => ({ calls: [], parks: [] })),
}))
vi.mock('../api', () => api)

import { MapView } from './MapView'

class RO {
  observe() {}
  unobserve() {}
  disconnect() {}
}

type Op = { k: string; a: unknown[] }
const ops: Op[] = []
const CHAR_W = 6
function recordingContext(canvas: HTMLCanvasElement) {
  const store: Record<string | symbol, unknown> = {}
  return new Proxy(store, {
    get: (t, k) => {
      if (k in t) return t[k]
      if (k === 'canvas') return canvas
      return (...a: unknown[]) => {
        ops.push({ k: String(k), a })
        if (k === 'measureText') return { width: String(a[0]).length * CHAR_W }
        return { addColorStop() {} }
      }
    },
  })
}

let side = 260
beforeEach(() => {
  localStorage.clear()
  ops.length = 0
  ;(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = RO
  const ctxs = new WeakMap<HTMLCanvasElement, unknown>()
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
    if (!ctxs.has(this)) ctxs.set(this, recordingContext(this))
    return ctxs.get(this) as RenderingContext
  })
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => side)
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(() => side)
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const EN52 = { lat: 42.5, lon: -89 }
// A daytime sky: every band from 40 m to 12 m has a first hop all round.
const DAY: MufStation[] = [0, 90, 180, 270].map((b) => ({ ...destination(EN52.lat, EN52.lon, b, 800), fof2Mhz: 8, mufMhz: 24, ageSecs: 300, confidence: 90 }))

async function mount(theme: 'dark' | 'light') {
  await act(async () => {
    render(
      <MapView
        myGrid="EN52"
        myCall=""
        theme={theme as never}
        stations={[]}
        prop={null}
        muf={DAY}
        selectedCall={null}
        onSelectCall={() => {}}
        needByCall={new Map()}
        intent="dx"
        projection="aeqd"
      />,
    )
  })
  await act(async () => {})
  await act(async () => {})
}

// The MUF rings, whose lines are named by their band too, are off on this board, so a band's name is a reach ring's.
const isReach = (s: string) => /\d+ ?m\b/.test(s)
const reachFills = () => ops.filter((o) => o.k === 'fillText' && isReach(String(o.a[0])))

describe('MapView: the reach rings name themselves without a pile-up', () => {
  for (const theme of ['dark', 'light'] as const) {
    it(`on a small ${theme} Beam map no two ring names overlap, and each is haloed`, async () => {
      side = 260
      await mount(theme)
      const fills = reachFills()
      expect(ops.some((o) => o.k === 'stroke')).toBe(true)
      // Every name is outlined first (strokeText at the same place): the halo.
      for (const f of fills) expect(ops.some((o) => o.k === 'strokeText' && o.a[0] === f.a[0] && o.a[1] === f.a[1] && o.a[2] === f.a[2])).toBe(true)
      // The last paint of the map is what shows: its names, as boxes, never overlap.
      const last = new Map<string, { x0: number; y0: number; x1: number; y1: number }>()
      for (const f of fills) {
        const [s, x, y] = f.a as [string, number, number]
        last.set(s, { x0: x, y0: y - 10, x1: x + s.length * CHAR_W, y1: y })
      }
      const boxes = [...last.values()]
      for (let i = 0; i < boxes.length; i++)
        for (let j = i + 1; j < boxes.length; j++) {
          const a = boxes[i], b = boxes[j]
          expect(a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1).toBe(false)
        }
    })
  }

  it('on a big map every ring keeps its name: the band alone, once a paint', async () => {
    side = 1400
    await mount('dark')
    const names = reachFills().map((f) => String(f.a[0]))
    expect(new Set(names).size).toBeGreaterThanOrEqual(3)
    for (const n of names) expect(n).toMatch(/^\d+m$/)
    // The dashed skip zone lines are drawn (a dash pattern is set for each) and no name is added for them.
    expect(ops.some((o) => o.k === 'setLineDash' && (o.a[0] as number[]).length === 2)).toBe(true)
    const paint = ops.slice(ops.map((o) => o.k).lastIndexOf('clearRect'))
    const last = paint.filter((o) => o.k === 'fillText' && isReach(String(o.a[0]))).map((o) => String(o.a[0]))
    expect(last.length).toBeGreaterThanOrEqual(3)
    expect(last, 'a band named twice in one paint: its skip zone is lettered too').toEqual([...new Set(last)])
    expect(ops.filter((o) => o.k === 'fillText' && /hop|skip/i.test(String(o.a[0])))).toEqual([])
  })
})
