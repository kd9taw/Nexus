// @vitest-environment jsdom
//
// RTTY IN ITS BOARD FRAME (RttyCockpit `framed`, the main window's screen). What moved, and that only the place moved:
//   · the sequencer's Auto, Run CQ and Answer stand in the strip's MODE cell, ALWAYS drawn, live exactly when the
//     cockpit drew them (Auto on, nothing running), and each calls the cockpit's own verb;
//   · the sequencer's Abort stands at the STATE cell's right edge, ALWAYS drawn and LIVE WHILE A SEQUENCE RUNS (a mounted,
//     disabled stop is the same loss as a missing one, so this is asserted enabled, not merely present), calling
//     rtty_auto_abort;
//   · the keys, Their call, the compose box, Send, the latch and Esc Stop are the dock's, the latch and Esc Stop in its
//     keep row, and the log form is the dock's log box;
//   · neither the strip's nor the dock's rows change with the sequencer, the latch or a keyer error (Stop TX stays the
//     fourth button of the strip's cluster in every state).
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, fireEvent, waitFor, cleanup, act, within } from '@testing-library/react'
import { RttyCockpit } from './RttyCockpit'
import * as api from '../api'
import type { AppSnapshot, RttyState } from '../types'
import { ShellSlotHost } from '../shell/shellSlots'
import { panelsWith } from './stop-line.testkit'
import { RTTY_PANEL_IDS, type RttyPanelId } from '../features/panelState'

vi.setConfig({ testTimeout: 15_000 })

globalThis.ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver

vi.mock('../api', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  getRttyState: vi.fn(),
  getLicensedBandPlan: vi.fn(async () => []),
  rttyArm: vi.fn(),
  rttyAutoArm: vi.fn(),
  rttySend: vi.fn(),
  rttySetLatched: vi.fn(),
  rttySetAuto: vi.fn(),
  rttyAutoCq: vi.fn(),
  rttyAutoAnswer: vi.fn(),
  rttyAutoAbort: vi.fn(),
  rttyType: vi.fn(),
  rttyStop: vi.fn(),
  rttyClear: vi.fn(),
  rttyAfcReset: vi.fn(),
  haltTx: vi.fn(async () => {}),
  setTune: vi.fn(),
  getSpectrumRow: vi.fn(async () => ({ row: [] })),
}))
vi.mock('../toast', () => ({ pushToast: vi.fn(), withErrorToast: vi.fn(async (action: () => Promise<unknown>) => action()) }))
vi.mock('./LogEntry', () => ({ LogEntry: () => <div data-testid="log-stub" /> }))
vi.mock('./RotorStrip', () => ({ RotorStrip: () => null }))
vi.mock('./Waterfall', () => ({ Waterfall: () => <div className="waterfall-wrap" /> }))
vi.mock('./panes/BoxBody', () => ({ BoxBody: () => <div data-testid="box-body-stub" /> }))

const mocked = <T,>(f: T) => f as unknown as ReturnType<typeof vi.fn>

const IDLE = {
  armed: true,
  afcHz: 0,
  afcLocked: false,
  text: '',
  charConf: [],
  baud: 45.45,
  shiftHz: 170,
  markHz: 2125,
  spaceHz: 2295,
  sending: false,
  latched: false,
  backend: 'afsk',
  keyerError: null,
  auto: false,
  seqState: 'idle',
  peer: null,
  peerExchange: [],
  heardCq: null,
} as unknown as RttyState

const STATES: Record<string, Partial<RttyState>> = {
  idle: {},
  'Auto on, idle, a CQ heard': { auto: true, heardCq: 'DL1XYZ' },
  // A CQ heard too: while a sequence runs the cockpit drew no Answer, so a heard CQ must not make it live.
  'a sequence running': { auto: true, seqState: 'answering', peer: 'DL1XYZ', peerExchange: [['RST', '599']], heardCq: 'K1ABC' } as Partial<RttyState>,
  'a sequence done': { auto: true, seqState: 'done', peer: 'DL1XYZ' } as Partial<RttyState>,
  'continuous TX latched': { latched: true, sending: true, txText: 'CQ CQ DE KD9TAW', txKeyed: 5 } as Partial<RttyState>,
  'a keyer error': { keyerError: 'The FSK keyline did not open' } as Partial<RttyState>,
}

