// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { coerceBoard, type Board } from './boardSchema'
import {
  BOARD_LIBRARY_KEY,
  BOARD_PLACES_KEY,
  BOARD_STORE_VERSION,
  CONDITIONS_PLACE,
  MAX_BOARDS_PER_HOME,
  STAGE_PLACE,
  boardInUse,
  coerceBoardLibrary,
  coerceBoardPlaces,
  emptyBoardLibrary,
  lastOwnBoard,
  loadBoardLibrary,
  loadBoardPlaces,
  placeHome,
  saveBoardLibrary,
  saveBoardPlaces,
  windowPlace,
  withBoardInUse,
  type BoardLibrary,
} from './boardStore'
import { HOME_IDS, homeFrame } from './homes'
import { OPERATING_FRAME_IDS } from './frames'
import { __resetDurableForTest } from '../durableStore'
import { CATALOG, FILL_IDS, STRIP_IDS, stacked } from './boards.testkit'

// THE LIBRARY OF BOARDS AND THE BOARD EACH PLACE SHOWS, against a real Storage: the library one for the
// station's windows, the places per window, everything coerced on the way in, and never erasing what this
// build cannot read.

const [F1, F2] = FILL_IDS
const [S1] = STRIP_IDS
const KEY = BOARD_LIBRARY_KEY
/** The record before the library: one per window, filed by frame. */
const LEGACY = 'nexus.boards'

function board(id: string, frame = 'ft', cells: Array<Record<string, unknown>> = [{ widget: F1, x: 0, y: 0 }]): Record<string, unknown> {
  return stacked({ v: 1, id, name: id, frame, layouts: { lg: { cols: 2, cells } } })
}
const valid = (raw: unknown): Board => {
  const res = coerceBoard(raw, CATALOG)
  if (!res.ok) throw new Error(res.reason)
  return res.board
}
/** The store alone, for the cases that are about what loads. */
const storeOf = (raw: unknown, catalog = CATALOG) => coerceBoardLibrary(raw, catalog).library
function setUrl(search: string) {
  window.history.replaceState(null, '', `/${search}`)
}

beforeEach(() => {
  window.localStorage.clear()
  __resetDurableForTest()
  setUrl('')
})
afterEach(() => setUrl(''))

