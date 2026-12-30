import { describe, it, expect } from 'vitest'
import { BOARD_TIERS, MAX_COLS, cellRole, layoutFits, resolveLayout, rowCount, type BoardLayout, type BoardTier } from './boardGrid'
import { HEAD_FILL_MAX_EM, boardCatalog, coerceBoard, sizingOf, widgetsOf, type Board } from './boardSchema'
import {
  GUIDE_UNITS,
  HISTORY_MAX,
  addWidget,
  arrangementAt,
  columnUnits,
  moveWidget,
  pushEdit,
  redoEdit,
  removeWidget,
  replaceWidget,
  resizeColumnOf,
  resizeColumns,
  resizeRows,
  resizeStack,
  restoreBoard,
  revertEdits,
  setHeadFill,
  startHistory,
  undoEdit,
  useEverywhere,
  type EditContext,
  type EditResult,
  type MoveTarget,
} from './boardEdit'
import { FILL_IDS, SENDER_SPECS, SHARED_SPECS, STRIP_IDS, rng } from './boards.testkit'

// MOVE, RESIZE, THE HEAD'S HEIGHT, ONE ARRANGEMENT FOR EVERY SIZE, AND UNDO (features/boards/boardEdit). Every answer
// is a board the gate reads back unchanged; the canvas stays tiled; a heavy widget stays first in its stack; a size
// that was not edited is not touched.

const [F1, F2, F3, F4] = FILL_IDS
const [S1, S2] = STRIP_IDS
const CATALOG = boardCatalog([
  ...SHARED_SPECS,
  ...SENDER_SPECS,
  { id: 'line', role: 'content', frames: ['ft', 'cw'], transmits: 'never', head: true, permanent: true },
  { id: 'heavy', role: 'fill', frames: 'any', transmits: 'never', leads: true, minWidthEm: 24 },
])
const SIZING = sizingOf(CATALOG)
const ctx: EditContext = { catalog: CATALOG, home: 'ft' }
const stacks = (l: BoardLayout | null | undefined) => (l?.cells ?? []).map((c) => c.items.map((i) => i.key))
const boxes = (l: BoardLayout | null | undefined) => (l?.cells ?? []).map((c) => `${c.items[0].key}@${c.x},${c.y} ${c.w}x${c.h}`)
const valid = (raw: unknown, home = 'ft'): Board => {
  const res = coerceBoard(raw, CATALOG, { home })
  if (!res.ok) throw new Error(res.reason)
  return res.board
}
/** Three columns at lg (a feed; a strip over a feed; a feed over a feed), one stack at xs, a head. */
const board = () =>
  valid({
    v: 1,
    id: 'mine',
    name: 'Mine',
    frame: 'ft',
    head: { xs: { cols: 1, cells: [{ x: 0, y: 0, items: [{ widget: 'line' }] }, { x: 0, y: 1, items: [{ widget: 'heavy' }] }] } },
    layouts: {
      xs: { cols: 1, cells: [{ x: 0, y: 0, items: [{ widget: 'callRoster' }, { widget: F1 }, { widget: S1 }, { widget: F2 }, { widget: F3 }] }] },
      lg: {
        cols: 3,
        colWeights: [3, 3, 2],
        cells: [
          { x: 0, y: 0, w: 1, h: 2, items: [{ widget: 'callRoster' }] },
          { x: 1, y: 0, w: 1, h: 2, items: [{ widget: S1 }, { widget: F1 }] },
          { x: 2, y: 0, items: [{ widget: F2 }] },
          { x: 2, y: 1, items: [{ widget: F3 }] },
        ],
      },
    },
  })

/** A hole a feed could fill: an empty place right under a cell that can grow, above the grid's last row. */
function gaps(l: BoardLayout): string[] {
  const rows = rowCount(l)
  const taken = (x: number, y: number) => l.cells.some((c) => x >= c.x && x < c.x + c.w && y >= c.y && y < c.y + c.h)
  return l.cells.filter((c) => cellRole(c, SIZING) === 'fill' && c.y + c.h < rows && Array.from({ length: c.w }, (_, i) => c.x + i).every((x) => !taken(x, c.y + c.h))).map((c) => c.items[0].key)
}
function ok(res: EditResult, c: EditContext = ctx): Board {
  if (!res.ok) throw new Error(res.reason)
  const b = res.board
  // A fixed point of the gate.
  expect(coerceBoard(JSON.parse(JSON.stringify(b)), c.catalog, { home: c.home })).toEqual({ ok: true, board: b, dropped: [], left: [], moved: [], adjusted: [], droppedKeys: [] })
  for (const region of [b.layouts, b.head ?? {}]) {
    for (const t of BOARD_TIERS) {
      const l = region[t]
      if (!l) continue
      // A heavy widget is first in its stack.
      for (const cell of l.cells) for (const [n, i] of cell.items.entries()) if (c.catalog.get(i.widget)?.leads) expect(cell.items.slice(0, n).every((p) => c.catalog.get(p.widget)?.leads), `${i.key} does not lead its stack`).toBe(true)
    }
  }
  // The canvas is tiled: no room under a feed that it could take.
  for (const t of BOARD_TIERS) if (b.layouts[t]) expect(gaps(b.layouts[t]!), `${t}: a hole under a feed`).toEqual([])
  return b
}
const move = (b: Board, key: string, target: MoveTarget, tier: BoardTier = 'lg') => moveWidget(b, key, target, ctx, tier)

