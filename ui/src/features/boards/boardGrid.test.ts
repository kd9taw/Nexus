import { describe, it, expect } from 'vitest'
import { OPERATE_ARRANGE } from '../panelState'
import { placedColumns } from '../panelPlace'
import {
  BOARD_GAP_PX,
  CELL_MIN_EM,
  MAX_COLS,
  MAX_ITEMS,
  MAX_SPAN,
  TRACK_WEIGHT_MAX,
  TRACK_WEIGHT_MIN,
  cellKey,
  cellRole,
  cellStyle,
  columnsWithNoFeed,
  gridStyle,
  itemPaneRole,
  layoutFits,
  layoutForTier,
  layoutFromColumns,
  layoutItems,
  normalizeLayout,
  reflowLayout,
  resolveLayout,
  rowCount,
  rowKinds,
  trackWidthsPx,
  type BoardLayout,
  type SizingOf,
} from './boardGrid'
import { sizingOf } from './boardSchema'
import { CATALOG, FILL_IDS, STRIP_IDS, cell, rng } from './boards.testkit'

// THE SNAP-GRID ENGINE, computed. Nothing here reads CSS or renders: the engine is arithmetic, and
// these are its rules, plus generated layouts for the ones that must hold for EVERY layout.

const sizing = sizingOf(CATALOG)
const [F1, F2, F3, F4] = FILL_IDS
const [S1, S2, S3] = STRIP_IDS
const keys = (l: BoardLayout) => l.cells.map(cellKey)
const at = (l: BoardLayout, key: string) => l.cells.find((c) => cellKey(c) === key)!

/** What every valid layout satisfies. */
function expectValid(layout: BoardLayout, size: SizingOf = sizing) {
  expect(layout.cols).toBeGreaterThanOrEqual(1)
  expect(layout.cols).toBeLessThanOrEqual(MAX_COLS)
  const rows = rowCount(layout)
  const grid: string[][] = Array.from({ length: rows }, () => Array.from({ length: layout.cols }, () => ''))
  for (const c of layout.cells) {
    expect(c.items.length, 'no cell is empty').toBeGreaterThan(0)
    expect(Number.isInteger(c.x) && Number.isInteger(c.y) && Number.isInteger(c.w) && Number.isInteger(c.h)).toBe(true)
    expect(c.x).toBeGreaterThanOrEqual(0)
    expect(c.w).toBeGreaterThanOrEqual(1)
    expect(c.x + c.w).toBeLessThanOrEqual(layout.cols)
    expect(c.h).toBeGreaterThanOrEqual(1)
    expect(c.h).toBeLessThanOrEqual(MAX_SPAN)
    if (cellRole(c, size) === 'content') expect(c.h, `${cellKey(c)} is a cell of strips: one row`).toBe(1)
    for (const i of c.items) if (i.weight != null) expect(i.weight >= TRACK_WEIGHT_MIN && i.weight <= TRACK_WEIGHT_MAX && size(i.widget).role === 'fill').toBe(true)
    for (let y = c.y; y < c.y + c.h; y++)
      for (let x = c.x; x < c.x + c.w; x++) {
        expect(grid[y][x], `${cellKey(c)} overlaps ${grid[y][x]} at ${x},${y}`).toBe('')
        grid[y][x] = cellKey(c)
      }
  }
  const items = layoutItems(layout)
  expect(items.length).toBeLessThanOrEqual(MAX_ITEMS)
  expect(new Set(items.map((i) => i.key)).size, 'item keys are unique').toBe(items.length)
  if (layout.cells.length > 0) {
    for (let x = 0; x < layout.cols; x++) expect(grid.some((r) => r[x] !== ''), `column ${x} is empty`).toBe(true)
    for (let y = 0; y < rows; y++) expect(grid[y].some((k) => k !== ''), `row ${y} is empty`).toBe(true)
  }
  for (const w of [...(layout.colWeights ?? []), ...(layout.rowWeights ?? [])]) {
    expect(w).toBeGreaterThanOrEqual(TRACK_WEIGHT_MIN)
    expect(w).toBeLessThanOrEqual(TRACK_WEIGHT_MAX)
  }
  const sorted = [...layout.cells].sort((a, b) => a.y - b.y || a.x - b.x)
  expect(keys(layout)).toEqual(sorted.map(cellKey))
}

/** A random layout over the catalogue's ids, in stacks of one to four: sizes far outside any grid,
 *  overlaps, holes, wild weights. */
function randomLayout(next: () => number): BoardLayout {
  const ids = [...CATALOG.ids].sort(() => next() - 0.5).slice(0, 1 + Math.floor(next() * 18))
  const wild = () => Math.round((next() - 0.3) * 40)
  const cells = []
  while (ids.length > 0) {
    const stack = ids.splice(0, 1 + Math.floor(next() * 4))
    cells.push({ x: wild(), y: wild(), w: wild(), h: wild(), items: stack.map((widget) => (next() < 0.3 ? { key: widget, widget, weight: (next() - 0.2) * 20 } : { key: widget, widget })) })
  }
  return {
    cols: Math.round(next() * 16) - 1,
    cells,
    colWeights: next() < 0.5 ? Array.from({ length: 6 }, () => (next() - 0.2) * 20) : undefined,
    rowWeights: next() < 0.5 ? Array.from({ length: 6 }, () => (next() - 0.2) * 20) : undefined,
  }
}

