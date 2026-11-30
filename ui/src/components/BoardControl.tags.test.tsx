// @vitest-environment jsdom
//
// A BOARD'S TAGS (Boards ▸ Tags…, and the import dialog's picker): what a board is for, from the fixed list of five.
// A board of the operator's own is tagged from the Boards menu; the tags are kept on the board, shown beside it in
// the Boards list, and four at most. A tag is a label: setting one switches nothing and transmits nothing.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'

vi.mock('../api', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>()
  const auto: Record<string, unknown> = {}
  for (const k of Object.keys(actual)) auto[k] = typeof actual[k] === 'function' ? vi.fn(async () => null) : actual[k]
  return auto
})

import { BoardControl } from './BoardControl'
import { __resetBoardEditForTests } from './boardEditSession'
import { resetBoards } from './ownBoard.testkit'
import { copyOf } from '../features/boards/boardLibrary'
import type { Board } from '../features/boards/boardSchema'
import { boardLibraryState, changeBoardLibrary, showBoard, useBoardInUse } from '../features/widgets/boardHost'
import { __resetPlaceLocksForTests, setRadioOnAir, usePlaceLockOf } from '../features/widgets/boardLocks'

const cell = (x: number, widgets: string[]) => ({ x, y: 0, w: 1, h: 1, items: widgets.map((widget) => ({ key: widget, widget })) })
const STOCK = { v: 1, id: 'factory:conditions-dx', name: 'DX', frame: 'free', layouts: { xl: { cols: 1, cells: [cell(0, ['clock'])] } } } as unknown as Board
const mine = (): Board[] => boardLibraryState().library.homes.free?.boards ?? []

function FreePlace() {
  const lock = usePlaceLockOf('conditions')
  const shown = useBoardInUse('conditions')
  return <BoardControl place="conditions" home="free" factory={[]} factorySegments={false} current={shown ?? STOCK} locked={lock} />
}
const make = (name: string) => {
  let id = ''
  act(() => {
    changeBoardLibrary((l) => {
      const res = copyOf(l, 'free', STOCK, name, [])
      if (!res.ok) throw new Error(res.reason)
      id = res.board.id
      return res.library
    })
    showBoard('conditions', id)
  })
  return id
}
const openMenu = () => fireEvent.pointerDown(screen.getByRole('button', { name: /Boards/ }), { button: 0, pointerType: 'mouse' })
const box = (name: string) => screen.getByRole('checkbox', { name }) as HTMLInputElement

beforeEach(() => {
  resetBoards()
  __resetBoardEditForTests()
  __resetPlaceLocksForTests()
  Element.prototype.hasPointerCapture = () => false
  Element.prototype.setPointerCapture = () => {}
  Element.prototype.releasePointerCapture = () => {}
  Element.prototype.scrollIntoView = () => {}
})
afterEach(cleanup)

describe('Boards ▸ Tags…', () => {
  it('offers the five tags for a board of the operator’s own, keeps what is ticked on the board, and shows it in the Boards list', async () => {
    render(<FreePlace />)
    make('Run')
    openMenu()
    act(() => void fireEvent.click(screen.getByRole('menuitem', { name: /^Tags/ })))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeNull())
    expect(screen.getAllByRole('checkbox').map((c) => c.closest('label')!.textContent)).toEqual(['Contest', 'POTA/SOTA activation', 'Satellite pass', 'DX chase', 'Field Day'])
    expect(screen.getAllByRole('checkbox').every((c) => !(c as HTMLInputElement).checked)).toBe(true)
    fireEvent.click(box('Contest'))
    fireEvent.click(box('Field Day'))
    act(() => void fireEvent.click(screen.getByRole('button', { name: 'Save' })))
    expect(mine()[0].tags).toEqual(['contest', 'fieldday'])
    expect(screen.queryByRole('dialog')).toBeNull()
    // The list names them beside the board.
    openMenu()
    expect(screen.getAllByRole('menuitem').map((i) => i.textContent ?? '').find((x) => x.startsWith('✓Run'))).toContain('Contest, Field Day')
  })

  it('opens with the board’s tags ticked; unticking all of them leaves the board with none; Cancel changes nothing', async () => {
    render(<FreePlace />)
    const id = make('Run')
    act(() => void changeBoardLibrary((l) => ({ ...l, homes: { ...l.homes, free: { boards: l.homes.free!.boards.map((b) => (b.id === id ? { ...b, tags: ['satpass'] } : b)) } } })))
    const open = async () => {
      openMenu()
      act(() => void fireEvent.click(screen.getByRole('menuitem', { name: /^Tags/ })))
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeNull())
    }
    await open()
    expect(box('Satellite pass').checked).toBe(true)
    fireEvent.click(box('Contest'))
    act(() => void fireEvent.click(screen.getByRole('button', { name: 'Cancel' })))
    expect(mine()[0].tags).toEqual(['satpass'])
    await open()
    fireEvent.click(box('Satellite pass'))
    act(() => void fireEvent.click(screen.getByRole('button', { name: 'Save' })))
    expect(mine()[0].tags).toBeUndefined()
  })

  it('four at most: with four ticked the fifth cannot be', async () => {
    render(<FreePlace />)
    make('Run')
    openMenu()
    act(() => void fireEvent.click(screen.getByRole('menuitem', { name: /^Tags/ })))
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeNull())
    for (const name of ['Contest', 'POTA/SOTA activation', 'Satellite pass', 'DX chase']) fireEvent.click(box(name))
    expect(box('Field Day').disabled).toBe(true)
    fireEvent.click(box('Contest'))
    expect(box('Field Day').disabled).toBe(false)
  })

  it('is for a board of the operator’s own only, and waits while the radio is on the air like every other change', () => {
    render(<FreePlace />)
    openMenu()
    expect(screen.getByRole('menuitem', { name: /^Tags/ }).getAttribute('aria-disabled'), 'on the stock board').toBe('true')
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' })
    make('Run')
    act(() => setRadioOnAir(true))
    openMenu()
    expect(within(screen.getByRole('menu')).getByRole('menuitem', { name: /^Tags/ }).getAttribute('aria-disabled'), 'on the air').toBe('true')
  })
})
