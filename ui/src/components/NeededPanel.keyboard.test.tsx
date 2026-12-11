// @vitest-environment jsdom
//
// ENTER ON THE NEEDED BOARD WORKS THE FOCUSED STATION. Working a row can itself change the list (the
// radio's move takes other rows off it), and Enter acted on the row's old position: a second Enter sent
// the radio to a station the operator had not chosen.
import { it, expect, afterEach, beforeEach, vi } from 'vitest'
import { act, render, cleanup, fireEvent } from '@testing-library/react'
import { NeededPanel } from './NeededPanel'
import type { NeedAlert } from '../types'

beforeEach(() => localStorage.clear())
afterEach(cleanup)

const alert = (call: string, band: string, priority: number): NeedAlert =>
  ({ call, entity: 'United States', band, zone: 5, tags: [], priority, headline: '', mode: 'FT8', freqMhz: null }) as NeedAlert

const ALERTS = [alert('W1A', '10m', 9), alert('W2B', '10m', 8), alert('W3C', '20m', 7), alert('W4D', '20m', 6)]

function board() {
  const worked = vi.fn()
  const panel = (alerts: NeedAlert[]) => (
    <NeededPanel alerts={alerts} bandPlan={[]} selectedCall={null} onQsy={() => {}} onSelect={() => {}} onWork={(a) => worked(a.call)} />
  )
  const view = render(panel(ALERTS))
  const row = (call: string) => [...view.container.querySelectorAll<HTMLElement>('.np-row:not(.np-header)')].find((r) => r.textContent!.includes(call))!
  act(() => row('W3C').focus())
  return { worked, row, feed: (alerts: NeedAlert[]) => view.rerender(panel(alerts)), view }
}
const enter = () => fireEvent.keyDown(document.activeElement!, { key: 'Enter' })

it('a second Enter works the same station after the rows above it have left', () => {
  const { worked, row, feed } = board()
  enter()
  feed(ALERTS.slice(2))
  expect(document.activeElement).toBe(row('W3C'))
  enter()
  expect(worked.mock.calls.flat()).toEqual(['W3C', 'W3C'])
})

it('and after rows arrive above it', () => {
  const { worked, feed } = board()
  feed([alert('W9Z', '15m', 20), ...ALERTS])
  enter()
  expect(worked.mock.calls.flat()).toEqual(['W3C'])
})

it('and after a sort by a column heading, whose own Enter works no station', () => {
  const { worked, row, view } = board()
  const head = view.container.querySelector<HTMLElement>('.np-th[data-col="call"]')!
  act(() => head.focus())
  expect(enter(), 'the heading keeps its key').toBe(true)
  fireEvent.click(head)
  fireEvent.click(head)
  expect(worked).not.toHaveBeenCalled()
  act(() => row('W3C').focus())
  enter()
  expect(worked.mock.calls.flat()).toEqual(['W3C'])
})

it('once the focused station has left, Enter works nothing until an arrow picks a row', () => {
  const { worked, feed } = board()
  feed([ALERTS[0], ALERTS[1], ALERTS[3]])
  enter()
  fireEvent.keyDown(document.querySelector('.np-grid')!, { key: 'Enter' })
  expect(worked).not.toHaveBeenCalled()
  fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' })
  enter()
  expect(worked.mock.calls.flat()).toEqual(['W4D'])
})

it('a click still works the row clicked', () => {
  const { worked, row, feed } = board()
  feed(ALERTS.slice(2))
  fireEvent.click(row('W4D'))
  expect(worked.mock.calls.flat()).toEqual(['W4D'])
})
