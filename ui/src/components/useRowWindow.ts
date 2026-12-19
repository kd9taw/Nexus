// ONLY THE ROWS IN VIEW ARE DRAWN, for a long list the keyboard walks (useRovingList).
//
// The Needed board lists every station needed, thousands of them with a busy feed and a young log, and every row is
// some thirteen elements: drawn whole, its pop-out alone held gigabytes. This draws the rows in view and `OVERSCAN`
// either side with the Logbook's virtualizer, and settles what a live, re-sorted list needs besides:
//
//  * A ROW IS ITS KEY. React keeps a row's element as it moves, and a measured height goes with the row, not the place.
//  * PINNED ROWS ARE ALWAYS DRAWN, wherever the list has them: the row holding the keyboard, and the list's tab stop.
//  * THE VIEW HOLDS. Rows arriving or leaving above the view leave the rows in it where they were (a browser that
//    anchors scrolling did that for a whole list). A list in a new order keeps its scroll, and at its top it stays there.
//    So does a list whose screen was hidden: back on screen its scroll is the one it was left at, whatever came meanwhile.
//  * NO FRAME SHOWS A GUESS. Heights differ (chips wrap, some rows have a second line), so every row drawn is measured
//    before the paint; only the rows not drawn stand at the estimate.
//
// The scroller is the nearest box that scrolls, the grid itself or a pane's body, found afresh at each commit: the
// board stands in both. Without an IntersectionObserver (jsdom, which lays nothing out) every row is drawn, as on Spots.
import { useCallback, useLayoutEffect, useReducer, useRef, useState, type CSSProperties, type RefObject } from 'react'
import { defaultRangeExtractor, observeElementRect, useVirtualizer, type Range } from '@tanstack/react-virtual'

/** Rows drawn beyond the view on each side. */
const OVERSCAN = 10
/** A row's height until the first rows drawn have been measured. */
const FIRST_ESTIMATE = 42

/** The nearest box that scrolls `el` up and down, itself included. */
function scrollerOf(el: HTMLElement | null): HTMLElement | null {
  for (let e = el; e; e = e.parentElement) if (/auto|scroll/.test(getComputedStyle(e).overflowY)) return e
  return null
}

export interface RowWindow {
  /** The places drawn, in list order. */
  drawn: readonly number[]
  /** For the box round the rows, a child of `gridRef`'s element. */
  boxRef: RefObject<HTMLDivElement>
  boxStyle: CSSProperties | undefined
  /** For the row at place `i`. */
  row: (i: number) => { 'data-index': number; style: CSSProperties | undefined }
  /** Scroll as little as brings row `i`, which must be drawn, whole into view before the next paint. */
  reveal: (i: number) => void
}

/**
 * @param keys what each row IS, in list order, no two alike; the same array while the list is the same
 * @param pinned places to draw whether in view or not
 */
