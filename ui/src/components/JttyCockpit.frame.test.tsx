// @vitest-environment jsdom
//
// JTTY IN ITS BOARD FRAME (JttyCockpit `framed`, the main window's screen). What moved, and that only the place moved:
// Rx, Tx and F Tol to the radio line; WSJT-X's two panes to the board; the committed text and frame count to the strip's
// GOING OUT, the transmitter's reason and the hint to its NOTE; the Call box, serial, style and Edit keys to the keys'
// fixed controls; Live beside Esc Stop at the send line's right end (the keep row); the log form to the dock's log box.
// Neither the strip's rows nor the dock's change with Live or a refusal, and Stop TX stays the fourth button.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, cleanup, act, within } from '@testing-library/react'
import { JttyCockpit } from './JttyCockpit'
import type { AppSnapshot, JttyState } from '../types'
import { ShellSlotHost } from '../shell/shellSlots'
import { panelsWith } from './stop-line.testkit'
import type { JttyPanelId } from '../features/panelState'

vi.setConfig({ testTimeout: 15_000 })

globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver

const BASE = { armed: true, rxHz: 1500, ftolHz: 20, lowHz: 200, highHz: 3000, lines: [], heard: [], notice: null } as unknown as JttyState
const state: { current: JttyState } = { current: BASE }

vi.mock('../api', async (importOriginal) => {
  const real = await importOriginal<Record<string, unknown>>()
  const answer = vi.fn(async () => state.current)
  const out: Record<string, unknown> = { ...real, getLicensedBandPlan: vi.fn(async () => []), haltTx: vi.fn(async () => ({})), getCallStats: vi.fn(async () => null) }
  for (const k of Object.keys(real)) if (/^(getJtty|jtty)/.test(k)) out[k] = answer
  return out
})
vi.mock('../toast', () => ({ pushToast: vi.fn(), withErrorToast: vi.fn(async (action: () => Promise<unknown>) => action()) }))
vi.mock('./LogEntry', () => ({ LogEntry: () => <div data-testid="log-stub" /> }))
vi.mock('./Waterfall', () => ({ Waterfall: () => <div className="waterfall-wrap" /> }))

afterEach(cleanup)

const snap = {
  mycall: 'KD9TAW',
  radio: { dialMhz: 14.078, band: '20m', catOk: true, sideband: 'USB', transmitting: false, txEnabled: true, txAllowed: true, atu: null },
} as unknown as AppSnapshot

async function framed(over: Partial<JttyState> = {}, removed: JttyPanelId[] = []) {
  state.current = { ...BASE, ...over } as JttyState
  const r = render(
    <>
      <ShellSlotHost name="boardTools" className="board-tools-host" />
      <JttyCockpit snap={snap} active framed panels={panelsWith<JttyPanelId>(removed)} onSetTxEnabled={() => {}} />
    </>,
  )
  await act(async () => {
    await new Promise((res) => setTimeout(res, 0))
  })
  return r
}

const strip = () => document.querySelector<HTMLElement>('main.board-frame[data-frame="jtty"] > .cockpit-txstrip')!
const dock = () => document.querySelector<HTMLElement>('main.board-frame[data-frame="jtty"] > .cockpit-txdock')!
const shape = (el: HTMLElement) => [...el.children].map((c) => c.className)

describe('JTTY in its board frame', () => {
  it('stands in its frame: both panes on the board, Rx/Tx/F Tol in the radio line', async () => {
    await framed()
    expect(document.querySelector('.cockpit-panes')).toBeNull()
    expect(document.querySelector('.board-canvas [data-widget="jttyAll"]')).not.toBeNull()
    expect(document.querySelector('.board-canvas [data-widget="jttyQso"]')).not.toBeNull()
    expect(document.querySelector('.board-head .digital-line .jtty-rx-controls')).not.toBeNull()
  })

  it('keeps Live and Esc Stop at the send line’s right end, in the keep row, with Send and the F-keys in the dock', async () => {
    await framed()
    const keep = dock().querySelector<HTMLElement>(':scope > .cockpit-txdock-keep')!
    expect(within(keep).getByRole('button', { name: /esc\s*stop/i })).not.toBeNull()
    expect(keep.querySelector('.jtty-live')).not.toBeNull()
    expect(keep.querySelector('.cw-send-btn')).not.toBeNull()
    expect(dock().querySelectorAll('.kbd-keys .cw-macro').length).toBe(8)
    expect(dock().querySelector('.kbd-log [data-testid="log-stub"]')).not.toBeNull()
  })

  it('stands the call, the serial, the message style and Edit keys in the send line, in the open, before the compose box', async () => {
    await framed()
    const line = dock().querySelector<HTMLElement>(':scope > .cockpit-txdock-keep > .kbd-fixed-line')!
    expect(line, 'the fixed controls are in the send line, not cut off in the keys’ last columns').not.toBeNull()
    for (const sel of ['.rtty-hiscall', '.jtty-serial-input', '.jtty-style select', '.jtty-fkeys-edit']) expect(line.querySelector(sel), sel).not.toBeNull()
    expect(dock().querySelector('.kbd-set-btn'), 'nothing of JTTY’s is behind Set').toBeNull()
    expect(line.compareDocumentPosition(dock().querySelector('.cw-send-btn')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('says the hint in the strip, and the transmitter’s reason over it', async () => {
    await framed()
    expect(strip().querySelector('.dstrip-note .jtty-hint')).not.toBeNull()
    cleanup()
    await framed({ tx: { refusal: 'TX is off', txHz: 1500, serial: 1 } } as unknown as Partial<JttyState>)
    expect(strip().querySelector('.dstrip-note .jtty-dock-reason')!.textContent).toBe('TX is off')
  })

  it('changes no row of the strip or the dock with Live or a refusal; Stop TX stays fourth', async () => {
    let first: { strip: string[]; dock: string[] } | null = null
    for (const over of [{}, { tx: { live: true, txHz: 1500, serial: 1 } }, { tx: { refusal: 'no', txHz: 1500, serial: 1 } }] as unknown as Partial<JttyState>[]) {
      await framed(over)
      const arm = [...strip().querySelectorAll<HTMLButtonElement>('.op-controls > button')].map((b) => b.className.split(' ')[1])
      expect(arm).toEqual(['monitor', 'tune', 'atu', 'stop'])
      const now = { strip: shape(strip()), dock: shape(dock()) }
      if (!first) first = now
      else expect(now).toEqual(first)
      cleanup()
    }
  })
})
