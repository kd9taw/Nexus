import { describe, it, expect } from 'vitest'
import { BOARD_GAP_PX, BOARD_TIERS, MAX_COLS, cellRole, layoutFits, resolveLayout, rowCount, type BoardLayout, type BoardTier } from './boardGrid'
import { classifyViewport } from '../../useViewport'
import { boardCatalog, coerceBoard, sizingOf, type Board } from './boardSchema'
import { GUIDE_UNITS, arrangeForSize, arrangementAt, columnUnits, moveWidget, panelSize, resizeEdge, resizePanel, type EditContext, type EditResult, type PanelEdge } from './boardEdit'
import { FILL_IDS, SENDER_SPECS, SHARED_SPECS, STRIP_IDS } from './boards.testkit'
import { WIDGET_CATALOG } from '../widgets/registry'
import { factoryBoardsFor, factoryIdsOf } from '../widgets/factoryBoards'
import { HOME_IDS } from './homes'

// PANEL CONTROL (features/boards/boardEdit): two panels swapped; a panel's own edge dragged, its neighbours giving
// way in order; the arrangement a narrow window shows kept as that size's own. Every answer is a board the gate reads
// back unchanged, and a size that was not edited is not touched.

const [F1, F2, F3, F4] = FILL_IDS
const [S1] = STRIP_IDS
const CATALOG = boardCatalog([
  ...SHARED_SPECS,
  ...SENDER_SPECS,
  { id: 'line', role: 'content', frames: ['ft', 'cw'], transmits: 'never', head: true, permanent: true },
  { id: 'heavy', role: 'fill', frames: 'any', transmits: 'never', leads: true, minWidthEm: 24 },
  { id: 'table', role: 'fill', frames: ['free'], transmits: 'never', fixed: true },
])
const SIZING = sizingOf(CATALOG)
const ctx: EditContext = { catalog: CATALOG, home: 'ft' }
const stacks = (l: BoardLayout | null | undefined) => (l?.cells ?? []).map((c) => c.items.map((i) => i.key))
const boxes = (l: BoardLayout | null | undefined) => (l?.cells ?? []).map((c) => `${c.items[0].key}@${c.x},${c.y} ${c.w}x${c.h}`)
/** Each cell's place in guide units: `key left..right`. */
const spans = (l: BoardLayout | null | undefined) => {
  if (!l) return []
  const u = columnUnits(l)
  const at = (x: number) => u.slice(0, x).reduce((a, b) => a + b, 0)
  return l.cells.map((c) => `${c.items[0].key} ${at(c.x)}..${at(c.x + c.w)}`)
}
const uncovered = (l: BoardLayout) => {
  let n = 0
  for (let y = 0; y < rowCount(l); y++) for (let x = 0; x < l.cols; x++) if (!l.cells.some((c) => x >= c.x && x < c.x + c.w && y >= c.y && y < c.y + c.h)) n++
  return n
}
const valid = (raw: unknown, home = 'ft', catalog = CATALOG): Board => {
  const res = coerceBoard(raw, catalog, { home })
  if (!res.ok) throw new Error(res.reason)
  return res.board
}
function ok(res: EditResult, c: EditContext = ctx): Board {
  if (!res.ok) throw new Error(res.reason)
  const b = res.board
  // A fixed point of the gate: written and read again, it is the board that was written.
  const again = coerceBoard(JSON.parse(JSON.stringify(b)), c.catalog, { home: c.home, factoryIds: c.factoryIds })
  // (The gate names a board it is handed with no word that it ships in code; an edit keeps the id it was given.)
  expect(again.ok && { ...again.board, id: b.id }).toEqual(b)
  for (const region of [b.layouts, b.head ?? {}]) {
    for (const t of BOARD_TIERS) {
      for (const cell of region[t]?.cells ?? []) for (const [n, i] of cell.items.entries()) if (c.catalog.get(i.widget)?.leads) expect(cell.items.slice(0, n).every((p) => c.catalog.get(p.widget)?.leads), `${i.key} does not lead its stack`).toBe(true)
    }
  }
  return b
}
const reason = (res: EditResult) => (res.ok ? 'ok' : res.reason)

