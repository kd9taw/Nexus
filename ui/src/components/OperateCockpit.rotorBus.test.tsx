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
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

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
import { selectStation, widgetSelection, clearWidgetSelection } from '../features/widgets/selectionBus'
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

/** The cockpit element with its host's `onSelect` swapped for a spy. */
const cloneSelect = (el: ReturnType<typeof cockpit>, onSelect: (call: string) => void) => ({ ...el, props: { ...el.props, onSelect } })

const beam = () => screen.queryAllByRole('button', { name: /^→ / }).map((b) => b.textContent?.trim())

describe('FT rotor point-at target in the frame (bus || App)', () => {
  it('names App selection with no bus station, the bus station once one is selected, and points at exactly that', async () => {
    const h = handlers()
    render(cockpit(true, 'APP1', h))
    await waitFor(() => expect(beam()).toEqual(['→ APP1']))
    act(() => selectStation('BUS1'))
    await waitFor(() => expect(beam()).toEqual(['→ BUS1']))
    fireEvent.click(screen.getByRole('button', { name: '→ BUS1' }))
    expect(api.pointRotatorAtCall).toHaveBeenCalledWith('BUS1', false)
    expect(api.pointRotatorAtCall).not.toHaveBeenCalledWith('APP1', expect.anything())
  })

  it('F4 empties the bus: the cleared station is no longer offered, and no frequency/TX/halt call is made', async () => {
    const h = handlers()
    render(cockpit(true, null, h))
    act(() => selectStation('BUS1'))
    await waitFor(() => expect(beam()).toEqual(['→ BUS1']))
    act(() => {
      fireEvent.keyDown(window, { key: 'F4' })
    })
    expect(widgetSelection().station).toBeNull()
    expect(h.onClearSelection).toHaveBeenCalled()
    await waitFor(() => expect(beam()).toEqual([]))
    for (const k of ['onSetFrequency', 'onTune', 'onHaltTx', 'onSetTxEnabled', 'onSetTune', 'onOverrideTx', 'onSetHoldTxFreq', 'onCall', 'onLog'] as const)
      expect(h[k], k).not.toHaveBeenCalled()
    expect(api.pointRotatorAtCall).not.toHaveBeenCalled()
  })

  it('the after-log clear (dxClearTick) empties the bus too', async () => {
    const h = handlers()
    const { rerender } = render(cockpit(true, null, h, 0))
    act(() => selectStation('BUS1'))
    await waitFor(() => expect(beam()).toEqual(['→ BUS1']))
    rerender(cockpit(true, null, h, 1))
    await waitFor(() => expect(widgetSelection().station).toBeNull())
    await waitFor(() => expect(beam()).toEqual([]))
    for (const k of ['onSetFrequency', 'onHaltTx', 'onSetTxEnabled', 'onSetTune', 'onOverrideTx'] as const) expect(h[k], k).not.toHaveBeenCalled()
  })

  it('S&P empties the bus too, as it clears the card: the rotor no longer offers the station left behind', async () => {
    const h = handlers()
    render(cockpit(true, null, h))
    act(() => selectStation('BUS1'))
    await waitFor(() => expect(beam()).toEqual(['→ BUS1']))
    fireEvent.click(screen.getByRole('button', { name: /^S&P/ }))
    expect(widgetSelection().station).toBeNull()
    expect(h.onClearSelection).toHaveBeenCalled()
    await waitFor(() => expect(beam()).toEqual([]))
    for (const k of ['onSetFrequency', 'onHaltTx', 'onSetTxEnabled', 'onSetTune', 'onOverrideTx', 'onCall', 'onLog'] as const) expect(h[k], k).not.toHaveBeenCalled()
  })

  it('a roster click in the frame selects on the bus AND through the cockpit (the backend\'s active peer), keying nothing', async () => {
    const h = handlers()
    const onSelect = vi.fn()
    render(<>{cloneSelect(cockpit(true, null, h), onSelect)}</>)
    const row = (await screen.findAllByRole('row')).find((r) => r.classList.contains('or-row') && r.textContent?.includes('K1CW'))!
    fireEvent.click(row)
    expect(widgetSelection().station).toBe('K1CW')
    expect(onSelect).toHaveBeenCalledWith('K1CW')
    for (const k of ['onCall', 'onSetFrequency', 'onSetTxEnabled', 'onHaltTx'] as const) expect(h[k], k).not.toHaveBeenCalled()
  })

  it('the pop-out (not framed): the bus never steers the rotor, and F4 leaves the bus alone', async () => {
    const h = handlers()
    render(cockpit(false, 'APP1', h))
    act(() => selectStation('BUS1'))
    await waitFor(() => expect(beam()).toEqual(['→ APP1']))
    act(() => {
      fireEvent.keyDown(window, { key: 'F4' })
    })
    expect(widgetSelection().station).toBe('BUS1')
  })
})
