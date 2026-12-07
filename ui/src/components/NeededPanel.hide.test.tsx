// @vitest-environment jsdom
//
// #628 — the Needed board's Hide chips. The need-type chips only add rows, so there was no way to keep POTA, SOTA,
// WWFF or new-park rows off the board. Four Hide chips do that, saved with the board's other filters; a record saved
// before they existed still loads exactly as it was, and Clear takes them off with the rest.
import { describe, it, expect, afterEach, beforeEach } from 'vitest'
import { render, cleanup, fireEvent } from '@testing-library/react'
import { NeededPanel } from './NeededPanel'
import type { NeedAlert, NeedTag } from '../types'

beforeEach(() => localStorage.clear())
afterEach(cleanup)

const row = (call: string, tags: NeedTag[]): NeedAlert =>
  ({ call, entity: 'United States', band: '20m', zone: 5, tags, priority: 1, headline: 'x', mode: 'CW', freqMhz: null }) as NeedAlert
const ROWS = [row('K1ABC', ['Pota', 'NewState']), row('W7B', ['Sota']), row('JA1X', ['NewState'])]

function board() {
  const view = render(<NeededPanel alerts={ROWS} bandPlan={[]} selectedCall={null} onQsy={() => {}} onSelect={() => {}} onWork={() => {}} />)
  const c = view.container
  const open = () => { if (!c.querySelector('.np-filters')) fireEvent.click(c.querySelector('.np-filter-toggle')!) }
  return {
    c,
    open,
    calls: () => ROWS.map((r) => r.call).filter((call) => c.querySelector(`.np-grid`)!.textContent!.includes(call)),
    hide: (what: string) => { open(); return [...c.querySelectorAll<HTMLButtonElement>('.np-chip-hide')].find((b) => b.dataset.hide === what)! },
  }
}
const saved = () => JSON.parse(localStorage.getItem('neededFilters') ?? '{}')

describe('#628 the Hide chips', () => {
  it('there are four, for POTA, SOTA, WWFF and new park, all off', () => {
    const b = board()
    b.open()
    const chips = [...b.c.querySelectorAll<HTMLButtonElement>('.np-chip-hide')]
    expect(chips.map((x) => x.dataset.hide)).toEqual(['pota', 'sota', 'wwff', 'newPark'])
    expect(chips.map((x) => x.textContent)).toEqual(['Hide POTA', 'Hide SOTA', 'Hide WWFF', 'Hide new parks'])
    expect(chips.every((x) => x.getAttribute('aria-pressed') === 'false')).toBe(true)
  })

  it('Hide POTA takes the POTA row off even with New state picked, and is saved', () => {
    const b = board()
    expect(b.calls()).toEqual(['K1ABC', 'W7B', 'JA1X'])
    fireEvent.click(b.hide('pota'))
    expect(b.hide('pota').getAttribute('aria-pressed')).toBe('true')
    expect(b.calls()).toEqual(['W7B', 'JA1X'])
    expect(saved().hiddenTypes).toEqual(['pota'])
    // Pressed again, the rows are back.
    fireEvent.click(b.hide('pota'))
    expect(b.calls()).toEqual(['K1ABC', 'W7B', 'JA1X'])
    expect(saved().hiddenTypes).toEqual([])
  })

  it('a saved Hide is there at the next open, and Clear takes it off', () => {
    localStorage.setItem('neededFilters', JSON.stringify({ needTypes: ['newState'], bands: [], modes: { Digital: true, CW: true, Phone: true }, licensedOnly: false, states: [], hiddenTypes: ['pota', 'bogus'] }))
    const b = board()
    expect(b.calls()).toEqual(['JA1X'])
    expect(b.hide('pota').getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(b.c.querySelector('.np-chip-clear')!)
    expect(b.calls()).toEqual(['K1ABC', 'W7B', 'JA1X'])
    expect(saved().hiddenTypes).toEqual([])
  })

  it('a record saved before the Hide chips existed loads exactly as it was, hiding nothing', () => {
    localStorage.setItem('neededFilters', JSON.stringify({ needTypes: ['newState'], bands: [], modes: { Digital: true, CW: true, Phone: true }, licensedOnly: false, states: [] }))
    const b = board()
    expect(b.calls()).toEqual(['K1ABC', 'JA1X'])
    expect(b.c.querySelector('.np-chip.active')?.textContent).toBeTruthy()
    expect([...b.c.querySelectorAll('.np-chip-hide')].every((x) => x.getAttribute('aria-pressed') === 'false')).toBe(true)
  })

  it('a type is never both picked and hidden: turning one on turns the other off', () => {
    const b = board()
    const pick = (label: string) => [...b.c.querySelectorAll<HTMLButtonElement>('.np-filters .np-chip:not(.np-chip-hide)')].find((x) => x.textContent === label)!
    b.open()
    for (const [label, what] of [['POTA', 'pota'], ['SOTA', 'sota'], ['WWFF', 'wwff'], ['New park', 'newPark']] as const) {
      fireEvent.click(pick(label))
      expect(saved().needTypes, label).toContain(what)
      fireEvent.click(b.hide(what))
      expect(saved().hiddenTypes, label).toContain(what)
      expect(saved().needTypes, `${label}: Hide turned the pick off`).not.toContain(what)
      fireEvent.click(pick(label))
      expect(saved().needTypes, label).toContain(what)
      expect(saved().hiddenTypes, `${label}: the pick turned Hide off`).not.toContain(what)
    }
  })
})
