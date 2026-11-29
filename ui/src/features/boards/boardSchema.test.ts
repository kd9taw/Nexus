import { describe, it, expect } from 'vitest'
import { ALL_PANEL_VOCABULARIES, STOP_CONTROL_WORDS } from '../panelState'
import { SHARED_PANES } from '../sharedPanes'
import { MAX_COLS, MAX_ITEMS, TRACK_WEIGHT_MAX, layoutItems, type BoardLayout } from './boardGrid'
import {
  BOARD_FILE_MAX_CHARS,
  BOARD_NAME_MAX,
  BOARD_SCHEMA_VERSION,
  boardCatalog,
  coerceBoard,
  exportBoard,
  importBoard,
  namesTxControl,
  specRefusal,
  widgetAllowed,
  widgetsOf,
  mayStandInHead,
  BOARD_TAGS,
  cleanTags,
  type Board,
  type CoercedBoard,
  settingsOf,
} from './boardSchema'
import { FRAME_IDS, FRAME_SENDERS, FRAME_TX_WORDS, OPERATING_FRAME_IDS, isFrameSender } from './frames'
import { CATALOG, FILL_IDS, SENDER_SPECS, SHARED_SPECS, STRIP_IDS, rng, stacked } from './boards.testkit'

// THE BOARD FORMAT, read from hostile input. Every case here is something a stored record, an
// imported file or a hand-edited blob can contain; the format's promise is that none of them gets
// past `coerceBoard` as anything but a valid board or a refusal.

const [F1, F2] = FILL_IDS
const [S1, S2] = STRIP_IDS