const snap = {
  mycall: 'KD9TAW',
  radio: { dialMhz: 14.08, band: '20m', catOk: true, sideband: 'USB', transmitting: false, txEnabled: true, txAllowed: true, atu: null },
} as unknown as AppSnapshot

beforeEach(() => {
  mocked(api.getRttyState).mockReset().mockResolvedValue(IDLE)
  mocked(api.rttyAutoArm).mockReset().mockResolvedValue(IDLE)
  for (const f of [api.rttyAutoCq, api.rttyAutoAnswer, api.rttyAutoAbort]) mocked(f).mockReset().mockResolvedValue(IDLE)
})
afterEach(cleanup)

async function framed(state: Partial<RttyState> = {}, removed: RttyPanelId[] = []) {
  mocked(api.getRttyState).mockResolvedValue({ ...IDLE, ...state })
  mocked(api.rttyAutoArm).mockResolvedValue({ ...IDLE, ...state })
  // A verb answers with the state it found, so a click does not turn the fixture's Auto off under the next one.
  for (const f of [api.rttyAutoCq, api.rttyAutoAnswer, api.rttyAutoAbort]) mocked(f).mockResolvedValue({ ...IDLE, ...state })
  const r = render(
    <>
      <ShellSlotHost name="boardTools" className="board-tools-host" />
      <RttyCockpit snap={snap} active framed panels={panelsWith<RttyPanelId>(removed)} onSetTxEnabled={() => {}} />
    </>,
  )
  await waitFor(() => expect(api.getRttyState).toHaveBeenCalled())
  await act(async () => {
    await new Promise((res) => setTimeout(res, 0))
  })
  return r
}

const strip = () => document.querySelector<HTMLElement>('main.board-frame > .cockpit-txstrip')!
const dock = () => document.querySelector<HTMLElement>('main.board-frame > .cockpit-txdock')!
const shape = (el: HTMLElement) => [...el.children].map((c) => c.className)

