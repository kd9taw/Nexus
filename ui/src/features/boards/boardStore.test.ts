// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { coerceBoard, type Board } from './boardSchema'
import { BOARD_STORE_VERSION, MAX_BOARDS_PER_FRAME, activeBoard, coerceBoardStore, emptyBoardStore, loadBoardStore, saveBoardStore, type BoardStore } from './boardStore'
import { CATALOG, FILL_IDS, STRIP_IDS, stacked } from './boards.testkit'

// THE BOARDS A WINDOW KEEPS, against a real Storage: per window, coerced on the way in, and never
// erasing what this build cannot read.

const [F1, F2] = FILL_IDS
const [S1] = STRIP_IDS
const KEY = 'nexus.boards'

function board(id: string, frame = 'ft', cells: Array<Record<string, unknown>> = [{ widget: F1, x: 0, y: 0 }]): Record<string, unknown> {
  return stacked({ v: 1, id, name: id, frame, layouts: { lg: { cols: 2, cells } } })
}
const valid = (raw: unknown): Board => {
  const res = coerceBoard(raw, CATALOG)
  if (!res.ok) throw new Error(res.reason)
  return res.board
}
/** The store alone, for the cases that are about what loads. */
const storeOf = (raw: unknown, catalog = CATALOG) => coerceBoardStore(raw, catalog).store
function setUrl(search: string) {
  window.history.replaceState(null, '', `/${search}`)
}

beforeEach(() => {
  window.localStorage.clear()
  setUrl('')
})
afterEach(() => setUrl(''))