describe('normalizeLayout: any cells in, a valid layout out', () => {
  it('pulls a cell back inside the grid: negative places, sizes wider than the board', () => {
    const out = normalizeLayout({ cols: 3, cells: [cell(F1, -5, -9, 99, 2), cell(F2, 7, 0, -3, 0)] }, sizing)
    expectValid(out)
    expect(at(out, F1)).toMatchObject({ x: 0, y: 0, w: 3, h: 2 })
    // (One row tall as asked; it takes the whole row it stands alone in: a hole is healed.)
    expect(at(out, F2)).toMatchObject({ w: 3, h: 1 })
  })

  it('clamps the column count and a cell’s span, and keeps no more widgets than the cap, over all its stacks', () => {
    const many = Array.from({ length: 30 }, (_, i) => ({ x: i % 40, y: i, w: 1, h: 9999, items: Array.from({ length: 3 }, (_, j) => ({ key: `k${i}-${j}`, widget: F1 })) }))
    const out = normalizeLayout({ cols: 5000, cells: many }, sizing)
    expectValid(out)
    expect(out.cols).toBeLessThanOrEqual(MAX_COLS)
    expect(layoutItems(out).length).toBe(MAX_ITEMS)
    expect(Math.max(...out.cells.map((c) => c.h))).toBe(MAX_SPAN)
  })

  it('a cell with nothing in it is no cell', () => {
    const out = normalizeLayout({ cols: 2, cells: [{ x: 0, y: 0, w: 1, h: 1, items: [] }, cell(F1, 1, 0)] }, sizing)
    expect(out).toEqual({ cols: 1, cells: [cell(F1, 0, 0)] })
  })

  it('a cell of strips is one row tall whatever was stored; a stack with a feed in it keeps its span', () => {
    const out = normalizeLayout({ cols: 2, cells: [cell([S1, S2], 0, 0, 1, 6), cell([S3, F1], 1, 0, 1, 6)] }, sizing)
    expect(at(out, S1).h).toBe(1)
    expect(at(out, S3).h).toBe(6)
  })

  it('a stack keeps its order, and a feed’s weight is clamped; a strip’s weight is dropped', () => {
    const stack = { x: 0, y: 0, w: 1, h: 1, items: [{ key: S1, widget: S1, weight: 3 }, { key: F1, widget: F1, weight: 1e9 }, { key: F2, widget: F2, weight: 1 }, { key: F3, widget: F3, weight: Number.NaN }] }
    const out = normalizeLayout({ cols: 1, cells: [stack] }, sizing)
    expect(out.cells[0].items).toEqual([{ key: S1, widget: S1 }, { key: F1, widget: F1, weight: TRACK_WEIGHT_MAX }, { key: F2, widget: F2 }, { key: F3, widget: F3 }])
  })

  it('two cells on the same tracks do not overlap: the later one stands under the earlier', () => {
    const out = normalizeLayout({ cols: 2, cells: [cell(F1, 0, 0, 2, 2), cell(F2, 1, 1, 1, 1)] }, sizing)
    expectValid(out)
    // Under the earlier one, and across the row it stands alone in (a hole is healed).
    expect(at(out, F2)).toMatchObject({ x: 0, y: 2, w: 2 })
  })

  it('leaves no hole: a cell rises until something stops it, and an unused column goes', () => {
    const out = normalizeLayout({ cols: 6, cells: [cell(F1, 1, 7), cell(F2, 4, 30)] }, sizing)
    expectValid(out)
    expect(out.cols).toBe(2)
    expect(out.cells.map((c) => [c.x, c.y])).toEqual([[0, 0], [1, 0]])
  })

  it('keeps a column’s weight with its column when another column is dropped', () => {
    const out = normalizeLayout({ cols: 3, cells: [cell(F1, 0, 0), cell(F2, 2, 0)], colWeights: [2, 5, 0.5] }, sizing)
    expect(out.colWeights).toEqual([2, 0.5])
  })

  it('a weight no writer could have produced is the stock 1, and one out of range is clamped', () => {
    const out = normalizeLayout({ cols: 3, cells: [cell(F1, 0, 0), cell(F2, 1, 0), cell(F3, 2, 0)], colWeights: [1e-9, 1e9, Number.NaN] }, sizing)
    expect(out.colWeights).toEqual([TRACK_WEIGHT_MIN, TRACK_WEIGHT_MAX, 1])
    const stock = normalizeLayout({ cols: 1, cells: [cell(F1, 0, 0)], colWeights: [1], rowWeights: [-4] }, sizing)
    expect(stock.colWeights).toBeUndefined()
    expect(stock.rowWeights).toBeUndefined()
  })

  it('500 generated layouts: every one comes out valid, and normalising again changes nothing', () => {
    for (let seed = 1; seed <= 500; seed++) {
      const out = normalizeLayout(randomLayout(rng(seed)), sizing)
      expectValid(out)
      expect(normalizeLayout(out, sizing), `seed ${seed}`).toEqual(out)
      expect(normalizeLayout(JSON.parse(JSON.stringify(out)), sizing), `seed ${seed} through JSON`).toEqual(out)
    }
  })

  it('the validity check bites: an overlap is caught (control)', () => {
    expect(() => expectValid({ cols: 1, cells: [cell(F1, 0, 0), cell(F2, 0, 0)] })).toThrow()
  })
})

