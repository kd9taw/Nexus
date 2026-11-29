// @vitest-environment jsdom
//
// A BOARD FILE THROUGH THE REAL BOARDS MENU (components/BoardControl): Import a board… and Export.
//
// The import dialog is the first way a board the operator did not build here reaches the library, so it is held, end
// to end, to what a stored board is held to: a Satellites board must hold the Satellites table (or it is not a
// Satellites board, and the screen keeps its table and its track's stop); no sender and no transmit control comes in
// on a file; and what a file carries out is the board, with nothing of the station.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

vi.mock('../api', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  const auto: Record<string, unknown> = {}
  for (const k of Object.keys(actual)) auto[k] = typeof actual[k] === 'function' ? vi.fn(async () => null) : actual[k]
  return { ...auto, appVersion: vi.fn(async () => '0.25.0'), saveTextAs: vi.fn(async (name: string) => `/home/op/Downloads/${name}`) }
})
vi.mock('../toast', async (importOriginal) => ({ ...(await importOriginal<Record<string, unknown>>()), pushToast: vi.fn() }))

import * as api from '../api'
import { pushToast } from '../toast'
import { BoardControl } from './BoardControl'
import { __resetBoardEditForTests } from './boardEditSession'
import { resetBoards } from './ownBoard.testkit'
import type { Board } from '../features/boards/boardSchema'
import { SectionBoard } from '../features/sections/SectionBoard'
import { SATS_BOARD, SAT_SCHEDULE } from '../features/sections/satsBoard'
import { boardLibraryState, useBoardInUse } from '../features/widgets/boardHost'
import { __resetPlaceLocksForTests, setRadioOnAir, usePlaceLockOf } from '../features/widgets/boardLocks'
import { factoryBoards } from '../features/widgets/factoryBoards'
import { WIDGET_CATALOG } from '../features/widgets/registry'
import { planBoardImport } from '../features/widgets/boardImport'
import { ShellSlotHost } from '../shell/shellSlots'

vi.setConfig({ testTimeout: 15_000 })
vi.stubGlobal(
  'ResizeObserver',
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
)

const cell = (x: number, widgets: string[], more: Record<string, unknown> = {}) => ({ x, y: 0, w: 1, h: 1, items: widgets.map((widget) => ({ key: widget, widget })), ...more })
const fileText = (frame: string, cells: unknown[], more: Record<string, unknown> = {}) => JSON.stringify({ format: 'nexus-board', app: '0.25.0', board: { v: 1, id: 'theirs', name: 'Theirs', frame, layouts: { xl: { cols: cells.length || 1, cells } }, ...more } })
const boardsOf = (home: string): Board[] => boardLibraryState().library.homes[home as 'free']?.boards ?? []
const widgetsOf = (b: Board) => Object.values(b.layouts).flatMap((l) => l!.cells.flatMap((c) => c.items.map((i) => i.widget)))

/** Pick a file in the Boards menu's Import a board…, as the system's open dialog would hand it over. */
async function pick(text: string) {
  fireEvent.pointerDown(screen.getByRole('button', { name: /Boards/ }), { button: 0, pointerType: 'mouse' })
  act(() => void fireEvent.click(screen.getByRole('menuitem', { name: /Import a board/ })))
  const input = document.querySelector<HTMLInputElement>('input[data-board-import]')!
  const file = new File([text], 'theirs.nexus-board.json', { type: 'application/json' })
  if (typeof file.text !== 'function') Object.defineProperty(file, 'text', { value: async () => text })
  await act(async () => void fireEvent.change(input, { target: { files: [file] } }))
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeNull())
}
const press = (name: string) => act(() => void fireEvent.click(screen.getByRole('button', { name })))

