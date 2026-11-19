import { describe, it, expect } from 'vitest'
import { ALL_PANEL_VOCABULARIES, STOP_CONTROL_WORDS } from '../panelState'
import { SHARED_PANES } from '../sharedPanes'
import { MAX_CELLS, MAX_COLS, rowCount, type BoardLayout } from './boardGrid'
import {
  BOARD_FILE_MAX_CHARS,
  BOARD_NAME_MAX,
  BOARD_SCHEMA_VERSION,
  boardCatalog,
  coerceBoard,
  exportBoard,
  importBoard,
  namesTxControl,
  widgetAllowed,
  type Board,
  type CoercedBoard,
} from './boardSchema'
import { FRAME_IDS, FRAME_TX_WORDS, OPERATING_FRAME_IDS } from './frames'
import { CATALOG, FILL_IDS, SENDER_SPECS, SHARED_SPECS, STRIP_IDS, rng } from './boards.testkit'

// THE BOARD FORMAT, read from hostile input. Every case here is something a stored record, an
// imported file or a hand-edited blob can contain; the format's promise is that none of them gets
// past `coerceBoard` as anything but a valid board or a refusal.

const [F1, F2] = FILL_IDS
const [S1] = STRIP_IDS

const raw = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  v: 1,
  id: 'my-board',
  name: 'My DX board',
  frame: 'free',
  layouts: {
    lg: {
      cols: 2,
      cells: [
        { key: 'a', widget: F1, x: 0, y: 0, w: 1, h: 2 },
        { key: 'b', widget: S1, x: 1, y: 0, w: 1, h: 1 },
        { key: 'c', widget: F2, x: 1, y: 1, w: 1, h: 1 },
      ],
    },
  },
  ...over,
})

function ok(res: CoercedBoard): Board {
  if (!res.ok) throw new Error(`refused: ${res.reason}`)
  return res.board
}
const cellsOf = (b: Board) => Object.values(b.layouts).flatMap((l) => l.cells)

/** What every board that comes out of the gate satisfies. */
function expectBoard(board: Board) {
  expect(board.v).toBe(BOARD_SCHEMA_VERSION)
  expect(FRAME_IDS).toContain(board.frame)
  expect(board.name.length).toBeLessThanOrEqual(BOARD_NAME_MAX)
  expect(Object.keys(board.layouts).length).toBeGreaterThan(0)
  for (const layout of Object.values(board.layouts) as BoardLayout[]) {
    expect(layout.cols).toBeGreaterThanOrEqual(1)
    expect(layout.cols).toBeLessThanOrEqual(MAX_COLS)
    expect(layout.cells.length).toBeLessThanOrEqual(MAX_CELLS)
    expect(new Set(layout.cells.map((c) => c.key)).size, 'cell keys are unique').toBe(layout.cells.length)
    for (const c of layout.cells) {
      const spec = CATALOG.get(c.widget)
      expect(spec, `${c.widget} is in the catalogue`).toBeDefined()
      expect(widgetAllowed(spec!, board.frame), `${c.widget} may stand in ${board.frame}`).toBe(true)
      expect(namesTxControl(c.widget) || namesTxControl(c.key)).toBe(false)
      expect(c.x + c.w).toBeLessThanOrEqual(layout.cols)
    }
    expect(rowCount(layout)).toBeLessThanOrEqual(MAX_CELLS * 12)
  }
  // It round-trips: through JSON and through the gate again, it is the same board.
  const again = coerceBoard(JSON.parse(JSON.stringify(board)), CATALOG)
  expect(again).toEqual({ ok: true, board, dropped: [] })
}

