// @vitest-environment jsdom
//
// THE STOP LINE, COMPUTED, ON FT'S GUIDED BOARD (features/widgets/ft/guided). The rule, what a case's stop controls
// may be and what the sweeps do not prove are in the header of stop-line.test.tsx; Operate's census is in CLAUDE.md
// (Stop TX in the TX strip → halt_tx, Tune, and Esc, keyboard-only and census-only).
//
// The Guided board is drawn as it is (a factory board): this window's panel record takes nothing off it, and a widget
// leaves it only on a board of the operator's own made from it. So the sweep hides each of FT's vocabulary ids both
// ways: in the window's record, and, where the id is a widget the Guided board holds, on an own copy of the board with
// that widget taken off; singly, and all at once. With a contact in progress and two stations calling (so the card,
// its End contact and Calling you's Answer buttons are all drawn), Stop TX and Tune must still be on screen by their
// accessible names, outside every part of the board, and no more disabled than on the board as it ships.
//
// END CONTACT IS NOT A STOP CONTROL (`clear_dx_call`: nothing more goes to that station; whether it cuts an over on
// the air was not established), so it is on no list here and goes away with the card. The sweep proves it is NOT
// what holds the line up: with the card hidden it is gone and the stops are still all there.
import { TestRunner, afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render, screen } from '@testing-library/react'

vi.mock('../api', async (importOriginal) =>
  (await import('./stop-line.api.testkit')).stopLineApi(await importOriginal<Record<string, unknown>>()),
)
vi.mock('../toast', () => ({
  pushToast: vi.fn(),
  withErrorToast: vi.fn(async (action: () => Promise<unknown>) => action()),
}))
vi.mock('./Waterfall', () => ({ Waterfall: () => <div className="waterfall-wrap" /> }))
vi.mock('./SpotDialog', () => ({ SpotDialog: () => null }))
vi.mock('./panes/BoxBody', () => ({ BoxBody: () => <div data-testid="box-body-stub" /> }))

import { OperateCockpit } from './OperateCockpit'
import { panelsWith } from './stop-line.testkit'
import { EVERYTHING_GOES, resetBoards } from './ownBoard.testkit'
import { FULL_FEEDS, FULL_FT, FULL_LENT, resetWidgetStores } from '../features/widgets/widgets.testkit'
import type { FtSlices } from '../features/selfFed/ft'
import { GUIDED_PANEL_IDS, OPERATE_PANEL_IDS, OPERATE_PANELS, type OperatePanelId } from '../features/panelState'
import { FT_GUIDED_BOARD } from '../features/widgets/ft/ftBoards'
import { changeBoardLibrary, showBoard } from '../features/widgets/boardHost'
import { copyOf, replaceBoard } from '../features/boards/boardLibrary'
import { removeWidget } from '../features/boards/boardEdit'
import { widgetsOf } from '../features/boards/boardSchema'
import { factoryBoards } from '../features/widgets/factoryBoards'
import { t } from '../i18n'
import type { AppSnapshot, Station } from '../types'

vi.setConfig({ testTimeout: 120_000 })

/** Operate's census controls a sweep can find: Stop TX and Tune (Esc is keyboard-only). End contact is not one. */
const STOPS: Array<[string, RegExp]> = [
  ['Stop TX', /^stop tx$/i],
  ['Tune', /^tune$|^tuning…$/i],
]
/** NOT stop controls on this screen (Operate's ruling: TX Off lets an over in flight finish), but the operator's picks
 *  for the slimmed Guided board keep them in the strip whatever the board holds: the TX-enable latch and Call CQ. The
 *  sweep reads them as it reads the stops, without making them part of the line. */
const STRIP_KEEPS: Array<[string, RegExp]> = [
  ['TX On/Off', /^tx (on|off)$/i],
  ['Call CQ', new RegExp(`^${t('operate.strip.callCq.label')}$`, 'i')],
]
/** Every part of a board: a stop control inside any of them could go with a widget. */
const BOARD_PARTS = '.board-head, .board-canvas, .board-cell, .board-widget, .board-pane'

