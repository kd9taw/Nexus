// @vitest-environment jsdom
//
// THE IMPORT DIALOG (components/BoardImportDialog): what a board file is, before anything is added. It says what the
// file holds, every panel left out and why, where the board will go, and that transmit controls are never in a board
// file; a file refused whole says why and offers nothing to add; a board for another screen cannot be switched to.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { BoardImportDialog } from './BoardImportDialog'
import { planBoardImport, type BoardImportPlan } from '../features/widgets/boardImport'
import { WIDGET_CATALOG } from '../features/widgets/registry'
import { SAT_SCHEDULE } from '../features/sections/satsBoard'

const cell = (x: number, widgets: string[]) => ({ x, y: 0, w: 1, h: 1, items: widgets.map((widget) => ({ key: widget, widget })) })
const file = (frame: string, cells: unknown[], name = 'Theirs') => JSON.stringify({ format: 'nexus-board', app: '0.25.0', board: { v: 1, id: 'theirs', name, frame, layouts: { xl: { cols: cells.length || 1, cells } } } })
const open = (plan: BoardImportPlan) => {
  const onAdd = vi.fn()
  const onClose = vi.fn()
  render(<BoardImportDialog plan={plan} onAdd={onAdd} onClose={onClose} />)
  return { onAdd, onClose, text: () => document.body.textContent ?? '', buttons: () => screen.getAllByRole('button').map((b) => b.textContent) }
}
afterEach(cleanup)

describe('the import dialog', () => {
  it('a board for this screen: what it is, its panels, the standing line about transmit controls, a name, and both ways to add it', () => {
    const d = open(planBoardImport(file('free', [cell(0, ['clock']), cell(1, ['contests'])]), 'free', WIDGET_CATALOG))
    expect(d.text()).toContain('A Nexus board, saved by Nexus 0.25.0')
    expect(d.text()).toContain('For this screen')
    expect(d.text()).toContain('Clock')
    expect(d.text()).toContain('Contests')
    expect(d.text()).toContain('Transmit controls are never in a board file')
    expect(d.text()).not.toContain('Left out')
    expect((screen.getByRole('textbox', { name: 'Name' }) as HTMLInputElement).value).toBe('Theirs')
    expect(d.buttons()).toEqual(['Cancel', 'Add to my boards', 'Add and switch to it'])
    fireEvent.change(screen.getByRole('textbox', { name: 'Name' }), { target: { value: 'From Dave' } })
    fireEvent.click(screen.getByRole('button', { name: 'Add and switch to it' }))
    expect(d.onAdd.mock.calls).toEqual([['From Dave', true, []]])
    fireEvent.click(screen.getByRole('button', { name: 'Add to my boards' }))
    expect(d.onAdd.mock.calls[1]).toEqual(['From Dave', false, []])
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(d.onClose).toHaveBeenCalled()
  })

  it('names every panel left out, each with its reason: a sender on a board that cannot transmit, a panel this Nexus has not, another screen’s part', () => {
    const d = open(planBoardImport(file('free', [cell(0, ['clock', 'callRoster', 'noSuchPanel', SAT_SCHEDULE])]), 'free', WIDGET_CATALOG))
    expect(d.text()).toContain('Left out')
    const left = [...document.querySelectorAll('.board-import-left li')].map((li) => li.textContent)
    expect(left.length).toBe(3)
    expect(left.find((l) => l!.includes('Call Roster'))).toMatch(/can start a transmission/)
    expect(left.find((l) => l!.includes('noSuchPanel'))).toMatch(/has no such panel/)
    expect(left.some((l) => /part of another screen/.test(l!))).toBe(true)
    // No name is empty: a panel this build has not is named by the word in the file.
    for (const l of left) expect(l!.trim().length).toBeGreaterThan(8)
  })

  it('a board made for another screen is added to that screen’s boards and cannot be switched to from here', () => {
    const d = open(planBoardImport(file('cw', [cell(0, ['clock'])]), 'ft', WIDGET_CATALOG))
    expect(d.text()).toContain('Made for CW')
    expect(d.buttons()).toEqual(['Cancel', 'Add to CW’s boards'])
    fireEvent.click(screen.getByRole('button', { name: 'Add to CW’s boards' }))
    expect(d.onAdd.mock.calls).toEqual([['Theirs', false, []]])
  })

  it('a Satellites file without the Satellites table says it cannot be this screen’s board and offers the free boards only', () => {
    const d = open(planBoardImport(file('free', [cell(0, ['clock'])]), 'section-sats', WIDGET_CATALOG))
    expect(d.text()).toContain('does not hold this screen’s own table')
    expect(d.buttons()).toEqual(['Cancel', 'Add to my free boards'])
  })

  it.each([
    ['hello', 'This is not a Nexus board file'],
    [JSON.stringify({ format: 'nexus-board', board: { v: 99, id: 'x', name: 'X', frame: 'free', layouts: {} } }), 'made by a newer Nexus'],
    [file('free', [cell(0, ['ptt'])]), 'This file asks for a transmit control as a panel. Transmit controls are part of the frame and are never in a board.'],
  ])('a file refused whole says why, says nothing was imported, and offers nothing to add', (text, words) => {
    const d = open(planBoardImport(text, 'free', WIDGET_CATALOG))
    expect(d.text()).toContain(words)
    expect(d.text()).toContain('Nothing was imported')
    expect(d.buttons()).toEqual(['Close'])
    expect(screen.queryByRole('textbox')).toBeNull()
    expect(d.onAdd).not.toHaveBeenCalled()
  })

  it('the tag picker opens with the file’s own tags, and what is ticked when the board is added is what it carries', () => {
    const text = JSON.stringify({ format: 'nexus-board', board: { v: 1, id: 'theirs', name: 'Theirs', frame: 'free', tags: ['satpass', 'junk'], layouts: { xl: { cols: 1, cells: [cell(0, ['clock'])] } } } })
    const d = open(planBoardImport(text, 'free', WIDGET_CATALOG))
    const box = (name: string) => screen.getByRole('checkbox', { name }) as HTMLInputElement
    expect(screen.getAllByRole('checkbox').filter((c) => (c as HTMLInputElement).checked).map((c) => c.closest('label')!.textContent)).toEqual(['Satellite pass'])
    fireEvent.click(box('Contest'))
    fireEvent.click(box('Satellite pass'))
    fireEvent.click(screen.getByRole('button', { name: 'Add to my boards' }))
    expect(d.onAdd.mock.calls).toEqual([['Theirs', false, ['contest']]])
  })

  it('holds nothing that keys, sends or stops', () => {
    open(planBoardImport(file('ft', [cell(0, ['callRoster'])]), 'ft', WIDGET_CATALOG))
    expect(document.querySelector('.op-btn, [data-stop-control], .cockpit-txstrip, .cockpit-txdock')).toBeNull()
  })
})
