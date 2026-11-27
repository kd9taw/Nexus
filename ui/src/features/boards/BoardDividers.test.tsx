// @vitest-environment jsdom
//
// THE DIVIDERS OF A BOARD IN EDIT MODE (features/boards/BoardDividers): where the bars stand, and what a drag does.
//   · a bar between two columns, between two rows that share height, under a feed with a feed below it; none beside
//     a row of strips, none for a strip, none where the canvas merged the arrangement's tracks;
//   · a drag asks the owner for a dry run of every step and goes no further than the engine goes; the board is asked
//     to change once, on the release; Esc cancels and is not swallowed.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render } from '@testing-library/react'
import { DividerBar, barsOf, type Bar } from './BoardDividers'
import type { BoardEditApi, BoardEditAt } from './boardEditMode'
import { resolveLayout } from './boardGrid'
import { boardCatalog, coerceBoard, sizingOf } from './boardSchema'
import { FILL_IDS, SENDER_SPECS, SHARED_SPECS, STRIP_IDS } from './boards.testkit'

const [F1, F2, F3, F4] = FILL_IDS
const [S1] = STRIP_IDS
const CATALOG = boardCatalog([...SHARED_SPECS, ...SENDER_SPECS])
const SIZING = sizingOf(CATALOG)
const one = (...widgets: string[]) => widgets.map((widget) => ({ widget }))

afterEach(cleanup)

function resolved(cells: unknown[], cols: number, width: number | null = 1200) {
  const res = coerceBoard({ v: 1, id: 'b', name: 'B', frame: 'ft', layouts: { lg: { cols, cells } } }, CATALOG, { home: 'ft' })
  if (!res.ok) throw new Error(res.reason)
  return resolveLayout(res.board.layouts, { tier: 'lg', width, fontPx: 13 }, SIZING)
}
/** Boxes as a 1200×600 canvas would lay the cells out: equal tracks, a 6 px gap, each widget an equal slice of its cell. */
const boxes = (r: ReturnType<typeof resolved>) => (sel: { cell: string } | { item: string }) => {
  const colW = (1200 - (r.cols - 1) * 6) / r.cols
  const rowH = (600 - (r.rows - 1) * 6) / r.rows
  const cellBox = (c: (typeof r.cells)[number]) => ({ x: c.x * (colW + 6), y: c.y * (rowH + 6), w: c.w * colW + (c.w - 1) * 6, h: c.h * rowH + (c.h - 1) * 6 })
  if ('cell' in sel) {
    const c = r.cells.find((x) => x.key === sel.cell)
    return c ? cellBox(c) : null
  }
  const c = r.cells.find((x) => x.items.some((i) => i.key === sel.item))
  if (!c) return null
  const b = cellBox(c)
  const n = c.items.findIndex((i) => i.key === sel.item)
  const h = (b.h - (c.items.length - 1) * 6) / c.items.length
  return { x: b.x, y: b.y + n * (h + 6), w: b.w, h }
}
const ids = (bars: Bar[]) => bars.map((b) => (b.ref.kind === 'stack' ? `stack:${b.ref.key}` : `${b.ref.kind}:${b.ref.index}`))

