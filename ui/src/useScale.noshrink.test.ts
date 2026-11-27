// @vitest-environment jsdom
//
// AUTO HOLDS THE MAIN WINDOW AT 100 % FROM 1280 CSS PX WIDE. A laptop window is laid out for its own
// size (the size class `useViewport` reads from the effective width picks the board drawn for it)
// instead of getting the 1920-class layout zoomed down to 80-85 %, where nearly every label fell under
// the 12 px floor. Measured in real Chrome before the change: 1366×768 auto-fitted to 85 % and laid out
// as `lg`; pinned to 100 % it laid out as `md`, the board drawn for it. Under 1280 wide (the smallest
// designed width) Auto shrinks as it always did, so such a window still lands on `md` or wider and
// never on `sm`. A scale the operator picks by hand below 100 % still applies, a pop-out keeps its own
// fit, and "Shrink to fit" (Settings, under Auto) gives back the old fit at every width.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { act, cleanup, renderHook } from '@testing-library/react'
import { useScale } from './useScale'
import { classifyViewport } from './useViewport'

const MODE_KEY = 'nexus-ui-scale-mode'
const CAP_KEY = 'nexus-ui-scale-cap'
const SHRINK_KEY = 'nexus-ui-scale-shrink'

function setWin(w: number, h: number, dpr = 1) {
  Object.defineProperty(window, 'innerWidth', { value: w, configurable: true, writable: true })
  Object.defineProperty(window, 'innerHeight', { value: h, configurable: true, writable: true })
  Object.defineProperty(window, 'devicePixelRatio', { value: dpr, configurable: true, writable: true })
}

function desktop(on: boolean) {
  const w = window as unknown as { __TAURI_INTERNALS__?: unknown }
  if (on) w.__TAURI_INTERNALS__ = { invoke: () => Promise.resolve(null) }
  else delete w.__TAURI_INTERNALS__
}

const frame = () =>
  act(async () => {
    await new Promise((r) => requestAnimationFrame(() => r(null)))
  })

async function resizeTo(w: number, h: number, dpr = 1) {
  setWin(w, h, dpr)
  await act(async () => {
    window.dispatchEvent(new Event('resize'))
    await new Promise((r) => requestAnimationFrame(() => r(null)))
  })
}