/** Three columns at lg, 9 · 9 · 6 units (a feed; a strip over a feed; a feed over a feed), and a head. */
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
/** Four feeds in a two-by-two grid at lg, 12 · 12 units: every panel has an edge of its own on each line. */
const quad = (extra: Record<string, unknown> = {}) =>
  valid({
    v: 1,
    id: 'quad',
    name: 'Quad',
    frame: 'ft',
    layouts: { lg: { cols: 2, cells: [{ x: 0, y: 0, items: [{ widget: F1 }] }, { x: 1, y: 0, items: [{ widget: F2 }] }, { x: 0, y: 1, items: [{ widget: F3 }] }, { x: 1, y: 1, items: [{ widget: F4 }] }], ...extra } },
  })
/** Three feeds side by side at lg, 8 · 8 · 8 units. */
const trio = () => valid({ v: 1, id: 'trio', name: 'Trio', frame: 'ft', layouts: { lg: { cols: 3, cells: [{ x: 0, y: 0, items: [{ widget: F1 }] }, { x: 1, y: 0, items: [{ widget: F2 }] }, { x: 2, y: 0, items: [{ widget: F3 }] }] } } })
/** A canvas on which one guide unit is 40 px and a stock panel's minimum (16em at 10 px) is 4 units, for `n` tracks. */
const canvasFor = (n: number) => ({ widthPx: 24 * 40 + (n - 1) * BOARD_GAP_PX, fontPx: 10 })
const edge = (b: Board, key: string, e: PanelEdge, steps: number, c: EditContext = ctx, line = false) => resizeEdge(b, key, e, steps, c, 'lg', 'canvas', line)

