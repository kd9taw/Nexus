// @vitest-environment jsdom
//
// THE ROW YOU CLICKED ON NEEDED STAYS LIT (#567), as the hunted row does on the POTA board. The board lit
// whichever station was selected anywhere in Nexus, so a cockpit that cleared or changed the selection took
// the light off the row being worked, and every other row of the same call was lit with it.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render } from '@testing-library/react'
import type { NeedAlert } from '../types'

const alert = (call: string, band: string, priority: number, mode = 'CW'): NeedAlert =>
  ({ call, entity: 'United States', band, zone: 5, tags: [], priority, headline: '', mode, freqMhz: null }) as NeedAlert
// K1ABC is needed on two bands: two rows of one call.
const ALERTS = [alert('K1ABC', '20m', 9), alert('K1ABC', '40m', 8), alert('W9XYZ', '15m', 7), alert('N5DEF', '10m', 6)]

// The mark lives as long as the window, so each test starts with a window of its own.
let NeededPanel: typeof import('./NeededPanel').NeededPanel
beforeEach(async () => {
  localStorage.clear()
  sessionStorage.clear()
  vi.resetModules()
  ;({ NeededPanel } = await import('./NeededPanel'))
})
afterEach(cleanup)

const panel = (selectedCall: string | null, alerts = ALERTS) => (
  <NeededPanel alerts={alerts} bandPlan={[]} selectedCall={selectedCall} onQsy={() => {}} onSelect={() => {}} onWork={() => {}} />
)
const rows = () => [...document.querySelectorAll<HTMLElement>('.np-row:not(.np-header)')]
const name = (r: HTMLElement) => `${r.querySelector('.qrz-link-call')!.textContent} ${r.querySelector('.np-band')!.textContent}`
const row = (n: string) => {
  const found = rows().find((r) => name(r) === n)
  if (!found) throw new Error(`no row ${n}`)
  return found
}
const lit = () => {
  const byClass = rows().filter((r) => r.classList.contains('selected')).map(name)
  expect(rows().filter((r) => r.getAttribute('aria-selected') === 'true').map(name), 'a screen reader is told the same').toEqual(byClass)
  return byClass
}

describe('the row last worked on the Needed board', () => {
  it('stays lit when the selection is cleared or moves to another station, and is the one row lit', () => {
    const view = render(panel(null))
    fireEvent.click(row('K1ABC 40m'))
    view.rerender(panel('K1ABC'))
    expect(lit(), 'the row clicked, not every row of the call').toEqual(['K1ABC 40m'])
    view.rerender(panel(null))
    expect(lit(), 'the selection cleared elsewhere').toEqual(['K1ABC 40m'])
    view.rerender(panel('N5DEF'))
    expect(lit(), 'another station selected elsewhere').toEqual(['K1ABC 40m'])
  })

  it('moves to the next row worked, by click or by Enter', () => {
    render(panel(null))
    fireEvent.click(row('K1ABC 20m'))
    expect(lit()).toEqual(['K1ABC 20m'])
    fireEvent.click(row('W9XYZ 15m'))
    expect(lit()).toEqual(['W9XYZ 15m'])
    fireEvent.keyDown(row('W9XYZ 15m'), { key: 'ArrowDown' })
    fireEvent.keyDown(document.activeElement!, { key: 'Enter' })
    expect(lit()).toEqual(['N5DEF 10m'])
  })

  it('is still lit on coming back to the board, which working a row leaves', () => {
    render(panel(null))
    fireEvent.click(row('W9XYZ 15m'))
    cleanup()
    render(panel(null))
    expect(lit()).toEqual(['W9XYZ 15m'])
  })

  it('keeps to its station when the list is refreshed with new rows above it', () => {
    const view = render(panel(null))
    fireEvent.click(row('W9XYZ 15m'))
    view.rerender(panel(null, [alert('JA1AA', '17m', 20), ...ALERTS]))
    expect(lit()).toEqual(['W9XYZ 15m'])
  })

  it('until a row is worked, the station selected elsewhere is lit, as before', () => {
    render(panel('W9XYZ'))
    expect(lit()).toEqual(['W9XYZ 15m'])
  })
})
