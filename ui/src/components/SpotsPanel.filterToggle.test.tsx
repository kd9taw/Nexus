// @vitest-environment jsdom
// #628 — the Spots view's Filter button did nothing out of the box. Hide worked and the continent
// chip ship ON, so a filter is always active, and the view drew the filter row whenever one was:
// the button's own open/closed state could not close it. The view still opens the row for an active
// filter at first; once Filter is pressed, the button alone opens and closes it, and a closed button
// still says "Filtered" while a filter hides rows.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'
import { SpotsPanel } from './SpotsPanel'
import type { SpotRow } from '../types'

const spot: SpotRow = {
  call: 'W1AW',
  entity: 'United States',
  zone: 5,
  band: '20m',
  freqMhz: 14.025,
  mode: 'CW',
  spotter: 'K3LR',
  corroborators: [],
  ageSecs: 30,
  comment: '',
  licensed: true,
}

beforeEach(() => sessionStorage.clear())
afterEach(cleanup)

describe('#628 the Spots Filter button opens and closes the filter row', () => {
  it('out of the box (default filters on) the button toggles the row and reports it', () => {
    const { container } = render(
      <SpotsPanel spots={[spot]} bandPlan={[]} selectedCall={null} onSelect={() => {}} onWork={() => {}} />,
    )
    const button = screen.getByTitle('Filter spots by band, mode, state, or privileges')
    const bar = () => container.querySelector('.np-filters')
    // Open at first: the default filters hide rows, so what hides them is on screen.
    expect(bar()).not.toBeNull()
    expect(button.getAttribute('aria-expanded')).toBe('true')
    fireEvent.click(button)
    // Closed, and the closed button still says a filter is narrowing the board.
    expect(bar()).toBeNull()
    expect(button.getAttribute('aria-expanded')).toBe('false')
    expect(button.textContent).toContain('Filtered')
    expect(button.className).toContain('active')
    fireEvent.click(button)
    expect(bar()).not.toBeNull()
    expect(button.getAttribute('aria-expanded')).toBe('true')
  })
})