describe('coerceBoardLibrary', () => {
  it('junk, an empty record and a record of another shape all read as no boards', () => {
    for (const junk of [null, undefined, 7, 'x', [], {}, { v: 1 }, { v: 2 }, { v: 2, homes: [] }, { v: 1, frames: [] }, { v: 0, frames: {} }, { v: 0, homes: {} }]) {
      expect(storeOf(junk, CATALOG)).toEqual(emptyBoardLibrary())
    }
  })

  it('keeps each home’s boards', () => {
    const store = storeOf({ v: 2, homes: { ft: { active: 'b2', boards: [board('b1'), board('b2')] }, free: { boards: [board('side', 'free')] }, 'section-sats': { boards: [board('pass', 'free')] } } }, CATALOG)
    expect(store.homes.ft!.boards.map((b) => b.id)).toEqual(['b1', 'b2'])
    expect(store.homes['section-sats']!.boards.map((b) => b.id)).toEqual(['pass'])
    // Which board a place shows is the places' record, never the library's.
    expect(JSON.stringify(store)).not.toContain('active')
    expect(store.homes.free!.boards.map((b) => b.id)).toEqual(['side'])
  })

  it('every board is put through the gate: unknown widgets go, sizes are clamped', () => {
    const store = storeOf({ v: 2, homes: { ft: { boards: [board('b1', 'ft', [{ widget: 'noSuch' }, { widget: F1, x: -9, y: 1e9, w: 400, h: -2 }])] } } }, CATALOG)
    expect(store.homes.ft!.boards[0].layouts.lg).toEqual({ cols: 2, cells: [{ x: 0, y: 0, w: 2, h: 1, items: [{ key: F1, widget: F1 }] }] })
  })

  it('a board that names a transmit control is not loaded, and is not carried either', () => {
    const store = storeOf({ v: 2, homes: { ft: { boards: [board('bad', 'ft', [{ widget: 'stopTx' }]), board('good')] } } }, CATALOG)
    expect(store.homes.ft!.boards.map((b) => b.id)).toEqual(['good'])
    expect(JSON.stringify(store)).not.toContain('stopTx')
  })

  it('a board filed under a home of another frame is dropped: a sender’s board cannot be moved to a free home by editing the record', () => {
    const store = storeOf({ v: 2, homes: { free: { boards: [board('moved', 'ft', [{ widget: 'callRoster' }])] }, 'section-spots': { boards: [board('moved2', 'ft')] }, cw: { boards: [board('free-in-cw', 'free')] }, nosuch: { boards: [board('x')] } } }, CATALOG)
    expect(store).toEqual(emptyBoardLibrary())
  })

  it('two boards with one id: the first stands', () => {
    const store = storeOf({ v: 2, homes: { ft: { boards: [board('b1', 'ft', [{ widget: F1 }]), board('b1', 'ft', [{ widget: F2 }])] } } }, CATALOG)
    expect(store.homes.ft!.boards.length).toBe(1)
    expect(store.homes.ft!.boards[0].layouts.lg!.cells[0].items[0].widget).toBe(F1)
  })

  it('a home keeps at most its cap of boards', () => {
    const many = Array.from({ length: 500 }, (_, i) => board(`b${i}`))
    expect(storeOf({ v: 2, homes: { ft: { boards: many } } }, CATALOG).homes.ft!.boards.length).toBe(MAX_BOARDS_PER_HOME)
  })

  it('a board of a version this build cannot read is carried untouched, and coercing again still carries it', () => {
    const newer = { ...board('future'), v: 2, somethingNew: { nested: [1, 2, 3] } }
    const store = storeOf({ v: 2, homes: { ft: { boards: [board('b1'), newer] } } }, CATALOG)
    expect(store.homes.ft!.boards.map((b) => b.id)).toEqual(['b1'])
    expect(store.homes.ft!.kept).toEqual([newer])
    expect(storeOf(JSON.parse(JSON.stringify(store)), CATALOG)).toEqual(store)
  })

  it('only a board a NEWER build wrote is carried: no version, an older one, a fraction or a string has no reader coming', () => {
    const not = [0, -1, 1.5, 2.5, '2', null, undefined, Number.NaN, Number.POSITIVE_INFINITY].map((v, i) => ({ ...board(`n${i}`), v }))
    const store = storeOf({ v: 2, homes: { ft: { boards: [board('b1'), ...not, { ...board('future'), v: 7 }] } } }, CATALOG)
    expect(store.homes.ft!.boards.map((b) => b.id)).toEqual(['b1'])
    expect(store.homes.ft!.kept).toEqual([{ ...board('future'), v: 7 }])
  })

  it('a carried board that this build can read is a board again: nothing is lost across a downgrade and the upgrade back', () => {
    const store = storeOf({ v: 2, homes: { ft: { boards: [board('b1')], kept: [board('came-back'), { ...board('still-future'), v: 3 }, 'junk'] } } }, CATALOG)
    expect(store.homes.ft!.boards.map((b) => b.id)).toEqual(['b1', 'came-back'])
    expect(store.homes.ft!.kept).toEqual([{ ...board('still-future'), v: 3 }])
  })

  it('a carried record that names a transmit control is not carried on', () => {
    const store = storeOf({ v: 2, homes: { ft: { boards: [board('b1')], kept: [board('bad', 'ft', [{ widget: 'ptt' }])] } } }, CATALOG)
    expect(JSON.stringify(store)).not.toContain('ptt')
  })

  it('what it returns round-trips', () => {
    const store = storeOf({ v: 2, homes: { ft: { active: 'b2', boards: [board('b1'), board('b2', 'ft', [{ widget: S1, x: 0 }, { widget: F1, x: 1 }])] } } }, CATALOG)
    expect(storeOf(JSON.parse(JSON.stringify(store)), CATALOG)).toEqual(store)
  })
})

describe('what a read did not keep is handed back, per home', () => {
  it('a clean record loses nothing', () => {
    expect(coerceBoardLibrary({ v: 2, homes: { ft: { active: 'b1', boards: [board('b1'), board('b2')] } } }, CATALOG).lost).toEqual({})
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
    const { library: store, lost } = coerceBoardLibrary(raw, CATALOG)
    expect(store.homes.ft!.boards.map((b) => b.id)).toEqual(['b1'])
    // The newer-version board is carried, so it is not counted as lost.
    expect(lost).toEqual({ ft: { dropped: ['noSuch'], droppedKeys: ['orphan', 'ptt'], boards: 3 } })
  })

  it('a load hands it back while the record on disk still holds what was lost', () => {
    const text = JSON.stringify({ v: 2, homes: { ft: { boards: [board('b1', 'ft', [{ widget: 'noSuch' }, { widget: F1 }])] } } })
    window.localStorage.setItem(KEY, text)
    const res = loadBoardLibrary(CATALOG)
    expect(res.lost).toEqual({ ft: { dropped: ['noSuch'], droppedKeys: [], boards: 0 } })
    expect(window.localStorage.getItem(KEY), 'reading rewrites nothing').toBe(text)
  })
})