describe('coerceBoardStore', () => {
  it('junk, an empty record and a record of another shape all read as no boards', () => {
    for (const junk of [null, undefined, 7, 'x', [], {}, { v: 1 }, { v: 1, frames: [] }, { v: 0, frames: {} }]) {
      expect(storeOf(junk, CATALOG)).toEqual(emptyBoardStore())
    }
  })

  it('keeps each frame’s boards and its current board', () => {
    const store = storeOf({ v: 1, frames: { ft: { active: 'b2', boards: [board('b1'), board('b2')] }, free: { boards: [board('side', 'free')] } } }, CATALOG)
    expect(store.frames.ft!.boards.map((b) => b.id)).toEqual(['b1', 'b2'])
    expect(store.frames.ft!.active).toBe('b2')
    expect(store.frames.free!.boards.map((b) => b.id)).toEqual(['side'])
  })

  it('every board is put through the gate: unknown widgets go, sizes are clamped', () => {
    const store = storeOf({ v: 1, frames: { ft: { boards: [board('b1', 'ft', [{ widget: 'noSuch' }, { widget: F1, x: -9, y: 1e9, w: 400, h: -2 }])] } } }, CATALOG)
    expect(store.frames.ft!.boards[0].layouts.lg).toEqual({ cols: 2, cells: [{ x: 0, y: 0, w: 2, h: 1, items: [{ key: F1, widget: F1 }] }] })
  })

  it('a board that names a transmit control is not loaded, and is not carried either', () => {
    const store = storeOf({ v: 1, frames: { ft: { boards: [board('bad', 'ft', [{ widget: 'stopTx' }]), board('good')] } } }, CATALOG)
    expect(store.frames.ft!.boards.map((b) => b.id)).toEqual(['good'])
    expect(JSON.stringify(store)).not.toContain('stopTx')
  })

  it('a board filed under a frame other than its own is dropped: a sender’s board cannot be moved to a free frame by editing the record', () => {
    const store = storeOf({ v: 1, frames: { free: { boards: [board('moved', 'ft', [{ widget: 'callRoster' }])] }, nosuch: { boards: [board('x')] } } }, CATALOG)
    expect(store).toEqual(emptyBoardStore())
  })

  it('two boards with one id: the first stands', () => {
    const store = storeOf({ v: 1, frames: { ft: { boards: [board('b1', 'ft', [{ widget: F1 }]), board('b1', 'ft', [{ widget: F2 }])] } } }, CATALOG)
    expect(store.frames.ft!.boards.length).toBe(1)
    expect(store.frames.ft!.boards[0].layouts.lg!.cells[0].items[0].widget).toBe(F1)
  })

  it('a frame keeps at most its cap of boards', () => {
    const many = Array.from({ length: 500 }, (_, i) => board(`b${i}`))
    expect(storeOf({ v: 1, frames: { ft: { boards: many } } }, CATALOG).frames.ft!.boards.length).toBe(MAX_BOARDS_PER_FRAME)
  })

  it('the current board must exist or be a factory id; anything else is forgotten', () => {
    const at = (active: unknown) => storeOf({ v: 1, frames: { ft: { active, boards: [board('b1')] } } }, CATALOG).frames.ft!.active
    expect(at('b1')).toBe('b1')
    expect(at('factory:ft-roster')).toBe('factory:ft-roster')
    expect(at('gone')).toBeUndefined()
    expect(at('stopTx')).toBeUndefined()
    expect(at(7)).toBeUndefined()
  })

  it('a board of a version this build cannot read is carried untouched, and coercing again still carries it', () => {
    const newer = { ...board('future'), v: 2, somethingNew: { nested: [1, 2, 3] } }
    const store = storeOf({ v: 1, frames: { ft: { boards: [board('b1'), newer] } } }, CATALOG)
    expect(store.frames.ft!.boards.map((b) => b.id)).toEqual(['b1'])
    expect(store.frames.ft!.kept).toEqual([newer])
    expect(storeOf(JSON.parse(JSON.stringify(store)), CATALOG)).toEqual(store)
  })

  it('only a board a NEWER build wrote is carried: no version, an older one, a fraction or a string has no reader coming', () => {
    const not = [0, -1, 1.5, 2.5, '2', null, undefined, Number.NaN, Number.POSITIVE_INFINITY].map((v, i) => ({ ...board(`n${i}`), v }))
    const store = storeOf({ v: 1, frames: { ft: { boards: [board('b1'), ...not, { ...board('future'), v: 7 }] } } }, CATALOG)
    expect(store.frames.ft!.boards.map((b) => b.id)).toEqual(['b1'])
    expect(store.frames.ft!.kept).toEqual([{ ...board('future'), v: 7 }])
  })

  it('a carried board that this build can read is a board again: nothing is lost across a downgrade and the upgrade back', () => {
    const store = storeOf({ v: 1, frames: { ft: { boards: [board('b1')], kept: [board('came-back'), { ...board('still-future'), v: 3 }, 'junk'] } } }, CATALOG)
    expect(store.frames.ft!.boards.map((b) => b.id)).toEqual(['b1', 'came-back'])
    expect(store.frames.ft!.kept).toEqual([{ ...board('still-future'), v: 3 }])
  })

  it('a carried record that names a transmit control is not carried on', () => {
    const store = storeOf({ v: 1, frames: { ft: { boards: [board('b1')], kept: [board('bad', 'ft', [{ widget: 'ptt' }])] } } }, CATALOG)
    expect(JSON.stringify(store)).not.toContain('ptt')
  })

  it('what it returns round-trips', () => {
    const store = storeOf({ v: 1, frames: { ft: { active: 'b2', boards: [board('b1'), board('b2', 'ft', [{ widget: S1, x: 0 }, { widget: F1, x: 1 }])] } } }, CATALOG)
    expect(storeOf(JSON.parse(JSON.stringify(store)), CATALOG)).toEqual(store)
  })
})

describe('what a read did not keep is handed back, per frame', () => {
  it('a clean record loses nothing', () => {
    expect(coerceBoardStore({ v: 1, frames: { ft: { active: 'b1', boards: [board('b1'), board('b2')] } } }, CATALOG).lost).toEqual({})
  })

  it('names the widgets and keys dropped from boards that loaded, and counts the boards that did not load', () => {
    const raw = {
      v: 1,
      frames: {
        ft: {
          boards: [
            { ...board('b1', 'ft', [{ widget: 'noSuch' }, { key: 'ptt', widget: F1 }]), settings: { orphan: { x: 1 } } },
            board('bad', 'ft', [{ widget: 'stopTx' }]),
            board('b1'),
            board('wrong-frame', 'phone'),
            { ...board('future'), v: 9 },
          ],
        },
        cw: { boards: [board('fine', 'cw')] },
      },
    }
    const { store, lost } = coerceBoardStore(raw, CATALOG)
    expect(store.frames.ft!.boards.map((b) => b.id)).toEqual(['b1'])
    // The newer-version board is carried, so it is not counted as lost.
    expect(lost).toEqual({ ft: { dropped: ['noSuch'], droppedKeys: ['orphan', 'ptt'], boards: 3 } })
  })

  it('a load hands it back while the record on disk still holds what was lost', () => {
    const text = JSON.stringify({ v: 1, frames: { ft: { boards: [board('b1', 'ft', [{ widget: 'noSuch' }, { widget: F1 }])] } } })
    window.localStorage.setItem(KEY, text)
    const res = loadBoardStore(CATALOG)
    expect(res.lost).toEqual({ ft: { dropped: ['noSuch'], droppedKeys: [], boards: 0 } })
    expect(window.localStorage.getItem(KEY), 'reading rewrites nothing').toBe(text)
  })
})