describe('moveWidget: one size, the canvas tiled', () => {
  it('top and bottom of a panel are places in its stack; the centre makes a tab pair', () => {
    const before = ok(move(board(), F3, { to: 'stack', anchor: F1, where: 'before' }))
    expect(stacks(before.layouts.lg)).toEqual([['callRoster'], [S1, F3, F1], [F2]])
    const after = ok(move(board(), F3, { to: 'stack', anchor: F1, where: 'after' }))
    expect(stacks(after.layouts.lg)).toEqual([['callRoster'], [S1, F1, F3], [F2]])
    // What it left goes to its neighbour: F2 has the whole of its column again.
    expect(boxes(after.layouts.lg)).toContain(`${F2}@2,0 1x1`)
    expect(rowCount(after.layouts.lg!)).toBe(1)
    const tab = ok(move(board(), F3, { to: 'tab', anchor: 'callRoster' }))
    expect(stacks(tab.layouts.lg)[0]).toEqual(['callRoster', F3])
    expect(tab.layouts.lg!.cells[0].tabs).toBe(true)
  })

  it('left or right of a panel takes half of that panel’s column: one more track, the two halves of its share, every other cell of the column spanning both', () => {
    const b = ok(move(board(), F3, { to: 'split', anchor: F1, side: 'left' }))
    const l = b.layouts.lg!
    expect(l.cols).toBe(4)
    expect(l.colWeights).toEqual([3, 1.5, 1.5, 2])
    expect(boxes(l)).toEqual(['callRoster@0,0 1x1', `${F3}@1,0 1x1`, `${S1}@2,0 1x1`, `${F2}@3,0 1x1`])
    // Beside a cell that shares its column with another: the other spans both halves.
    const r = ok(move(board(), 'callRoster', { to: 'split', anchor: F2, side: 'right' }))
    expect(boxes(r.layouts.lg)).toEqual([`${S1}@0,0 1x2`, `${F2}@1,0 1x1`, 'callRoster@2,0 1x1', `${F3}@1,1 2x1`])
    expect(r.layouts.lg!.colWeights).toEqual([3, 1, 1])
  })

  it('an edge makes a column of its own, full height, or a row of its own, full width', () => {
    const left = ok(move(board(), F3, { to: 'edge', side: 'left' }))
    expect(boxes(left.layouts.lg)[0]).toBe(`${F3}@0,0 1x1`)
    expect(left.layouts.lg!.cols).toBe(4)
    expect(left.layouts.lg!.colWeights).toEqual([1, 3, 3, 2])
    const foot = ok(move(board(), F3, { to: 'edge', side: 'bottom' }))
    // (What it left closed up first: its old column is F2's whole, and the canvas is one row over the new one.)
    expect(boxes(foot.layouts.lg)).toContain(`${F3}@0,1 3x1`)
    const top = ok(move(board(), F3, { to: 'edge', side: 'top' }))
    expect(boxes(top.layouts.lg)[0]).toBe(`${F3}@0,0 3x1`)
  })

  it('it applies to the size on screen: every other size is as it was, and a size never arranged gets its own copy when first arranged', () => {
    const b = ok(move(board(), F3, { to: 'stack', anchor: 'callRoster', where: 'after' }))
    expect(b.layouts.xs).toEqual(board().layouts.xs)
    expect(b.head).toEqual(board().head)
    // md draws xs's arrangement until it is arranged; then it has its own, and xs and lg keep theirs.
    const md = ok(move(board(), F3, { to: 'stack', anchor: 'callRoster', where: 'before' }, 'md'))
    expect(stacks(md.layouts.md)).toEqual([[F3, 'callRoster', F1, S1, F2]])
    expect(md.layouts.xs).toEqual(board().layouts.xs)
    expect(md.layouts.lg).toEqual(board().layouts.lg)
  })

  it('between the head and the canvas: only what may stand above the transmit strip goes up; anything comes down', () => {
    expect(moveWidget(board(), S1, { to: 'stack', anchor: 'line', where: 'after' }, ctx, 'lg', 'head')).toEqual({ ok: false, reason: 'head' })
    const up = ok(moveWidget(board(), F2, { to: 'stack', anchor: 'heavy', where: 'after' }, ctx, 'lg', 'head'))
    expect(stacks(up.head!.lg)).toEqual([['line'], ['heavy', F2]])
    expect(widgetsOf({ layouts: { lg: up.layouts.lg! } })).not.toContain(F2)
    // The head at xs is untouched: the move was at lg.
    expect(up.head!.xs).toEqual(board().head!.xs)
    const down = ok(moveWidget(board(), 'heavy', { to: 'stack', anchor: F2, where: 'after' }, ctx, 'lg', 'canvas'))
    expect(stacks(down.head!.lg)).toEqual([['line']])
    const free = valid({ v: 1, id: 'f', name: 'f', frame: 'free', layouts: { lg: { cols: 1, cells: [{ x: 0, y: 0, items: [{ widget: F1 }, { widget: F2 }] }] } } }, 'free')
    expect(moveWidget(free, F1, { to: 'edge', side: 'top' }, { catalog: CATALOG, home: 'free' }, 'lg', 'head')).toEqual({ ok: false, reason: 'head' })
  })

  it('a heavy widget is put first in its stack, and the answer says so', () => {
    const res = moveWidget(board(), 'heavy', { to: 'stack', anchor: F2, where: 'after' }, ctx, 'lg')
    const b = ok(res)
    expect(stacks(b.layouts.lg)).toContainEqual(['heavy', F2])
    expect(res.ok && res.led).toEqual(['heavy'])
    // …and a widget stacked above it goes below it.
    const under = moveWidget(b, F3, { to: 'stack', anchor: 'heavy', where: 'before' }, ctx, 'lg')
    expect(stacks(ok(under).layouts.lg)).toContainEqual(['heavy', F3, F2])
  })

  it('refuses: a widget not on the board, an anchor not there, itself as its anchor, a thirteenth column', () => {
    expect(move(board(), 'nope', { to: 'edge', side: 'left' })).toEqual({ ok: false, reason: 'missing' })
    expect(move(board(), F3, { to: 'tab', anchor: 'nope' })).toEqual({ ok: false, reason: 'missing' })
    expect(move(board(), F3, { to: 'tab', anchor: F3 })).toEqual({ ok: false, reason: 'unchanged' })
    const wide = boardCatalog(Array.from({ length: MAX_COLS + 1 }, (_, i) => ({ id: `w${i}`, role: 'fill' as const, frames: 'any' as const, transmits: 'never' as const })))
    const c: EditContext = { catalog: wide }
    const full = coerceBoard({ v: 1, id: 'x', name: 'x', frame: 'free', layouts: { lg: { cols: MAX_COLS, cells: [...Array.from({ length: MAX_COLS - 1 }, (_, i) => ({ x: i, y: 0, items: [{ widget: `w${i}` }] })), { x: MAX_COLS - 1, y: 0, items: [{ widget: `w${MAX_COLS - 1}` }, { widget: `w${MAX_COLS}` }] }] } } }, wide)
    if (!full.ok) throw new Error(full.reason)
    expect(moveWidget(full.board, `w${MAX_COLS}`, { to: 'edge', side: 'right' }, c, 'lg')).toEqual({ ok: false, reason: 'limit' })
    expect(moveWidget(full.board, `w${MAX_COLS}`, { to: 'split', anchor: 'w0', side: 'left' }, c, 'lg')).toEqual({ ok: false, reason: 'limit' })
  })

  it('no room: a drop that would take a panel under its minimum on the window in hand is refused; stacking and tabs are still offered', () => {
    // 1000 px at 13 px: two columns at the stock 16 em and one holding the heavy widget's 24 em fit; a fourth does not.
    const tight: EditContext = { ...ctx, canvas: { widthPx: 1000, fontPx: 13 } }
    const b = ok(addWidget(removeWidget(board(), 'heavy', ctx).ok ? (removeWidget(board(), 'heavy', ctx) as { ok: true; board: Board }).board : board(), 'heavy', ctx))
    expect(layoutFits(b.layouts.lg!, 1000, 13, SIZING), 'the case is vacuous: the board is too tight before the drop').toBe(true)
    expect(moveWidget(b, 'heavy', { to: 'edge', side: 'right' }, tight, 'lg')).toEqual({ ok: false, reason: 'no-room' })
    expect(moveWidget(b, 'heavy', { to: 'tab', anchor: 'callRoster' }, tight, 'lg').ok).toBe(true)
    // With no canvas in hand (a test, an import) nothing is refused for room.
    expect(moveWidget(b, 'heavy', { to: 'edge', side: 'right' }, ctx, 'lg').ok).toBe(true)
  })
})

