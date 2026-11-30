// @vitest-environment jsdom
//
// THE SATELLITES BOARD ALWAYS HOLDS ITS OWN TABLE (features/sections/SectionBoard, editable).
//
// The Satellites view, and with it the ■ stop of a running track, is drawn where the board holds the section's table.
// Esc on Satellites halts a transmission and does not stop a track, so that button is the only stop a track has: a
// board of this section without the table would leave a track running with nothing on screen to stop it. So every
// way a Satellites board comes to be drawn is held to the table being on it: a blank board made from the row's
// Boards menu is seeded with it, and a stored board that lacks it at any size (a hand-edited or older library) is not
// drawn: the stock board is.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { SectionBoard } from './SectionBoard'
import { SATS_BOARD } from './satsBoard'
import { resetBoards } from '../../components/ownBoard.testkit'
import { __resetBoardEditForTests } from '../../components/boardEditSession'
import { createBlank } from '../boards/boardLibrary'
import type { Board } from '../boards/boardSchema'
import { boardLibraryState, changeBoardLibrary, showBoard } from '../widgets/boardHost'
import { __resetPlaceLocksForTests } from '../widgets/boardLocks'
import { ShellSlotHost } from '../../shell/shellSlots'

vi.mock('../../api', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  const auto: Record<string, unknown> = {}
  for (const k of Object.keys(actual)) auto[k] = typeof actual[k] === 'function' ? vi.fn(async () => null) : actual[k]
  return auto
})

const PLACE = 'section-sats'
const LEAD = SATS_BOARD.lead
vi.stubGlobal(
  'ResizeObserver',
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
)

function Screen() {
  return (
    <>
      <ShellSlotHost name="boardTools" className="shell-group board-tools" />
      <SectionBoard spec={SATS_BOARD} name="Satellites" editable renderLead={() => <button type="button" className="sats-track-stop">■</button>} />
    </>
  )
}
const own = () => boardLibraryState().library.homes[PLACE]?.boards ?? []
const widgetsAtEverySize = (b: Board) => Object.values(b.layouts).map((l) => l!.cells.flatMap((c) => c.items.map((i) => i.widget)))
/** A stored board put into the Satellites home as it stands, and picked. */
function store(board: Board) {
  act(() => {
    changeBoardLibrary((l) => ({ ...l, homes: { ...l.homes, [PLACE]: { ...(l.homes[PLACE] ?? {}), boards: [...(l.homes[PLACE]?.boards ?? []), board] } } }))
    showBoard(PLACE, board.id)
  })
}

beforeEach(() => {
  resetBoards()
  __resetBoardEditForTests()
  __resetPlaceLocksForTests()
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 1360 })
  Element.prototype.hasPointerCapture = () => false
  Element.prototype.setPointerCapture = () => {}
  Element.prototype.releasePointerCapture = () => {}
  Element.prototype.scrollIntoView = () => {}
})
afterEach(() => {
  cleanup()
  __resetBoardEditForTests()
})

