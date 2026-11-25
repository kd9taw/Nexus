// @vitest-environment jsdom
//
// THE FT SCREEN IN ITS BOARD FRAME (OperateCockpit `framed`, components/ftScreen, features/widgets/ft/ftBoards):
//   · ONE SET OF TRANSMIT CONTROLS. In the frame the dock draws Tx1–Tx6, Generate, Clear and Log QSO and the Tx
//     messages pane is never drawn, in either layout; in the cockpit (the pop-out) the pane draws them and the
//     dock is never drawn. Either way Stop TX, Tune, TX On, Hold Tx and each Tx row are on screen exactly once.
//   · THE FRAME'S ORDER: head, strip, canvas, dock, the strip and the dock direct children of the frame.
//   · THE BOARD TOOLS stand in the shell's row only while FT is the screen on screen, and the layout pick is
//     live on the air (the two boards' heads are one).
//   · SHOW AND HIDE STAY: ⊞ Panels in the row ticks what the board shows, each pane's ✕ hides it, and Reset is there.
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

import { OperateCockpit } from './OperateCockpit'
import { panelsWith } from './stop-line.testkit'
import { ShellSlotHost } from '../shell/shellSlots'
import { FULL_FEEDS, FULL_FT, FULL_LENT, resetWidgetStores } from '../features/widgets/widgets.testkit'
import { t } from '../i18n'
import type { AppSnapshot } from '../types'
import { OPERATE_PANELS, type OperatePanelId, type PanelLayoutApi } from '../features/panelState'
import { __resetBoardHostForTests, boardLibraryState, changeBoardLibrary, showBoard } from '../features/widgets/boardHost'
import { factoryBoards } from '../features/widgets/factoryBoards'
import { FT_ROSTER_BOARD } from '../features/widgets/ft/ftBoards'
import { WIDGET_CATALOG } from '../features/widgets/registry'
import { removeWidget } from '../features/boards/boardEdit'
import { copyOf, removeBoard, replaceBoard } from '../features/boards/boardLibrary'
import { widgetsOf, type Board } from '../features/boards/boardSchema'
import { __resetDurableForTest } from '../features/durableStore'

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
})
afterEach(() => {
  cleanup()
  resetWidgetStores(null)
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
  txEnabled: true,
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

function screenOf(opts: { framed: boolean; layout: 'classic' | 'roster'; active?: boolean; transmitting?: boolean; onLayoutMode?: (m: 'classic' | 'roster') => void; shell?: boolean; panels?: PanelLayoutApi<OperatePanelId> }) {
  return render(
    <>
      {opts.shell && <ShellSlotHost name="boardTools" className="shell-group board-tools" />}
      <OperateCockpit
        snap={snapOf({ transmitting: opts.transmitting ?? false })}
        theme="dark"
        tier="FT8"
        onTierChange={() => {}}
        bandPlan={[]}
        onSetFrequency={() => {}}
        onSourceChange={() => {}}
        onTune={() => {}}
        onCall={() => {}}
        onSetTxLevel={() => {}}
        onSetMode={() => {}}
        onSetTxEven={() => {}}
        onSetTxCycleAuto={() => {}}
        onResend={() => {}}
        onFreetext={() => {}}
        onLog={() => {}}
        onOverrideTx={() => {}}
        onHaltTx={() => {}}
        onSetTxEnabled={() => {}}
        onSetTune={() => {}}
        onSetHoldTxFreq={() => {}}
        roster={<div data-testid="stations-roster" />}
        needByCall={new Map()}
        selectedCall={null}
        onSelect={() => {}}
        layoutMode={opts.layout}
        onLayoutMode={opts.onLayoutMode ?? (() => {})}
        panels={opts.panels ?? panelsWith<OperatePanelId>([...(OPERATE_PANELS.defaultRemoved ?? [])])}
        active={opts.active ?? true}
        framed={opts.framed}
      />
    </>,
  )
}

/** Each control that keys or stops on this screen, by its accessible name, and how many are drawn. */
function census() {
  const count = (name: RegExp) => screen.queryAllByRole('button', { name }).length
  return {
    stop: count(/^stop tx$/i),
    tune: count(/^tune$/i),
    hold: count(/^hold tx$/i),
    rows: [1, 2, 3, 4, 5, 6].map((n) => count(new RegExp(`^tx ${n}\\b`, 'i'))),
    generate: count(new RegExp(`^${t('operate.tx.generate.label')}$`, 'i')),
  }
}

describe('one set of transmit controls on the FT screen, in either form and either layout', () => {
  for (const layout of ['roster', 'classic'] as const) {
    it(`the frame (${layout}): the dock, never the Tx messages pane; every control once`, async () => {
      const { container } = screenOf({ framed: true, layout })
      await act(async () => {})
      expect(container.querySelectorAll('.ft-dock').length).toBe(1)
      expect(container.querySelector('.tx-panel'), 'the Tx messages pane drew beside the dock').toBeNull()
      expect(census()).toEqual({ stop: 1, tune: 1, hold: 1, rows: [1, 1, 1, 1, 1, 1], generate: 1 })
    })
  }

  it('the cockpit (the pop-out), Classic: the Tx messages pane, never the dock; every control once', async () => {
    const { container } = screenOf({ framed: false, layout: 'classic' })
    await act(async () => {})
    expect(container.querySelector('.ft-dock'), 'the dock drew beside the Tx messages pane').toBeNull()
    expect(container.querySelectorAll('.tx-panel').length).toBe(1)
    expect(census()).toEqual({ stop: 1, tune: 1, hold: 1, rows: [1, 1, 1, 1, 1, 1], generate: 1 })
  })
})

describe('the frame', () => {
  it('stands as the screen’s <main>: head, strip, canvas, dock, the strip and the dock its own children', async () => {
    const { container } = screenOf({ framed: true, layout: 'roster' })
    await act(async () => {})
    const frame = container.querySelector<HTMLElement>('main.board-frame[data-frame="ft"]')!
    expect(frame).not.toBeNull()
    const kids = [...frame.children].map((k) => k.className.split(' ')[0])
    expect(kids[0]).toBe('board-head')
    const strip = frame.querySelector('.op-btn.stop')!.closest('.cockpit-ftstrip, .cockpit-txstrip')!
    expect(strip.parentElement, 'the strip is not a direct child of the frame').toBe(frame)
    expect(frame.querySelector('.ft-dock')!.parentElement, 'the dock is not a direct child of the frame').toBe(frame)
    expect(kids.indexOf('board-canvas')).toBeGreaterThan([...frame.children].indexOf(strip))
    expect(frame.lastElementChild!.classList.contains('ft-dock')).toBe(true)
    // The head holds the radio line first, then the waterfall.
    expect([...frame.querySelectorAll<HTMLElement>('.board-head .board-widget')].map((w) => w.dataset.widget)).toEqual(['radioLine', 'waterfall'])
  })

  it('draws the layout pick’s board: Roster’s call roster, Classic’s Stations', async () => {
    const r = screenOf({ framed: true, layout: 'roster' })
    await act(async () => {})
    const widgets = () => [...r.container.querySelectorAll<HTMLElement>('.board-canvas .board-widget')].map((w) => w.dataset.widget)
    expect(widgets()).toContain('callRoster')
    expect(widgets()).not.toContain('stations')
    cleanup()
    screenOf({ framed: true, layout: 'classic' })
    await act(async () => {})
    expect([...document.querySelectorAll<HTMLElement>('.board-canvas .board-widget')].map((w) => w.dataset.widget)).toContain('stations')
  })
})

describe('the board tools in the shell’s row', () => {
  const tools = () => document.querySelector('[data-shell-slot="boardTools"]')

  it('only while FT is the screen on screen', async () => {
    screenOf({ framed: true, layout: 'roster', active: false, shell: true })
    await act(async () => {})
    expect(tools(), 'a hidden FT drew into the row').toBeNull()
    cleanup()
    screenOf({ framed: true, layout: 'roster', active: true, shell: true })
    await act(async () => {})
    expect(tools()).not.toBeNull()
  })

  it('the layout pick calls the host once, on the air as off it (both boards stand under one head)', async () => {
    const onLayoutMode = vi.fn()
    screenOf({ framed: true, layout: 'roster', shell: true, onLayoutMode, transmitting: true })
    await act(async () => {})
    const pick = screen.getByRole('button', { name: t('operate.header.layout.classic.label') }) as HTMLButtonElement
    expect(pick.disabled).toBe(false)
    fireEvent.click(pick)
    expect(onLayoutMode.mock.calls).toEqual([['classic']])
  })
})

describe('show and hide stay: ⊞ Panels in the shell’s row, each pane’s ✕, and Reset', () => {
  const widgets = () => [...document.querySelectorAll<HTMLElement>('main.board-frame .board-widget')].map((w) => w.dataset.widget)
  it('the list ticks what the board shows; an untick and a pane’s ✕ write the same record; Reset is there', async () => {
    const set = vi.fn()
    const reset = vi.fn()
    const removed: OperatePanelId[] = [...(OPERATE_PANELS.defaultRemoved ?? [])]
    const panels = { ...panelsWith<OperatePanelId>(removed), setPanelState: set, reset }
    screenOf({ framed: true, layout: 'roster', shell: true, panels })
    await act(async () => {})
    fireEvent.click(screen.getByRole('button', { name: /^⊞ panels/i }))
    const tick = screen.getByRole('checkbox', { name: 'Band Activity' }) as HTMLInputElement
    expect(tick.checked).toBe(true)
    expect(screen.queryByRole('checkbox', { name: 'Tx Messages' }), 'a tick for the Tx rows, which are always in the dock').toBeNull()
    fireEvent.click(tick)
    expect(set).toHaveBeenLastCalledWith('bandActivity', 'removed')
    expect(screen.getByRole('button', { name: t('panels.reset') })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: t('panels.reset') }))
    expect(reset).toHaveBeenCalledTimes(1)
    set.mockClear()
    fireEvent.click(screen.getByRole('button', { name: /^Hide Call Roster/ }))
    expect(set).toHaveBeenLastCalledWith('callRoster', 'removed')
  })

  it('what the record hides is off the board, and what it ticks on is on it', async () => {
    const removed: OperatePanelId[] = ['bandActivity', 'recent', 'stats', 'txMetersPane', ...((OPERATE_PANELS.defaultRemoved ?? []).filter((id) => id !== 'rfScope'))]
    screenOf({ framed: true, layout: 'roster', panels: panelsWith<OperatePanelId>(removed) })
    await act(async () => {})
    expect(widgets()).not.toContain('bandActivity')
    expect(widgets()).toContain('rfScope')
  })
})

