import { describe, it, expect } from 'vitest'
import { BOARD_NAME_MAX, coerceBoard, importBoard, exportBoard, type Board } from './boardSchema'
import { MAX_BOARDS_PER_HOME, coerceBoardLibrary, emptyBoardLibrary, type BoardLibrary } from './boardStore'
import { addImported, copyOf, createBlank, freshId, putBack, removeBoard, renameBoard, replaceBoard, restoreTarget, setBoardTags, uniqueName, type LibraryResult } from './boardLibrary'
import { CATALOG, FILL_IDS, stacked } from './boards.testkit'

// WHAT IS DONE TO THE LIBRARY OF BOARDS (features/boards/boardLibrary): pure, each answer a new library or a
// refusal, and every answer a library the store's own gate reads back unchanged.

const [F1, F2] = FILL_IDS
const valid = (raw: unknown, factory = false): Board => {
  const res = coerceBoard(raw, CATALOG, { factory })
  if (!res.ok) throw new Error(res.reason)
  return res.board
}
const board = (id: string, frame = 'ft', name = id, widget = F1) => valid(stacked({ v: 1, id, name, frame, layouts: { lg: { cols: 2, cells: [{ widget, x: 0, y: 0 }] } } }))
const ROSTER = valid({ ...board('x', 'ft', ''), id: 'factory:ft-roster' }, true)
const CLASSIC = valid({ ...board('x', 'ft', '', F2), id: 'factory:ft-classic' }, true)
const PHONE = valid({ ...board('x', 'phone', ''), id: 'factory:phone' }, true)
const FACTORY = [ROSTER, CLASSIC, PHONE]

function ok(res: LibraryResult): { library: BoardLibrary; board: Board } {
  if (!res.ok) throw new Error(res.reason)
  // Every answer is a library the store reads back as it is: nothing an operation makes is repaired by a load.
  expect(coerceBoardLibrary(JSON.parse(JSON.stringify(res.library)), CATALOG).library).toEqual(res.library)
  return res
}
const ids = (l: BoardLibrary, home: 'ft' | 'free' | 'phone' = 'ft') => (l.homes[home]?.boards ?? []).map((b) => b.id)
const names = (l: BoardLibrary, home: 'ft' | 'free' = 'ft') => (l.homes[home]?.boards ?? []).map((b) => b.name)

describe('freshId and uniqueName', () => {
  it('an id is made from the name, is never a factory id, and is numbered past what is taken', () => {
    expect(freshId('My Roster', [])).toBe('my-roster')
    expect(freshId('My Roster', ['my-roster', 'my-roster-2'])).toBe('my-roster-3')
    expect(freshId('factory:ft-roster', ['factory:ft-roster'])).toBe('factory-ft-roster')
    expect(freshId('  ÉTÉ / 夏 !!', [])).toBe('ete')
    for (const odd of ['', '夏', '---', '../..', '__proto__', 'Stop TX'.repeat(40)]) {
      const id = freshId(odd, [])
      expect(id, odd).toMatch(/^[a-z0-9][a-z0-9_-]{0,47}$/)
      expect(id.includes(':')).toBe(false)
    }
    expect(freshId('', ['board'])).toBe('board-2')
  })

  it('a name is cleaned, never empty, and numbered while another board has it, within the 64 characters', () => {
    expect(uniqueName('  My‮  board\n', [])).toBe('My board')
    expect(uniqueName('', [])).toBe('Board')
    expect(uniqueName('', [], 'Mon tableau')).toBe('Mon tableau')
    expect(uniqueName('Roster', ['Roster', 'roster (2)'])).toBe('Roster (3)')
    const long = 'x'.repeat(200)
    const got = uniqueName(long, ['x'.repeat(BOARD_NAME_MAX)])
    expect(got.length).toBeLessThanOrEqual(BOARD_NAME_MAX)
    expect(got.endsWith(' (2)')).toBe(true)
  })
})

