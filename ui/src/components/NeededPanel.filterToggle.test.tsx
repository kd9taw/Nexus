// @vitest-environment jsdom
// #628 — the Needed view drew its filter row whenever a filter was active, so once one was set the
// Filter button could no longer close it. The row now follows the button alone; a closed button
// still says "Filtered" while a filter narrows the board.
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { render, fireEvent, cleanup } from '@testing-library/react'
import { NeededPanel } from './NeededPanel'

beforeEach(() => localStorage.clear())
afterEach(cleanup)

describe('#628 the Needed Filter button opens and closes the filter row', () => {
  it('closes the row with a filter set, and still says Filtered', () => {
    const { container } = render(
      <NeededPanel alerts={[]} bandPlan={[]} selectedCall={null} onQsy={() => {}} onSelect={() => {}} onWork={() => {}} />,
    )
    const button = container.querySelector<HTMLButtonElement>('.np-filter-toggle')!
    const bar = () => container.querySelector('.np-filters')
    expect(bar()).toBeNull()
    fireEvent.click(button)
    expect(bar()).not.toBeNull()
    // Set a filter: one band chip.
    fireEvent.click(container.querySelector<HTMLButtonElement>('.np-filter-bands .np-chip[data-band="20m"]')!)
    expect(button.textContent).toContain('Filtered')
    fireEvent.click(button)
    expect(bar()).toBeNull()
    expect(button.getAttribute('aria-expanded')).toBe('false')
    expect(button.textContent).toContain('Filtered')
    expect(button.className).toContain('active')
    fireEvent.click(button)
    expect(bar()).not.toBeNull()
    expect(button.getAttribute('aria-expanded')).toBe('true')
  })
})
