// A BOARD FROM A FILE, AND WHERE IT MAY GO (features/widgets/boardImport `planBoardImport`), over the REAL catalogue.
//
// An imported board is held to everything a stored board is, before it is offered: the gate (no sender on a free
// board, no transmit control as a panel, nothing of a newer build), and the rule of a screen that has a table of its
// own (Satellites: the table alone in its cell at every size, or the board is not that screen's). And what a file
// carries out is only what its panels declare portable.
import { describe, expect, it } from 'vitest'
import { planBoardImport } from './boardImport'
import { WIDGET_CATALOG } from './registry'
import { exportBoard, type Board } from '../boards/boardSchema'
import { SAT_SCHEDULE } from '../sections/satsBoard'

const SATS = 'section-sats'
const cell = (x: number, y: number, widgets: string[], more: Record<string, unknown> = {}) => ({ x, y, w: 1, h: 1, items: widgets.map((widget) => ({ key: widget, widget })), ...more })
const file = (frame: string, layouts: Record<string, unknown>, more: Record<string, unknown> = {}) => JSON.stringify({ format: 'nexus-board', app: '0.25.0', board: { v: 1, id: 'theirs', name: 'Theirs', frame, layouts, ...more } })
const widgets = (b: Board) => Object.values(b.layouts).flatMap((l) => l!.cells.flatMap((c) => c.items.map((i) => i.widget)))

describe('a Satellites board from a file must hold the Satellites table, alone and at every size, to be a Satellites board', () => {
  it('with the table alone in its cell at every size it has, it is offered for Satellites', () => {
    const plan = planBoardImport(file('free', { md: { cols: 1, cells: [cell(0, 0, [SAT_SCHEDULE])] }, xl: { cols: 2, cells: [cell(0, 0, [SAT_SCHEDULE]), cell(1, 0, ['clock'])] } }), SATS, WIDGET_CATALOG)
    if (!plan.ok) throw new Error(plan.reason)
    expect([plan.home, plan.here]).toEqual([SATS, true])
    expect(widgets(plan.board).filter((w) => w === SAT_SCHEDULE).length).toBe(2)
    expect(plan.left).toEqual([])
  })

  it.each([
    ['no table at all', { xl: { cols: 1, cells: [cell(0, 0, ['clock'])] } }],
    ['nothing on it', { xl: { cols: 1, cells: [] } }],
    ['the table at one size and not at another', { md: { cols: 1, cells: [cell(0, 0, ['clock'])] }, xl: { cols: 1, cells: [cell(0, 0, [SAT_SCHEDULE])] } }],
    ['the table behind a tab', { xl: { cols: 1, cells: [cell(0, 0, ['clock', SAT_SCHEDULE], { tabs: true })] } }],
    ['the table sharing its cell', { xl: { cols: 1, cells: [cell(0, 0, [SAT_SCHEDULE, 'clock'])] } }],
    ['a panel above the table', { xl: { cols: 1, cells: [cell(0, 0, ['clock']), cell(0, 1, [SAT_SCHEDULE])] } }],
    ['a panel to the table’s left', { xl: { cols: 2, cells: [cell(0, 0, ['clock']), cell(1, 0, [SAT_SCHEDULE])] } }],
    ['four columns, the table last', { xl: { cols: 4, cells: [cell(0, 0, ['clock']), cell(1, 0, ['contests']), cell(2, 0, ['bandTiles']), cell(3, 0, [SAT_SCHEDULE])] } }],
  ])('with %s it is never a Satellites board: it is offered for the free boards, without the table', (_, layouts) => {
    const plan = planBoardImport(file('free', layouts), SATS, WIDGET_CATALOG)
    if (!plan.ok) throw new Error(plan.reason)
    expect([plan.home, plan.here, plan.elsewhere]).toEqual(['free', false, 'table'])
    expect(widgets(plan.board)).not.toContain(SAT_SCHEDULE)
  })

  it('the Satellites table goes nowhere else: a file read on Conditions leaves it out and says why', () => {
    const plan = planBoardImport(file('free', { xl: { cols: 2, cells: [cell(0, 0, [SAT_SCHEDULE]), cell(1, 0, ['clock'])] } }), 'free', WIDGET_CATALOG)
    if (!plan.ok) throw new Error(plan.reason)
    expect([plan.home, plan.here]).toEqual(['free', true])
    expect(widgets(plan.board)).toEqual(['clock'])
    expect(plan.left).toEqual([{ widget: SAT_SCHEDULE, why: 'home' }])
  })
})

