// @vitest-environment jsdom
//
// The one-line hint when the WINDOW itself leaves the layout less than the floor: with Shrink to fit
// on, the 1366×768 comfort floor (useScale.ts `COMFORT_FLOOR`), typically a laptop screen under heavy
// OS display scaling, where Nexus's own scale cannot help; with it off (the default), the 1280×720
// design floor, and only in a window under 1280 wide (from there up Auto holds 100 % and the window is
// laid out for its size). At most once per screen and scaling, main window, desktop app only.
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { act, cleanup, renderHook } from '@testing-library/react'
import { useBelowFloorHint, belowComfortFloor } from './useBelowFloorHint'
import { dismissToast, subscribeToasts, type Toast } from './toast'
import { EN } from './i18n'

function setWin(w: number, h: number, dpr = 1.75) {
  Object.defineProperty(window, 'innerWidth', { value: w, configurable: true, writable: true })
  Object.defineProperty(window, 'innerHeight', { value: h, configurable: true, writable: true })
  Object.defineProperty(window, 'devicePixelRatio', { value: dpr, configurable: true, writable: true })
}
function desktop(on: boolean) {
  const w = window as unknown as { __TAURI_INTERNALS__?: unknown }
  if (on) w.__TAURI_INTERNALS__ = { invoke: () => Promise.resolve(null) }
  else delete w.__TAURI_INTERNALS__
}

let toasts: Toast[] = []
let unsub = () => {}
beforeEach(() => {
  localStorage.clear()
  window.history.replaceState(null, '', '/')
  desktop(true)
  unsub = subscribeToasts((ts) => (toasts = ts))
})
afterEach(() => {
  for (const t of toasts) dismissToast(t.id)
  unsub()
  cleanup()
  desktop(false)
  setWin(1024, 768, 1)
})

const HINT = EN['settings.workspace.scale.belowFloor']
const hints = () => toasts.filter((t) => t.message === HINT)

describe('belowComfortFloor', () => {
  it('measures the EFFECTIVE area: window ÷ the applied scale', () => {
    expect(belowComfortFloor(1366, 768, 100)).toBe(false)
    expect(belowComfortFloor(780, 438, 100)).toBe(true) // 1366×768 at 175 % OS scaling
    expect(belowComfortFloor(780, 438, 65)).toBe(true) // 1200×674 even at the smallest scale
    expect(belowComfortFloor(1280, 720, 75)).toBe(false) // Auto shrank it: 1707×960 of room
    expect(belowComfortFloor(1280, 720, 100)).toBe(true)
  })
})

describe('useBelowFloorHint with Shrink to fit on', () => {
  it('says it once when the window leaves the layout under the floor', async () => {
    setWin(780, 438)
    const { rerender } = renderHook(({ s }) => useBelowFloorHint(s, true), {
      initialProps: { s: 65 },
    })
    expect(hints()).toHaveLength(1)
    await act(async () => {
      window.dispatchEvent(new Event('resize'))
    })
    rerender({ s: 70 })
    expect(hints()).toHaveLength(1)
  })

  it('says it later when a resize first takes the window under the floor', async () => {
    setWin(1920, 1080)
    renderHook(() => useBelowFloorHint(100, true))
    expect(hints()).toHaveLength(0)
    setWin(1100, 600)
    await act(async () => {
      window.dispatchEvent(new Event('resize'))
    })
    expect(hints()).toHaveLength(1)
  })

  it('stays quiet on an unscaled display, where there is no scaling to lower', () => {
    setWin(1366, 689, 1) // a maximised 1366×768 laptop, pinned at 100 %
    renderHook(() => useBelowFloorHint(100, true))
    expect(hints()).toHaveLength(0)
  })

  it('stays quiet at or over the floor, in a pop-out and in a browser', () => {
    setWin(1366, 768)
    const a = renderHook(() => useBelowFloorHint(100, true))
    expect(hints()).toHaveLength(0)
    a.unmount()
    setWin(780, 438)
    window.history.replaceState(null, '', '/?panel=waterfall')
    const b = renderHook(() => useBelowFloorHint(100, true))
    expect(hints()).toHaveLength(0)
    b.unmount()
    window.history.replaceState(null, '', '/')
    desktop(false)
    renderHook(() => useBelowFloorHint(100, true))
    expect(hints()).toHaveLength(0)
  })
})

describe('useBelowFloorHint with Shrink to fit off (the default)', () => {
  // 1920×1080 at 150 % OS scaling: a maximised window is about 1280×670 CSS px, and with Shrink to fit
  // off Nexus stays at 100 %. That window is simply what this laptop has; say so at most once for this
  // screen and scaling, not on every launch.
  it('a default launch at 1280×670 says it at most once, across launches', () => {
    setWin(1280, 670, 1.5)
    const a = renderHook(() => useBelowFloorHint(100, false))
    a.unmount()
    const b = renderHook(() => useBelowFloorHint(100, false))
    b.unmount()
    expect(toasts.length).toBeLessThanOrEqual(1)
  })

  it('never speaks from 1280 wide up, where Auto holds 100 % (1280×670, 1536×824)', () => {
    setWin(1280, 670, 1.5)
    renderHook(() => useBelowFloorHint(100, false)).unmount()
    setWin(1536, 824, 1.25)
    renderHook(() => useBelowFloorHint(100, false))
    expect(toasts).toHaveLength(0)
  })

  it('under 1280 wide, stays quiet when the shrink gives the design floor (1093×614 at 65 %)', () => {
    setWin(1093, 614, 1.25)
    renderHook(() => useBelowFloorHint(65, false))
    expect(toasts).toHaveLength(0)
  })

  it('under 1280 wide and too small even shrunk, speaks once per screen and scaling', () => {
    setWin(780, 438, 1.75) // 1366×768 at 175 %: 1200×674 at 65 %
    renderHook(() => useBelowFloorHint(65, false)).unmount()
    renderHook(() => useBelowFloorHint(65, false)).unmount()
    expect(hints()).toHaveLength(1)
    setWin(640, 360, 2) // another scaling: may say it again
    renderHook(() => useBelowFloorHint(65, false))
    expect(hints()).toHaveLength(2)
  })
})