describe('load and save, per window', () => {
  const one = (): BoardStore => ({ v: BOARD_STORE_VERSION, frames: { ft: { active: 'b1', boards: [valid(board('b1'))] } } })

  it('nothing stored is no boards', () => {
    expect(loadBoardStore(CATALOG)).toEqual({ store: emptyBoardStore(), newer: false, lost: {} })
  })

  it('what is saved is what loads', () => {
    expect(saveBoardStore(one())).toBe(true)
    expect(loadBoardStore(CATALOG).store).toEqual(one())
  })

  it('unparseable text reads as no boards', () => {
    window.localStorage.setItem(KEY, '{{{')
    expect(loadBoardStore(CATALOG).store).toEqual(emptyBoardStore())
  })

  it('a hand-edited record is coerced on load', () => {
    window.localStorage.setItem(KEY, JSON.stringify({ v: 1, frames: { ft: { boards: [board('b1', 'ft', [{ widget: 'ptt' }]), board('b2', 'ft', [{ widget: F1, w: 1e9 }])] } } }))
    const { store } = loadBoardStore(CATALOG)
    expect(store.frames.ft!.boards.map((b) => b.id)).toEqual(['b2'])
    expect(store.frames.ft!.boards[0].layouts.lg!.cells[0].w, 'no wider than the board').toBe(2)
  })

  it('a torn-off window opens on the main window’s boards and then keeps its own', () => {
    saveBoardStore(one())
    setUrl('?panel=operate')
    expect(loadBoardStore(CATALOG).store).toEqual(one())
    const own: BoardStore = { v: BOARD_STORE_VERSION, frames: { ft: { boards: [valid(board('mine'))] } } }
    saveBoardStore(own)
    expect(loadBoardStore(CATALOG).store).toEqual(own)
    expect(window.localStorage.getItem(`${KEY}.operate`)).not.toBeNull()
    setUrl('')
    expect(loadBoardStore(CATALOG).store, 'the main window’s record was not written').toEqual(one())
  })

  it('a record written by a newer build is not read and is never overwritten', () => {
    const future = JSON.stringify({ v: 2, frames: { ft: { boards: [{ shape: 'unknown' }] } }, extra: true })
    window.localStorage.setItem(KEY, future)
    expect(loadBoardStore(CATALOG)).toEqual({ store: emptyBoardStore(), newer: true, lost: {} })
    expect(saveBoardStore(one())).toBe(false)
    expect(window.localStorage.getItem(KEY)).toBe(future)
  })
})

describe('activeBoard: the board a frame shows', () => {
  const factory = [valid(board('own-ft'))].map((b) => ({ ...b, id: 'factory:ft-roster' })).concat([{ ...valid(board('x', 'phone')), id: 'factory:phone' }])
  const store = storeOf({ v: 1, frames: { ft: { active: 'b2', boards: [board('b1'), board('b2')] } } }, CATALOG)

  it('the stored choice, where it still exists', () => {
    expect(activeBoard(store, 'ft', factory)!.id).toBe('b2')
    const onFactory = { ...store, frames: { ft: { ...store.frames.ft!, active: 'factory:ft-roster' } } }
    expect(activeBoard(onFactory, 'ft', factory)!.id).toBe('factory:ft-roster')
  })

  it('else the frame’s first factory board, else the operator’s first, else none', () => {
    const gone = { ...store, frames: { ft: { boards: store.frames.ft!.boards, active: 'factory:removed-in-this-build' } } }
    expect(activeBoard(gone, 'ft', factory)!.id).toBe('factory:ft-roster')
    expect(activeBoard(gone, 'ft', [])!.id).toBe('b1')
    expect(activeBoard(emptyBoardStore(), 'cw', factory)).toBeNull()
  })

  it('never a board of another frame, even where the stored choice names one', () => {
    const cross = { ...store, frames: { ft: { boards: [], active: 'factory:phone' } } }
    expect(activeBoard(cross, 'ft', factory)!.id).toBe('factory:ft-roster')
  })
})
