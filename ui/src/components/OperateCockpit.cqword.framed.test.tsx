// @vitest-environment jsdom
//
// THE CQ WORD IN FT'S BOARD FRAME (OperateCockpit `framed`, FtDock): the dock's Tx 6 row is sent as typed, and the CQ
// word typed there (CQ POTA, CQ DX …) outlives a contact, Clear, Generate and a band change, as WSJT-X's `m_CQtype`
// does (`on_tx6_editingFinished`, widgets/mainwindow.cpp 10075-10087; `genCQMsg`, 9466-9533). The strip's Call CQ
// sends the row too. While a contest WSJT-X has an activity for runs, the row is the contest's CQ, read-only, and
// Tx 6 calls the contest's Running as before. The classic cockpit's copy of these rules is OperateCockpit.cq.test.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'

vi.mock('../api', async (importOriginal) =>
  (await import('./stop-line.api.testkit')).stopLineApi(await importOriginal<Record<string, unknown>>()),
)
vi.mock('../toast', () => ({
  pushToast: vi.fn(),
  withErrorToast: vi.fn(async (action: () => Promise<unknown>) => action()),
}))
vi.mock('./Waterfall', () => ({ Waterfall: () => <div className="waterfall-wrap" /> }))
vi.mock('./SpotDialog', () => ({ SpotDialog: () => null }))

import * as api from '../api'
import { OperateCockpit } from './OperateCockpit'
import { panelsWith } from './stop-line.testkit'
import { FULL_FEEDS, FULL_FT, FULL_LENT, resetWidgetStores } from '../features/widgets/widgets.testkit'
import type { AppSnapshot } from '../types'
import { OPERATE_PANELS, type OperatePanelId } from '../features/panelState'

vi.setConfig({ testTimeout: 20_000 })

beforeEach(() => {
  localStorage.clear()
  globalThis.ResizeObserver = class {
    observe() {}
    disconnect() {}
    unobserve() {}
  } as unknown as typeof ResizeObserver
  HTMLCanvasElement.prototype.getContext = (() => null) as unknown as HTMLCanvasElement['getContext']
  resetWidgetStores(FULL_LENT, FULL_FEEDS, FULL_FT)
})
afterEach(() => {
  cleanup()
  resetWidgetStores(null)
  vi.clearAllMocks()
})

const radio = {
  dialMhz: 14.074,
  band: '20m',
  catOk: true,
  sideband: 'USB',
  rigMode: 'USB',
  slot: 0,
  source: 'native',
  sourceLabel: 'Native',
  nextSlotMs: 5000,
  rxOffsetHz: 1500,
  txOffsetHz: 1500,
  txLevel: 0.5,
  txEven: true,
  txCycleAuto: true,
  txEnabled: false,
  txAllowed: true,
  transmitting: false,
  tuning: false,
  atu: true,
  decodeDepth: 2,
}
const snapOf = (over: Record<string, unknown> = {}) =>
  ({
    mycall: 'KD9TAW',
    mygrid: 'EN61',
    stations: [],
    recentDecodes: [],
    conversations: [],
    highlights: [],
    harqRescues: 0,
    clearTick: 0,
    qso: null,
    link: { tier: 'FT8', periodSecs: 15 },
    radio,
    ...over,
  }) as unknown as AppSnapshot

function board(snap: AppSnapshot = snapOf()) {
  const el = (s: AppSnapshot) => (
    <OperateCockpit
      snap={s}
      theme="dark"
      tier="FT8"
      bandPlan={[]}
      onSourceChange={() => {}}
      onSetTxLevel={() => {}}
      roster={<div />}
      needByCall={new Map()}
      selectedCall={null}
      onSelect={() => {}}
      layoutMode="roster"
      onLayoutMode={() => {}}
      panels={panelsWith<OperatePanelId>([...(OPERATE_PANELS.defaultRemoved ?? [])])}
      active
      framed
      onSetTxEnabled={vi.fn()}
      onHaltTx={vi.fn()}
      onSetTune={vi.fn()}
      onSetTxEven={vi.fn()}
      onSetTxCycleAuto={vi.fn()}
      onTune={vi.fn()}
      onLog={vi.fn()}
      onOverrideTx={vi.fn()}
      onCall={vi.fn()}
      onFreetext={vi.fn()}
      onResend={vi.fn()}
      onSetHoldTxFreq={vi.fn()}
      onSetMode={vi.fn()}
      onTierChange={vi.fn()}
      onSetFrequency={vi.fn()}
    />
  )
  const r = render(el(snap))
  return { ...r, update: (s: AppSnapshot) => r.rerender(el(s)) }
}