describe('RTTY in its board frame', () => {
  it('stands in its frame: no pane region, the strip and the dock the frame children', async () => {
    await framed()
    expect(document.querySelector('main.board-frame[data-frame="rtty"]')).not.toBeNull()
    expect(document.querySelector('.cockpit-panes')).toBeNull()
    expect(strip()).not.toBeNull()
    expect(dock()).not.toBeNull()
    // The decoded text is the board's, in the canvas.
    expect(document.querySelector('.board-canvas [data-widget="rttyStream"] .rtty-stream')).not.toBeNull()
  })

  it('puts the sequencer in the strip: Auto, Run CQ and Answer in MODE, the status and Abort in STATE', async () => {
    await framed()
    const s = within(strip())
    expect(s.getByRole('button', { name: /^Auto( on)?$/ }).closest('.dstrip-mode')).not.toBeNull()
    expect(s.getByRole('button', { name: /^run cq$/i }).closest('.dstrip-mode')).not.toBeNull()
    expect(s.getByRole('button', { name: /^answer/i }).closest('.dstrip-mode')).not.toBeNull()
    expect(s.getByRole('button', { name: /^esc\s*abort$/i }).closest('.dstrip-state')).not.toBeNull()
    // Nothing of the sequencer is left anywhere else.
    expect(within(dock()).queryByRole('button', { name: /abort|run cq|^auto/i })).toBeNull()
    expect(document.querySelector('.board-canvas .rtty-stream')!.textContent).not.toMatch(/^Auto/)
  })

  it('keeps Run CQ and Answer live exactly where the cockpit drew them, on the same verbs', async () => {
    await framed()
    const cq = () => within(strip()).getByRole('button', { name: /^run cq$/i }) as HTMLButtonElement
    const answer = () => within(strip()).getByRole('button', { name: /^answer/i }) as HTMLButtonElement
    expect(cq().disabled, 'Auto off: the cockpit drew no Run CQ').toBe(true)
    expect(answer().disabled).toBe(true)
    cleanup()
    // A CQ heard with Auto OFF: the cockpit drew no Answer, so it stays dead (its handler would answer it).
    await framed({ heardCq: 'DL1XYZ' } as Partial<RttyState>)
    expect(answer().disabled, 'Auto off with a CQ heard: Answer must stay disabled').toBe(true)
    expect(cq().disabled).toBe(true)
    cleanup()
    await framed(STATES['Auto on, idle, a CQ heard'])
    expect(cq().disabled).toBe(false)
    expect(answer().disabled).toBe(false)
    fireEvent.click(cq())
    await waitFor(() => expect(api.rttyAutoCq).toHaveBeenCalledTimes(1))
    fireEvent.click(answer())
    await waitFor(() => expect(api.rttyAutoAnswer).toHaveBeenCalledWith('DL1XYZ'))
    cleanup()
    await framed(STATES['a sequence running'])
    expect(cq().disabled, 'a sequence running: the cockpit drew no Run CQ').toBe(true)
    expect(answer().disabled).toBe(true)
  })

  it('draws Abort always, LIVE while a sequence runs, and it aborts', async () => {
    const abort = () => within(strip()).getByRole('button', { name: /^esc\s*abort$/i }) as HTMLButtonElement
    await framed()
    expect(abort().disabled, 'idle: nothing to abort').toBe(true)
    cleanup()
    for (const name of ['a sequence running', 'a sequence done']) {
      await framed(STATES[name])
      expect(abort().disabled, `${name}: Abort must be live`).toBe(false)
      expect(abort().getAttribute('data-stop-control')).toBe('sequencer-abort')
      fireEvent.click(abort())
      await waitFor(() => expect(api.rttyAutoAbort).toHaveBeenCalled())
      mocked(api.rttyAutoAbort).mockClear()
      cleanup()
    }
  })

  it('keeps the keys, Their call, compose, Send, the latch and Esc Stop in the dock, the latch and Esc Stop in its keep row', async () => {
    await framed()
    const d = within(dock())
    expect(d.getAllByRole('button').filter((b) => b.closest('[data-rtty-macro]')).length).toBeGreaterThanOrEqual(8)
    expect(d.getByRole('textbox', { name: /call/i })).not.toBeNull()
    const keep = dock().querySelector<HTMLElement>(':scope > .cockpit-txdock-keep')!
    expect(within(keep).getByRole('button', { name: /^esc\s*stop$/i })).not.toBeNull()
    expect(within(keep).getByRole('button', { name: /continuous|on air/i })).not.toBeNull()
    expect(within(keep).getByRole('button', { name: /^send$/i })).not.toBeNull()
    expect(dock().querySelector('.kbd-log [data-testid="log-stub"]'), 'the log form is the dock’s').not.toBeNull()
  })

  it('changes no row of the strip or the dock with the sequencer, the latch or a keyer error; Stop TX stays fourth', async () => {
    let first: { strip: string[]; dock: string[]; arm: string[] } | null = null
    for (const [name, state] of Object.entries(STATES)) {
      await framed(state)
      const now = {
        strip: shape(strip()),
        dock: shape(dock()),
        arm: [...strip().querySelectorAll<HTMLButtonElement>('.op-controls > button')].map((b) => b.className.split(' ')[1]),
      }
      expect(now.arm, name).toEqual(['monitor', 'tune', 'atu', 'stop'])
      if (!first) first = now
      else expect(now, `${name} changed the rows`).toEqual(first)
      cleanup()
    }
  })

  it('shows its ⊞ Panels in the shell row and hides a pane from the board', async () => {
    await framed({}, ['stream'])
    expect(document.querySelector('.board-tools-host')!.textContent).toMatch(/panels/i)
    expect(document.querySelector('[data-widget="rttyStream"]')).toBeNull()
  })

  it('keeps the sequencer\u2019s Abort live and outside the board under every hide while a sequence runs', async () => {
    const hides: RttyPanelId[][] = [[], ...RTTY_PANEL_IDS.map((id) => [id]), [...RTTY_PANEL_IDS]]
    for (const removed of hides) {
      await framed(STATES['a sequence running'], removed)
      const abort = within(strip()).getByRole('button', { name: /^esc\s*abort$/i }) as HTMLButtonElement
      expect(abort.disabled, `Abort with ${removed.join('+') || 'nothing'} hidden`).toBe(false)
      expect(abort.closest('.board-canvas, .board-head, .pane-frame'), 'Abort stands in a pane').toBeNull()
      cleanup()
    }
  })
})

