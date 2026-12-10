// @vitest-environment jsdom
//
// FACETED BAND COUNTS. A band chip's count used to be every row the feed held on the band, before the
// board's other filters, so a chip could say "20m 2" and one click show 1 row (a review finding).
// Now each chip counts with every filter EXCEPT the band filter applied: clicking a chip shows exactly
// as many rows as it says. Proved on each board that draws the shared chips (POTA/SOTA in
// PotaSotaView.bandChip.test.tsx), by clicking every counted chip and counting the rows.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render } from '@testing-library/react'
import { SpotsPanel } from './SpotsPanel'
import { NeededPanel } from './NeededPanel'
import type { NeedAlert, SpotRow } from '../types'

beforeEach(() => localStorage.clear())
afterEach(() => {
  cleanup()
  sessionStorage.clear()
  localStorage.clear()
})

/** Click each chip that says it has rows, alone, and compare what it said with what the board shows. */
function everyChipShowsItsCount(root: HTMLElement, rows: () => number) {
  const chips = () => [...root.querySelectorAll<HTMLButtonElement>('.np-filter-bands [data-band]')]
  const counted = chips().filter((c) => Number(c.dataset.count) > 0).map((c) => c.dataset.band!)
  expect(counted.length, 'no chip has a count to check').toBeGreaterThan(0)
  for (const band of counted) {
    const chip = () => chips().find((c) => c.dataset.band === band)!
    const says = Number(chip().dataset.count)
    fireEvent.click(chip())
    expect(rows(), `${band} said ${says}`).toBe(says)
    fireEvent.click(chip())
  }
}

const spot = (call: string, over: Partial<SpotRow> = {}): SpotRow =>
  ({
    call, entity: 'United States', zone: 5, state: null, band: '20m', freqMhz: 14.025, mode: 'CW', submode: 'CW',
    spotter: 'W3LPL', corroborators: [], ageSecs: 60, comment: '', licensed: true, spotterLocal: true,
    ...over,
  }) as SpotRow

describe('the Spots board', () => {
  it('a chip counts what the other filters let through: Hide worked and the locality filter hold rows back', () => {
    const spots = [
      spot('W1A'),
      spot('W2B', { workedAgoSecs: 60, workedTodayUtc: true }), // Hide worked (on by default) holds it back
      spot('W3C', { spotterLocal: false }), // heard far away: the locality filter (on by default) holds it back
      spot('W4D', { band: '40m', freqMhz: 7.025 }),
      spot('W5E', { band: '40m', freqMhz: 7.03, workedAgoSecs: 60, workedTodayUtc: true }),
    ]
    const { container } = render(<SpotsPanel spots={spots} bandPlan={[]} selectedCall={null} onSelect={() => {}} onWork={() => {}} />)
    const chip = (band: string) => container.querySelector<HTMLElement>(`.np-filter-bands [data-band="${band}"]`)!
    expect(chip('20m').dataset.count).toBe('1')
    expect(chip('40m').dataset.count).toBe('1')
    everyChipShowsItsCount(container, () => container.querySelectorAll('.sp-row').length)
  })
})

const alert = (call: string, band: string, mode: string): NeedAlert =>
  ({ call, entity: 'United States', band, zone: 5, tags: [], priority: 1, headline: 'New band slot', mode, freqMhz: null }) as NeedAlert

describe('the Needed board', () => {
  it('a chip counts what the other filters let through: a mode switched off holds rows back', () => {
    localStorage.setItem('neededFilters', JSON.stringify({ modes: { CW: false } }))
    const alerts = [alert('W1A', '20m', 'FT8'), alert('W2B', '20m', 'CW'), alert('W3C', '40m', 'CW'), alert('W4D', '40m', 'FT8'), alert('W5E', '40m', 'FT8')]
    const { container } = render(
      <NeededPanel alerts={alerts} bandPlan={[]} selectedCall={null} onQsy={() => {}} onSelect={() => {}} onWork={() => {}} />,
    )
    // The remembered mode filter already opens the bar (#628: a press would close it), so press only if it is closed.
    if (!container.querySelector('.np-filters')) fireEvent.click(container.querySelector('.np-filter-toggle')!)
    const chip = (band: string) => container.querySelector<HTMLElement>(`.np-filter-bands [data-band="${band}"]`)!
    expect(chip('20m').dataset.count).toBe('1')
    expect(chip('40m').dataset.count).toBe('2')
    everyChipShowsItsCount(container, () => container.querySelectorAll('.np-row:not(.np-header)').length)
  })
})