describe('resizeColumns: the 24-unit guide, stored as weights', () => {
  it('a board never dragged reads in units that sum to 24, and keeps its weights until it is dragged', () => {
    expect(columnUnits(board().layouts.lg!)).toEqual([9, 9, 6])
    expect(columnUnits({ cols: 3, cells: [] })).toEqual([8, 8, 8])
    for (const w of [[1, 1.25, 1], [1.6, 1, 0.75], [0.15, 8], [1, 1, 1, 1, 1, 1, 1], Array.from({ length: 12 }, (_, i) => 0.2 + i)]) {
      const u = columnUnits({ cols: w.length, cells: [], colWeights: w })
      expect(u.reduce((a, b) => a + b, 0), JSON.stringify(w)).toBe(GUIDE_UNITS)
      expect(Math.min(...u)).toBeGreaterThanOrEqual(1)
    }
    expect(board().layouts.lg!.colWeights).toEqual([3, 3, 2])
  })

  it('a drag moves whole units from one side of the bar to the other; each track is then its units ÷ 3', () => {
    const b = ok(resizeColumns(board(), 0, 2, ctx, 'lg'))
    expect(columnUnits(b.layouts.lg!)).toEqual([11, 7, 6])
    expect(b.layouts.lg!.colWeights!.map((w) => Number((w * 3).toFixed(6)))).toEqual([11, 7, 6])
    expect(ok(resizeColumns(b, 0, -2, ctx, 'lg')).layouts.lg!.colWeights).toEqual([3, 3, 2])
    expect(b.layouts.xs).toEqual(board().layouts.xs)
  })

  it('refuses at a track’s last unit, a bar that is not there, and a panel under its minimum on the window in hand', () => {
    expect(resizeColumns(board(), 1, 6, ctx, 'lg')).toEqual({ ok: false, reason: 'limit' })
    expect(resizeColumns(board(), 0, -9, ctx, 'lg')).toEqual({ ok: false, reason: 'limit' })
    expect(ok(resizeColumns(board(), 0, -8, ctx, 'lg')).layouts.lg!.colWeights![0]).toBeCloseTo(1 / 3)
    expect(resizeColumns(board(), 2, 1, ctx, 'lg')).toEqual({ ok: false, reason: 'missing' })
    expect(resizeColumns(board(), 0, 0, ctx, 'lg')).toEqual({ ok: false, reason: 'unchanged' })
    expect(resizeColumns(board(), 0, 0.5, ctx, 'lg')).toEqual({ ok: false, reason: 'unchanged' })
    // 800 px at 13 px: each of three columns has its 16 em (208 px) at 9/9/6; at 16/2/6 the middle one has not.
    const tight: EditContext = { ...ctx, canvas: { widthPx: 800, fontPx: 13 } }
    expect(layoutFits(board().layouts.lg!, 800, 13, SIZING)).toBe(true)
    expect(resizeColumns(board(), 0, 7, tight, 'lg')).toEqual({ ok: false, reason: 'no-room' })
    expect(resizeColumns(board(), 0, 1, tight, 'lg').ok).toBe(true)
  })
})