describe('every Satellites board holds the section’s own table', () => {
  it('control: the stock board draws the table, with the track’s stop in it', () => {
    const { container } = render(<Screen />)
    expect(container.querySelectorAll('.section-board .sats-track-stop').length).toBe(1)
  })

  it('Boards ▸ New blank board makes a board that holds the table: the stop is still on screen', () => {
    const { container } = render(<Screen />)
    fireEvent.pointerDown(screen.getByRole('button', { name: /Boards/ }), { button: 0, pointerType: 'mouse' })
    act(() => void fireEvent.click(screen.getByRole('menuitem', { name: 'New blank board' })))
    expect(own().length, 'a board of the operator’s own was made').toBe(1)
    for (const widgets of widgetsAtEverySize(own()[0])) expect(widgets).toEqual([LEAD])
    expect(container.querySelector('.section-board .board-canvas')?.getAttribute('data-board')).toBe(own()[0].id)
    expect(container.querySelectorAll('.section-board .sats-track-stop').length).toBe(1)
  })

  it('a stored board with no table at all is never drawn: the stock board is, with the stop', () => {
    const { container } = render(<Screen />)
    const blank = createBlank(boardLibraryState().library, PLACE, 'Bare')
    if (!blank.ok) throw new Error(blank.reason)
    store(blank.board)
    expect(container.querySelector('.section-board .board-canvas')?.getAttribute('data-board')).not.toBe(blank.board.id)
    expect(container.querySelectorAll('.section-board .sats-track-stop').length).toBe(1)
  })

  it('a stored board that holds the table at one size and not at another is not drawn either', () => {
    const { container } = render(<Screen />)
    const cell = (widget: string) => ({ x: 0, y: 0, w: 1, h: 1, items: [{ key: widget, widget }] })
    const partial = { v: 1, id: 'half', name: 'Half', frame: 'free', layouts: { xs: { cols: 1, cells: [cell('clock')] }, xl: { cols: 1, cells: [cell(LEAD)] } } } as unknown as Board
    store(partial)
    expect(container.querySelector('.section-board .board-canvas')?.getAttribute('data-board')).not.toBe('half')
    expect(container.querySelectorAll('.section-board .sats-track-stop').length).toBe(1)
    // …and one that holds it at every size it has is.
    const whole = { ...partial, id: 'whole', name: 'Whole', layouts: { xs: { cols: 1, cells: [cell(LEAD)] }, xl: { cols: 1, cells: [cell(LEAD)] } } } as unknown as Board
    store(whole)
    expect(container.querySelector('.section-board .board-canvas')?.getAttribute('data-board')).toBe('whole')
    expect(container.querySelectorAll('.section-board .sats-track-stop').length).toBe(1)
  })

  it('a stored board with the table behind a tab, or sharing its cell, is not drawn: the table stands alone, so its stop is never a hidden tab', () => {
    const { container } = render(<Screen />)
    const items = (...widgets: string[]) => widgets.map((widget) => ({ key: widget, widget }))
    const board = (id: string, cell: Record<string, unknown>) => ({ v: 1, id, name: id, frame: 'free', layouts: { xl: { cols: 1, cells: [{ x: 0, y: 0, w: 1, h: 1, ...cell }] } } }) as unknown as Board
    for (const [id, cell] of [
      ['tabbed', { items: items('clock', LEAD), tabs: true }],
      ['tabbedfirst', { items: items(LEAD, 'clock'), tabs: true }],
      ['stacked', { items: items('clock', LEAD) }],
    ] as const) {
      store(board(id, cell))
      expect(container.querySelector('.section-board .board-canvas')?.getAttribute('data-board'), id).not.toBe(id)
      const stop = container.querySelector<HTMLElement>('.section-board .sats-track-stop')
      expect(stop, id).not.toBeNull()
      expect(stop!.closest('[hidden]'), `${id}: the stop is in a hidden tab`).toBeNull()
    }
  })

  it('a stored board with anything above the table is not drawn: the table is in the top row, so its stop is never below the fold', () => {
    const { container } = render(<Screen />)
    const cell = (x: number, y: number, widget: string) => ({ x, y, w: 1, h: 1, items: [{ key: widget, widget }] })
    const low = { v: 1, id: 'low', name: 'Low', frame: 'free', layouts: { xl: { cols: 1, cells: [cell(0, 0, 'clock'), cell(0, 1, 'contests'), cell(0, 2, LEAD)] } } } as unknown as Board
    store(low)
    expect(container.querySelector('.section-board .board-canvas')?.getAttribute('data-board')).not.toBe('low')
    expect(container.querySelectorAll('.section-board .sats-track-stop').length).toBe(1)
    // …nor one with a panel to the table's LEFT in the top row: a narrow window merges the columns, the left one's
    // panels first, and that panel is then above the table. The whole reviewer's case: four columns, the table last.
    for (const [id, cols] of [['left', ['clock', LEAD]], ['four', ['clock', 'contests', 'bandTiles', LEAD]]] as const) {
      store({ v: 1, id, name: id, frame: 'free', layouts: { xl: { cols: cols.length, cells: cols.map((w, x) => cell(x, 0, w)) } } } as unknown as Board)
      expect(container.querySelector('.section-board .board-canvas')?.getAttribute('data-board'), id).not.toBe(id)
      expect(container.querySelector('.section-board .board-widget')?.getAttribute('data-widget'), `${id}: the table is not the first panel drawn`).toBe(LEAD)
    }
    // To its right and under it is fine.
    const fine = { v: 1, id: 'fine', name: 'Fine', frame: 'free', layouts: { xl: { cols: 2, cells: [cell(0, 0, LEAD), cell(1, 0, 'clock'), cell(0, 1, 'contests')] } } } as unknown as Board
    store(fine)
    expect(container.querySelector('.section-board .board-canvas')?.getAttribute('data-board')).toBe('fine')
  })

  it('a stored board that is not drawn is not the board the screen says it shows: the Boards menu offers nothing to do to it', () => {
    render(<Screen />)
    const blank = createBlank(boardLibraryState().library, PLACE, 'Bare')
    if (!blank.ok) throw new Error(blank.reason)
    store(blank.board)
    fireEvent.pointerDown(screen.getByRole('button', { name: /Boards/ }), { button: 0, pointerType: 'mouse' })
    const items = screen.getAllByRole('menuitem').map((i) => i.textContent ?? '')
    expect(items.filter((n) => /Rename|Delete this board/.test(n) && !screen.getByRole('menuitem', { name: n }).hasAttribute('aria-disabled'))).toEqual([])
  })
})
