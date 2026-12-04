// @vitest-environment jsdom
//
// A POPPED-OUT WATERFALL GIVES ITS ROOM BACK ON FT'S BOARD (#604; the operator's ruling: "free the space, never while
// transmitting"). 1.25.1's cockpit unmounted the docked waterfall when it went out to its own window, so the decode
// windows and the roster took its height; the board frame kept its full-height cell with a re-dock bar in it.
//   · POPPED, THE HEAD CLOSES UP: the waterfall leaves the head as an unticked one does (features/widgets/ft/ftBoards
//     `ftHeadWithout`), on a factory board and on a board of the operator's own, and a re-dock chip stands in the
//     shell's row. Re-docked (the chip, or the pop-out window closed), the head has it back.
//   · NEVER WHILE TRANSMIT IS ARMED: with TX On, or on the air, the head stays as it is (the re-dock bar stands in the
//     waterfall's cell, as before) until transmit is off; a re-dock then waits the same way.
//   · NOTHING SAVED CHANGES: the board library and the window's panel record are written by none of it.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'

vi.mock('../api', async (importOriginal) =>
  (await import('./stop-line.api.testkit')).stopLineApi(await importOriginal<Record<string, unknown>>()),
)
vi.mock('../toast', () => ({
  pushToast: vi.fn(),
  withErrorToast: vi.fn(async (action: () => Promise<unknown>) => action()),
}))
// The waterfall's own ⧉ is the pop-out's way in: the stub keeps that one button.
vi.mock('./Waterfall', () => ({
  Waterfall: ({ onPopOut }: { onPopOut?: () => void }) => (
    <div className="waterfall-wrap">
      {onPopOut && (
        <button type="button" onClick={onPopOut}>
          pop out
        </button>
      )}
    </div>
  ),
}))
vi.mock('./SpotDialog', () => ({ SpotDialog: () => null }))

import * as api from '../api'
import { OperateCockpit } from './OperateCockpit'
import { panelsWith } from './stop-line.testkit'
import { ShellSlotHost } from '../shell/shellSlots'
import { FULL_FEEDS, FULL_FT, FULL_LENT, resetWidgetStores } from '../features/widgets/widgets.testkit'
import { t } from '../i18n'
import type { AppSnapshot } from '../types'
import { OPERATE_PANELS, WATERFALL_DETACHED_KEY, type OperatePanelId, type PanelState } from '../features/panelState'
import { __resetBoardHostForTests, boardLibraryState } from '../features/widgets/boardHost'
import { loadBoardPlaces } from '../features/boards/boardStore'
import { __resetDurableForTest } from '../features/durableStore'

vi.setConfig({ testTimeout: 15_000 })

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
    radio: { ...radio, ...over },
  }) as unknown as AppSnapshot

/** Every write to the window's panel record, by id. */
let writes: [OperatePanelId, PanelState][] = []

/** The framed FT screen, its panel record held in state so a pop-out and a re-dock are the cockpit's own. */
function Ft({ snap }: { snap: AppSnapshot }) {
  const [wf, setWf] = useState<PanelState>('docked')
  const base = panelsWith<OperatePanelId>([...(OPERATE_PANELS.defaultRemoved ?? [])])
  const panels = {
    ...base,
    stateOf: (id: OperatePanelId) => (id === 'waterfall' ? wf : base.stateOf(id)),
    setPanelState: (id: OperatePanelId, s: PanelState) => {
      writes.push([id, s])
      if (id === 'waterfall') setWf(s)
    },
  }
  const noop = () => {}
  return (
    <>
      <ShellSlotHost name="boardTools" className="shell-group board-tools" />
      <OperateCockpit
        snap={snap}
        theme="dark"
        tier="FT8"
        onTierChange={noop}
        bandPlan={[]}
        onSetFrequency={noop}
        onSourceChange={noop}
        onTune={noop}
        onCall={noop}
        onSetTxLevel={noop}
        onSetMode={noop}
        onSetTxEven={noop}
        onSetTxCycleAuto={noop}
        onResend={noop}
        onFreetext={noop}
        onLog={noop}
        onOverrideTx={noop}
        onHaltTx={noop}
        onSetTxEnabled={noop}
        onSetTune={noop}
        onSetHoldTxFreq={noop}
        roster={<div data-testid="stations-roster" />}
        needByCall={new Map()}
        selectedCall={null}
        onSelect={noop}
        layoutMode="roster"
        onLayoutMode={noop}
        panels={panels}
        active
        framed
      />
    </>
  )
}

