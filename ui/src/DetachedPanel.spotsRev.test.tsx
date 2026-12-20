// @vitest-environment jsdom
//
// A POP-OUT READS THE SPOTS AND THE NEEDS WHEN THE SPOTS CHANGE, as the main window does: the Spots window its
// list, the Needed window its board. With no new spot it reads them on its 15 s timer alone.
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest'
import { render, cleanup, act } from '@testing-library/react'
import type { AppSnapshot } from './types'
import { DetachedPanel } from './DetachedPanel'
import { NEEDS_GAP_MS, SPOTS_GAP_MS } from './features/spotFeed'
import * as api from './api'

const h = vi.hoisted(() => ({ deliver: null as ((s: unknown) => void) | null }))

vi.mock('./api', async () => {
  const actual = await vi.importActual<Record<string, unknown>>('./api')
  const out: Record<string, unknown> = {}
  for (const k of Object.keys(actual)) out[k] = typeof actual[k] === 'function' ? vi.fn().mockResolvedValue(null) : actual[k]
  out.subscribeSnapshot = vi.fn((fn: (s: unknown) => void) => {
    h.deliver = fn
    return () => {}
  })
  for (const k of ['getBandPlan', 'getAllSpots', 'getNeedAlerts']) out[k] = vi.fn().mockResolvedValue([])
  return out
})

const snapshot = {
  mycall: 'W9XYZ', mygrid: 'EN52', mode: 'Normal',
  radio: { dialMhz: 14.074, band: '20m', catOk: true, sideband: 'USB', transmitting: false, txEnabled: false, txAllowed: true },
  link: { tier: 'FT8', periodSecs: 15 },
  stations: [], conversations: [], recentDecodes: [],
} as unknown as AppSnapshot
const poll = (spotsRev: number) => act(async () => h.deliver!({ ...structuredClone(snapshot), spotsRev }))
const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))

beforeAll(() => {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
})
beforeEach(() => void vi.useFakeTimers())
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.clearAllMocks()
})

describe('a pop-out', () => {
  it.each([
    ['spots', 'getAllSpots', SPOTS_GAP_MS],
    ['needed', 'getNeedAlerts', NEEDS_GAP_MS],
  ] as const)('the %s window reads its list when the spots change, and else every 15 s', async (panel, read, gap) => {
    render(<DetachedPanel panel={panel} />)
    await pass(100)
    await poll(1)
    // Well clear of the 15 s timer, so only the new spot can account for the read below.
    await pass(2_000)
    vi.mocked(api[read]).mockClear()
    await poll(1)
    await pass(500)
    expect(api[read], 'no new spot').not.toHaveBeenCalled()
    await poll(2)
    await pass(gap - 500)
    expect(api[read], 'a new spot').toHaveBeenCalled()
    await pass(gap)
    vi.mocked(api[read]).mockClear()
    for (let s = 0; s < 30; s++) {
      await poll(2)
      await pass(1_000)
    }
    expect(api[read], 'a quiet band').toHaveBeenCalledTimes(2)
  })

  it('a window that only colours its rows by the needs reads them on its 15 s timer alone, whatever the spots do', async () => {
    render(<DetachedPanel panel="spots" />)
    await pass(100)
    await poll(1)
    await pass(2_000)
    vi.mocked(api.getNeedAlerts).mockClear()
    for (let s = 0; s < 30; s++) {
      await poll(s + 2)
      await pass(1_000)
    }
    expect(api.getNeedAlerts).toHaveBeenCalledTimes(2)
  })
})