describe('swap: two panels exchange places', () => {
  it('each stands where the other stood: the cells, their widths and their rows are as they were', () => {
    const b0 = board()
    const b1 = ok(moveWidget(b0, F2, { to: 'swap', anchor: 'callRoster' }, ctx, 'lg'))
    expect(stacks(b1.layouts.lg)).toEqual([[F2], [S1, F1], ['callRoster'], [F3]])
    expect(boxes(b1.layouts.lg)).toEqual([`${F2}@0,0 1x2`, `${S1}@1,0 1x2`, 'callRoster@2,0 1x1', `${F3}@2,1 1x1`])
    expect(columnUnits(b1.layouts.lg!)).toEqual(columnUnits(b0.layouts.lg!))
    // One size only.
    expect(b1.layouts.xs).toEqual(b0.layouts.xs)
    expect(b1.head).toEqual(b0.head)
  })

  it('the height share and the tab stay with the place, not with the panel', () => {
    const b0 = valid({
      v: 1,
      id: 's',
      name: 's',
      frame: 'ft',
      layouts: { lg: { cols: 2, cells: [{ x: 0, y: 0, items: [{ widget: F1, weight: 3 }, { widget: F2 }] }, { x: 1, y: 0, tabs: true, items: [{ widget: F3 }, { widget: F4 }] }] } },
    })
    // Two of one stack.
    const b1 = ok(moveWidget(b0, F1, { to: 'swap', anchor: F2 }, ctx, 'lg'))
    expect(b1.layouts.lg!.cells[0].items).toEqual([{ key: F2, widget: F2, weight: 3 }, { key: F1, widget: F1 }])
    // A stacked panel with one of a tab pair: the pair is still a pair, and the share is still the first place's.
    const b2 = ok(moveWidget(b0, F1, { to: 'swap', anchor: F4 }, ctx, 'lg'))
    expect(b2.layouts.lg!.cells[0].items).toEqual([{ key: F4, widget: F4, weight: 3 }, { key: F2, widget: F2 }])
    expect(b2.layouts.lg!.cells[1]).toMatchObject({ tabs: true, items: [{ key: F3 }, { key: F1 }] })
  })

  it('between the head and the canvas: only what may stand above the transmit strip goes up', () => {
    const b0 = board()
    // A strip that does not say it may stand in the head cannot take the line's place there.
    expect(reason(moveWidget(b0, 'line', { to: 'swap', anchor: S1 }, ctx, 'lg', 'canvas'))).toBe('head')
    expect(reason(moveWidget(b0, S1, { to: 'swap', anchor: 'line' }, ctx, 'lg', 'head'))).toBe('head')
    // A feed may: the heavy panel comes down, the feed goes up.
    const b1 = ok(moveWidget(b0, F2, { to: 'swap', anchor: 'heavy' }, ctx, 'lg', 'head'))
    expect(stacks(b1.head?.lg)).toEqual([['line'], [F2]])
    expect(stacks(b1.layouts.lg)).toEqual([['callRoster'], [S1, F1], ['heavy'], [F3]])
  })

  it('a heavy panel still leads its stack after a swap, and the answer says so', () => {
    const b0 = valid({ v: 1, id: 'h', name: 'h', frame: 'ft', layouts: { lg: { cols: 2, cells: [{ x: 0, y: 0, items: [{ widget: F1 }, { widget: F2 }] }, { x: 1, y: 0, items: [{ widget: 'heavy' }] }] } } })
    const res = moveWidget(b0, 'heavy', { to: 'swap', anchor: F2 }, ctx, 'lg')
    const b1 = ok(res)
    expect(stacks(b1.layouts.lg)).toEqual([['heavy', F1], [F2]])
    expect(res.ok && res.led).toEqual(['heavy'])
  })

  it('refuses: itself, a panel that is not there, the screen’s own table, and the radio line into a stack', () => {
    const b0 = board()
    expect(reason(moveWidget(b0, F2, { to: 'swap', anchor: F2 }, ctx, 'lg'))).toBe('unchanged')
    expect(reason(moveWidget(b0, F2, { to: 'swap', anchor: 'nope' }, ctx, 'lg'))).toBe('missing')
    expect(reason(moveWidget(b0, 'nope', { to: 'swap', anchor: F2 }, ctx, 'lg'))).toBe('missing')
    const free: EditContext = { catalog: CATALOG, home: 'free' }
    const t0 = valid({ v: 1, id: 't', name: 't', frame: 'free', layouts: { lg: { cols: 2, cells: [{ x: 0, y: 0, items: [{ widget: 'table' }] }, { x: 1, y: 0, items: [{ widget: F1 }] }] } } }, 'free')
    expect(reason(moveWidget(t0, F1, { to: 'swap', anchor: 'table' }, free, 'lg'))).toBe('permanent')
    expect(reason(moveWidget(t0, 'table', { to: 'swap', anchor: F1 }, free, 'lg'))).toBe('permanent')
    // What every board must hold swaps with a panel that stands alone, and never into a stack or a tab pair.
    const withMust = boardCatalog([...SHARED_SPECS, { id: 'must', role: 'content', frames: ['ft'], transmits: 'never', head: true, permanent: true, required: true }])
    const mc: EditContext = { catalog: withMust, home: 'ft' }
    const m0 = valid({ v: 1, id: 'm', name: 'm', frame: 'ft', layouts: { lg: { cols: 3, cells: [{ x: 0, y: 0, items: [{ widget: 'must' }] }, { x: 1, y: 0, items: [{ widget: F1 }, { widget: F2 }] }, { x: 2, y: 0, items: [{ widget: F3 }] }] } } }, 'ft', withMust)
    expect(reason(moveWidget(m0, 'must', { to: 'swap', anchor: F1 }, mc, 'lg'))).toBe('permanent')
    expect(reason(moveWidget(m0, F2, { to: 'swap', anchor: 'must' }, mc, 'lg'))).toBe('permanent')
    expect(stacks(ok(moveWidget(m0, 'must', { to: 'swap', anchor: F3 }, mc, 'lg'), mc).layouts.lg)[0]).toEqual([F3])
  })

  it('no room: a swap that would stand a panel in a column under its minimum on the window in hand is refused', () => {
    // 18 · 6 units; the heavy panel needs 24em.
    const b0 = valid({ v: 1, id: 'n', name: 'n', frame: 'ft', layouts: { lg: { cols: 2, colWeights: [6, 2], cells: [{ x: 0, y: 0, items: [{ widget: 'heavy' }] }, { x: 1, y: 0, items: [{ widget: F1 }] }] } } })
    // 420 px at 10 px an em: the heavy panel has its 240 px and the feed its 160. Swapped, the narrow column cannot
    // be 240: the heavy panel would be under its minimum.
    expect(reason(moveWidget(b0, 'heavy', { to: 'swap', anchor: F1 }, { ...ctx, canvas: { widthPx: 420, fontPx: 10 } }, 'lg'))).toBe('no-room')
    expect(reason(moveWidget(b0, 'heavy', { to: 'swap', anchor: F1 }, { ...ctx, canvas: { widthPx: 1600, fontPx: 10 } }, 'lg'))).toBe('ok')
  })
})

