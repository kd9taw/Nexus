import { describe, it, expect } from 'vitest'
import { MAX_ITEMS, type BoardLayout } from './boardGrid'
import { boardCatalog, coerceBoard, widgetsOf, type Board } from './boardSchema'
import { addWidget, boardHas, removeWidget, replaceWidget, type EditContext, type EditResult } from './boardEdit'
import { FILL_IDS, SENDER_SPECS, SHARED_SPECS, STRIP_IDS, rng } from './boards.testkit'

// PUT A WIDGET ON A BOARD, TAKE ONE OFF (features/boards/boardEdit): what a tick in ⊞ Panels does. Every answer
// is a board the gate reads back unchanged, and nothing the gate would drop is ever placed.

const [F1, F2] = FILL_IDS
const [S1, S2] = STRIP_IDS
const CATALOG = boardCatalog([
  ...SHARED_SPECS,
  ...SENDER_SPECS,
  { id: 'line', role: 'content', frames: ['ft', 'cw'], transmits: 'never', head: true },
  { id: 'satPart', role: 'fill', frames: ['free'], transmits: 'never', homes: ['section-sats'] },
  { id: 'many', role: 'fill', frames: 'any', transmits: 'never', multiple: true },
])
const ctx: EditContext = { catalog: CATALOG, home: 'ft' }
const items = (l: BoardLayout | undefined) => (l?.cells ?? []).map((c) => c.items.map((i) => i.key))
const valid = (raw: unknown, home = 'ft'): Board => {
  const res = coerceBoard(raw, CATALOG, { home })
  if (!res.ok) throw new Error(res.reason)
  return res.board
}
/** Two columns at lg (a strip over a feed, then a feed), one tabbed cell at xs, a head at xs. */
const board = () =>
  valid({
    v: 1,
    id: 'mine',
    name: 'Mine',
    frame: 'ft',
    head: { xs: { cols: 1, cells: [{ x: 0, y: 0, items: [{ widget: 'line' }] }] } },
    layouts: {
      xs: { cols: 1, cells: [{ x: 0, y: 0, tabs: true, items: [{ widget: 'callRoster' }, { widget: F1 }, { widget: S1 }] }] },
      lg: { cols: 2, cells: [{ x: 0, y: 0, items: [{ widget: 'callRoster' }] }, { x: 1, y: 0, items: [{ widget: S1 }] }, { x: 1, y: 1, items: [{ widget: F1 }] }] },
    },
    settings: { [F1]: { textScale: 1.2 }, callRoster: { textScale: 1.1 } },
  })
function ok(res: EditResult, c: EditContext = ctx): Board {
  if (!res.ok) throw new Error(res.reason)
  // What an edit answers is a fixed point of the gate: nothing left out, moved or adjusted when it is read back.
  expect(coerceBoard(JSON.parse(JSON.stringify(res.board)), c.catalog, { home: c.home })).toEqual({ ok: true, board: res.board, dropped: [], left: [], moved: [], adjusted: [], droppedKeys: [] })
  return res.board
}

