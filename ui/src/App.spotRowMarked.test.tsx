// @vitest-environment jsdom
//
// A SPOT CLICKED ON ANOTHER BAND KEEPS ITS MARK (#795), in the real App. The Spots list marked the window's selected
// station. A band change clears that selection: the engine moves `bandChangeTick` on every one (`Engine::on_band_change`),
// and the FT screen, mounted behind every other, clears its DX call and the selection with it. So a spot on the band
// the radio was on stayed marked and one on any other band lost its mark at once. The stand-in for the engine below
// does what the engine does with the two commands a click sends, and no more.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, waitFor } from '@testing-library/react'
import type { SpotRow } from './types'
import { pressNav } from './shell/nav.testkit'

const h = vi.hoisted(() => ({ peer: null as string | null, qso: null as unknown, band: '40m', dialMhz: 7.2, tick: 0, spots: [] as unknown[] }))

vi.mock('./api', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  const auto: Record<string, unknown> = {}
  for (const k of Object.keys(actual)) auto[k] = typeof actual[k] === 'function' ? vi.fn(async () => ({})) : actual[k]
  const { appApiAnswers, APP_SNAPSHOT } = await import('./appCockpits.testkit')
  const now = () => ({
    ...structuredClone(APP_SNAPSHOT), activePeer: h.peer, qso: h.qso, bandChangeTick: h.tick,
    radio: { ...APP_SNAPSHOT.radio, band: h.band, dialMhz: h.dialMhz, sideband: h.band === '40m' ? 'LSB' : 'USB' },
  })
  return {
    ...auto,
    ...appApiAnswers(),
    getSnapshot: vi.fn(async () => now()),
    setOperatingMode: vi.fn(async () => now()),
    setArea: vi.fn(async () => now()),
    getAllSpots: vi.fn(async () => h.spots),
    selectPeer: vi.fn(async (call: string | null) => ((h.peer = call), now())),
    workSpot: vi.fn(async (_mode: string, dialMhz: number, band: string) => {
      if (band !== h.band) h.tick++
      Object.assign(h, { band, dialMhz })
      return now()
    }),
  }
})
vi.mock('./components/Waterfall', () => ({ Waterfall: () => <div data-testid="waterfall" /> }))
vi.mock('./components/MapView', () => ({ MapView: () => <div data-testid="map" /> }))

import * as api from './api'
import App from './App'
import { COCKPIT_MAIN } from './appCockpits.testkit'

vi.setConfig({ testTimeout: 30_000 })

const spot = (call: string, band: string, freqMhz: number) =>
  ({
    call, entity: 'United States', zone: 5, state: null, band, freqMhz, mode: 'Phone', submode: null, spotter: 'W4MTO',
    corroborators: [], ageSecs: 60, comment: '', licensed: true, spotterLocal: true,
  }) as unknown as SpotRow

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  localStorage.setItem('nexus.features.v1', JSON.stringify({ profile: 'custom', enabled: { phone: true, cw: true } }))
  localStorage.setItem('nexus.workspace', 'dx')
  localStorage.setItem('nexus.needed.autopop', 'off')
  // The Phone pane shows both bands, as the reporter's did.
  localStorage.setItem('nexus.spots.bands.phone', JSON.stringify(['40m', '20m']))
  Object.assign(window, { innerWidth: 1920, innerHeight: 1080 })
  Object.assign(h, { peer: null, qso: null, band: '40m', dialMhz: 7.2, tick: 0, spots: [spot('K3BAL', '40m', 7.204), spot('S51DX', '20m', 14.31), spot('N4JAH', '40m', 7.233)] })
  vi.mocked(api.workSpot).mockClear()
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
  window.matchMedia = ((q: string) =>
    ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }) as unknown as MediaQueryList) as typeof window.matchMedia
})

const onScreen = (sel: string) => [...document.querySelectorAll<HTMLElement>(sel)].filter((e) => !e.closest('[hidden]'))
const marked = () => onScreen('.sp-row.selected').map((r) => r.querySelector('.qrz-link-call')!.textContent)
async function click(call: string): Promise<void> {
  const row = await waitFor(() => {
    const r = onScreen('.sp-row').find((x) => x.querySelector('.qrz-link-call')?.textContent === call)
    if (!r) throw new Error(`no row for ${call}`)
    return r
  })
  vi.mocked(api.workSpot).mockClear()
  fireEvent.click(row)
  await waitFor(() => expect(api.workSpot).toHaveBeenCalledTimes(1))
  // The answers land, the FT screen behind sees the band change, and its own clear is answered.
  for (let i = 0; i < 5; i++) await act(async () => {})
}
async function open(view: string): Promise<void> {
  window.location.hash = `#${view}`
  render(<App />)
  await waitFor(() => expect(document.querySelector('.app.loading')).toBeNull())
  await act(async () => {})
}

describe('a clicked spot in the real App', () => {
  it('Phone’s Spots pane: marked on the same band and on another, and only the last one', async () => {
    await open('phone')
    expect(document.querySelector(COCKPIT_MAIN.phone)).not.toBeNull()
    await click('K3BAL')
    expect(marked(), 'on the band the radio is on').toEqual(['K3BAL'])
    await click('S51DX')
    expect(h.band, 'premise: the radio changed band').toBe('20m')
    expect(h.peer, 'premise: the band change cleared the window’s selection').toBeNull()
    expect(marked(), 'on another band').toEqual(['S51DX'])
    await click('N4JAH')
    expect(marked(), 'and back').toEqual(['N4JAH'])
  })

  it('the Spots screen: still marked in Phone, which the click opens, and on coming back', async () => {
    await open('spots')
    await click('S51DX')
    await waitFor(() => expect(document.querySelector(COCKPIT_MAIN.phone)).not.toBeNull())
    expect(marked(), 'in Phone’s pane').toEqual(['S51DX'])
    pressNav('Spots')
    await act(async () => {})
    await waitFor(() => expect(onScreen('main .spots-panel, main.spots-panel').length).toBeGreaterThan(0))
    expect(marked(), 'back on the Spots screen').toEqual(['S51DX'])
  })

  it('my country hidden with "Spots too" on: my own spot and the station the sequencer is working stay', async () => {
    localStorage.setItem('nexus.decodes.countryExclude', '["us"]')
    localStorage.setItem('nexus.decodes.countryExclude.spots', '1')
    // Without S51DX, which the test before clicked: the spot last clicked stays too.
    h.spots = [spot('K3BAL', '40m', 7.204), spot('N4JAH', '40m', 7.233), spot('KD9TAW', '40m', 7.21)]
    h.qso = { dxcall: 'N4JAH', state: 'report' }
    await open('spots')
    await waitFor(() => expect(onScreen('.sp-row').map((r) => r.querySelector('.qrz-link-call')!.textContent).sort()).toEqual(['KD9TAW', 'N4JAH']))
  })
})