describe('a well-formed board loads as it was written', () => {
  it('keeps its id, name, frame and cells, and round-trips', () => {
    const res = coerceBoard(raw(), CATALOG)
    const board = ok(res)
    expect(res.ok && res.dropped).toEqual([])
    expect(board).toMatchObject({ v: 1, id: 'my-board', name: 'My DX board', frame: 'free' })
    expect(board.layouts.lg!.cells.map((c) => [c.key, c.widget, c.x, c.y, c.w, c.h])).toEqual([
      ['a', F1, 0, 0, 1, 2],
      ['b', S1, 1, 0, 1, 1],
      ['c', F2, 1, 1, 1, 1],
    ])
    expectBoard(board)
  })

  it('a board of every shared pane loads whole', () => {
    const cells = SHARED_PANES.map((p, i) => ({ widget: p.id, x: i % 4, y: Math.floor(i / 4), w: 1, h: 1 }))
    const board = ok(coerceBoard(raw({ layouts: { xl: { cols: 4, cells } } }), CATALOG))
    expect(cellsOf(board).map((c) => c.widget).sort()).toEqual(SHARED_PANES.map((p) => p.id).sort())
    expectBoard(board)
  })
})

describe('unknown widget ids are dropped, and the rest of the board loads', () => {
  it('an id the catalogue lacks goes, and is reported', () => {
    const res = coerceBoard(raw({ layouts: { lg: { cols: 2, cells: [{ widget: 'noSuchWidget', x: 0, y: 0 }, { widget: F1, x: 1, y: 0 }] } } }), CATALOG)
    const board = ok(res)
    expect(cellsOf(board).map((c) => c.widget)).toEqual([F1])
    expect(res.ok && res.dropped).toEqual(['noSuchWidget'])
    expect(board.layouts.lg!.cols, 'the column it stood in goes with it').toBe(1)
    expectBoard(board)
  })

  it('an id that is not an id at all goes: a number, an object, a path, markup', () => {
    const cells = [{ widget: 7 }, { widget: { id: F1 } }, { widget: '../../etc' }, { widget: '<img onerror=x>' }, { widget: '' }, null, 'spots', { widget: F1 }]
    const board = ok(coerceBoard(raw({ layouts: { lg: { cols: 1, cells } } }), CATALOG))
    expect(cellsOf(board).map((c) => c.widget)).toEqual([F1])
  })

  it('a board is only as wide as the catalogue it is read with', () => {
    const small = boardCatalog(SHARED_SPECS.filter((s) => s.id === F1))
    const board = ok(coerceBoard(raw(), small))
    expect(cellsOf(board).map((c) => c.widget)).toEqual([F1])
  })

  it('a widget may stand once on a board unless its entry says otherwise', () => {
    const twice = { cols: 2, cells: [{ widget: F1, x: 0, y: 0 }, { widget: F1, x: 1, y: 0 }] }
    expect(cellsOf(ok(coerceBoard(raw({ layouts: { lg: twice } }), CATALOG))).length).toBe(1)
    const multi = boardCatalog([{ id: F1, role: 'fill', frames: 'any', transmits: 'never', multiple: true }])
    expect(cellsOf(ok(coerceBoard(raw({ layouts: { lg: twice } }), multi))).map((c) => c.key)).toEqual([F1, `${F1}-2`])
  })

  it('two cells with one key are told apart, so a key is always one cell', () => {
    const cells = [{ key: 'same', widget: F1, x: 0, y: 0 }, { key: 'same', widget: F2, x: 1, y: 0 }]
    const keys = cellsOf(ok(coerceBoard(raw({ layouts: { lg: { cols: 2, cells } } }), CATALOG))).map((c) => c.key)
    expect(new Set(keys).size).toBe(2)
  })
})

