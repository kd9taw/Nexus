// @vitest-environment jsdom
//
// FT'S GUIDED BOARD IN THE FT SCREEN (features/widgets/ft/ftBoards `FT_GUIDED_BOARD`): a third segment beside Classic
// and Roster, picked and remembered like every board pick (the board places, per window and app layout), drawn AS IT
// IS like the Simple board (this window's panel record takes nothing off it; the first ⊞ Panels tick makes a board of
// the operator's own from it), refused on the air like any board switch whose head differs, and the one board whose
// dock shows Tx1 to Tx6 behind one key. Classic and Roster are as they were: their own suites run untouched.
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
vi.mock('./panes/BoxBody', () => ({ BoxBody: () => <div data-testid="box-body-stub" /> }))

import { OperateCockpit } from './OperateCockpit'
import { panelsWith } from './stop-line.testkit'
import { ShellSlotHost } from '../shell/shellSlots'
import { FULL_FEEDS, FULL_FT, FULL_LENT, resetWidgetStores } from '../features/widgets/widgets.testkit'
import { t } from '../i18n'
import type { AppSnapshot } from '../types'
import { OPERATE_PANELS, type OperatePanelId, type PanelLayoutApi } from '../features/panelState'
import { __resetBoardHostForTests, boardLibraryState, showBoard } from '../features/widgets/boardHost'
import { loadBoardPlaces } from '../features/boards/boardStore'
import { FT_GUIDED_BOARD } from '../features/widgets/ft/ftBoards'
import { widgetsOf } from '../features/boards/boardSchema'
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
  resetWidgetStores(FULL_LENT, FULL_FEEDS, FULL_FT)
})
afterEach(() => {
  cleanup()
  resetWidgetStores(null)
})

const radio = {
  dialMhz: 14.074, band: '20m', catOk: true, sideband: 'USB', rigMode: 'USB', slot: 0, source: 'native', sourceLabel: 'Native',
  nextSlotMs: 5000, rxOffsetHz: 1500, txOffsetHz: 1500, txLevel: 0.5, txEven: true, txCycleAuto: true, txEnabled: true,
  txAllowed: true, transmitting: false, tuning: false, atu: true, decodeDepth: 2,
}
const snapOf = (transmitting = false) =>
  ({
    mycall: 'KD9TAW', mygrid: 'EN61', stations: [], recentDecodes: [], conversations: [], highlights: [], harqRescues: 0, clearTick: 0,
    qso: null, link: { tier: 'FT8', periodSecs: 15 }, radio: { ...radio, transmitting },
  }) as unknown as AppSnapshot
const handlers = {
  onSourceChange: () => {}, onSetTxLevel: () => {}, onSelect: () => {}, onSetTxEnabled: () => {}, onHaltTx: () => {},
  onSetTune: () => {}, onSetTxEven: () => {}, onSetTxCycleAuto: () => {}, onTune: () => {}, onLog: () => {}, onOverrideTx: () => {},
  onCall: () => {}, onFreetext: () => {}, onResend: () => {}, onSetHoldTxFreq: () => {}, onSetMode: () => {}, onTierChange: () => {},
  onSetFrequency: () => {},
}

async function ft(o: { layout?: 'classic' | 'roster'; onLayoutMode?: (m: 'classic' | 'roster') => void; panels?: PanelLayoutApi<OperatePanelId>; transmitting?: boolean } = {}) {
  const r = render(
    <>
      <ShellSlotHost name="boardTools" className="shell-group board-tools" />
      <OperateCockpit
        snap={snapOf(o.transmitting)}
        theme="dark"
        tier="FT8"
        bandPlan={[]}
        roster={<div data-testid="stations-roster" />}
        needByCall={new Map()}
        selectedCall={null}
        layoutMode={o.layout ?? 'roster'}
        onLayoutMode={o.onLayoutMode ?? (() => {})}
        panels={o.panels ?? panelsWith<OperatePanelId>([...(OPERATE_PANELS.defaultRemoved ?? [])])}
        active
        framed
        {...handlers}
      />
    </>,
  )
  for (let i = 0; i < 3; i++) await act(async () => {})
  return r
}
const segments = () => [...document.querySelectorAll<HTMLButtonElement>('.board-tools .cockpit-layout-toggle .clt-opt')]
const segment = (label: string) => segments().find((b) => b.textContent === label)!
const widgets = () => [...document.querySelectorAll<HTMLElement>('main.board-frame .board-widget')].map((w) => w.dataset.widget!)
/** The Guided board as drawn here (jsdom lays nothing out, so the canvas takes its widest layout: the third column too). */
const GUIDED_ON_SCREEN = widgetsOf(FT_GUIDED_BOARD)
/** Each transmit control of the strip and the dock, by its accessible name: how many are on screen. */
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