describe('no sender and no transmit control comes in on a file', () => {
  it('a free board’s file that names a sender is read without it, and the sender is named as left out', () => {
    for (const here of ['free', SATS] as const) {
      const plan = planBoardImport(file('free', { xl: { cols: 2, cells: [cell(0, 0, ['callRoster', 'clock']), cell(1, 0, ['bandActivity'])] } }), here, WIDGET_CATALOG)
      if (!plan.ok) throw new Error(plan.reason)
      expect(plan.home, here).toBe('free')
      expect(widgets(plan.board), here).toEqual(['clock'])
      expect(plan.left.map((l) => l.widget).sort(), here).toEqual(['bandActivity', 'callRoster'])
      for (const w of widgets(plan.board)) expect(WIDGET_CATALOG.get(w)?.transmits, w).toBe('never')
    }
  })

  it('a file that asks for a transmit control as a panel is refused whole, on every screen', () => {
    for (const here of ['free', 'ft', SATS] as const) {
      for (const frame of ['free', 'ft']) {
        expect(planBoardImport(file(frame, { xl: { cols: 2, cells: [cell(0, 0, ['clock']), cell(1, 0, ['ptt'])] } }), here, WIDGET_CATALOG), `${here}/${frame}`).toEqual({ ok: false, reason: 'tx-control' })
      }
    }
  })

  it('a file of a newer Nexus, and anything that is not a board file, is refused whole', () => {
    expect(planBoardImport(JSON.stringify({ format: 'nexus-board', board: { v: 99, id: 'x', name: 'X', frame: 'free', layouts: {} } }), 'free', WIDGET_CATALOG)).toEqual({ ok: false, reason: 'newer' })
    for (const text of ['', 'hello', '[]', '{"format":"something-else","board":{}}', JSON.stringify({ format: 'nexus-board', board: 7 })]) expect(planBoardImport(text, 'free', WIDGET_CATALOG), text).toEqual({ ok: false, reason: 'not-a-board' })
  })
})

describe('a file made for another screen is offered for that screen, never this one', () => {
  it('a CW board read on FT8 is CW’s; an FT board read on Conditions is FT’s; a free board read on FT8 is the free boards’', () => {
    const cw = planBoardImport(file('cw', { xl: { cols: 1, cells: [cell(0, 0, ['clock'])] } }), 'ft', WIDGET_CATALOG)
    const ft = planBoardImport(file('ft', { xl: { cols: 1, cells: [cell(0, 0, ['callRoster'])] } }), 'free', WIDGET_CATALOG)
    const free = planBoardImport(file('free', { xl: { cols: 1, cells: [cell(0, 0, ['clock'])] } }), 'ft', WIDGET_CATALOG)
    if (!cw.ok || !ft.ok || !free.ok) throw new Error('refused')
    expect([cw.home, cw.here, ft.home, ft.here, free.home, free.here]).toEqual(['cw', false, 'ft', false, 'free', false])
    expect([cw.elsewhere, ft.elsewhere, free.elsewhere]).toEqual(['screen', 'screen', 'screen'])
    // On its own screen the FT board keeps its sender: that screen has a transmit strip and a dock.
    expect(widgets(ft.board)).toEqual(['callRoster'])
    expect(cw.app).toBe('0.25.0')
  })
})

describe('what a file carries out', () => {
  it('only options its panels declare portable, and nothing else of a panel’s settings', () => {
    const board = { v: 1, id: 'mine', name: 'Mine', frame: 'free', layouts: { xl: { cols: 1, cells: [cell(0, 0, ['clock'])] } }, settings: { clock: { textScale: 1.3, madeUp: 'x', station: 'KD9TAW' }, gone: { textScale: 1.2 } } } as unknown as Board
    const out = JSON.parse(exportBoard(board, '0.25.0', WIDGET_CATALOG))
    expect(out.board.settings).toEqual({ clock: { textScale: 1.3 } })
    expect(Object.keys(out).sort()).toEqual(['app', 'board', 'format'])
    // …and it reads back as the board it was, less what was not portable.
    const back = planBoardImport(JSON.stringify(out), 'free', WIDGET_CATALOG)
    if (!back.ok) throw new Error(back.reason)
    expect(back.board.layouts).toEqual(out.board.layouts)
    expect(back.board.settings).toEqual({ clock: { textScale: 1.3 } })
  })
})
