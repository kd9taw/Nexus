// @vitest-environment jsdom
// Which card opens each column of a Settings page. What the engines make of it is asked of them
// (probe/settings-cards.mjs); here, the choice itself.
import { renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { columnStarts, useSettledColumns } from './cardColumns'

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

describe('the columns settled again', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    document.body.innerHTML = ''
  })

  /** A page of one section per list, its cards of these heights by name, `width` px wide: jsdom lays nothing out, so the sizes are
   *  given. `draw` is what the panel does after a change; `heads` the cards that open a column. */
  function pageOf(width: number, ...sections: Record<string, number>[]) {
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
    document.body.innerHTML = `<div class="box">${sections.map((cards, i) => `<div class="settings-slot"><section id="s${i}" data-cards>${
      Object.entries(cards).map(([id, h]) => `<div id="${id}" data-h="${h}"></div>`).join('')}</section></div>`).join('')}</div>`
    const box = document.querySelector<HTMLElement>('.box')!
    const size = { width }
    const real = window.getComputedStyle.bind(window)
    vi.spyOn(window, 'getComputedStyle').mockImplementation((el) => el === box
      ? ({ width: `${size.width}px`, columnCount: '3', columnWidth: '420px', columnGap: '6px' } as CSSStyleDeclaration) : real(el))
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return this.hidden ? 0 : Number(this.dataset.h ?? 0)
    })
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => Math.round(size.width))
    const hook = renderHook(({ drawn }) => useSettledColumns(box, 'page', drawn), { initialProps: { drawn: 0 } })
    let drawn = 0
    return {
      size,
      card: (id: string) => document.getElementById(id)!,
      draw: () => hook.rerender({ drawn: ++drawn }),
      press: () => box.dispatchEvent(new Event('pointerdown', { bubbles: true })),
      heads: () => [...box.querySelectorAll('[data-column-start]')].map((el) => el.id),
    }
  }

  it('has a column only where all of it fits: a third of a pixel short is short', () => {
    const p = pageOf(1271.69, { a: 100, b: 100, c: 100 })
    expect(p.heads()).toHaveLength(1)
    p.size.width = 1272
    p.draw()
    expect(p.heads()).toEqual(['b', 'c'])
  })

  it('stay as they are on a page that was pressed, until the number of columns changes', () => {
    const p = pageOf(1300, { a: 100, b: 100, c: 100 })
    p.press()
    p.card('a').dataset.h = '900'
    p.card('b').dataset.h = '10'
    p.draw()
    expect(p.heads()).toEqual(['b', 'c'])
    p.size.width = 1000
    p.draw()
    expect(p.heads()).toEqual(['b'])
  })

  it('are chosen afresh when a card that opened one has gone, pressed or not', () => {
    const p = pageOf(1300, { a: 100, b: 100, c: 100, d: 100, e: 100, f: 100 })
    expect(p.heads()).toEqual(['c', 'e'])
    p.press()
    p.card('c').remove()
    p.draw()
    expect(p.heads()).toEqual(['d', 'f'])
  })

  it('leave no mark on a card that can open none any more', () => {
    // The first card of the second section goes out of sight: its section opens the column, no longer the card after it.
    const p = pageOf(1300, { a: 300 }, { b: 300, c: 300 })
    expect(p.heads()).toEqual(['s1', 'c'])
    p.card('b').hidden = true
    p.draw()
    expect(p.heads()).toEqual(['s1'])
  })
})