describe('resizeRows and resizeStack: twelfths of what two neighbours share', () => {
  it('two sharing rows trade height in twelfths; a row of strips has no share', () => {
    const b = ok(resizeRows(board(), 0, 2, ctx, 'lg'))
    expect(b.layouts.lg!.rowWeights).toEqual([Number(((2 * 8) / 12).toFixed(4)), Number((2 - (2 * 8) / 12).toFixed(4))])
    expect(ok(resizeRows(b, 0, -2, ctx, 'lg')).layouts.lg!.rowWeights).toBeUndefined()
    expect(resizeRows(board(), 0, 6, ctx, 'lg')).toEqual({ ok: false, reason: 'limit' })
    expect(resizeRows(board(), 1, 1, ctx, 'lg')).toEqual({ ok: false, reason: 'missing' })
    const strips = valid({ v: 1, id: 's', name: 's', frame: 'ft', layouts: { lg: { cols: 1, cells: [{ x: 0, y: 0, items: [{ widget: S1 }] }, { x: 0, y: 1, items: [{ widget: F1 }] }, { x: 0, y: 2, items: [{ widget: F2 }] }] } } })
    expect(resizeRows(strips, 0, 1, ctx, 'lg')).toEqual({ ok: false, reason: 'rigid' })
    expect(resizeRows(strips, 1, 1, ctx, 'lg').ok).toBe(true)
  })

  it('a feed trades with the next feed in its stack (else the one above); a strip, and a feed alone among strips, have nothing to trade', () => {
    const b = valid({ v: 1, id: 's', name: 's', frame: 'ft', layouts: { lg: { cols: 2, cells: [{ x: 0, y: 0, items: [{ widget: F1 }, { widget: S1 }, { widget: F2 }, { widget: F3 }] }, { x: 1, y: 0, items: [{ widget: S2 }, { widget: F4 }] }] } } })
    const one = ok(resizeStack(b, F1, 3, ctx, 'lg'))
    expect(one.layouts.lg!.cells[0].items.map((i) => i.weight ?? 1)).toEqual([1.5, 1, 0.5, 1])
    // The last feed trades with the one above it: a drag down on it grows it.
    const last = ok(resizeStack(b, F3, 3, ctx, 'lg'))
    expect(last.layouts.lg!.cells[0].items.map((i) => i.weight ?? 1)).toEqual([1, 1, 0.5, 1.5])
    expect(resizeStack(b, S1, 1, ctx, 'lg')).toEqual({ ok: false, reason: 'rigid' })
    expect(resizeStack(b, F4, 1, ctx, 'lg')).toEqual({ ok: false, reason: 'rigid' })
    expect(resizeStack(b, F1, 6, ctx, 'lg')).toEqual({ ok: false, reason: 'limit' })
    expect(resizeStack(b, 'nope', 1, ctx, 'lg')).toEqual({ ok: false, reason: 'missing' })
  })
})

describe('the head’s height, and one arrangement for every size', () => {
  it('the height as the gate keeps it (hundredths of an em, inside its range), per size; null puts the factory height back; a free frame has no head', () => {
    const b = ok(setHeadFill(board(), 'lg', 12.504, ctx))
    expect(b.headFill).toEqual({ lg: 12.5 })
    expect(ok(setHeadFill(b, 'md', 999, ctx)).headFill).toEqual({ md: HEAD_FILL_MAX_EM, lg: 12.5 })
    expect(ok(setHeadFill(b, 'md', 1, ctx)).headFill).toEqual({ md: 5, lg: 12.5 })
    expect(ok(setHeadFill(b, 'lg', null, ctx)).headFill).toBeUndefined()
    expect(setHeadFill(b, 'lg', 12.5, ctx)).toEqual({ ok: false, reason: 'unchanged' })
    expect(setHeadFill(b, 'lg', Number.NaN, ctx)).toEqual({ ok: false, reason: 'limit' })
    const free = valid({ v: 1, id: 'f', name: 'f', frame: 'free', layouts: { lg: { cols: 1, cells: [] } } }, 'free')
    expect(setHeadFill(free, 'lg', 10, { catalog: CATALOG, home: 'free' })).toEqual({ ok: false, reason: 'head' })
  })

  it('"Use this arrangement at every size": the region keeps that one arrangement, which every size then draws', () => {
    const b = ok(useEverywhere(board(), 'lg', ctx))
    expect(Object.keys(b.layouts)).toEqual(['lg'])
    for (const t of BOARD_TIERS) expect(arrangementAt(b, 'canvas', t)).toEqual(board().layouts.lg)
    expect(b.head).toEqual(board().head)
    expect(useEverywhere(b, 'lg', ctx)).toEqual({ ok: false, reason: 'unchanged' })
  })
})

describe('what is part of the screen stays on its board', () => {
  it('the radio line is never removed or replaced, by any route; it still moves', () => {
    expect(removeWidget(board(), 'line', ctx)).toEqual({ ok: false, reason: 'permanent' })
    expect(replaceWidget(board(), 'line', S2, ctx)).toEqual({ ok: false, reason: 'permanent' })
    expect(ok(moveWidget(board(), 'line', { to: 'stack', anchor: 'heavy', where: 'after' }, ctx, 'lg', 'head')).head!.lg!.cells.flatMap((c) => c.items.map((i) => i.key))).toEqual(['heavy', 'line'])
    // Every other widget goes as before.
    expect(removeWidget(board(), 'heavy', ctx).ok).toBe(true)
  })
})

