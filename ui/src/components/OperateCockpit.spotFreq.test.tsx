// @vitest-environment jsdom
//
// FT's Spot box keeps the dial it opened on (#705): tuning on, or a band change, while it is open must not
// move the station that is about to be spotted. The dialog is the real one; only the posting is mocked.
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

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
const snap = (dialMhz: number) => ({
  mycall: 'KD9TAW', mygrid: 'EN61', stations: [], recentDecodes: [], conversations: [], highlights: [],
  harqRescues: 0, clearTick: 0, qso: null, link: { tier: 'FT8', periodSecs: 15 }, radio: { ...radio, dialMhz },
}) as unknown as AppSnapshot

const handlers = () => ({
  onSetFrequency: vi.fn(), onTune: vi.fn(), onCall: vi.fn(), onSetTxLevel: vi.fn(), onSetMode: vi.fn(),
  onSetTxEven: vi.fn(), onSetTxCycleAuto: vi.fn(), onResend: vi.fn(), onFreetext: vi.fn(), onLog: vi.fn(),
  onOverrideTx: vi.fn(), onHaltTx: vi.fn(), onSetTxEnabled: vi.fn(), onSetTune: vi.fn(), onSetHoldTxFreq: vi.fn(),
  onClearSelection: vi.fn(),
})

function cockpit(dialMhz: number, h: ReturnType<typeof handlers>) {
  return (
    <OperateCockpit
      snap={snap(dialMhz)}
      theme="dark"
      tier="FT8"
      onTierChange={() => {}}
      bandPlan={[]}
      onSourceChange={() => {}}
      {...h}
      dxClearTick={0}
      roster={<div />}
      needByCall={new Map()}
      selectedCall="JA2DEF"
      onSelect={() => {}}
      layoutMode="roster"
      onLayoutMode={() => {}}
      panels={panelsWith<OperatePanelId>([...(OPERATE_PANELS.defaultRemoved ?? [])])}
      active
      framed={false}
    />
  )
}


it('a dial that moves while the Spot box is open does not move the spot', async () => {
  const h = handlers()
  const { rerender } = render(cockpit(14.0745, h))
  fireEvent.click(screen.getByRole('button', { name: 'Spot a callsign to the DX cluster' }))
  rerender(cockpit(7.074, h))
  expect(screen.getByLabelText<HTMLInputElement>('Frequency (MHz)').value).toBe('14.0745')
  fireEvent.click(screen.getByRole('button', { name: 'Spot' }))
  await waitFor(() => expect(api.postSpot).toHaveBeenCalledExactlyOnceWith(14.0745, 'JA2DEF', 'FT8'))
})