describe('a cell is a stack: its role across the grid, and each widget’s role in it', () => {
  it('a cell is content height only if every widget in it is a strip', () => {
    expect(cellRole(cell([S1, S2], 0, 0), sizing)).toBe('content')
    expect(cellRole(cell([S1, F1], 0, 0), sizing)).toBe('fill')
    expect(cellRole(cell(F1, 0, 0), sizing)).toBe('fill')
  })

  it('in a stack with a feed, a strip is its own height and the feeds share the rest by weight over their own floors', () => {
    const stack = { x: 0, y: 0, w: 1, h: 1, items: [{ key: S1, widget: S1 }, { key: F1, widget: F1, weight: 3 }, { key: 'rxfreq', widget: 'rxfreq' }] }
    const [strip, feed, rx] = resolveLayout({ lg: { cols: 1, cells: [stack] } }, { tier: 'lg', width: null, fontPx: 14 }, sizing).cells[0].items
    expect(strip).toMatchObject({ role: 'content', stretch: false, floor: null })
    expect(itemPaneRole(strip)).toEqual({ fit: 'content' })
    expect(feed).toMatchObject({ role: 'fill', weight: 3, floor: 'var(--board-row-min, 0px)' })
    expect(itemPaneRole(feed)).toEqual({ weight: 3 })
    expect(rx).toMatchObject({ role: 'fill', weight: 1, floor: '8em' })
  })

  it('a feed that names a floor knob floors at the larger of its own minimum and the knob', () => {
    const knobbed: typeof sizing = (w) => (w === 'rxfreq' ? { ...sizing(w), minHeightKnob: '--some-floor' } : sizing(w))
    const stack = { x: 0, y: 0, w: 1, h: 1, items: [{ key: F1, widget: F1 }, { key: 'rxfreq', widget: 'rxfreq' }] }
    const [feed, rx] = resolveLayout({ lg: { cols: 1, cells: [stack] } }, { tier: 'lg', width: null, fontPx: 14 }, knobbed).cells[0].items
    expect(rx.floor).toBe('max(8em, var(--some-floor, 0px))')
    expect(feed.floor).toBe('var(--board-row-min, 0px)')
  })

  it('in a cell of strips the LAST strip takes the cell’s spare height, so a strip beside a taller one leaves no blank', () => {
    const out = resolveLayout({ lg: { cols: 2, cells: [cell([S1, S2], 0, 0), cell(S3, 1, 0)] } }, { tier: 'lg', width: null, fontPx: 14 }, sizing)
    expect(out.cells[0].items.map((i) => i.stretch)).toEqual([false, true])
    expect(out.cells[1].items.map((i) => i.stretch)).toEqual([true])
    expect(itemPaneRole(out.cells[1].items[0])).toEqual({ fit: 'content', stretch: true })
  })
})

describe('rowKinds: the two sizing roles decide the row tracks', () => {
  it('a row that holds a cell of strips is content height; every other row shares the surplus', () => {
    const layout = normalizeLayout({ cols: 2, cells: [cell(S1, 0, 0), cell(F1, 0, 1), cell(F2, 1, 0, 1, 2)] }, sizing)
    const { kinds, rigid } = rowKinds(layout, sizing)
    expect(kinds).toEqual(['auto', 'fr'])
    expect([...rigid]).toEqual([S1])
  })

  it('columns of stacks are one sharing row: a strip in one column owes nothing to the column beside it', () => {
    const layout = normalizeLayout({ cols: 3, cells: [cell([S1, F1], 0, 0), cell([F2, S2, S3], 1, 0), cell(F3, 2, 0)] }, sizing)
    const { kinds, rigid } = rowKinds(layout, sizing)
    expect(kinds).toEqual(['fr'])
    expect(rigid.size).toBe(0)
  })

  it('a feed beside a cell of strips in a single row still gets a sharing row, and the strips are then bounded by it', () => {
    const layout = normalizeLayout({ cols: 2, cells: [cell(S1, 0, 0), cell(F1, 1, 0)] }, sizing)
    const { kinds, rigid } = rowKinds(layout, sizing)
    expect(kinds).toEqual(['fr'])
    expect(rigid.size, 'the cell of strips is not rigid: it scrolls').toBe(0)
  })

  it('a feed whose every row holds a cell of strips shares in its LAST row only', () => {
    const layout = normalizeLayout({ cols: 2, cells: [cell(S1, 0, 0), cell(S2, 0, 1), cell(F1, 1, 0, 1, 2)] }, sizing)
    const { kinds, rigid } = rowKinds(layout, sizing)
    expect(kinds).toEqual(['auto', 'fr'])
    expect([...rigid]).toEqual([S1])
  })

  it('a board of strips has no sharing row: nothing grows, which the no-feed check reports', () => {
    const layout = normalizeLayout({ cols: 2, cells: [cell(S1, 0, 0), cell(S2, 1, 0), cell(S3, 0, 1)] }, sizing)
    expect(rowKinds(layout, sizing).kinds).toEqual(['auto', 'auto'])
    expect(columnsWithNoFeed(layout, sizing)).toEqual([0, 1])
  })

  it('500 generated layouts: every cell with a feed reaches a sharing row, and a rigid cell is always a cell of strips in a content row', () => {
    for (let seed = 1; seed <= 500; seed++) {
      const layout = normalizeLayout(randomLayout(rng(seed)), sizing)
      const { kinds, rigid } = rowKinds(layout, sizing)
      expect(kinds.length).toBe(rowCount(layout))
      for (const c of layout.cells) {
        const own = kinds.slice(c.y, c.y + c.h)
        if (cellRole(c, sizing) === 'fill') expect(own, `seed ${seed}: ${cellKey(c)}`).toContain('fr')
        expect(rigid.has(cellKey(c))).toBe(cellRole(c, sizing) === 'content' && kinds[c.y] === 'auto')
      }
    }
  })
})

