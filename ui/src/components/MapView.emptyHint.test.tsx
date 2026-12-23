// @vitest-environment jsdom
//
// "NOTHING DECODED WITH A GRID YET" IS FOR AN EMPTY MAP. The banner stood over every Conditions map whose
// own decodes carried no grid, while the map was full of live spots: it told the operator the map was empty
// over a map that was not. It stands now only while the map has nothing at all to draw, and never on the
// Satellites board, whose map is the birds.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, cleanup, act } from '@testing-library/react'
import { MapView, type MapIntent } from './MapView'
import type { MapSpot, PropagationSnapshot } from '../types'

vi.mock('../api', () => ({
  getAurora: vi.fn(async () => null),
  getDeclination: vi.fn(async () => null),
  getPca: vi.fn(async () => null),
  getSatellites: vi.fn(async () => null),
  getLogStats: vi.fn(async () => null),
  getOtaMapSpots: vi.fn(async () => []),
  getPotaActivator: vi.fn(async () => ({ calls: [], parks: [] })),
}))

class RO {
  observe() {}
  unobserve() {}
  disconnect() {}
}
;(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = RO

const spot = { call: 'DL1ABC', band: '20m', lat: 52, lon: 13, heardMe: false, ageSecs: 60, time: 0, approx: false } as MapSpot
const prop = (spots: MapSpot[]) => ({ source: 'live', spots, openings: [], dxpeditions: { active: [], upcoming: [], workableNow: [] } }) as unknown as PropagationSnapshot

async function hint(intent: MapIntent, p: PropagationSnapshot | null) {
  let v: ReturnType<typeof render>
  await act(async () => {
    v = render(<MapView myGrid="EN52" myCall="" theme={'dark' as never} stations={[]} prop={p} selectedCall={null} onSelectCall={() => {}} needByCall={new Map()} intent={intent} />)
  })
  return v!.container.querySelector('.map-empty-hint:not(.sats)')
}

afterEach(() => {
  cleanup()
  localStorage.clear()
})

describe('the empty-map banner', () => {
  it('stands over a map with nothing on it', async () => {
    expect(await hint('dx', prop([]))).not.toBeNull()
  })
  it('does not stand over live spots', async () => {
    expect(await hint('dx', prop([spot]))).toBeNull()
  })
  it('never stands on the Satellites board', async () => {
    expect(await hint('sats', prop([]))).toBeNull()
  })
  it('never stands on the 6m/VHF board, whose map is cut to 6 m and up: an HF decode left out is not "nothing decoded"', async () => {
    expect(await hint('vhf', prop([]))).toBeNull()
  })
  it('the ionosonde MUF key (40 m to 10 m) stands on an HF board and not on the 6m/VHF board', async () => {
    localStorage.setItem('nexus.connect.intents', JSON.stringify({ dx: { layers: { muf: { visible: true } } }, vhf: { layers: { muf: { visible: true } } } }))
    await hint('dx', prop([]))
    expect(document.querySelector('.muf-legend')).not.toBeNull()
    cleanup()
    await hint('vhf', prop([]))
    expect(document.querySelector('.muf-legend')).toBeNull()
  })
})