describe('the Guided board in the FT screen’s layout picker', () => {
  it('is the third segment, Classic | Roster | Guided', async () => {
    await ft()
    expect(segments().map((b) => b.textContent)).toEqual([t('operate.header.layout.classic.label'), t('operate.header.layout.roster.label'), t('operate.header.layout.guided.label')])
  })

  it('picking it shows it and remembers it where every board pick is kept; the Classic/Roster pick is left alone; it is shown again on the next start', async () => {
    const onLayoutMode = vi.fn()
    await ft({ onLayoutMode })
    await act(async () => void fireEvent.click(segment(t('operate.header.layout.guided.label'))))
    expect(loadBoardPlaces().places.ft).toBe(FT_GUIDED_BOARD.id)
    expect(widgets().sort()).toEqual([...GUIDED_ON_SCREEN].sort())
    expect(segment(t('operate.header.layout.guided.label')).getAttribute('aria-pressed')).toBe('true')
    expect(onLayoutMode).not.toHaveBeenCalled()
    // A restart: the stores read back from storage.
    cleanup()
    __resetDurableForTest()
    __resetBoardHostForTests()
    await ft()
    expect(widgets().sort()).toEqual([...GUIDED_ON_SCREEN].sort())
    // Back to Roster from its segment, as from any board.
    await act(async () => void fireEvent.click(segment(t('operate.header.layout.roster.label'))))
    expect(widgets()).toContain('callRoster')
    expect(widgets()).not.toContain('guidedWorkable')
  })

  it('it is drawn as it is: this window’s panel record takes nothing off it', async () => {
    showBoard('ft', FT_GUIDED_BOARD.id)
    await ft({ panels: panelsWith<OperatePanelId>([...(OPERATE_PANELS.defaultRemoved ?? []), 'bandActivity', 'waterfall']) })
    expect(widgets().sort()).toEqual([...GUIDED_ON_SCREEN].sort())
  })

  it('⛔ on the air it is neither shown nor left (its head is not Roster’s), while Classic ↔ Roster stays live', async () => {
    await ft({ transmitting: true })
    const guided = segment(t('operate.header.layout.guided.label'))
    expect(guided.disabled).toBe(true)
    await act(async () => void fireEvent.click(guided))
    expect(loadBoardPlaces().places.ft).toBeUndefined()
    expect(segment(t('operate.header.layout.classic.label')).disabled).toBe(false)
  })

  it('⊞ Panels on it lists its four, ticked; the first untick makes a board of the operator’s own from it, and Guided is not changed', async () => {
    showBoard('ft', FT_GUIDED_BOARD.id)
    await ft()
    fireEvent.click(screen.getByRole('button', { name: /^⊞ panels/i }))
    const tick = (name: string) => screen.getByRole('checkbox', { name }) as HTMLInputElement
    for (const name of [t('guided.panel.contact'), t('guided.panel.callers'), t('guided.panel.workable'), t('guided.panel.watching')]) expect(tick(name).checked, name).toBe(true)
    await act(async () => void fireEvent.click(tick(t('guided.panel.watching'))))
    const own = boardLibraryState().library.homes.ft?.boards ?? []
    expect(own.map((b) => b.base)).toEqual([FT_GUIDED_BOARD.id])
    expect(widgetsOf(own[0])).not.toContain('guidedWatching')
    expect(widgets()).not.toContain('guidedWatching')
    expect(widgetsOf(FT_GUIDED_BOARD)).toContain('guidedWatching')
  })
})

describe('the dock on the Guided board: Tx1 to Tx6 behind one key', () => {
  it('folded by default: the key, no row and no Hold Tx; the key opens the same six rows and Hold Tx (OperateCockpit.guidedSlim); Stop TX and Tune once, as ever', async () => {
    showBoard('ft', FT_GUIDED_BOARD.id)
    await ft()
    const key = screen.getByRole('button', { name: new RegExp(`^${t('guided.dock.tx.label').replace(/[▴]/g, '.')}`) })
    expect(census()).toEqual({ stop: 1, tune: 1, hold: 0, rows: [0, 0, 0, 0, 0, 0], generate: 0 })
    await act(async () => void fireEvent.click(key))
    expect(census()).toEqual({ stop: 1, tune: 1, hold: 1, rows: [1, 1, 1, 1, 1, 1], generate: 1 })
  })

  it.each(['roster', 'classic'] as const)('on %s (control) the six rows stand in the dock and there is no such key', async (layout) => {
    await ft({ layout })
    expect(census()).toEqual({ stop: 1, tune: 1, hold: 1, rows: [1, 1, 1, 1, 1, 1], generate: 1 })
    expect(screen.queryByRole('button', { name: new RegExp(`^${t('guided.dock.tx.label').replace(/[▴]/g, '.')}`) })).toBeNull()
  })
})
