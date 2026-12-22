// @vitest-environment jsdom
//
// THE BEAM-HEADING LAYER reads the rotator only while it is on, and draws the rotator's reported bearing from the
// station: a great-circle line and the beam's two dashed edges. Off, or with no reported heading, it reads or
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

class RO {
  observe() {}
  unobserve() {}
  disconnect() {}
}
let dashes = 0
beforeEach(() => {
  localStorage.clear()
  dashes = 0
  readRotatorState.mockClear()
  rot.az = 135
  ;(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = RO
  const ctx = new Proxy({} as Record<string | symbol, unknown>, {
    get: (_t, k) => {
      if (k === 'measureText') return () => ({ width: 0 })
      if (k === 'setLineDash') return (d: number[]) => { if (d.length > 0) dashes++ }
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

function beam(on: boolean): void {
  localStorage.setItem('nexus.connect.intents', JSON.stringify({ dx: { layers: { beam: { visible: on } } } }))
}
async function mount() {
  await act(async () => {
    render(<MapView myGrid="EN52" myCall="" theme={'dark' as never} stations={[]} prop={null} selectedCall={null} onSelectCall={() => {}} needByCall={new Map()} intent="dx" projection="world" />)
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
})
