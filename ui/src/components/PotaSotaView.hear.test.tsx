// @vitest-environment jsdom
//
// CAN I HEAR THIS PARK is the park's own question, not the band's. "BAND OPEN" means the operator's signal is
// heard somewhere on the band, and it used to hide the per-park verdict, so a 20 m park two counties away read
// BAND OPEN while it sat in the 20 m skip zone. The verdict, read off the band's first-hop ring at the park's
// own distance and bearing, now stands whenever there is one; BAND OPEN stands only where there is none.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import type { AppSnapshot, MufStation, OtaSpot } from '../types'
import { destination } from '../features/conditions/reach'
import { t } from '../i18n'

const EN52 = { lat: 42.5, lon: -89 }
// The sounders round the grid that the reach tests use: a day layer, foF2 8 MHz, MUF(3000) 24 MHz.
const DAY: MufStation[] = [0, 90, 180, 270].map((b) => ({ ...destination(EN52.lat, EN52.lon, b, 800), fof2Mhz: 8, mufMhz: 24, ageSecs: 300, confidence: 90 }))

const api = vi.hoisted(() => ({
  getOtaSpots: vi.fn(async (_program: string, _cached?: boolean): Promise<OtaSpot[]> => []),
  getActivation: vi.fn(async () => ({ program: null, reference: null, qsoCount: 0 })),
  parksCount: vi.fn(async () => 0),
  huntedParksCount: vi.fn(async () => 0),
  setHuntTarget: vi.fn(async () => null),
  getKc2gMuf: vi.fn(async (): Promise<MufStation[]> => []),
}))
vi.mock('../api', () => ({
  ...api,
  clearHuntTarget: vi.fn(), openPanelWindow: vi.fn(), setActivation: vi.fn(),
  setActivationState: vi.fn(), clearActivation: vi.fn(), downloadParks: vi.fn(), importParksCsv: vi.fn(),
  importHuntedParksCsv: vi.fn(), selfSpot: vi.fn(),
}))

import { PotaSotaView } from './PotaSotaView'

const park = (activator: string, freqKhz: number, bearing: number, km: number, bandOpen: boolean): OtaSpot => ({
  program: 'POTA', reference: `US-${activator.slice(-3)}`, name: 'Sample park', activator, freqKhz, mode: 'SSB',
  spotter: null, comment: null, grid: null, ...destination(EN52.lat, EN52.lon, bearing, km), newPark: false, bandOpen, huntedToday: false,
})
const snap = { hunt: null, radio: { dialMhz: 14.244 }, logTick: 1, mygrid: 'EN52' } as unknown as AppSnapshot
const row = (call: string) => screen.getByText(call).closest('li')!

beforeEach(() => {
  localStorage.setItem('nexus.ota.program', 'POTA')
  api.getKc2gMuf.mockImplementation(async () => DAY)
})
afterEach(() => {
  cleanup()
  localStorage.clear()
})

describe('the park hunter table: can I hear them', () => {
  it('a 20 m park 100 km away on an open band reads SKIP ZONE, never BAND OPEN', async () => {
    api.getOtaSpots.mockImplementation(async (p: string) => (p === 'POTA' ? [park('K1SKP', 14_244, 200, 100, true)] : []))
    render(<PotaSotaView snap={snap} onHunt={vi.fn()} onSnap={vi.fn()} />)
    await waitFor(() => expect(row('K1SKP').querySelector('[data-hear]')).not.toBeNull())
    expect(row('K1SKP').querySelector('[data-hear]')!.getAttribute('data-hear')).toBe('skip')
    expect(row('K1SKP').textContent).not.toContain(t('ota.badge.bandOpen'))
    expect(row('K1SKP').className).not.toContain('pota-spot-open')
  })

  it('a 20 m park 1500 km away on an open band reads IN REACH', async () => {
    api.getOtaSpots.mockImplementation(async (p: string) => (p === 'POTA' ? [park('K1FAR', 14_244, 120, 1500, true)] : []))
    render(<PotaSotaView snap={snap} onHunt={vi.fn()} onSnap={vi.fn()} />)
    await waitFor(() => expect(row('K1FAR').querySelector('[data-hear]')).not.toBeNull())
    expect(row('K1FAR').querySelector('[data-hear]')!.getAttribute('data-hear')).toBe('reach')
  })

  // CONTROL: with no ring to read (no sounder), the band-level word is all there is, and it still stands.
  it('with no ring to read, BAND OPEN still stands', async () => {
    api.getKc2gMuf.mockImplementation(async () => [])
    api.getOtaSpots.mockImplementation(async (p: string) => (p === 'POTA' ? [park('K1OPN', 14_244, 200, 100, true)] : []))
    render(<PotaSotaView snap={snap} onHunt={vi.fn()} onSnap={vi.fn()} />)
    await waitFor(() => expect(screen.queryByText('K1OPN')).not.toBeNull())
    expect(row('K1OPN').textContent).toContain(t('ota.badge.bandOpen'))
    expect(row('K1OPN').querySelector('[data-hear]')).toBeNull()
  })
})
