// @vitest-environment jsdom
//
// A CLICK ON A SPOT OPENS THE SCREEN OF THE MODE ITS SKIMMER NAMED (#823). An RTTY spot on 7.0898 read RTTY on
// screen and opened Phone: the click went by a guess from the frequency.
//
// The real App, with the screens that hand up a click stubbed to the handler App gives them, so every word is
// worked at every place on each (skimmedSpots.testkit.ts). The rows' own clicks are held by
// App.connectBoards.test.tsx and the map's by MapView.ota-doubleclick.test.tsx.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, cleanup, waitFor, act } from '@testing-library/react'
import type { NeedAlert, SpotRow } from './types'
import type { PaneContext } from './components/connect/paneContext'

type MapWork = NonNullable<PaneContext['onWorkSpot']>
const given = vi.hoisted(() => ({
  board: null as ((s: never) => void) | null,
  need: null as ((n: never) => void) | null,
  map: null as ((t: never) => void) | null,
  cw: null as ((s: never) => void) | null,
  phone: null as ((s: never) => void) | null,
}))
vi.mock('./components/CwCockpit', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  CwCockpit: (p: { onWorkSpot?: (s: never) => void }) => {
    given.cw = p.onWorkSpot ?? null
    return null
  },
}))
vi.mock('./components/PhoneCockpit', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  PhoneCockpit: (p: { onWorkSpot?: (s: never) => void }) => {
    given.phone = p.onWorkSpot ?? null
    return null
  },
}))
vi.mock('./components/SpotsPanel', async (importOriginal) => {
  const Stub = (p: { onWork: (s: never) => void }) => {
    given.board = p.onWork
    return null
  }
  return { ...(await importOriginal<Record<string, unknown>>()), SpotsPanel: Stub, SpotsTable: Stub }
})
vi.mock('./components/NeededPanel', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  NeededPanel: (p: { onWork: (n: never) => void }) => {
    given.need = p.onWork
    return null
  },
}))
vi.mock('./components/ConditionsScreen', () => ({
  ConditionsScreen: (p: { onWorkSpot?: (t: never) => void }) => {
    given.map = p.onWorkSpot ?? null
    return null
  },
}))
const fx = vi.hoisted(() => ({ snap: null as Record<string, unknown> | null }))
vi.mock('./api', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  const auto: Record<string, unknown> = {}
  for (const k of Object.keys(actual)) {
    auto[k] = typeof actual[k] === 'function' ? vi.fn(async () => ({})) : actual[k]
  }
  const { appApiAnswers, APP_SNAPSHOT } = await import('./appCockpits.testkit')
  const now = () => (fx.snap ?? APP_SNAPSHOT) as typeof APP_SNAPSHOT & Record<string, unknown>
  const psk = { armed: true, sending: false, latched: false, mode: 'psk31', reverse: false }
  return {
    ...auto,
    ...appApiAnswers(),
    getSnapshot: vi.fn(async () => now()),
    setOperatingMode: vi.fn(async () => now()),
    setArea: vi.fn(async () => now()),
    selectPeer: vi.fn(async () => now()),
    getBandPlan: vi.fn(async () => []),
    getLicensedBandPlan: vi.fn(async () => []),
    getPskState: vi.fn(async () => psk),
    pskArm: vi.fn(async () => psk),
    pskAutoArm: vi.fn(async () => psk),
    pskSetMode: vi.fn(async (mode: string) => ({ ...psk, mode })),
    // As the station answers: the section comes back as the hint, and `workAfar` for a Work that armed nothing.
    workSpot: vi.fn(async (...a: unknown[]) => {
      const s = now()
      fx.snap = {
        ...s,
        link: { ...s.link, tier: a[4] ?? s.link.tier },
        workTick: ((s.workTick as number | undefined) ?? 0) + 1,
        workView: a[0],
        workCall: a[3],
        workAfar: a[6] === true,
      }
      return fx.snap
    }),
    openPanelWindow: vi.fn(async () => {}),
  }
})
vi.mock('./components/Waterfall', () => ({ Waterfall: () => null }))

import App from './App'
import * as api from './api'
import {
  NAMING, PARK, PLACES, SILENT, asked, chaseLanding, chaseSpot, landing, mapSpot, neededLanding, needRow, parkOf, parkRow, spotRow,
  type Landing, type Place, type Word,
} from './skimmedSpots.testkit'

// Each case mounts the real App and opens up to nine cockpits: real work, which scales with the CPU it gets.
vi.setConfig({ testTimeout: 90_000 })

beforeEach(() => {
  localStorage.clear()
  localStorage.setItem('nexus.needed.autopop', 'off')
  localStorage.setItem('nexus.connect.autopop', 'off')
  Object.assign(given, { board: null, need: null, map: null, cw: null, phone: null })
  fx.snap = null
  for (const fn of Object.values(api)) (fn as { mockClear?: () => void }).mockClear?.()
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver
  window.matchMedia = ((q: string) => ({
    matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {},
  }) as unknown as MediaQueryList) as typeof window.matchMedia
})
afterEach(cleanup)

