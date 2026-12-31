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
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'

vi.mock('../api', async (importOriginal) =>
  (await import('./stop-line.api.testkit')).stopLineApi(await importOriginal<Record<string, unknown>>()),
)
vi.mock('../toast', () => ({
  pushToast: vi.fn(),
  withErrorToast: vi.fn(async (action: () => Promise<unknown>) => action()),
}))
vi.mock('./Waterfall', () => ({ Waterfall: () => <div className="waterfall-wrap" /> }))
vi.mock('./SpotDialog', () => ({ SpotDialog: () => null }))
// A box's body is a Conditions box and holds no transmit control (DashRail.test.tsx places every one of them); stubbed,
// so a box on a board is its frame, its picker and its ✕, which are real.
vi.mock('./panes/BoxBody', () => ({ BoxBody: () => <div data-testid="box-body-stub" /> }))

import { OperateCockpit } from './OperateCockpit'
import { boxSource, panelsWith } from './stop-line.testkit'
import type { BoxSource } from './panes/CockpitBox'
import { ShellSlotHost } from '../shell/shellSlots'
import { FULL_FEEDS, FULL_FT, FULL_LENT, resetWidgetStores } from '../features/widgets/widgets.testkit'
import { t } from '../i18n'
import type { AppSnapshot } from '../types'
import { OPERATE_PANELS, type OperatePanelId, type PanelLayoutApi } from '../features/panelState'
import { __resetBoardHostForTests, boardLibraryState, changeBoardLibrary, showBoard } from '../features/widgets/boardHost'
import { loadBoardPlaces } from '../features/boards/boardStore'
import { pushToast } from '../toast'
import { factoryBoards } from '../features/widgets/factoryBoards'
import { FT_ROSTER_BOARD } from '../features/widgets/ft/ftBoards'
import { __resetBoardEditForTests, boardEditPlace, enterBoardEdit, mountBoardEditBar, undoBoardEdit } from './boardEditSession'
import { requiredOn, EVERYTHING_GOES } from './ownBoard.testkit'
import { addWidget, removeWidget } from '../features/boards/boardEdit'
import { copyOf, removeBoard, replaceBoard } from '../features/boards/boardLibrary'
import { widgetsOf, type Board } from '../features/boards/boardSchema'
import { __resetDurableForTest } from '../features/durableStore'
import { __resetLayoutForTests } from '../features/layout'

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

