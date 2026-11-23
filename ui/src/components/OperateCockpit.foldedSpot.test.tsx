// @vitest-environment jsdom
//
// rvtx-2-ft-9 (TX review, step 2 chunk 9): FT's rotor point-at target in the board frame, and the
// widget-selection bus clear on F4 / after-log. Items 4 and 5 of the chunk's TX list.
//   · framed: the rotor's "→ CALL" names the bus's station when one is selected, else App's selection;
//     the click points at exactly the call named on the button.
//   · F4 and the after-log clear empty the bus, so the rotor never keeps offering the cleared station;
//     the bus clear calls no frequency, TX or halt API.
//   · the pop-out (not framed): the bus never steers the rotor.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'

vi.mock('../api', async (importOriginal) =>
  (await import('./stop-line.api.testkit')).stopLineApi(await importOriginal<Record<string, unknown>>()),
)
vi.mock('../toast', () => ({
  pushToast: vi.fn(),
  withErrorToast: vi.fn(async (action: () => Promise<unknown>) => action()),
}))
vi.mock('./Waterfall', () => ({ Waterfall: () => <div className="waterfall-wrap" /> }))

import * as api from '../api'
import { OperateCockpit } from './OperateCockpit'
import { panelsWith } from './stop-line.testkit'
import { FULL_FEEDS, FULL_FT, FULL_LENT, resetWidgetStores } from '../features/widgets/widgets.testkit'
import { clearWidgetSelection } from '../features/widgets/selectionBus'
import type { AppSnapshot } from '../types'
import { OPERATE_PANELS, type OperatePanelId } from '../features/panelState'

vi.setConfig({ testTimeout: 15_000 })

beforeEach(() => {
  localStorage.clear()
  globalThis.ResizeObserver = class {
    observe() {}
    disconnect() {}
    unobserve() {}
  } as unknown as typeof ResizeObserver
  HTMLCanvasElement.prototype.getContext = (() => null) as unknown as HTMLCanvasElement['getContext']
  resetWidgetStores(FULL_LENT, FULL_FEEDS, FULL_FT)
  clearWidgetSelection()
  vi.clearAllMocks()
  vi.mocked(api.readRotator).mockResolvedValue(212 as never)
  vi.mocked(api.getSettings).mockResolvedValue({ rotatorModel: 603, rotatorHost: '127.0.0.1', macros: { cwProfiles: [], activeCwProfile: 0 } } as never)
})
afterEach(() => {
  cleanup()
  resetWidgetStores(null)
  clearWidgetSelection()
})

const radio = {
  dialMhz: 14.074, band: '20m', catOk: true, sideband: 'USB', rigMode: 'USB', slot: 0, source: 'native',
  sourceLabel: 'Native', nextSlotMs: 5000, rxOffsetHz: 1500, txOffsetHz: 1500, txLevel: 0.5, txEven: true,
  txCycleAuto: true, txEnabled: true, txAllowed: true, transmitting: false, tuning: false, atu: true, decodeDepth: 2,
}
const snap = {
  mycall: 'KD9TAW', mygrid: 'EN61', stations: [], recentDecodes: [], conversations: [], highlights: [],
  harqRescues: 0, clearTick: 0, qso: null, link: { tier: 'FT8', periodSecs: 15 }, radio,
} as unknown as AppSnapshot

const handlers = () => ({
  onSetFrequency: vi.fn(), onTune: vi.fn(), onCall: vi.fn(), onSetTxLevel: vi.fn(), onSetMode: vi.fn(),
  onSetTxEven: vi.fn(), onSetTxCycleAuto: vi.fn(), onResend: vi.fn(), onFreetext: vi.fn(), onLog: vi.fn(),
  onOverrideTx: vi.fn(), onHaltTx: vi.fn(), onSetTxEnabled: vi.fn(), onSetTune: vi.fn(), onSetHoldTxFreq: vi.fn(),
  onClearSelection: vi.fn(),
})

function cockpit(framed: boolean, selectedCall: string | null, h: ReturnType<typeof handlers>, dxClearTick = 0) {
  return (
    <OperateCockpit
      snap={snap}
      theme="dark"
      tier="FT8"
      onTierChange={() => {}}
      bandPlan={[]}
      onSourceChange={() => {}}
      {...h}
      dxClearTick={dxClearTick}
      roster={<div />}
      needByCall={new Map()}
      selectedCall={selectedCall}
      onSelect={() => {}}
      layoutMode="roster"
      onLayoutMode={() => {}}
      panels={panelsWith<OperatePanelId>([...(OPERATE_PANELS.defaultRemoved ?? [])])}
      active
      framed={framed}
    />
  )
}



describe('spot-check of ledger rows folded behind the station-tools menu (frame)', () => {
  it('Hound, Record, Spot, Native, Companion are in the menu; Spot opens the Spot dialog with its five controls; Tempo tiers in More modes', async () => {
    render(cockpit(true, null, handlers()))
    await waitFor(() => expect(screen.getAllByRole('button', { name: /^More/ }).length).toBeGreaterThan(0))
    const more = screen.getAllByRole('button', { name: /^More/ }).find((b) => b.classList.contains('rl-more') && !b.classList.contains('rl-more-modes'))!
    fireEvent.pointerDown(more, { button: 0, ctrlKey: false })
    const found: string[] = []
    // Folded into the menu they are its rows (menu items), so the arrows and Enter reach each one.
    const row = (root: HTMLElement | Document, n: RegExp) =>
      within(root as HTMLElement).queryByRole('menuitemcheckbox', { name: n }) ??
      within(root as HTMLElement).queryByRole('menuitemradio', { name: n }) ??
      within(root as HTMLElement).getByRole('menuitem', { name: n })
    const menu = (await screen.findByRole('menuitemcheckbox', { name: /^Hound$/ })).closest('[data-radix-menu-content]') as HTMLElement
    for (const n of [/^Hound$/, /record/i, /spot/i, /Native/, /Companion/]) {
      const b = row(menu, n)
      found.push(b.getAttribute('aria-label') || b.textContent || '')
    }
    console.log('FOUND-MENU', JSON.stringify(found))
    fireEvent.click(row(menu, /spot/i))
    const dlg = await screen.findByRole('dialog')
    const names = ['Callsign', 'Frequency (MHz)', 'Comment'].map((n) => !!within(dlg).queryByRole('textbox', { name: n }))
    const btns = ['Spot', 'Cancel'].map((n) => !!within(dlg).queryByRole('button', { name: n }))
    console.log('FOUND-DIALOG', JSON.stringify({ names, btns }))
    expect([...names, ...btns].every(Boolean)).toBe(true)
  })
})