describe('resizeEdge: a panel’s own left or right edge', () => {
  it('moves the boundary between this panel and the panels across it, in whole guide units, stored as units ÷ 3', () => {
    const b0 = trio()
    const b1 = ok(edge(b0, F1, 'right', 2))
    expect(columnUnits(b1.layouts.lg!)).toEqual([10, 6, 8])
    expect(b1.layouts.lg!.colWeights).toEqual([10 / 3, 2, 8 / 3])
    // The neighbour's own left edge is the same boundary.
    expect(ok(edge(b0, F2, 'left', 2)).layouts.lg).toEqual(b1.layouts.lg)
    expect(columnUnits(ok(edge(b0, F2, 'left', -3)).layouts.lg!)).toEqual([5, 11, 8])
  })

  it('only the rows this panel covers: the line is split there, and the other rows keep their boundary', () => {
    const b1 = ok(edge(quad(), F1, 'right', 4))
    expect(spans(b1.layouts.lg)).toEqual([`${F1} 0..16`, `${F2} 16..24`, `${F3} 0..12`, `${F4} 12..24`])
    expect(b1.layouts.lg!.cols).toBe(3)
    expect(uncovered(b1.layouts.lg!)).toBe(0)
  })

  it('with the whole line asked for (Shift), every panel on the line moves', () => {
    const b1 = ok(edge(quad(), F1, 'right', 4, ctx, true))
    expect(spans(b1.layouts.lg)).toEqual([`${F1} 0..16`, `${F2} 16..24`, `${F3} 0..16`, `${F4} 16..24`])
    expect(b1.layouts.lg!.cols).toBe(2)
  })

  it('a panel that spans the rows joins its neighbours’ boundaries into one: all of them move', () => {
    const b0 = board()
    // callRoster stands beside the strip-and-feed stack over both rows: the one boundary.
    expect(columnUnits(ok(edge(b0, 'callRoster', 'right', -2)).layouts.lg!)).toEqual([7, 11, 6])
    // The stack's right edge meets two panels, one a row: both move with it.
    expect(spans(ok(edge(b0, F2, 'left', 1)).layouts.lg)).toEqual(['callRoster 0..9', `${S1} 9..19`, `${F2} 19..24`, `${F3} 19..24`])
  })

  it('it snaps to a line that is already there within one unit, so edges line up and no sliver of a track is made', () => {
    const split = ok(edge(quad(), F1, 'right', 2))
    expect(spans(split.layouts.lg)).toEqual([`${F1} 0..14`, `${F2} 14..24`, `${F3} 0..12`, `${F4} 12..24`])
    // One unit short of the line above: it lands on the line, and the board is two tracks again.
    const joined = ok(edge(split, F3, 'right', 1))
    expect(spans(joined.layouts.lg)).toEqual([`${F1} 0..14`, `${F2} 14..24`, `${F3} 0..14`, `${F4} 14..24`])
    expect(joined.layouts.lg!.cols).toBe(2)
    // One unit past it lands on it too; two units past is a place of its own.
    expect(spans(ok(edge(split, F3, 'right', 3)).layouts.lg)[2]).toBe(`${F3} 0..14`)
    expect(spans(ok(edge(split, F3, 'right', 4)).layouts.lg)[2]).toBe(`${F3} 0..16`)
    // The line it left is never a snap: one unit away from where it stood is a refusal only where nothing changes.
    expect(spans(ok(edge(quad(), F1, 'right', -2)).layouts.lg)[0]).toBe(`${F1} 0..10`)
  })

  it('neighbours give way in order: the panel across shrinks to its minimum, then the next one beyond it, to the canvas’s edge', () => {
    const c = { ...ctx, canvas: canvasFor(3) }
    const b0 = trio()
    // Four units to give: the neighbour goes from 8 to its minimum of 4.
    expect(columnUnits(ok(edge(b0, F1, 'right', 4, c), c).layouts.lg!)).toEqual([12, 4, 8])
    // One more: the neighbour stays at its minimum and is pushed along; the panel beyond it gives the unit.
    expect(columnUnits(ok(edge(b0, F1, 'right', 5, c), c).layouts.lg!)).toEqual([13, 4, 7])
    // To the end: both at their minimum.
    expect(columnUnits(ok(edge(b0, F1, 'right', 8, c), c).layouts.lg!)).toEqual([16, 4, 4])
    // Past it there is nothing left to give: the canvas's edge does not move.
    expect(reason(edge(b0, F1, 'right', 9, c))).toBe('limit')
    // The same, leftwards.
    expect(columnUnits(ok(edge(b0, F3, 'left', -8, c), c).layouts.lg!)).toEqual([4, 4, 16])
    expect(reason(edge(b0, F3, 'left', -9, c))).toBe('limit')
    for (const n of [4, 5, 8]) expect(layoutFits(ok(edge(b0, F1, 'right', n, c), c).layouts.lg!, c.canvas.widthPx, c.canvas.fontPx, SIZING)).toBe(true)
  })

  it('with no window in hand a panel gives way down to one unit', () => {
    expect(columnUnits(ok(edge(trio(), F1, 'right', 14)).layouts.lg!)).toEqual([22, 1, 1])
    expect(reason(edge(trio(), F1, 'right', 15))).toBe('limit')
  })

  it('refuses: the canvas’s own edge, a panel that is not there, no step, and a thirteenth line', () => {
    const b0 = trio()
    expect(reason(edge(b0, F1, 'left', 1))).toBe('limit')
    expect(reason(edge(b0, F3, 'right', -1))).toBe('limit')
    expect(reason(edge(b0, 'nope', 'right', 1))).toBe('missing')
    expect(reason(edge(b0, F1, 'right', 0))).toBe('unchanged')
    expect(reason(edge(b0, F1, 'right', 0.5))).toBe('unchanged')
    // Twelve tracks, eleven of one unit and one of thirteen, under one panel that ends at the eleventh line and one
    // that fills the last track. Three units on, no line is within one unit: a thirteenth track would be needed.
    const ids = [...FILL_IDS, ...STRIP_IDS].slice(0, 12)
    const twelve = valid({
      v: 1,
      id: 'w',
      name: 'w',
      frame: 'ft',
      layouts: {
        lg: {
          cols: 12,
          colWeights: [...Array.from({ length: 11 }, () => 1 / 3), 13 / 3],
          cells: [...ids.map((widget, x) => ({ x, y: 0, items: [{ widget }] })), { x: 0, y: 1, w: 11, items: [{ widget: 'callRoster' }] }, { x: 11, y: 1, items: [{ widget: 'bandActivity' }] }],
        },
      },
    })
    expect(columnUnits(twelve.layouts.lg!)).toEqual([1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 13])
    expect(reason(edge(twelve, 'callRoster', 'right', 3))).toBe('tracks')
  })

  it('applies to the size on screen and to nothing else', () => {
    const b0 = board()
    const b1 = ok(edge(b0, 'callRoster', 'right', 1))
    expect(b1.layouts.xs).toEqual(b0.layouts.xs)
    expect(b1.head).toEqual(b0.head)
  })
})

