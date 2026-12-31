// @vitest-environment jsdom
//
// A POPPED-OUT WATERFALL GIVES ITS ROOM BACK ON FT'S BOARD (#604; the operator's ruling: "free the space, never while
// transmitting"). 1.25.1's cockpit unmounted the docked waterfall when it went out to its own window, so the decode
// windows and the roster took its height; the board frame kept its full-height cell with a re-dock bar in it.
//   · POPPED, THE HEAD CLOSES UP: the waterfall leaves the head as an unticked one does (features/widgets/ft/ftBoards
//     `ftHeadWithout`), on a factory board and on a board of the operator's own, and a re-dock chip stands in the
//     shell's row. Re-docked (the chip, or the pop-out window closed), the head has it back.
//   · WHEREVER IT STANDS: closed and ticked back on in ⊞ Panels, it comes back in the canvas (the board of the
//     operator's own puts a re-added panel there); popped from there, the board is drawn exactly as its untick would
//     leave it, and re-docked it is back in its place.
//   · NEVER DURING A TRANSMISSION: popped out while anything is on the air, the head stays as it is (the re-dock bar
//     stands in the waterfall's cell) until transmit is off, TX On included, so nothing moves between two overs either.
//   · TX ON WITH NOTHING ON THE AIR, THE ⧉ ITSELF FREES IT, at once (the operator's decision): Stop TX moves up once,
//     at their own click. So do Re-dock and closing its window: the waterfall is back at once and Stop TX moves down
//     once. Undo and Reset wait for TX Off, and Re-dock pressed while it waits brings it back.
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
import { OPERATE_PANELS, type OperatePanelId, type PanelState } from '../features/panelState'
import { __resetBoardHostForTests, boardLibraryState } from '../features/widgets/boardHost'
import { loadBoardPlaces } from '../features/boards/boardStore'
import { __resetDurableForTest } from '../features/durableStore'
import { selectStation } from '../features/widgets/selectionBus'
import { factoryBoards } from '../features/widgets/factoryBoards'
import { setBoardEditApi, type BoardEditApi } from '../features/boards/boardEditMode'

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
  ;(window as unknown as { __TAURI__: unknown }).__TAURI__ = {
    event: {
      listen: async (event: string, handler: () => void) => {
        if (event === 'tauri://destroyed') destroyed = handler
        return () => {}
      },
    },
  }
})
afterEach(() => {
  cleanup()
  destroyed = null
  delete (window as unknown as { __TAURI__?: unknown }).__TAURI__
  selectStation(null)
  document.documentElement.removeAttribute('data-viewport')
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

/** The window's record changed by something that is not the ⧉ (Undo, Reset, the other FT window). */
let record: (s: PanelState) => void = () => {}

/** The framed FT screen, its panel record held in state so a pop-out and a re-dock are the cockpit's own. */
function Ft({ snap }: { snap: AppSnapshot }) {
  const [wf, setWf] = useState<PanelState>('docked')
  record = setWf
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
const canvas = () => [...document.querySelectorAll<HTMLElement>('main.board-frame .board-canvas .board-widget')].map((w) => w.dataset.widget)
/** The waterfall's tick in ⊞ Panels (the menu opened where it is not open already). */
const tickWaterfall = async () => {
  if (!screen.queryByRole('checkbox', { name: 'Waterfall' })) fireEvent.click(screen.getByRole('button', { name: /^⊞ panels/i }))
  await act(async () => void fireEvent.click(screen.getByRole('checkbox', { name: 'Waterfall' })))
}
/** The canvas as drawn: its columns, then each cell's place and the widgets in it. */
const cells = () => [
  document.querySelector<HTMLElement>('main.board-frame .board-canvas')?.getAttribute('style'),
  ...[...document.querySelectorAll<HTMLElement>('main.board-frame .board-canvas .board-cell')].map((c) => [
    c.getAttribute('style'),
    [...c.querySelectorAll<HTMLElement>('.board-widget')].map((w) => w.dataset.widget).join('+'),
  ]),
]
const redockBar = () => document.querySelector('main.board-frame .wf-redock')
const chip = () => screen.queryByRole('button', { name: t('operate.waterfall.redock.short') })
const stops = () => screen.queryAllByRole('button', { name: /^stop tx$/i }).length
const library = () => JSON.stringify(boardLibraryState().library)
const popOut = async () => act(async () => void fireEvent.click(screen.getByRole('button', { name: 'pop out' })))
/** The pop-out window closed: Tauri's `tauri://destroyed`, which the cockpit listens for (App.waterfallRedock.test.tsx
 *  holds it to the right window). */
let destroyed: (() => void) | null = null
const windowClosed = async () => {
  expect(destroyed, 'control: the cockpit listens for the window’s close').not.toBeNull()
  await act(async () => destroyed!())
}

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

  // The operator's path: the waterfall closed, then ticked back on in ⊞ Panels. On the board that first tick made, it
  // is put back in the canvas (a cell of its own beside the decode windows), not in the head; popped out from there it
  // must give its room back all the same, and nothing about the head is involved.
  it('re-added in ⊞ Panels it stands in the canvas; popped from there its cell closes and the neighbours take the room; TX On holds it; re-docked it is back', async () => {
    const r = render(<Ft snap={snapOf()} />)
    await act(async () => {})
    await tickWaterfall()
    expect(head(), 'unticked: off the head').toEqual(['radioLine'])
    const unticked = cells()
    await tickWaterfall()
    expect(head(), 're-added: not in the head').toEqual(['radioLine'])
    expect(canvas(), 're-added: in the canvas').toContain('waterfall')
    const added = cells()
    const lib0 = library()
    await popOut()
    expect(canvas(), 'popped: the waterfall still holds its canvas cell').not.toContain('waterfall')
    expect(redockBar(), 'popped: the re-dock card stands in the canvas').toBeNull()
    expect(cells(), 'popped: the canvas is not drawn as the board without the waterfall').toEqual(unticked)
    expect(chip()).not.toBeNull()
    expect(stops()).toBe(1)
    // An over: a re-dock waits as the head's does; TX Off: the cell comes back exactly where it stood.
    r.rerender(<Ft snap={snapOf({ txEnabled: true, transmitting: true })} />)
    await act(async () => {})
    await windowClosed()
    expect(canvas(), 're-docked on the air: the canvas changed').not.toContain('waterfall')
    r.rerender(<Ft snap={snapOf()} />)
    await act(async () => {})
    expect(cells(), 'transmit off: the waterfall is not back where it stood').toEqual(added)
    expect(library(), 'the own board was written').toBe(lib0)
  })

  // The canvas of a board of the operator's own takes a panel's move and its edges' drags outside edit mode, and they
  // write the SAVED board. Popped, the canvas drawn is not the saved one (the waterfall's cell is gone and its
  // neighbours stand in its room), so an edge dragged there would size panels against a board the operator cannot
  // see: the seams are inert until the waterfall is back, and a drag can never reach the saved board.
  it('re-added in the canvas and popped, the canvas takes no live drag; re-docked it does again', async () => {
    // A width class on the page (jsdom publishes none), so the canvas's live drags have an address.
    document.documentElement.setAttribute('data-viewport', 'lg')
    render(<Ft snap={snapOf()} />)
    await act(async () => {})
    await tickWaterfall()
    await tickWaterfall()
    fireEvent.keyDown(document.body, { key: 'Escape' })
    // A station picked, so the callsign card has something to show and does not close up (a closed-up cell takes no
    // live drag of its own accord, which would hide what this asks).
    await act(async () => selectStation('K1ABC'))
    const live = () => document.querySelector('main.board-frame .board-canvas')?.hasAttribute('data-board-live')
    expect(live(), 'docked: the own board’s canvas takes live drags (the control)').toBe(true)
    await popOut()
    expect(canvas()).not.toContain('waterfall')
    expect(live(), 'popped: the canvas drawn without the waterfall still offers live drags').toBe(false)
    await act(async () => void fireEvent.click(chip()!))
    expect(canvas()).toContain('waterfall')
    expect(live(), 're-docked: live drags are back').toBe(true)
  })

  it('re-added in the canvas and popped during an over, nothing moves until transmit is off', async () => {
    const r = render(<Ft snap={snapOf()} />)
    await act(async () => {})
    await tickWaterfall()
    const unticked = cells()
    await tickWaterfall()
    const added = cells()
    r.rerender(<Ft snap={snapOf({ txEnabled: true, transmitting: true })} />)
    await act(async () => {})
    await popOut()
    expect(cells(), 'on the air: the canvas changed').toEqual(added)
    r.rerender(<Ft snap={snapOf({ txEnabled: true })} />)
    await act(async () => {})
    expect(cells(), 'the over ended, TX still On: the canvas changed').toEqual(added)
    expect(redockBar(), 'TX On: the re-dock card holds the cell').not.toBeNull()
    expect(stops()).toBe(1)
    r.rerender(<Ft snap={snapOf()} />)
    await act(async () => {})
    expect(cells(), 'transmit off: the cell closes').toEqual(unticked)
  })

  // EVERY FACTORY BOARD FT HAS, read from the list the Boards menu offers (so a board added later is in this sweep
  // without anyone remembering to add it): picked, then popped with transmit off, no waterfall and no re-dock card
  // stands anywhere on the board, and re-docked the waterfall is back. The Guided and Simple boards draw the
  // waterfall in its compact form, behind ⚙; the real-browser twin is the wfpopout probe.
  for (const board of factoryBoards('ft')) {
    it(`${board.id}: popped with TX Off, the board draws no waterfall and no re-dock card; re-docked it is back`, async () => {
      localStorage.setItem('nexus.boards.place', JSON.stringify({ v: 1, places: { ft: board.id } }))
      render(<Ft snap={snapOf()} />)
      await act(async () => {})
      expect(loadBoardPlaces().places.ft, 'the board was not picked').toBe(board.id)
      expect([...head(), ...canvas()], 'docked: no waterfall on the board (the control)').toContain('waterfall')
      await popOut()
      expect([...head(), ...canvas()], 'popped: the waterfall still stands on the board').not.toContain('waterfall')
      expect(redockBar(), 'popped: the re-dock card stands in the waterfall’s place').toBeNull()
      expect(chip()).not.toBeNull()
      expect(stops()).toBe(1)
      await act(async () => void fireEvent.click(chip()!))
      expect([...head(), ...canvas()], 're-docked: the waterfall is not back').toContain('waterfall')
    })
  }

  for (const [what, armed] of [
    ['TX On during an over', { txEnabled: true, transmitting: true }],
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

  // THE HELD CARD SAYS WHY (the operator's ruling: keep the hold exactly, and say it). While something holds the
  // waterfall's cell, the card names that thing and says the space comes back when it ends; it still re-docks on a
  // click. TX On is named first whenever it is on: the room waits for TX Off whatever else is on the air, and after it.
  for (const [what, armed, key] of [
    ['TX On during an over', { txEnabled: true, transmitting: true }, 'operate.waterfall.redock.held.tx'],
    ['TX On with the radio keyed', { txEnabled: true, rigKeyed: true }, 'operate.waterfall.redock.held.tx'],
    ['the radio keyed by itself', { rigKeyed: true }, 'operate.waterfall.redock.held.rig'],
    ['tuning', { tuning: true, txBusyReason: 'Tune carrier is up — stop tuning first' }, 'operate.waterfall.redock.held.tune'],
    ['an over finishing after TX Off', { transmitting: true }, 'operate.waterfall.redock.held.busy'],
    ['another transmission', { txBusyReason: 'Another transmission is in flight — stop it first' }, 'operate.waterfall.redock.held.busy'],
  ] as const) {
    it(`held by ${what}: the card says so, and still re-docks`, async () => {
      const r = render(<Ft snap={snapOf(armed)} />)
      await act(async () => {})
      await popOut()
      expect(t(key), `${key} is not in the catalogue`).not.toBe(key)
      expect(redockBar()?.textContent, `held by ${what}: the card does not say why`).toBe(t(key))
      if ('txEnabled' in armed) {
        r.rerender(<Ft snap={snapOf({ txEnabled: true })} />)
        await act(async () => {})
        expect(redockBar()?.textContent, 'the over ended, TX still On: the card does not say why').toBe(t(key))
      }
      expect(stops()).toBe(1)
      await act(async () => void fireEvent.click(redockBar()!))
      expect(writes, 'the card no longer re-docks').toContainEqual(['waterfall', 'docked'])
      expect(head(), 're-docked: the waterfall is back').toEqual(['radioLine', 'waterfall'])
      r.rerender(<Ft snap={snapOf()} />)
    })
  }

  // IN EDIT MODE THE CARD NAMES NO HOLD. Edit mode keeps the popped-out waterfall's cell on the board by itself (the
  // board is drawn as saved), and it can be opened with TX On. There TX Off frees nothing, so the card must not say
  // it does: it shows the plain words, whichever came first, and the room comes back when edit mode ends.
  describe('in board edit mode', () => {
    const editing = new Proxy({ place: 'ft' } as Record<string, unknown>, {
      get: (o, k) => (k in o ? o[k as string] : typeof k === 'string' ? () => {} : undefined),
    }) as unknown as BoardEditApi
    const edit = async (on: boolean) => act(async () => void setBoardEditApi(on ? editing : null))
    afterEach(() => setBoardEditApi(null))
    const plain = () => t('operate.waterfall.redock.label')

    it('edit mode, popped, then TX On: the card keeps the plain words; TX Off frees nothing; leaving edit mode does', async () => {
      const r = render(<Ft snap={snapOf()} />)
      await act(async () => {})
      await edit(true)
      await popOut()
      expect(redockBar()?.textContent, 'edit mode, TX off').toBe(plain())
      r.rerender(<Ft snap={snapOf({ txEnabled: true })} />)
      await act(async () => {})
      expect(redockBar()?.textContent, 'edit mode, TX On: the card names a hold that is not what keeps it').toBe(plain())
      r.rerender(<Ft snap={snapOf()} />)
      await act(async () => {})
      expect(redockBar()?.textContent, 'edit mode, TX Off: the card is still there').toBe(plain())
      await edit(false)
      expect(redockBar(), 'edit mode ended: the room is back').toBeNull()
      expect(head()).toEqual(['radioLine'])
    })

    it('popped during an over, then edit mode: the card drops the TX reason; TX Off frees nothing; leaving edit mode does', async () => {
      const r = render(<Ft snap={snapOf({ txEnabled: true, transmitting: true })} />)
      await act(async () => {})
      await popOut()
      r.rerender(<Ft snap={snapOf({ txEnabled: true })} />)
      await act(async () => {})
      expect(redockBar()?.textContent, 'TX On, not editing: the hold is named').toBe(t('operate.waterfall.redock.held.tx'))
      await edit(true)
      expect(redockBar()?.textContent, 'edit mode, TX On: the card names a hold that is not what keeps it').toBe(plain())
      r.rerender(<Ft snap={snapOf()} />)
      await act(async () => {})
      expect(redockBar()?.textContent, 'edit mode, TX Off: the card is still there').toBe(plain())
      await edit(false)
      expect(redockBar(), 'edit mode ended: the room is back').toBeNull()
      expect(head()).toEqual(['radioLine'])
    })

    it('edit mode with TX On, nothing on the air: the ⧉ frees nothing, for the board is drawn as saved', async () => {
      const r = render(<Ft snap={snapOf({ txEnabled: true })} />)
      await act(async () => {})
      await edit(true)
      await popOut()
      expect(head(), 'edit mode: the head changed').toEqual(['radioLine', 'waterfall'])
      expect(redockBar()?.textContent).toBe(plain())
      await edit(false)
      expect(redockBar()?.textContent, 'edit mode ended, TX On: the card says what holds it').toBe(t('operate.waterfall.redock.held.tx'))
      r.rerender(<Ft snap={snapOf()} />)
      await act(async () => {})
      expect(head()).toEqual(['radioLine'])
    })
  })

  // TX ON WITH NOTHING ON THE AIR (the operator's decision): the ⧉ frees the room at the click, and after that nothing
  // the radio does moves the head again. Every factory board, as the TX Off sweep above.
  for (const board of factoryBoards('ft')) {
    it(`${board.id}: popped with TX On and nothing on the air, the room is free at once, and no over moves it after`, async () => {
      localStorage.setItem('nexus.boards.place', JSON.stringify({ v: 1, places: { ft: board.id } }))
      const r = render(<Ft snap={snapOf({ txEnabled: true })} />)
      await act(async () => {})
      expect([...head(), ...canvas()], 'docked: no waterfall on the board (the control)').toContain('waterfall')
      await popOut()
      const free = [head(), cells()]
      expect([...head(), ...canvas()], 'popped: the waterfall still stands on the board').not.toContain('waterfall')
      expect(redockBar(), 'popped: the dashed card stands in the waterfall’s place').toBeNull()
      expect(chip()).not.toBeNull()
      expect(stops()).toBe(1)
      for (const next of [{ txEnabled: true, transmitting: true }, { txEnabled: true }, {}, { txEnabled: true }]) {
        r.rerender(<Ft snap={snapOf(next)} />)
        await act(async () => {})
        expect([head(), cells()], `${JSON.stringify(next)}: the board moved`).toEqual(free)
      }
    })
  }

  it('re-added in the canvas and popped with TX On and nothing on the air, its cell closes at once', async () => {
    const r = render(<Ft snap={snapOf()} />)
    await act(async () => {})
    await tickWaterfall()
    const unticked = cells()
    await tickWaterfall()
    r.rerender(<Ft snap={snapOf({ txEnabled: true })} />)
    await act(async () => {})
    await popOut()
    expect(cells(), 'the canvas is not drawn as the board without the waterfall').toEqual(unticked)
  })

  // Whatever is on the air at the click keeps the head, and its end does not free it while TX is On.
  for (const [what, on] of [
    ['an over', { transmitting: true }],
    ['the radio keyed by itself', { rigKeyed: true }],
    ['a tune carrier', { tuning: true }],
    ['another transmission', { txBusyReason: 'Another transmission is in flight — stop it first' }],
  ] as const) {
    it(`popped with TX On during ${what}: the head stays, through its end, until TX Off`, async () => {
      const r = render(<Ft snap={snapOf({ txEnabled: true, ...on })} />)
      await act(async () => {})
      await popOut()
      expect(head(), 'the head changed on the air').toEqual(['radioLine', 'waterfall'])
      r.rerender(<Ft snap={snapOf({ txEnabled: true })} />)
      await act(async () => {})
      expect(head(), 'it ended, TX On: the head changed without a click').toEqual(['radioLine', 'waterfall'])
      r.rerender(<Ft snap={snapOf()} />)
      await act(async () => {})
      expect(head(), 'TX Off').toEqual(['radioLine'])
    })
  }

  it('held after an over, two clicks free it with TX On: the card re-docks in place, then the ⧉', async () => {
    const r = render(<Ft snap={snapOf({ txEnabled: true, transmitting: true })} />)
    await act(async () => {})
    await popOut()
    r.rerender(<Ft snap={snapOf({ txEnabled: true })} />)
    await act(async () => {})
    await act(async () => void fireEvent.click(redockBar()!))
    expect(head()).toEqual(['radioLine', 'waterfall'])
    await popOut()
    expect(head()).toEqual(['radioLine'])
  })

  // UNDO, RESET AND THE OTHER FT WINDOW wait for TX Off: the head stays as it stands.
  it('TX On with nothing on the air: a record changed by anything but the operator’s pop-out or re-dock moves nothing until TX Off', async () => {
    const r = render(<Ft snap={snapOf({ txEnabled: true })} />)
    await act(async () => {})
    await act(async () => record('popped')) // Undo of a re-dock; the other FT window's ⧉
    expect(head(), 'popped by the record: the head changed').toEqual(['radioLine', 'waterfall'])
    expect(redockBar()?.textContent).toBe(t('operate.waterfall.redock.held.tx'))
    await act(async () => record('docked')) // Reset, Undo of the pop-out
    expect(head()).toEqual(['radioLine', 'waterfall'])
    await popOut()
    expect(head()).toEqual(['radioLine'])
    await act(async () => record('docked'))
    expect(head(), 'Undo or Reset: the head changed with TX On').toEqual(['radioLine'])
    expect(chip()?.title, 'the chip does not say when it returns').toBe(t('operate.waterfall.redock.waitTitle'))
    r.rerender(<Ft snap={snapOf()} />)
    await act(async () => {})
    expect(head(), 'TX Off: it is back').toEqual(['radioLine', 'waterfall'])
  })

  // RE-DOCK WITH TX ON (the operator's decision, the pop-out's twin): nothing on the air, the waterfall is back at once.
  const REDOCKS = [
    ['the re-dock chip', async () => act(async () => void fireEvent.click(chip()!))],
    ['the window closed', () => windowClosed()],
  ] as const
  for (const [how, redock] of REDOCKS) {
    for (const board of factoryBoards('ft')) {
      it(`${board.id}: ${how} with TX On and nothing on the air, the waterfall is back at once, and no over moves it after`, async () => {
        localStorage.setItem('nexus.boards.place', JSON.stringify({ v: 1, places: { ft: board.id } }))
        const r = render(<Ft snap={snapOf({ txEnabled: true })} />)
        await act(async () => {})
        const docked = [head(), cells()]
        await popOut()
        expect([...head(), ...canvas()], 'popped (the control)').not.toContain('waterfall')
        await redock()
        expect([head(), cells()], 'the waterfall is not back where it stood').toEqual(docked)
        expect(chip()).toBeNull()
        expect(redockBar()).toBeNull()
        expect(stops()).toBe(1)
        for (const next of [{ txEnabled: true, transmitting: true }, { txEnabled: true }, {}, { txEnabled: true }]) {
          r.rerender(<Ft snap={snapOf(next)} />)
          await act(async () => {})
          expect([head(), cells()], `${JSON.stringify(next)}: the board moved`).toEqual(docked)
        }
      })
    }

    for (const [what, on] of [
      ['an over', { transmitting: true }],
      ['the radio keyed by itself', { rigKeyed: true }],
      ['a tune carrier', { tuning: true }],
      ['another transmission', { txBusyReason: 'Another transmission is in flight — stop it first' }],
    ] as const) {
      it(`${how} with TX On during ${what}: nothing moves, nor when it ends; Re-dock pressed then brings the waterfall back`, async () => {
        const r = render(<Ft snap={snapOf({ txEnabled: true })} />)
        await act(async () => {})
        await popOut()
        r.rerender(<Ft snap={snapOf({ txEnabled: true, ...on })} />)
        await act(async () => {})
        await redock()
        expect(head(), 'the head changed on the air').toEqual(['radioLine'])
        expect(chip()?.title).toBe(t('operate.waterfall.redock.waitTitle'))
        await act(async () => void fireEvent.click(chip()!))
        expect(head(), 'Re-dock pressed again on the air: the head changed').toEqual(['radioLine'])
        r.rerender(<Ft snap={snapOf({ txEnabled: true })} />)
        await act(async () => {})
        expect(head(), 'it ended, TX On: the head changed without a click').toEqual(['radioLine'])
        const wrote = writes.length
        await act(async () => void fireEvent.click(chip()!))
        expect(head(), 'nothing on the air: Re-dock did not bring it back').toEqual(['radioLine', 'waterfall'])
        expect(writes.length, 'already docked: the record was written again, which loses the change Undo would take back').toBe(wrote)
      })
    }
  }

  // THE CLICK AND THE START OF AN OVER IN THE SAME MOMENT, on a simulated clock: the over starts at 1000 ms, the screen
  // reads the station every 300 ms (so it learns of the over up to 300 ms late; here at 1200), and the ⧉, or Re-dock, is
  // pressed at moments around it. The click decides on the state the screen has. Pressed before 1200 the head moves in
  // that same moment, and pressed after, not at all; either way nothing moves later, when a hand may be going for Stop TX.
  for (const which of ['the ⧉', 'Re-dock'] as const) {
    it(`the over starts as ${which} is pressed: the head moves at the click or not at all, never after it`, async () => {
      vi.useFakeTimers()
      try {
        const moved: string[] = []
        for (const press of [800, 990, 1000, 1010, 1100, 1190, 1200, 1210, 1400]) {
          const over = (at: number) => at >= 1000 && at < 1900
          let now = 0
          const r = render(<Ft snap={snapOf({ txEnabled: true })} />)
          const out = () => act(() => void fireEvent.click(screen.getByRole('button', { name: 'pop out' })))
          if (which === 'Re-dock') out()
          const poll = setInterval(() => r.rerender(<Ft snap={snapOf({ txEnabled: true, transmitting: over(now) })} />), 300)
          const changes: number[] = []
          let was = JSON.stringify(head())
          for (; now <= 2400; now += 10) {
            if (now === press) which === 'Re-dock' ? act(() => void fireEvent.click(chip()!)) : out()
            const is = JSON.stringify(head())
            if (is !== was) changes.push(now)
            was = is
            act(() => void vi.advanceTimersByTime(10))
          }
          clearInterval(poll)
          cleanup()
          const want = press < 1200 ? [press] : []
          if (JSON.stringify(changes) !== JSON.stringify(want)) moved.push(`pressed at ${press}: the head moved at ${JSON.stringify(changes)}, not ${JSON.stringify(want)}`)
        }
        expect(moved).toEqual([])
      } finally {
        vi.useRealTimers()
      }
    })
  }
})
