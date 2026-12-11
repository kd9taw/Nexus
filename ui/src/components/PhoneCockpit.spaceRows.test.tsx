// @vitest-environment jsdom
//
// ON PHONE, SPACE IS PTT AND NOTHING ELSE; ENTER WORKS THE FOCUSED ROW. With a list row focused, one hold
// of the talk key used to work the row on every key-repeat, retuning the radio, and key PTT as well.
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { PhoneCockpit } from './PhoneCockpit'
import { NeededPanel } from './NeededPanel'
import type { AppSnapshot, NeedAlert } from '../types'

const { setPtt, setTxEnabled } = vi.hoisted(() => ({
  setPtt: vi.fn(async () => ({})),
  setTxEnabled: vi.fn(async () => ({})),
}))
vi.mock('../api', async (real) => ({ ...(await real<object>()), setPtt, setTxEnabled }))
vi.mock('../toast', () => ({ pushToast: vi.fn(), withErrorToast: vi.fn(async (f: () => Promise<unknown>) => f()) }))
vi.mock('./CockpitHeader', () => ({ CockpitHeader: () => <header className="cockpit-header" /> }))
vi.mock('./PhoneScope', () => ({ PhoneScope: () => <div /> }))
vi.mock('./BandStrip', () => ({ BandStrip: () => <div /> }))
vi.mock('./VoiceKeyer', () => ({ VoiceKeyer: () => <div /> }))
vi.mock('./LogEntry', () => ({ LogEntry: () => <input aria-label="log" /> }))
vi.mock('./SpotDialog', () => ({ SpotDialog: () => null }))

const snap = (over = {}) =>
  ({
    mycall: 'KD9TAW',
    radio: { dialMhz: 14.25, band: '20m', catOk: true, sideband: 'USB', rigMode: 'USB', transmitting: false, txEnabled: true, txAllowed: true, rxLevel: 0, ...over },
  }) as unknown as AppSnapshot
const alert = (call: string, priority: number): NeedAlert =>
  ({ call, entity: 'X', band: '20m', zone: 5, tags: [], priority, headline: '', mode: 'Phone', freqMhz: null }) as NeedAlert

const ALERTS = [alert('W1A', 9), alert('W2B', 8)]
const worked = vi.fn()
const screenOf = (phone: boolean, over = {}) => (
  <>
    {phone && <PhoneCockpit snap={snap(over)} theme="dark" onWorkSpot={() => {}} spots={[]} />}
    <NeededPanel alerts={ALERTS} bandPlan={[]} selectedCall={null} onQsy={() => {}} onSelect={() => {}} onWork={(a) => worked(a.call)} />
    <button type="button" className="other" />
  </>
)
const row = () => [...document.querySelectorAll<HTMLElement>('.np-row:not(.np-header)')].find((r) => r.textContent!.includes('W2B'))!
const key = (type: 'keyDown' | 'keyUp', k: string, repeat = false) =>
  fireEvent[type](document.activeElement!, { key: k, code: k === ' ' ? 'Space' : k, repeat })
const focus = (el: HTMLElement) => act(() => el.focus())
/** A key held: the press, and the repeats the keyboard sends. True for each the page left to the browser. */
const hold = (k: string) => [key('keyDown', k), ...Array.from({ length: 14 }, () => key('keyDown', k, true))]
const ptt = () => setPtt.mock.calls.map((c) => (c as unknown[])[0])

beforeEach(() => localStorage.clear())
afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

it('Space held on a focused row: one key-down, one key-up, and the row is not worked', () => {
  render(screenOf(true))
  focus(row())
  hold(' ')
  expect(ptt()).toEqual([true])
  key('keyUp', ' ')
  expect(ptt()).toEqual([true, false])
  expect(worked).not.toHaveBeenCalled()
})

it('Enter held on a focused row works it once and keys nothing', () => {
  render(screenOf(true))
  focus(row())
  hold('Enter')
  key('keyUp', 'Enter')
  expect(worked.mock.calls).toEqual([['W2B']])
  expect(ptt()).toEqual([])
})

it.each(['the log form', 'a row', 'nothing'])('focus moved to %s during the hold: letting go unkeys', (where) => {
  const { rerender } = render(screenOf(true))
  if (where !== 'a row') focus(row())
  hold(' ')
  if (where === 'the log form') focus(document.querySelector<HTMLElement>('[aria-label="log"]')!)
  else if (where === 'a row') focus(row())
  else act(() => (document.activeElement as HTMLElement).blur())
  key('keyDown', ' ', true)
  rerender(screenOf(true))
  key('keyUp', ' ')
  expect(ptt()).toEqual([true, false])
  expect(worked).not.toHaveBeenCalled()
})

it('with Lock ticked Space neither keys nor works the row, and Enter still works it', () => {
  render(screenOf(true))
  const lock = [...document.querySelectorAll<HTMLInputElement>('.cockpit-txdock input[type="checkbox"]')].find((b) => /lock/i.test(b.closest('label')!.textContent!))!
  fireEvent.click(lock)
  expect(lock.checked).toBe(true)
  setPtt.mockClear()
  focus(row())
  hold(' ')
  key('keyUp', ' ')
  expect(worked).not.toHaveBeenCalled()
  expect(ptt()).not.toContain(true)
  key('keyDown', 'Enter')
  expect(worked.mock.calls).toEqual([['W2B']])
})

// A key-down the page does not cancel arms the focused button, and the browser presses it on release: with
// the press refused (TX off), one held Space could work a Band Activity marker.
it.each([{}, { txEnabled: false }, { txAllowed: false }])('no part of a held Space is left to press the focused button: %j', (over) => {
  render(screenOf(true, over))
  focus(document.querySelector<HTMLElement>('.other')!)
  expect(hold(' ')).not.toContain(true)
})

it('CONTROL: without the Phone screen Space works the row, once however long it is held', () => {
  const { rerender } = render(screenOf(false))
  focus(row())
  hold(' ')
  expect(worked.mock.calls).toEqual([['W2B']])
  // And again once Phone has come and gone.
  rerender(screenOf(true))
  rerender(screenOf(false))
  worked.mockClear()
  focus(row())
  hold(' ')
  expect(worked.mock.calls).toEqual([['W2B']])
  expect(ptt()).not.toContain(true)
})