describe('addWidget: a tick put on', () => {
  it('a feed goes to the foot of the last column, a strip to its top, a tabbed cell gets one more tab, at every size', () => {
    const feed = ok(addWidget(board(), F2, ctx))
    expect(items(feed.layouts.lg)).toEqual([['callRoster'], [S1], [F1, F2]])
    expect(items(feed.layouts.xs)).toEqual([['callRoster', F1, S1, F2]])
    const strip = ok(addWidget(board(), S2, ctx))
    expect(items(strip.layouts.lg)).toEqual([['callRoster'], [S2, S1], [F1]])
    expect(items(strip.layouts.xs)).toEqual([['callRoster', F1, S1, S2]])
    expect(strip.layouts.xs!.cells[0].tabs).toBe(true)
    // The head is not touched by an add to the canvas, and the board handed in is not changed.
    expect(strip.head).toEqual(board().head)
    expect(strip.id).toBe('mine')
  })

  it('on an empty board it stands alone; in the head only what may stand above the transmit strip', () => {
    const empty = valid({ v: 1, id: 'e', name: 'e', frame: 'ft', layouts: { lg: { cols: 1, cells: [] } } })
    expect(items(ok(addWidget(empty, F1, ctx)).layouts.lg)).toEqual([[F1]])
    const headed = ok(addWidget(empty, 'line', ctx, 'head'))
    expect(items(headed.head!.xs)).toEqual([['line']])
    expect(ok(addWidget(board(), F2, ctx, 'head')).head!.xs!.cells.flatMap((c) => c.items.map((i) => i.widget))).toEqual(['line', F2])
    expect(addWidget(board(), S2, ctx, 'head')).toEqual({ ok: false, reason: 'head' })
    const free = valid({ v: 1, id: 'f', name: 'f', frame: 'free', layouts: { lg: { cols: 1, cells: [] } } }, 'free')
    expect(addWidget(free, F1, { catalog: CATALOG, home: 'free' }, 'head')).toEqual({ ok: false, reason: 'head' })
  })

  it('refuses, with the reason and before anything changes, what the gate would not keep', () => {
    const free = valid({ v: 1, id: 'f', name: 'f', frame: 'free', layouts: { lg: { cols: 1, cells: [] } } }, 'free')
    const freeCtx: EditContext = { catalog: CATALOG, home: 'free' }
    expect(addWidget(board(), 'noSuch', ctx)).toEqual({ ok: false, reason: 'unknown' })
    for (const tx of ['stopTx', 'ptt', 'txmsgs', 'voiceKeyer', 'dock', 'strip']) expect(addWidget(board(), tx, ctx), tx).toEqual({ ok: false, reason: 'unknown' })
    expect(addWidget(board(), 'tempoStations', ctx), 'another mode’s sender').toEqual({ ok: false, reason: 'frame' })
    expect(addWidget(free, 'callRoster', freeCtx), 'a sender on a free board').toEqual({ ok: false, reason: 'transmits' })
    expect(addWidget(free, 'line', freeCtx)).toEqual({ ok: false, reason: 'frame' })
    expect(addWidget(free, 'satPart', freeCtx), 'another home’s part').toEqual({ ok: false, reason: 'home' })
    expect(ok(addWidget(free, 'satPart', { catalog: CATALOG, home: 'section-sats' }), { catalog: CATALOG, home: 'section-sats' }).layouts.lg!.cells[0].items[0].widget).toBe('satPart')
    expect(addWidget(board(), F1, ctx), 'a second copy').toEqual({ ok: false, reason: 'copy' })
    expect(addWidget(board(), 'line', ctx), 'on the board already, in the head').toEqual({ ok: false, reason: 'copy' })
  })

  it('a widget that may stand more than once is added under its own key, and never under a key in use', () => {
    const one = ok(addWidget(board(), 'many', ctx))
    const two = ok(addWidget(one, 'many', ctx, 'canvas', 'many-2'))
    expect(two.layouts.lg!.cells.flatMap((c) => c.items).filter((i) => i.widget === 'many').map((i) => i.key)).toEqual(['many', 'many-2'])
    expect(addWidget(two, 'many', ctx, 'canvas', 'many-2')).toEqual({ ok: false, reason: 'copy' })
    expect(addWidget(two, 'many', ctx, 'canvas', F1)).toEqual({ ok: false, reason: 'copy' })
  })

  it('a full region refuses one more', () => {
    const wide = boardCatalog(Array.from({ length: MAX_ITEMS + 1 }, (_, i) => ({ id: `w${i}`, role: 'fill' as const, frames: 'any' as const, transmits: 'never' as const })))
    const c: EditContext = { catalog: wide }
    let b = coerceBoard({ v: 1, id: 'x', name: 'x', frame: 'free', layouts: { lg: { cols: 1, cells: [] } } }, wide)
    if (!b.ok) throw new Error(b.reason)
    let cur = b.board
    for (let i = 0; i < MAX_ITEMS; i++) cur = ok(addWidget(cur, `w${i}`, c), c)
    expect(addWidget(cur, `w${MAX_ITEMS}`, c)).toEqual({ ok: false, reason: 'full' })
  })
})

describe('removeWidget: a tick taken off', () => {
  it('it goes at every size and in both regions; its cell closes up, a tabbed cell down to one is plain, its options go', () => {
    const b = ok(removeWidget(board(), F1, ctx))
    expect(items(b.layouts.lg)).toEqual([['callRoster'], [S1]])
    expect(items(b.layouts.xs)).toEqual([['callRoster', S1]])
    expect(b.settings).toEqual({ callRoster: { textScale: 1.1 } })
    const two = ok(removeWidget(b, S1, ctx))
    expect(items(two.layouts.xs)).toEqual([['callRoster']])
    expect(two.layouts.xs!.cells[0].tabs).toBeUndefined()
    expect(two.layouts.lg!.cols, 'the emptied column closed up').toBe(1)
    const headless = ok(removeWidget(board(), 'line', ctx))
    expect(headless.head).toBeUndefined()
  })

  it('the last widget of a canvas may go: an empty canvas is a board', () => {
    let b = board()
    for (const k of ['callRoster', F1, S1]) b = ok(removeWidget(b, k, ctx))
    expect(widgetsOf(b)).toEqual(['line'])
    expect(items(b.layouts.lg)).toEqual([])
  })

  it('a widget that is not on the board is `missing`; the board handed in is never changed', () => {
    const b = board()
    const before = JSON.stringify(b)
    expect(removeWidget(b, F2, ctx)).toEqual({ ok: false, reason: 'missing' })
    removeWidget(b, F1, ctx)
    addWidget(b, F2, ctx)
    expect(JSON.stringify(b)).toBe(before)
  })

  it('a widget that stands once goes at every size, whatever key it has at each, asked for by its id or by either key', () => {
    // One size keeps F1 under a key of its own, as FT's one-line callsign card is kept at one width class.
    const mixed = (sizes: ('xs' | 'lg')[]) => {
      const b = board()
      for (const t of sizes) b.layouts[t] = { ...b.layouts[t]!, cells: b.layouts[t]!.cells.map((c) => ({ ...c, items: c.items.map((i) => (i.key === F1 ? { ...i, key: 'f1Line' } : i)) })) }
      return valid({ ...b, settings: { ...b.settings, f1Line: { textScale: 0.9 } } })
    }
    for (const key of [F1, 'f1Line']) {
      const off = ok(removeWidget(mixed(['lg']), key, ctx))
      expect(boardHas(off, F1), key).toBe(false)
      expect(off.settings, key).toEqual({ callRoster: { textScale: 1.1 } })
    }
    // …and where its id is a key at no size any more.
    expect(boardHas(ok(removeWidget(mixed(['xs', 'lg']), F1, ctx)), F1)).toBe(false)
    // A widget that may stand more than once goes by its key alone, and never by its id.
    const two = ok(addWidget(ok(addWidget(board(), 'many', ctx, 'canvas', 'many-1')), 'many', ctx, 'canvas', 'many-2'))
    expect(removeWidget(two, 'many', ctx)).toEqual({ ok: false, reason: 'missing' })
    expect(items(ok(removeWidget(two, 'many-1', ctx)).layouts.lg).flat()).toContain('many-2')
  })

  it('off then on again is on the board once, and boardHas reads both regions at every size', () => {
    const off = ok(removeWidget(board(), F1, ctx))
    expect(boardHas(off, F1)).toBe(false)
    expect(boardHas(off, 'line')).toBe(true)
    const on = ok(addWidget(off, F1, ctx))
    expect(on.layouts.lg!.cells.flatMap((c) => c.items).filter((i) => i.widget === F1).length).toBe(1)
  })
})

