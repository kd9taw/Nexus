// @vitest-environment jsdom
//
// A REMEMBERED BAND ALWAYS HAS ITS CHIP. The board's band filter outlives the run, and its chips
// were built only from the bands the current spots are on. A hunter who last picked 40 m and comes
// back to a board with nobody on 40 m got an empty list and no lit chip saying why, and with no
// spots at all not even the band row, so the filter could not be seen or cleared.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { AppSnapshot, OtaSpot } from '../types'
import { t } from '../i18n'

const api = vi.hoisted(() => ({
  getOtaSpots: vi.fn(async (_program: string, _cached?: boolean): Promise<OtaSpot[]> => []),
  getActivation: vi.fn(async () => ({ program: null, reference: null, qsoCount: 0 })),
  parksCount: vi.fn(async () => 0),
  huntedParksCount: vi.fn(async () => 0),
  setHuntTarget: vi.fn(async () => null),
}))
vi.mock('../api', () => ({
  ...api,
  clearHuntTarget: vi.fn(), openPanelWindow: vi.fn(), setActivation: vi.fn(),
  setActivationState: vi.fn(), clearActivation: vi.fn(), downloadParks: vi.fn(), importParksCsv: vi.fn(),
  importHuntedParksCsv: vi.fn(), selfSpot: vi.fn(),
}))

import { PotaSotaView } from './PotaSotaView'

const spot20m: OtaSpot = {
  program: 'POTA', reference: 'US-0001', name: 'Sample park', activator: 'K1ABC', freqKhz: 14_244, mode: 'SSB',
  spotter: null, comment: null, grid: null, newPark: true, bandOpen: false, huntedToday: false,
}
const snap = { hunt: null, radio: { dialMhz: 14.244 }, logTick: 1 } as unknown as AppSnapshot
const bandRow = () => screen.queryByRole('group', { name: t('ota.filter.band.aria') })
const chip = (name: string) => screen.queryByRole('button', { name })

beforeEach(() => {
  localStorage.setItem('nexus.ota.program', 'POTA')
  localStorage.setItem('nexus.ota.bandFilter', JSON.stringify(['40m']))
})
afterEach(() => {
  cleanup()
  localStorage.clear()
})

describe('the remembered band on the hunter board', () => {
  it('has its own lit chip while nobody is on it, and one click on it brings the other bands back', async () => {
    api.getOtaSpots.mockImplementation(async (program: string) => (program === 'POTA' ? [spot20m] : []))
    render(<PotaSotaView snap={snap} onHunt={vi.fn()} onSnap={vi.fn()} />)
    await waitFor(() => expect(chip('20m')).not.toBeNull())
    const forty = chip('40m')
    expect(forty, 'the remembered band has no chip').not.toBeNull()
    expect(forty!.className).toContain('active')
    expect(screen.queryByText('K1ABC'), 'the 20 m spot shows through a 40 m filter').toBeNull()
    fireEvent.click(forty!)
    expect(screen.queryByText('K1ABC')).not.toBeNull()
  })

  it('keeps the band row, with All, when there are no spots at all', async () => {
    api.getOtaSpots.mockImplementation(async () => [])
    render(<PotaSotaView snap={snap} onHunt={vi.fn()} onSnap={vi.fn()} />)
    await waitFor(() => expect(api.getOtaSpots).toHaveBeenCalled())
    expect(bandRow(), 'no band row, so the filter cannot be seen').not.toBeNull()
    expect(chip('40m')?.className).toContain('active')
    fireEvent.click(chip(t('ota.filter.all'))!)
    expect(chip('40m')?.className, 'cleared, the chip is there and no longer lit').not.toContain('active')
  })
})