describe('columnsWithNoFeed: every column needs something that takes the surplus', () => {
  it('none where each column holds a feed and every slot is covered', () => {
    expect(columnsWithNoFeed(normalizeLayout({ cols: 3, cells: [cell([S1, F1], 0, 0), cell(F2, 1, 0), cell([S2, S3, F3], 2, 0)] }, sizing), sizing)).toEqual([])
    expect(columnsWithNoFeed(normalizeLayout({ cols: 2, cells: [cell(F1, 0, 0, 2), cell(S1, 0, 1), cell(S2, 1, 1)] }, sizing), sizing), 'a feed that spans a column counts for it').toEqual([])
  })

  it('a column whose cells are all strips is named, wherever the strips stand in it', () => {
    expect(columnsWithNoFeed(normalizeLayout({ cols: 2, cells: [cell([S1, S2], 0, 0), cell(F1, 1, 0)] }, sizing), sizing)).toEqual([0])
    // A feed FOLLOWED by a strip is fine: the feed takes the surplus wherever it stands.
    expect(columnsWithNoFeed(normalizeLayout({ cols: 2, cells: [cell([F1, S1], 0, 0), cell(F2, 1, 0)] }, sizing), sizing)).toEqual([])
  })

  it('a column with a slot no cell covers is named', () => {
    // A slot nothing can take: under a strip (one row tall), beside a feed two rows tall.
    const layout = normalizeLayout({ cols: 2, cells: [cell(F1, 0, 0, 1, 2), cell(S1, 1, 0, 1, 1)] }, sizing)
    expect(columnsWithNoFeed(layout, sizing)).toEqual([1])
    // Where a feed stands over the slot, the feed takes it and no column is named.
    expect(columnsWithNoFeed(normalizeLayout({ cols: 2, cells: [cell(F1, 0, 0, 1, 2), cell(F2, 1, 0, 1, 1)] }, sizing), sizing)).toEqual([])
  })
})

describe('reflowLayout: the same board on fewer column tracks, merged from the right', () => {
  // Three columns of stacks: [S1, F1] | [F2, F3] | [F4].
  const three = normalizeLayout({ cols: 3, cells: [cell([S1, F1], 0, 0), cell([F2, F3], 1, 0), cell(F4, 2, 0)], colWeights: [1.6, 1, 0.6] }, sizing)

  it('at two tracks the LEADING column keeps a track to itself and the two side columns share one', () => {
    const two = reflowLayout(three, 2, sizing)
    expectValid(two)
    expect(two.cells.filter((c) => c.x === 0).map(cellKey)).toEqual([S1])
    expect(two.cells.filter((c) => c.x === 1).map(cellKey)).toEqual([F2, F4])
  })

  it('which tracks merge, for every count from 6 down: the right-hand ones first', () => {
    const groups = (cols: number, to: number) => {
      const row = normalizeLayout({ cols, cells: Array.from({ length: cols }, (_, x) => ({ x, y: 0, w: 1, h: 1, items: [{ key: `k${x}`, widget: F1 }] })) }, sizing)
      const out = reflowLayout(row, to, sizing)
      return Array.from({ length: out.cols }, (_, t) => out.cells.filter((c) => c.x === t).map((c) => Number(cellKey(c).slice(1))))
    }
    expect(groups(3, 2)).toEqual([[0], [1, 2]])
    expect(groups(4, 3)).toEqual([[0], [1], [2, 3]])
    expect(groups(4, 2)).toEqual([[0, 1], [2, 3]])
    expect(groups(5, 2)).toEqual([[0, 1], [2, 3, 4]])
    expect(groups(6, 4)).toEqual([[0], [1, 2], [3], [4, 5]])
    expect(groups(3, 1)).toEqual([[0, 1, 2]])
  })

  it('a merge leaves no hole: the last cell of a track left shorter than its neighbours grows down to the foot', () => {
    const two = reflowLayout(three, 2, sizing)
    expect(two.cells.map((c) => [cellKey(c), c.x, c.y, c.h])).toEqual([[S1, 0, 0, 2], [F2, 1, 0, 1], [F4, 1, 1, 1]])
    expect(columnsWithNoFeed(two, sizing)).toEqual([])
    // A cell of strips cannot use the rows, so it is left one row tall; the feed beside the slot under it takes it.
    const strips = normalizeLayout({ cols: 3, cells: [cell([S1, S2], 0, 0), cell(F1, 1, 0), cell(F2, 2, 0)] }, sizing)
    const merged = reflowLayout(strips, 2, sizing)
    expect(at(merged, S1).h).toBe(1)
    expect(at(merged, F2)).toMatchObject({ x: 0, y: 1, w: 2 })
    expect(columnsWithNoFeed(merged, sizing)).toEqual([])
  })

  it('300 generated layouts with a feed in every column and no hole: merged to any count, they still have none', () => {
    let checked = 0
    for (let seed = 1; seed <= 300; seed++) {
      const next = rng(seed)
      const n = 2 + Math.floor(next() * 5)
      const layout = normalizeLayout({ cols: n, cells: Array.from({ length: n }, (_, x) => ({ x, y: 0, w: 1, h: 1, items: [{ key: `s${x}`, widget: S1 }, { key: `f${x}`, widget: F1 }].slice(next() < 0.5 ? 1 : 0) })) }, sizing)
      for (let to = n - 1; to >= 1; to--) {
        expect(columnsWithNoFeed(reflowLayout(layout, to, sizing), sizing), `seed ${seed}: ${n} on ${to}`).toEqual([])
        checked++
      }
    }
    expect(checked).toBeGreaterThan(500)
  }, 30_000)

  it('at one track the columns stack left to right, each stack whole', () => {
    const one = reflowLayout(three, 1, sizing)
    expectValid(one)
    expect(one.cols).toBe(1)
    expect(one.cells.map((c) => c.items.map((i) => i.key))).toEqual([[S1, F1], [F2, F3], [F4]])
  })

  it('a merged track keeps the mean of the weights it was made of', () => {
    const two = reflowLayout(three, 2, sizing)
    expect(two.colWeights![0]).toBeCloseTo(1.6)
    expect(two.colWeights![1]).toBeCloseTo(0.8)
  })

  it('a cell that spanned the whole board keeps its place between what stood above and below it', () => {
    const banded = normalizeLayout({ cols: 2, cells: [cell(F1, 0, 0), cell(F2, 1, 0), cell(S1, 0, 1, 2, 1), cell(F3, 0, 2), cell(F4, 1, 2)] }, sizing)
    expect(keys(reflowLayout(banded, 1, sizing))).toEqual([F1, F2, S1, F3, F4])
  })

  it('the same count is the same layout, and a larger count is never invented', () => {
    expect(reflowLayout(three, 3, sizing)).toBe(three)
    expect(reflowLayout(three, 9, sizing)).toBe(three)
  })

  it('300 generated layouts at every narrower count: valid, and every stack exactly as it was', () => {
    const stacks = (l: BoardLayout) => l.cells.map((c) => JSON.stringify(c.items)).sort()
    for (let seed = 1; seed <= 300; seed++) {
      const layout = normalizeLayout(randomLayout(rng(seed)), sizing)
      for (let n = layout.cols - 1; n >= 1; n--) {
        const out = reflowLayout(layout, n, sizing)
        expectValid(out)
        expect(out.cols, `seed ${seed} at ${n}`).toBeLessThanOrEqual(n)
        expect(stacks(out), `seed ${seed} at ${n}: cells move, no stack is split or joined`).toEqual(stacks(layout))
      }
    }
  }, 30_000)
})

