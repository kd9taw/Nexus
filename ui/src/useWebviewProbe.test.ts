// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest'
import { renderHook } from '@testing-library/react'
import { PROBE_FLUSH_MS, PROBE_TICK_MS, probeWindowActive, useWebviewProbe } from './useWebviewProbe'

/** An epoch moment `s` seconds into a period of `period` ms. */
const at = (period: number, s: number) => 1_800_000_000_000 - (1_800_000_000_000 % period) + s * 1000

describe('the webview probe', () => {
  afterEach(() => vi.useRealTimers())

  it('keeps readings only around the full pass, by the slot clock', () => {
    // FT8: from 13.4 s to 2.5 s into the next period.
    expect(probeWindowActive('FT8', at(15_000, 13.3))).toBe(false)
    expect(probeWindowActive('FT8', at(15_000, 13.4))).toBe(true)
    expect(probeWindowActive('FT8', at(15_000, 14.9))).toBe(true)
    expect(probeWindowActive('FT8', at(15_000, 2.4))).toBe(true)
    expect(probeWindowActive('FT8', at(15_000, 2.5))).toBe(false)
    expect(probeWindowActive('FT8', at(15_000, 8))).toBe(false)
    // FT4: from 5.048 s.
    expect(probeWindowActive('FT4', at(7_500, 5.0))).toBe(false)
    expect(probeWindowActive('FT4', at(7_500, 5.1))).toBe(true)
    // Never for a mode without a measured full pass.
    expect(probeWindowActive('JS8', at(15_000, 14.5))).toBe(false)
  })

  it('sends a batch every half second inside the window, and nothing for other modes', () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'performance', 'Date'] })
    // Start just inside FT8's window.
    vi.setSystemTime(at(15_000, 14.0))
    const send = vi.fn(() => Promise.resolve())
    const { unmount } = renderHook(() => useWebviewProbe('FT8', send))
    vi.advanceTimersByTime(PROBE_FLUSH_MS)
    expect(send).toHaveBeenCalledTimes(1)
    const first = send.mock.calls[0] as unknown as [[number, number][]]
    expect(first[0].length).toBe(PROBE_FLUSH_MS / PROBE_TICK_MS)
    expect(first[0].every(([, late]) => late === 0)).toBe(true)
    unmount()
    send.mockClear()
    const other = renderHook(() => useWebviewProbe('JS8', send))
    vi.advanceTimersByTime(2_000)
    expect(send).not.toHaveBeenCalled()
    other.unmount()
  })

  it('sends nothing outside the window', () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'performance', 'Date'] })
    vi.setSystemTime(at(15_000, 6.0))
    const send = vi.fn(() => Promise.resolve())
    const { unmount } = renderHook(() => useWebviewProbe('FT8', send))
    vi.advanceTimersByTime(3_000)
    expect(send).not.toHaveBeenCalled()
    unmount()
  })
})