describe('sizes are clamped', () => {
  it.each([
    ['negative', { x: -40, y: -40, w: -40, h: -40 }],
    ['huge', { x: 1e9, y: 1e9, w: 1e9, h: 1e9 }],
    ['not finite', { x: Number.NaN, y: Number.POSITIVE_INFINITY, w: Number.NEGATIVE_INFINITY, h: Number.NaN }],
    ['not numbers', { x: '3', y: null, w: {}, h: [2] }],
    ['fractions', { x: 0.4, y: 0.6, w: 1.5, h: 2.49 }],
  ])('%s sizes give a cell inside its grid', (_name, size) => {
    const board = ok(coerceBoard(raw({ layouts: { lg: { cols: 3, cells: [{ widget: F1, ...size }, { widget: F2, x: 1, y: 0, w: 1, h: 1 }] } } }), CATALOG))
    expectBoard(board)
    expect(cellsOf(board).length).toBe(2)
  })

  it('a column count of any size is brought into range', () => {
    for (const cols of [-3, 0, 1e12, Number.NaN, '4', null]) {
      const board = ok(coerceBoard(raw({ layouts: { lg: { cols, cells: [{ widget: F1, x: 0, y: 0 }] } } }), CATALOG))
      expectBoard(board)
    }
  })

  it('a hundred thousand cells are not laid out: the board keeps the cap and no more', () => {
    const cells = Array.from({ length: 100_000 }, (_, i) => ({ widget: SHARED_PANES[i % SHARED_PANES.length].id, x: i, y: i, w: 1e6, h: 1e6 }))
    const multi = boardCatalog(SHARED_SPECS.map((s) => ({ ...s, multiple: true })))
    const res = coerceBoard(raw({ layouts: { lg: { cols: 12, cells } } }), multi)
    expect(cellsOf(ok(res)).length).toBe(MAX_CELLS)
  })

  it('a tier this build does not have is not kept, and a board with no readable layout is the empty board', () => {
    const board = ok(coerceBoard(raw({ layouts: { huge: { cols: 2, cells: [{ widget: F1 }] }, lg: 'nope' } }), CATALOG))
    expect(Object.keys(board.layouts)).toEqual(['xl'])
    expect(cellsOf(board)).toEqual([])
    expectBoard(board)
  })
})

describe('a version this build cannot read is refused, never guessed at', () => {
  it.each([[0], [-1], [2], [99], [1.5], ['1'], [null], [undefined]])('v = %s is refused', (v) => {
    expect(coerceBoard(raw({ v }), CATALOG)).toEqual({ ok: false, reason: 'version' })
  })

  it('an older record with no version field at all is refused the same way', () => {
    const old = raw()
    delete old.v
    expect(coerceBoard(old, CATALOG)).toEqual({ ok: false, reason: 'version' })
  })
})

describe('THE STOP LINE: a board that names a transmit control is refused whole', () => {
  const naming = (widget: string) => raw({ layouts: { lg: { cols: 2, cells: [{ widget: F1, x: 0, y: 0 }, { widget, x: 1, y: 0 }] } } })

  it.each([...STOP_CONTROL_WORDS, ...FRAME_TX_WORDS])('a cell naming "%s" refuses the board', (word) => {
    expect(coerceBoard(naming(word), CATALOG)).toEqual({ ok: false, reason: 'names-tx-control' })
  })

  it.each(['stopTx', 'STOP_TX', 'Stop-Tx', 'PTT', 'tx-dock', 'TxStrip', 'halt_tx', 'Tune'])('however it is spelled: "%s"', (word) => {
    expect(coerceBoard(naming(word), CATALOG)).toEqual({ ok: false, reason: 'names-tx-control' })
  })

  it('in any tier’s layout, as a cell’s key, or as a settings key', () => {
    expect(coerceBoard(raw({ layouts: { lg: { cols: 1, cells: [{ widget: F1 }] }, xs: { cols: 1, cells: [{ widget: 'ptt' }] } } }), CATALOG).ok).toBe(false)
    expect(coerceBoard(raw({ layouts: { lg: { cols: 1, cells: [{ key: 'stopTx', widget: F1 }] } } }), CATALOG).ok).toBe(false)
    expect(coerceBoard(raw({ settings: { dock: { hidden: true } } }), CATALOG).ok).toBe(false)
  })

  it('it is a refusal, not a repair: the board’s other widgets are not loaded either', () => {
    const res = coerceBoard(naming('stopTx'), CATALOG)
    expect(res).toEqual({ ok: false, reason: 'names-tx-control' })
    expect('board' in res).toBe(false)
  })

  it('a pane that merely contains such a word is not one: the guard is whole-word, as the pane vocabularies’ is', () => {
    for (const id of ['voiceKeyer', 'txmsgs', 'tuneHistory', 'stopwatch']) expect(namesTxControl(id), id).toBe(false)
    expect(coerceBoard(raw({ frame: 'phone', layouts: { lg: { cols: 1, cells: [{ widget: 'voiceKeyer' }] } } }), CATALOG).ok).toBe(true)
  })

  it('the catalogue itself cannot be given one: a transmit control with a widget id is a build error', () => {
    for (const id of ['stopTx', 'ptt', 'dock', 'tx-strip', 'Tune']) {
      expect(() => boardCatalog([{ id, role: 'content', frames: 'any', transmits: 'never' }]), id).toThrow(/transmit control/)
    }
  })

  it('…so even a catalogue built wrongly by hand cannot make a board that names one load', () => {
    const forged = { get: (id: string) => ({ id, role: 'content' as const, frames: 'any' as const, transmits: 'never' as const }), ids: ['ptt'] }
    expect(coerceBoard(naming('ptt'), forged)).toEqual({ ok: false, reason: 'names-tx-control' })
  })

  it('no id any cockpit vocabulary has today, and no shared pane, is refused by the word list (control)', () => {
    const today = [...ALL_PANEL_VOCABULARIES.flatMap((v) => [...v.panelIds]), ...SHARED_PANES.map((p) => p.id)]
    expect(today.filter(namesTxControl)).toEqual([])
  })
})

