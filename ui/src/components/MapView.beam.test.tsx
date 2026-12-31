// @vitest-environment jsdom
//
// THE BEAM-HEADING LAYER reads the rotator only while it is on, and draws the rotator's reported bearing from the
// station: a great-circle line, near white on a thin dark edge, and the beam's two dashed sides, the 3-D globe's own
// (features/beamHeading; Globe3D.beam.test.tsx). Off, or with no reported heading, it reads or
// draws nothing — never a guessed bearing. Harness: MapView.units.test.tsx's (the real component, a canvas
// context that records what it is asked to draw).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, cleanup, act } from '@testing-library/react'

const rot = vi.hoisted(() => ({ az: 135 as number | null }))
const readRotatorState = vi.hoisted(() => vi.fn(async () => ({ azDeg: rot.az, reading: 'ok' })))
vi.mock('../api', () => ({
  getAurora: vi.fn(async () => null),
  getDeclination: vi.fn(async () => null),
  getPca: vi.fn(async () => null),
  getSatellites: vi.fn(async () => null),
  getLogStats: vi.fn(async () => null),
  getOtaMapSpots: vi.fn(async () => []),
  getPotaActivator: vi.fn(async () => ({ calls: [], parks: [] })),
  readRotatorState,
}))

import { MapView } from './MapView'
import { BEAM_LINE } from '../features/beamHeading'

class RO {
  observe() {}
  unobserve() {}
  disconnect() {}
}
let dashes = 0
/** Every line drawn, with what it was drawn with and the points it runs through ([x, y, whether the pen was down]). */
let strokes: { ink: unknown; px: unknown; alpha: unknown; dash: number[]; pts: [number, number, boolean][] }[] = []
beforeEach(() => {
  localStorage.clear()
  dashes = 0
  strokes = []
  let dash: number[] = []
  let pts: [number, number, boolean][] = []
  readRotatorState.mockClear()
  rot.az = 135
  ;(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = RO
  const ctx = new Proxy({} as Record<string | symbol, unknown>, {
    get: (s, k) => {
      if (k === 'beginPath') return () => void (pts = [])
      if (k === 'moveTo' || k === 'lineTo') return (x: number, y: number) => void pts.push([x, y, k === 'lineTo'])
      if (k === 'stroke') return () => void strokes.push({ ink: s.strokeStyle, px: s.lineWidth, alpha: s.globalAlpha, dash, pts })
      if (k === 'measureText') return () => ({ width: 0 })
      if (k === 'setLineDash') return (d: number[]) => { dash = d; if (d.length > 0) dashes++ }
      return () => ({ addColorStop() {} })
    },
    set: (s, k, v) => { s[k] = v; return true },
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

function beam(on: boolean): void {
  localStorage.setItem('nexus.connect.intents', JSON.stringify({ dx: { layers: { beam: { visible: on } } } }))
}
async function mount(myGrid = 'EN52') {
  await act(async () => {
    render(<MapView myGrid={myGrid} myCall="" theme={'dark' as never} stations={[]} prop={null} selectedCall={null} onSelectCall={() => {}} needByCall={new Map()} intent="dx" projection="world" />)
  })
  await act(async () => {
    await new Promise((r) => setTimeout(r, 20))
  })
}

describe('the beam-heading layer', () => {
  it('off by default: it never reads the rotator', async () => {
    await mount()
    expect(readRotatorState).not.toHaveBeenCalled()
  })

  it('on: it reads the rotator and draws the beam’s dashed edges', async () => {
    beam(true)
    await mount()
    expect(readRotatorState).toHaveBeenCalled()
    expect(dashes).toBeGreaterThan(0)
  })

  it('on, with a rotator that reports no heading: nothing is drawn', async () => {
    rot.az = null
    beam(true)
    await mount()
    expect(readRotatorState).toHaveBeenCalled()
    expect(dashes).toBe(0)
  })

  /** The lines of the last picture that start at the station and are the beam's: by their ink. */
  const drawn = () => {
    const own = strokes.filter((x) => x.ink === BEAM_LINE.ink || x.ink === BEAM_LINE.edgeInk)
    return own.slice(-6)
  }

  it('is the globe’s own beam: solid and near white on a thin dark edge, its two sides dashed, on one too', async () => {
    beam(true)
    await mount()
    const { ink, px, sidePx, edgeInk, edgeAlpha, edgePx } = BEAM_LINE
    const side = [[edgeInk, sidePx + 2 * edgePx, true], [ink, sidePx, true]]
    expect(drawn().map((x) => [x.ink, x.px, x.dash.length > 0])).toEqual([[edgeInk, px + 2 * edgePx, false], [ink, px, false], ...side, ...side])
    // The layer's own opacity slider still rules it.
    expect(drawn().map((x) => x.alpha)).toEqual([0.85 * edgeAlpha, 0.85, 0.85 * edgeAlpha, 0.85, 0.85 * edgeAlpha, 0.85])
    const [edge, line, , left, , right] = drawn().map((x) => x.pts)
    expect(edge, 'the edge lies under the line, point for point').toEqual(line)
    // 135 degrees: down and to the right on the World view, the sides to either hand.
    const end = (p: typeof line) => p[p.length - 1]
    expect(line[0].slice(0, 2)).toEqual(left[0].slice(0, 2))
    expect(end(line)[0]).toBeGreaterThan(line[0][0] + 50)
    expect(end(line)[1]).toBeGreaterThan(line[0][1] + 50)
    expect(end(left)[1]).toBeLessThan(end(right)[1])
  })

  it('due north over the pole on the World view: no line is drawn back across the map', async () => {
    // Its right side runs due north. Past the pole it lies on the map's own seam: on the left edge or on the right one,
    // by the last digit of a rounding.
    rot.az = 330
    beam(true)
    await mount()
    expect(drawn()).toHaveLength(6)
    for (const { pts } of drawn()) {
      const jumps = pts.flatMap(([x, , down], i) => (i > 0 && down ? [Math.abs(x - pts[i - 1][0])] : []))
      expect(jumps.length).toBeGreaterThan(20)
      expect(Math.max(...jumps)).toBeLessThan(600 * 0.6)
    }
  })
})