const st = (call: string, o: Partial<Station> = {}): Station =>
  ({ call, grid: 'JO62', snr: -10, lastHeardSlot: 0, heardCount: 2, presence: 'active', worked: false, country: 'Germany', calling: null, cqDir: null, freqHz: 1200, ...o }) as Station

/** A contact in progress with DL1XYZ (step 1), two stations calling the operator, one free station to call. */
const FT: FtSlices = {
  ...FULL_FT,
  roster: { ...FULL_FT.roster, slot: 0, workingCall: 'DL1XYZ', stations: [st('DL1XYZ'), st('K1ABC', { calling: 'KD9TAW' }), st('K2ABC', { calling: 'KD9TAW' }), st('F5XYZ'), st('OK1BUSY', { calling: 'G4ABC' })] },
  decodes: { ...FULL_FT.decodes, myCall: 'KD9TAW', decodes: [] },
  qso: { state: 'AwaitReport', dxcall: 'DL1XYZ', rxReport: null, running: false, cqRunning: false, txCount: 2, txNow: 'DL1XYZ KD9TAW EN61' },
  radio: { ...FULL_FT.radio, txEnabled: true, txAllowed: true },
}

const radio = {
  dialMhz: 14.074, band: '20m', catOk: true, sideband: 'USB', rigMode: 'USB', slot: 0, source: 'native', sourceLabel: 'Native',
  nextSlotMs: 5000, rxOffsetHz: 1500, txOffsetHz: 1500, txLevel: 0.5, txEven: true, txCycleAuto: true, txEnabled: true,
  txAllowed: true, transmitting: false, tuning: false, atu: true, decodeDepth: 2,
}
const snap = {
  mycall: 'KD9TAW', mygrid: 'EN61', stations: FT.roster.stations, recentDecodes: [], conversations: [], highlights: [], harqRescues: 0, clearTick: 0,
  qso: FT.qso, link: { tier: 'FT8', periodSecs: 15 }, radio,
} as unknown as AppSnapshot

/** The props App gives the cockpit in its board frame (the TX-enable latch included: `onSetTxEnabled`). */
const handlers = {
  onSourceChange: () => {}, onSetTxLevel: () => {}, onSelect: () => {}, onLayoutMode: () => {}, onSetTxEnabled: () => {}, onHaltTx: () => {},
  onSetTune: () => {}, onSetTxEven: () => {}, onSetTxCycleAuto: () => {}, onTune: () => {}, onLog: () => {}, onOverrideTx: () => {},
  onCall: () => {}, onFreetext: () => {}, onResend: () => {}, onSetHoldTxFreq: () => {}, onSetMode: () => {}, onTierChange: () => {},
  onSetFrequency: () => {},
}

beforeEach(() => {
  resetBoards()
  globalThis.ResizeObserver = class {
    observe() {}
    disconnect() {}
    unobserve() {}
  } as unknown as typeof ResizeObserver
  HTMLCanvasElement.prototype.getContext = (() => null) as unknown as HTMLCanvasElement['getContext']
  resetWidgetStores(FULL_LENT, FULL_FEEDS, FT)
})
afterEach(() => {
  cleanup()
  resetWidgetStores(null)
  resetBoards()
})

const ON_BOARD = new Set(widgetsOf(FT_GUIDED_BOARD))

/** Show the Guided board, or, where `hide` names a widget it holds, an own copy of it with those widgets taken off. */
function showGuidedWithout(hide: readonly string[]): void {
  const off = hide.filter((w) => ON_BOARD.has(w))
  if (off.length === 0) return showBoard('ft', FT_GUIDED_BOARD.id)
  const saved = changeBoardLibrary((l) => {
    const made = copyOf(l, 'ft', FT_GUIDED_BOARD, 'Mine', factoryBoards('ft'))
    if (!made.ok) throw new Error(made.reason)
    const less = off.reduce((b, k) => {
      const res = removeWidget(b, k, { catalog: EVERYTHING_GOES, home: 'ft' })
      if (!res.ok) throw new Error(`${k}: ${res.reason}`)
      return res.board
    }, made.board)
    const out = replaceBoard(made.library, 'ft', less)
    if (!out.ok) throw new Error(out.reason)
    return out.library
  })
  if (!saved) throw new Error('the copy was not saved')
  showBoard('ft', 'mine')
}

