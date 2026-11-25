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
import { render, cleanup, act, fireEvent, within, screen } from '@testing-library/react'
import { Js8Cockpit } from './Js8Cockpit'
import { snap, boxSource } from './stop-line.testkit'
import { js8State } from './stop-line.api.testkit'
import * as api from '../api'
import type { Js8State } from '../types'

vi.mock('../api', async (importOriginal) => {
  const kit = await import('./stop-line.api.testkit')
  return {
    ...kit.stopLineApi(await importOriginal<Record<string, unknown>>()),
    js8AnswerReply: vi.fn(async () => kit.js8State),
    js8CqRepeat: vi.fn(async () => kit.js8State),
    atuTune: vi.fn(async () => ({})),
    atuBypass: vi.fn(async () => ({})),
  }
})
vi.mock('../toast', () => ({ pushToast: vi.fn(), withErrorToast: vi.fn(async (action: () => Promise<unknown>) => action()) }))
vi.mock('./Waterfall', () => ({ Waterfall: () => <div className="waterfall-wrap" /> }))
// The rotor strip draws nothing without a rotator configured: a stand-in shows where it stands.
vi.mock('./RotorStrip', () => ({ RotorStrip: () => <div data-testid="rotor" /> }))
// The frame's width class, set per test (null: the frame's own measure, which jsdom leaves wide).
vi.mock('../features/boards/BoardFrame', async (importOriginal) => {
  const o = await importOriginal<Record<string, unknown>>()
  return { ...o, useFrameInfo: () => ({ ...(o.useFrameInfo as () => object)(), ...((globalThis as { __tier?: string }).__tier ? { tier: (globalThis as { __tier?: string }).__tier } : {}) }) }
})

vi.setConfig({ testTimeout: 15_000 })
globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(api.getJs8State).mockResolvedValue(js8State)
})
afterEach(() => {
  cleanup()
  ;(globalThis as { __tier?: string }).__tier = undefined
})