export function useRowWindow(gridRef: RefObject<HTMLElement | null>, keys: readonly string[], pinned: readonly number[]): RowWindow {
  const windowed = typeof IntersectionObserver !== 'undefined'
  const boxRef = useRef<HTMLDivElement>(null)
  const [, redraw] = useReducer((n: number) => n + 1, 0)
  // How far into the scroller's content the rows begin: the headings, and in a pane's body the board's head too.
  const [margin, setMargin] = useState(0)
  // The headings' height: they stick to the top of the view, so a row brought into view stands clear of them.
  const [head, setHead] = useState(0)
  const [estimate, setEstimate] = useState(0)
  // A new function for a new list or estimate: that is what has the virtualizer lay the rows out again.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const getItemKey = useCallback((i: number) => keys[i], [keys, estimate])
  const pins = pinned.join()
  const rangeExtractor = useCallback(
    (r: Range) => [...new Set([...defaultRangeExtractor(r), ...pins.split(',').filter(Boolean).map(Number)])].filter((i) => i < r.count).sort((a, b) => a - b),
    [pins],
  )

  // The rows in view at the last commit, and the list they were in.
  const before = useRef<{ keys: readonly string[]; seen: { key: string; at: number; start: number }[] }>({ keys, seen: [] })
  // A new order is being measured: the rows found taller above the view are new there too, so they move no scroll.
  const reordered = useRef(false)
  const revealing = useRef<number | null>(null)

  const v = useVirtualizer<HTMLElement, HTMLDivElement>({
    count: keys.length,
    enabled: windowed,
    getScrollElement: () => scrollerOf(gridRef.current),
    estimateSize: () => estimate || FIRST_ESTIMATE,
    getItemKey,
    rangeExtractor,
    overscan: OVERSCAN,
    scrollMargin: margin,
    // A hidden screen's scroller measures nothing; the last height it had is the one it comes back with.
    observeElementRect: (instance, cb) => observeElementRect(instance, (r) => r.height > 0 && cb(r)),
  })
  // A height found above the view moves the scroll with it, so the rows in view stand still.
  v.shouldAdjustScrollPositionOnItemSizeChange = (item, _delta, list) => !reordered.current && item.start < (list.scrollOffset ?? 0)
  const items = v.getVirtualItems()

  useLayoutEffect(() => {
    const box = boxRef.current
    const scroller = v.scrollElement
    if (scroller?.offsetHeight === 0) before.current = { keys, seen: [] }
    if (!windowed || !box || !scroller || scroller.offsetHeight === 0) return
    // Shown again (or first laid out): its height now, not a frame later.
    if (v.scrollRect?.height !== scroller.offsetHeight) {
      v.scrollRect = { width: scroller.offsetWidth, height: scroller.offsetHeight }
      redraw()
    }
    // Screen px to the scroller's own (the app may be zoomed).
    const k = scroller.offsetHeight / scroller.getBoundingClientRect().height
    const starts = Math.round((box.getBoundingClientRect().top - scroller.getBoundingClientRect().top) * k + scroller.scrollTop - scroller.clientTop)
    if (Math.abs(starts - margin) > 1) setMargin(starts)
    setHead((box.previousElementSibling as HTMLElement | null)?.offsetHeight ?? 0)

    if (before.current.keys !== keys) {
      reordered.current = true
      const at = new Map(keys.map((key, i) => [key, i]))
      // At the top of the list the top is what is held: a new station there is seen.
      const seen = scroller.scrollTop > margin ? before.current.seen : []
      const moved = seen.flatMap((s) => (at.has(s.key) ? [{ by: at.get(s.key)! - s.at, px: v.measurementsCache[at.get(s.key)!].start - s.start }] : []))
      // Most of the view moved together: rows came or went above it. Anything else is a new order, which keeps the scroll.
      if (moved.filter((m) => m.by === moved[0].by).length * 2 > seen.length) {
        reordered.current = false
        if (moved[0].px !== 0) scroller.scrollTop += moved[0].px
      }
    }
    before.current = { keys, seen: [] }
    for (let i = v.range?.startIndex ?? 0; i <= (v.range?.endIndex ?? -1); i++) before.current.seen.push({ key: keys[i], at: i, start: v.measurementsCache[i].start })
    if (Math.abs(scroller.scrollTop - (v.scrollOffset ?? 0)) > 1.5) {
      v.scrollOffset = scroller.scrollTop
      redraw()
    }

    const rows = [...box.children] as HTMLElement[]
    if (!estimate && rows.length) setEstimate(Math.round(rows.reduce((sum, r) => sum + r.offsetHeight, 0) / rows.length))
    const heights = rows.map((el) => [Number(el.dataset.index), el.offsetHeight] as const).filter(([i, h]) => v.measurementsCache[i]?.size !== h)
    // Each height that was a guess is put right, which draws the board again before the paint; what follows waits for that.
    for (const [i, h] of heights) v.resizeItem(i, h)
    if (heights.length) return
    reordered.current = false

    if (revealing.current === null) return
    const was = scroller.scrollTop
    box.querySelector(`[data-index="${revealing.current}"]`)?.scrollIntoView?.({ block: 'nearest' })
    if (scroller.scrollTop === was) revealing.current = null
    else {
      v.scrollOffset = scroller.scrollTop
      redraw()
    }
  })
  // A row's height also changes with no commit of this board: the window is resized, the text made larger.
  useLayoutEffect(() => {
    const box = boxRef.current
    if (!windowed || !box) return
    const ro = new ResizeObserver((rows) => {
      if (rows.some(({ target }) => v.measurementsCache[Number((target as HTMLElement).dataset.index)]?.size !== (target as HTMLElement).offsetHeight)) redraw()
    })
    for (const row of box.children) ro.observe(row)
    return () => ro.disconnect()
  }, [windowed, items, v])

  return {
    drawn: windowed ? items.map((x) => x.index) : keys.map((_, i) => i),
    boxRef,
    boxStyle: windowed ? { position: 'relative', height: v.getTotalSize(), overflowAnchor: 'none' } : undefined,
    row: (i) => ({
      'data-index': i,
      style: windowed ? { position: 'absolute', left: 0, right: 0, top: v.measurementsCache[i].start - v.options.scrollMargin, scrollMarginTop: head } : undefined,
    }),
    reveal: (i) => {
      revealing.current = i
      redraw()
    },
  }
}
