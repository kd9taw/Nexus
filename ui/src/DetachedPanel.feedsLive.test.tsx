// @vitest-environment jsdom
//
// THE NEEDED AND SPOTS WINDOWS KEEP UPDATING WHATEVER THE MAIN WINDOW SHOWS. The main window's boards hold no
// rows while their screen is hidden (#670); a pop-out is a window of its own, with no hidden screen in it and its
// own polls, so every answer reaches its rows.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, cleanup, waitFor, act } from '@testing-library/react'
import type { AppSnapshot } from './types'

const snapshot = {
  mycall: 'KD9TAW', mygrid: 'EN52', mode: 'Normal', activePeer: null, hunt: null, logTick: 1,
  radio: { dialMhz: 14.074, band: '20m', catOk: true, sideband: 'USB', transmitting: false, txEnabled: false, txAllowed: true },
  link: { tier: 'FT8' }, stations: [],
} as unknown as AppSnapshot
const backend = vi.hoisted(() => ({ needs: [] as unknown[], spots: [] as unknown[] }))

vi.mock('./api', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  const auto: Record<string, unknown> = {}
  for (const k of Object.keys(actual)) auto[k] = typeof actual[k] === 'function' ? vi.fn(async () => null) : actual[k]
  return {
    ...auto,
    subscribeSnapshot: vi.fn((cb: (s: AppSnapshot) => void) => {
      cb(snapshot)
      return () => {}
    }),
    getBandPlan: vi.fn(async () => []),
    getSettings: vi.fn(async () => ({})),
    getNeedAlerts: vi.fn(async () => backend.needs),
    getAllSpots: vi.fn(async () => backend.spots),
  }
})

import { DetachedPanel } from './DetachedPanel'

vi.setConfig({ testTimeout: 15_000 })

const need = (call: string) => ({ call, entity: 'Japan', band: '20m', zone: 25, tags: ['NewBand'], priority: 10, headline: 'New band', mode: 'Digital', freqMhz: 14.08 })
const spot = (call: string) => ({
  call, entity: 'Japan', zone: 25, state: null, band: '20m', freqMhz: 14.08, mode: 'Digital', submode: 'FT8',
  spotter: 'W3LPL', corroborators: [], ageSecs: 30, comment: '', licensed: true, spotterLocal: true,
})
const calls = () => [...document.querySelectorAll('.np-row:not(.np-header) .qrz-link-call')].map((c) => c.textContent)

let polls: (() => void)[] = []
let intervals: { mockRestore(): void }
const realSetInterval = globalThis.setInterval
/** The page's clock runs this far ahead: a poll run here comes as long after the last as a real one does, so the
 *  feeds' least gap between two reads (features/spotFeed) is behind it. */
let ahead = 0
let clock: { mockRestore(): void }
const realNow = performance.now.bind(performance)
beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  polls = []
  ahead = 0
  clock = vi.spyOn(performance, 'now').mockImplementation(() => realNow() + ahead)
  intervals = vi.spyOn(globalThis, 'setInterval').mockImplementation(((fn: () => void, ms?: number, ...rest: unknown[]) => {
    if ((ms ?? 0) >= 10_000) polls.push(fn)
    return realSetInterval(fn, ms, ...rest)
  }) as typeof setInterval)
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver
})
afterEach(() => {
  cleanup()
  intervals.mockRestore()
  clock.mockRestore()
  window.history.replaceState(null, '', '/')
})

describe('a popped-out board follows every poll', () => {
  it.each([
    ['needed', () => (backend.needs = [need('JA1AAA')]), () => (backend.needs = [need('JA1AAA'), need('JA2NEW')])],
    ['spots', () => (backend.spots = [spot('JA1AAA')]), () => (backend.spots = [spot('JA1AAA'), spot('JA2NEW')])],
  ])('%s', async (panel, first, next) => {
    first()
    render(<DetachedPanel panel={panel} />)
    await waitFor(() => expect(calls()).toEqual(['JA1AAA']))
    next()
    ahead += 15_000
    await act(async () => {
      for (const p of polls) p()
    })
    await waitFor(() => expect(calls()).toEqual(['JA1AAA', 'JA2NEW']))
  })
})