function Satellites() {
  return (
    <>
      <ShellSlotHost name="boardTools" className="shell-group board-tools" />
      <SectionBoard spec={SATS_BOARD} name="Satellites" editable renderLead={() => <button type="button" className="sats-track-stop">■</button>} />
    </>
  )
}
/** A free place with the board control, as Conditions hosts it. */
function FreePlace() {
  const lock = usePlaceLockOf('conditions')
  const shown = useBoardInUse('conditions')
  const stock = { v: 1, id: 'factory:conditions-dx', name: 'DX', frame: 'free', layouts: { xl: { cols: 1, cells: [cell(0, ['clock'])] } } } as unknown as Board
  return (
    <>
      <BoardControl place="conditions" home="free" factory={[]} factorySegments={false} current={shown ?? stock} locked={lock} />
      <output data-shown>{shown?.id ?? 'stock'}</output>
    </>
  )
}

beforeEach(() => {
  resetBoards()
  __resetBoardEditForTests()
  __resetPlaceLocksForTests()
  vi.mocked(pushToast).mockClear()
  vi.mocked(api.saveTextAs).mockClear()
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

describe('importing on Satellites: the board must hold the Satellites table', () => {
  it.each([
    ['no table', [cell(0, ['clock'])]],
    ['the table behind a tab', [cell(0, ['clock', SAT_SCHEDULE], { tabs: true })]],
    ['the table sharing its cell', [cell(0, [SAT_SCHEDULE, 'clock'])]],
  ])('a file with %s is never a Satellites board: it can only go to the free boards, and the screen keeps its table and the track’s stop', async (_, cells) => {
    const { container } = render(<Satellites />)
    await pick(fileText('free', cells))
    expect(document.body.textContent).toContain('does not hold this screen’s own table')
    expect(screen.queryByRole('button', { name: 'Add and switch to it' })).toBeNull()
    press('Add to my free boards')
    expect(boardsOf('section-sats'), 'nothing was added to Satellites').toEqual([])
    expect(boardsOf('free').length).toBe(1)
    expect(widgetsOf(boardsOf('free')[0])).not.toContain(SAT_SCHEDULE)
    expect(container.querySelectorAll('.section-board .sats-track-stop').length).toBe(1)
    expect(container.querySelector('.section-board .board-canvas')?.getAttribute('data-board')).not.toBe(boardsOf('free')[0].id)
  })

  it('a file with the table alone in its cell is a Satellites board: added and switched to, the table and the stop still on screen', async () => {
    const { container } = render(<Satellites />)
    await pick(fileText('free', [cell(0, [SAT_SCHEDULE]), cell(1, ['clock'])]))
    expect(document.body.textContent).toContain('For this screen')
    press('Add and switch to it')
    expect(boardsOf('section-sats').length).toBe(1)
    expect(container.querySelector('.section-board .board-canvas')?.getAttribute('data-board')).toBe(boardsOf('section-sats')[0].id)
    expect(container.querySelectorAll('.section-board .sats-track-stop').length).toBe(1)
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})

describe('importing a free board: no sender and no transmit control comes in', () => {
  it('a file that names senders is added without them, each named as left out; nothing on the board added can transmit', async () => {
    render(<FreePlace />)
    await pick(fileText('free', [cell(0, ['clock', 'callRoster']), cell(1, ['bandActivity', 'contests'])]))
    const left = [...document.querySelectorAll('.board-import-left li')].map((li) => li.textContent ?? '')
    expect(left.length).toBe(2)
    for (const l of left) expect(l).toMatch(/can start a transmission|belongs to another screen/)
    press('Add and switch to it')
    const added = boardsOf('free')
    expect(added.length).toBe(1)
    expect(widgetsOf(added[0]).sort()).toEqual(['clock', 'contests'])
    for (const w of widgetsOf(added[0])) expect(WIDGET_CATALOG.get(w)?.transmits, w).toBe('never')
    expect(document.querySelector('[data-shown]')!.textContent).toBe(added[0].id)
  })

  it('a file that asks for a transmit control as a panel is refused whole: nothing is added anywhere', async () => {
    render(<FreePlace />)
    await pick(fileText('free', [cell(0, ['clock']), cell(1, ['ptt'])]))
    expect(document.body.textContent).toContain('This file asks for a transmit control as a panel')
    expect(screen.getAllByRole('button').filter((b) => b.closest('[role="dialog"]')).map((b) => b.textContent)).toEqual(['Close'])
    press('Close')
    expect(Object.values(boardLibraryState().library.homes).flatMap((h) => h?.boards ?? [])).toEqual([])
  })

  it('an FT board’s file read on a free place goes to FT’s boards with its sender, and is not shown here', async () => {
    render(<FreePlace />)
    await pick(fileText('ft', [cell(0, ['callRoster'])]))
    expect(document.body.textContent).toContain('Made for FT')
    press('Add to FT’s boards')
    expect(boardsOf('free')).toEqual([])
    expect(boardsOf('ft').map(widgetsOf)).toEqual([['callRoster']])
    expect(document.querySelector('[data-shown]')!.textContent).toBe('stock')
    void factoryBoards
  })

  it('while the radio is on the air an import is not offered: it waits like every other change', () => {
    render(<FreePlace />)
    act(() => setRadioOnAir(true))
    fireEvent.pointerDown(screen.getByRole('button', { name: /Boards/ }), { button: 0, pointerType: 'mouse' })
    expect(screen.getByRole('menuitem', { name: /Import a board/ }).getAttribute('aria-disabled')).toBe('true')
    // Export changes nothing and is still offered.
    expect(screen.getByRole('menuitem', { name: /Export/ }).getAttribute('aria-disabled')).not.toBe('true')
  })
})

describe('export from a screen whose stock boards are its own (Conditions)', () => {
  it('names the stock board by its name, never by its id: in the menu, in the file’s name and in the file; and the file imports back as that board', async () => {
    render(<FreePlace />)
    fireEvent.pointerDown(screen.getByRole('button', { name: /Boards/ }), { button: 0, pointerType: 'mouse' })
    const entry = screen.getByRole('menuitem', { name: /Export/ })
    expect(entry.textContent).toContain('Export “DX”…')
    expect(entry.textContent).not.toContain('factory:')
    act(() => void fireEvent.click(entry))
    await waitFor(() => expect(vi.mocked(api.saveTextAs)).toHaveBeenCalledTimes(1))
    const [name, text] = vi.mocked(api.saveTextAs).mock.calls[0]
    expect(name).toBe('DX.nexus-board.json')
    const out = JSON.parse(text)
    expect(out.board.name).toBe('DX')
    // Back in through the import's own reading: the same board, under the same name.
    const plan = planBoardImport(text, 'free', WIDGET_CATALOG)
    if (!plan.ok) throw new Error(plan.reason)
    expect([plan.home, plan.here, plan.board.name, plan.left]).toEqual(['free', true, 'DX', []])
    expect(plan.board.layouts).toEqual(out.board.layouts)
  })
})

describe('export', () => {
  it('saves the board on screen through Save As, under its own name, holding the board and nothing of the station', async () => {
    render(<Satellites />)
    fireEvent.pointerDown(screen.getByRole('button', { name: /Boards/ }), { button: 0, pointerType: 'mouse' })
    expect(screen.getByRole('menuitem', { name: /Export/ }).textContent).toContain('Export “Satellites”…')
    act(() => void fireEvent.click(screen.getByRole('menuitem', { name: /Export/ })))
    await waitFor(() => expect(vi.mocked(api.saveTextAs)).toHaveBeenCalledTimes(1))
    const [name, text] = vi.mocked(api.saveTextAs).mock.calls[0]
    expect(name).toBe('Satellites.nexus-board.json')
    const out = JSON.parse(text)
    expect(Object.keys(out).sort()).toEqual(['app', 'board', 'format'])
    expect([out.format, out.app, out.board.name, out.board.frame]).toEqual(['nexus-board', '0.25.0', 'Satellites', 'free'])
    expect(Object.keys(out.board).sort().filter((k) => !['v', 'id', 'name', 'frame', 'layouts', 'head', 'settings', 'base', 'tags'].includes(k))).toEqual([])
    await waitFor(() => expect(vi.mocked(pushToast).mock.calls.some(([m]) => String(m).includes('Satellites.nexus-board.json'))).toBe(true))
  })
})