describe('what every board of the screen holds (`required`) is never tabbed or stacked', () => {
  const REQ = boardCatalog([...SHARED_SPECS, { id: 'line', role: 'content', frames: ['ft'], transmits: 'never', head: true, permanent: true, required: true }])
  const rctx: EditContext = { catalog: REQ, home: 'ft' }
  const made = (): Board => {
    const res = coerceBoard({ v: 1, id: 'b', name: 'B', frame: 'ft', layouts: { lg: { cols: 2, cells: [{ x: 0, y: 0, items: [{ widget: 'line' }] }, { x: 1, y: 0, items: [{ widget: F1 }, { widget: F2 }] }] } } }, REQ, { home: 'ft' })
    if (!res.ok) throw new Error(res.reason)
    return res.board
  }

  it('it is not put in a tab or a stack, and nothing is tabbed or stacked onto it: behind a tab it would be a radio line nobody can see', () => {
    for (const target of [{ to: 'tab', anchor: F1 }, { to: 'stack', anchor: F1, where: 'before' }, { to: 'stack', anchor: F1, where: 'after' }] as const) {
      expect(moveWidget(made(), 'line', target, rctx, 'lg'), `the line → ${JSON.stringify(target)}`).toEqual({ ok: false, reason: 'permanent' })
    }
    for (const target of [{ to: 'tab', anchor: 'line' }, { to: 'stack', anchor: 'line', where: 'before' }, { to: 'stack', anchor: 'line', where: 'after' }] as const) {
      expect(moveWidget(made(), F2, target, rctx, 'lg'), `a panel → ${JSON.stringify(target)}`).toEqual({ ok: false, reason: 'permanent' })
    }
  })

  it('a panel added where the line’s cell would have taken it gets a column of its own: the line stays alone', () => {
    const res0 = coerceBoard({ v: 1, id: 'b', name: 'B', frame: 'ft', layouts: { lg: { cols: 1, cells: [{ x: 0, y: 0, items: [{ widget: 'line' }] }] } } }, REQ, { home: 'ft' })
    if (!res0.ok) throw new Error(res0.reason)
    for (const id of [F1, STRIP_IDS[0]]) {
      const res = addWidget(res0.board, id, rctx)
      if (!res.ok) throw new Error(res.reason)
      expect(res.board.layouts.lg!.cells.map((c) => c.items.map((i) => i.widget)), id).toEqual([['line'], [id]])
      expect(res.board.head, `${id}: the gate had nothing to mend`).toBeUndefined()
    }
  })

  it('it still moves and resizes: to an edge, beside another panel, into the head, alone in its cell each time', () => {
    for (const target of [{ to: 'edge', side: 'bottom' }, { to: 'edge', side: 'right' }, { to: 'split', anchor: F1, side: 'left' }] as const) {
      const res = moveWidget(made(), 'line', target, rctx, 'lg')
      if (!res.ok) throw new Error(`${JSON.stringify(target)}: ${res.reason}`)
      const cells = [...Object.values(res.board.head ?? {}), ...Object.values(res.board.layouts)].flatMap((l) => l.cells).filter((c) => c.items.some((i) => i.widget === 'line'))
      expect(cells.every((c) => c.items.length === 1), JSON.stringify(target)).toBe(true)
    }
    const beside = moveWidget(made(), F2, { to: 'split', anchor: 'line', side: 'right' }, rctx, 'lg')
    expect(beside.ok, 'a panel may take half of the line’s column').toBe(true)
  })
})

