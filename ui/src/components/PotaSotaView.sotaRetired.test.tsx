// @vitest-environment jsdom
//
// SOTAWATCH RETIRED THE SPOTS ADDRESS NEXUS ASKS (2026-12-14): the station answers the SOTA fetch
// with the `OTA_SPOTS_RETIRED` token (propagation `sota_spots_reply`) instead of an empty list.
// The board says so in one plain line, never as a failure toast, and never as "nobody on a
// summit". An ordinary empty list is still just that, and the line goes by itself once the feed
// answers rows again.
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import type { AppSnapshot, OtaSpot } from '../types'
import { t } from '../i18n'

const api = vi.hoisted(() => ({
  OTA_SPOTS_RETIRED: 'sota-spots-retired',
  getOtaSpots: vi.fn(async (_program: string, _cached?: boolean): Promise<OtaSpot[]> => []),
  getActivation: vi.fn(async () => ({ program: null, reference: null, qsoCount: 0 })),
  parksCount: vi.fn(async () => 0),
  huntedParksCount: vi.fn(async () => 0),
}))
vi.mock('../api', () => ({
  ...api,
  clearHuntTarget: vi.fn(), openPanelWindow: vi.fn(), setHuntTarget: vi.fn(), setActivation: vi.fn(),
  setActivationState: vi.fn(), clearActivation: vi.fn(), downloadParks: vi.fn(), importParksCsv: vi.fn(),
  importHuntedParksCsv: vi.fn(), selfSpot: vi.fn(),
}))

import { PotaSotaView } from './PotaSotaView'
import { Toasts } from './Toasts'
import { dismissToast, subscribeToasts } from '../toast'

const spot = (activator: string, reference: string, program: 'POTA' | 'SOTA'): OtaSpot => ({
  program, reference, name: 'Test', activator, freqKhz: 14_285, mode: 'SSB',
  spotter: null, comment: null, grid: null, newPark: true, bandOpen: false, huntedToday: false,
})
const snap = { hunt: null, radio: { dialMhz: 14.285 }, logTick: 1 } as unknown as AppSnapshot
const note = () => screen.queryByText(t('ota.sota.retired'))
const board = (program: 'SOTA' | 'Both') => {
  localStorage.setItem('nexus.ota.program', program)
  render(<><PotaSotaView snap={snap} /><Toasts /></>)
}
let sota: () => Promise<OtaSpot[]>
const retired = async (): Promise<OtaSpot[]> => {
  throw 'sota-spots-retired'
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })
  sota = retired
  api.getOtaSpots.mockReset()
  api.getOtaSpots.mockImplementation(async (program: string) =>
    program === 'SOTA' ? sota() : program === 'POTA' ? [spot('K1ABC', 'US-0001', 'POTA')] : [])
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  localStorage.clear()
  let live: { id: number }[] = []
  subscribeToasts((all) => { live = all })()
  for (const toast of live) dismissToast(toast.id)
})

describe('SOTA spots unavailable', () => {
  it('a SOTA board says the spots are unavailable, not that nobody is out, and raises no toast', async () => {
    board('SOTA')
    await waitFor(() => expect(note()).not.toBeNull())
    expect(screen.queryByText(t('ota.empty', { program: 'SOTA' }))).toBeNull()
    expect(document.querySelectorAll('.ui-toast'), 'the retirement is not a failed fetch').toHaveLength(0)
  })

  it('on Both, the POTA rows stay and the line says SOTA is missing from them', async () => {
    board('Both')
    await waitFor(() => expect(screen.queryByText('K1ABC')).not.toBeNull())
    expect(note()).not.toBeNull()
  })

  it('an ordinary empty SOTA list is no note', async () => {
    sota = async () => []
    board('SOTA')
    await waitFor(() => expect(screen.queryByText(t('ota.empty', { program: 'SOTA' }))).not.toBeNull())
    expect(note()).toBeNull()
  })

  it('the line goes by itself once the feed answers rows again', async () => {
    board('SOTA')
    await waitFor(() => expect(note()).not.toBeNull())
    sota = async () => [spot('W7XYZ', 'W7A/AE-001', 'SOTA')]
    await act(async () => {
      vi.advanceTimersByTime(60_000)
    })
    await waitFor(() => expect(screen.queryByText('W7XYZ')).not.toBeNull())
    expect(note()).toBeNull()
  })
})

describe('the retired token is one word on both sides of the boundary', () => {
  it("the UI's OTA_SPOTS_RETIRED is propagation's SOTA_SPOTS_RETIRED", async () => {
    const real = await vi.importActual<typeof import('../api')>('../api')
    const rust = readFileSync(resolve(process.cwd(), '../crates/propagation/src/pota.rs'), 'utf8')
    const m = /pub const SOTA_SPOTS_RETIRED: &str = "([^"]+)";/.exec(rust)
    expect(m, 'the Rust constant moved or was renamed').not.toBeNull()
    expect(real.OTA_SPOTS_RETIRED).toBe(m?.[1])
    // The mock above stands in for the real module, so it must say the same word.
    expect(api.OTA_SPOTS_RETIRED).toBe(real.OTA_SPOTS_RETIRED)
  })
})
