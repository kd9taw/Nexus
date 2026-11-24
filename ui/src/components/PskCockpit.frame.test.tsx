// @vitest-environment jsdom
//
// PSK IN ITS BOARD FRAME (PskCockpit `framed`, the main window's screen): RTTY's frame without the sequencer. What moved,
// and that only the place moved: the sub-mode and its Rev to the radio line; the drive hint and the keyer error to the
// strip's NOTE cell; the keys, Their call, compose, Send, the latch and Esc Stop to the dock (the latch and Esc Stop in
// its keep row), the log form to the dock's log box. Neither the strip's rows nor the dock's change with the latch or a
// keyer error, and Stop TX stays the fourth button of the strip's cluster.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, cleanup, act, within } from '@testing-library/react'
import { PskCockpit } from './PskCockpit'
import type { AppSnapshot, PskState } from '../types'
import { ShellSlotHost } from '../shell/shellSlots'
import { panelsWith } from './stop-line.testkit'
import type { PskPanelId } from '../features/panelState'

vi.setConfig({ testTimeout: 15_000 })

globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver

const IDLE: PskState = { armed: true, afcHz: 0, signal: false, centerHz: 1000, text: '', charConf: [], sending: false, latched: false, keyerError: null } as PskState
const state: { current: PskState } = { current: IDLE }

vi.mock('../api', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  getPskState: vi.fn(async () => state.current),
  getLicensedBandPlan: vi.fn(async () => []),
  pskArm: vi.fn(async () => state.current),
  pskAutoArm: vi.fn(async () => state.current),
  pskClear: vi.fn(async () => state.current),
  pskAfcReset: vi.fn(async () => state.current),
  pskNet: vi.fn(async () => state.current),
  pskSend: vi.fn(async () => state.current),
  pskSetLatched: vi.fn(async () => state.current),
  pskSetMode: vi.fn(async () => state.current),
  pskType: vi.fn(async () => state.current),
  pskStop: vi.fn(async () => state.current),
  haltTx: vi.fn(async () => ({})),
  getCallStats: vi.fn(async () => null),
}))
vi.mock('../toast', () => ({ pushToast: vi.fn(), withErrorToast: vi.fn(async (action: () => Promise<unknown>) => action()) }))
vi.mock('./LogEntry', () => ({ LogEntry: () => <div data-testid="log-stub" /> }))
vi.mock('./RotorStrip', () => ({ RotorStrip: () => null }))
vi.mock('./Waterfall', () => ({ Waterfall: () => <div className="waterfall-wrap" /> }))

afterEach(cleanup)

const snap = {
  mycall: 'KD9TAW',
  radio: { dialMhz: 14.07, band: '20m', catOk: true, sideband: 'USB', transmitting: false, txEnabled: true, txAllowed: true, atu: null },
} as unknown as AppSnapshot

async function framed(over: Partial<PskState> = {}, removed: PskPanelId[] = []) {
  state.current = { ...IDLE, ...over }
  const r = render(
    <>
      <ShellSlotHost name="boardTools" className="board-tools-host" />
      <PskCockpit snap={snap} active framed panels={panelsWith<PskPanelId>(removed)} onSetTxEnabled={() => {}} />
    </>,
  )
  await act(async () => {
    await new Promise((res) => setTimeout(res, 0))
  })
  return r
}

const strip = () => document.querySelector<HTMLElement>('main.board-frame[data-frame="psk"] > .cockpit-txstrip')!
const dock = () => document.querySelector<HTMLElement>('main.board-frame[data-frame="psk"] > .cockpit-txdock')!
const shape = (el: HTMLElement) => [...el.children].map((c) => c.className)

describe('PSK in its board frame', () => {
  it('stands in its frame, the decoded text on the board, the sub-mode in the radio line', async () => {
    await framed()
    expect(document.querySelector('.cockpit-panes')).toBeNull()
    expect(document.querySelector('.board-canvas [data-widget="pskStream"] .psk-stream')).not.toBeNull()
    expect(document.querySelector('.board-head .digital-line .cw-mode-badge')).not.toBeNull()
  })

  it('says the drive hint in the strip, and a keyer error over it', async () => {
    await framed()
    expect(strip().querySelector('.dstrip-note .psk-drive-hint')).not.toBeNull()
    cleanup()
    await framed({ keyerError: 'The keyline did not open' })
    expect(within(strip()).getByRole('alert').textContent).toMatch(/keyline/)
    expect(strip().querySelector('.dstrip-note .psk-drive-hint')).toBeNull()
  })

  it('keeps the keys, Their call, compose, Send, the latch and Esc Stop in the dock, the stops in its keep row', async () => {
    await framed()
    const keep = dock().querySelector<HTMLElement>(':scope > .cockpit-txdock-keep')!
    expect(within(keep).getByRole('button', { name: /^esc\s*stop$/i })).not.toBeNull()
    expect(within(keep).getByRole('button', { name: /continuous|on air/i })).not.toBeNull()
    expect(within(keep).getByRole('button', { name: /^send$/i })).not.toBeNull()
    expect(dock().querySelectorAll('[data-psk-macro]').length).toBeGreaterThanOrEqual(8)
    expect(dock().querySelector('.kbd-log [data-testid="log-stub"]')).not.toBeNull()
  })

  it('changes no row of the strip or the dock with the latch or a keyer error; Stop TX stays fourth', async () => {
    let first: { strip: string[]; dock: string[] } | null = null
    for (const over of [{}, { latched: true, sending: true }, { keyerError: 'x' }] as Partial<PskState>[]) {
      await framed(over)
      const arm = [...strip().querySelectorAll<HTMLButtonElement>('.op-controls > button')].map((b) => b.className.split(' ')[1])
      expect(arm).toEqual(['monitor', 'tune', 'atu', 'stop'])
      const now = { strip: shape(strip()), dock: shape(dock()) }
      if (!first) first = now
      else expect(now).toEqual(first)
      cleanup()
    }
  })

  it('shows its ⊞ Panels in the shell row and hides a pane from the board', async () => {
    await framed({}, ['stream'])
    expect(document.querySelector('.board-tools-host')!.textContent).toMatch(/panels/i)
    expect(document.querySelector('[data-widget="pskStream"]')).toBeNull()
  })
})
