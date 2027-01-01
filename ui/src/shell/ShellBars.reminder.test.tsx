// @vitest-environment jsdom
//
// WHERE A STARRED CONTEST'S REMINDER STANDS IN THE BAR (components/CalendarReminder): in the operator chip's reserved
// cell while that is free, in the status lane when an operator is shown there. Either way the cell is drawn once, so
// the bar's line breaks the same with it and without (ui/probe/calendar-probe.mjs measures that in real Chrome).
import { afterEach, expect, it, vi } from 'vitest'
import { act, cleanup, render } from '@testing-library/react'

vi.mock('../api', async (importOriginal) => {
  const start = Math.floor(Date.now() / 1000) + 1800
  return {
    ...(await importOriginal<Record<string, unknown>>()),
    contestCalendarBetween: async () => ({
      contests: [{ id: 'dx', name: 'The DX Contest', short: 'DX', sponsor: '', modes: ['CW'], bands: [], url: '', logged: false, needsBuild: null }],
      runs: [{ id: 'dx', startUnix: start, endUnix: start + 86_400, published: false }],
    }),
  }
})

import { starContest } from '../features/calendar'
import { ChromeBars } from './chrome.testkit'

afterEach(() => {
  cleanup()
  localStorage.clear()
})
const bar = async (props: Parameters<typeof ChromeBars>[0]) => {
  render(<ChromeBars {...props} />)
  for (let i = 0; i < 3; i++) await act(async () => {})
  return {
    cells: [...document.querySelectorAll('.shell-bar > .topbar-opchip')].map((e) => e.className),
    lane: document.querySelectorAll('.status-lane .evcal-chip').length,
  }
}

it('in the free operator cell, in place of the empty one', async () => {
  starContest('dx', true)
  expect(await bar({ onOpenCalendar: () => {} })).toEqual({ cells: ['topbar-opchip evcal-chip'], lane: 0 })
})

it('in the lane while an operator is shown', async () => {
  starContest('dx', true)
  expect(await bar({ onOpenCalendar: () => {}, operator: 'K1ABC' })).toEqual({ cells: ['theme-chip op-chip topbar-opchip'], lane: 1 })
})

it('nothing starred, or no calendar to open: the empty cell', async () => {
  expect(await bar({ onOpenCalendar: () => {} })).toEqual({ cells: ['shell-opslot topbar-opchip'], lane: 0 })
  cleanup()
  starContest('dx', true)
  expect(await bar({})).toEqual({ cells: ['shell-opslot topbar-opchip'], lane: 0 })
})