describe('a blank board, a copy, a duplicate', () => {
  it('a blank board has the home’s frame, no panel, a fresh id', () => {
    const { library, board: b } = ok(createBlank(emptyBoardLibrary(), 'free', 'Shack overview'))
    expect(b).toEqual({ v: 1, id: 'shack-overview', name: 'Shack overview', frame: 'free', layouts: { xl: { cols: 1, cells: [] } } })
    expect(ids(library, 'free')).toEqual(['shack-overview'])
    // A section's home and an operating home: the frame is the home's, from code.
    expect(ok(createBlank(library, 'section-sats', 'Pass')).board.frame).toBe('free')
    expect(ok(createBlank(library, 'cw', 'Run')).board.frame).toBe('cw')
  })

  it('the first change to a factory board makes the copy: the same panels under a fresh id, and `base` names the factory board', () => {
    const { library, board: copy } = ok(copyOf(emptyBoardLibrary(), 'ft', ROSTER, 'My Roster', FACTORY))
    expect(copy.id).toBe('my-roster')
    expect(copy.base).toBe('factory:ft-roster')
    expect(copy.layouts).toEqual(ROSTER.layouts)
    expect(copy.layouts).not.toBe(ROSTER.layouts)
    expect(ids(library)).toEqual(['my-roster'])
    // A copy of the copy keeps the base and gets its own id and name.
    const second = ok(copyOf(library, 'ft', copy, copy.name, FACTORY))
    expect(second.board).toMatchObject({ id: 'my-roster-2', name: 'My Roster (2)', base: 'factory:ft-roster' })
  })

  it('a copy never takes a factory board’s id, even where its name spells one', () => {
    const odd = { ...ROSTER, id: 'factory:ft-roster' }
    const { board: b } = ok(copyOf(emptyBoardLibrary(), 'ft', odd, 'factory:ft-roster', FACTORY))
    expect(b.id).toBe('factory-ft-roster')
  })

  it('a board of another frame is refused: no operation moves a board between frames', () => {
    expect(copyOf(emptyBoardLibrary(), 'free', ROSTER, 'x')).toEqual({ ok: false, reason: 'frame' })
    expect(copyOf(emptyBoardLibrary(), 'cw', ROSTER, 'x')).toEqual({ ok: false, reason: 'frame' })
    expect(copyOf(emptyBoardLibrary(), 'ft', board('s', 'free'), 'x')).toEqual({ ok: false, reason: 'frame' })
  })

  it('the 25th board of a home is refused, never dropped later by a load', () => {
    let library = emptyBoardLibrary()
    for (let i = 0; i < MAX_BOARDS_PER_HOME; i++) library = ok(createBlank(library, 'ft', `B${i}`)).library
    expect(createBlank(library, 'ft', 'one more')).toEqual({ ok: false, reason: 'full' })
    expect(copyOf(library, 'ft', ROSTER, 'copy', FACTORY)).toEqual({ ok: false, reason: 'full' })
    // Another home is not full.
    expect(createBlank(library, 'cw', 'cw one').ok).toBe(true)
  })
})

describe('rename, tags, replace', () => {
  const start = () => ok(copyOf(ok(copyOf(emptyBoardLibrary(), 'ft', ROSTER, 'Run', FACTORY)).library, 'ft', CLASSIC, 'Search', FACTORY)).library

  it('rename cleans the name, numbers a clash, keeps the id, and an empty name keeps the old one', () => {
    let l = ok(renameBoard(start(), 'ft', 'run', '  Contest\trun ')).library
    expect(names(l)).toEqual(['Contest run', 'Search'])
    expect(ids(l)).toEqual(['run', 'search'])
    l = ok(renameBoard(l, 'ft', 'search', 'contest RUN')).library
    expect(names(l)).toEqual(['Contest run', 'contest RUN (2)'])
    expect(ok(renameBoard(l, 'ft', 'run', '   ')).board.name).toBe('Contest run')
    // Renaming a board to its own name is not a clash with itself.
    expect(ok(renameBoard(l, 'ft', 'run', 'Contest run')).board.name).toBe('Contest run')
    expect(renameBoard(l, 'ft', 'factory:ft-roster', 'x')).toEqual({ ok: false, reason: 'missing' })
  })

  it('tags are the listed ones; none removes the field', () => {
    let l = ok(setBoardTags(start(), 'ft', 'run', ['fieldday', 'nope', 'contest'])).library
    expect(l.homes.ft!.boards[0].tags).toEqual(['contest', 'fieldday'])
    l = ok(setBoardTags(l, 'ft', 'run', [])).library
    expect('tags' in l.homes.ft!.boards[0]).toBe(false)
  })

  it('replace puts the edited board where the old one stood, under the same id, and refuses another frame’s', () => {
    const l = start()
    const edited: Board = { ...l.homes.ft!.boards[0], layouts: CLASSIC.layouts }
    const next = ok(replaceBoard(l, 'ft', edited)).library
    expect(ids(next)).toEqual(['run', 'search'])
    expect(next.homes.ft!.boards[0].layouts).toEqual(CLASSIC.layouts)
    expect(replaceBoard(l, 'ft', { ...edited, frame: 'free' })).toEqual({ ok: false, reason: 'frame' })
    expect(replaceBoard(l, 'ft', { ...edited, id: 'no-such' })).toEqual({ ok: false, reason: 'missing' })
    expect(l.homes.ft!.boards[0].layouts, 'the library handed in is not changed').toEqual(ROSTER.layouts)
  })
})

