// @vitest-environment jsdom
//
// THE POP-OUTS WORK A SKIMMER'S SPOT ON THE SCREEN OF ITS OWN MODE TOO (#823): the Spots and Needed windows, the
// band map's and the map's. Each window's board is stubbed to the handler it is given, so every word is worked at
// every place (skimmedSpots.testkit.ts); the main window follows the section this window told the station.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, cleanup, waitFor, act } from '@testing-library/react'

type Handler = (x: never) => void
const given = vi.hoisted(() => ({ work: null as ((x: never) => void) | null }))
const board = vi.hoisted(() => (name: string, prop: string) => async (importOriginal: () => Promise<unknown>) => ({
  ...((await importOriginal()) as Record<string, unknown>),
  [name]: (p: Record<string, Handler>) => {
    given.work = p[prop]
    return null
  },
}))
vi.mock('./components/SpotsPanel', board('SpotsPanel', 'onWork'))
vi.mock('./components/NeededPanel', board('NeededPanel', 'onWork'))
vi.mock('./components/BandMap', board('BandMap', 'onWorkSpot'))
vi.mock('./components/MapView', board('MapView', 'onWorkSpot'))
vi.mock('./api', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  const auto: Record<string, unknown> = {}
  for (const k of Object.keys(actual)) {
    auto[k] = typeof actual[k] === 'function' ? vi.fn(async () => null) : actual[k]
  }
  const snap = {
    mycall: 'W9XYZ', mygrid: 'EN52', stations: [], conversations: [], recentDecodes: [], link: { tier: 'FT8' },
    radio: { band: '20m', dialMhz: 14.074, txAllowed: true, sideband: 'USB', catOk: true, transmitting: false },
  }
  return {
    ...auto,
    subscribeSnapshot: vi.fn((cb: (s: unknown) => void) => {
      cb(snap)
      return () => {}
    }),
    getBandPlan: vi.fn(async () => [{ band: '40m', group: 'HF', dialMhz: 7.074, mode: 'USB', label: '40m', note: '' }]),
    getLicensedBandPlan: vi.fn(async () => []),
    getNeedAlerts: vi.fn(async () => []),
    getAllSpots: vi.fn(async () => []),
    getPskState: vi.fn(async () => ({ mode: 'psk31', reverse: false })),
  }
})

import { DetachedPanel } from './DetachedPanel'
import * as api from './api'
import { NAMING, PLACES, SILENT, asked, landing, mapSpot, needRow, spotRow, type Place, type Word } from './skimmedSpots.testkit'

vi.setConfig({ testTimeout: 15_000 })

beforeEach(() => {
  localStorage.clear()
  given.work = null
  for (const fn of Object.values(api)) (fn as { mockClear?: () => void }).mockClear?.()
})
afterEach(cleanup)

const dotTarget = (p: Place, w: Word) => {
  const dot = mapSpot(p, w)
  return { call: dot.call, band: dot.band, mode: dot.mode, skimmed: dot.skimmed, freqMhz: dot.freqMhz }
}
const SURFACES = [
  ['spots', spotRow],
  ['needed', needRow],
  ['bandmapPhone', spotRow],
  ['operatemap', dotTarget],
] as const

async function click(target: unknown) {
  vi.mocked(api.workSpot).mockClear()
  await act(async () => (given.work as unknown as (x: unknown) => void)(target))
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0))
  })
  return vi.mocked(api.workSpot).mock.calls.map((c) => asked(c))
}

describe.each(SURFACES)('the %s window', (panel, target) => {
  it('works every spot at every place on the screen of its own mode', async () => {
    render(<DetachedPanel panel={panel} />)
    await waitFor(() => expect(given.work).toBeTruthy())
    for (const p of PLACES)
      for (const word of [...NAMING, ...SILENT]) {
        let want = landing(p, word)
        // A Needed RTTY row armed before, and its bare "PSK" row names only its class.
        if (panel === 'needed' && word === 'RTTY') want = { ...want, keepTx: false }
        if (panel === 'needed' && word === 'PSK') want = landing({ ...p, guess: 'Digital' } as Place, null)
        expect(await click(target(p, word)), `${p.call} ${p.freqMhz} ${word}`).toEqual([
          {
            section: want.section, freqMhz: p.freqMhz, band: p.band, call: p.call, tier: want.tier, park: null,
            keepTx: want.keepTx, skimmed: want.skimmed || (panel === 'needed' && want.view === 'cw'),
          },
        ])
      }
  })

  it('with RTTY switched off only tunes the radio: the main window has no such screen to open', async () => {
    localStorage.setItem('nexus.features.v1', JSON.stringify({ profile: 'custom', enabled: { rtty: false } }))
    render(<DetachedPanel panel={panel} />)
    await waitFor(() => expect(given.work).toBeTruthy())
    expect(await click(target(PLACES[2], 'RTTY'))).toEqual([])
    expect(vi.mocked(api.setFrequency).mock.calls.map((c) => c[0])).toEqual([7.0898])
  })
})