const head = () => [...document.querySelectorAll<HTMLElement>('main.board-frame .board-head .board-widget')].map((w) => w.dataset.widget)
const redockBar = () => document.querySelector('main.board-frame .wf-redock')
const chip = () => screen.queryByRole('button', { name: t('operate.waterfall.redock.short') })
const stops = () => screen.queryAllByRole('button', { name: /^stop tx$/i }).length
const library = () => JSON.stringify(boardLibraryState().library)
const popOut = async () => act(async () => void fireEvent.click(screen.getByRole('button', { name: 'pop out' })))
/** The pop-out window closed: its flag cleared, which the main window hears as a storage event. */
const windowClosed = async () =>
  act(async () => void window.dispatchEvent(new StorageEvent('storage', { key: WATERFALL_DETACHED_KEY, newValue: '0' })))

describe('#604 — a popped-out waterfall frees the head on the FT board', () => {
  beforeEach(() => {
    writes = []
  })

  it('popped, the head closes up to the radio line; the chip re-docks it and the head has it back', async () => {
    render(<Ft snap={snapOf()} />)
    await act(async () => {})
    expect(head()).toEqual(['radioLine', 'waterfall'])
    expect(chip()).toBeNull()
    const lib0 = library()
    await popOut()
    expect(vi.mocked(api.openPanelWindow)).toHaveBeenCalledWith('waterfall')
    expect(head(), 'the popped waterfall still holds the head').toEqual(['radioLine'])
    expect(redockBar()).toBeNull()
    expect(stops()).toBe(1)
    await act(async () => void fireEvent.click(chip()!))
    expect(vi.mocked(api.closePanelWindow)).toHaveBeenCalledWith('waterfall')
    expect(head()).toEqual(['radioLine', 'waterfall'])
    expect(chip()).toBeNull()
    expect(stops()).toBe(1)
    expect(library(), 'the board library was written').toBe(lib0)
    expect(writes.every(([id]) => id === 'waterfall'), JSON.stringify(writes)).toBe(true)
  })

  it('closing the pop-out window re-docks it too, and the head has it back', async () => {
    render(<Ft snap={snapOf()} />)
    await act(async () => {})
    await popOut()
    expect(head()).toEqual(['radioLine'])
    await windowClosed()
    expect(head()).toEqual(['radioLine', 'waterfall'])
  })

  it('on a board of the operator’s own the head closes up the same way, and the board is not changed', async () => {
    render(<Ft snap={snapOf()} />)
    await act(async () => {})
    // The first tick makes the operator's own board (a canvas pane, so its head is the factory board's).
    fireEvent.click(screen.getByRole('button', { name: /^⊞ panels/i }))
    await act(async () => void fireEvent.click(screen.getByRole('checkbox', { name: 'Band Activity' })))
    fireEvent.keyDown(document.body, { key: 'Escape' })
    expect(loadBoardPlaces().places.ft).toBe('my-roster')
    expect(head()).toEqual(['radioLine', 'waterfall'])
    const lib0 = library()
    await popOut()
    expect(head()).toEqual(['radioLine'])
    await act(async () => void fireEvent.click(chip()!))
    expect(head()).toEqual(['radioLine', 'waterfall'])
    expect(library(), 'the own board was written').toBe(lib0)
  })

  for (const [what, armed] of [
    ['TX On', { txEnabled: true }],
    ['on the air', { transmitting: true }],
  ] as const) {
    it(`${what}: popping out does not change the head until transmit is off, and a re-dock waits the same way`, async () => {
      const r = render(<Ft snap={snapOf(armed)} />)
      await act(async () => {})
      await popOut()
      expect(vi.mocked(api.openPanelWindow)).toHaveBeenCalledWith('waterfall')
      expect(head(), `the head changed ${what}`).toEqual(['radioLine', 'waterfall'])
      expect(redockBar(), 'the re-dock bar stands in the waterfall’s cell').not.toBeNull()
      expect(chip()).toBeNull()
      expect(stops()).toBe(1)
      r.rerender(<Ft snap={snapOf()} />)
      await act(async () => {})
      expect(head(), 'transmit off: the head closes up').toEqual(['radioLine'])
      r.rerender(<Ft snap={snapOf(armed)} />)
      await act(async () => {})
      expect(chip()?.title, 'popped: the chip says what it does').toBe(t('operate.waterfall.redock.title'))
      await windowClosed()
      expect(head(), `re-docked ${what}: the head changed`).toEqual(['radioLine'])
      expect(chip()?.title, `re-docked ${what}: the chip says the waterfall returns when TX is off`).toBe(
        t('operate.waterfall.redock.waitTitle'),
      )
      expect(stops()).toBe(1)
      r.rerender(<Ft snap={snapOf()} />)
      await act(async () => {})
      expect(head(), 'transmit off: the waterfall is back').toEqual(['radioLine', 'waterfall'])
    })
  }
})