describe('a widget stands only in a frame that may host it', () => {
  it('a sender is dropped from a free board: nothing on a free board transmits', () => {
    const res = coerceBoard(raw({ frame: 'free', layouts: { lg: { cols: 2, cells: [{ widget: 'txmsgs', x: 0 }, { widget: F1, x: 1 }] } } }), CATALOG)
    expect(cellsOf(ok(res)).map((c) => c.widget)).toEqual([F1])
    expect(res.ok && res.dropped).toEqual(['txmsgs'])
  })

  it('a sender is dropped from another section’s frame, and kept in its own', () => {
    const cells = [{ widget: 'txmsgs', x: 0 }, { widget: 'voiceKeyer', x: 1 }, { widget: F1, x: 2 }]
    const inFt = ok(coerceBoard(raw({ frame: 'ft', layouts: { lg: { cols: 3, cells } } }), CATALOG))
    expect(cellsOf(inFt).map((c) => c.widget)).toEqual(['txmsgs', F1])
    const inPhone = ok(coerceBoard(raw({ frame: 'phone', layouts: { lg: { cols: 3, cells } } }), CATALOG))
    expect(cellsOf(inPhone).map((c) => c.widget)).toEqual(['voiceKeyer', F1])
    expectBoard(inFt)
    expectBoard(inPhone)
  })

  it('no free board holds a sender, whatever frames its entry lists (computed over every frame and spec)', () => {
    for (const spec of SENDER_SPECS) {
      expect(widgetAllowed(spec, 'free')).toBe(false)
      for (const f of OPERATING_FRAME_IDS) expect(widgetAllowed(spec, f)).toBe((spec.frames as readonly string[]).includes(f))
    }
  })

  it('…and a catalogue built wrongly by hand, with a sender listed for every frame, still puts none on a free board', () => {
    const forged = { get: (id: string) => ({ id, role: 'fill' as const, frames: 'any' as const, transmits: 'starts' as const }), ids: ['feedA'] }
    const cells = [{ widget: 'feedA', x: 0, y: 0 }]
    expect(cellsOf(ok(coerceBoard(raw({ frame: 'free', layouts: { lg: { cols: 1, cells } } }), forged)))).toEqual([])
    expect(cellsOf(ok(coerceBoard(raw({ frame: 'ft', layouts: { lg: { cols: 1, cells } } }), forged))).length).toBe(1)
  })

  it('a sender must list its operating frames: `any`, none, or the free frame is a build error', () => {
    expect(() => boardCatalog([{ id: 'feedA', role: 'fill', frames: 'any', transmits: 'starts' }])).toThrow(/operating frames/)
    expect(() => boardCatalog([{ id: 'feedA', role: 'fill', frames: [], transmits: 'starts' }])).toThrow(/operating frames/)
    expect(() => boardCatalog([{ id: 'feedA', role: 'fill', frames: ['ft', 'free'], transmits: 'starts' }])).toThrow(/operating frames/)
  })

  it('a frame this build does not have refuses the board', () => {
    for (const frame of ['dock', 'operate', '', 7, null, undefined]) expect(coerceBoard(raw({ frame }), CATALOG)).toEqual({ ok: false, reason: 'frame' })
  })
})

