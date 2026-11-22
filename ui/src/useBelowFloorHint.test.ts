// @vitest-environment jsdom
//
// The one-line hint when the WINDOW itself leaves the layout less than the 1366×768 comfort floor
// (useScale.ts `COMFORT_FLOOR`) — typically a laptop screen under heavy OS display scaling, where
// Nexus's own scale cannot help. Once per launch, main window, desktop app only.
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

describe('useBelowFloorHint', () => {
  it('says it once when the window leaves the layout under the floor', async () => {
    setWin(780, 438)
    const { rerender } = renderHook(({ s }) => useBelowFloorHint(s), {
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
    renderHook(() => useBelowFloorHint(100))
    expect(hints()).toHaveLength(0)
    setWin(1100, 600)
    await act(async () => {
      window.dispatchEvent(new Event('resize'))
    })
    expect(hints()).toHaveLength(1)
  })

  it('stays quiet on an unscaled display, where there is no scaling to lower', () => {
    setWin(1366, 689, 1) // a maximised 1366×768 laptop, pinned at 100 %
    renderHook(() => useBelowFloorHint(100))
    expect(hints()).toHaveLength(0)
  })

  it('stays quiet at or over the floor, in a pop-out and in a browser', () => {
    setWin(1366, 768)
    const a = renderHook(() => useBelowFloorHint(100))
    expect(hints()).toHaveLength(0)
    a.unmount()
    setWin(780, 438)
    window.history.replaceState(null, '', '/?panel=waterfall')
    const b = renderHook(() => useBelowFloorHint(100))
    expect(hints()).toHaveLength(0)
    b.unmount()
    window.history.replaceState(null, '', '/')
    desktop(false)
    renderHook(() => useBelowFloorHint(100))
    expect(hints()).toHaveLength(0)
  })
})