describe('resizeEdge: a panel’s own top or bottom edge', () => {
  it('a feed over a feed in one stack trade in twelfths of what the two share; a strip is its own height', () => {
    const b0 = valid({ v: 1, id: 'v', name: 'v', frame: 'ft', layouts: { lg: { cols: 1, cells: [{ x: 0, y: 0, items: [{ widget: F1 }, { widget: S1 }, { widget: F2 }] }] } } })
    const b1 = ok(resizeEdge(b0, F1, 'bottom', 2, ctx, 'lg'))
    expect(b1.layouts.lg!.cells[0].items.map((i) => i.weight ?? 1)).toEqual([Number(((2 * 8) / 12).toFixed(4)), 1, Number(((2 * 4) / 12).toFixed(4))])
    // The feed below's top edge is the same boundary (the strip between them has no share).
    expect(ok(resizeEdge(b0, F2, 'top', 2, ctx, 'lg')).layouts.lg).toEqual(b1.layouts.lg)
    expect(reason(resizeEdge(b0, S1, 'bottom', 1, ctx, 'lg'))).toBe('rigid')
    expect(reason(resizeEdge(b0, S1, 'top', 1, ctx, 'lg'))).toBe('rigid')
    // Nothing above the first feed, nothing below the last.
    expect(reason(resizeEdge(b0, F1, 'top', 1, ctx, 'lg'))).toBe('limit')
    expect(reason(resizeEdge(b0, F2, 'bottom', 1, ctx, 'lg'))).toBe('limit')
  })

  it('the last feed of a cell trades with the row under it, the first with the row over it', () => {
    const b0 = board()
    const b1 = ok(resizeEdge(b0, F2, 'bottom', 1, ctx, 'lg'))
    expect(b1.layouts.lg!.rowWeights).toEqual([Number(((2 * 7) / 12).toFixed(4)), Number(((2 * 5) / 12).toFixed(4))])
    expect(ok(resizeEdge(b0, F3, 'top', 1, ctx, 'lg')).layouts.lg).toEqual(b1.layouts.lg)
  })

  it('the neighbour at the end of its share gives way to the next feed beyond it', () => {
    const b0 = valid({ v: 1, id: 'g', name: 'g', frame: 'ft', layouts: { lg: { cols: 1, cells: [{ x: 0, y: 0, items: [{ widget: F1 }, { widget: F2 }, { widget: F3 }] }] } } })
    // Five twelfths from the feed below is all it has to give; the sixth comes from the one beyond it.
    const b5 = ok(resizeEdge(b0, F1, 'bottom', 5, ctx, 'lg'))
    expect(b5.layouts.lg!.cells[0].items[2].weight ?? 1).toBe(1)
    const b6 = ok(resizeEdge(b0, F1, 'bottom', 6, ctx, 'lg'))
    const [a, b, c] = b6.layouts.lg!.cells[0].items.map((i) => i.weight ?? 1)
    expect(b).toBe(b5.layouts.lg!.cells[0].items[1].weight)
    expect(a).toBeGreaterThan(b5.layouts.lg!.cells[0].items[0].weight!)
    expect(c).toBeLessThan(1)
    expect(a + b + c).toBeCloseTo(3, 3)
  })
})