describe('delete, and putting it back', () => {
  const three = () => {
    let l = emptyBoardLibrary()
    for (const n of ['A', 'B', 'C']) l = ok(createBlank(l, 'ft', n)).library
    return l
  }

  it('a deleted board goes at once and comes back where it stood', () => {
    const res = removeBoard(three(), 'ft', 'b')
    if (!res.ok) throw new Error(res.reason)
    expect(ids(res.library)).toEqual(['a', 'c'])
    expect(res.removed).toMatchObject({ home: 'ft', index: 1 })
    expect(ids(ok(putBack(res.library, res.removed)).library)).toEqual(['a', 'b', 'c'])
  })

  it('the last board of a home leaves no empty entry, and a factory board cannot be deleted', () => {
    const one = ok(createBlank(emptyBoardLibrary(), 'ft', 'A')).library
    const res = removeBoard(one, 'ft', 'a')
    expect(res.ok && res.library).toEqual(emptyBoardLibrary())
    expect(removeBoard(one, 'ft', 'factory:ft-roster')).toEqual({ ok: false, reason: 'missing' })
    expect(removeBoard(one, 'cw', 'a')).toEqual({ ok: false, reason: 'missing' })
  })

  it('putting back is refused where its id was taken since, and where the home filled up', () => {
    const res = removeBoard(three(), 'ft', 'b')
    if (!res.ok) throw new Error(res.reason)
    const taken = ok(createBlank(res.library, 'ft', 'B')).library
    expect(putBack(taken, res.removed)).toEqual({ ok: false, reason: 'id' })
    let full = res.library
    for (let i = 0; full.homes.ft!.boards.length < MAX_BOARDS_PER_HOME; i++) full = ok(createBlank(full, 'ft', `Z${i}`)).library
    expect(putBack(full, res.removed)).toEqual({ ok: false, reason: 'full' })
  })

  it('boards a newer build wrote ride through every operation untouched', () => {
    const future = { v: 9, id: 'future', shape: 'unknown' }
    const { library } = coerceBoardLibrary({ v: 2, homes: { ft: { boards: [stacked({ v: 1, id: 'a', name: 'A', frame: 'ft', layouts: { lg: { cols: 1, cells: [{ widget: F1, x: 0, y: 0 }] } } })], kept: [future] } } }, CATALOG)
    const renamed = ok(renameBoard(library, 'ft', 'a', 'Z')).library
    expect(renamed.homes.ft!.kept).toEqual([future])
    const gone = removeBoard(renamed, 'ft', 'a')
    expect(gone.ok && gone.library.homes.ft).toEqual({ boards: [], kept: [future] })
  })
})

describe('an import always adds a board; it never replaces one', () => {
  it('a file whose board has the id of one already there is added beside it under a fresh id', () => {
    const l = ok(copyOf(emptyBoardLibrary(), 'ft', ROSTER, 'Run', FACTORY)).library
    const file = exportBoard(l.homes.ft!.boards[0], '1.26.0')
    const read = importBoard(file, CATALOG, { home: 'ft', factoryIds: () => FACTORY.map((b) => b.id) })
    if (!read.ok) throw new Error(read.reason)
    const { library, board: added } = ok(addImported(l, 'ft', read.board, undefined, FACTORY))
    expect(ids(library)).toEqual(['run', 'run-2'])
    expect(added.name).toBe('Run (2)')
    expect(added.base).toBe('factory:ft-roster')
    expect(library.homes.ft!.boards[0], 'the board that was there is as it was').toEqual(l.homes.ft!.boards[0])
  })

  it('a file made for another screen is refused for this home', () => {
    const read = importBoard(exportBoard(board('x', 'cw')), CATALOG)
    if (!read.ok) throw new Error(read.reason)
    expect(addImported(emptyBoardLibrary(), 'ft', read.board, undefined)).toEqual({ ok: false, reason: 'frame' })
    expect(addImported(emptyBoardLibrary(), 'cw', read.board, 'From a friend').ok).toBe(true)
  })
})

describe('Restore factory board: a switch back, never a delete', () => {
  it('the board it was copied from where this build still has it, else the frame’s first factory board, else none', () => {
    const copy = ok(copyOf(emptyBoardLibrary(), 'ft', CLASSIC, 'Mine', FACTORY)).board
    expect(restoreTarget(copy, FACTORY)!.id).toBe('factory:ft-classic')
    expect(restoreTarget({ ...copy, base: 'factory:gone' }, FACTORY)!.id).toBe('factory:ft-roster')
    expect(restoreTarget(board('blank'), FACTORY)!.id).toBe('factory:ft-roster')
    expect(restoreTarget(CLASSIC, FACTORY)!.id).toBe('factory:ft-classic')
    // Never another frame's factory board, even where `base` names one.
    expect(restoreTarget({ ...copy, base: 'factory:phone' }, FACTORY)!.id).toBe('factory:ft-roster')
    expect(restoreTarget(board('s', 'free'), FACTORY)).toBeNull()
  })
})
