// @vitest-environment jsdom
//
// THE ROW YOU CLICKED ON SPOTS STAYS MARKED (#795), as on Needed (NeededPanel.workedRow.test.tsx). The board
// marked the station selected anywhere in the window, so a selection cleared elsewhere (a band change clears it,
// App.spotRowMarked.test.tsx) took the mark off, and every row of that call wore it.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import type { SpotRow } from '../types'

const spot = (call: string, freqMhz: number, over: Partial<SpotRow> = {}): SpotRow => ({
  call, entity: 'United States', zone: 5, band: '40m', freqMhz, mode: 'Phone', spotter: 'W4MTO', corroborators: [],
  ageSecs: 60, comment: '', licensed: true, ...over,
})
// K3BAL and KD3CNZ share a frequency; W1AW is spotted three times, on two bands and twice on one.
const SPOTS = [
  spot('K3BAL', 7.204, { ageSecs: 10 }),
  spot('KD3CNZ', 7.204, { ageSecs: 20 }),
  spot('W1AW', 7.19, { ageSecs: 30 }),
  spot('W1AW', 7.25, { ageSecs: 40 }),
  spot('W1AW', 14.25, { ageSecs: 50, band: '20m' }),
  spot('W1AW', 7.03, { ageSecs: 55, mode: 'CW' }),
]

// The mark lives as long as the window, so each test starts with a window of its own.
let SpotsPanel: typeof import('./SpotsPanel').SpotsPanel
beforeEach(async () => {
  localStorage.clear()
  sessionStorage.clear()
  vi.resetModules()
  ;({ SpotsPanel } = await import('./SpotsPanel'))
})
afterEach(cleanup)

const onWork = vi.fn()
const panel = (spots = SPOTS, selectedCall: string | null = null, scope?: string) => (
  <SpotsPanel spots={spots} bandPlan={[]} selectedCall={selectedCall} onSelect={() => {}} onWork={onWork} pane={scope ? { scope } : undefined} />
)
const rows = () => [...document.querySelectorAll<HTMLElement>('.sp-row')]
const name = (r: HTMLElement) => `${r.querySelector('.qrz-link-call')!.textContent} ${r.querySelector('.sp-freq')!.textContent}`
const row = (n: string) => {
  const found = rows().find((r) => name(r) === n)
  if (!found) throw new Error(`no row ${n}`)
  return found
}
const marked = () => {
  const byClass = rows().filter((r) => r.classList.contains('selected')).map(name)
  expect(rows().filter((r) => r.getAttribute('aria-selected') === 'true').map(name), 'a screen reader is told the same').toEqual(byClass)
  return byClass
}

describe('the row last clicked on the Spots board', () => {
  it.each(['.np-age', '.np-entity', '.sp-state', '.np-band', '.sp-freq', '.np-mode-col', '.sp-spotter', '.np-why'])(
    'is marked by a click in its %s cell, and works the spot once',
    (cell) => {
      onWork.mockClear()
      render(panel())
      fireEvent.click(row('K3BAL 7.204').querySelector(cell)!)
      expect(marked()).toEqual(['K3BAL 7.204'])
      expect(onWork.mock.calls).toEqual([[SPOTS[0]]])
    },
  )

  it('stays marked when the selection is cleared or moves elsewhere, until another row is clicked', () => {
    const view = render(panel())
    fireEvent.click(row('K3BAL 7.204'))
    view.rerender(panel(SPOTS, 'K3BAL'))
    expect(marked()).toEqual(['K3BAL 7.204'])
    view.rerender(panel(SPOTS, null))
    expect(marked(), 'the selection cleared elsewhere').toEqual(['K3BAL 7.204'])
    view.rerender(panel(SPOTS, 'W1AW'))
    expect(marked(), 'another station selected elsewhere').toEqual(['K3BAL 7.204'])
    fireEvent.click(row('KD3CNZ 7.204'))
    expect(marked(), 'two stations on one frequency are two rows').toEqual(['KD3CNZ 7.204'])
  })

  it('is one row, not every row of the call', () => {
    render(panel(SPOTS, 'W1AW'))
    fireEvent.click(row('W1AW 7.250'))
    expect(marked()).toEqual(['W1AW 7.250'])
  })

  it('stays marked when the list is renewed and the station spotted again, a little off and by someone else', () => {
    const view = render(panel())
    fireEvent.click(row('W1AW 7.190'))
    const again = SPOTS.map((s, i) => (i === 2 ? { ...s, freqMhz: 7.1912, spotter: 'K3LR', ageSecs: 1 } : { ...s }))
    view.rerender(panel([spot('N4JAH', 7.233, { ageSecs: 0 }), ...again]))
    expect(marked()).toEqual(['W1AW 7.191'])
  })

  it('comes back with the station: gone from the list, then spotted again', () => {
    const view = render(panel())
    fireEvent.click(row('K3BAL 7.204'))
    view.rerender(panel(SPOTS.slice(1)))
    expect(marked(), 'no other row takes it').toEqual([])
    view.rerender(panel([spot('K3BAL', 7.2055, { spotter: 'N7EKD', ageSecs: 0 }), ...SPOTS.slice(1)]))
    expect(marked()).toEqual(['K3BAL 7.205'])
  })

  it('is not taken by the same call on another band or in another mode', () => {
    const view = render(panel())
    fireEvent.click(row('W1AW 14.250'))
    view.rerender(panel(SPOTS.filter((s) => s.band !== '20m')))
    expect(marked(), 'another band').toEqual([])
    fireEvent.click(row('W1AW 7.030'))
    view.rerender(panel(SPOTS.filter((s) => s.mode !== 'CW')))
    expect(marked(), 'another mode').toEqual([])
  })

  it('stays through a sort and a filter, and no other row takes it while a filter hides it', () => {
    render(panel())
    fireEvent.click(row('W1AW 7.190'))
    fireEvent.click(screen.getByRole('button', { name: /^Freq/ }))
    expect(marked()).toEqual(['W1AW 7.190'])
    const search = screen.getByRole('searchbox')
    fireEvent.change(search, { target: { value: '7.25' } })
    expect(rows().map(name), 'premise: only the other W1AW row is left').toEqual(['W1AW 7.250'])
    expect(marked()).toEqual([])
    fireEvent.change(search, { target: { value: '' } })
    expect(marked()).toEqual(['W1AW 7.190'])
  })

  it('is marked in the window’s other Spots lists too, and on coming back to this one', () => {
    render(panel())
    fireEvent.click(row('K3BAL 7.204'))
    cleanup()
    render(panel(SPOTS, null, 'phone'))
    expect(marked()).toEqual(['K3BAL 7.204'])
  })

  it('does not move for the call’s own button or the Spot button, which work nothing', () => {
    render(panel())
    fireEvent.click(row('K3BAL 7.204'))
    fireEvent.click(row('KD3CNZ 7.204').querySelector('.qrz-link-call')!)
    fireEvent.click(row('KD3CNZ 7.204').querySelector('.sp-spot-btn')!)
    expect(marked()).toEqual(['K3BAL 7.204'])
  })

  it('until a row is clicked, the station selected elsewhere is marked, as before', () => {
    render(panel(SPOTS, 'KD3CNZ'))
    expect(marked()).toEqual(['KD3CNZ 7.204'])
  })
})