// EVERY BAND ALWAYS, DIMMED WHEN EMPTY. The row was built from the bands with a spot on them right
// now, so at night 12 m, 10 m and 6 m had no chip and the row looked broken (an operator report).
describe('the band row shows every band', () => {
  const bands = () => [...bandRow()!.querySelectorAll<HTMLElement>('[data-band]')]
  const spotOn = (freqKhz: number, activator: string): OtaSpot => ({ ...spot20m, freqKhz, activator })

  beforeEach(() => {
    localStorage.removeItem('nexus.ota.bandFilter')
    localStorage.removeItem('nexus.hiddenBands')
  })

  it('160 m to 6 m and 2 m in order, each with its count; the bands nobody is on are dimmed', async () => {
    api.getOtaSpots.mockImplementation(async (program: string) =>
      program === 'POTA' ? [spot20m, spotOn(14_300, 'K2DEF'), spotOn(7_180, 'K3GHI'), spotOn(146_520, 'K4TWO')] : [],
    )
    render(<PotaSotaView snap={snap} onHunt={vi.fn()} onSnap={vi.fn()} />)
    await waitFor(() => expect(screen.queryByText('K1ABC')).not.toBeNull())
    expect(bands().map((b) => b.dataset.band)).toEqual(['160m', '80m', '60m', '40m', '30m', '20m', '17m', '15m', '12m', '10m', '6m', '2m'])
    const count = (band: string) => bands().find((b) => b.dataset.band === band)!.dataset.count
    expect(count('20m')).toBe('2')
    expect(count('40m')).toBe('1')
    expect(count('2m')).toBe('1')
    expect(count('12m')).toBe('0')
    expect(bands().filter((b) => b.dataset.empty !== undefined).map((b) => b.dataset.band)).toEqual(['160m', '80m', '60m', '30m', '17m', '15m', '12m', '10m', '6m'])
    // The chip's name stays the band alone; the count is said by its title.
    expect(chip('20m')!.getAttribute('title')).toBe(t('myBands.chip.count', { band: '20m', count: 2 }))
    expect(chip('12m')!.getAttribute('title')).toBe(t('myBands.chip.empty', { band: '12m' }))
  })

  it('an empty band is a button that can be picked, and picking it filters the board to it', async () => {
    api.getOtaSpots.mockImplementation(async (program: string) => (program === 'POTA' ? [spot20m] : []))
    render(<PotaSotaView snap={snap} onHunt={vi.fn()} onSnap={vi.fn()} />)
    await waitFor(() => expect(screen.queryByText('K1ABC')).not.toBeNull())
    const twelve = chip('12m') as HTMLButtonElement
    expect(twelve.tagName).toBe('BUTTON')
    expect(twelve.disabled).toBe(false)
    expect(twelve.dataset.empty).toBe('')
    fireEvent.click(twelve)
    expect(chip('12m')!.className).toContain('active')
    expect(chip('12m')!.getAttribute('aria-pressed')).toBe('true')
    expect(screen.queryByText('K1ABC'), 'the 20 m spot shows through a 12 m filter').toBeNull()
    fireEvent.click(chip('12m')!)
    expect(screen.queryByText('K1ABC')).not.toBeNull()
  })
})

// FACETED COUNTS: a chip counts with every filter but the band one applied, so clicking it shows
// exactly that many rows. Hide worked (on by default) used to leave "20m 2" over 1 row.
describe('a band chip counts what the other filters let through', () => {
  const spotOn = (freqKhz: number, activator: string, huntedToday: boolean): OtaSpot => ({ ...spot20m, freqKhz, activator, huntedToday })
  const calls = ['K1ABC', 'K2DEF', 'K3GHI', 'K4JKL', 'K5MNO']
  const rows = () => calls.filter((c) => screen.queryByText(c) !== null).length

  beforeEach(() => {
    localStorage.removeItem('nexus.ota.bandFilter')
    localStorage.removeItem('nexus.hiddenBands')
  })

  it('Hide worked holds rows back, and each chip says what one click on it shows', async () => {
    api.getOtaSpots.mockImplementation(async (program: string) =>
      program === 'POTA'
        ? [
            spotOn(14_244, 'K1ABC', false),
            spotOn(14_300, 'K2DEF', true),
            spotOn(7_180, 'K3GHI', false),
            spotOn(7_190, 'K4JKL', true),
            spotOn(7_200, 'K5MNO', false),
          ]
        : [],
    )
    render(<PotaSotaView snap={snap} onHunt={vi.fn()} onSnap={vi.fn()} />)
    await waitFor(() => expect(screen.queryByText('K1ABC')).not.toBeNull())
    const count = (band: string) => chip(band)!.dataset.count
    expect(count('20m')).toBe('1')
    expect(count('40m')).toBe('2')
    for (const band of ['20m', '40m']) {
      const says = Number(count(band))
      fireEvent.click(chip(band)!)
      expect(rows(), `${band} said ${says}`).toBe(says)
      fireEvent.click(chip(band)!)
    }
  })
})
