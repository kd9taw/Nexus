// @vitest-environment jsdom
//
// ON BOTH, A LOGGED CONTACT RE-READS EVERY PROGRAMME'S CACHED ROWS, SOTA RETIRED OR NOT. The board
// asks `getOtaSpots(p, true)` for POTA, SOTA and WWFF together, and one rejection drops the whole
// re-read, so the activator just worked stayed on the board until the next minute's poll. With
// SOTAwatch's spots address retired the station's fetch answers the `OTA_SPOTS_RETIRED` token, and
// it keeps SOTA cached as an empty list (`keep_ota_fetch` in src-tauri, whose test holds that half),
// so the cached read answers `[]` and the re-read applies. The mock below answers as that station.
// CONTROL: the station before the retirement, whose SOTA cache was an ordinary empty list.
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import type { AppSnapshot, OtaSpot } from '../types'
import { t } from '../i18n'

const api = vi.hoisted(() => ({
  OTA_SPOTS_RETIRED: 'sota-spots-retired',
  getOtaSpots: vi.fn(async (_p: string, _c?: boolean): Promise<OtaSpot[]> => []),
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

const spot = (activator: string, huntedToday: boolean): OtaSpot => ({
  program: 'POTA', reference: 'US-0001', name: 'Test', activator, freqKhz: 14_285, mode: 'SSB',
  spotter: null, comment: null, grid: null, newPark: true, bandOpen: false, huntedToday,
})
afterEach(() => { cleanup(); localStorage.clear() })

for (const retired of [true, false]) {
  it(`Both, SOTA ${retired ? 'retired' : 'answering no spots'}: a log change re-reads the rows`, async () => {
    localStorage.setItem('nexus.ota.program', 'Both')
    api.getOtaSpots.mockImplementation(async (program: string, cached?: boolean) => {
      // The contact just logged: the cached re-read carries it as hunted today.
      if (program === 'POTA') return [spot('K1ABC', cached === true)]
      if (program === 'SOTA' && retired && !cached) throw 'sota-spots-retired'
      return []
    })
    const snap = (logTick: number) => ({ hunt: null, radio: { dialMhz: 14.285 }, logTick } as unknown as AppSnapshot)
    const { rerender, container } = render(<PotaSotaView snap={snap(1)} />)
    await waitFor(() => expect(screen.queryByText('K1ABC')).not.toBeNull())
    const before = container.innerHTML
    rerender(<PotaSotaView snap={snap(2)} />)
    await waitFor(() => expect(api.getOtaSpots).toHaveBeenCalledWith('SOTA', true))
    await waitFor(() =>
      expect(container.innerHTML, 'the re-read applied (hunted-today changed the row)').not.toBe(before))
    expect(screen.queryByText(t('ota.sota.retired')) !== null, 'the note stays through a re-read').toBe(retired)
  })
}