describe('where the bars stand', () => {
  it('between two columns, between two sharing rows, and under a feed with a feed below it', () => {
    const r = resolved([{ x: 0, y: 0, h: 2, items: one('callRoster') }, { x: 1, y: 0, h: 2, items: one(S1, F1, F4) }, { x: 2, y: 0, items: one(F2) }, { x: 2, y: 1, items: one(F3) }], 3)
    const bars = barsOf(r, SIZING, 1200, boxes(r))
    expect(ids(bars)).toEqual(['col:0', 'col:1', 'row:0', `stack:${F1}`])
    const col = bars[0]
    // In the gap between the two tracks, the canvas's full height; one step is a 24th of its width less the gaps.
    expect([col.axis, Math.round(col.at), col.from, col.length]).toEqual(['x', 399, 0, 600])
    expect(col.stepPx).toBeCloseTo((1200 - 12) / 24)
    expect(col.sides).toEqual([8, 8])
    const row = bars[2]
    expect([row.axis, Math.round(row.at), row.from, row.length]).toEqual(['y', 300, 0, 1200])
    expect(row.stepPx).toBeCloseTo(600 / 12)
    // The strip above a feed has no bar; the bar is under the first of the two feeds, as wide as their cell.
    const stack = bars[3]
    expect([stack.axis, stack.from, Math.round(stack.length)]).toEqual(['y', 402, 396])
  })

  it('none beside a row of strips, none in a tabbed cell, none for columns where the canvas merged the tracks', () => {
    const strips = resolved([{ x: 0, y: 0, items: one(S1) }, { x: 0, y: 1, items: one(F1) }, { x: 0, y: 2, items: one(F2) }], 1)
    expect(ids(barsOf(strips, SIZING, 1200, boxes(strips)))).toEqual(['row:1'])
    const tabs = resolved([{ x: 0, y: 0, tabs: true, items: one(F1, F2) }], 1)
    expect(barsOf(tabs, SIZING, 1200, boxes(tabs))).toEqual([])
    // A canvas too narrow for three columns merges them: the tracks on screen are not the arrangement's.
    const narrow = resolved([{ x: 0, y: 0, items: one(F1) }, { x: 1, y: 0, items: one(F2) }, { x: 2, y: 0, items: one(F3) }], 3, 300)
    expect(narrow.reflowed, 'the case is vacuous: the canvas did not merge the tracks').toBe(true)
    expect(ids(barsOf(narrow, SIZING, 300, boxes(narrow))).filter((i) => i.startsWith('col'))).toEqual([])
    // Nothing measured yet: nothing drawn.
    expect(barsOf(strips, SIZING, 1200, () => null)).toEqual([])
  })
})