/** Open Boards ▾ as the keyboard does (the menu primitive opens on a key or a pointer press, not a bare click). */
async function openBoards() {
  fireEvent.keyDown(screen.getByRole('button', { name: new RegExp(`^${t('boards.menu.button')}`) }), { key: 'Enter' })
  return screen.findByRole('menu')
}
const exact = (label: string) => new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`)
const last = <T,>(xs: readonly T[]): T => xs[xs.length - 1]

/** The framed FT screen on Roster with a snapshot of the test's own (for a rerender with another one). */
function FramedFt({ snap, onLayoutMode, panels, boxes }: { snap: AppSnapshot; onLayoutMode: (m: 'classic' | 'roster') => void; panels?: PanelLayoutApi<OperatePanelId>; boxes?: BoxSource }) {
  const noop = () => {}
  return (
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
      onLayoutMode={onLayoutMode}
      panels={panels ?? panelsWith<OperatePanelId>([...(OPERATE_PANELS.defaultRemoved ?? [])])}
      boxes={boxes}
      active
      framed
    />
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

  it('a factory board’s pick calls the host once and is remembered as the place’s board', async () => {
    const onLayoutMode = vi.fn()
    screenOf({ framed: true, layout: 'roster', shell: true, onLayoutMode })
    await act(async () => {})
    const pick = screen.getByRole('button', { name: t('operate.header.layout.classic.label') }) as HTMLButtonElement
    expect(pick.disabled).toBe(false)
    expect(screen.getByRole('button', { name: t('operate.header.layout.roster.label') }).getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(pick)
    expect(onLayoutMode.mock.calls).toEqual([['classic']])
    expect(loadBoardPlaces().places.ft).toBe('factory:ft-classic')
  })

  it('the pick between the two factory boards is live on the air, as it always was (both stand under one head)', async () => {
    const onLayoutMode = vi.fn()
    screenOf({ framed: true, layout: 'roster', shell: true, onLayoutMode, transmitting: true })
    await act(async () => {})
    const pick = screen.getByRole('button', { name: t('operate.header.layout.classic.label') }) as HTMLButtonElement
    expect(pick.disabled).toBe(false)
    fireEvent.click(pick)
    expect(onLayoutMode.mock.calls).toEqual([['classic']])
  })

  it('NOT ON THE AIR: nothing is made, renamed, deleted or restored, and a board of the operator’s own is neither shown nor left; each says why', async () => {
    __resetDurableForTest()
    __resetBoardHostForTests()
    // A board of the operator's own exists, and the factory board is on screen.
    changeBoardLibrary((l) => {
      const made = copyOf(l, 'ft', FT_ROSTER_BOARD, 'Mine', factoryBoards('ft'))
      if (!made.ok) throw new Error(made.reason)
      return made.library
    })
    const onLayoutMode = vi.fn()
    const r = screenOf({ framed: true, layout: 'roster', shell: true, onLayoutMode, transmitting: true })
    await act(async () => {})
    const mine = () => screen.getByRole('button', { name: 'Mine' }) as HTMLButtonElement
    expect(mine().disabled).toBe(true)
    expect(mine().title).toBe(t('boards.lock.air'))
    fireEvent.click(mine())
    expect(loadBoardPlaces().places.ft).toBeUndefined()
    await openBoards()
    for (const label of [t('boards.menu.duplicate'), t('boards.menu.newBlank'), t('boards.menu.rename'), t('boards.menu.delete'), t('boards.menu.restore'), 'Mine']) {
      const item = screen.getByRole('menuitem', { name: exact(label) })
      expect(item.getAttribute('aria-disabled'), label).toBe('true')
      expect(item.textContent, label).toContain(t('boards.lock.air'))
      fireEvent.click(item)
    }
    expect(boardLibraryState().library.homes.ft!.boards.map((b) => b.id), 'a board was made or deleted on the air').toEqual(['mine'])
    expect(loadBoardPlaces().places.ft).toBeUndefined()
    expect(census()).toEqual({ stop: 1, tune: 1, hold: 1, rows: [1, 1, 1, 1, 1, 1], generate: 1 })
    r.unmount()
    // On the own board, on the air: the factory boards are not one click away either (its head may be another height).
    showBoard('ft', 'mine')
    screenOf({ framed: true, layout: 'roster', shell: true, onLayoutMode, transmitting: true })
    await act(async () => {})
    const classic = screen.getByRole('button', { name: t('operate.header.layout.classic.label') }) as HTMLButtonElement
    expect(classic.disabled).toBe(true)
    fireEvent.click(classic)
    expect(loadBoardPlaces().places.ft).toBe('mine')
    expect(onLayoutMode).not.toHaveBeenCalled()
  })

  it('A RUNNING CONTEST LOCKS THE OPERATOR’S OWN BOARDS until they are unlocked on purpose, for that contest', async () => {
    __resetDurableForTest()
    __resetBoardHostForTests()
    changeBoardLibrary((l) => {
      const made = copyOf(l, 'ft', FT_ROSTER_BOARD, 'Mine', factoryBoards('ft'))
      if (!made.ok) throw new Error(made.reason)
      return made.library
    })
    const onLayoutMode = vi.fn()
    const view = (running: boolean) => (
      <>
        <ShellSlotHost name="boardTools" className="shell-group board-tools" />
        <FramedFt snap={{ ...snapOf(), fieldDay: running ? { running: true, state: 'running', log: [], composing: [], operators: [] } : null } as unknown as AppSnapshot} onLayoutMode={onLayoutMode} />
      </>
    )
    const r = render(view(true))
    await act(async () => {})
    const mine = () => screen.getByRole('button', { name: 'Mine' }) as HTMLButtonElement
    expect(mine().disabled).toBe(true)
    expect(mine().title).toBe(t('boards.lock.contest'))
    // The pick between the two factory boards stays live, as it was.
    expect((screen.getByRole('button', { name: t('operate.header.layout.classic.label') }) as HTMLButtonElement).disabled).toBe(false)
    await openBoards()
    await act(async () => void fireEvent.click(screen.getByRole('menuitem', { name: t('boards.lock.contest.unlock') })))
    expect(mine().disabled).toBe(false)
    await act(async () => void fireEvent.click(mine()))
    expect(loadBoardPlaces().places.ft).toBe('mine')
    // The contest ends and another starts: locked again (the board on screen keeps its mark).
    r.rerender(view(false))
    await act(async () => {})
    r.rerender(view(true))
    await act(async () => {})
    expect((screen.getByRole('button', { name: t('operate.header.layout.classic.label') }) as HTMLButtonElement).disabled).toBe(true)
  })
})

describe('Boards ▾: a board of the operator’s own, made, shown, renamed, deleted and put back', () => {
  const widgets = () => [...document.querySelectorAll<HTMLElement>('main.board-frame .board-widget')].map((w) => w.dataset.widget)
  const own = () => boardLibraryState().library.homes.ft?.boards ?? []
  const choose = async (label: string) => {
    await openBoards()
    // Found, not assumed: a dialog that has just closed gives the page back to the menu a moment later.
    const item = await screen.findByRole('menuitem', { name: exact(label) })
    await act(async () => void fireEvent.click(item))
  }

  beforeEach(() => {
    __resetDurableForTest()
    __resetBoardHostForTests()
    vi.mocked(pushToast).mockClear()
  })

  it('Duplicate on a factory board makes "My Roster" from the board ON SCREEN (what this window hides is hidden on it), shows it, and pins it beside the factory boards', async () => {
    const removed: OperatePanelId[] = ['bandActivity', ...(OPERATE_PANELS.defaultRemoved ?? [])]
    screenOf({ framed: true, layout: 'roster', shell: true, panels: panelsWith<OperatePanelId>(removed) })
    await act(async () => {})
    const before = widgets()
    expect(before).not.toContain('bandActivity')
    await choose(t('boards.menu.duplicate'))
    expect(own().map((b) => [b.id, b.name, b.base])).toEqual([['my-roster', t('boards.name.my', { name: t('operate.header.layout.roster.label') }), 'factory:ft-roster']])
    expect(loadBoardPlaces().places.ft).toBe('my-roster')
    expect(widgets()).toEqual(before)
    const pinned = screen.getByRole('button', { name: own()[0].name })
    expect(pinned.getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByRole('button', { name: t('operate.header.layout.roster.label') }).getAttribute('aria-pressed')).toBe('false')
    // The factory board is one click away, and so is the own one again.
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: t('operate.header.layout.roster.label') })))
    expect(loadBoardPlaces().places.ft).toBe('factory:ft-roster')
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: own()[0].name })))
    expect(loadBoardPlaces().places.ft).toBe('my-roster')
    expect(census()).toEqual({ stop: 1, tune: 1, hold: 1, rows: [1, 1, 1, 1, 1, 1], generate: 1 })
  })

  it('a factory board cannot be renamed or deleted, and Restore has nowhere to go from it', async () => {
    screenOf({ framed: true, layout: 'roster', shell: true })
    await act(async () => {})
    await openBoards()
    for (const label of [t('boards.menu.rename'), t('boards.menu.delete'), t('boards.menu.restore')]) {
      const item = screen.getByRole('menuitem', { name: exact(label) })
      expect(item.getAttribute('aria-disabled'), label).toBe('true')
      fireEvent.click(item)
    }
    expect(own()).toEqual([])
    expect(loadBoardPlaces().places.ft).toBeUndefined()
  })

  it('Rename asks one question and saves the cleaned name; Delete goes at once to the factory board it came from, with Undo', async () => {
    const onLayoutMode = vi.fn()
    screenOf({ framed: true, layout: 'classic', shell: true, onLayoutMode })
    await act(async () => {})
    await choose(t('boards.menu.duplicate'))
    expect(own()[0].base).toBe('factory:ft-classic')
    await choose(t('boards.menu.rename'))
    const box = screen.getByRole('textbox', { name: t('boards.rename.label') }) as HTMLInputElement
    expect(box.value).toBe(own()[0].name)
    fireEvent.change(box, { target: { value: '  Contest   run ' } })
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: t('boards.rename.save') })))
    expect(own().map((b) => [b.id, b.name])).toEqual([['my-classic', 'Contest run']])
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(screen.queryByRole('textbox', { name: t('boards.rename.label') })).toBeNull()
    await choose(t('boards.menu.delete'))
    expect(own()).toEqual([])
    expect(loadBoardPlaces().places.ft).toBe('factory:ft-classic')
    const [message, kind, ttl, opts] = last(vi.mocked(pushToast).mock.calls)
    expect([message, kind, ttl]).toEqual([t('boards.toast.deleted', { name: 'Contest run' }), 'info', 10_000])
    expect(opts!.actionLabel).toBe(t('boards.toast.undo'))
    await act(async () => opts!.action!())
    expect(own().map((b) => b.name)).toEqual(['Contest run'])
    expect(loadBoardPlaces().places.ft).toBe('my-classic')
  })

  it('a new blank board is the frame with nothing on its board: the head, the canvas and every transmit control as they stand', async () => {
    screenOf({ framed: true, layout: 'roster', shell: true })
    await act(async () => {})
    await choose(t('boards.menu.newBlank'))
    // Nothing but what every FT board holds: the radio line, which the gate keeps on every board of the screen.
    expect(own().map((b) => [b.name, b.frame, widgetsOf(b)])).toEqual([[t('boards.name.blank'), 'ft', requiredOn('ft')]])
    expect(widgets()).toEqual(requiredOn('ft'))
    expect(census()).toEqual({ stop: 1, tune: 1, hold: 1, rows: [1, 1, 1, 1, 1, 1], generate: 1 })
    // Restore factory board switches back and deletes nothing.
    await choose(t('boards.menu.restore'))
    expect(loadBoardPlaces().places.ft).toBe('factory:ft-roster')
    expect(own().length).toBe(1)
    expect(widgets()).toContain('callRoster')
  })

  it('the 25th board is refused in one line, and nothing is saved', async () => {
    changeBoardLibrary((l) => {
      let cur = l
      for (let i = 0; i < 24; i++) {
        const res = copyOf(cur, 'ft', FT_ROSTER_BOARD, `B${i}`, factoryBoards('ft'))
        if (!res.ok) throw new Error(res.reason)
        cur = res.library
      }
      return cur
    })
    screenOf({ framed: true, layout: 'roster', shell: true })
    await act(async () => {})
    await choose(t('boards.menu.duplicate'))
    expect(own().length).toBe(24)
    expect(last(vi.mocked(pushToast).mock.calls).slice(0, 2)).toEqual([t('boards.toast.full'), 'info'])
    expect(loadBoardPlaces().places.ft).toBeUndefined()
  })
})

describe('show and hide stay: ⊞ Panels in the shell’s row, each pane’s ✕, and Reset', () => {
  const widgets = () => [...document.querySelectorAll<HTMLElement>('main.board-frame .board-widget')].map((w) => w.dataset.widget)
  it('the list ticks what the board shows; THE FIRST UNTICK ON A FACTORY BOARD MAKES THE COPY ("My Roster" without that pane, shown, said in one line with Undo); the next ✕ writes that board; Reset is the factory board again', async () => {
    __resetDurableForTest()
    __resetBoardHostForTests()
    vi.mocked(pushToast).mockClear()
    const set = vi.fn()
    const reset = vi.fn()
    const removed: OperatePanelId[] = [...(OPERATE_PANELS.defaultRemoved ?? [])]
    const panels = { ...panelsWith<OperatePanelId>(removed), setPanelState: set, reset }
    screenOf({ framed: true, layout: 'roster', shell: true, panels })
    await act(async () => {})
    const own = () => boardLibraryState().library.homes.ft?.boards ?? []
    const before = widgets()
    fireEvent.click(screen.getByRole('button', { name: /^⊞ panels/i }))
    const tick = () => screen.getByRole('checkbox', { name: 'Band Activity' }) as HTMLInputElement
    expect(tick().checked).toBe(true)
    expect(screen.queryByRole('checkbox', { name: 'Tx Messages' }), 'a tick for the Tx rows, which are always in the dock').toBeNull()
    await act(async () => void fireEvent.click(tick()))
    // A board of the operator's own, from Roster, without the pane; the factory board and the record are untouched.
    const myName = t('boards.name.my', { name: t('operate.header.layout.roster.label') })
    expect(own().map((b) => [b.id, b.name, b.base])).toEqual([['my-roster', myName, 'factory:ft-roster']])
    expect(widgetsOf(own()[0]).sort()).toEqual(before.filter((w) => w !== 'bandActivity').sort())
    expect(loadBoardPlaces().places.ft).toBe('my-roster')
    expect(widgets()).toEqual(before.filter((w) => w !== 'bandActivity'))
    expect(tick().checked).toBe(false)
    expect(set, 'the window’s record was written for a board pane').not.toHaveBeenCalled()
    const [message, kind, ttl, opts] = last(vi.mocked(pushToast).mock.calls)
    expect([message, kind, ttl]).toEqual([t('boards.toast.copied', { name: myName, from: t('operate.header.layout.roster.label') }), 'info', 10_000])
    // The next change writes that board: no second copy.
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: /^Hide Call Roster/ })))
    expect(own().length).toBe(1)
    expect(widgetsOf(own()[0])).not.toContain('callRoster')
    expect(set).not.toHaveBeenCalled()
    // Reset: the stock layout. The record's own reset, and the factory board on screen again; the board is kept.
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: t('panels.reset') })))
    expect(reset).toHaveBeenCalledTimes(1)
    expect(loadBoardPlaces().places.ft).toBe('factory:ft-roster')
    expect(own().length).toBe(1)
    expect(widgets()).toEqual(before)
    // Undo of the copy takes it away (here after the fact: the board goes, the factory board stays on screen).
    await act(async () => opts!.action!())
    expect(own()).toEqual([])
    expect(loadBoardPlaces().places.ft).toBe('factory:ft-roster')
  })

  it('NOTHING ABOVE THE TRANSMIT STRIP CHANGES ON THE AIR: the waterfall’s tick is refused with the reason; a pane of the canvas still comes and goes, under the same head', async () => {
    __resetDurableForTest()
    __resetBoardHostForTests()
    vi.mocked(pushToast).mockClear()
    const set = vi.fn()
    const panels = { ...panelsWith<OperatePanelId>([...(OPERATE_PANELS.defaultRemoved ?? [])]), setPanelState: set }
    screenOf({ framed: true, layout: 'roster', shell: true, panels, transmitting: true })
    await act(async () => {})
    const head = () => [...document.querySelectorAll<HTMLElement>('main.board-frame .board-head .board-widget')].map((w) => w.dataset.widget)
    const before = widgets()
    const headBefore = head()
    expect(headBefore).toContain('waterfall')
    fireEvent.click(screen.getByRole('button', { name: /^⊞ panels/i }))
    for (const name of [t('operate.panel.waterfall'), t('rfScope.title')]) {
      await act(async () => void fireEvent.click(screen.getByRole('checkbox', { name })))
    }
    expect(boardLibraryState().library.homes.ft, 'a board was made for a head pane on the air').toBeUndefined()
    expect(set).not.toHaveBeenCalled()
    expect(widgets()).toEqual(before)
    expect(vi.mocked(pushToast).mock.calls.map((c) => c[0])).toEqual([t('boards.lock.air'), t('boards.lock.air')])
    // A pane of the canvas: its close button applies on the air, as it always did. The head is the same.
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: /^Hide Call Roster/ })))
    expect(widgets()).toEqual(before.filter((w) => w !== 'callRoster'))
    expect(head()).toEqual(headBefore)
    expect(census()).toEqual({ stop: 1, tune: 1, hold: 1, rows: [1, 1, 1, 1, 1, 1], generate: 1 })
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
  // (Nothing is held to the board here: these fixtures take the radio line off too, as a stored board may lack it.)
  const ctx = { catalog: EVERYTHING_GOES, home: 'ft' }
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

  // At md Roster's card is one line over the roster, under a key of its own on the board (ftBoards `withExtras`).
  for (const how of ['tick', '✕'] as const)
    it(`the callsign card goes with its ${how} at the 1366 width too, on the board another pane's untick made`, async () => {
      document.documentElement.setAttribute('data-viewport', 'md')
      try {
        const panels = panelsWith<OperatePanelId>((OPERATE_PANELS.defaultRemoved ?? []).filter((id) => id !== 'recall'))
        screenOf({ framed: true, layout: 'roster', shell: true, panels })
        await act(async () => {})
        fireEvent.click(screen.getByRole('button', { name: /^⊞ panels/i }))
        const tick = (name: string) => screen.getByRole('checkbox', { name }) as HTMLInputElement
        await act(async () => void fireEvent.click(tick('Rx Frequency')))
        const made = () => (boardLibraryState().library.homes.ft?.boards ?? [])[0]
        expect(widgetsOf(made()), 'no own board was made: the case is vacuous').toContain('recall')
        const line = () => document.querySelector('main.board-frame .board-widget[data-widget="recall"]')
        expect(line()?.querySelector('.recall-line'), 'not the one-line card: the case is vacuous').toBeTruthy()
        const target = how === 'tick' ? tick('Callsign card') : line()!.querySelector<HTMLElement>('button[aria-label^="Hide"]')!
        await act(async () => void fireEvent.click(target))
        expect(widgets()).not.toContain('recall')
        expect(widgetsOf(made())).not.toContain('recall')
        expect(tick('Callsign card').checked).toBe(false)
      } finally {
        document.documentElement.removeAttribute('data-viewport')
      }
    })

  it('every transmit control is on screen once, in the strip and the dock, WHATEVER the board holds: with every pane taken off it, and on the air', async () => {
    const full = () => census()
    screenOf({ framed: true, layout: 'roster' })
    await act(async () => {})
    const factory = full()
    cleanup()
    // Every widget off the board, the head's too: the emptiest board a tick sequence can leave.
    pickOwn((b) => off(b, ...widgetsOf(b)))
    expect(widgetsOf(stored())).toEqual(requiredOn('ft'))
    for (const transmitting of [false, true]) {
      screenOf({ framed: true, layout: 'roster', transmitting })
      await act(async () => {})
      expect(widgets()).toEqual(requiredOn('ft'))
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

  it('a box on an own board is the BOARD’S: the same frame, its picker puts another panel in its place on the board, its ✕ takes it off', async () => {
    // "Mine" with a Clock under the first box's key, as a kept box becomes when a board is made from the screen.
    pickOwn((b) => {
      const res = addWidget(b, 'clock', ctx, 'canvas', 'box1')
      if (!res.ok) throw new Error(res.reason)
      return res.board
    })
    const setBox = vi.fn()
    const set = vi.fn()
    const panels = { ...panelsWith<OperatePanelId>([...(OPERATE_PANELS.defaultRemoved ?? [])]), setPanelState: set, setBox }
    render(<FramedFt snap={snapOf()} onLayoutMode={() => {}} panels={panels} boxes={boxSource} />)
    await act(async () => {})
    const item = () => stored().layouts.lg!.cells.flatMap((c) => c.items).find((i) => i.key === 'box1')
    expect(item()).toEqual({ key: 'box1', widget: 'clock' })
    const pane = document.querySelector<HTMLElement>('main.board-frame .board-widget[data-widget="clock"]')!
    expect(pane, 'the box is not on screen').not.toBeNull()
    const picker = pane.querySelector<HTMLSelectElement>('select.pane-pick')!
    expect(picker.value).toBe('clock')
    await act(async () => void fireEvent.change(picker, { target: { value: 'spacewx' } }))
    expect(item()).toEqual({ key: 'box1', widget: 'spacewx' })
    expect(document.querySelector('main.board-frame .board-widget[data-widget="spacewx"] select.pane-pick')).not.toBeNull()
    await act(async () => void fireEvent.click(within(document.querySelector<HTMLElement>('main.board-frame .board-widget[data-widget="spacewx"]')!).getByRole('button', { name: /^Hide / })))
    expect(item()).toBeUndefined()
    expect(document.querySelector('main.board-frame .board-widget[data-widget="spacewx"]')).toBeNull()
    expect(setBox, 'this window’s record of boxes was written').not.toHaveBeenCalled()
    expect(set.mock.calls.filter(([id]) => id === 'box1')).toEqual([])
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

  it('with no choice made it is off the board and unticked at every width (the factory boards do not hold it); one tick adds it', async () => {
    for (const [vp, on] of [['lg', false], ['md', false]] as const) {
      document.documentElement.setAttribute('data-viewport', vp)
      const { set, panels } = recordOf({})
      screenOf({ framed: true, layout: 'roster', shell: true, panels })
      await act(async () => {})
      expect(widgets().includes('neededBand'), vp).toBe(on)
      // Off the board by its width is not "hidden" by the operator: the button counts nothing.
      expect(screen.getByRole('button', { name: /^⊞ panels/i }).textContent, vp).toBe(t('panels.button'))
      fireEvent.click(screen.getByRole('button', { name: /^⊞ panels/i }))
      expect(tick().checked, vp).toBe(on)
      // One tick: a board of the operator's own with it the other way round, at this width; the record is not written.
      __resetDurableForTest()
      __resetBoardHostForTests()
      await act(async () => void fireEvent.click(tick()))
      expect(set, vp).not.toHaveBeenCalled()
      expect(loadBoardPlaces().places.ft, vp).toBe('my-roster')
      expect(widgets().includes('neededBand'), vp).toBe(!on)
      expect(tick().checked, vp).toBe(!on)
      cleanup()
      localStorage.clear()
      __resetDurableForTest()
      __resetBoardHostForTests()
    }
  })

  it('ticked on, it stands at every width (the second column): an operator who added it keeps it; unticked, nowhere; Classic holds it only once ticked', async () => {
    for (const [layout, state, vp, on] of [
      ['roster', { neededBand: 'docked' }, 'md', true],
      ['roster', { neededBand: 'docked' }, 'lg', true],
      ['roster', {}, 'lg', false],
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

describe('on the air, no route changes the board under a transmission', () => {
  const head = () => [...document.querySelectorAll<HTMLElement>('main.board-frame .board-head .board-widget')].map((w) => w.dataset.widget)
  const view = (tx: boolean) => (
    <>
      <ShellSlotHost name="boardTools" className="shell-group board-tools" />
      <FramedFt snap={snapOf({ transmitting: tx })} onLayoutMode={() => {}} />
    </>
  )
  beforeEach(() => {
    __resetDurableForTest()
    __resetBoardHostForTests()
    vi.mocked(pushToast).mockClear()
  })

  it('the Undo of a copy’s line, pressed ON THE AIR, is refused with the reason: the board and the head stay', async () => {
    const r = render(view(false))
    await act(async () => {})
    fireEvent.click(screen.getByRole('button', { name: /^⊞ panels/i }))
    await act(async () => void fireEvent.click(screen.getByRole('checkbox', { name: 'Band Activity' })))
    const [, , , copied] = last(vi.mocked(pushToast).mock.calls)
    expect(loadBoardPlaces().places.ft).toBe('my-roster')
    await act(async () => void fireEvent.click(screen.getByRole('checkbox', { name: t('operate.panel.waterfall') })))
    const offAir = head()
    r.rerender(view(true))
    await act(async () => {})
    expect(head()).toEqual(offAir)
    await act(async () => copied!.action!())
    expect(loadBoardPlaces().places.ft, 'own->factory switch on the air').toBe('my-roster')
    expect(head(), 'head changed on the air').toEqual(offAir)
    expect(last(vi.mocked(pushToast).mock.calls)[0]).toBe(t('boards.lock.air'))
  })

  it('the Undo of a delete’s line, pressed ON THE AIR, is refused with the reason: the board and the head stay', async () => {
    const r = render(view(false))
    await act(async () => {})
    fireEvent.click(screen.getByRole('button', { name: /^⊞ panels/i }))
    await act(async () => void fireEvent.click(screen.getByRole('checkbox', { name: t('operate.panel.waterfall') })))
    expect(loadBoardPlaces().places.ft).toBe('my-roster')
    fireEvent.keyDown(document.body, { key: 'Escape' })
    await openBoards()
    await act(async () => void fireEvent.click(screen.getByRole('menuitem', { name: exact(t('boards.menu.delete')) })))
    expect(loadBoardPlaces().places.ft).toBe('factory:ft-roster')
    const [, , , deleted] = last(vi.mocked(pushToast).mock.calls)
    r.rerender(view(true))
    await act(async () => {})
    const onAir = head()
    await act(async () => deleted!.action!())
    expect(loadBoardPlaces().places.ft, 'factory->own switch on the air').toBe('factory:ft-roster')
    expect(head(), 'head changed on the air').toEqual(onAir)
    expect(last(vi.mocked(pushToast).mock.calls)[0]).toBe(t('boards.lock.air'))
  })

  it('Reset on the factory board ON THE AIR is refused with the reason (the record could bring the waterfall back)', async () => {
    const reset = vi.fn()
    const panels = { ...panelsWith<OperatePanelId>([...(OPERATE_PANELS.defaultRemoved ?? []), 'waterfall']), reset }
    render(
      <>
        <ShellSlotHost name="boardTools" className="shell-group board-tools" />
        <FramedFt snap={snapOf({ transmitting: true })} onLayoutMode={() => {}} panels={panels} />
      </>,
    )
    await act(async () => {})
    fireEvent.click(screen.getByRole('button', { name: /^⊞ panels/i }))
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: t('panels.reset') })))
    expect(reset, 'Reset of the record ran on the air').not.toHaveBeenCalled()
    expect(last(vi.mocked(pushToast).mock.calls)[0]).toBe(t('boards.lock.air'))
  })

  it('THE FIRST CANVAS TICK ON THE AIR STILL MAKES THE COPY AND SHOWS IT (the operator’s ruling): the head is identical across that switch, and under a contest too', async () => {
    for (const snapNow of [snapOf({ transmitting: true }), { ...snapOf(), fieldDay: { running: true, state: 'running', log: [], composing: [], operators: [] } } as unknown as AppSnapshot]) {
      localStorage.clear()
      __resetDurableForTest()
      __resetBoardHostForTests()
      render(
        <>
          <ShellSlotHost name="boardTools" className="shell-group board-tools" />
          <FramedFt snap={snapNow} onLayoutMode={() => {}} />
        </>,
      )
      await act(async () => {})
      // The head as the board lays it out: its cells, each cell's place and the widgets in it.
      const headNow = () => [...document.querySelectorAll<HTMLElement>('main.board-frame .board-head .board-cell')].map((c) => [c.dataset.cell, c.getAttribute('style'), [...c.querySelectorAll<HTMLElement>('.board-widget')].map((w) => w.dataset.widget)])
      const before = headNow()
      expect(before.length).toBeGreaterThan(1)
      const stops = census()
      await act(async () => void fireEvent.click(screen.getByRole('button', { name: /^Hide Call Roster/ })))
      expect(loadBoardPlaces().places.ft).toBe('my-roster')
      expect(headNow(), 'the head changed across the switch to the copy').toEqual(before)
      expect(census()).toEqual(stops)
      cleanup()
    }
  })
})

describe('edit mode on the FT screen: the strip and the dock are as while operating, and nothing is applied on the air', () => {
  const view = (tx: boolean) => (
    <>
      <ShellSlotHost name="boardTools" className="shell-group board-tools" />
      <FramedFt snap={snapOf({ transmitting: tx })} onLayoutMode={() => {}} />
    </>
  )
  const frame = () => document.querySelector<HTMLElement>('main.board-frame[data-frame="ft"]')!
  /** The frame's transmit strip and dock: its children that are neither the head, its divider's box, nor the canvas. */
  const chrome = () => [...frame().children].filter((k) => !k.matches('.board-head, .board-head-seam, .board-canvas')) as HTMLElement[]
  const caps = () => [...document.querySelectorAll<HTMLElement>('.board-edit-cap')]
  const library = () => JSON.stringify(boardLibraryState().library)
  let unmountBar = () => {}
  beforeEach(() => {
    __resetDurableForTest()
    __resetBoardHostForTests()
    __resetBoardEditForTests()
    vi.mocked(pushToast).mockClear()
    // The window's size class, as useViewport publishes it: a region arranges (and is edited) at a size.
    document.documentElement.dataset.viewport = 'lg'
    unmountBar = mountBoardEditBar()
  })
  afterEach(() => {
    unmountBar()
    __resetBoardEditForTests()
    delete document.documentElement.dataset.viewport
  })

  it('entering edit mode changes nothing of the strip or the dock: the same elements, the same markup, every transmit control once and operable; caps stand on the board’s widgets only', async () => {
    render(view(false))
    await act(async () => {})
    const before = { census: census(), chrome: chrome(), html: chrome().map((el) => el.outerHTML), kids: [...frame().children].map((k) => k.className) }
    expect(before.chrome.length, 'the case is vacuous: no strip and dock found').toBe(2)
    expect(caps()).toEqual([])
    await act(async () => void enterBoardEdit('ft'))
    expect(boardEditPlace()).toBe('ft')
    expect(frame().hasAttribute('data-board-editing')).toBe(true)
    expect(caps().length, 'no cap was drawn').toBeGreaterThan(3)
    expect(chrome()).toEqual(before.chrome)
    expect(chrome().map((el) => el.outerHTML)).toEqual(before.html)
    expect([...frame().children].map((k) => k.className)).toEqual(before.kids)
    expect(census()).toEqual(before.census)
    for (const c of caps()) expect(c.closest('.board-head, .board-canvas') != null && c.closest('.cockpit-txstrip, .cockpit-txdock, .cockpit-ftstrip') == null, c.dataset.editItem).toBe(true)
    for (const b of screen.getAllByRole('button', { name: /^stop tx$|^tune$|^tx [1-6]\b/i })) {
      expect(b.closest('[inert]'), `${b.textContent} is inert in edit mode`).toBeNull()
      expect((b as HTMLButtonElement).closest('.board-edit-cap'), b.textContent ?? '').toBeNull()
    }
    // The radio line has no ✕ (its ⚙ is its options: its form, full or compact).
    expect(document.querySelector('.board-edit-cap[data-edit-item="radioLine"] button.be-x:not(.be-gear)')).toBeNull()
    expect(document.querySelector('.board-edit-cap[data-edit-item="bandActivity"] button.be-x:not(.be-gear)')).not.toBeNull()
  })

  it('a transmission that begins during edit mode pauses it: no ✕ is offered, a key on a cap changes no board, the head’s divider is its box again, and the strip and dock are untouched', async () => {
    const r = render(view(false))
    await act(async () => {})
    await act(async () => void enterBoardEdit('ft'))
    // A step off the air, so there is a board of the operator's own and something to undo.
    await act(async () => void fireEvent.click(document.querySelector<HTMLButtonElement>('.board-edit-cap[data-edit-item="callRoster"] button.be-x:not(.be-gear)')!))
    expect(widgetsOf(boardLibraryState().library.homes.ft!.boards[0])).not.toContain('callRoster')
    expect(screen.queryByRole('separator', { name: t('board.head.seam.label') }), 'the head’s divider is not live in edit mode').not.toBeNull()
    const kids = [...frame().children].map((k) => k.className.split(' ')[0])
    const before = library()
    r.rerender(view(true))
    await act(async () => {})
    expect(boardEditPlace(), 'a transmission ended edit mode').toBe('ft')
    expect(caps().length).toBeGreaterThan(3)
    expect(document.querySelector('.board-edit-cap button'), 'a ✕ is offered on the air').toBeNull()
    expect(screen.queryByRole('separator', { name: t('board.head.seam.label') }), 'the head’s height can be dragged on the air').toBeNull()
    expect([...frame().children].map((k) => k.className.split(' ')[0]), 'a box came or went above the transmit strip').toEqual(kids)
    const cap = document.querySelector<HTMLElement>('.board-edit-cap[data-edit-item="bandActivity"]')!
    for (const key of [{ key: 'Delete' }, { key: 'Backspace' }, { key: 'ArrowRight', shiftKey: true }, { key: 'ArrowDown', shiftKey: true }, { key: 'z', ctrlKey: true }]) {
      await act(async () => void fireEvent.keyDown(cap, key))
      expect(library(), `${JSON.stringify(key)} changed a board on the air`).toBe(before)
    }
    await act(async () => undoBoardEdit())
    expect(library()).toBe(before)
    expect(last(vi.mocked(pushToast).mock.calls)[0]).toBe(t('boards.lock.air'))
    expect(census()).toEqual({ stop: 1, tune: 1, hold: 1, rows: [1, 1, 1, 1, 1, 1], generate: 1 })
    // The transmission ends: editing resumes, and the same key now goes through.
    r.rerender(view(false))
    await act(async () => {})
    await act(async () => undoBoardEdit())
    expect(widgetsOf(boardLibraryState().library.homes.ft!.boards[0])).toContain('callRoster')
  })

  it('outside edit mode the head’s height cannot be dragged at all: its divider’s box is there, and is no divider', async () => {
    render(view(false))
    await act(async () => {})
    expect(frame().querySelector('.board-head-seam')).not.toBeNull()
    expect(screen.queryByRole('separator', { name: t('board.head.seam.label') })).toBeNull()
  })
})

describe('the Simple layout’s board on the FT screen (features/layout): a factory board drawn as it is', () => {
  const widgets = () => [...document.querySelectorAll<HTMLElement>('main.board-frame .board-widget')].map((w) => w.dataset.widget)
  const SIMPLE = ['radioLine', 'waterfall', 'bandActivity', 'rxfreq']
  beforeEach(() => {
    __resetDurableForTest()
    __resetBoardHostForTests()
    vi.mocked(pushToast).mockClear()
  })
  /** The Simple layout, as a stored choice (cleared with the rest of storage before the next test). */
  const goSimple = () => {
    localStorage.setItem('nexus-layout', 'simple')
    __resetLayoutForTests()
    __resetBoardHostForTests()
  }

  it('reads Full (control): with nothing remembered FT draws the layout pick’s Roster board', async () => {
    screenOf({ framed: true, layout: 'roster', shell: true })
    await act(async () => {})
    expect(widgets()).toContain('callRoster')
  })

  it('in Simple, with nothing remembered, FT draws the two WSJT-X windows under the same head, WHATEVER this window’s record ticks; every transmit control once', async () => {
    goSimple()
    // Full's record has nothing unticked: on Roster that is the roster, the card and more. None of it is on Simple.
    screenOf({ framed: true, layout: 'roster', shell: true, panels: panelsWith<OperatePanelId>([]) })
    await act(async () => {})
    expect(widgets().sort()).toEqual([...SIMPLE].sort())
    expect(census()).toEqual({ stop: 1, tune: 1, hold: 1, rows: [1, 1, 1, 1, 1, 1], generate: 1 })
    expect(loadBoardPlaces().places.ft, 'nothing was written by showing it').toBeUndefined()
    expect(localStorage.getItem('nexus.boards.place'), 'nor to Full’s places').toBeNull()
  })

  it('⊞ Panels reads the Simple board (the roster unticked though Full’s record shows it); the FIRST TICK MAKES THE COPY from Simple, and the Simple board is not changed', async () => {
    goSimple()
    const set = vi.fn()
    screenOf({ framed: true, layout: 'roster', shell: true, panels: { ...panelsWith<OperatePanelId>([]), setPanelState: set } })
    await act(async () => {})
    fireEvent.click(screen.getByRole('button', { name: /^⊞ panels/i }))
    const tick = (name: string) => screen.getByRole('checkbox', { name }) as HTMLInputElement
    expect(tick('Band Activity').checked).toBe(true)
    expect(tick('Call Roster').checked).toBe(false)
    await act(async () => void fireEvent.click(tick('Call Roster')))
    const own = boardLibraryState().library.homes.ft?.boards ?? []
    expect(own.map((b) => [b.name, b.base])).toEqual([[t('boards.name.my', { name: t('layout.simple') }), 'factory:ft-simple']])
    expect(widgetsOf(own[0]).sort()).toEqual([...SIMPLE, 'callRoster'].sort())
    expect(widgets()).toContain('callRoster')
    expect(tick('Call Roster').checked).toBe(true)
    expect(set, 'Full’s panel record was written').not.toHaveBeenCalled()
    // Simple's places remember the copy; Full's are untouched.
    expect(JSON.parse(localStorage.getItem('nexus.boards.place-simple')!).places.ft).toBe(own[0].id)
    expect(localStorage.getItem('nexus.boards.place')).toBeNull()
    // The factory board itself is as it was.
    expect(widgetsOf(factoryBoards('ft').find((b) => b.id === 'factory:ft-simple')!).sort()).toEqual([...SIMPLE].sort())
  })

  it('Simple is in the Boards list in BOTH layouts and never a segment; picking it in Full shows it and leaves the layout pick alone', async () => {
    const onLayoutMode = vi.fn()
    screenOf({ framed: true, layout: 'roster', shell: true, onLayoutMode })
    await act(async () => {})
    const segments = [...document.querySelectorAll('.board-tools .cockpit-layout-toggle .clt-opt')].map((b) => b.textContent)
    // Guided is the one drawn-as-it-is board that is also a segment (OperateCockpit.guided.test.tsx).
    expect(segments).toEqual([t('operate.header.layout.classic.label'), t('operate.header.layout.roster.label'), t('operate.header.layout.guided.label')])
    const menu = await openBoards()
    await act(async () => void fireEvent.click(within(menu).getByRole('menuitem', { name: exact(t('layout.simple')) })))
    expect(loadBoardPlaces().places.ft).toBe('factory:ft-simple')
    expect(widgets().sort()).toEqual([...SIMPLE].sort())
    expect(onLayoutMode).not.toHaveBeenCalled()
  })

  it('CLASSIC OR ROSTER PICKED IN SIMPLE IS SIMPLE’S: the screen draws it, Simple’s place remembers it, and the host’s pick (what Full shows) is never written', async () => {
    goSimple()
    const onLayoutMode = vi.fn()
    // Full's pick is Roster.
    screenOf({ framed: true, layout: 'roster', shell: true, onLayoutMode })
    await act(async () => {})
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: t('operate.header.layout.classic.label') })))
    expect(onLayoutMode, 'Full’s pick was written from Simple').not.toHaveBeenCalled()
    expect(JSON.parse(localStorage.getItem('nexus.boards.place-simple')!).places.ft).toBe('factory:ft-classic')
    expect(localStorage.getItem('nexus.boards.place')).toBeNull()
    // Classic is on screen, though the host still says Roster: its Stations pane, and no call roster.
    expect(widgets()).toContain('stations')
    expect(widgets()).not.toContain('callRoster')
    expect(screen.getByRole('button', { name: t('operate.header.layout.classic.label') }).getAttribute('aria-pressed')).toBe('true')
    // And Roster again, the same way.
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: t('operate.header.layout.roster.label') })))
    expect(onLayoutMode).not.toHaveBeenCalled()
    expect(widgets()).toContain('callRoster')
    // Back in Full, the screen is the host's pick, untouched: Roster.
    cleanup()
    localStorage.setItem('nexus-layout', 'full')
    __resetLayoutForTests()
    __resetBoardHostForTests()
    screenOf({ framed: true, layout: 'roster', shell: true, onLayoutMode })
    await act(async () => {})
    expect(widgets()).toContain('callRoster')
    expect(loadBoardPlaces().places.ft).toBeUndefined()
  })

  it('reads Full (control): a pick there IS the host’s to keep', async () => {
    const onLayoutMode = vi.fn()
    screenOf({ framed: true, layout: 'roster', shell: true, onLayoutMode })
    await act(async () => {})
    fireEvent.click(screen.getByRole('button', { name: t('operate.header.layout.classic.label') }))
    expect(onLayoutMode.mock.calls).toEqual([['classic']])
  })

  it('the head heights this window stored for Full’s factory boards are not put on the Simple board: its first copy carries the Simple board’s own', async () => {
    localStorage.setItem('nexus.ft.headFill', JSON.stringify({ md: 30, lg: 30, xl: 30 }))
    goSimple()
    screenOf({ framed: true, layout: 'roster', shell: true, panels: panelsWith<OperatePanelId>([]) })
    await act(async () => {})
    fireEvent.click(screen.getByRole('button', { name: /^⊞ panels/i }))
    await act(async () => void fireEvent.click(screen.getByRole('checkbox', { name: 'Call Roster' })))
    const own = boardLibraryState().library.homes.ft?.boards ?? []
    expect(own).toHaveLength(1)
    expect(own[0].headFill).toEqual(factoryBoards('ft').find((b) => b.id === 'factory:ft-simple')!.headFill)
    expect(localStorage.getItem('nexus.ft.headFill'), 'Full’s record is as it was').toBe(JSON.stringify({ md: 30, lg: 30, xl: 30 }))
  })

  it('⛔ ON THE AIR the Simple board is neither shown nor left: its head need not be the head on screen, so that switch is never the live one', async () => {
    const onLayoutMode = vi.fn()
    // This window's record puts the RF scope in the factory board's head: the Simple board's head differs.
    screenOf({ framed: true, layout: 'roster', shell: true, onLayoutMode, transmitting: true })
    await act(async () => {})
    const menu = await openBoards()
    const item = within(menu).getByRole('menuitem', { name: exact(t('layout.simple')) })
    expect(item.getAttribute('aria-disabled')).toBe('true')
    await act(async () => void fireEvent.click(item))
    expect(loadBoardPlaces().places.ft).toBeUndefined()
    expect(widgets()).toContain('callRoster')
    // Classic ↔ Roster stays live, as it always was.
    expect((screen.getByRole('button', { name: t('operate.header.layout.classic.label') }) as HTMLButtonElement).disabled).toBe(false)
  })
})