describe('load and save: one library for the station’s windows', () => {
  const one = (): BoardLibrary => ({ v: BOARD_STORE_VERSION, homes: { ft: { boards: [valid(board('b1'))] } } })

  it('nothing stored is no boards', () => {
    expect(loadBoardLibrary(CATALOG)).toEqual({ library: emptyBoardLibrary(), newer: false, unreadable: false, lost: {} })
  })

  it('what is saved is what loads', () => {
    expect(saveBoardLibrary(one())).toBe(true)
    expect(loadBoardLibrary(CATALOG).library).toEqual(one())
  })

  it('unparseable text reads as no boards', () => {
    window.localStorage.setItem(KEY, '{{{')
    expect(loadBoardLibrary(CATALOG).library).toEqual(emptyBoardLibrary())
  })

  it('a hand-edited record is coerced on load', () => {
    window.localStorage.setItem(KEY, JSON.stringify({ v: 2, homes: { ft: { boards: [board('b1', 'ft', [{ widget: 'ptt' }]), board('b2', 'ft', [{ widget: F1, w: 1e9 }])] } } }))
    const { library: store } = loadBoardLibrary(CATALOG)
    expect(store.homes.ft!.boards.map((b) => b.id)).toEqual(['b2'])
    expect(store.homes.ft!.boards[0].layouts.lg!.cells[0].w, 'no wider than the board').toBe(2)
  })

  it('a torn-off window reads and writes the SAME library: a board made in one window is every window’s', () => {
    saveBoardLibrary(one())
    setUrl('?panel=operate')
    expect(loadBoardLibrary(CATALOG).library).toEqual(one())
    const more: BoardLibrary = { v: BOARD_STORE_VERSION, homes: { ft: { boards: [valid(board('b1')), valid(board('mine'))] } } }
    saveBoardLibrary(more)
    expect(window.localStorage.getItem(`${KEY}.operate`), 'the library is never filed per window').toBeNull()
    setUrl('')
    expect(loadBoardLibrary(CATALOG).library).toEqual(more)
  })

  it('the record before the library (one per window, filed by frame) is read where there is no library, and never written', () => {
    const old = JSON.stringify({ v: 1, frames: { ft: { active: 'b1', boards: [board('b1')] }, free: { boards: [board('side', 'free')] } } })
    window.localStorage.setItem(LEGACY, old)
    const { library } = loadBoardLibrary(CATALOG)
    expect(library.homes.ft!.boards.map((b) => b.id)).toEqual(['b1'])
    expect(library.homes.free!.boards.map((b) => b.id)).toEqual(['side'])
    saveBoardLibrary(library)
    expect(window.localStorage.getItem(LEGACY), 'the old record is left as it was').toBe(old)
    // Once there is a library, the old record is not read again.
    saveBoardLibrary(emptyBoardLibrary())
    expect(loadBoardLibrary(CATALOG).library).toEqual(emptyBoardLibrary())
  })

  it('a record written by a newer build is not read and is never overwritten', () => {
    const future = JSON.stringify({ v: 3, homes: { ft: { boards: [{ shape: 'unknown' }] } }, extra: true })
    window.localStorage.setItem(KEY, future)
    expect(loadBoardLibrary(CATALOG)).toEqual({ library: emptyBoardLibrary(), newer: true, unreadable: false, lost: {} })
    expect(saveBoardLibrary(one())).toBe(false)
    expect(window.localStorage.getItem(KEY)).toBe(future)
  })

  it('says so when something is stored that it cannot read as a library, and not when nothing is stored', () => {
    expect(loadBoardLibrary(CATALOG).unreadable, 'nothing stored').toBe(false)
    for (const text of ['{"v":2,"homes":{"free":{"boa', '[]', '7', JSON.stringify({ v: 0, homes: {} }), JSON.stringify({ v: 2, homes: [] })]) {
      window.localStorage.setItem(KEY, text)
      expect(loadBoardLibrary(CATALOG), text).toEqual({ library: emptyBoardLibrary(), newer: false, unreadable: true, lost: {} })
    }
    window.localStorage.setItem(KEY, JSON.stringify(emptyBoardLibrary()))
    expect(loadBoardLibrary(CATALOG).unreadable, 'an empty library is a library').toBe(false)
  })
})