describe('the fit test lays the tracks out as the browser will: by weight, a track under its floor standing on it', () => {
  const FONT = 14
  const row = (weights: number[]): BoardLayout => normalizeLayout({ cols: 3, cells: [cell(F1, 0, 0), cell(F2, 1, 0), cell(F3, 2, 0)], colWeights: weights }, sizing)

  it('even tracks share the canvas less its gaps', () => {
    expect(trackWidthsPx(row([1, 1, 1]), 1212, FONT, sizing)).toEqual([400, 400, 400])
  })

  it('weights 5 / 1 / 1 on a laptop: the two narrow tracks stand on their floors and the wide one takes the rest', () => {
    // By weight alone the narrow tracks would be 193 px, under the 224 px floor.
    const tracks = trackWidthsPx(row([5, 1, 1]), 1366, FONT, sizing)
    expect(tracks).toEqual([1354 - 2 * 224, 224, 224])
    expect(layoutFits(row([5, 1, 1]), 1366, FONT, sizing), 'so the board fits on three tracks, and is not merged').toBe(true)
    expect(resolveLayout({ xs: row([5, 1, 1]) }, { tier: 'md', width: 1366, fontPx: FONT }, sizing).cols).toBe(3)
  })

  it('the floor yields to the track’s even share, as the template’s does: the tracks never add up to more than the canvas', () => {
    for (const width of [200, 500, 690, 900, 2000]) {
      const tracks = trackWidthsPx(row([5, 1, 1]), width, FONT, sizing)
      expect(tracks.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(Math.max(0, width - 2 * BOARD_GAP_PX) + 0.01)
    }
    expect(layoutFits(row([5, 1, 1]), 600, FONT, sizing)).toBe(false)
  })

  it('a track’s floor is the widest minimum among the one-track cells in it; a cell that spans tracks sets none', () => {
    const layout = normalizeLayout({ cols: 2, cells: [cell(F1, 0, 0, 2), cell('bandActivity', 0, 1), cell(F2, 1, 1)], colWeights: [1, 4] }, sizing)
    // 24em = 336 px for Band Activity's track; by weight it would get 198.8 px of 994.
    expect(trackWidthsPx(layout, 1000, FONT, sizing)).toEqual([336, 994 - 336])
    expect(layoutFits(layout, 1000, FONT, sizing)).toBe(true)
  })

  it('a stack is as wide as its widest widget needs', () => {
    const layout = normalizeLayout({ cols: 2, cells: [cell([S1, 'bandActivity'], 0, 0), cell(F1, 1, 0)] }, sizing)
    expect(layoutFits(layout, 606, FONT, sizing), 'two 300 px tracks: enough for 16em, not for the stack’s 24em').toBe(false)
    expect(layoutFits(layout, 700, FONT, sizing)).toBe(true)
  })
})

describe('resolveLayout: the canvas clamps the layout, and the record is never rewritten', () => {
  // Four tracks, authored on a wide window.
  const wide = normalizeLayout({ cols: 4, cells: [cell(F1, 0, 0), cell(F2, 1, 0), cell(F3, 2, 0), cell(F4, 3, 0)] }, sizing)
  const layouts = { xl: wide }
  const FONT = 14
  const minPx = CELL_MIN_EM * FONT

  it('on a canvas that holds every cell at its useful width, the layout is the one authored', () => {
    const out = resolveLayout(layouts, { tier: 'xl', width: 3400, fontPx: FONT }, sizing)
    expect(out.cols).toBe(4)
    expect(out.reflowed).toBe(false)
  })

  it('on a narrower canvas tracks merge until every cell is at least its useful width', () => {
    // Four tracks need 4 × 224 + 3 gaps = 914 px; 700 holds three, 300 one.
    expect(4 * minPx + 3 * BOARD_GAP_PX).toBe(914)
    const three = resolveLayout(layouts, { tier: 'sm', width: 700, fontPx: FONT }, sizing)
    expect(three.cols).toBe(3)
    expect(three.reflowed).toBe(true)
    const one = resolveLayout(layouts, { tier: 'xs', width: 300, fontPx: FONT }, sizing)
    expect(one.cols).toBe(1)
    expect(one.cells.map((c) => [c.x, c.y])).toEqual([[0, 0], [0, 1], [0, 2], [0, 3]])
  })

  it('a larger text size is a narrower canvas: the same px holds fewer tracks', () => {
    expect(resolveLayout(layouts, { tier: 'md', width: 1000, fontPx: 14 }, sizing).cols).toBe(4)
    expect(resolveLayout(layouts, { tier: 'md', width: 1000, fontPx: 22 }, sizing).cols).toBe(2)
  })

  it('the stored layout is untouched, so the wide window gets the wide layout back', () => {
    const before = JSON.stringify(layouts)
    resolveLayout(layouts, { tier: 'xs', width: 300, fontPx: FONT }, sizing)
    expect(JSON.stringify(layouts)).toBe(before)
    expect(resolveLayout(layouts, { tier: 'xl', width: 3400, fontPx: FONT }, sizing).cols).toBe(4)
  })

  it('200 generated layouts on generated canvases: every cell is at least its useful width or the board is one track, and resolving again changes nothing', () => {
    for (let seed = 1; seed <= 200; seed++) {
      const next = rng(seed)
      const layout = normalizeLayout(randomLayout(next), sizing)
      const win = { tier: 'md' as const, width: 200 + Math.floor(next() * 3400), fontPx: 12 + Math.floor(next() * 12) }
      const once = resolveLayout({ xs: layout }, win, sizing)
      expectValid(once.layout)
      expect(once.cols === 1 || layoutFits(once.layout, win.width, win.fontPx, sizing), `seed ${seed}: ${once.cols} tracks in ${win.width}px`).toBe(true)
      expect(layoutItems(once.layout).map((i) => i.key).sort()).toEqual(layoutItems(layout).map((i) => i.key).sort())
      const again = resolveLayout({ xs: once.layout }, win, sizing)
      expect(again, `seed ${seed}`).toEqual({ ...once, reflowed: false })
    }
  })

  it('an unmeasured canvas merges nothing (the canvas scrolls, so that is safe), and no layout at all is the empty canvas', () => {
    expect(resolveLayout(layouts, { tier: null, width: null, fontPx: 16 }, sizing).cols).toBe(4)
    expect(resolveLayout(layouts, { tier: 'xs', width: 0, fontPx: 16 }, sizing).cols).toBe(4)
    const empty = resolveLayout({}, { tier: 'md', width: 1200, fontPx: 16 }, sizing)
    expect(empty).toMatchObject({ cols: 1, rows: 0, cells: [], rowTemplate: 'none' })
  })
})

describe('the tier is the CANVAS’S width class, not the window’s', () => {
  const narrow = normalizeLayout({ cols: 1, cells: [cell([S1, F1], 0, 0)] }, sizing)
  const wide = normalizeLayout({ cols: 3, cells: [cell(F1, 0, 0), cell(F2, 1, 0), cell(S1, 2, 0)] }, sizing)
  const layouts = { sm: narrow, xl: wide }

  it('a side stage 900 px wide on an ultra-wide window is laid out as a small canvas', () => {
    const out = resolveLayout(layouts, { tier: 'xl', width: 900, fontPx: 14 }, sizing)
    expect(out.tier).toBe('sm')
    expect(out.cols).toBe(1)
    expect(out.reflowed, 'the layout authored for that width, not the wide one merged down').toBe(false)
    expect(out.cells[0].items.map((i) => i.key)).toEqual([S1, F1])
  })

  it('a canvas as wide as the window agrees with the window', () => {
    expect(resolveLayout(layouts, { tier: 'xxl', width: 3400, fontPx: 14 }, sizing)).toMatchObject({ tier: 'xxl', cols: 3 })
  })

  it('before the canvas is measured, the window’s class decides', () => {
    expect(resolveLayout(layouts, { tier: 'xl', width: null, fontPx: 14 }, sizing)).toMatchObject({ tier: 'xl', cols: 3 })
    expect(resolveLayout(layouts, { tier: 'sm', width: null, fontPx: 14 }, sizing)).toMatchObject({ tier: 'sm', cols: 1 })
  })
})

describe('layoutForTier: the tier’s own layout, else the nearest narrower, else the nearest wider', () => {
  const of = (cols: number): BoardLayout => ({ cols, cells: [] })
  it('picks by tier', () => {
    const layouts = { sm: of(1), lg: of(3) }
    expect(layoutForTier(layouts, 'lg')!.cols).toBe(3)
    expect(layoutForTier(layouts, 'xl')!.cols, 'xl has none: the nearest narrower').toBe(3)
    expect(layoutForTier(layouts, 'md')!.cols, 'md has none: the nearest narrower fits as it is').toBe(1)
    expect(layoutForTier(layouts, 'xs')!.cols, 'nothing narrower: the nearest wider, merged down later').toBe(1)
    expect(layoutForTier({ lg: of(3) }, 'xs')!.cols).toBe(3)
    expect(layoutForTier(layouts, null)!.cols, 'no class published: the widest authored').toBe(3)
    expect(layoutForTier({}, 'md')).toBeNull()
  })
})

describe('the track templates and placements a browser is handed', () => {
  const win = { tier: 'lg' as const, width: 1900, fontPx: 14 }
  const layout = normalizeLayout({ cols: 3, cells: [cell(S1, 0, 0), cell(F1, 0, 1), cell(F2, 1, 0, 1, 2), cell(F3, 2, 0, 1, 2)], colWeights: [1.2, 1, 0.5], rowWeights: [1, 3] }, sizing)
  const out = resolveLayout({ xs: layout }, win, sizing)
  const EVEN = 'calc\\(\\(var\\(--board-room, 100%\\) - 2 \\* var\\(--board-gap, 0px\\)\\) \\/ 3\\)'

  it('every column is a grower with a floor that yields to its even share: never a bare fr, never a hard floor', () => {
    const tracks = out.colTemplate.split(/(?<=fr\))\s+/)
    expect(tracks.length).toBe(3)
    for (const t of tracks) expect(t).toMatch(new RegExp(`^minmax\\(min\\(var\\(--board-col-min, 0px\\), ${EVEN}\\), [\\d.]+fr\\)$`))
    expect(out.colTemplate).toContain('1.2fr')
    expect(out.colTemplate).toContain('0.5fr')
  })

  it('a column’s floor is its widgets’ own where a one-track cell in it names one, the sheet’s stock one otherwise', () => {
    const l = normalizeLayout({ cols: 3, cells: [cell('decodes', 0, 0), cell(F1, 1, 0), cell(['decodes2', S1], 2, 0)] }, (w) => (w.startsWith('decodes') ? { role: 'fill', minWidthEm: w === 'decodes' ? 24 : 12.5 } : sizing(w)))
    const tpl = resolveLayout({ xs: l }, win, (w) => (w.startsWith('decodes') ? { role: 'fill', minWidthEm: w === 'decodes' ? 24 : 12.5 } : sizing(w))).colTemplate.split(/(?<=fr\))\s+/)
    expect(tpl[0]).toMatch(new RegExp(`^minmax\\(min\\(24em, ${EVEN}\\), 1fr\\)$`))
    // A stack is as wide as its widest widget needs: the larger of the strip's stock floor and the feed's own.
    expect(tpl[2]).toMatch(new RegExp(`^minmax\\(min\\(max\\(var\\(--board-col-min, 0px\\), 12\\.5em\\), ${EVEN}\\), 1fr\\)$`))
    expect(tpl[1]).toMatch(new RegExp(`^minmax\\(min\\(var\\(--board-col-min, 0px\\), ${EVEN}\\), 1fr\\)$`))
  })

  it('one column is minmax(0, 1fr): a cell can always shrink to the canvas', () => {
    const one = resolveLayout({ md: normalizeLayout({ cols: 1, cells: [cell(F1, 0, 0)] }, sizing) }, { tier: 'md', width: 900, fontPx: 14 }, sizing)
    expect(one.colTemplate).toBe('minmax(0, 1fr)')
  })

  it('a row of strips is max-content (rigid); a sharing row is minmax(the sheet’s feed floor, its weight)', () => {
    expect(out.rowTemplate).toBe('max-content minmax(var(--board-row-min, 0px), 3fr)')
  })

  it('a stack of stock feeds floors its row at ONE stock floor, never their sum: a stack too tall scrolls in its cell, not the canvas', () => {
    const l = normalizeLayout({ cols: 2, cells: [cell(F1, 0, 0), cell([F2, F3, F4], 1, 0)] }, sizing)
    const rows = resolveLayout({ xs: l }, win, sizing).rowTemplate
    expect(rows).toBe('minmax(var(--board-row-min, 0px), 1fr)')
    expect(rows).not.toContain('calc(')
  })

  it('a sharing row floors at the tallest floor of any one feed among its one-row cells: a widget’s own or the stock one', () => {
    const l = normalizeLayout({ cols: 3, cells: [cell([S1, F1, F2], 0, 0), cell('rxfreq', 1, 0), cell(F3, 2, 0)] }, sizing)
    expect(resolveLayout({ xs: l }, win, sizing).rowTemplate).toBe('minmax(max(var(--board-row-min, 0px), 8em), 1fr)')
    const alone = normalizeLayout({ cols: 1, cells: [cell('rxfreq', 0, 0)] }, sizing)
    expect(resolveLayout({ xs: alone }, win, sizing).rowTemplate, 'a feed that asks for less than the stock floor gets less').toBe('minmax(8em, 1fr)')
  })

  it('the canvas carries the two templates and a cell its two placements, as custom properties', () => {
    expect(gridStyle(out)).toEqual({ '--board-cols': out.colTemplate, '--board-rows': out.rowTemplate })
    const feed = out.cells.find((c) => c.key === F2)!
    expect(cellStyle(feed)).toEqual({ '--board-cell-col': '2 / span 1', '--board-cell-row': '1 / span 2' })
  })

  it('no cell carries a size, a rigid one included: its row holds it, not an inline floor', () => {
    expect(out.cells.find((c) => c.key === S1)!.rigid).toBe(true)
    for (const c of out.cells) expect(Object.keys(cellStyle(c))).toEqual(['--board-cell-col', '--board-cell-row'])
  })

  it('no row is ever a bare `auto`: under a scrolling cell that is a row a short canvas squeezes to nothing', () => {
    for (let seed = 1; seed <= 200; seed++) {
      const l = normalizeLayout(randomLayout(rng(seed)), sizing)
      const res = resolveLayout({ xs: l }, { tier: 'md', width: null, fontPx: 14 }, sizing)
      expect(res.rowTemplate, `seed ${seed}`).not.toMatch(/(^|\s)auto(\s|$)/)
      expect(res.rowTemplate.split('max-content').length - 1 + (res.rowTemplate.match(/minmax\(/g) ?? []).length, `seed ${seed}: one track per row`).toBe(res.rows)
    }
  })
})