describe('the screen’s own table (`fixed`) stays where it is', () => {
  const FIXED = boardCatalog([...SHARED_SPECS, { id: 'table', role: 'fill', frames: ['free'], transmits: 'never', fixed: true }])
  const fctx: EditContext = { catalog: FIXED, home: 'free' }
  const sect = (cells: unknown[], cols: number): Board => {
    const res = coerceBoard({ v: 1, id: 's', name: 'S', frame: 'free', layouts: { xs: { cols, cells } } }, FIXED, { home: 'free' })
    if (!res.ok) throw new Error(res.reason)
    return res.board
  }
  const two = () => sect([{ x: 0, y: 0, items: [{ widget: 'table' }] }, { x: 1, y: 0, items: [{ widget: F1 }, { widget: F2 }] }], 2)

  it('it is never removed, replaced or moved; nothing is tabbed with it or stacked into its cell; a panel may take a column beside it', () => {
    expect(removeWidget(two(), 'table', fctx)).toEqual({ ok: false, reason: 'permanent' })
    expect(replaceWidget(two(), 'table', F3, fctx)).toEqual({ ok: false, reason: 'permanent' })
    expect(moveWidget(two(), 'table', { to: 'edge', side: 'right' }, fctx, 'xs')).toEqual({ ok: false, reason: 'permanent' })
    expect(moveWidget(two(), 'table', { to: 'tab', anchor: F1 }, fctx, 'xs')).toEqual({ ok: false, reason: 'permanent' })
    for (const target of [{ to: 'tab', anchor: 'table' }, { to: 'stack', anchor: 'table', where: 'before' }, { to: 'stack', anchor: 'table', where: 'after' }] as const) {
      expect(moveWidget(two(), F2, target, fctx, 'xs'), JSON.stringify(target)).toEqual({ ok: false, reason: 'permanent' })
    }
    const beside = moveWidget(two(), F2, { to: 'split', anchor: 'table', side: 'right' }, fctx, 'xs')
    if (!beside.ok) throw new Error(beside.reason)
    const cell = beside.board.layouts.xs!.cells.find((c) => c.items.some((i) => i.widget === 'table'))!
    expect(cell.items.map((i) => i.widget)).toEqual(['table'])
  })

  it('nothing is put above it: a row across the top is refused, so the table, and what is in it, stays at the top of its board', () => {
    // Twice over a panel was dropped on the top edge and the table sank two rows, its toolbar (on Satellites, the stop
    // of a running track) below the fold of a short window.
    expect(moveWidget(two(), F2, { to: 'edge', side: 'top' }, fctx, 'xs')).toEqual({ ok: false, reason: 'permanent' })
    expect(moveWidget(two(), F1, { to: 'edge', side: 'top' }, fctx, 'xs')).toEqual({ ok: false, reason: 'permanent' })
    // NOR TO ITS LEFT. A narrow window draws a board's columns merged, the left column's panels first: a panel to the
    // table's left in the top row is ABOVE it there. So the left edge and the left half of the table's column are
    // refused like the top.
    expect(moveWidget(two(), F2, { to: 'edge', side: 'left' }, fctx, 'xs')).toEqual({ ok: false, reason: 'permanent' })
    expect(moveWidget(two(), F2, { to: 'split', anchor: 'table', side: 'left' }, fctx, 'xs')).toEqual({ ok: false, reason: 'permanent' })
    // The right and the foot are places: the table is still first, top-left, after each.
    for (const side of ['right', 'bottom'] as const) {
      const res = moveWidget(two(), F2, { to: 'edge', side }, fctx, 'xs')
      if (!res.ok) throw new Error(`${side}: ${res.reason}`)
      const at = res.board.layouts.xs!.cells.find((c) => c.items.some((i) => i.widget === 'table'))!
      expect([at.x, at.y], side).toEqual([0, 0])
    }
    // …and a board that already has something above it (stored before this rule) is not made worse or kept that way
    // by an edit: any edit of it that leaves the table low is refused.
    const low = sect([{ x: 0, y: 0, items: [{ widget: F1 }] }, { x: 0, y: 1, items: [{ widget: 'table' }] }, { x: 0, y: 2, items: [{ widget: F2 }] }], 1)
    expect(moveWidget(low, F2, { to: 'edge', side: 'top' }, fctx, 'xs')).toEqual({ ok: false, reason: 'permanent' })
    expect(resizeRows(low, 0, 1, fctx, 'xs')).toEqual({ ok: false, reason: 'permanent' })
    // Taking away what is above it is the one edit that mends it.
    const mended = removeWidget(low, F1, fctx)
    if (!mended.ok) throw new Error(mended.reason)
    expect(mended.board.layouts.xs!.cells.find((c) => c.items.some((i) => i.widget === 'table'))!.y).toBe(0)
  })

  it('AS DRAWN, at any width: a board the editor made has the table first, top-left, however its columns are merged', () => {
    // Three panels beside the table and one under it, then every edit the editor accepts that adds a place.
    let b = sect([{ x: 0, y: 0, items: [{ widget: 'table' }] }, { x: 1, y: 0, items: [{ widget: F1 }] }, { x: 2, y: 0, items: [{ widget: F2 }] }], 3)
    for (const [key, target] of [[F2, { to: 'edge', side: 'bottom' }], [F1, { to: 'edge', side: 'right' }], [F2, { to: 'split', anchor: 'table', side: 'right' }]] as const) {
      const res = moveWidget(b, key, target, fctx, 'xs')
      if (res.ok) b = res.board
    }
    const sizing = sizingOf(FIXED)
    for (const tier of BOARD_TIERS) {
      for (const widthPx of [240, 320, 420, 600, 780, 1100, 1500, 2400]) {
        const drawn = resolveLayout(b.layouts, { tier, width: widthPx, fontPx: 13 }, sizing)
        const at = drawn.cells.find((c) => c.items.some((i) => i.widget === 'table'))!
        expect([at.x, at.y], `${tier} at ${widthPx} px`).toEqual([0, 0])
        expect(at.items.map((i) => i.widget), `${tier} at ${widthPx} px`).toEqual(['table'])
      }
    }
  })

  it('a panel added where the table’s cell would have taken it gets a column of its own: the table stays alone and first in its cell', () => {
    const alone = sect([{ x: 0, y: 0, items: [{ widget: 'table' }] }], 1)
    for (const id of [F1, STRIP_IDS[0]]) {
      const res = addWidget(alone, id, fctx)
      if (!res.ok) throw new Error(res.reason)
      const l = res.board.layouts.xs!
      expect(l.cols, id).toBe(2)
      expect(l.cells.map((c) => c.items.map((i) => i.widget))).toEqual([['table'], [id]])
    }
  })
})

describe('the keyboard’s width step', () => {
  it('a column trades one unit with the column on its right; the last column with the one on its left', () => {
    expect(columnUnits(ok(resizeColumnOf(board(), 'callRoster', 1, ctx, 'lg')).layouts.lg!)).toEqual([10, 8, 6])
    expect(columnUnits(ok(resizeColumnOf(board(), F1, -1, ctx, 'lg')).layouts.lg!)).toEqual([9, 8, 7])
    expect(columnUnits(ok(resizeColumnOf(board(), F2, 1, ctx, 'lg')).layouts.lg!)).toEqual([9, 8, 7])
    expect(columnUnits(ok(resizeColumnOf(board(), F3, -1, ctx, 'lg')).layouts.lg!)).toEqual([9, 10, 5])
    expect(resizeColumnOf(board(), 'nope', 1, ctx, 'lg')).toEqual({ ok: false, reason: 'missing' })
    // One column has no neighbour to trade with.
    expect(resizeColumnOf(board(), F1, 1, ctx, 'xs')).toEqual({ ok: false, reason: 'limit' })
  })
})

