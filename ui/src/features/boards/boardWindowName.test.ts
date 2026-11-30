import { describe, expect, it } from 'vitest'
import { boardOfWindowPanel, boardWindowPanel } from './boardWindowName'

describe('a board’s own window, by name', () => {
  it('is letters and digits only, and reads back to the one id it was made from', () => {
    for (const id of ['mine', 'my-board', 'my_board-2', 'a', '9lives', 'x-y_z-0', 'h-u', 'board', 'boardh']) {
      const name = boardWindowPanel(id)!
      expect(name, id).toMatch(/^[A-Za-z0-9]+$/)
      expect(boardOfWindowPanel(name), id).toBe(id)
    }
    // Two ids never share a name: the two separators are written apart, and as letters an id cannot hold.
    const names = ['a-b', 'a_b', 'ab', 'ahb', 'aub'].map((id) => boardWindowPanel(id))
    expect(new Set(names).size).toBe(5)
  })

  it('a factory board has no window, and a name that is no board’s reads as none', () => {
    for (const id of ['factory:ft-roster', '', 'Has Space', 'UPPER', '-lead', 'a'.repeat(60)]) expect(boardWindowPanel(id), id).toBeNull()
    for (const panel of ['operate', 'connect', 'board', 'boardX', 'board-my', 'boardmy board', 'boards:ft', 'waterfall', 'boardH']) expect(boardOfWindowPanel(panel), panel).toBeNull()
  })
})