async function framed(state: Partial<Js8State> = {}, radio: Record<string, unknown> = {}) {
  const st = { ...js8State, ...state } as Js8State
  vi.mocked(api.getJs8State).mockResolvedValue(st)
  vi.mocked(api.js8Enter).mockResolvedValue(st)
  const r = render(<Js8Cockpit snap={{ ...snap, radio: { ...snap.radio, ...radio } } as never} onSetTxEnabled={onTx} boxes={boxSource} framed />)
  for (let i = 0; i < 3; i++)
    await act(async () => {
      await new Promise((res) => setTimeout(res, 0))
    })
  return r
}
const onTx = vi.fn()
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
    expect(dock().querySelector('.js8-pending-text')?.getAttribute('title'), 'the whole question on hover').toContain('W1AW: KD9TAW SNR -10')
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
    // A held F5 (key repeat) logs once.
    fireEvent.keyDown(window, { key: 'F5', repeat: true })
    expect(clicked).toHaveBeenCalledTimes(1)
    rerender(<Js8Cockpit snap={snap} onSetTxEnabled={() => {}} boxes={boxSource} framed active={false} />)
    fireEvent.keyDown(window, { key: 'F5' })
    expect(clicked).toHaveBeenCalledTimes(1)
    expect(log.title).toMatch(/F5/)
  })

  it.each(['sm', 'xs'])('below md (%s) the dock carries Drive, the meters and the rotor, as RTTY’s does', async (tier) => {
    ;(globalThis as { __tier?: string }).__tier = tier
    await framed()
    const narrow = dock().querySelector('.kbd-narrow')
    expect(narrow, 'the dock’s narrow row').not.toBeNull()
    expect(narrow!.querySelector('.dstrip-meters'), 'the meters').not.toBeNull()
    expect(narrow!.querySelector('.cockpit-pwr input[type="range"][aria-label="Drive"]'), 'Drive').not.toBeNull()
    expect(narrow!.querySelector('[data-testid="rotor"]'), 'the rotor').not.toBeNull()
    expect(frame().querySelectorAll('[data-testid="rotor"]'), 'one rotor, the dock’s').toHaveLength(1)
    // …and the idle watchdog's readout, which leaves the strip's STATE below md so the alarm keeps its room.
    expect(narrow!.querySelector('.js8-idle-narrow .js8-idle'), 'the idle readout').not.toBeNull()
  })

  // THE FRAME'S TX WIRING, control by control: each press reaches its own call, once, with its own arguments.
  it('the reply pair answers: No declines (false), Yes accepts (true)', async () => {
    const pending = { to: 'W1AW', display: 'W1AW: KD9TAW SNR -10', firesAtMs: Date.now() + 20_000 }
    await framed({ pendingReply: pending as never })
    const keep = dock().querySelector('.cockpit-txdock-keep') as HTMLElement
    fireEvent.click(within(keep).getByRole('button', { name: /^no/i }))
    await act(async () => {})
    expect(vi.mocked(api.js8AnswerReply).mock.calls).toEqual([[false, pending.display, pending.firesAtMs]])
  })

  it('TX On/Off is the latch, Drive sets the TX level, Drop queue drops the queue', async () => {
    await framed({ queue: [{ display: 'CQ CQ', origin: 'operator', first: true, last: true }] as never }, { txEnabled: false, txLevel: 0.25 })
    fireEvent.click(within(strip()).getByRole('button', { name: /^tx off$/i }))
    expect(onTx.mock.calls[onTx.mock.calls.length - 1]).toEqual([true])
    const drive = strip().querySelector('.cockpit-pwr input[type="range"]') as HTMLInputElement
    fireEvent.change(drive, { target: { value: '0.8' } })
    await act(async () => {})
    expect(vi.mocked(api.setTxLevel)).toHaveBeenCalledTimes(1)
    fireEvent.click(within(strip()).getByRole('button', { name: /drop queue/i }))
    await act(async () => {})
    expect(vi.mocked(api.js8DropQueue)).toHaveBeenCalledTimes(1)
  })

  it('ATU tunes on a click and switches out from its menu, each its own call', async () => {
    await framed({}, { atu: true, atuSwitchOut: true })
    const atu = within(strip()).getByRole('button', { name: /^atu/i })
    fireEvent.click(atu)
    await act(async () => {})
    expect(vi.mocked(api.atuTune)).toHaveBeenCalledTimes(1)
    expect(vi.mocked(api.atuBypass)).not.toHaveBeenCalled()
    fireEvent.contextMenu(atu)
    await act(async () => {})
    const item = await screen.findByRole('menuitem')
    fireEvent.click(item)
    await act(async () => {})
    expect(vi.mocked(api.atuBypass)).toHaveBeenCalledTimes(1)
    expect(vi.mocked(api.atuTune)).toHaveBeenCalledTimes(1)
  })

  it('CQ sends one CQ where no repeat is set, and arms the repeat where one is', async () => {
    await framed()
    fireEvent.click(within(dock().querySelector('.kbd-keys') as HTMLElement).getByRole('button', { name: /^cq/i }))
    await act(async () => {})
    expect(vi.mocked(api.js8CallCq)).toHaveBeenCalledTimes(1)
    expect(vi.mocked(api.js8CqRepeat)).not.toHaveBeenCalled()
    cleanup()
    vi.mocked(api.js8CallCq).mockClear()
    await framed({ cqIntervalMin: 5 } as never)
    fireEvent.click(within(dock().querySelector('.kbd-keys') as HTMLElement).getByRole('button', { name: /^cq/i }))
    await act(async () => {})
    expect(vi.mocked(api.js8CqRepeat).mock.calls).toEqual([[true]])
    expect(vi.mocked(api.js8CallCq)).not.toHaveBeenCalled()
  })

  it('HB arms the heartbeat; an arm chip toggles its own switch', async () => {
    await framed()
    const keys = dock().querySelector('.kbd-keys') as HTMLElement
    fireEvent.click(within(keys).getByRole('button', { name: /^hb$/i }))
    await act(async () => {})
    expect(vi.mocked(api.js8Arm).mock.calls).toEqual([['hb', true]])
    fireEvent.click(keys.querySelector('.js8-autoreply') as HTMLElement)
    await act(async () => {})
    // AUTOREPLY is on in the fixture: the press turns it off.
    expect(vi.mocked(api.js8Arm).mock.calls[vi.mocked(api.js8Arm).mock.calls.length - 1]).toEqual(['autoreply', false])
  })
})