describe('the homes', () => {
  it('each operating mode is its own home with its own frame; every other home is a free one', () => {
    for (const f of OPERATING_FRAME_IDS) expect(homeFrame(f)).toBe(f)
    for (const h of HOME_IDS.filter((h) => !(OPERATING_FRAME_IDS as readonly string[]).includes(h))) expect(homeFrame(h), h).toBe('free')
    expect(HOME_IDS).toEqual([...OPERATING_FRAME_IDS, 'free', 'section-needed', 'section-spots', 'section-pota', 'section-sats'])
  })
})

describe('the places: which board each place of a window shows', () => {
  it('a place is a home’s own screen, Conditions, the side stage or a board’s own window; anything else is no place', () => {
    for (const h of HOME_IDS) expect(placeHome(h)).toBe(h)
    expect(placeHome(CONDITIONS_PLACE)).toBe('free')
    expect(placeHome(STAGE_PLACE)).toBe('free')
    expect(placeHome(windowPlace('my-shack'))).toBe('free')
    for (const junk of ['', 'dock', 'strip', 'stopTx', 'window:', 'window:Factory:X', '__proto__', 'constructor', 'toString', 'window:../x']) expect(placeHome(junk), junk).toBeNull()
  })

  it('junk reads as no places; a name that is no place and an id that is no id are forgotten', () => {
    for (const junk of [null, 7, 'x', [], {}, { v: 1 }, { v: 1, places: [] }, { v: 2, places: { ft: 'b1' } }]) expect(coerceBoardPlaces(junk)).toEqual({ v: 1, places: {} })
    const got = coerceBoardPlaces({ v: 1, places: { ft: 'b1', cw: 'factory:cw', stage: 'my-shack', dock: 'b1', __proto__: 'b1', phone: 'Stop TX', rtty: 7, 'window:w1': 'w1', free: 'factory:../x' } })
    expect(got.places).toEqual({ ft: 'b1', cw: 'factory:cw', stage: 'my-shack', 'window:w1': 'w1' })
    expect(coerceBoardPlaces(JSON.parse(JSON.stringify(got)))).toEqual(got)
  })

  it('a window remembers at most its cap of places', () => {
    const many = Object.fromEntries(Array.from({ length: 500 }, (_, i) => [windowPlace(`b${i}`), `b${i}`]))
    expect(Object.keys(coerceBoardPlaces({ v: 1, places: many }).places).length).toBe(64)
  })

  it('per window: a torn-off window opens on the main window’s places and keeps its own from its first change', () => {
    saveBoardPlaces(withBoardInUse(loadBoardPlaces(), 'ft', 'b1'))
    setUrl('?panel=operate')
    expect(loadBoardPlaces().places).toEqual({ ft: 'b1' })
    saveBoardPlaces(withBoardInUse(loadBoardPlaces(), 'ft', 'mine'))
    expect(window.localStorage.getItem(`${BOARD_PLACES_KEY}.operate`)).not.toBeNull()
    setUrl('')
    expect(loadBoardPlaces().places, 'the main window’s places were not written').toEqual({ ft: 'b1' })
  })

  it('the last board of the operator’s own a place showed is remembered beside its choice, and is never a factory board', () => {
    const library = storeOf({ v: 2, homes: { ft: { boards: [board('a'), board('b')] }, cw: { boards: [board('c', 'cw')] } } }, CATALOG)
    let p = withBoardInUse(coerceBoardPlaces(null), 'ft', 'b')
    expect(lastOwnBoard(library, p, 'ft')!.id).toBe('b')
    // Back on a factory board, the own one is still one click away.
    p = withBoardInUse(p, 'ft', 'factory:ft-roster')
    expect(p.places.ft).toBe('factory:ft-roster')
    expect(lastOwnBoard(library, p, 'ft')!.id).toBe('b')
    saveBoardPlaces(p)
    expect(loadBoardPlaces()).toEqual(p)
    // With none remembered, or one that is gone, the home's first; never another home's; none where the home has none.
    expect(lastOwnBoard(library, coerceBoardPlaces(null), 'ft')!.id).toBe('a')
    expect(lastOwnBoard(library, coerceBoardPlaces({ v: 1, places: {}, last: { ft: 'gone' } }), 'ft')!.id).toBe('a')
    expect(lastOwnBoard(library, coerceBoardPlaces({ v: 1, places: {}, last: { ft: 'c' } }), 'ft')!.id).toBe('a')
    expect(lastOwnBoard(library, p, 'phone')).toBeNull()
    expect(coerceBoardPlaces({ v: 1, places: {}, last: { ft: 'factory:ft-roster', dock: 'a', cw: 7 } }).last).toBeUndefined()
  })

  it('withBoardInUse answers a new record and refuses a name that is no place', () => {
    const p = coerceBoardPlaces(null)
    const next = withBoardInUse(p, 'stage', 'my-shack')
    expect(p.places).toEqual({})
    expect(next.places).toEqual({ stage: 'my-shack' })
    expect(withBoardInUse(next, 'dock', 'x')).toBe(next)
  })
})

