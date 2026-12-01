// @vitest-environment jsdom
//
// SIMPLE NEVER DRAWS THE MAIN WINDOW BELOW 100 % (useScale.ts `SIMPLE_FLOOR`): it fits a small window by showing
// less. The floor is the last word over Auto and over a pin, it is applied when a stored choice is READ, and it
// touches neither Full nor a pop-out. The ceiling and the window's minimum are as they were.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { act, cleanup, renderHook } from '@testing-library/react'
import { __resetLayoutForTests, setLayout } from './features/layout'
import { SCALE_STEPS, layoutFloor, scaleCeiling, useScale } from './useScale'

function setWin(w: number, h: number) {
  Object.defineProperty(window, 'innerWidth', { value: w, configurable: true, writable: true })
  Object.defineProperty(window, 'innerHeight', { value: h, configurable: true, writable: true })
}
/** Let the hook's resize frame run. */
const frame = () => act(async () => void (await new Promise((r) => requestAnimationFrame(() => r(null)))))

beforeEach(() => {
  localStorage.clear()
  __resetLayoutForTests()
  window.history.replaceState(null, '', '/')
})
afterEach(() => {
  cleanup()
  window.history.replaceState(null, '', '/')
})

describe('the floor', () => {
  it('lifts every step under 100 to 100 in Simple’s main window, and nothing else', () => {
    for (const s of SCALE_STEPS) {
      expect(layoutFloor(s, 'simple', true), `simple ${s}`).toBe(s < 100 ? 100 : s)
      expect(layoutFloor(s, 'full', true), `full ${s}`).toBe(s)
      expect(layoutFloor(s, 'simple', false), `pop-out ${s}`).toBe(s)
    }
  })
})

describe('Auto in Simple', () => {
  it.each([[1366, 768], [1280, 720], [1280, 800], [1024, 600], [900, 600]])('%i×%i is drawn at 100 %%', async (w, h) => {
    localStorage.setItem('nexus-layout', 'simple')
    setWin(w, h)
    const { result } = renderHook(() => useScale())
    expect(result.current.scale).toBe(100)
    await frame()
    expect(result.current.scale).toBe(100)
  })

  it('a bigger window still grows under the operator’s cap, exactly as in Full', async () => {
    localStorage.setItem('nexus-ui-scale-cap', '150')
    setWin(3440, 1440)
    const full = renderHook(() => useScale())
    await frame()
    const fullScale = full.result.current.scale
    full.unmount()
    localStorage.setItem('nexus-layout', 'simple')
    __resetLayoutForTests()
    const simple = renderHook(() => useScale())
    await frame()
    expect(simple.result.current.scale).toBe(fullScale)
    expect(fullScale).toBeGreaterThan(100)
  })

  it('switching layout on a laptop window re-fits at once: Simple 100 %', async () => {
    setWin(1366, 768)
    const { result } = renderHook(() => useScale())
    await frame()
    const full = result.current.scale
    act(() => setLayout('simple'))
    await frame()
    expect(result.current.scale).toBe(100)
    act(() => setLayout('full'))
    await frame()
    expect(result.current.scale).toBe(full)
  })
})

describe('a pin in Simple', () => {
  it('⛔ a pin below 100 carried in Simple’s record is clamped ON LOAD: drawn at 100, the record not rewritten', async () => {
    localStorage.setItem('nexus-layout', 'simple')
    localStorage.setItem('nexus-ui-scale-mode-simple', '80')
    setWin(1366, 768)
    const { result } = renderHook(() => useScale())
    expect(result.current.scale).toBe(100)
    await frame()
    expect(result.current.scale).toBe(100)
    expect(result.current.mode).toBe(80)
    expect(localStorage.getItem('nexus-ui-scale-mode-simple')).toBe('80')
  })

  it('Full’s pin below 100 is Full’s: drawn as pinned there, and never read in Simple', async () => {
    localStorage.setItem('nexus-ui-scale-mode', '80')
    setWin(1920, 1080)
    const { result } = renderHook(() => useScale())
    await frame()
    expect(result.current.scale).toBe(80)
    act(() => setLayout('simple'))
    await frame()
    expect(result.current.mode).toBe('auto')
    expect(result.current.scale).toBeGreaterThanOrEqual(100)
    expect(localStorage.getItem('nexus-ui-scale-mode')).toBe('80')
  })

  it('a pin above 100 applies up to the ceiling, which is what it was (1366×768 of room)', async () => {
    localStorage.setItem('nexus-layout', 'simple')
    localStorage.setItem('nexus-ui-scale-mode-simple', '150')
    setWin(1366, 768)
    const { result } = renderHook(() => useScale())
    await frame()
    expect(result.current.scale).toBe(scaleCeiling(1366, 768))
    expect(scaleCeiling(1366, 768)).toBe(100)
    setWin(2560, 1440)
    act(() => void window.dispatchEvent(new Event('resize')))
    await frame()
    expect(result.current.scale).toBe(150)
  })

  it('a pop-out is not floored: its window is sized for its content', () => {
    localStorage.setItem('nexus-layout', 'simple')
    window.history.replaceState(null, '', '/?panel=waterfall')
    setWin(380, 180)
    const { result } = renderHook(() => useScale())
    expect(result.current.scale).toBe(65)
  })
})