describe('resizePanel: a corner, and the Size dialog', () => {
  it('both axes in one step; a refusal on one axis refuses the step', () => {
    const b0 = quad()
    const b1 = ok(resizePanel(b0, F1, { right: 2, bottom: 1 }, ctx, 'lg'))
    expect(spans(b1.layouts.lg)[0]).toBe(`${F1} 0..14`)
    expect(b1.layouts.lg!.rowWeights).toEqual([Number(((2 * 7) / 12).toFixed(4)), Number(((2 * 5) / 12).toFixed(4))])
    expect(reason(resizePanel(b0, F1, { right: 2, top: 1 }, ctx, 'lg'))).toBe('limit')
    expect(reason(resizePanel(b0, F1, {}, ctx, 'lg'))).toBe('unchanged')
  })

  it('panelSize: a panel’s width in guide units, and which of its edges can move', () => {
    const b0 = board()
    expect(panelSize(b0, 'callRoster', ctx, 'lg')).toMatchObject({ units: 9, of: GUIDE_UNITS, left: false, right: true, strip: false })
    expect(panelSize(b0, F2, ctx, 'lg')).toMatchObject({ units: 6, left: true, right: false, top: false, bottom: true })
    expect(panelSize(b0, S1, ctx, 'lg')).toMatchObject({ units: 9, strip: true, top: false, bottom: false })
    expect(panelSize(b0, 'nope', ctx, 'lg')).toBeNull()
  })
})

describe('arrangeForSize: what a narrow window shows becomes that size’s own arrangement', () => {
  const wide = () => valid({ v: 1, id: 'a', name: 'a', frame: 'ft', layouts: { xl: { cols: 3, cells: [{ x: 0, y: 0, items: [{ widget: F1 }] }, { x: 1, y: 0, items: [{ widget: F2 }] }, { x: 2, y: 0, items: [{ widget: F3 }] }] } } })

  it('stores the merged arrangement at the size on screen; the window then draws its own tracks, and the wide arrangement is as it was', () => {
    const b0 = wide()
    const canvas = { widthPx: 520, fontPx: 13 }
    const shown = resolveLayout(b0.layouts, { tier: null, width: canvas.widthPx, fontPx: canvas.fontPx }, SIZING)
    expect(shown.reflowed).toBe(true)
    const tier = classifyViewport(canvas.widthPx)
    const b1 = ok(arrangeForSize(b0, { ...ctx, canvas }, tier))
    expect(b1.layouts[tier]).toEqual(shown.layout)
    expect(b1.layouts.xl).toEqual(b0.layouts.xl)
    expect(resolveLayout(b1.layouts, { tier: null, width: canvas.widthPx, fontPx: canvas.fontPx }, SIZING).reflowed).toBe(false)
    // Then an edge moves on what is shown.
    expect(arrangementAt(b1, 'canvas', tier)).toEqual(shown.layout)
  })

  it('changes nothing where the window already draws the arrangement’s own tracks, or no window is in hand', () => {
    expect(reason(arrangeForSize(wide(), { ...ctx, canvas: { widthPx: 2600, fontPx: 13 } }, 'xl'))).toBe('unchanged')
    expect(reason(arrangeForSize(wide(), ctx, 'xl'))).toBe('missing')
  })
})

