// @vitest-environment jsdom
//
// THE GUIDED BOARD, SLIMMED (the operator's picks, 2026-12-16), ON THE GUIDED BOARD ONLY:
//   1. Hold Tx, S&P and the free text box with Send stand behind the dock's Tx messages key, with Tx1 to Tx6; opened,
//      each is the strip's own control with the strip's handler.
//   2. The strip draws no RX line (its state cell: the contact card says it in words), and the TX meters show only while
//      on the air (no hint before the first over, no held readings between overs).
//   3. ATU is in ⋯ Radio's drawer, not the strip, with the strip's handler; the radio line shows one band picker.
// Stop TX, Tune, TX On/Off and Call CQ stay in the strip on every board. Roster and Classic are the controls here, each
// asserted as it was: every control in the strip, no Tx messages key; their own structure suites run untouched.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, within } from '@testing-library/react'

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

import * as api from '../api'
import { OperateCockpit } from './OperateCockpit'
import { panelsWith } from './stop-line.testkit'
import { ShellSlotHost } from '../shell/shellSlots'
import { FULL_FEEDS, FULL_FT, FULL_LENT, resetWidgetStores } from '../features/widgets/widgets.testkit'
import { t } from '../i18n'
import type { AppSnapshot } from '../types'
import { OPERATE_PANELS, type OperatePanelId } from '../features/panelState'
import { __resetBoardHostForTests, showBoard } from '../features/widgets/boardHost'
import { FT_GUIDED_BOARD } from '../features/widgets/ft/ftBoards'
import { __resetDurableForTest } from '../features/durableStore'

vi.setConfig({ testTimeout: 30_000 })

beforeEach(() => {
  localStorage.clear()
  __resetDurableForTest()
  __resetBoardHostForTests()
  globalThis.ResizeObserver = class {
    observe() {}
    disconnect() {}
    unobserve() {}
  } as unknown as typeof ResizeObserver
  HTMLCanvasElement.prototype.getContext = (() => null) as unknown as HTMLCanvasElement['getContext']
  resetWidgetStores(FULL_LENT, FULL_FEEDS, { ...FULL_FT, radio: { ...FULL_FT.radio, atu: true } })
  vi.clearAllMocks()
})
afterEach(() => {
  cleanup()
  resetWidgetStores(null)
})

const radio = {
  dialMhz: 14.074, band: '20m', catOk: true, sideband: 'USB', rigMode: 'USB', slot: 0, source: 'native', sourceLabel: 'Native',
  nextSlotMs: 5000, rxOffsetHz: 1500, txOffsetHz: 1500, txLevel: 0.5, txEven: true, txCycleAuto: true, txEnabled: true,
  txAllowed: true, transmitting: false, tuning: false, atu: true, holdTxFreq: false, decodeDepth: 2,
}
const snapOf = (transmitting: boolean) =>
  ({
    mycall: 'KD9TAW', mygrid: 'EN61', stations: [], recentDecodes: [], conversations: [], highlights: [], harqRescues: 0, clearTick: 0,
    qso: null, link: { tier: 'FT8', periodSecs: 15 }, radio: { ...radio, transmitting },
  }) as unknown as AppSnapshot

type Board = 'guided' | 'roster' | 'classic'
async function ft(board: Board, o: { transmitting?: boolean } = {}) {
  if (board === 'guided') showBoard('ft', FT_GUIDED_BOARD.id)
  const h = {
    onSourceChange: vi.fn(), onSetTxLevel: vi.fn(), onSelect: vi.fn(), onSetTxEnabled: vi.fn(), onHaltTx: vi.fn(),
    onSetTune: vi.fn(), onSetTxEven: vi.fn(), onSetTxCycleAuto: vi.fn(), onTune: vi.fn(), onLog: vi.fn(), onOverrideTx: vi.fn(),
    onCall: vi.fn(), onFreetext: vi.fn(), onResend: vi.fn(), onSetHoldTxFreq: vi.fn(), onSetMode: vi.fn(), onTierChange: vi.fn(),
    onSetFrequency: vi.fn(),
  }
  render(
    <>
      <ShellSlotHost name="boardTools" className="shell-group board-tools" />
      <OperateCockpit
        snap={snapOf(o.transmitting ?? false)}
        theme="dark"
        tier="FT8"
        bandPlan={[]}
        roster={<div data-testid="stations-roster" />}
        needByCall={new Map()}
        selectedCall={null}
        layoutMode={board === 'classic' ? 'classic' : 'roster'}
        onLayoutMode={() => {}}
        panels={panelsWith<OperatePanelId>([...(OPERATE_PANELS.defaultRemoved ?? [])])}
        active
        framed
        {...h}
      />
    </>,
  )
  for (let i = 0; i < 3; i++) await act(async () => {})
  return h
}