const SURFACES = [
  ['the Spots boards and the band map', 'spots', (p: Place, w: Word) => (given.board as unknown as (s: SpotRow) => void)(spotRow(p, w)), () => given.board, landing],
  ['the Needed board', 'needed', (p: Place, w: Word) => (given.need as unknown as (n: NeedAlert) => void)(needRow(p, w)), () => given.need, neededLanding],
  ['a park on the Needed board', 'needed', (p: Place, w: Word) => (given.need as unknown as (n: NeedAlert) => void)(parkRow(p, w)), () => given.need, neededLanding],
  ['the map and Conditions', 'connect', (p: Place, w: Word) => {
    const dot = mapSpot(p, w)
    ;(given.map as unknown as MapWork)({ call: dot.call, band: dot.band, mode: dot.mode ?? null, skimmed: dot.skimmed, freqMhz: dot.freqMhz ?? null })
  }, () => given.map, landing],
  ['the Chase boxes', 'connect', (p: Place, w: Word) => (given.map as unknown as MapWork)(chaseSpot(p, w)), () => given.map, chaseLanding],
] as const satisfies readonly (readonly [string, string, (p: Place, w: Word) => void, () => unknown, (p: Place, w: Word) => Landing])[]

async function open(view: string, ready: () => unknown) {
  window.location.hash = `#${view}`
  render(<App />)
  await waitFor(() => expect(ready()).toBeTruthy())
}
async function click(work: () => void) {
  vi.mocked(api.workSpot).mockClear()
  vi.mocked(api.setOperatingMode).mockClear()
  await act(async () => work())
  await waitFor(() => expect(api.workSpot).toHaveBeenCalled())
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0))
  })
  return vi.mocked(api.workSpot).mock.calls.map((c) => asked(c))
}

describe.each(SURFACES)('%s', (name, view, work, ready, lands) => {
  it.each([...NAMING, ...SILENT])('a spot tagged %s opens its screen at every place', async (word) => {
    await open(view, ready)
    for (const p of PLACES) {
      const want = lands(p, word)
      const park = name.startsWith('a park') ? parkOf(want) : null
      vi.mocked(api.setHuntTarget).mockClear()
      const got = await click(() => work(p, word))
      const at = `${p.call} ${p.freqMhz} ${word}`
      expect(got, at).toEqual([
        {
          section: want.section, freqMhz: p.freqMhz, band: p.band, call: p.call, park,
          // The station starts on FT8; a tier it may be on already is not asked for again.
          tier: want.tier === 'FT4' && p === PLACES[0] ? 'FT4' : want.tier === 'FT4' ? got[0]?.tier : undefined,
          keepTx: want.keepTx, skimmed: want.skimmed,
        },
      ])
      expect(localStorage.getItem('nexus.view'), at).toBe(want.view)
      const hunted = name.startsWith('a park') && park === null ? [[p.call, PARK.program, PARK.reference]] : []
      expect(vi.mocked(api.setHuntTarget).mock.calls, at).toEqual(hunted)
    }
  })
})

// The screen a Work opens asserts its section as it comes up, and that arms Enable TX. After a Work that armed
// nothing it must not; after one that armed it does, as ever.
it('opening the screen arms nothing after a Work that left Enable TX alone', async () => {
  await open('spots', () => given.board)
  const [dx, us] = [PLACES[2], PLACES[3]]
  await click(() => (given.board as unknown as (s: SpotRow) => void)(spotRow(us, 'RTTY')))
  expect(localStorage.getItem('nexus.view')).toBe('rtty')
  expect(api.setOperatingMode).not.toHaveBeenCalled()
  await click(() => (given.board as unknown as (s: SpotRow) => void)(spotRow(us, null)))
  expect(vi.mocked(api.setOperatingMode).mock.calls.map((c) => c[0])).toEqual(['digital'])
  await click(() => (given.board as unknown as (s: SpotRow) => void)(spotRow(dx, 'RTTY')))
  expect(vi.mocked(api.setOperatingMode).mock.calls.map((c) => c[0])).toEqual(['rtty'])
})

it.each(['cw', 'phone'] as const)("the %s screen's own band strips stay in its mode, whatever the skimmer named", async (own) => {
  await open(own, () => given[own])
  for (const p of PLACES)
    for (const word of ['CW', 'RTTY', 'PSK31', 'FT4', null] as const) {
      const got = await click(() => (given[own] as unknown as (s: SpotRow) => void)(spotRow(p, word)))
      expect(got, `${p.call} ${p.freqMhz} ${word}`).toEqual([
        { section: own, freqMhz: p.freqMhz, band: p.band, call: p.call, tier: undefined, park: null, keepTx: false, skimmed: false },
      ])
      expect(localStorage.getItem('nexus.view')).toBe(own)
    }
})

it("a PSK63 spot sets the PSK screen's own sub-mode", async () => {
  await open('spots', () => given.board)
  await click(() => (given.board as unknown as (s: SpotRow) => void)(spotRow(PLACES[2], 'PSK63')))
  await waitFor(() => expect(vi.mocked(api.pskSetMode).mock.calls).toEqual([['psk63', false]]))
})

describe('with the screen switched off in Settings ▸ Features', () => {
  const off = (id: string) =>
    localStorage.setItem('nexus.features.v1', JSON.stringify({ profile: 'custom', enabled: { [id]: false } }))
  it('RTTY off: the radio is only tuned, as from the Needed board', async () => {
    off('rtty')
    await open('spots', () => given.board)
    await act(async () => (given.board as unknown as (s: SpotRow) => void)(spotRow(PLACES[2], 'RTTY')))
    expect(api.workSpot).not.toHaveBeenCalled()
    expect(localStorage.getItem('nexus.view')).not.toBe('phone')
  })
  it('PSK off: the FT screen at the spot, as a PSK row of the Needed board', async () => {
    off('psk')
    await open('spots', () => given.board)
    const got = await click(() => (given.board as unknown as (s: SpotRow) => void)(spotRow(PLACES[2], 'PSK31')))
    expect(got.map((g) => [g.section, g.freqMhz, g.skimmed])).toEqual([['digital', 7.0898, false]])
  })
})
