// @vitest-environment jsdom
//
// AN UNMOUNTED MAP LEAVES NO ELEMENT OF ITSELF IN THE MAP MODULE.
//
// A Dark or Night 2-D map reads its marker inks from a hidden display well inside the map, and the ink reader
// keeps that element as module state while the map paints. Night is the default 2-D map on the dark theme, so
// every dark window's map hands the reader its well. Held past unmount, that one element keeps the whole
// detached tree it hung in (the window's DOM up to the removed root) alive for as long as the module lives:
// the control census re-imports the app on every mount, and those trees ran its worker out of heap. What this
// file holds: while a Dark or Night map paints, the reader holds that map's well; once it unmounts, nothing.
import { act, cleanup, render } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

vi.mock('../api', () => ({
  getAurora: vi.fn(async () => null),
  getDeclination: vi.fn(async () => null),
  getPca: vi.fn(async () => null),
  getSatellites: vi.fn(async () => null),
  getLogStats: vi.fn(async () => null),
  getOtaMapSpots: vi.fn(async () => []),
  getPotaActivator: vi.fn(async () => ({ calls: [], parks: [] })),
}))

import { MapView, heldInkScope } from './MapView'

class RO {
  observe() {}
  unobserve() {}
  disconnect() {}
}

beforeEach(() => {
  localStorage.clear()
  ;(globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = RO
  ;(globalThis as unknown as { Path2D: unknown }).Path2D = class {
    moveTo() {}
    lineTo() {}
    closePath() {}
    arc() {}
    rect() {}
  }
  // jsdom has no 2-D canvas: a context that accepts every call.
  const ctx = new Proxy({} as Record<string | symbol, unknown>, {
    get: (t, k) => (k in t ? t[k] : () => ({ addColorStop() {}, width: 0 })),
    set: (t, k, v) => ((t[k] = v), true),
  })
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => ctx as unknown as RenderingContext)
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1000)
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(800)
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

const props = { myGrid: 'EN52', myCall: '', stations: [], prop: null, selectedCall: null, onSelectCall: () => {}, needByCall: new Map(), intent: 'dx' as const }

async function mount(theme: 'light' | 'dark') {
  await act(async () => {
    render(<MapView {...props} theme={theme} />)
  })
}

it('a dark window’s map (Night by default) reads its own well, and leaves none once it unmounts', async () => {
  await mount('dark')
  expect(heldInkScope(), 'a Night map reads its inks from its well').toBe(document.querySelector('span.well[hidden]'))
  cleanup()
  expect(heldInkScope(), 'the unmounted map’s well is still held').toBeNull()
})

it('a map with Dark picked reads its own well, and leaves none once it unmounts', async () => {
  localStorage.setItem('nexus.map.style', 'dark')
  await mount('light')
  expect(heldInkScope(), 'a Dark map reads its inks from its well').toBe(document.querySelector('span.well[hidden]'))
  cleanup()
  expect(heldInkScope(), 'the unmounted map’s well is still held').toBeNull()
})

it('a light window’s map with no pick reads the page, holding no element', async () => {
  await mount('light')
  expect(heldInkScope()).toBeNull()
})
