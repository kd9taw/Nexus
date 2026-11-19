import { describe, it, expect } from 'vitest'
import { OPERATE_ARRANGE } from '../panelState'
import { placedColumns } from '../panelPlace'
import {
  BOARD_GAP_PX,
  CELL_MIN_EM,
  MAX_CELLS,
  MAX_COLS,
  MAX_SPAN,
  TRACK_WEIGHT_MAX,
  TRACK_WEIGHT_MIN,
  cellStyle,
  columnsEndingInStrip,
  gridStyle,
  layoutFits,
  layoutForTier,
  layoutFromColumns,
  normalizeLayout,
  reflowLayout,
  resolveLayout,
  rowCount,
  rowKinds,
  type BoardCell,
  type BoardLayout,
  type SizingOf,
} from './boardGrid'
import { sizingOf } from './boardSchema'
import { CATALOG, FILL_IDS, STRIP_IDS, rng } from './boards.testkit'

// THE SNAP-GRID ENGINE, computed. Nothing here reads CSS or renders: the engine is arithmetic, and
// these are its rules, plus generated layouts for the ones that must hold for EVERY layout.

const sizing = sizingOf(CATALOG)
const [F1, F2, F3, F4] = FILL_IDS
const [S1, S2, S3] = STRIP_IDS
const cell = (widget: string, x: number, y: number, w = 1, h = 1): BoardCell => ({ key: widget, widget, x, y, w, h })

/** What every valid layout satisfies. */
function expectValid(layout: BoardLayout, size: SizingOf = sizing) {
  expect(layout.cols).toBeGreaterThanOrEqual(1)
  expect(layout.cols).toBeLessThanOrEqual(MAX_COLS)
  const rows = rowCount(layout)
  const grid: string[][] = Array.from({ length: rows }, () => Array.from({ length: layout.cols }, () => ''))
  for (const c of layout.cells) {
    expect(Number.isInteger(c.x) && Number.isInteger(c.y) && Number.isInteger(c.w) && Number.isInteger(c.h)).toBe(true)
    expect(c.x).toBeGreaterThanOrEqual(0)
    expect(c.w).toBeGreaterThanOrEqual(1)
    expect(c.x + c.w).toBeLessThanOrEqual(layout.cols)
    expect(c.h).toBeGreaterThanOrEqual(1)
    expect(c.h).toBeLessThanOrEqual(MAX_SPAN)
    if (size(c.widget).role === 'content') expect(c.h, `${c.key} is a strip: one row`).toBe(1)
    for (let y = c.y; y < c.y + c.h; y++)
      for (let x = c.x; x < c.x + c.w; x++) {
        expect(grid[y][x], `${c.key} overlaps ${grid[y][x]} at ${x},${y}`).toBe('')
        grid[y][x] = c.key
      }
  }
  if (layout.cells.length > 0) {
    for (let x = 0; x < layout.cols; x++) expect(grid.some((r) => r[x] !== ''), `column ${x} is empty`).toBe(true)
    for (let y = 0; y < rows; y++) expect(grid[y].some((k) => k !== ''), `row ${y} is empty`).toBe(true)
  }
  for (const w of [...(layout.colWeights ?? []), ...(layout.rowWeights ?? [])]) {
    expect(w).toBeGreaterThanOrEqual(TRACK_WEIGHT_MIN)
    expect(w).toBeLessThanOrEqual(TRACK_WEIGHT_MAX)
  }
  const sorted = [...layout.cells].sort((a, b) => a.y - b.y || a.x - b.x)
  expect(layout.cells.map((c) => c.key)).toEqual(sorted.map((c) => c.key))
}

/** A random layout over the catalogue's ids: sizes far outside any grid, overlaps, holes. */
function randomLayout(next: () => number): BoardLayout {
  const ids = [...CATALOG.ids].sort(() => next() - 0.5).slice(0, 1 + Math.floor(next() * 14))
  const wild = () => Math.round((next() - 0.3) * 40)
  return {
    cols: Math.round(next() * 16) - 1,
    cells: ids.map((widget) => ({ key: widget, widget, x: wild(), y: wild(), w: wild(), h: wild() })),
    colWeights: next() < 0.5 ? Array.from({ length: 6 }, () => (next() - 0.2) * 20) : undefined,
    rowWeights: next() < 0.5 ? Array.from({ length: 6 }, () => (next() - 0.2) * 20) : undefined,
  }
}