describe('layoutFromColumns: a pane region’s columns of stacks, put on a board', () => {
  it('each column is one cell with its panes stacked in it, all in one sharing row', () => {
    const layout = layoutFromColumns([[S1, F1], [F2], [S2, S3, F3]], sizing)
    expectValid(layout)
    expect(layout.cols).toBe(3)
    expect(layout.cells.map((c) => [c.x, c.y, c.w, c.h, c.items.map((i) => i.key)])).toEqual([
      [0, 0, 1, 1, [S1, F1]],
      [1, 0, 1, 1, [F2]],
      [2, 0, 1, 1, [S2, S3, F3]],
    ])
    expect(rowKinds(layout, sizing).kinds).toEqual(['fr'])
    expect(columnsWithNoFeed(layout, sizing)).toEqual([])
  })

  it('an empty column is no column', () => {
    expect(layoutFromColumns([[F1], [], [F2]], sizing).cols).toBe(2)
  })

  it('takes today’s stock grouping as it is read (features/panelPlace `placedColumns`), every pane once and in its column’s order', () => {
    for (const spec of Object.values(OPERATE_ARRANGE)) {
      const cols = placedColumns(spec, undefined)
      const feeds: SizingOf = () => ({ role: 'fill' })
      const stacks = [cols.a, cols.b, cols.log].filter((c) => c.length > 0)
      const layout = layoutFromColumns([cols.a, cols.b, cols.log], feeds)
      expectValid(layout, feeds)
      expect(layout.cells.map((c) => c.items.map((i) => i.widget))).toEqual(stacks)
    }
  })
})