describe('boardInUse: the board a place shows', () => {
  const factory = [valid(board('own-ft'))].map((b) => ({ ...b, id: 'factory:ft-roster' })).concat([{ ...valid(board('x', 'phone')), id: 'factory:phone' }, { ...valid(board('f', 'free')), id: 'factory:conditions' }])
  const library = storeOf({ v: 2, homes: { ft: { boards: [board('b1'), board('b2')] }, free: { boards: [board('shack', 'free')] }, 'section-sats': { boards: [board('pass', 'free')] } } }, CATALOG)
  const at = (places: Record<string, string>) => coerceBoardPlaces({ v: 1, places })

  it('the remembered choice, where it still exists', () => {
    expect(boardInUse(library, at({ ft: 'b2' }), 'ft', factory)!.id).toBe('b2')
    expect(boardInUse(library, at({ ft: 'factory:ft-roster' }), 'ft', factory)!.id).toBe('factory:ft-roster')
    expect(boardInUse(library, at({ stage: 'shack' }), 'stage', factory)!.id).toBe('shack')
  })

  it('else the home’s first factory board, else the operator’s first, else none', () => {
    expect(boardInUse(library, at({ ft: 'factory:removed-in-this-build' }), 'ft', factory)!.id).toBe('factory:ft-roster')
    expect(boardInUse(library, at({}), 'ft', factory)!.id).toBe('factory:ft-roster')
    expect(boardInUse(library, at({ ft: 'gone' }), 'ft', [])!.id).toBe('b1')
    expect(boardInUse(emptyBoardLibrary(), at({}), 'cw', factory)).toBeNull()
    expect(boardInUse(library, at({}), 'no-such-place', factory)).toBeNull()
  })

  it('never a board of another home or another frame, even where the remembered choice names one', () => {
    // A section's place naming a free-library board, the free library naming a section's, FT naming Phone's factory.
    expect(boardInUse(library, at({ 'section-sats': 'shack' }), 'section-sats', factory)!.id).toBe('factory:conditions')
    expect(boardInUse(library, at({ stage: 'pass' }), 'stage', factory)!.id).toBe('factory:conditions')
    expect(boardInUse(library, at({ ft: 'factory:phone' }), 'ft', factory)!.id).toBe('factory:ft-roster')
    expect(boardInUse(library, at({ conditions: 'b1' }), 'conditions', factory)!.frame).toBe('free')
  })

  it('a board of another frame filed in a home (a library object not made by the loader) is never that home’s board', () => {
    const wrong: BoardLibrary = { v: BOARD_STORE_VERSION, homes: { ft: { boards: [valid(board('stray', 'free')), valid(board('b1'))] } } }
    expect(boardInUse(wrong, at({ ft: 'stray' }), 'ft', factory)!.id).toBe('factory:ft-roster')
    expect(boardInUse(wrong, at({ ft: 'stray' }), 'ft', [])!.id).toBe('b1')
    expect(lastOwnBoard(wrong, coerceBoardPlaces({ v: 1, places: {}, last: { ft: 'stray' } }), 'ft')!.id).toBe('b1')
  })

  it('each place keeps its own choice of the same library: Conditions, the stage and a board’s window', () => {
    const two = storeOf({ v: 2, homes: { free: { boards: [board('shack', 'free'), board('dx', 'free')] } } }, CATALOG)
    const places = at({ conditions: 'shack', stage: 'dx', [windowPlace('dx')]: 'dx' })
    expect(boardInUse(two, places, 'conditions', factory)!.id).toBe('shack')
    expect(boardInUse(two, places, 'stage', factory)!.id).toBe('dx')
    expect(boardInUse(two, places, windowPlace('dx'), factory)!.id).toBe('dx')
  })
})
