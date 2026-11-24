// @vitest-environment jsdom
//
// JS8 IN ITS BOARD FRAME (Js8Cockpit `framed`): what moved, and that it only moved.
//   · THE KEYS, in the dock's grid, in the order they stood: REPLY, SNR?, INFO?, STATUS, Saved, CQ, then HB and the
//     three arms (AUTOREPLY, RELAY, HB ACK) — the arms in the dock, never the strip.
//   · THE ROWS THAT CAME AND WENT are reserved cells, always drawn: the "reply?" Yes and No before Send (disabled while
//     nothing asks, live while a reply asks, and answering it is the cockpit's own call), the queue's Drop queue in
//     the strip, beside the idle readout, never cut (disabled while the queue is empty).
//   · F5 = LOG: the dock's log box's own Log, pressed, while JS8 is the screen on show; it sends nothing.
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { render, cleanup, act, fireEvent, within } from '@testing-library/react'
import { Js8Cockpit } from './Js8Cockpit'
import { snap, boxSource } from './stop-line.testkit'
import { js8State } from './stop-line.api.testkit'
import * as api from '../api'
import type { Js8State } from '../types'

vi.mock('../api', async (importOriginal) => {
  const kit = await import('./stop-line.api.testkit')
  return { ...kit.stopLineApi(await importOriginal<Record<string, unknown>>()), js8AnswerReply: vi.fn(async () => kit.js8State) }
})
vi.mock('../toast', () => ({ pushToast: vi.fn(), withErrorToast: vi.fn(async (action: () => Promise<unknown>) => action()) }))
vi.mock('./Waterfall', () => ({ Waterfall: () => <div className="waterfall-wrap" /> }))

vi.setConfig({ testTimeout: 15_000 })
globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver

beforeEach(() => vi.mocked(api.getJs8State).mockResolvedValue(js8State))
afterEach(cleanup)

async function framed(state: Partial<Js8State> = {}) {
  const st = { ...js8State, ...state } as Js8State
  vi.mocked(api.getJs8State).mockResolvedValue(st)
  vi.mocked(api.js8Enter).mockResolvedValue(st)
  const r = render(<Js8Cockpit snap={snap} onSetTxEnabled={() => {}} boxes={boxSource} framed />)
  for (let i = 0; i < 3; i++)
    await act(async () => {
      await new Promise((res) => setTimeout(res, 0))
    })
  return r
}
const frame = () => document.querySelector('main.board-frame[data-frame="js8"]')!
const dock = () => frame().querySelector(':scope > .cockpit-txdock')!
const strip = () => frame().querySelector(':scope > .cockpit-txstrip') as HTMLElement

describe('JS8 in its board frame', () => {
  it('stands its keys in the dock’s grid in the order they stood, the arms with them', async () => {
    await framed()
    const keys = dock().querySelector('.kbd-keys')!
    const words = [...keys.querySelectorAll('button')].map((b) => b.textContent?.trim() ?? '')
    const at = (re: RegExp) => words.findIndex((w) => re.test(w))
    const order = [/^REPLY$/, /^SNR/, /^INFO/, /^STATUS$/, /^Saved/, /^CQ/, /^AUTOREPLY|^AUTOR/, /^RELAY$/, /^HB ACK$/].map(at)
    expect(order.every((i) => i >= 0), `keys: ${words.join(' | ')}`).toBe(true)
    expect([...order].sort((a, b) => a - b)).toEqual(order)
    expect(strip().querySelector('.js8-arm'), 'an arm stands in the strip').toBeNull()
  })

  it('draws the reply pair before Send always: disabled while nothing asks, the cockpit’s answer while one does', async () => {
    await framed()
    const send = dock().querySelector('.cockpit-txdock-keep')!
    const yes = within(send as HTMLElement).getByRole('button', { name: /^yes$/i }) as HTMLButtonElement
    const no = within(send as HTMLElement).getByRole('button', { name: /^no/i }) as HTMLButtonElement
    expect([yes.disabled, no.disabled]).toEqual([true, true])
    const order = [...send.querySelectorAll('button')]
    expect(order.indexOf(no)).toBeLessThan(order.indexOf(send.querySelector('.js8-send')!))
    cleanup()
    await framed({ pendingReply: { to: 'W1AW', display: 'W1AW: KD9TAW SNR -10', firesAtMs: Date.now() + 20_000 } as never })
    const live = within(dock().querySelector('.cockpit-txdock-keep') as HTMLElement).getByRole('button', { name: /^yes$/i }) as HTMLButtonElement
    expect(live.disabled).toBe(false)
    fireEvent.click(live)
    await act(async () => {
      await new Promise((res) => setTimeout(res, 0))
    })
    expect(vi.mocked(api.js8AnswerReply), 'Yes is the cockpit’s own answer').toHaveBeenCalledWith(true, 'W1AW: KD9TAW SNR -10', expect.any(Number))
  })

  it('draws Drop queue in the strip always, beside the idle readout, disabled while the queue is empty', async () => {
    await framed()
    const drop = within(strip()).getByRole('button', { name: /drop queue/i }) as HTMLButtonElement
    expect(drop.disabled).toBe(true)
    expect(drop.closest('.dstrip-state'), 'Drop queue stands in STATE, a cell never cut').not.toBeNull()
    cleanup()
    await framed({ queue: [{ display: 'CQ CQ', origin: 'operator', first: true, last: true }] as never })
    const live = within(strip()).getByRole('button', { name: /drop queue/i }) as HTMLButtonElement
    expect(live.disabled).toBe(false)
    expect(dock().querySelector('.js8-drop'), 'Drop queue is not in the dock').toBeNull()
  })

  it('logs on F5 by pressing the log box’s own Log, and only while it is the screen on show', async () => {
    const { rerender } = await framed()
    const log = frame().querySelector('.kbd-log .le-log-btn') as HTMLButtonElement
    expect(log, 'the dock’s log box has its Log').not.toBeNull()
    const clicked = vi.fn()
    log.addEventListener('click', clicked)
    // Log stands disabled with no call typed: F5 presses nothing then.
    log.disabled = false
    fireEvent.keyDown(window, { key: 'F5' })
    expect(clicked).toHaveBeenCalledTimes(1)
    rerender(<Js8Cockpit snap={snap} onSetTxEnabled={() => {}} boxes={boxSource} framed active={false} />)
    fireEvent.keyDown(window, { key: 'F5' })
    expect(clicked).toHaveBeenCalledTimes(1)
    expect(log.title).toMatch(/F5/)
  })
})