describe('a tier held to the window’s', () => {
  const one = (widget: string): BoardLayout => ({ cols: 1, cells: [{ x: 0, y: 0, w: 1, h: 1, items: [{ key: widget, widget }] }] })
  const layouts = { md: one('narrow'), lg: one('wide') }
  const sizing = () => ({ role: 'content' as const })
  it('picks the held class’s layout whatever the region’s own width; unheld, the width decides', () => {
    const own = { tier: 'lg' as const, width: 1300, fontPx: 14 }
    expect(resolveLayout(layouts, own, sizing).tier).toBe('md')
    expect(resolveLayout(layouts, own, sizing).cells[0].items[0].widget).toBe('narrow')
    const held = resolveLayout(layouts, { ...own, hold: 'lg' }, sizing)
    expect(held.tier).toBe('lg')
    expect(held.cells[0].items[0].widget).toBe('wide')
  })

  it('keeps the held layout’s column tracks on a region too narrow for its cells; unheld, the tracks merge', () => {
    const two: BoardLayout = { cols: 2, cells: [{ x: 0, y: 0, w: 1, h: 1, items: [{ key: 'a', widget: 'a' }] }, { x: 1, y: 0, w: 1, h: 1, items: [{ key: 'b', widget: 'b' }] }] }
    const wide = () => ({ role: 'content' as const, minWidthEm: 30 })
    // 500 px at 14 px an em is 35 em: two 30 em cells do not fit side by side.
    const own = { tier: 'lg' as const, width: 500, fontPx: 14 }
    expect(resolveLayout({ xs: two }, own, wide).cols).toBe(1)
    expect(resolveLayout({ xs: two, lg: two }, { ...own, hold: 'lg' }, wide).cols).toBe(2)
  })
})