describe('every factory board, every arrangement, every panel (generated)', () => {
  const tiersOf = (b: Board, region: 'head' | 'canvas') => BOARD_TIERS.filter((t) => (region === 'head' ? b.head : b.layouts)?.[t])
  const cases = HOME_IDS.flatMap((home) => [...new Set([...factoryBoardsFor(home, 'full'), ...factoryBoardsFor(home, 'simple')])].map((b) => [home, b] as const))

  it('there are factory boards to sweep', () => {
    expect(cases.length).toBeGreaterThan(8)
  })

  // Thousands of engine edits, each through the gate: 3.6 s on an idle box, 5.8 s on a CI runner, past the 5 s
  // default. The bound is for a sweep that has stopped, not for one that is working.
  it('swap and edge resize: every answer passes the gate, round-trips, leaves no slot uncovered that was covered, and touches one size', () => {
    let swaps = 0
    let edges = 0
    for (const [home, factory] of cases) {
      const c: EditContext = { catalog: WIDGET_CATALOG, home, factoryIds: factoryIdsOf }
      for (const region of ['canvas', 'head'] as const) {
        for (const tier of tiersOf(factory, region)) {
          const layout = arrangementAt(factory, region, tier)!
          const keys = layout.cells.flatMap((cell) => cell.items.map((i) => i.key))
          const check = (res: EditResult, what: string, tiled: boolean) => {
            if (!res.ok) return false
            const b = ok(res, c)
            for (const r of ['canvas', 'head'] as const) for (const t of BOARD_TIERS) if (r !== region || t !== tier) expect((r === 'head' ? b.head : b.layouts)?.[t], `${factory.id} ${what} changed ${r} at ${t}`).toEqual((r === 'head' ? factory.head : factory.layouts)?.[t])
            const after = arrangementAt(b, region, tier)!
            expect(after.cols, `${factory.id} ${what}`).toBeLessThanOrEqual(MAX_COLS)
            if (tiled) expect(uncovered(after), `${factory.id} ${tier} ${what}: a slot left uncovered`).toBeLessThanOrEqual(uncovered(layout))
            // A cell of strips is one row tall, and in the canvas a feed's cell never ends above room it could take.
            const sizing = sizingOf(WIDGET_CATALOG)
            const taken = (x: number, y: number) => after.cells.some((cell) => x >= cell.x && x < cell.x + cell.w && y >= cell.y && y < cell.y + cell.h)
            for (const cell of after.cells) {
              if (cellRole(cell, sizing) === 'content') expect(cell.h, `${factory.id} ${what}`).toBe(1)
              else if (region === 'canvas' && cell.y + cell.h < rowCount(after)) expect(Array.from({ length: cell.w }, (_, i) => cell.x + i).every((x) => !taken(x, cell.y + cell.h)), `${factory.id} ${tier} ${what}: room under ${cell.items[0].key}`).toBe(false)
            }
            // Every panel is still on the board at this size.
            expect(after.cells.flatMap((cell) => cell.items.map((i) => i.key)).sort(), `${factory.id} ${what}`).toEqual([...keys].sort())
            return true
          }
          for (const key of keys) {
            for (const anchor of keys) if (check(moveWidget(factory, key, { to: 'swap', anchor }, c, tier, region), `swap ${key}/${anchor}`, false)) swaps++
            for (const e of ['left', 'right', 'top', 'bottom'] as const) for (const n of [-3, -1, 1, 3]) for (const line of [false, true]) if (check(resizeEdge(factory, key, e, n, c, tier, region, line), `${e} ${n} of ${key}`, true)) edges++
          }
        }
      }
    }
    expect(swaps).toBeGreaterThan(100)
    expect(edges).toBeGreaterThan(100)
  }, 30_000)
})