describe('every answer has been through the gate', () => {
  it('a board the gate refuses is a refusal, whatever the operation: one that names a transmit control never comes back from an edit', () => {
    // A board in memory that did not come through the gate: a stop control named as a widget in one of its stacks.
    const hostile = (): Board => {
      const b = board()
      const lg = b.layouts.lg!
      return { ...b, layouts: { ...b.layouts, lg: { ...lg, cells: lg.cells.map((c, n) => (n === 0 ? { ...c, items: [...c.items, { key: 'stopTx', widget: 'stopTx' }] } : c)) } } }
    }
    expect(coerceBoard(hostile(), CATALOG, { home: 'ft' }), 'the case is vacuous: the gate takes this board').toEqual({ ok: false, reason: 'names-tx-control' })
    const refused = { ok: false, reason: 'unknown' }
    expect(moveWidget(hostile(), F3, { to: 'edge', side: 'left' }, ctx, 'lg')).toEqual(refused)
    expect(moveWidget(hostile(), 'stopTx', { to: 'edge', side: 'left' }, ctx, 'lg')).toEqual(refused)
    expect(resizeColumns(hostile(), 0, 1, ctx, 'lg')).toEqual(refused)
    expect(resizeColumnOf(hostile(), F1, 1, ctx, 'lg')).toEqual(refused)
    expect(resizeRows(hostile(), 0, 1, ctx, 'lg')).toEqual(refused)
    expect(setHeadFill(hostile(), 'lg', 12, ctx)).toEqual(refused)
    expect(useEverywhere(hostile(), 'lg', ctx)).toEqual(refused)
    expect(removeWidget(hostile(), F3, ctx)).toEqual(refused)
    expect(addWidget(hostile(), F4, ctx)).toEqual(refused)
    // …nor is it put back by an undo: a snapshot that names one is refused too.
    expect(restoreBoard(board(), hostile(), ctx)).toEqual(refused)
  })

  it('what the gate takes out of a board is out of the answer: a widget the catalogue no longer has does not survive an edit', () => {
    const fewer: EditContext = { catalog: boardCatalog([...SHARED_SPECS, ...SENDER_SPECS].filter((w) => w.id !== F2)), home: 'ft' }
    const res = moveWidget(board(), F3, { to: 'edge', side: 'left' }, fewer, 'lg')
    if (!res.ok) throw new Error(res.reason)
    expect(widgetsOf(res.board)).not.toContain(F2)
    expect(widgetsOf(res.board)).toContain(F3)
  })
})

describe('restoreBoard: what a board held, put back', () => {
  it('the arrangement, the head, its heights and the options come back; the id, the name and the base stay the board’s own', () => {
    const mine: Board = { ...board(), id: 'mine-2', name: 'My board', base: 'factory:ft-roster' }
    const edited = ok(setHeadFill(ok(move(mine, F3, { to: 'edge', side: 'left' })), 'lg', 20, ctx))
    const back = ok(restoreBoard(edited, board(), ctx))
    expect(back).toEqual(mine)
    expect(restoreBoard(back, board(), ctx)).toEqual({ ok: false, reason: 'unchanged' })
    const free = valid({ v: 1, id: 'f', name: 'f', frame: 'free', layouts: { lg: { cols: 1, cells: [] } } }, 'free')
    expect(restoreBoard(mine, free, ctx)).toEqual({ ok: false, reason: 'frame' })
  })
})

describe('the undo history', () => {
  it('undo and redo walk the steps; a new step forgets what could be redone; Revert is the board as edit mode found it, and can be undone', () => {
    const b0 = board()
    const b1 = ok(move(b0, F3, { to: 'edge', side: 'left' }))
    const b2 = ok(resizeColumns(b1, 0, 1, ctx, 'lg'))
    let h = pushEdit(pushEdit(startHistory(b0), b1), b2)
    expect(h.present).toBe(b2)
    h = undoEdit(h)
    expect(h.present).toBe(b1)
    h = redoEdit(h)
    expect(h.present).toBe(b2)
    h = undoEdit(undoEdit(undoEdit(h)))
    expect(h.present).toBe(b0)
    expect(undoEdit(h)).toBe(h)
    const b3 = ok(move(b0, F3, { to: 'tab', anchor: F1 }))
    h = pushEdit(h, b3)
    expect(redoEdit(h)).toBe(h)
    expect(h.future).toEqual([])
    const reverted = revertEdits(h)
    expect(reverted.present).toBe(b0)
    expect(undoEdit(reverted).present).toBe(b3)
    expect(revertEdits(startHistory(b0)).past).toEqual([])
  })

  it('remembers a bounded number of steps', () => {
    let h = startHistory(board())
    for (let i = 0; i < HISTORY_MAX + 30; i++) h = pushEdit(h, { ...board(), name: `n${i}` })
    expect(h.past.length).toBe(HISTORY_MAX)
    expect(h.entry).toEqual(board())
  })
})