describe('the operator’s own board, once one is picked for FT, is what the frame draws', () => {
  const widgets = () => [...document.querySelectorAll<HTMLElement>('main.board-frame .board-widget')].map((w) => w.dataset.widget)
  const stored = () => (boardLibraryState().library.homes.ft?.boards ?? []).find((b) => b.id === 'mine')!
  const ctx = { catalog: WIDGET_CATALOG, home: 'ft' }
  /** "Mine": a copy of Roster, shaped by `edit`, picked for FT in this window. */
  function pickOwn(edit: (b: Board) => Board = (b) => b) {
    changeBoardLibrary((l) => {
      const made = copyOf(l, 'ft', FT_ROSTER_BOARD, 'Mine', factoryBoards('ft'))
      if (!made.ok) throw new Error(made.reason)
      const saved = replaceBoard(made.library, 'ft', edit(made.board))
      if (!saved.ok) throw new Error(saved.reason)
      return saved.library
    })
    showBoard('ft', 'mine')
  }
  const off = (b: Board, ...keys: string[]) =>
    keys.reduce((cur, k) => {
      const res = removeWidget(cur, k, ctx)
      if (!res.ok) throw new Error(`${k}: ${res.reason}`)
      return res.board
    }, b)

  beforeEach(() => {
    __resetDurableForTest()
    __resetBoardHostForTests()
  })

  it('the board as stored, whatever this window’s panel record hides or ticks on', async () => {
    pickOwn((b) => off(b, 'callRoster'))
    // The record hides Band Activity and ticks the RF scope on: neither is the board's, so neither applies.
    const removed: OperatePanelId[] = ['bandActivity', ...((OPERATE_PANELS.defaultRemoved ?? []).filter((id) => id !== 'rfScope'))]
    screenOf({ framed: true, layout: 'classic', panels: panelsWith<OperatePanelId>(removed) })
    await act(async () => {})
    expect(widgets()).toContain('bandActivity')
    expect(widgets()).not.toContain('callRoster')
    expect(widgets()).not.toContain('rfScope')
    // …and not Classic's board either, though the layout pick says Classic: the place shows the board picked.
    expect(widgets()).not.toContain('stations')
    expect(document.querySelector('main.board-frame .board-canvas')!.getAttribute('data-board')).toBe('mine')
  })

  it('a pane’s tick in ⊞ Panels and its ✕ read and write THE BOARD, and this window’s record is not written', async () => {
    pickOwn()
    const set = vi.fn()
    const panels = { ...panelsWith<OperatePanelId>([...(OPERATE_PANELS.defaultRemoved ?? [])]), setPanelState: set }
    screenOf({ framed: true, layout: 'roster', shell: true, panels })
    await act(async () => {})
    expect(widgets()).toContain('bandActivity')
    fireEvent.click(screen.getByRole('button', { name: /^⊞ panels/i }))
    const tick = () => screen.getByRole('checkbox', { name: 'Band Activity' }) as HTMLInputElement
    expect(tick().checked).toBe(true)
    // The RF scope is on no size of this board: its tick is off, whatever the record says.
    expect((screen.getByRole('checkbox', { name: t('rfScope.title') }) as HTMLInputElement).checked).toBe(false)
    await act(async () => void fireEvent.click(tick()))
    expect(widgetsOf(stored())).not.toContain('bandActivity')
    expect(widgets()).not.toContain('bandActivity')
    expect(tick().checked).toBe(false)
    await act(async () => void fireEvent.click(tick()))
    expect(widgetsOf(stored())).toContain('bandActivity')
    expect(widgets()).toContain('bandActivity')
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: /^Hide Call Roster/ })))
    expect(widgetsOf(stored())).not.toContain('callRoster')
    expect(set.mock.calls.filter(([id]) => ['bandActivity', 'callRoster', 'rfScope'].includes(id as string)), 'the panel record was written for a board pane').toEqual([])
    // No entry for the Tx rows, on an own board as on a factory one.
    expect(screen.queryByRole('checkbox', { name: 'Tx Messages' })).toBeNull()
  })

  it('every transmit control is on screen once, in the strip and the dock, WHATEVER the board holds: with every pane taken off it, and on the air', async () => {
    const full = () => census()
    screenOf({ framed: true, layout: 'roster' })
    await act(async () => {})
    const factory = full()
    cleanup()
    // Every widget off the board, the head's too: the emptiest board a tick sequence can leave.
    pickOwn((b) => off(b, ...widgetsOf(b)))
    expect(widgetsOf(stored())).toEqual([])
    for (const transmitting of [false, true]) {
      screenOf({ framed: true, layout: 'roster', transmitting })
      await act(async () => {})
      expect(widgets()).toEqual([])
      expect(full(), transmitting ? 'on the air' : 'idle').toEqual(factory)
      expect(full()).toEqual({ stop: 1, tune: 1, hold: 1, rows: [1, 1, 1, 1, 1, 1], generate: 1 })
      // The frame's own children, in the frame's order: the strip (Stop TX in it), the canvas, the dock (the Tx rows in it).
      const frame = document.querySelector('main.board-frame[data-frame="ft"]')!
      const kids = [...frame.children].filter((k) => !k.classList.contains('board-head'))
      expect(kids.length).toBe(3)
      expect(kids[0].contains(screen.getByRole('button', { name: /^stop tx$/i }))).toBe(true)
      expect(kids[1].classList.contains('board-canvas')).toBe(true)
      expect(kids[2].contains(screen.getByRole('button', { name: /^tx 6\b/i }))).toBe(true)
      for (const b of screen.getAllByRole('button', { name: /^stop tx$|^tune$|^tx [1-6]\b/i })) expect(b.closest('.board-canvas, .board-head, .board-widget'), b.textContent ?? '').toBeNull()
      cleanup()
    }
  })

  it('a board another window deleted falls back to the factory board of the layout pick, as drawn from the record', async () => {
    pickOwn((b) => off(b, 'callRoster'))
    changeBoardLibrary((l) => {
      const res = removeBoard(l, 'ft', 'mine')
      return res.ok ? res.library : null
    })
    screenOf({ framed: true, layout: 'roster' })
    await act(async () => {})
    expect(widgets()).toContain('callRoster')
    expect(document.querySelector('main.board-frame .board-canvas')!.getAttribute('data-board')).toBe('factory:ft-roster')
  })
})