const dock = (c: HTMLElement) => c.querySelector('.ft-dock') as HTMLElement
const tx6Field = (c: HTMLElement) =>
  dock(c).querySelector<HTMLInputElement>('input[aria-label^="Tx6 Call CQ"]')!
const dockKey = (c: HTMLElement, label: 'Generate' | 'Clear') =>
  [...dock(c).querySelectorAll<HTMLButtonElement>('.ftdock-keys .ftdock-key')].find((b) =>
    label === 'Generate' ? b.getAttribute('aria-keyshortcuts') === 'Alt+G' : b.getAttribute('aria-keyshortcuts') == null,
  )!
const dockTx6 = (c: HTMLElement) => dock(c).querySelector<HTMLButtonElement>('.ftdock-fire.ftdock-cq')!
const stripCallCq = () => {
  const found = [...screen.getByRole('group', { name: 'Sequencer role' }).querySelectorAll('button')].find(
    (b) => b.textContent === 'Call CQ',
  )
  if (!found) throw new Error('no Call CQ in the strip')
  return found
}
const startCq = () => api.startCq as unknown as ReturnType<typeof vi.fn>
const startRunning = () => api.startRunning as unknown as ReturnType<typeof vi.fn>

const POTA = 'CQ POTA KD9TAW EN61'

async function typePota(c: HTMLElement) {
  await act(async () => void fireEvent.change(tx6Field(c), { target: { value: POTA } }))
  expect(tx6Field(c).value).toBe(POTA)
}

describe("the board's Tx 6 keeps its CQ word, as WSJT-X's m_CQtype", () => {
  it('Call CQ after a contact sends CQ POTA, not a plain CQ', async () => {
    const r = board()
    await act(async () => {})
    await typePota(r.container)
    // A station answers and is worked; the contact ends.
    await act(async () => r.update(snapOf({ qso: { dxcall: 'K1ABC', dxgrid: 'FN42', state: 'Report', cqRunning: true } })))
    await act(async () => r.update(snapOf()))
    expect(tx6Field(r.container).value).toBe(POTA)
    await act(async () => void fireEvent.click(stripCallCq()))
    expect(startRunning().mock.lastCall).toEqual([null, POTA])
  })

  it('Tx 6 sends the row as typed', async () => {
    const r = board()
    await act(async () => {})
    await act(async () => void fireEvent.change(tx6Field(r.container), { target: { value: 'CQ DX KD9TAW EN61AB' } }))
    await act(async () => void fireEvent.click(dockTx6(r.container)))
    expect(startCq().mock.lastCall).toEqual([null, 'CQ DX KD9TAW EN61AB'])
  })

  it('Clear keeps the CQ word', async () => {
    const r = board()
    await act(async () => {})
    await typePota(r.container)
    await act(async () => void fireEvent.click(dockKey(r.container, 'Clear')))
    expect(tx6Field(r.container).value).toBe(POTA)
  })

  it('Generate keeps the CQ word and writes our call and grid again', async () => {
    const r = board()
    await act(async () => {})
    await act(async () => void fireEvent.change(tx6Field(r.container), { target: { value: 'CQ POTA KD9TAW FN42' } }))
    await act(async () => void fireEvent.click(dockKey(r.container, 'Generate')))
    expect(tx6Field(r.container).value).toBe(POTA)
  })

  it('a band change keeps the CQ word', async () => {
    const r = board(snapOf({ bandChangeTick: 1 }))
    await act(async () => {})
    await act(async () => void fireEvent.change(tx6Field(r.container), { target: { value: 'CQ POTA KD9TAW FN42' } }))
    await act(async () => r.update(snapOf({ bandChangeTick: 2, radio: { ...radio, dialMhz: 7.074, band: '40m' } })))
    expect(tx6Field(r.container).value).toBe(POTA)
  })

  it('a plain CQ typed back makes the next one plain', async () => {
    const r = board()
    await act(async () => {})
    await typePota(r.container)
    await act(async () => void fireEvent.change(tx6Field(r.container), { target: { value: 'CQ KD9TAW EN61' } }))
    await act(async () => void fireEvent.click(dockKey(r.container, 'Generate')))
    expect(tx6Field(r.container).value).toBe('CQ KD9TAW EN61')
  })

  it("a contest's CQ stays read-only, and Tx 6 calls the contest's Running as before", async () => {
    const r = board(snapOf({ contestCq: 'CQ FD KD9TAW EN61' }))
    await act(async () => {})
    expect(tx6Field(r.container).readOnly).toBe(true)
    expect(tx6Field(r.container).value).toBe('CQ FD KD9TAW EN61')
    await act(async () => void fireEvent.click(dockTx6(r.container)))
    expect(startRunning().mock.lastCall).toEqual([])
    expect(startCq()).not.toHaveBeenCalled()
  })
})