describe('a size first arranged from another size’s arrangement is tiled too', () => {
  it('where the head already holds, at that size, a panel the copied canvas holds: the room it leaves goes to the feed above it', () => {
    // The canvas is arranged at lg only, with the radio line in it; at md the HEAD holds the radio line. A move at md
    // copies the lg canvas to md, and the gate takes the line out of that copy (a panel stands once at a size). What
    // was under the line rises, and the room under THAT is a feed's to take: no hole is left under a feed.
    const cell = (x: number, y: number, w: number, h: number, ...widgets: string[]) => ({ x, y, w, h, items: widgets.map((widget) => ({ key: widget, widget })) })
    const b0 = valid({
      v: 1,
      id: 'mine',
      name: 'Mine',
      frame: 'ft',
      head: { md: { cols: 1, cells: [cell(0, 0, 1, 1, 'line')] } },
      layouts: {
        lg: {
          cols: 4,
          cells: [cell(0, 0, 1, 1, 'kpOutlook'), cell(1, 0, 2, 1, 'line'), cell(3, 0, 1, 1, 'operators'), cell(1, 1, 1, 1, 'pathRegions'), cell(2, 1, 2, 1, 'heavy', 'bandTiles', 'bestband'), cell(1, 2, 3, 1, 'contests', 'chase')],
        },
      },
    })
    expect(gaps(b0.layouts.lg!), 'control: the board is tiled before the move').toEqual([])
    const b1 = ok(moveWidget(b0, 'bestband', { to: 'edge', side: 'top' }, ctx, 'md'))
    expect(stacks(b1.layouts.md).flat(), 'the line is the head’s at md').not.toContain('line')
    expect(stacks(b1.head?.md)).toEqual([['line']])
    expect(b1.layouts.lg).toEqual(b0.layouts.lg)
  })
})

describe('any sequence of edits leaves a valid, tiled board, and touches only the size it was made at (generated)', () => {
  it('holds over seeded sequences of every operation, on an operating board and a free one, with and without a window in hand', () => {
    const next = rng(31337)
    const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(next() * xs.length)]
    const tiers: BoardTier[] = ['xs', 'md', 'lg', 'xxl']
    for (const [frame, home, canvas] of [['ft', 'ft', undefined], ['free', 'free', undefined], ['ft', 'ft', { widthPx: 1300, fontPx: 13 }], ['cw', 'cw', { widthPx: 900, fontPx: 14 }]] as const) {
      const c: EditContext = { catalog: CATALOG, home, canvas }
      let b = valid({ v: 1, id: 'g', name: 'g', frame, layouts: { md: { cols: 1, cells: [] }, lg: { cols: 1, cells: [] } } }, home)
      const kinds: Record<string, number> = {}
      for (let i = 0; i < 700; i++) {
        const tier = pick(tiers)
        const region = next() < 0.15 ? 'head' : 'canvas'
        const on = widgetsOf(b)
        const key = on.length ? pick(on) : 'none'
        const anchor = on.length ? pick(on) : 'none'
        const r = next()
        let kind: string
        let res: EditResult
        if (r < 0.2) [kind, res] = ['add', addWidget(b, pick(CATALOG.ids), c, region)]
        else if (r < 0.27) [kind, res] = ['remove', removeWidget(b, key, c)]
        else if (r < 0.62) {
          const t: MoveTarget = pick([{ to: 'stack', anchor, where: pick(['before', 'after'] as const) }, { to: 'tab', anchor }, { to: 'split', anchor, side: pick(['left', 'right'] as const) }, { to: 'edge', side: pick(['left', 'right', 'top', 'bottom'] as const) }] as const)
          ;[kind, res] = [`move-${t.to}`, moveWidget(b, key, t, c, tier, region)]
        } else if (r < 0.76) [kind, res] = ['cols', resizeColumns(b, Math.floor(next() * 4), pick([-2, -1, 1, 2]), c, tier, region)]
        else if (r < 0.84) [kind, res] = ['rows', resizeRows(b, Math.floor(next() * 3), pick([-1, 1, 2]), c, tier, region)]
        else if (r < 0.92) [kind, res] = ['stack', resizeStack(b, key, pick([-1, 1, 2]), c, tier, region)]
        else if (r < 0.97) [kind, res] = ['fill', setHeadFill(b, tier, pick([null, 6, 9.5, 30]), c)]
        else [kind, res] = ['every', useEverywhere(b, tier, c, region)]
        if (!res.ok) continue
        const before = b
        b = ok(res, c)
        kinds[kind] = (kinds[kind] ?? 0) + 1
        // One size only, for a move and a resize: every other size's arrangement, in both regions, is as it was.
        if (/^move|cols|rows|stack/.test(kind)) {
          for (const t of BOARD_TIERS.filter((t) => t !== tier)) {
            expect(b.layouts[t], `${kind} at ${tier} changed the canvas at ${t}`).toEqual(before.layouts[t])
            expect(b.head?.[t], `${kind} at ${tier} changed the head at ${t}`).toEqual(before.head?.[t])
          }
        }
        // Nothing the frame may not host, no sender on a free board, no head on a free frame.
        for (const w of widgetsOf(b)) if (frame === 'free') expect(CATALOG.get(w)!.transmits, w).toBe('never')
        if (frame === 'free') expect(b.head).toBeUndefined()
        // With a window in hand, an edit never made a size too tight that was not.
        if (canvas && /^move|cols|add/.test(kind)) {
          for (const t of BOARD_TIERS) {
            const [was, now] = [before.layouts[t], b.layouts[t]]
            if (now && JSON.stringify(was) !== JSON.stringify(now) && (!was || layoutFits(was, canvas.widthPx, canvas.fontPx, SIZING))) expect(layoutFits(now, canvas.widthPx, canvas.fontPx, SIZING), `${kind} at ${t} squeezed a panel`).toBe(true)
          }
        }
      }
      // The sweep reached every kind of edit.
      for (const k of ['add', 'remove', 'move-stack', 'move-tab', 'move-split', 'move-edge', 'cols']) expect(kinds[k] ?? 0, `${frame}: no ${k} succeeded`).toBeGreaterThan(0)
    }
  }, 30_000)
})
