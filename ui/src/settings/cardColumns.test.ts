// Which card opens each column of a Settings page. What the engines make of it is asked of them
// (probe/settings-cards.mjs); here, the choice itself.
import { describe, expect, it } from 'vitest'
import { columnStarts } from './cardColumns'

/** The heights of the columns `starts` makes. */
const columns = (heights: number[], starts: number[]) => [0, ...starts].map((from, i) => heights.slice(from, starts[i]).reduce((a, b) => a + b, 0))

/** The least tallest column any choice can make, by trying them all. */
const best = (heights: number[], n: number): number => {
  if (n === 1 || heights.length < 2) return heights.reduce((a, b) => a + b, 0)
  return Math.min(...heights.map((_, i) => Math.max(heights.slice(0, i + 1).reduce((a, b) => a + b, 0), best(heights.slice(i + 1), n - 1))))
}

describe('the cards that open a column', () => {
  it('makes the tallest column as short as any choice can, the cards kept in order', () => {
    // Radio's row in the report: Scope source, More radio settings, Profiles.
    for (const heights of [[117, 455, 158], [842, 144, 109, 203, 176], [711, 246], [1540], [], [300, 300, 300, 300], [90, 1200, 60, 60, 400, 80]])
      for (const n of [1, 2, 3]) {
        const starts = columnStarts(heights, n)
        expect(starts.length, `${heights} in ${n}`).toBeLessThan(n)
        expect(Math.max(0, ...columns(heights, starts)), `${heights} in ${n}`).toBe(best(heights, n))
      }
  })

  it('never opens a column before the first card, nor an empty one', () => {
    expect(columnStarts([500, 10], 3)).not.toContain(0)
    expect(columnStarts([800], 3)).toEqual([])
    for (const c of columns([90, 1200, 60], columnStarts([90, 1200, 60], 3))) expect(c).toBeGreaterThan(0)
  })
})