describe('normalizeLayout heals a hole: a slot no cell covers goes to a neighbour that can take it', () => {
  const uncovered = (l: BoardLayout) => {
    const out: string[] = []
    for (let y = 0; y < rowCount(l); y++) for (let x = 0; x < l.cols; x++) if (!l.cells.some((c) => x >= c.x && x < c.x + c.w && y >= c.y && y < c.y + c.h)) out.push(`${x},${y}`)
    return out
  }
  const box = (l: BoardLayout) => l.cells.map((c) => `${cellKey(c)}@${c.x},${c.y} ${c.w}x${c.h}`)

  it('a strip row a removed strip left short: the strip on its left takes the slot (the VFO B case)', () => {
    // A head of strips: the line across the top, three strips under it on four tracks, the fourth slot left empty.
    const l = normalizeLayout({ cols: 4, cells: [cell(S1, 0, 0, 4), cell(S2, 0, 1), cell(S3, 1, 1, 2)] }, sizing)
    expect(uncovered(l)).toEqual([])
    expect(box(l)).toEqual([`${S1}@0,0 4x1`, `${S2}@0,1 1x1`, `${S3}@1,1 3x1`])
  })

  it('with nothing on its left, the cell on its right takes it', () => {
    const l = normalizeLayout({ cols: 3, cells: [cell(S1, 0, 0, 3), cell(S2, 1, 1, 2)] }, sizing)
    expect(uncovered(l)).toEqual([])
    expect(box(l)).toEqual([`${S1}@0,0 3x1`, `${S2}@0,1 3x1`])
  })

  it('a feed takes the room under it before a neighbour takes it sideways', () => {
    const l = normalizeLayout({ cols: 2, cells: [cell(F1, 0, 0), cell(F2, 1, 0, 1, 2)] }, sizing)
    expect(uncovered(l)).toEqual([])
    expect(box(l)).toEqual([`${F1}@0,0 1x2`, `${F2}@1,0 1x2`])
  })

  it('a neighbour takes a slot only where it can take it whole: a taller cell beside the hole is left as it is', () => {
    // A strip over an empty slot, beside a feed two rows tall: nothing can take the slot (a strip is one row), and
    // nothing is moved for it.
    const l = normalizeLayout({ cols: 2, cells: [cell(S1, 0, 0), cell(F1, 1, 0, 1, 2)] }, sizing)
    expect(box(l)).toEqual([`${S1}@0,0 1x1`, `${F1}@1,0 1x2`])
  })

  it('a layout with no hole is not touched, and healing is idempotent over generated layouts', () => {
    const whole: BoardLayout = { cols: 2, cells: [cell(F1, 0, 0), cell(F2, 1, 0)] }
    expect(normalizeLayout(whole, sizing)).toEqual(whole)
    const next = rng(587)
    const ids = [...FILL_IDS, ...STRIP_IDS]
    for (let n = 0; n < 300; n++) {
      const cols = 1 + Math.floor(next() * MAX_COLS)
      const cells = ids.filter(() => next() < 0.5).map((id) => cell(id, Math.floor(next() * cols), Math.floor(next() * 6), 1 + Math.floor(next() * 4), 1 + Math.floor(next() * 3)))
      const once = normalizeLayout({ cols, cells }, sizing)
      expect(normalizeLayout(JSON.parse(JSON.stringify(once)), sizing), `seed step ${n}`).toEqual(once)
      // Nothing overlaps, and every widget is still there.
      for (const a of once.cells) for (const b of once.cells) if (a !== b) expect(a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h).toBe(false)
      expect(layoutItems(once).map((i) => i.key).sort()).toEqual(cells.map((c) => c.items[0].key).sort())
    }
  })
})
