// @vitest-environment jsdom
//
// THE DXPEDITIONS WINDOW'S RECENT SPOTS ARE LEFT OUT WHERE THE STATION HAS NO SPOT FEED (#683).
//
// The detail draws its Recent spots part whenever it is handed a list, and says "No spots in the last 20
// minutes." over an empty one. That sentence is true of a feed that heard nothing; it is false of a
// station with no feed at all — spot networks off, Unassisted mode declared, or no callsign yet (the
// feed never started) — where a DX chaser reads it as "nobody is hearing the operation". So the window
// hands the view its spots only while the feed is on. The REAL DetachedPanel is mounted with the
// backend stubbed; the view itself is replaced by a probe that records what it was handed.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, cleanup, act } from '@testing-library/react'
import type { AppSnapshot, FeedHealth, Settings, SpotRow } from './types'

const snapshot = {
  mycall: 'KD9TAW', mygrid: 'EN52', mode: 'Normal', activePeer: null, hunt: null, logTick: 1,
  radio: { dialMhz: 14.025, band: '20m', catOk: true, sideband: 'CW', operatingMode: 'cw', transmitting: false, txEnabled: false, txAllowed: true },
  link: { tier: 'FT8' }, stations: [],
} as unknown as AppSnapshot

const SPOTS = [{ call: '3Y0K', band: '20m', freqMhz: 14.024, mode: 'CW', spotter: 'W3LPL', ageSecs: 30 }] as unknown as SpotRow[]
const feed = (enabled: boolean): FeedHealth =>
  ({
    cluster: { enabled, lastEventSecs: enabled ? 5 : null, state: enabled ? 'live' : 'off' },
    pskr: { enabled: false, lastEventSecs: null, state: 'off' },
    phoneCluster: { enabled: false, lastEventSecs: null, state: 'off' },
    phoneClusterHost: null,
    phoneSpotsSeen: 0,
  }) as FeedHealth

const backend = vi.hoisted(() => ({ settings: null as unknown, health: null as unknown, handed: [] as unknown[] }))

vi.mock('./api', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  const auto: Record<string, unknown> = {}
  for (const k of Object.keys(actual)) {
    auto[k] = typeof actual[k] === 'function' ? vi.fn(async () => null) : actual[k]
  }
  return {
    ...auto,
    subscribeSnapshot: vi.fn((cb: (s: AppSnapshot) => void) => {
      cb(snapshot)
      return () => {}
    }),
    getBandPlan: vi.fn(async () => []),
    getPropagation: vi.fn(async () => null),
    getNeedAlerts: vi.fn(async () => []),
    getSettings: vi.fn(async () => backend.settings),
    getFeedHealth: vi.fn(async () => backend.health),
    getAllSpots: vi.fn(async () => SPOTS),
  }
})
vi.mock('./components/DxpeditionsView', () => ({
  DxpeditionsView: (p: { spots?: readonly SpotRow[] }) => {
    backend.handed.push(p.spots)
    return <div data-testid="dxped" />
  },
}))

import { DetachedPanel } from './DetachedPanel'

const settings = (over: Partial<Settings>) => ({ clusterEnabled: true, unassistedMode: false, ...over }) as Settings
/** What the view was handed last, once every poll has answered. */
async function handed(): Promise<unknown> {
  window.history.replaceState(null, '', '/?panel=dxped')
  render(<DetachedPanel panel="dxped" />)
  await act(() => vi.advanceTimersByTimeAsync(100))
  return backend.handed[backend.handed.length - 1]
}

beforeEach(() => {
  vi.useFakeTimers()
  localStorage.clear()
  backend.handed = []
  backend.settings = settings({})
  backend.health = feed(true)
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  window.history.replaceState(null, '', '/')
})

describe('the DXpeditions window hands its view the spot feed only while the station has one (#683)', () => {
  it('control: the feed is on — the view gets the spots', async () => {
    expect(await handed()).toEqual(SPOTS)
  })
  it('spot networks turned off: no spots, so no Recent spots part', async () => {
    backend.settings = settings({ clusterEnabled: false })
    expect(await handed()).toBeUndefined()
  })
  it('Unassisted mode declared: no spots', async () => {
    backend.settings = settings({ unassistedMode: true })
    expect(await handed()).toBeUndefined()
  })
  it('no callsign yet, so the feed never started: no spots', async () => {
    backend.health = feed(false)
    expect(await handed()).toBeUndefined()
  })
  it('the feed health not read yet: no spots (never a claim the feed cannot back)', async () => {
    backend.health = null
    expect(await handed()).toBeUndefined()
  })
  it('a feed turned on while the window is open reaches it at the next poll', async () => {
    backend.settings = settings({ clusterEnabled: false })
    expect(await handed()).toBeUndefined()
    backend.settings = settings({})
    await act(() => vi.advanceTimersByTimeAsync(15_000))
    expect(backend.handed[backend.handed.length - 1]).toEqual(SPOTS)
  })
})