// Cells are written flat here, one widget each, and `stacked` (the testkit) puts each in the
// format's own shape; the stacks' own cases write `items` out.
const raw = (over: Record<string, unknown> = {}): Record<string, unknown> => stacked({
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
/** Every widget on a board, over every tier. */
const cellsOf = (b: Board) => Object.values(b.layouts).flatMap(layoutItems)

/** What every board that comes out of the gate satisfies. */
function expectBoard(board: Board) {
  expect(board.v).toBe(BOARD_SCHEMA_VERSION)
  expect(FRAME_IDS).toContain(board.frame)
  expect(board.name.length).toBeLessThanOrEqual(BOARD_NAME_MAX)
  expect(Object.keys(board.layouts).length).toBeGreaterThan(0)
  const widgetOf = new Map<string, string>()
  for (const layout of Object.values(board.layouts) as BoardLayout[]) {
    expect(layout.cols).toBeGreaterThanOrEqual(1)
    expect(layout.cols).toBeLessThanOrEqual(MAX_COLS)
    const items = layoutItems(layout)
    expect(items.length).toBeLessThanOrEqual(MAX_ITEMS)
    expect(new Set(items.map((i) => i.key)).size, 'keys are unique in a layout').toBe(items.length)
    for (const c of layout.cells) {
      expect(c.items.length).toBeGreaterThan(0)
      expect(c.x + c.w).toBeLessThanOrEqual(layout.cols)
    }
    for (const i of items) {
      const spec = CATALOG.get(i.widget)
      expect(spec, `${i.widget} is in the catalogue`).toBeDefined()
      expect(widgetAllowed(spec!, board.frame), `${i.widget} may stand in ${board.frame}`).toBe(true)
      expect(namesTxControl(i.widget) || namesTxControl(i.key)).toBe(false)
      expect(widgetOf.get(i.key) ?? i.widget, `key ${i.key} names one widget in every tier`).toBe(i.widget)
      widgetOf.set(i.key, i.widget)
    }
  }
  // It round-trips: through JSON and through the gate again, it is the same board.
  const again = coerceBoard(JSON.parse(JSON.stringify(board)), CATALOG)
  // …and a board that passed the gate is a fixed point of it: nothing left out, moved or adjusted the second time.
  expect(again).toEqual({ ok: true, board, dropped: [], left: [], moved: [], adjusted: [], droppedKeys: [] })
}

describe('a well-formed board loads as it was written', () => {
  it('keeps its id, name, frame and cells, and round-trips', () => {
    const res = coerceBoard(raw(), CATALOG)
    const board = ok(res)
    expect(res.ok && res.dropped).toEqual([])
    expect(board).toMatchObject({ v: 1, id: 'my-board', name: 'My DX board', frame: 'free' })
    expect(board.layouts.lg!.cells.map((c) => [c.items[0].key, c.items[0].widget, c.x, c.y, c.w, c.h])).toEqual([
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

describe('a cell is a stack of widgets', () => {
  const stack = (items: unknown[], x = 0) => ({ x, y: 0, w: 1, h: 1, items })

  it('keeps the stack’s order, each widget’s key and a feed’s weight', () => {
    const board = ok(coerceBoard(raw({ layouts: { lg: { cols: 2, cells: [stack([{ widget: S1 }, { key: 'main', widget: F1, weight: 3 }]), stack([{ widget: F2, weight: 1e9 }], 1)] } }, settings: { main: { rows: 12 } } }), CATALOG))
    expect(board.layouts.lg!.cells.map((c) => c.items)).toEqual([[{ key: S1, widget: S1 }, { key: 'main', widget: F1, weight: 3 }], [{ key: F2, widget: F2, weight: TRACK_WEIGHT_MAX }]])
    expect(board.settings).toEqual({ main: { rows: 12 } })
    expectBoard(board)
  })

  it('an unknown widget goes from its stack and the rest of the stack stays; a stack left empty is no cell', () => {
    const res = coerceBoard(raw({ layouts: { lg: { cols: 2, cells: [stack([{ widget: 'noSuch' }, { widget: F1 }, 7, null, { widget: S1 }]), stack([{ widget: 'gone' }], 1)] } } }), CATALOG)
    const board = ok(res)
    expect(board.layouts.lg).toEqual({ cols: 1, cells: [{ x: 0, y: 0, w: 1, h: 1, items: [{ key: F1, widget: F1 }, { key: S1, widget: S1 }] }] })
    expect(res.ok && res.dropped).toEqual(['gone', 'noSuch'])
  })

  it('a cell that is not a stack is no cell: no items, items that are not a list, a bare widget', () => {
    const cells = [{ x: 0, y: 0 }, { x: 0, y: 0, items: 'spots' }, { x: 0, y: 0, widget: F2 }, stack([{ widget: F1 }])]
    expect(cellsOf(ok(coerceBoard({ ...raw(), layouts: { lg: { cols: 1, cells } } }, CATALOG))).map((i) => i.widget)).toEqual([F1])
  })

  it('once per board counts every stack: the second of a widget goes, whichever cell it is in', () => {
    const board = ok(coerceBoard(raw({ layouts: { lg: { cols: 2, cells: [stack([{ widget: F1 }, { widget: F1 }]), stack([{ widget: F1 }, { widget: F2 }], 1)] } } }), CATALOG))
    expect(cellsOf(board).map((i) => i.widget)).toEqual([F1, F2])
  })

  it('the cap counts widgets, not cells', () => {
    const multi = boardCatalog(SHARED_SPECS.map((s) => ({ ...s, multiple: true })))
    const cells = Array.from({ length: 10 }, (_, x) => stack(Array.from({ length: 1000 }, () => ({ widget: F1 })), x))
    expect(cellsOf(ok(coerceBoard(raw({ layouts: { lg: { cols: 10, cells } } }), multi))).length).toBe(MAX_ITEMS)
  })
})

describe('one key is one widget on a board, in every tier', () => {
  it('a key that names another widget in another tier is renumbered from its widget', () => {
    const board = ok(coerceBoard(raw({ layouts: { xs: { cols: 1, cells: [{ key: 'a', widget: F1 }] }, lg: { cols: 2, cells: [{ key: 'a', widget: F2, x: 0 }, { key: 'b', widget: F1, x: 1 }] } }, settings: { a: { rows: 5 } } }), CATALOG))
    expect(board.layouts.xs!.cells[0].items).toEqual([{ key: 'a', widget: F1 }])
    // In `lg`, `a` would have named F2: it stands under its own id. `b` is F1's own key there: kept.
    expect(layoutItems(board.layouts.lg!)).toEqual([{ key: F2, widget: F2 }, { key: 'b', widget: F1 }])
    expect(board.settings, 'so F1’s settings never reach F2').toEqual({ a: { rows: 5 } })
    expectBoard(board)
  })

  it('the same key for the same widget in two tiers is one widget: its settings and its mount follow it', () => {
    const board = ok(coerceBoard(raw({ layouts: { xs: { cols: 1, cells: [{ key: 'a', widget: F1 }] }, lg: { cols: 1, cells: [{ key: 'a', widget: F1 }] } } }), CATALOG))
    expect(cellsOf(board)).toEqual([{ key: 'a', widget: F1 }, { key: 'a', widget: F1 }])
  })

  it('a widget’s id used as another widget’s key in an earlier tier does not collide either', () => {
    const board = ok(coerceBoard(raw({ layouts: { xs: { cols: 1, cells: [{ key: F2, widget: F1 }] }, lg: { cols: 1, cells: [{ widget: F2 }] } } }), CATALOG))
    expect(layoutItems(board.layouts.lg!)).toEqual([{ key: `${F2}-2`, widget: F2 }])
    expectBoard(board)
  })
})

describe('nothing is lost silently: what was not kept as written is named, and a renamed widget keeps its settings', () => {
  const one = (cells: unknown[], settings?: unknown, layouts?: unknown) => coerceBoard(raw({ layouts: layouts ?? { lg: { cols: 4, cells } }, settings }), CATALOG)
  const stack = (items: unknown[], x = 0) => ({ x, y: 0, w: 1, h: 1, items })

  it('a key that is not a key falls back to the widget’s id, is reported, and its settings move', () => {
    const res = one([stack([{ key: 'my key!', widget: F1 }, { key: '', widget: F2 }])], { 'my key!': { rows: 4 } })
    expect(cellsOf(ok(res)).map((i) => i.key)).toEqual([F1, F2])
    expect(ok(res).settings).toEqual({ [F1]: { rows: 4 } })
    expect(res.ok && res.droppedKeys).toEqual(['', 'my key!'])
    expectBoard(ok(res))
  })

  it('settings already filed under the new key win over the old name’s', () => {
    const res = one([stack([{ key: 'ptt', widget: F1 }])], { ptt: { rows: 1 }, [F1]: { rows: 2 } })
    expect(ok(res).settings).toEqual({ [F1]: { rows: 2 } })
    expect(res.ok && res.droppedKeys, 'the old name’s settings were not used, so it is named as lost too').toEqual(['ptt'])
  })

  it('a second copy of a widget that stands once is reported as dropped', () => {
    const res = one([stack([{ widget: F1 }, { key: 'again', widget: F1 }])])
    expect(cellsOf(ok(res)).length).toBe(1)
    expect(res.ok && res.dropped).toEqual([F1])
  })

  it('a key that names two widgets in one layout: the second is renamed and the key reported; the settings stay with the first', () => {
    const res = one([stack([{ key: 'same', widget: F1 }, { key: 'same', widget: F2 }])], { same: { rows: 7 } })
    expect(cellsOf(ok(res)).map((i) => [i.key, i.widget])).toEqual([['same', F1], [F2, F2]])
    expect(ok(res).settings).toEqual({ same: { rows: 7 } })
    expect(res.ok && res.droppedKeys).toEqual(['same'])
  })

  it('a key that names another widget in a wider tier: settled by tier order (narrowest first), and reported', () => {
    const res = one([], { a: { rows: 5 } }, { xs: { cols: 1, cells: [stack([{ key: 'a', widget: F1 }])] }, lg: { cols: 1, cells: [stack([{ key: 'a', widget: F2 }])] } })
    expect(layoutItems(ok(res).layouts.lg!)).toEqual([{ key: F2, widget: F2 }])
    expect(ok(res).settings).toEqual({ a: { rows: 5 } })
    expect(res.ok && res.droppedKeys).toEqual(['a'])
  })

  it('settings filed under no widget on the board are reported', () => {
    const res = one([stack([{ widget: F1 }])], { ghost: { x: 1 }, other: 'not an object', [F1]: { rows: 1 } })
    expect(ok(res).settings).toEqual({ [F1]: { rows: 1 } })
    expect(res.ok && res.droppedKeys).toEqual(['ghost', 'other'])
  })

  it('a board that was read once reports nothing the second time: the reports are of changes, and there are none left', () => {
    const first = one([stack([{ key: 'ptt', widget: F1 }, { widget: F1 }, { widget: 'noSuch' }])], { ptt: { rows: 1 }, ghost: {} })
    expect(coerceBoard(JSON.parse(JSON.stringify(ok(first))), CATALOG)).toEqual({ ok: true, board: ok(first), dropped: [], left: [], moved: [], adjusted: [], droppedKeys: [] })
  })
})

describe('a catalogue entry’s sizes are checked when the catalogue is built', () => {
  const entry = (over: Record<string, unknown>) => [{ id: 'feedA', role: 'fill' as const, frames: 'any' as const, transmits: 'never' as const, ...over }]

  it.each([0, -3, Number.NaN, Number.POSITIVE_INFINITY, '12', null])('minWidthEm, minHeightEm or usefulWidthEm of %s is a build error that names the widget and the field', (bad) => {
    for (const dim of ['minWidthEm', 'minHeightEm', 'usefulWidthEm']) {
      expect(() => boardCatalog(entry({ [dim]: bad })), dim).toThrow(new RegExp(`"feedA" has ${dim} .*finite number above 0`))
    }
  })

  it('a finite size above 0, or none, builds', () => {
    expect(boardCatalog(entry({ minWidthEm: 12.5, minHeightEm: 8, usefulWidthEm: 40 })).ids).toEqual(['feedA'])
    expect(boardCatalog(entry({})).ids).toEqual(['feedA'])
    expect(boardCatalog(entry({ minWidthEm: undefined })).ids).toEqual(['feedA'])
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
    expect(cellsOf(ok(res)).length).toBe(MAX_ITEMS)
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

  it('in any tier’s layout, and anywhere in a stack', () => {
    expect(coerceBoard(raw({ layouts: { lg: { cols: 1, cells: [{ widget: F1 }] }, xs: { cols: 1, cells: [{ widget: 'ptt' }] } } }), CATALOG)).toEqual({ ok: false, reason: 'names-tx-control' })
    const stack = { x: 0, y: 0, w: 1, h: 1, items: [{ widget: F1 }, { widget: F2 }, { widget: 'send' }] }
    expect(coerceBoard(raw({ layouts: { lg: { cols: 1, cells: [stack] } } }), CATALOG)).toEqual({ ok: false, reason: 'names-tx-control' })
  })

  it('a NAME that is such a word is dropped and reported, and the board still loads: a label does not cost a board', () => {
    const res = coerceBoard(raw({ layouts: { lg: { cols: 2, cells: [{ key: 'stopTx', widget: F1, x: 0 }, { key: 'mine', widget: F2, x: 1 }] } }, settings: { dock: { hidden: true }, mine: { rows: 3 }, stopTx: { rows: 9 } } }), CATALOG)
    const board = ok(res)
    expect(cellsOf(board).map((i) => [i.key, i.widget])).toEqual([[F1, F1], ['mine', F2]])
    expect(board.settings, 'the widget’s settings move to the key it stands under now').toEqual({ [F1]: { rows: 9 }, mine: { rows: 3 } })
    expect(res.ok && res.droppedKeys, 'the renamed key, and the settings key that names no widget').toEqual(['dock', 'stopTx'])
    expectBoard(board)
  })

  it('it is a refusal, not a repair: the board’s other widgets are not loaded either', () => {
    const res = coerceBoard(naming('stopTx'), CATALOG)
    expect(res).toEqual({ ok: false, reason: 'names-tx-control' })
    expect('board' in res).toBe(false)
  })

  it('a name that merely contains such a word is not one: the guard is whole-word, as the pane vocabularies’ is', () => {
    for (const id of ['tuneHistory', 'stopwatch', 'beacons', 'cqZones', 'latchKey']) expect(namesTxControl(id), id).toBe(false)
  })

  it('the names the transmit chrome’s own parts have carried are refused too: the Tx1 to Tx6 machine, the voice keyer, Call CQ, VOX, the latch, the F keys, a send line', () => {
    const carried = ['txmsgs', 'voiceKeyer', 'cq', 'callCq', 'beacon', 'vox', 'latch', 'txLatch', 'fkeys', 'sendLine', 'quickReply']
    for (const id of carried) {
      expect(namesTxControl(id), id).toBe(true)
      expect(coerceBoard(naming(id), CATALOG), id).toEqual({ ok: false, reason: 'names-tx-control' })
      expect(() => boardCatalog([{ id, role: 'content', frames: 'any', transmits: 'never' }]), id).toThrow(/transmit control/)
      // Not even as a sender of its own section's frame: these were the ids the fixtures once listed as placeable.
      expect(() => boardCatalog([{ id, role: 'content', frames: ['ft'], transmits: 'starts' }]), id).toThrow(/transmit control/)
    }
    // Case and separators do not hide one.
    for (const id of ['TXMSGS', 'voice_keyer', 'Call-CQ', 'f-keys']) expect(namesTxControl(id), id).toBe(true)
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

  it('no id any cockpit vocabulary has today, no shared pane and no frame is refused by the word list, the strip’s and the dock’s own words included (control)', () => {
    const today = [...ALL_PANEL_VOCABULARIES.flatMap((v) => [...v.panelIds]), ...SHARED_PANES.map((p) => p.id), ...FRAME_IDS, ...CATALOG.ids]
    expect(today.length).toBeGreaterThan(100)
    expect(today.filter(namesTxControl)).toEqual([])
  })
})

describe('a widget stands only in a frame that may host it', () => {
  it('a sender is dropped from a free board: nothing on a free board transmits', () => {
    const res = coerceBoard(raw({ frame: 'free', layouts: { lg: { cols: 2, cells: [{ widget: 'callRoster', x: 0 }, { widget: F1, x: 1 }] } } }), CATALOG)
    expect(cellsOf(ok(res)).map((c) => c.widget)).toEqual([F1])
    expect(res.ok && res.dropped).toEqual(['callRoster'])
  })

  it('a sender is dropped from another section’s frame, and kept in its own', () => {
    const cells = [{ widget: 'callRoster', x: 0 }, { widget: 'tempoStations', x: 1 }, { widget: F1, x: 2 }]
    const inFt = ok(coerceBoard(raw({ frame: 'ft', layouts: { lg: { cols: 3, cells } } }), CATALOG))
    expect(cellsOf(inFt).map((c) => c.widget)).toEqual(['callRoster', F1])
    const inTempo = ok(coerceBoard(raw({ frame: 'tempo', layouts: { lg: { cols: 3, cells } } }), CATALOG))
    expect(cellsOf(inTempo).map((c) => c.widget)).toEqual(['tempoStations', F1])
    // Phone has no sender at all: everything that keys there is its strip and its dock.
    const inPhone = ok(coerceBoard(raw({ frame: 'phone', layouts: { lg: { cols: 3, cells } } }), CATALOG))
    expect(cellsOf(inPhone).map((c) => c.widget)).toEqual([F1])
    expectBoard(inFt)
    expectBoard(inTempo)
    expectBoard(inPhone)
  })

  it('THE SENDERS ARE A CLOSED LIST PER FRAME: a sender its frame does not list is a build error, and a listed id cannot claim it never transmits', () => {
    // Every listed sender is taken in its own frame, and only there.
    for (const f of OPERATING_FRAME_IDS) {
      for (const id of FRAME_SENDERS[f]) expect(specRefusal({ id, role: 'fill', frames: [f], transmits: 'starts' }), `${f}/${id}`).toBeNull()
    }
    // A made-up sender, however harmless its name: refused, in the catalogue's own words.
    expect(specRefusal({ id: 'feedA', role: 'fill', frames: ['ft'], transmits: 'starts' })).toMatch(/not one of the ft frame's senders/)
    expect(() => boardCatalog([{ id: 'feedA', role: 'fill', frames: ['ft'], transmits: 'starts' }])).toThrow(/senders/)
    // A real sender claimed for a frame that does not list it (FT's roster on Tempo, or on Phone, which has none).
    expect(specRefusal({ id: 'callRoster', role: 'fill', frames: ['ft', 'tempo'], transmits: 'starts' })).toMatch(/not one of the tempo frame's senders/)
    expect(specRefusal({ id: 'callRoster', role: 'fill', frames: ['phone'], transmits: 'starts' })).toMatch(/not one of the phone frame's senders/)
    // A listed sender registered as a widget that never transmits would be free to stand on a free board: refused.
    for (const f of OPERATING_FRAME_IDS) {
      for (const id of FRAME_SENDERS[f]) {
        expect(isFrameSender(id), id).toBe(true)
        expect(specRefusal({ id, role: 'fill', frames: 'any', transmits: 'never' }), id).toMatch(/cannot be listed as a widget that never transmits/)
      }
    }
    expect(isFrameSender('clock')).toBe(false)
    // Phone, CW and the keyboard and image screens have none; the lists cannot be added to at run time.
    expect(OPERATING_FRAME_IDS.filter((f) => FRAME_SENDERS[f].length > 0)).toEqual(['ft', 'tempo', 'js8'])
    expect(Object.isFrozen(FRAME_SENDERS) && OPERATING_FRAME_IDS.every((f) => Object.isFrozen(FRAME_SENDERS[f]))).toBe(true)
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
    const keys = ['v', 'id', 'name', 'frame', 'layouts', 'settings', 'lg', 'xs', 'xl', 'cols', 'cells', 'items', 'widget', 'key', 'weight', 'x', 'y', 'w', 'h', 'colWeights', 'rowWeights']
    return Object.fromEntries(Array.from({ length: 1 + Math.floor(next() * 7) }, () => [keys[Math.floor(next() * keys.length)], junk(next, depth + 1)]))
  }
  /** A mostly well-formed record with junk spliced in, so the gate's later stages are reached too. */
  function nearBoard(next: () => number): unknown {
    const item = () => ({
      key: next() < 0.2 ? junk(next, 3) : undefined,
      widget: next() < 0.75 ? CATALOG.ids[Math.floor(next() * CATALOG.ids.length)] : junk(next, 3),
      weight: next() < 0.2 ? junk(next, 3) : undefined,
    })
    const cells = Array.from({ length: Math.floor(next() * 10) }, () => ({
      items: next() < 0.9 ? Array.from({ length: Math.floor(next() * 4) }, item) : junk(next, 2),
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
    expect(importBoard(exportBoard(board), CATALOG)).toEqual({ ok: true, board, dropped: [], left: [], moved: [], adjusted: [], droppedKeys: [], placed: widgetsOf(board) })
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

// ── THE HEAD RULE, THE HOMES, THE LABELS AND WHAT AN IMPORT SAYS ────────────────────────────────────────────

/** A catalogue with a strip that says it may stand above the transmit strip, a feed (which may, as every feed
 *  does), the shared strips (which may not), and a widget bound to a home. */
const HEADY = boardCatalog([
  ...SHARED_SPECS,
  ...SENDER_SPECS,
  { id: 'line', role: 'content', frames: ['ft', 'cw'], transmits: 'never', head: true },
  { id: 'scopeUp', role: 'fill', frames: ['ft', 'cw'], transmits: 'never' },
  { id: 'satPart', role: 'fill', frames: ['free'], transmits: 'never', homes: ['section-sats'] },
])
const items = (l: BoardLayout | undefined) => (l?.cells ?? []).map((c) => c.items.map((i) => i.widget))
/** A board that passed the gate is a fixed point of it: read again, nothing is left out, moved or adjusted. */
function roundTrips(board: Board, catalog = CATALOG) {
  expect(coerceBoard(JSON.parse(JSON.stringify(board)), catalog)).toEqual({ ok: true, board, dropped: [], left: [], moved: [], adjusted: [], droppedKeys: [] })
}

describe('above the transmit strip stands only what keeps its height', () => {
  const headed = (head: unknown, layouts: unknown = { lg: { cols: 2, cells: [{ x: 0, y: 0, items: [{ widget: 'callRoster' }] }, { x: 1, y: 0, items: [{ widget: F2 }] }] } }) => ({ v: 1, id: 'b', name: 'b', frame: 'ft', head, layouts })

  it('a feed and a strip that says so are kept in the head; a strip that does not is moved to the foot of the canvas’s last column, and named', () => {
    const res = coerceBoard(headed({ xs: { cols: 1, cells: [{ x: 0, y: 0, items: [{ widget: 'line' }] }, { x: 0, y: 1, items: [{ widget: 'scopeUp' }, { key: 'mine', widget: S1 }, { widget: F1, weight: 2 }, { widget: S2 }] }] } }), HEADY)
    if (!res.ok) throw new Error(res.reason)
    expect(items(res.board.head!.xs)).toEqual([['line'], ['scopeUp', F1]])
    // The last column's stack, after what it held, in the order they stood in the head; a key is kept.
    expect(items(res.board.layouts.lg)).toEqual([['callRoster'], [F2, S1, S2]])
    expect(res.board.layouts.lg!.cells[1].items[1]).toEqual({ key: 'mine', widget: S1 })
    expect(res.moved).toEqual([S1, S2].sort())
    expect(res.dropped).toEqual([])
    expect(res.adjusted).toEqual(['xs', 'lg'])
    roundTrips(res.board, HEADY)
  })

  it('it is moved at EVERY size the canvas has, once, and never doubled where the canvas already holds it', () => {
    const layouts = {
      xs: { cols: 1, cells: [{ x: 0, y: 0, items: [{ widget: 'callRoster' }] }] },
      lg: { cols: 2, cells: [{ x: 0, y: 0, items: [{ widget: 'callRoster' }] }, { x: 1, y: 0, items: [{ widget: S1 }] }] },
    }
    const res = coerceBoard(headed({ xs: { cols: 1, cells: [{ x: 0, y: 0, items: [{ widget: 'line' }, { widget: S1 }] }] } }, layouts), HEADY)
    if (!res.ok) throw new Error(res.reason)
    expect(items(res.board.head!.xs)).toEqual([['line']])
    expect(items(res.board.layouts.xs)).toEqual([['callRoster', S1]])
    expect(items(res.board.layouts.lg)).toEqual([['callRoster'], [S1]])
    roundTrips(res.board, HEADY)
  })

  it('a head with no canvas under it still loses nothing: the moved widgets stand in a canvas of their own', () => {
    const res = coerceBoard({ v: 1, id: 'b', name: 'b', frame: 'ft', head: { md: { cols: 1, cells: [{ x: 0, y: 0, items: [{ widget: S1 }, { widget: 'line' }] }] } } }, HEADY)
    if (!res.ok) throw new Error(res.reason)
    expect(items(res.board.head!.md)).toEqual([['line']])
    expect(widgetsOf(res.board).sort()).toEqual([S1, 'line'].sort())
    roundTrips(res.board, HEADY)
  })

  it('the stop line holds through it: a transmit control in a head is a refusal, not a move, and junk in a head is not a crash', () => {
    expect(coerceBoard(headed({ xs: { cols: 1, cells: [{ x: 0, y: 0, items: [{ widget: 'stopTx' }] }] } }), HEADY)).toEqual({ ok: false, reason: 'names-tx-control' })
    for (const junk of [7, 'x', null, [], { xs: 7 }, { xs: { cells: 'x' } }, { xs: { cols: 1, cells: [7, null, { items: 7 }, { items: [7, null, { widget: 7 }, { widget: '__proto__' }, { widget: 'constructor' }] }] } }]) {
      const res = coerceBoard(headed(junk), HEADY)
      expect(res.ok, JSON.stringify(junk)).toBe(true)
    }
  })

  it('a free frame has no head: what one names there is left out with its reason', () => {
    const res = coerceBoard({ v: 1, id: 'b', name: 'b', frame: 'free', head: { xs: { cols: 1, cells: [{ x: 0, y: 0, items: [{ widget: F1 }, { widget: 'noSuch' }] }] } }, layouts: { lg: { cols: 1, cells: [{ x: 0, y: 0, items: [{ widget: S1 }] }] } } }, HEADY)
    if (!res.ok) throw new Error(res.reason)
    expect(res.board.head).toBeUndefined()
    expect(res.left).toEqual([{ widget: F1, why: 'frame' }, { widget: 'noSuch', why: 'unknown' }].sort((a, b) => a.widget.localeCompare(b.widget)))
  })
})

describe('a widget bound to a home stands on that home’s boards alone', () => {
  const sat = { v: 1, id: 'b', name: 'b', frame: 'free', layouts: { lg: { cols: 1, cells: [{ x: 0, y: 0, items: [{ widget: 'satPart' }, { widget: F1 }] }] } } }

  it('kept where the board is read for its home, dropped and named for another, and not held against a board read for none', () => {
    const own = coerceBoard(sat, HEADY, { home: 'section-sats' })
    const other = coerceBoard(sat, HEADY, { home: 'free' })
    const none = coerceBoard(sat, HEADY)
    if (!own.ok || !other.ok || !none.ok) throw new Error('refused')
    expect(widgetsOf(own.board)).toEqual(['satPart', F1])
    expect(widgetsOf(other.board)).toEqual([F1])
    expect(other.left).toEqual([{ widget: 'satPart', why: 'home' }])
    expect(widgetsOf(none.board)).toEqual(['satPart', F1])
  })
})

describe('why a widget was left out is said, one reason each', () => {
  it('unknown, another frame’s, a sender on a free board, a second copy', () => {
    const cells = (...ws: string[]) => ({ lg: { cols: 1, cells: [{ x: 0, y: 0, items: ws.map((widget) => ({ widget })) }] } })
    const free = coerceBoard({ v: 1, id: 'b', name: 'b', frame: 'free', layouts: cells('noSuch', 'callRoster', 'line', F1, F1) }, HEADY)
    if (!free.ok) throw new Error(free.reason)
    expect(free.left).toEqual([
      { widget: F1, why: 'copy' },
      { widget: 'callRoster', why: 'transmits' },
      { widget: 'line', why: 'frame' },
      { widget: 'noSuch', why: 'unknown' },
    ].sort((a, b) => (a.widget < b.widget ? -1 : 1)))
    expect(free.dropped).toEqual(free.left.map((l) => l.widget))
    const cw = coerceBoard({ v: 1, id: 'b', name: 'b', frame: 'cw', layouts: cells('callRoster') }, HEADY)
    if (!cw.ok) throw new Error(cw.reason)
    expect(cw.left).toEqual([{ widget: 'callRoster', why: 'frame' }])
  })

  it('past the most widgets a board holds at one size, the rest are named, not cut off in silence', () => {
    const many = boardCatalog(Array.from({ length: MAX_ITEMS + 3 }, (_, i) => ({ id: `w${i}`, role: 'fill' as const, frames: 'any' as const, transmits: 'never' as const })))
    const res = coerceBoard({ v: 1, id: 'b', name: 'b', frame: 'free', layouts: { lg: { cols: 1, cells: [{ x: 0, y: 0, items: many.ids.map((widget) => ({ widget })) }] } } }, many)
    if (!res.ok) throw new Error(res.reason)
    expect(widgetsOf(res.board).length).toBe(MAX_ITEMS)
    expect(res.left).toEqual([MAX_ITEMS, MAX_ITEMS + 1, MAX_ITEMS + 2].map((i) => ({ widget: `w${i}`, why: 'full' })))
  })

  it('a size that was not kept as written names its tier; a board written in the gate’s own form names none', () => {
    const res = coerceBoard(stacked({ v: 1, id: 'b', name: 'b', frame: 'ft', layouts: { md: { cols: 2, cells: [{ widget: F1, x: 0, y: 0 }] }, lg: { cols: 2, cells: [{ widget: F1, x: 0, y: 0, w: 400 }] } } }), CATALOG)
    if (!res.ok) throw new Error(res.reason)
    expect(res.adjusted).toContain('lg')
    const again = coerceBoard(JSON.parse(JSON.stringify(res.board)), CATALOG)
    expect(again.ok && again.adjusted).toEqual([])
  })
})

describe('the two labels: where a board was copied from, and its activity tags', () => {
  const b = (extra: Record<string, unknown>) => stacked({ v: 1, id: 'b', name: 'b', frame: 'ft', layouts: { lg: { cols: 1, cells: [{ widget: F1, x: 0, y: 0 }] } }, ...extra })
  const read = (extra: Record<string, unknown>, opts = {}) => ok(coerceBoard(b(extra), CATALOG, opts))

  it('`base` is kept only as a factory id, and only one the caller says this build has for the board’s frame', () => {
    expect(read({ base: 'factory:ft-roster' }).base).toBe('factory:ft-roster')
    const known = { factoryIds: (frame: string) => (frame === 'ft' ? ['factory:ft-roster'] : ['factory:phone']) }
    expect(read({ base: 'factory:ft-roster' }, known).base).toBe('factory:ft-roster')
    expect(read({ base: 'factory:phone' }, known).base, 'another frame’s factory board').toBeUndefined()
    expect(read({ base: 'factory:gone' }, known).base).toBeUndefined()
    for (const junk of ['b', 'ft-roster', 'factory:', 'factory:Stop TX', 'factory:../x', 7, null, {}, ['factory:ft-roster']]) expect(read({ base: junk }).base, String(junk)).toBeUndefined()
  })

  it('a factory board is copied from nothing', () => {
    expect(ok(coerceBoard({ ...b({ base: 'factory:ft-roster' }), id: 'factory:ft-classic' }, CATALOG, { factory: true })).base).toBeUndefined()
  })

  it('`tags` are the listed ones, once each, in the list’s order, four at most; anything else is left out', () => {
    expect(read({ tags: ['fieldday', 'contest', 'contest', 'Stop TX', 7, 'CONTEST', 'dxchase'] }).tags).toEqual(['contest', 'dxchase', 'fieldday'])
    expect(read({ tags: [...BOARD_TAGS].reverse() }).tags).toEqual(BOARD_TAGS.slice(0, 4))
    for (const junk of [[], 'contest', 7, null, {}, ['nope']]) expect(read({ tags: junk }).tags, JSON.stringify(junk)).toBeUndefined()
    expect(cleanTags(undefined)).toEqual([])
  })

  it('both round-trip, and neither is a field the frame reads: a board says nothing about the strip or the dock', () => {
    const board = read({ base: 'factory:ft-roster', tags: ['contest'] })
    roundTrips(board)
    expect(Object.keys(board).sort()).toEqual(['base', 'frame', 'id', 'layouts', 'name', 'tags', 'v'])
    // A field that tries to describe the frame's own parts is not kept, whatever it is called.
    const reach = read({ strip: false, dock: null, stopTx: 'hidden', transmit: { hide: true }, parts: ['canvas'], frameParts: [] })
    expect(Object.keys(reach).sort()).toEqual(['frame', 'id', 'layouts', 'name', 'v'])
  })
})

describe('a file says which Nexus wrote it, and an import says what it holds', () => {
  const board = () => ok(coerceBoard(raw({ base: 'factory:ft-roster', tags: ['contest'] }), CATALOG))

  it('`app` is written where the caller gives it, read back cleaned, and decides nothing', () => {
    const file = JSON.parse(exportBoard(board(), '1.26.0'))
    expect(Object.keys(file)).toEqual(['format', 'app', 'board'])
    expect(file.app).toBe('1.26.0')
    const res = importBoard(exportBoard(board(), '1.26.0'), CATALOG)
    expect(res.ok && res.app).toBe('1.26.0')
    // A file from a build far newer, older, or with a version that is not one, loads the same board.
    for (const app of ['99.0.0', '0.1.0', '<script>alert(1)</script>', 7, null, 'x'.repeat(500)]) {
      const text = JSON.stringify({ format: 'nexus-board', app, board: board() })
      const got = importBoard(text, CATALOG)
      expect(got.ok && got.board).toEqual(board())
      if (got.ok && got.app != null) expect(got.app).toMatch(/^[A-Za-z0-9.+_-]{1,32}$/)
    }
  })

  it('an import lists the panels placed, and everything it left out, moved or adjusted', () => {
    const text = JSON.stringify({
      format: 'nexus-board',
      app: '1.26.0',
      board: { v: 1, id: 'x', name: 'Mine', frame: 'ft', head: { xs: { cols: 1, cells: [{ x: 0, y: 0, items: [{ widget: 'line' }, { widget: S1 }] }] } }, layouts: { lg: { cols: 1, cells: [{ x: 0, y: 0, items: [{ widget: 'callRoster' }, { widget: 'tempoStations' }, { widget: 'noSuch' }] }] } } },
    })
    const res = importBoard(text, HEADY, { home: 'ft', factoryIds: () => [] })
    if (!res.ok) throw new Error(res.reason)
    expect(res.placed).toEqual(['line', 'callRoster', S1])
    expect(res.left).toEqual([{ widget: 'noSuch', why: 'unknown' }, { widget: 'tempoStations', why: 'frame' }])
    expect(res.moved).toEqual([S1])
    expect(res.adjusted).toEqual(['xs', 'lg'])
    expect(res.app).toBe('1.26.0')
  })

  it('a refused file still says which Nexus wrote it', () => {
    expect(importBoard(JSON.stringify({ format: 'nexus-board', app: '9.0.0', board: { v: 9 } }), CATALOG)).toEqual({ ok: false, reason: 'version', app: '9.0.0' })
  })
})

describe('whatever a file holds, the gate answers and the answer is a board of the catalogue (fuzz)', () => {
  it('a prototype key in a panel’s settings is never kept: the settings a board holds are plain records of their own keys', () => {
    // From a file's TEXT, where `__proto__` is an own key of what was parsed. Kept, it would be ASSIGNED, and the
    // settings record would then inherit whatever the file put there.
    const text = `{"v":1,"id":"b","name":"B","frame":"ft","layouts":{"lg":{"cols":1,"cells":[{"x":0,"y":0,"items":[{"key":"k","widget":"${F1}"}]}]}},"settings":{"k":{"kept":2,"__proto__":{"polluted":1},"constructor":"x","prototype":3,"deep":{"__proto__":{"polluted":1},"fine":true}}}}`
    const res = coerceBoard(JSON.parse(text), CATALOG)
    if (!res.ok) throw new Error(res.reason)
    const held = res.board.settings!.k as Record<string, unknown>
    expect(Object.keys(held).sort()).toEqual(['deep', 'kept'])
    expect(Object.getPrototypeOf(held)).toBe(Object.prototype)
    expect((held as { polluted?: unknown }).polluted).toBeUndefined()
    const deep = held.deep as Record<string, unknown>
    expect(Object.keys(deep)).toEqual(['fine'])
    expect(Object.getPrototypeOf(deep)).toBe(Object.prototype)
    expect((deep as { polluted?: unknown }).polluted).toBeUndefined()
    expect(({} as { polluted?: unknown }).polluted, 'nothing reached Object.prototype').toBeUndefined()
  })

  it('a panel whose key is a word every object answers to has no settings unless the board holds some for it', () => {
    const res = coerceBoard(raw({ layouts: { lg: { cols: 2, cells: [{ x: 0, y: 0, items: [{ key: 'constructor', widget: F1 }] }, { x: 1, y: 0, items: [{ key: 'toString', widget: F2 }] }] } } }), CATALOG)
    if (!res.ok) throw new Error(res.reason)
    const keys = res.board.layouts.lg!.cells.flatMap((c) => c.items.map((i) => i.key))
    for (const key of [...keys, 'constructor', 'toString', 'hasOwnProperty', '__proto__']) expect(settingsOf(res.board, key), key).toBeUndefined()
    expect(settingsOf({ settings: { toString: { textScale: 1.2 } } }, 'toString')).toEqual({ textScale: 1.2 })
    expect(settingsOf(null, 'x')).toBeUndefined()
  })

  it('random JSON, deep nesting, huge counts, prototype keys and stop words in every position: never a throw, never an id outside the catalogue, always a fixed point', () => {
    const next = rng(20261125)
    const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(next() * xs.length)]
    const WORDS = ['stopTx', 'ptt', 'Stop TX', 'tune', 'txmsgs', 'voiceKeyer', 'cq', 'dock', 'strip', '__proto__', 'constructor', 'prototype', 'toString', F1, F2, S1, 'callRoster', 'line', 'scopeUp', 'satPart', 'noSuch', '', 'factory:ft-roster', 'window:x']
    // One long chain, object in array in object: deeper than anything a reader may recurse into unbounded.
    const deep = (n: number): unknown => (n === 0 ? pick(WORDS) : next() < 0.5 ? { [pick(WORDS) || 'k']: deep(n - 1) } : [deep(n - 1)])
    const value = (depth: number): unknown => {
      const r = next()
      if (r < 0.15) return pick(WORDS)
      if (r < 0.3) return pick([0, 1, -1, 1e9, -1e9, 0.5, Number.MAX_SAFE_INTEGER, 7])
      if (r < 0.36) return pick([null, true, false])
      if (depth <= 0) return pick(WORDS)
      if (r < 0.6) return Array.from({ length: Math.floor(next() * 5) }, () => value(depth - 1))
      return Object.fromEntries(Array.from({ length: Math.floor(next() * 5) }, () => [pick(WORDS) || 'k', value(depth - 1)]))
    }
    // A widget named for a transmit control refuses the whole board, so most items name something else: the
    // sweep must spend most of its boards on the far side of that refusal.
    const SAFE = WORDS.filter((w) => !namesTxControl(w))
    const item = () => (next() < 0.8 ? { key: next() < 0.5 ? pick(WORDS) : undefined, widget: next() < 0.01 ? pick(WORDS) : pick(SAFE), weight: value(1) } : value(2))
    const cell = () => (next() < 0.85 ? { x: value(0), y: value(0), w: value(0), h: value(0), tabs: value(0), items: next() < 0.9 ? Array.from({ length: Math.floor(next() * 6) }, item) : value(2) } : value(2))
    const layout = () => (next() < 0.9 ? { cols: value(0), cells: Array.from({ length: Math.floor(next() * 6) }, cell), colWeights: value(1), rowWeights: value(1) } : value(2))
    const region = () => (next() < 0.9 ? Object.fromEntries(['xs', 'sm', 'md', 'lg', 'xl', 'nope', '__proto__'].filter(() => next() < 0.4).map((t) => [t, layout()])) : value(2))
    const boardOf = () => ({ v: next() < 0.9 ? 1 : value(0), id: value(0), name: value(1), frame: next() < 0.9 ? pick(FRAME_IDS) : value(0), base: value(0), tags: value(1), head: region(), headFill: value(2), layouts: region(), settings: value(3), strip: value(1), dock: value(1) })
    const known = new Set(HEADY.ids)
    let loaded = 0
    let refused = 0
    for (let i = 0; i < 1500; i++) {
      const input = i % 9 === 0 ? value(4) : i % 31 === 0 ? { ...boardOf(), layouts: deep(400), settings: deep(400), head: deep(400) } : boardOf()
      for (const home of [undefined, 'free', 'ft', 'section-sats']) {
        let res: CoercedBoard
        expect(() => {
          res = coerceBoard(input, HEADY, { home })
        }, JSON.stringify(input).slice(0, 200)).not.toThrow()
        res = coerceBoard(input, HEADY, { home })
        if (!res.ok) {
          refused++
          continue
        }
        loaded++
        const ids = widgetsOf(res.board)
        expect(ids.filter((id) => !known.has(id)), 'a widget outside the catalogue').toEqual([])
        expect(ids.filter(namesTxControl), 'a transmit word as a widget').toEqual([])
        for (const l of Object.values(res.board.head ?? {})) for (const c of l.cells) for (const it of c.items) expect(mayStandInHead(HEADY.get(it.widget)!), `${it.widget} above the strip`).toBe(true)
        if (res.board.frame === 'free') expect(res.board.head).toBeUndefined()
        const again = coerceBoard(JSON.parse(JSON.stringify(res.board)), HEADY, { home })
        expect(again).toEqual({ ok: true, board: res.board, dropped: [], left: [], moved: [], adjusted: [], droppedKeys: [] })
      }
      // The same text as a file: an import never throws either.
      expect(() => importBoard(JSON.stringify({ format: 'nexus-board', app: value(1), board: input }), HEADY)).not.toThrow()
    }
    expect(loaded, 'the generator must reach the far side of the gate').toBeGreaterThan(1500)
    expect(refused, 'and be refused too').toBeGreaterThan(100)
  })
})
