// @vitest-environment jsdom
//
// WHEN THE REMINDER ASKS THE STATION (components/CalendarReminder): once an hour by the clock. A question that failed is
// asked again at the next look, not an hour later, and a clock that was set back does not stop the asking.
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, cleanup, render } from '@testing-library/react'

const ask = vi.hoisted(() => vi.fn())
vi.mock('../api', async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), contestCalendarBetween: ask }))

import { starContest } from '../features/calendar'
import { CalendarReminder, __resetCalendarReminderForTests } from './CalendarReminder'

const NOON = Date.UTC(2027, 0, 2, 12)
const line = () => document.querySelector('.evcal-chip-name')?.textContent
const pass = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))

beforeEach(async () => {
  vi.useFakeTimers({ now: NOON })
  ask.mockReset()
  ask.mockImplementation(async () => {
    const startUnix = NOON / 1000 + 1800
    return { contests: [{ id: 'dx', name: 'The DX Contest' }], runs: [{ id: 'dx', startUnix, endUnix: startUnix + 86_400, published: false }] }
  })
  starContest('dx', true)
})
afterEach(() => {
  cleanup()
  __resetCalendarReminderForTests()
  localStorage.clear()
  vi.useRealTimers()
})

it('asks again a quarter of a minute after a question that failed, then once an hour', async () => {
  ask.mockRejectedValueOnce(new Error('not ready'))
  render(<CalendarReminder box="x" onOpen={() => {}} />)
  await pass(0)
  expect(line()).toBeUndefined()
  await pass(15_000)
  expect(line()).toBe('The DX Contest')
  await pass(20 * 60_000)
  expect(ask).toHaveBeenCalledTimes(2)
})

it('asks again when the clock was set back', async () => {
  vi.setSystemTime(NOON + 5 * 3_600_000)
  render(<CalendarReminder box="x" onOpen={() => {}} />)
  await pass(0)
  expect(line()).toBeUndefined()
  vi.setSystemTime(NOON)
  await pass(15_000)
  expect(ask).toHaveBeenCalledTimes(2)
  expect(ask.mock.lastCall![0]).toBe(NOON / 1000 + 15)
  expect(line()).toBe('The DX Contest')
})