describe('normalizeLayout: any cells in, a valid layout out', () => {
  it('pulls a cell back inside the grid: negative places, sizes wider than the board', () => {
    const out = normalizeLayout({ cols: 3, cells: [cell(F1, -5, -9, 99, 2), cell(F2, 7, 0, -3, 0)] }, sizing)
    expectValid(out)
    expect(out.cells.find((c) => c.key === F1)).toMatchObject({ x: 0, y: 0, w: 3, h: 2 })
    expect(out.cells.find((c) => c.key === F2)).toMatchObject({ w: 1, h: 1 })
  })

  it('clamps the column count and a feed’s span, and drops cells past the cap', () => {
    const many = Array.from({ length: MAX_CELLS + 30 }, (_, i) => ({ key: `k${i}`, widget: F1, x: i % 40, y: i, w: 1, h: 9999 }))
    const out = normalizeLayout({ cols: 5000, cells: many }, sizing)
    expectValid(out)
    expect(out.cols).toBeLessThanOrEqual(MAX_COLS)
    expect(out.cells.length).toBe(MAX_CELLS)
    expect(Math.max(...out.cells.map((c) => c.h))).toBe(MAX_SPAN)
  })

  it('a strip is one row tall whatever was stored: it cannot use a second', () => {
    const out = normalizeLayout({ cols: 1, cells: [cell(S1, 0, 0, 1, 6)] }, sizing)
    expect(out.cells[0].h).toBe(1)
  })

  it('two cells on the same tracks do not overlap: the later one stands under the earlier', () => {
    const out = normalizeLayout({ cols: 2, cells: [cell(F1, 0, 0, 2, 2), cell(F2, 1, 1, 1, 1)] }, sizing)
    expectValid(out)
    expect(out.cells.find((c) => c.key === F2)).toMatchObject({ x: 1, y: 2 })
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

describe('rowKinds: the two sizing roles decide the row tracks', () => {
  it('a row that holds a strip is content height; every other row shares the surplus', () => {
    // A strip over a feed, beside a feed two rows tall.
    const layout = normalizeLayout({ cols: 2, cells: [cell(S1, 0, 0), cell(F1, 0, 1), cell(F2, 1, 0, 1, 2)] }, sizing)
    const { kinds, rigid } = rowKinds(layout, sizing)
    expect(kinds).toEqual(['auto', 'fr'])
    expect([...rigid]).toEqual([S1])
  })

  it('a board of feeds is all sharing rows', () => {
    const layout = normalizeLayout({ cols: 3, cells: [cell(F1, 0, 0, 1, 2), cell(F2, 1, 0), cell(F3, 1, 1), cell(F4, 2, 0, 1, 2)] }, sizing)
    expect(rowKinds(layout, sizing).kinds).toEqual(['fr', 'fr'])
  })

  it('a feed beside a strip in a single row still gets a sharing row, and the strip is then bounded by it', () => {
    const layout = normalizeLayout({ cols: 2, cells: [cell(S1, 0, 0), cell(F1, 1, 0)] }, sizing)
    const { kinds, rigid } = rowKinds(layout, sizing)
    expect(kinds).toEqual(['fr'])
    expect(rigid.size, 'the strip is not rigid: its cell scrolls').toBe(0)
  })

  it('a feed whose every row holds a strip shares in its LAST row only', () => {
    const layout = normalizeLayout({ cols: 2, cells: [cell(S1, 0, 0), cell(S2, 0, 1), cell(F1, 1, 0, 1, 2)] }, sizing)
    const { kinds, rigid } = rowKinds(layout, sizing)
    expect(kinds).toEqual(['auto', 'fr'])
    expect([...rigid]).toEqual([S1])
  })

  it('a board of strips has no sharing row: nothing grows, which the dead-space check reports', () => {
    const layout = normalizeLayout({ cols: 2, cells: [cell(S1, 0, 0), cell(S2, 1, 0), cell(S3, 0, 1)] }, sizing)
    expect(rowKinds(layout, sizing).kinds).toEqual(['auto', 'auto'])
    expect(columnsEndingInStrip(layout, sizing)).toEqual([0, 1])
  })

  it('500 generated layouts: every feed reaches a sharing row, and a rigid cell is always a strip in a content row', () => {
    for (let seed = 1; seed <= 500; seed++) {
      const layout = normalizeLayout(randomLayout(rng(seed)), sizing)
      const { kinds, rigid } = rowKinds(layout, sizing)
      expect(kinds.length).toBe(rowCount(layout))
      for (const c of layout.cells) {
        const own = kinds.slice(c.y, c.y + c.h)
        if (sizing(c.widget).role === 'fill') expect(own, `seed ${seed}: feed ${c.key}`).toContain('fr')
        expect(rigid.has(c.key)).toBe(sizing(c.widget).role === 'content' && kinds[c.y] === 'auto')
      }
    }
  })
})

describe('columnsEndingInStrip: every column should end in a feed', () => {
  it('names the columns whose last cell is a strip, and none where each ends in a feed', () => {
    const good = normalizeLayout({ cols: 2, cells: [cell(S1, 0, 0), cell(F1, 0, 1), cell(F2, 1, 0, 1, 2)] }, sizing)
    expect(columnsEndingInStrip(good, sizing)).toEqual([])
    const bad = normalizeLayout({ cols: 2, cells: [cell(F1, 0, 0), cell(S1, 0, 1), cell(F2, 1, 0, 1, 2)] }, sizing)
    expect(columnsEndingInStrip(bad, sizing)).toEqual([0])
  })
})

describe('reflowLayout: the same board on fewer column tracks', () => {
  // Three columns of stacks: [S1, F1] | [F2, F3] | [F4].
  const three = normalizeLayout(
    { cols: 3, cells: [cell(S1, 0, 0), cell(F1, 0, 1), cell(F2, 1, 0), cell(F3, 1, 1), cell(F4, 2, 0, 1, 2)], colWeights: [1.6, 1, 0.6] },
    sizing,
  )

  it('at one track the columns stack left to right, each whole: a column’s panes stay together', () => {
    const one = reflowLayout(three, 1, sizing)
    expectValid(one)
    expect(one.cols).toBe(1)
    expect(one.cells.map((c) => c.key)).toEqual([S1, F1, F2, F3, F4])
  })

  it('at two tracks the first two columns share a track, the second under the first', () => {
    const two = reflowLayout(three, 2, sizing)
    expectValid(two)
    expect(two.cells.filter((c) => c.x === 0).map((c) => c.key)).toEqual([S1, F1, F2, F3])
    expect(two.cells.filter((c) => c.x === 1).map((c) => c.key)).toEqual([F4])
  })

  it('a merged track keeps the mean of the weights it was made of', () => {
    const two = reflowLayout(three, 2, sizing)
    expect(two.colWeights![0]).toBeCloseTo(1.3)
    expect(two.colWeights![1]).toBeCloseTo(0.6)
  })

  it('a cell that spanned the whole board keeps its place between what stood above and below it', () => {
    const banded = normalizeLayout({ cols: 2, cells: [cell(F1, 0, 0), cell(F2, 1, 0), cell(S1, 0, 1, 2, 1), cell(F3, 0, 2), cell(F4, 1, 2)] }, sizing)
    expect(reflowLayout(banded, 1, sizing).cells.map((c) => c.key)).toEqual([F1, F2, S1, F3, F4])
  })

  it('the same count is the same layout, and a larger count is never invented', () => {
    expect(reflowLayout(three, 3, sizing)).toBe(three)
    expect(reflowLayout(three, 9, sizing)).toBe(three)
  })

  it('300 generated layouts at every narrower count: valid, and exactly the same cells', () => {
    for (let seed = 1; seed <= 300; seed++) {
      const layout = normalizeLayout(randomLayout(rng(seed)), sizing)
      for (let n = layout.cols - 1; n >= 1; n--) {
        const out = reflowLayout(layout, n, sizing)
        expectValid(out)
        expect(out.cols, `seed ${seed} at ${n}`).toBeLessThanOrEqual(n)
        expect(out.cells.map((c) => c.key).sort()).toEqual(layout.cells.map((c) => c.key).sort())
      }
    }
  })
})

describe('resolveLayout: the window clamps the layout, and the record is never rewritten', () => {
  // Four tracks, authored on a wide window.
  const wide = normalizeLayout({ cols: 4, cells: [cell(F1, 0, 0), cell(F2, 1, 0), cell(F3, 2, 0), cell(F4, 3, 0)] }, sizing)
  const layouts = { xl: wide }
  const FONT = 14
  const minPx = CELL_MIN_EM * FONT

  it('on a window that holds every cell at its useful width, the layout is the one authored', () => {
    const out = resolveLayout(layouts, { tier: 'xl', width: 3400, fontPx: FONT }, sizing)
    expect(out.cols).toBe(4)
    expect(out.reflowed).toBe(false)
  })

  it('on a narrower window tracks merge until every cell is at least its useful width', () => {
    // Four tracks need 4 × 224 + 3 gaps = 914 px; 700 holds three, 300 one.
    expect(4 * minPx + 3 * BOARD_GAP_PX).toBe(914)
    const three = resolveLayout(layouts, { tier: 'sm', width: 700, fontPx: FONT }, sizing)
    expect(three.cols).toBe(3)
    expect(three.reflowed).toBe(true)
    const one = resolveLayout(layouts, { tier: 'xs', width: 300, fontPx: FONT }, sizing)
    expect(one.cols).toBe(1)
    expect(one.cells.map((c) => [c.x, c.y])).toEqual([[0, 0], [0, 1], [0, 2], [0, 3]])
  })

  it('a widget’s own minimum counts: a wide feed merges tracks sooner than the stock minimum would', () => {
    const big = normalizeLayout({ cols: 2, cells: [{ key: 'decodes', widget: 'decodes', x: 0, y: 0, w: 1, h: 1 }, cell(F1, 1, 0)] }, sizing)
    // Two tracks of 300 px: enough for the stock 16em (224 px), not for the feed's 24em (336 px).
    expect(layoutFits(big, 606, FONT, sizing)).toBe(false)
    expect(resolveLayout({ md: big }, { tier: 'md', width: 606, fontPx: FONT }, sizing).cols).toBe(1)
    expect(resolveLayout({ md: big }, { tier: 'md', width: 700, fontPx: FONT }, sizing).cols).toBe(2)
  })

  it('a larger text size is a narrower window: the same px holds fewer tracks', () => {
    expect(resolveLayout(layouts, { tier: 'md', width: 1000, fontPx: 14 }, sizing).cols).toBe(4)
    expect(resolveLayout(layouts, { tier: 'md', width: 1000, fontPx: 22 }, sizing).cols).toBe(2)
  })

  it('the stored layout is untouched, so the wide window gets the wide layout back', () => {
    const before = JSON.stringify(layouts)
    resolveLayout(layouts, { tier: 'xs', width: 300, fontPx: FONT }, sizing)
    expect(JSON.stringify(layouts)).toBe(before)
    expect(resolveLayout(layouts, { tier: 'xl', width: 3400, fontPx: FONT }, sizing).cols).toBe(4)
  })

  it('200 generated layouts on generated windows: every cell is at least its useful width or the board is one track, and resolving again changes nothing', () => {
    for (let seed = 1; seed <= 200; seed++) {
      const next = rng(seed)
      const layout = normalizeLayout(randomLayout(next), sizing)
      const win = { tier: 'md' as const, width: 200 + Math.floor(next() * 3400), fontPx: 12 + Math.floor(next() * 12) }
      const once = resolveLayout({ md: layout }, win, sizing)
      expectValid(once.layout)
      expect(once.cols === 1 || layoutFits(once.layout, win.width, win.fontPx, sizing), `seed ${seed}: ${once.cols} tracks in ${win.width}px`).toBe(true)
      expect(once.cells.map((c) => c.key).sort()).toEqual(layout.cells.map((c) => c.key).sort())
      const again = resolveLayout({ md: once.layout }, win, sizing)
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

describe('layoutForTier: the tier’s own layout, else the nearest narrower, else the nearest wider', () => {
  const at = (cols: number): BoardLayout => ({ cols, cells: [] })
  it('picks by tier', () => {
    const layouts = { sm: at(1), lg: at(3) }
    expect(layoutForTier(layouts, 'lg')!.cols).toBe(3)
    expect(layoutForTier(layouts, 'xl')!.cols, 'xl has none: the nearest narrower').toBe(3)
    expect(layoutForTier(layouts, 'md')!.cols, 'md has none: the nearest narrower fits as it is').toBe(1)
    expect(layoutForTier(layouts, 'xs')!.cols, 'nothing narrower: the nearest wider, merged down later').toBe(1)
    expect(layoutForTier({ lg: at(3) }, 'xs')!.cols).toBe(3)
    expect(layoutForTier(layouts, null)!.cols, 'no class published: the widest authored').toBe(3)
    expect(layoutForTier({}, 'md')).toBeNull()
  })
})

describe('the track templates and placements a browser is handed', () => {
  const layout = normalizeLayout(
    { cols: 3, cells: [cell(S1, 0, 0), cell(F1, 0, 1), cell(F2, 1, 0, 1, 2), cell(F3, 2, 0, 1, 2)], colWeights: [1.2, 1, 0.5], rowWeights: [1, 3] },
    sizing,
  )
  const out = resolveLayout({ lg: layout }, { tier: 'lg', width: 1900, fontPx: 14 }, sizing)

  it('every column is a grower with a floor that yields to its even share: never a bare fr, never a hard floor', () => {
    const tracks = out.colTemplate.split(/(?<=fr\))\s+/)
    expect(tracks.length).toBe(3)
    for (const t of tracks) {
      expect(t).toMatch(/^minmax\(min\(var\(--board-col-min, 0px\), calc\(\(100% - 2 \* var\(--board-gap, 0px\)\) \/ 3\)\), [\d.]+fr\)$/)
    }
    expect(out.colTemplate).toContain('1.2fr')
    expect(out.colTemplate).toContain('0.5fr')
  })

  it('one column is minmax(0, 1fr): a cell can always shrink to the canvas', () => {
    const one = resolveLayout({ md: normalizeLayout({ cols: 1, cells: [cell(F1, 0, 0)] }, sizing) }, { tier: 'md', width: 900, fontPx: 14 }, sizing)
    expect(one.colTemplate).toBe('minmax(0, 1fr)')
  })

  it('a strip’s row is max-content (rigid); a sharing row is minmax(the sheet’s feed floor, its weight)', () => {
    expect(out.rowTemplate).toBe('max-content minmax(var(--board-row-min, 0px), 3fr)')
  })

  it('the canvas carries the two templates and a cell its two placements, as custom properties', () => {
    expect(gridStyle(out)).toEqual({ '--board-cols': out.colTemplate, '--board-rows': out.rowTemplate })
    const feed = out.cells.find((c) => c.key === F2)!
    expect(cellStyle(feed)).toEqual({ '--board-cell-col': '2 / span 1', '--board-cell-row': '1 / span 2' })
  })

  it('no cell carries a size, a rigid strip included: its row holds it, not an inline floor', () => {
    expect(out.cells.find((c) => c.key === S1)!.rigid).toBe(true)
    for (const c of out.cells) expect(Object.keys(cellStyle(c))).toEqual(['--board-cell-col', '--board-cell-row'])
  })

  it('no row is ever a bare `auto`: under a scrolling cell that is a row a short canvas squeezes to nothing', () => {
    for (let seed = 1; seed <= 200; seed++) {
      const layout = normalizeLayout(randomLayout(rng(seed)), sizing)
      const rows = resolveLayout({ md: layout }, { tier: 'md', width: null, fontPx: 14 }, sizing).rowTemplate
      for (const track of rows.split(/(?<=fr\)|max-content)\s+/)) expect(track, `seed ${seed}: ${rows}`).toMatch(/^(max-content|minmax\(var\(--board-row-min, 0px\), [\d.]+fr\)|none)$/)
    }
  })
})

describe('layoutFromColumns: a pane region’s columns of stacks, put on a board', () => {
  it('each widget takes a row and the last one in a column takes the rows that are left', () => {
    const layout = layoutFromColumns([[S1, F1], [F2], [S2, S3, F3]], sizing)
    expectValid(layout)
    expect(layout.cols).toBe(3)
    expect(layout.cells.find((c) => c.key === F2)).toMatchObject({ x: 1, y: 0, h: 3 })
    expect(layout.cells.find((c) => c.key === F1)).toMatchObject({ x: 0, y: 1, h: 2 })
    expect(columnsEndingInStrip(layout, sizing)).toEqual([])
  })

  it('an empty column is no column', () => {
    expect(layoutFromColumns([[F1], [], [F2]], sizing).cols).toBe(2)
  })

  it('takes today’s stock grouping as it is read (features/panelPlace `placedColumns`), every pane once', () => {
    for (const spec of Object.values(OPERATE_ARRANGE)) {
      const cols = placedColumns(spec, undefined)
      const feeds: SizingOf = () => ({ role: 'fill' })
      const layout = layoutFromColumns([cols.a, cols.b, cols.log], feeds)
      expectValid(layout, feeds)
      expect(layout.cells.map((c) => c.widget).sort()).toEqual([...cols.a, ...cols.b, ...cols.log].sort())
    }
  })
})