describe('the rest of the record', () => {
  it('junk is not a board', () => {
    for (const junk of [null, undefined, 7, 'board', [], [raw()], () => raw()]) expect(coerceBoard(junk, CATALOG)).toEqual({ ok: false, reason: 'not-a-board' })
  })

  it('a name is plain text of bounded length: control and direction-override characters go', () => {
    const board = ok(coerceBoard(raw({ name: `  My\u0000 ‮board\n\n${'x'.repeat(500)}` }), CATALOG))
    expect(board.name.startsWith('My board')).toBe(true)
    expect(board.name.length).toBe(BOARD_NAME_MAX)
    expect(ok(coerceBoard(raw({ name: { toString: () => 'x' } }), CATALOG)).name).toBe('')
  })

  it('an id read from outside is never a factory id', () => {
    expect(ok(coerceBoard(raw({ id: 'factory:ft-roster' }), CATALOG)).id).toBe('board')
    expect(ok(coerceBoard(raw({ id: '../x' }), CATALOG)).id).toBe('board')
    expect(ok(coerceBoard(raw({ id: 'factory:ft-roster' }), CATALOG, { factory: true })).id).toBe('factory:ft-roster')
  })

  it('settings are kept per cell as bounded plain data; anything else in them is dropped', () => {
    const settings = {
      a: { filter: 'needed', rows: 12, on: true, none: null, list: [1, 'two', { three: 3 }], bad: Number.NaN, fn: undefined, long: 'x'.repeat(5000) },
      ghost: { filter: 'x' },
      c: 'not an object',
    }
    const board = ok(coerceBoard(raw({ settings }), CATALOG))
    expect(board.settings).toEqual({ a: { filter: 'needed', rows: 12, on: true, none: null, list: [1, 'two', { three: 3 }] } })
    expectBoard(board)
  })

  it('settings cannot reach a prototype', () => {
    const hostile = JSON.parse('{"a":{"__proto__":{"polluted":true},"constructor":{"prototype":{"polluted":true}},"ok":1}}')
    const board = ok(coerceBoard(raw({ settings: hostile }), CATALOG))
    expect(board.settings).toEqual({ a: { ok: 1 } })
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()
  })

  it('settings nested past the depth limit, or larger than a cell may carry, are dropped', () => {
    const deep = { a: { l1: { l2: { l3: { l4: { l5: { l6: 'too deep' } } } } } } }
    expect(JSON.stringify(ok(coerceBoard(raw({ settings: deep }), CATALOG)).settings)).not.toContain('too deep')
    const big = { a: Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`k${i}`, 'x'.repeat(250)])) }
    expect(ok(coerceBoard(raw({ settings: big }), CATALOG)).settings).toBeUndefined()
  })
})

