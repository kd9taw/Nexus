// @vitest-environment jsdom
//
// #628 — the Needed board's row chip for the Confirm tag says the word its filter chip says ("Unconfirmed" there,
// "UNCONFIRMED" on the row), so a row no longer looks as if it matched no chip the operator picked. The chip
// vocabulary keeps "LoTW" for every other surface (the FT Call Roster's Need cell has no room for a longer word at the
// comfort floor; `scripts/browser-probe --desktop needchip` measures it), and the board's own tooltip is unchanged.
import { describe, it, expect, afterEach, beforeEach } from 'vitest'
import { render, cleanup, fireEvent } from '@testing-library/react'
import { NeededPanel } from './NeededPanel'
import { NEED_CHIP } from '../features/needVisuals'
import type { NeedAlert } from '../types'

beforeEach(() => localStorage.clear())
afterEach(cleanup)

const ALERT = { call: 'K1ABC', entity: 'United States', band: '20m', zone: 5, tags: ['Confirm'], priority: 1, headline: 'x', mode: 'CW', freqMhz: null } as NeedAlert

describe('#628 the Confirm chip on the Needed board', () => {
  it('says the filter chip\'s word, in capitals, with the vocabulary\'s tooltip', () => {
    const { container: c } = render(<NeededPanel alerts={[ALERT]} bandPlan={[]} selectedCall={null} onQsy={() => {}} onSelect={() => {}} onWork={() => {}} />)
    const chip = c.querySelector('.np-grid .need-chip.need-confirm')!
    expect(chip.textContent).toBe('UNCONFIRMED')
    expect(chip.getAttribute('title')).toBe(NEED_CHIP.Confirm.title)
    fireEvent.click(c.querySelector('.np-filter-toggle')!)
    const filter = [...c.querySelectorAll('.np-filters .np-chip')].find((b) => b.textContent === 'Unconfirmed')
    expect(filter, 'the filter chip says the same word').toBeTruthy()
  })

  it('leaves the vocabulary\'s LoTW for every other surface', () => {
    expect(NEED_CHIP.Confirm.label).toBe('LoTW')
    expect(NEED_CHIP.Confirm.short).toBe('LoTW')
  })
})