async function mount(hide: readonly OperatePanelId[]) {
  showGuidedWithout(hide)
  const panels = panelsWith<OperatePanelId>([...(OPERATE_PANELS.defaultRemoved ?? []).filter((id) => !(GUIDED_PANEL_IDS as readonly string[]).includes(id)), ...hide])
  render(<OperateCockpit snap={snap} theme="dark" tier="FT8" bandPlan={[]} roster={<div />} needByCall={new Map()} selectedCall={null} layoutMode="roster" panels={panels} active framed {...handlers} />)
  // A run whose time is up ends here, before it can clean up the next test's screen (stop-line.testkit.tsx `settle`).
  const signal = TestRunner.getCurrentTest()?.context.signal
  for (let i = 0; i < 4; i++) await act(async () => {})
  signal?.throwIfAborted()
}

/** Each stop control by label: whether any is on screen and enabled, and where each stands. */
function readStops(where: string, list: Array<[string, RegExp]> = STOPS): Map<string, boolean> {
  const out = new Map<string, boolean>()
  for (const [label, name] of list) {
    const found = screen.queryAllByRole('button', { name }) as HTMLButtonElement[]
    expect(found.length, `${where}: "${label}" is not on screen`).toBeGreaterThan(0)
    for (const b of found) expect(b.closest(BOARD_PARTS), `${where}: "${label}" stands inside a part of the board`).toBeNull()
    out.set(label, found.some((b) => !b.disabled))
  }
  return out
}

describe('THE STOP LINE ON FT’S GUIDED BOARD', () => {
  it('the sweep reads the real board: the Guided widgets are drawn, with a contact in progress and two callers', async () => {
    await mount([])
    expect(document.querySelector('main.board-frame[data-frame="ft"] .gd-contact[data-state="contact"]'), 'no contact card in progress').not.toBeNull()
    expect(document.querySelectorAll('.gd-caller')).toHaveLength(2)
    expect(screen.getByRole('button', { name: t('guided.endContact.label') })).toBeTruthy()
    // End contact is NOT a stop control: no stop-control name matches it.
    for (const [, name] of STOPS) expect(name.test(t('guided.endContact.label'))).toBe(false)
    // …and the stops stand in the frame's own strip.
    const frame = document.querySelector('main.board-frame[data-frame="ft"]')!
    expect(frame.querySelector('.op-btn.stop')!.closest('.cockpit-ftstrip, .cockpit-txstrip')!.parentElement).toBe(frame)
  })

  it('every vocabulary id hidden singly and all at once: Stop TX and Tune still there, outside the board, no more disabled', async () => {
    await mount([])
    const base = readStops('the Guided board as it ships')
    const baseKeeps = readStops('the Guided board as it ships', STRIP_KEEPS)
    cleanup()
    const runs: OperatePanelId[][] = [...OPERATE_PANEL_IDS.map((id) => [id]), [...OPERATE_PANEL_IDS]]
    for (const hide of runs) {
      resetBoards()
      resetWidgetStores(FULL_LENT, FULL_FEEDS, FT)
      await mount(hide)
      const where = hide.length > 1 ? 'every id hidden' : `"${hide[0]}" hidden`
      const now = readStops(where)
      for (const [label, enabled] of base) if (enabled) expect(now.get(label), `${where}: "${label}" became disabled`).toBe(true)
      const keeps = readStops(where, STRIP_KEEPS)
      for (const [label, enabled] of baseKeeps) if (enabled) expect(keeps.get(label), `${where}: "${label}" became disabled`).toBe(true)
      cleanup()
    }
  })

  it('with the card taken off, End contact goes with it and the stop line still holds', async () => {
    await mount(['guidedContact'])
    expect(document.querySelector('.gd-contact')).toBeNull()
    expect(screen.queryByRole('button', { name: t('guided.endContact.label') })).toBeNull()
    readStops('the card hidden')
  })
})
