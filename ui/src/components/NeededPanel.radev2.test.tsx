// @vitest-environment jsdom
//
// RADEV2 on the Needed board: a chip of its own beside Digital, CW and Phone, there while the FreeDV list is on
// or a RADEV2 row is on the board, and the mode's own name on the row. To a click the row is a Phone one.
import { afterEach, beforeEach, expect, it, describe, vi } from 'vitest'
import { cleanup, fireEvent, render } from '@testing-library/react'
import { NeededPanel, type NeededPanelProps } from './NeededPanel'
import type { NeedAlert } from '../types'

beforeEach(() => localStorage.clear())
afterEach(cleanup)

const row = (call: string, over: Partial<NeedAlert> = {}): NeedAlert => ({
  call, entity: 'Germany', band: '20m', zone: 14, tags: ['NewBand'], priority: 50, headline: 'New band', mode: 'Phone', freqMhz: 14.236, ...over,
})
const RADE = row('DL1XYZ', { exactMode: 'FREEDV', rule: 'freedvList', evidence: 'on the FreeDV list, sending; nobody reports hearing it' })
const SSB = row('DL1XYZ', { rule: 'cluster', evidence: 'spotted by K9HHH via cluster/RBN' })

function board(alerts: NeedAlert[], over: Partial<NeededPanelProps> = {}) {
  const { container: c } = render(<NeededPanel alerts={alerts} bandPlan={[]} selectedCall={null} onQsy={() => {}} onSelect={() => {}} {...over} />)
  if (!c.querySelector('.np-filters')) fireEvent.click(c.querySelector('.np-filter-toggle')!)
  const chips = () => [...c.querySelectorAll<HTMLButtonElement>('.np-filter-group .np-chip')].filter((b) => ['Digital', 'CW', 'Phone', 'RADEV2'].includes(b.textContent!))
  return {
    c,
    chips: () => chips().map((b) => b.textContent),
    chip: (name: string) => chips().find((b) => b.textContent === name)!,
    modes: () => [...c.querySelectorAll('.np-row .np-mode-col')].map((m) => m.textContent),
  }
}
const saved = (modes: object) => localStorage.setItem('neededFilters', JSON.stringify({ needTypes: [], bands: [], modes }))

describe('the RADEV2 chip', () => {
  it('is drawn only while the list is on or a RADEV2 row is there', () => {
    expect(board([SSB]).chips()).toEqual(['Digital', 'CW', 'Phone'])
    cleanup()
    expect(board([SSB], { freedvList: true }).chips()).toEqual(['Digital', 'CW', 'Phone', 'RADEV2'])
    cleanup()
    expect(board([RADE]).chips()).toEqual(['Digital', 'CW', 'Phone', 'RADEV2'])
  })

  it('shows and hides RADEV2 alone, and Phone alone', () => {
    const b = board([SSB, RADE])
    expect(b.modes().sort()).toEqual(['Phone', 'RADEV2'])
    fireEvent.click(b.chip('RADEV2'))
    expect(b.modes()).toEqual(['Phone'])
    expect(JSON.parse(localStorage.getItem('neededFilters')!).modes.RADEV2).toBe(false)
    fireEvent.click(b.chip('RADEV2'))
    fireEvent.click(b.chip('Phone'))
    expect(b.modes()).toEqual(['RADEV2'])
  })

  it('in a record saved before it existed goes with Phone', () => {
    saved({ Digital: false, CW: false, Phone: true })
    expect(board([RADE]).modes()).toEqual(['RADEV2'])
    cleanup()
    saved({ Digital: true, CW: true, Phone: false })
    expect(board([RADE]).modes()).toEqual([])
  })

  it('in a pane opens with Phone', () => {
    expect(board([RADE], { pane: { filterKey: 'x', modes: ['Phone'] } }).modes()).toEqual(['RADEV2'])
    cleanup()
    expect(board([RADE], { pane: { filterKey: 'y', modes: ['CW'] } }).modes()).toEqual([])
  })

  it('switched off and not drawn, does not light the Filter button', () => {
    saved({ Digital: true, CW: true, Phone: true, RADEV2: false })
    const { container } = render(<NeededPanel alerts={[SSB]} bandPlan={[]} selectedCall={null} onQsy={() => {}} onSelect={() => {}} />)
    expect(container.querySelector('.np-filters')).toBeNull()
  })
})

it('a click hands up the Phone row it is, with its evidence on the board', () => {
  const onWork = vi.fn()
  const { c } = board([RADE], { onWork })
  expect(c.querySelector('.np-evidence')!.textContent).toBe('on the FreeDV list, sending; nobody reports hearing it')
  fireEvent.click(c.querySelector('.np-row:not(.np-header)')!)
  expect(onWork).toHaveBeenCalledWith(expect.objectContaining({ call: 'DL1XYZ', mode: 'Phone', freqMhz: 14.236 }))
})