const strip = () => document.querySelector<HTMLElement>('section.cockpit-ftstrip')!
const dock = () => document.querySelector<HTMLElement>('section.ft-dock')!
const button = (name: RegExp | string, root: HTMLElement = document.body) => within(root).queryAllByRole('button', { name: typeof name === 'string' ? new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\▴]/g, '\\$&')}$`, 'i') : name })
const KEY = t('guided.dock.tx.label')
const HOLD = t('operate.strip.holdTx.label')
const SANDP = t('operate.strip.sandp.label')
const SEND = t('operate.strip.send.label')
const FREE = t('operate.strip.freetext.aria')
const freeBox = (root: HTMLElement = document.body) => within(root).queryAllByRole('textbox', { name: FREE })

describe('1. Hold Tx, S&P and the free text with Send behind the Tx messages key, on the Guided board', () => {
  it('absent until the key is opened; then present in the dock, not the strip, once each', async () => {
    await ft('guided')
    expect(button(HOLD)).toHaveLength(0)
    expect(button(SANDP)).toHaveLength(0)
    expect(button(SEND)).toHaveLength(0)
    expect(freeBox()).toHaveLength(0)
    await act(async () => void fireEvent.click(button(KEY)[0]))
    expect(button(HOLD, dock())).toHaveLength(1)
    expect(button(SANDP, dock())).toHaveLength(1)
    expect(button(SEND, dock())).toHaveLength(1)
    expect(freeBox(dock())).toHaveLength(1)
    expect(button(HOLD, strip()).length + button(SANDP, strip()).length + freeBox(strip()).length).toBe(0)
    // Closed again: gone, and what was typed is kept for the next open.
    fireEvent.change(freeBox(dock())[0], { target: { value: 'tnx' } })
    await act(async () => void fireEvent.click(button(KEY)[0]))
    expect(freeBox()).toHaveLength(0)
    await act(async () => void fireEvent.click(button(KEY)[0]))
    expect((freeBox(dock())[0] as HTMLInputElement).value).toBe('TNX')
  })

  it('opened, each is wired as the strip’s own is on Roster (the control): the same handler, the same arguments', async () => {
    const press = async (board: Board) => {
      const h = await ft(board)
      if (board === 'guided') await act(async () => void fireEvent.click(button(KEY)[0]))
      await act(async () => void fireEvent.click(button(HOLD)[0]))
      await act(async () => void fireEvent.click(button(SANDP)[0]))
      fireEvent.change(freeBox()[0], { target: { value: 'tu 73' } })
      await act(async () => void fireEvent.click(button(SEND)[0]))
      const out = {
        hold: h.onSetHoldTxFreq.mock.calls,
        sandp: vi.mocked(api.startSearchAndPounce).mock.calls.length,
        free: h.onFreetext.mock.calls,
        freeAfter: (freeBox()[0] as HTMLInputElement).value,
      }
      cleanup()
      vi.clearAllMocks()
      __resetBoardHostForTests()
      return out
    }
    const roster = await press('roster')
    expect(roster).toEqual({ hold: [[true]], sandp: 1, free: [['TU 73']], freeAfter: '' })
    expect(await press('guided')).toEqual(roster)
  })

  it.each(['roster', 'classic'] as const)('on %s (control) Hold Tx and S&P stand in the strip, the free text box too, and there is no Tx messages key', async (board) => {
    await ft(board)
    expect(button(HOLD, strip())).toHaveLength(1)
    expect(button(SANDP, strip())).toHaveLength(1)
    expect(freeBox(strip())).toHaveLength(1)
    expect(button(KEY)).toHaveLength(0)
  })
})

describe('2. no RX line, and the meters only on the air, on the Guided board', () => {
  it('idle: no state cell in the strip, and no meters in the meters’ cell (no hint before the first over)', async () => {
    await ft('guided')
    expect(strip().querySelector('[data-cell="state"]')).toBeNull()
    expect(document.querySelector('.txmeters-open')).toBeNull()
    // The cell keeps its place, so a key-down moves nothing.
    expect(document.querySelector('.cq-telemetry')).not.toBeNull()
  })

  it('on the air: the meters appear in that cell', async () => {
    await ft('guided', { transmitting: true })
    expect(document.querySelector('.cq-telemetry .txmeters-open')).not.toBeNull()
  })

  it.each(['roster', 'classic'] as const)('on %s (control) the state cell and the idle meters are drawn as ever', async (board) => {
    await ft(board)
    expect(strip().querySelector('[data-cell="state"]')).not.toBeNull()
    expect(document.querySelector('.cq-telemetry .txmeters-open')).not.toBeNull()
  })
})

describe('3. ATU in ⋯ Radio, and one band picker, on the Guided board', () => {
  const atu = (root: HTMLElement = document.body) => button(/^ATU( ON)?$/, root)
  it('ATU is not in the strip; ⋯ Radio holds it, the strip’s button with the strip’s handler (a tune-up)', async () => {
    await ft('guided')
    expect(atu(strip())).toHaveLength(0)
    expect(atu()).toHaveLength(0)
    await act(async () => void fireEvent.click(button(new RegExp(`${t('simple.radio.label')}$`))[0]))
    expect(atu()).toHaveLength(1)
    await act(async () => void fireEvent.click(atu()[0]))
    expect(vi.mocked(api.atuTune)).toHaveBeenCalledTimes(1)
  })

  it('one band picker: the band menu, and no band chip beside it', async () => {
    await ft('guided')
    const line = document.querySelector<HTMLElement>('.radio-line')!
    expect(line.querySelectorAll('.freq-channel')).toHaveLength(1)
    expect(line.querySelector('.freq-band-tag')).toBeNull()
  })

  it.each(['roster', 'classic'] as const)('on %s (control) ATU is in the strip and wired as before, and the band chip is drawn', async (board) => {
    await ft(board)
    expect(atu(strip())).toHaveLength(1)
    await act(async () => void fireEvent.click(atu(strip())[0]))
    expect(vi.mocked(api.atuTune)).toHaveBeenCalledTimes(1)
    expect(document.querySelector('.radio-line .freq-band-tag')).not.toBeNull()
  })
})

describe('what stays in the strip on every board: Stop TX, Tune, TX On/Off and Call CQ', () => {
  it.each(['guided', 'roster', 'classic'] as const)('%s: each once, in the strip', async (board) => {
    await ft(board)
    for (const name of [/^stop tx$/i, /^tune$/i, /^tx (on|off)$/i, new RegExp(`^${t('operate.strip.callCq.label')}$`, 'i')]) {
      expect(button(name, strip()), String(name)).toHaveLength(1)
      expect(button(name), String(name)).toHaveLength(1)
    }
  })
})