describe('arrange for this size over the factory boards (generated)', () => {
  it('at every width a factory board is drawn merged, storing what is shown gives a board that draws its own tracks there', () => {
    let n = 0
    for (const home of HOME_IDS) {
      for (const factory of factoryBoardsFor(home, 'full')) {
        const c: EditContext = { catalog: WIDGET_CATALOG, home, factoryIds: factoryIdsOf }
        const sizing = sizingOf(WIDGET_CATALOG)
        // (The factory boards are drawn for every size at the stock text size: it is a larger text, or a canvas
        // narrower than its window, that makes them merge.)
        for (const fontPx of [13, 22, 30]) {
          for (const widthPx of [360, 520, 700, 900, 1200, 1500, 1900]) {
            const canvas = { widthPx, fontPx }
            const shown = resolveLayout(factory.layouts, { tier: null, width: widthPx, fontPx }, sizing)
            const res = arrangeForSize(factory, { ...c, canvas }, shown.tier as BoardTier)
            if (!shown.reflowed) {
              expect(reason(res), `${factory.id} at ${widthPx}`).toBe('unchanged')
              continue
            }
            if (!res.ok) continue
            const b = ok(res, c)
            expect(resolveLayout(b.layouts, { tier: null, width: widthPx, fontPx }, sizing).reflowed, `${factory.id} at ${widthPx}/${fontPx}`).toBe(false)
            // Every other size is as it was.
            for (const t of BOARD_TIERS) if (t !== shown.tier) expect(b.layouts[t]).toEqual(factory.layouts[t])
            n++
          }
        }
      }
    }
    expect(n).toBeGreaterThan(0)
  })
})

describe('any sequence of swaps and edge drags among the other edits leaves a valid board (generated)', () => {
  it('holds over seeded sequences, with and without a window in hand, and a drag never squeezes a panel that fitted', () => {
    let seed = 20261201
    const next = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      return seed / 4294967296
    }
    const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(next() * xs.length)]
    for (const canvas of [undefined, { widthPx: 1300, fontPx: 13 }, { widthPx: 900, fontPx: 14 }]) {
      const c: EditContext = { ...ctx, canvas }
      let b = board()
      const kinds: Record<string, number> = {}
      for (let i = 0; i < 500; i++) {
        const tier = pick(['xs', 'lg'] as const)
        const keys = arrangementAt(b, 'canvas', tier)!.cells.flatMap((cell) => cell.items.map((it) => it.key))
        const [key, anchor] = [pick(keys), pick(keys)]
        const r = next()
        const [kind, res]: [string, EditResult] =
          r < 0.25
            ? ['swap', moveWidget(b, key, { to: 'swap', anchor }, c, tier)]
            : r < 0.4
              ? ['split', moveWidget(b, key, { to: 'split', anchor, side: pick(['left', 'right'] as const) }, c, tier)]
              : r < 0.5
                ? ['stack', moveWidget(b, key, { to: 'stack', anchor, where: 'after' }, c, tier)]
                : r < 0.9
                  ? ['edge', resizeEdge(b, key, pick(['left', 'right', 'top', 'bottom'] as const), pick([-4, -2, -1, 1, 2, 4]), c, tier, 'canvas', next() < 0.3)]
                  : ['corner', resizePanel(b, key, { right: pick([-1, 1]), bottom: pick([-1, 1]) }, c, tier)]
        if (!res.ok) continue
        const before = b
        b = ok(res, c)
        kinds[kind] = (kinds[kind] ?? 0) + 1
        const [was, now] = [before.layouts[tier]!, b.layouts[tier]!]
        // (A strip moved beside a taller cell can leave a slot under it that nothing can take; an edge never does.)
        if (kind === 'edge' || kind === 'corner') expect(uncovered(now), `${kind} left a slot uncovered`).toBeLessThanOrEqual(uncovered(was))
        expect(columnUnits(now).reduce((x, y) => x + y, 0)).toBe(GUIDE_UNITS)
        if (canvas && layoutFits(was, canvas.widthPx, canvas.fontPx, SIZING)) expect(layoutFits(now, canvas.widthPx, canvas.fontPx, SIZING), `${kind} at ${tier} squeezed a panel`).toBe(true)
        for (const t of BOARD_TIERS.filter((t) => t !== tier)) expect(b.layouts[t]).toEqual(before.layouts[t])
      }
      for (const k of ['swap', 'edge']) expect(kinds[k] ?? 0, `no ${k} succeeded`).toBeGreaterThan(5)
    }
  })
})