describe('400 generated hostile records: the gate never throws, and whatever it lets through is a valid board', () => {
  const pool: unknown[] = [null, undefined, -1, 0, 1, 2, 1e12, -1e12, Number.NaN, '', 'x', 'ptt', 'stopTx', 'free', 'ft', 'lg', [], {}, true, FILL_IDS[0], STRIP_IDS[0], 'txmsgs', 'noSuch']
  function junk(next: () => number, depth: number): unknown {
    const r = next()
    if (depth > 3 || r < 0.35) return pool[Math.floor(next() * pool.length)]
    if (r < 0.55) return Array.from({ length: Math.floor(next() * 5) }, () => junk(next, depth + 1))
    const keys = ['v', 'id', 'name', 'frame', 'layouts', 'settings', 'lg', 'xs', 'xl', 'cols', 'cells', 'widget', 'key', 'x', 'y', 'w', 'h', 'colWeights', 'rowWeights']
    return Object.fromEntries(Array.from({ length: 1 + Math.floor(next() * 7) }, () => [keys[Math.floor(next() * keys.length)], junk(next, depth + 1)]))
  }
  /** A mostly well-formed record with junk spliced in, so the gate's later stages are reached too. */
  function nearBoard(next: () => number): unknown {
    const cells = Array.from({ length: Math.floor(next() * 10) }, () => ({
      key: next() < 0.2 ? junk(next, 3) : undefined,
      widget: next() < 0.75 ? CATALOG.ids[Math.floor(next() * CATALOG.ids.length)] : junk(next, 3),
      x: next() < 0.8 ? Math.round((next() - 0.3) * 30) : junk(next, 3),
      y: next() < 0.8 ? Math.round((next() - 0.3) * 30) : junk(next, 3),
      w: next() < 0.8 ? Math.round((next() - 0.3) * 30) : junk(next, 3),
      h: next() < 0.8 ? Math.round((next() - 0.3) * 30) : junk(next, 3),
    }))
    return {
      v: next() < 0.9 ? 1 : junk(next, 3),
      id: next() < 0.5 ? 'b1' : junk(next, 3),
      name: next() < 0.5 ? 'n' : junk(next, 3),
      frame: next() < 0.9 ? FRAME_IDS[Math.floor(next() * FRAME_IDS.length)] : junk(next, 3),
      layouts: { [['xs', 'sm', 'md', 'lg', 'xl', 'zz'][Math.floor(next() * 6)]]: { cols: junk(next, 3), cells, colWeights: junk(next, 2), rowWeights: junk(next, 2) } },
      settings: junk(next, 1),
    }
  }

  it('holds for every seed', () => {
    let loaded = 0
    for (let seed = 1; seed <= 400; seed++) {
      const next = rng(seed)
      for (const input of [junk(next, 0), nearBoard(next)]) {
        let res!: CoercedBoard
        expect(() => (res = coerceBoard(input, CATALOG)), `seed ${seed}`).not.toThrow()
        if (res.ok) {
          loaded++
          expectBoard(res.board)
        }
      }
    }
    // The generator must actually reach the far side of the gate, or this proves nothing.
    expect(loaded).toBeGreaterThan(100)
  })
})

describe('one board as a file: importing is the same gate', () => {
  it('an exported board imports as the same board', () => {
    const board = ok(coerceBoard(raw({ settings: { a: { filter: 'needed' } } }), CATALOG))
    expect(importBoard(exportBoard(board), CATALOG)).toEqual({ ok: true, board, dropped: [] })
  })

  it('an exported board carries placements and settings and nothing else', () => {
    const file = JSON.parse(exportBoard(ok(coerceBoard(raw(), CATALOG))))
    expect(Object.keys(file)).toEqual(['format', 'board'])
    expect(Object.keys(file.board).sort()).toEqual(['frame', 'id', 'layouts', 'name', 'v'])
  })

  it('refuses what is not a board file: not JSON, another format, too large, a bare board', () => {
    expect(importBoard('{not json', CATALOG)).toEqual({ ok: false, reason: 'not-a-board' })
    expect(importBoard(JSON.stringify({ format: 'something-else', board: raw() }), CATALOG)).toEqual({ ok: false, reason: 'not-a-board' })
    expect(importBoard(JSON.stringify(raw()), CATALOG)).toEqual({ ok: false, reason: 'not-a-board' })
    expect(importBoard(' '.repeat(BOARD_FILE_MAX_CHARS + 1), CATALOG)).toEqual({ ok: false, reason: 'not-a-board' })
  })

  it('a file that names a transmit control, or is of another version, is refused as a stored one is', () => {
    const file = (board: unknown) => JSON.stringify({ format: 'nexus-board', board })
    expect(importBoard(file(raw({ layouts: { lg: { cols: 1, cells: [{ widget: 'stopTx' }] } } })), CATALOG)).toEqual({ ok: false, reason: 'names-tx-control' })
    expect(importBoard(file(raw({ v: 2 })), CATALOG)).toEqual({ ok: false, reason: 'version' })
  })
})