beforeEach(() => {
  localStorage.clear()
  window.history.replaceState(null, '', '/')
  window.matchMedia = ((query: string) => ({
    media: query,
    matches: true,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia
})
afterEach(() => {
  cleanup()
  desktop(false)
  window.history.replaceState(null, '', '/')
  setWin(1024, 768, 1)
})

// Laptop screens as the webview sees them: [name, CSS window, devicePixelRatio, the scale Auto applies,
// the class it lays out as]. A Windows display at 125 % hands over the screen divided by 1.25.
const LAPTOPS: Array<[string, number, number, number, number, string]> = [
  ['1366×768', 1366, 768, 1, 100, 'md'],
  ['1280×720', 1280, 720, 1, 100, 'md'],
  ['1280×800', 1280, 800, 1, 100, 'md'],
  ['1920×1080 at 125 %', 1536, 864, 1.25, 100, 'md'],
  // Under 1280 wide: the old fit, as before the change, and never the sm board.
  ['1366×768 at 125 %', 1093, 614, 1.25, 65, 'lg'],
  ['1280×720 at 125 %', 1024, 576, 1.25, 65, 'md'],
]

describe('Auto in the main window holds 100 % from 1280 wide', () => {
  for (const isDesktop of [true, false]) {
    describe(isDesktop ? 'desktop app' : 'browser', () => {
      it.each(LAPTOPS)('%s: Auto applies the expected scale and size class', async (_n, w, h, dpr, z, vc) => {
        desktop(isDesktop)
        setWin(w, h, dpr)
        const { result } = renderHook(() => useScale())
        expect(result.current.scale).toBe(z)
        await frame()
        expect(result.current.scale).toBe(z)
        expect(classifyViewport(w / (result.current.scale / 100))).toBe(vc)
        expect(result.current.fitOffer).toBeNull()
      })
    })
  }

  it('the boundary: 1280 wide holds 100 % on md, 1279 wide shrinks to the old fit and stays on md', async () => {
    setWin(1280, 720)
    const { result } = renderHook(() => useScale())
    await frame()
    expect(result.current.scale).toBe(100)
    expect(classifyViewport(1280 / (result.current.scale / 100))).toBe('md')
    await resizeTo(1279, 720)
    expect(result.current.scale).toBe(80) // 720 / 900, the old fit
    expect(classifyViewport(1279 / (result.current.scale / 100))).toBe('md')
    await resizeTo(1280, 720)
    expect(result.current.scale).toBe(100)
  })

  it('holds 100 % as the window is dragged down to 1280 wide, then shrinks as it always did', async () => {
    setWin(1920, 1040)
    const { result } = renderHook(() => useScale())
    await frame()
    for (const [w, h, z] of [
      [1600, 900, 100],
      [1366, 768, 100],
      [1280, 600, 100],
      [1200, 720, 80],
      [900, 600, 65],
    ] as const) {
      await resizeTo(w, h)
      expect(result.current.scale, `${w}×${h}`).toBe(z)
    }
  })

  it('field mode never shrinks a laptop either', async () => {
    setWin(1280, 720)
    const { result } = renderHook(() => useScale(true))
    expect(result.current.scale).toBe(100)
    await frame()
    expect(result.current.scale).toBe(100)
  })

  it('1920×1080 and up are unchanged: 100 % by default, a raised cap still grows the UI', async () => {
    setWin(1920, 1080)
    const a = renderHook(() => useScale())
    await frame()
    expect(a.result.current.scale).toBe(100)
    a.unmount()
    localStorage.setItem(CAP_KEY, '125')
    const b = renderHook(() => useScale())
    await frame()
    expect(b.result.current.scale).toBe(110) // 1200×900 in 1920×1080 fits at 120 → the 110 step
  })

  it('a scale the operator pins below 100 % still applies', async () => {
    localStorage.setItem(MODE_KEY, '85')
    setWin(1366, 768)
    const { result } = renderHook(() => useScale())
    expect(result.current.scale).toBe(85)
    await frame()
    expect(result.current.scale).toBe(85)
  })

  it('a pop-out keeps its own fit and still tapers below 100 % at its minimum', async () => {
    window.history.replaceState(null, '', '/?panel=bandmapCw')
    setWin(380, 300)
    const { result } = renderHook(() => useScale())
    await frame()
    expect(result.current.scale).toBeLessThan(100)
  })

  it('Shrink to fit on gives back the old fit exactly, live, and stores the choice', async () => {
    setWin(1366, 768)
    const { result } = renderHook(() => useScale())
    await frame()
    expect(result.current.shrink).toBe(false)
    expect(result.current.scale).toBe(100)
    act(() => result.current.setShrink(true))
    await frame()
    expect(result.current.scale).toBe(85)
    expect(localStorage.getItem(SHRINK_KEY)).toBe('on')
    act(() => result.current.setShrink(false))
    await frame()
    expect(result.current.scale).toBe(100)
    expect(localStorage.getItem(SHRINK_KEY)).toBe('off')
  })

  it('a stored Shrink to fit applies from the first render; a damaged value reads as off', async () => {
    localStorage.setItem(SHRINK_KEY, 'on')
    setWin(1280, 720)
    const a = renderHook(() => useScale())
    expect(a.result.current.scale).toBe(80)
    a.unmount()
    localStorage.setItem(SHRINK_KEY, '{"oops":')
    const b = renderHook(() => useScale())
    expect(b.result.current.shrink).toBe(false)
    expect(b.result.current.scale).toBe(100)
  })
})