describe('a drag', () => {
  const at: BoardEditAt = { region: 'canvas', tier: 'lg', canvas: { widthPx: 1200, fontPx: 13 } }
  const bar: Bar = { ref: { kind: 'col', index: 0 }, axis: 'x', at: 400, from: 0, length: 600, stepPx: 50, sides: [8, 8] }
  /** A divider whose engine takes at most `max` steps either way. */
  const setup = (max = 3) => {
    const divide = vi.fn((_ref: unknown, steps: number, _at: unknown, _dry?: boolean) => Math.abs(steps) <= max)
    const r = render(<DividerBar bar={bar} edit={{ divide } as unknown as BoardEditApi} at={at} />)
    const el = r.container.querySelector<HTMLElement>('.board-edit-bar')!
    const applied = () => divide.mock.calls.filter((c) => c[3] !== true).map((c) => c[1])
    return { ...r, el, divide, applied }
  }

  it('follows the pointer in whole steps as a preview, asks for a dry run of each, and asks the board to change once, on the release', () => {
    const { el, divide, applied } = setup()
    fireEvent.pointerDown(el, { button: 0, clientX: 400, clientY: 300, pointerId: 1 })
    expect(el.hasAttribute('data-dragging')).toBe(true)
    fireEvent.pointerMove(window, { clientX: 400 + 104, clientY: 300, pointerId: 1 })
    expect(el.style.transform).toBe('translateX(100px)')
    expect(el.textContent).toContain('10 · 6 of 24')
    expect(applied(), 'the board was asked to change during the drag').toEqual([])
    expect(divide.mock.calls.every((c) => c[3] === true && c[2] === at)).toBe(true)
    fireEvent.pointerUp(window, { clientX: 504, clientY: 300, pointerId: 1 })
    expect(applied()).toEqual([2])
    expect([el.style.transform, el.hasAttribute('data-dragging')]).toEqual(['', false])
  })

  it('goes no further than the engine goes, and says it is at its limit in words', () => {
    const { el, applied } = setup(3)
    fireEvent.pointerDown(el, { button: 0, clientX: 400, clientY: 300, pointerId: 1 })
    fireEvent.pointerMove(window, { clientX: 400 + 400, clientY: 300, pointerId: 1 })
    expect(el.style.transform).toBe('translateX(150px)')
    expect(el.hasAttribute('data-limit')).toBe(true)
    expect(el.textContent).toContain('at its limit')
    fireEvent.pointerMove(window, { clientX: 400 - 1000, clientY: 300, pointerId: 1 })
    expect(el.style.transform).toBe('translateX(-150px)')
    fireEvent.pointerUp(window, { pointerId: 1 })
    expect(applied()).toEqual([-3])
  })

  it('a press with no move, and a drag back to where it began, ask for nothing', () => {
    const { el, applied } = setup()
    fireEvent.pointerDown(el, { button: 0, clientX: 400, clientY: 300, pointerId: 1 })
    fireEvent.pointerUp(window, { pointerId: 1 })
    fireEvent.pointerDown(el, { button: 0, clientX: 400, clientY: 300, pointerId: 1 })
    fireEvent.pointerMove(window, { clientX: 520, clientY: 300, pointerId: 1 })
    fireEvent.pointerMove(window, { clientX: 405, clientY: 300, pointerId: 1 })
    fireEvent.pointerUp(window, { pointerId: 1 })
    expect(applied()).toEqual([])
    // Not the left button: no drag.
    fireEvent.pointerDown(el, { button: 2, clientX: 400, clientY: 300, pointerId: 1 })
    expect(el.hasAttribute('data-dragging')).toBe(false)
  })

  it('Esc cancels the drag and is not swallowed: the release after it asks for nothing', () => {
    const { el, applied } = setup()
    fireEvent.pointerDown(el, { button: 0, clientX: 400, clientY: 300, pointerId: 1 })
    fireEvent.pointerMove(window, { clientX: 500, clientY: 300, pointerId: 1 })
    const seen: boolean[] = []
    const onKey = (e: KeyboardEvent) => seen.push(e.defaultPrevented)
    window.addEventListener('keydown', onKey)
    try {
      expect(fireEvent.keyDown(document.body, { key: 'Escape' })).toBe(true)
    } finally {
      window.removeEventListener('keydown', onKey)
    }
    expect(seen).toEqual([false])
    expect([el.style.transform, el.hasAttribute('data-dragging')]).toEqual(['', false])
    fireEvent.pointerUp(window, { pointerId: 1 })
    expect(applied()).toEqual([])
  })

  it('a bar that goes while it is dragged (its board changed, a transmission began) drops the drag', () => {
    const { el, unmount, applied } = setup()
    fireEvent.pointerDown(el, { button: 0, clientX: 400, clientY: 300, pointerId: 1 })
    fireEvent.pointerMove(window, { clientX: 500, clientY: 300, pointerId: 1 })
    unmount()
    fireEvent.pointerUp(window, { pointerId: 1 })
    expect(applied()).toEqual([])
    expect(document.body.classList.contains('resizing')).toBe(false)
  })

  it('the window losing the keyboard, and the pointer taken away with no release, end the drag: nothing is applied', () => {
    const { el, applied } = setup()
    fireEvent.pointerDown(el, { button: 0, clientX: 400, clientY: 300, pointerId: 1 })
    fireEvent.pointerMove(window, { clientX: 500, clientY: 300, pointerId: 1 })
    fireEvent.blur(window)
    expect(el.hasAttribute('data-dragging')).toBe(false)
    fireEvent.pointerUp(window, { pointerId: 1 })
    fireEvent.pointerDown(el, { button: 0, clientX: 400, clientY: 300, pointerId: 1 })
    fireEvent.pointerMove(window, { clientX: 500, clientY: 300, pointerId: 1 })
    fireEvent(el, new Event('lostpointercapture'))
    expect([el.hasAttribute('data-dragging'), document.body.classList.contains('resizing')]).toEqual([false, false])
    fireEvent.pointerUp(window, { pointerId: 1 })
    expect(applied()).toEqual([])
  })

  it('the canvas changing size class under a drag drops it: its steps were measured for the arrangement that was on screen', () => {
    const divide = vi.fn(() => true)
    const edit = { divide } as unknown as BoardEditApi
    const { container, rerender } = render(<DividerBar bar={bar} edit={edit} at={at} />)
    const el = container.querySelector<HTMLElement>('.board-edit-bar')!
    fireEvent.pointerDown(el, { button: 0, clientX: 400, clientY: 300, pointerId: 1 })
    fireEvent.pointerMove(window, { clientX: 500, clientY: 300, pointerId: 1 })
    expect(el.hasAttribute('data-dragging')).toBe(true)
    // The same bar again changes nothing…
    rerender(<DividerBar bar={bar} edit={edit} at={{ ...at }} />)
    expect(el.hasAttribute('data-dragging')).toBe(true)
    // …the window narrowed to another size class does.
    rerender(<DividerBar bar={bar} edit={edit} at={{ ...at, tier: 'md' }} />)
    expect([el.hasAttribute('data-dragging'), document.body.classList.contains('resizing')]).toEqual([false, false])
    fireEvent.pointerUp(window, { pointerId: 1 })
    expect(divide.mock.calls.filter((c: unknown[]) => c[3] !== true)).toEqual([])
  })

  it('a bar is a pointer’s: no tab stop, not announced', () => {
    const { el } = setup()
    expect([el.getAttribute('aria-hidden'), el.tabIndex]).toEqual(['true', -1])
  })
})
