// @vitest-environment jsdom
//
// THE STATE BUTTONS ARE THE STATES ON THE BOARD, AND SAY SO. There is one for each US state a listed
// station is in, never a fixed fifty, and without a word about it a state with nobody on the air read
// as one Nexus had forgotten (#770, Rhode Island).

import { afterEach, beforeEach, expect, it } from 'vitest'
import { cleanup, render, screen, within } from '@testing-library/react'
import { NeededPanel } from './NeededPanel'
import type { NeedAlert } from '../types'

const row = (call: string, state: string) =>
  ({
    call, entity: 'United States', band: '20m', zone: 5, tags: ['NewState'], priority: 60,
    headline: 'New state', mode: 'CW', freqMhz: 14.025, state, stateFrom: 'license',
  }) as NeedAlert

const buttons = () => within(screen.getByRole('group', { name: 'US states shown' })).getAllByRole('button')

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  // A filter that is on opens the bar.
  localStorage.setItem('neededFilters', JSON.stringify({ needTypes: ['newState'], bands: [], modes: { Digital: true, CW: true, Phone: true }, licensedOnly: false, states: [] }))
})
afterEach(cleanup)

it('one button for each state on the board, each saying which states these are', () => {
  const board = (alerts: NeedAlert[]) => <NeededPanel alerts={alerts} bandPlan={[]} selectedCall={null} onQsy={() => {}} onSelect={() => {}} />
  const { rerender } = render(board([row('W1VT', 'VT'), row('W1RI', 'RI'), row('W1RIB', 'RI')]))
  expect(buttons().map((b) => b.textContent)).toEqual(['RI', 'VT'])
  for (const b of buttons()) expect(b.getAttribute('title')).toBe('States of the stations on the board now.')

  rerender(board([row('W1VT', 'VT')]))
  expect(buttons().map((b) => b.textContent)).toEqual(['VT'])
})