describe('replaceWidget: a box’s picker', () => {
  it('the item keeps its place and its key at every size and shows the other widget; its options go', () => {
    const b = ok(replaceWidget(board(), F1, F2, ctx))
    expect(b.layouts.lg!.cells[2].items).toEqual([{ key: F1, widget: F2 }])
    expect(b.layouts.xs!.cells[0].items.map((i) => [i.key, i.widget])).toEqual([['callRoster', 'callRoster'], [F1, F2], [S1, S1]])
    expect(b.settings).toEqual({ callRoster: { textScale: 1.1 } })
    expect(boardHas(b, F1)).toBe(false)
  })

  it('refuses what an add would refuse, and a strip above the transmit strip that may not stand there', () => {
    expect(replaceWidget(board(), 'nope', F2, ctx)).toEqual({ ok: false, reason: 'missing' })
    expect(replaceWidget(board(), F1, F1, ctx)).toEqual({ ok: false, reason: 'unchanged' })
    expect(replaceWidget(board(), F1, 'noSuch', ctx)).toEqual({ ok: false, reason: 'unknown' })
    expect(replaceWidget(board(), F1, 'stopTx', ctx)).toEqual({ ok: false, reason: 'unknown' })
    expect(replaceWidget(board(), F1, 'tempoStations', ctx)).toEqual({ ok: false, reason: 'frame' })
    expect(replaceWidget(board(), F1, S1, ctx), 'on the board already').toEqual({ ok: false, reason: 'copy' })
    expect(replaceWidget(board(), 'line', S2, ctx), 'a strip that may not stand in the head').toEqual({ ok: false, reason: 'head' })
    expect(ok(replaceWidget(board(), 'line', F2, ctx)).head!.xs!.cells[0].items).toEqual([{ key: 'line', widget: F2 }])
  })
})

describe('any sequence of ticks leaves a board the gate reads back as it is (generated)', () => {
  it('holds over seeded sequences on an operating board and a free one', () => {
    const next = rng(9912)
    const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(next() * xs.length)]
    const ids = [...CATALOG.ids, 'noSuch', 'stopTx']
    for (const [frame, home] of [['ft', 'ft'], ['free', 'free'], ['free', 'section-sats'], ['cw', 'cw']] as const) {
      const c: EditContext = { catalog: CATALOG, home }
      let b = valid({ v: 1, id: 'g', name: 'g', frame, layouts: { md: { cols: 1, cells: [] }, xl: { cols: 1, cells: [] } } }, home)
      let changed = 0
      for (let i = 0; i < 400; i++) {
        const id = pick(ids)
        const res = next() < 0.6 ? addWidget(b, id, c, next() < 0.2 ? 'head' : 'canvas') : removeWidget(b, id, c)
        if (!res.ok) continue
        changed++
        b = ok(res, c)
        // Never a widget the frame may not host, never a transmit word, never a sender on a free board.
        for (const w of widgetsOf(b)) {
          const spec = CATALOG.get(w)!
          expect(spec, w).toBeDefined()
          if (frame === 'free') expect(spec.transmits, w).toBe('never')
          if (spec.homes) expect(spec.homes, w).toContain(home)
        }
        if (frame === 'free') expect(b.head).toBeUndefined()
      }
      expect(changed, `${frame}: the sequence must change the board`).toBeGreaterThan(40)
    }
  })
})