describe('Needed on this band: its tick says whether it stands at the width on screen', () => {
  const widgets = () => [...document.querySelectorAll<HTMLElement>('main.board-frame .board-widget')].map((w) => w.dataset.widget)
  const tick = () => screen.getByRole('checkbox', { name: t('neededBand.title') }) as HTMLInputElement
  const recordOf = (state: Partial<Record<OperatePanelId, 'docked' | 'removed'>>) => {
    const set = vi.fn()
    const base = panelsWith<OperatePanelId>([...(OPERATE_PANELS.defaultRemoved ?? [])])
    return { set, panels: { ...base, layout: { v: 1 as const, state, share: {} }, stateOf: (id: OperatePanelId) => state[id] ?? base.stateOf(id), setPanelState: set } }
  }
  afterEach(() => document.documentElement.removeAttribute('data-viewport'))

  it('with no choice made: on the Roster board from lg and ticked; at md off the board and unticked, one tick adds it', async () => {
    for (const [vp, on] of [['lg', true], ['md', false]] as const) {
      document.documentElement.setAttribute('data-viewport', vp)
      const { set, panels } = recordOf({})
      screenOf({ framed: true, layout: 'roster', shell: true, panels })
      await act(async () => {})
      expect(widgets().includes('neededBand'), vp).toBe(on)
      // Off the board by its width is not "hidden" by the operator: the button counts nothing.
      expect(screen.getByRole('button', { name: /^⊞ panels/i }).textContent, vp).toBe(t('panels.button'))
      fireEvent.click(screen.getByRole('button', { name: /^⊞ panels/i }))
      expect(tick().checked, vp).toBe(on)
      fireEvent.click(tick())
      expect(set, vp).toHaveBeenLastCalledWith('neededBand', on ? 'removed' : 'docked')
      cleanup()
    }
  })

  it('ticked on, it stands at md too (the second column); unticked, nowhere; Classic holds it only once ticked', async () => {
    for (const [layout, state, vp, on] of [
      ['roster', { neededBand: 'docked' }, 'md', true],
      ['roster', { neededBand: 'removed' }, 'lg', false],
      ['classic', {}, 'lg', false],
      ['classic', { neededBand: 'docked' }, 'lg', true],
    ] as const) {
      document.documentElement.setAttribute('data-viewport', vp)
      screenOf({ framed: true, layout, shell: true, panels: recordOf(state).panels })
      await act(async () => {})
      expect(widgets().includes('neededBand'), `${layout} ${vp} ${JSON.stringify(state)}`).toBe(on)
      fireEvent.click(screen.getByRole('button', { name: /^⊞ panels/i }))
      expect(tick().checked).toBe(on)
      cleanup()
    }
  })

  it('the old cockpit (the pop-out) lists it nowhere', async () => {
    screenOf({ framed: false, layout: 'roster', shell: true })
    await act(async () => {})
    expect(document.querySelector('.needed-band')).toBeNull()
    const menu = screen.queryAllByRole('button', { name: /^⊞ panels/i })
    for (const b of menu) fireEvent.click(b)
    expect(screen.queryByRole('checkbox', { name: t('neededBand.title') })).toBeNull()
  })
})
