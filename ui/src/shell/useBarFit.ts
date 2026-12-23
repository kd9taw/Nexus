// WHAT LEAVES A FULL BAR, AND IN WHAT ORDER — the global bar's fit level.
//
// The bar is one line of things at their natural widths plus one grower (the status lane). When the
// line cannot hold them, they give way in a fixed order, one level at a time:
//   0  everything
//   1  the version text is gone
//   2  the NOW chips keep their three verdicts (band, getting out, need); the feeds and the
//      propagation source fold behind the Now button (an arrow: its word gives its room to the
//      Dashboard switch), and the Dashboard switch becomes its icon
//   3  every NOW chip is behind the "Now" button
//   4  the dial readout is shortened
//   5  the bar's spacing is tightened
//   6  the brand word is gone (the last thing that is not a reading or a control), and the UTC
//      clock's unit word with it (its tooltip keeps it)
//   7  only in a window on a profile's own logbook: the LOG tag leaves the line and stands in the
//      grid's place under the call, so the line needs no more than it does with no tag
// The callsign, the areas, the TX lamp, CAT, UTC and the Dashboard switch are never part of it: the
// switch stays in the line at every level, as its icon from level 2. If level 6 still does not
// fit (a small window, a long language, two radios and a second clock), the bar wraps onto another
// line: it is never cut and never scrolls.
//
// What it guarantees:
//   · THE LEVEL IS A FUNCTION OF WHAT IS ON SCREEN: it is the lowest level whose content fits, found
//     by drawing from level 0 up and measuring each (`neededWidth` against the bar's own width), all
//     before the browser paints, so no frame shows a level that does not fit. There is no remembered width and no estimate, so it cannot drift or oscillate.
//   · IT IS TAKEN AGAIN only when the bar's width or its content's width really changed (a resize, a
//     chip's words, the language), not on every render: the status lane and anything else marked
//     `data-fit-floor` count as their floor, so a message arriving never changes the level.
//   · WHERE NOTHING IS MEASURABLE (jsdom, a hidden window) the level is 0: every item is in the DOM.
//
// THE SECOND ROW IS FITTED BY THE SAME RULE, on the screens whose row carries the four transmit
// buttons (ShellBars `SectionRow`), so the slot timing never pushes those buttons onto another line:
//   0  the slot timing (the countdown, the clock chip with Repair clock, DT) is in the line
//   1  the area's own word at the row's left end is gone (it is drawn from lg up, and the area is
//      already the lit button in the bar above)
//   2  the slot timing is behind one button whose face is the clock chip
//   3  the button's face is the chip's dot alone and the tools' spacing is tightened, so the row
//      needs no more width than it does with no slot timing in it
//   4  the Settings gear leaves the row and is the Help menu's first item instead
// Past that the row wraps exactly where it would with no slot timing and no gear at all, so the gear
// can never be what pushes the transmit buttons onto another line. Every OTHER row (FT's, the screens
// with no transmit buttons, and the transmit rows below md, where the timing is not drawn) has one
// level of its own: the gear leaves the row (ROW_FIT_PLAIN).
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { flushSync } from 'react-dom'

/** The level from which each thing gives way (see the header). */
export const FIT = { noVersion: 1, foldRest: 2, foldAll: 3, shortDial: 4, tight: 5, noBrand: 6, logUnderCall: 7 } as const
export const FIT_MAX = FIT.noBrand
/** The second row's levels (see the header). */
export const ROW_FIT = { noLabel: 1, fold: 2, tight: 3, gearInHelp: 4 } as const
/** Every other row's one level (FT's, the screens with no transmit buttons, the transmit rows below
 *  md): the gear leaving the row for the Help menu's first item. */
export const ROW_FIT_PLAIN = { gearInHelp: 1 } as const

/** The width the bar's children need on one line, in the bar's own layout px: each child at its
 *  drawn width (a `data-fit-floor` child at its minimum, which is all it insists on), their margins,
 *  the gaps between them and the bar's padding. A `data-fit-content` child is a line of its own
 *  things that grows or wraps in the room it is given (the second row's sections and tools): it
 *  counts as what those need on one line, by the same sum and a px over, not as the box it was
 *  drawn in. */
export function neededWidth(bar: HTMLElement): number {
  // Under the app's zoom a rect is in visual px and `clientWidth` in layout px: one ratio converts.
  const rect = bar.getBoundingClientRect().width
  const scale = rect > 0 && bar.offsetWidth > 0 ? rect / bar.offsetWidth : 1
  const px = (v: string) => parseFloat(v) || 0
  const line = (box: HTMLElement): number => {
    const style = getComputedStyle(box)
    let sum = px(style.paddingLeft) + px(style.paddingRight)
    let n = 0
    const count = (els: Element[]) => {
      for (const el of els as HTMLElement[]) {
        const s = getComputedStyle(el)
        if (s.display === 'none' || s.position === 'absolute' || s.position === 'fixed') continue
        // A child with no box of its own (the areas' nav on the narrowest window) stands in the bar's
        // line as its children do: each of them is an item of the line.
        if (s.display === 'contents') {
          count(Array.from(el.children))
          continue
        }
        // A content line is counted a px over. The half px the fit allows is for a line whose grower
        // was drawn into the free room, where a fit reads as exactly full; a line asked what it needs
        // has no such grower, and the browser breaks it the moment its things exceed it by any
        // fraction, so there a line full to within a px counts as not fitting.
        const own = el.hasAttribute('data-fit-floor')
          ? px(s.minWidth)
          : el.hasAttribute('data-fit-content')
            ? line(el) + 1
            : el.getBoundingClientRect().width / scale
        sum += own + px(s.marginLeft) + px(s.marginRight)
        n++
      }
    }
    count(Array.from(box.children))
    return sum + px(style.columnGap) * Math.max(0, n - 1)
  }
  return line(bar)
}

/** What a line that CUTS needs (Phone's transmit strip, CockpitTxStrip `ReadingsLine`): its own width, plus how far its
 *  parts reach past its end and what each part holds reaches past that part's end. For a line whose parts shrink and clip
 *  in the sheet, where a sum of drawn widths always reads as full. From the boxes' edges, in fractions of a px: a scroll
 *  width is a whole number, and a part cut by 1.2 px read as cut by 1. It never reads less than the line's own width, so
 *  what SHRINKS on the line is not seen in it, and nor is what a `data-fit-floor` child holds (words that take only spare room): the caller's `words` must change with what the line holds. */
export function cutWidth(bar: HTMLElement): number {
  const rect = bar.getBoundingClientRect()
  const scale = rect.width > 0 && bar.offsetWidth > 0 ? rect.width / bar.offsetWidth : 1
  const reach = (el: Element): number => Array.from(el.children).reduce((r, c) => Math.max(r, c.getBoundingClientRect().right, c.hasAttribute('data-fit-floor') ? 0 : reach(c)), 0)
  let over = 0
  for (const part of Array.from(bar.children)) {
    const end = part.getBoundingClientRect().right
    over += Math.max(0, end - rect.right) + Math.max(0, reach(part) - end)
  }
  return bar.clientWidth + over / scale
}

/** The bar's fit level (see the header). `words` is anything whose change re-words the bar (the
 *  language): the fit is taken again from level 0 when it changes. `max` is the last level there is:
 *  the global bar's six, or the one level of the second row (ShellBars `SectionRow`), which is fitted
 *  by the same rule. `onSettle` hears the level a fit ends at, before paint: the levels drawn on the
 *  way up are only measured, and a thing that folds can keep what it holds open across them (the
 *  row's timing panel) and decide only on the level that stays. `needed` is how the bar's need is measured:
 *  a line that cuts what it cannot hold passes `cutWidth`. `onSettle` may hear one settle more than once
 *  (while an update of a lower priority waits, every render hands this hook a new fit, and it settles
 *  again), so it sets state only where that changes something: a set to the same value still renders
 *  again, which settles again, with no end. */
export function useBarFit(bar: RefObject<HTMLElement>, words: string, max: number = FIT_MAX, onSettle?: (level: number) => void, needed: (bar: HTMLElement) => number = neededWidth): number {
  const [fit, setFit] = useState({ level: 0, pass: 0 })
  // What the last settled fit measured: the bar's width and what its content needed at that level.
  const settled = useRef('')
  const signature = (el: HTMLElement) => `${el.clientWidth}|${Math.round(needed(el))}`
  const again = () => setFit((f) => ({ level: 0, pass: f.pass + 1 }))
  // The bar's width when the first level of this fit was drawn, and whether this fit is a second look (below).
  const from = useRef(0)
  const retried = useRef(false)

  const first = useRef(true)
  useLayoutEffect(() => {
    if (first.current) first.current = false
    else again()
  }, [words])

  // One step: this level is drawn; if it does not fit, draw the next. A state set in a layout effect
  // renders again before paint, so the steps up to the level that fits are never seen.
  useLayoutEffect(() => {
    const el = bar.current
    if (!el) return
    if (fit.level === 0) from.current = el.clientWidth
    // Where nothing is measurable (jsdom, a hidden window) the line has no width to compare with, and
    // the level stays: padding and the px a content line is counted over are not a measurement.
    if (fit.level < max && el.clientWidth > 0 && needed(el) > el.clientWidth + 0.5) {
      setFit((f) => ({ ...f, level: f.level + 1 }))
      return
    }
    settled.current = signature(el)
    onSettle?.(fit.level)
    // A bar that was narrower while its levels were drawn settled a level too far, and nothing need change size after that: the
    // rest of the screen was not fitted yet and a scrollbar stood beside it (another bar can take more steps to its level than
    // this one). So once everything is fitted, still before the browser paints, the bar that has another width than its first
    // level had is measured once more, no more.
    if (retried.current) {
      retried.current = false
      return
    }
    let live = true
    queueMicrotask(() => {
      if (!live || el.clientWidth === from.current) return
      retried.current = true
      flushSync(again)
    })
    return () => {
      live = false
    }
  }, [bar, fit, max])

  // The bar or one of its children changed size: if that changed what was measured, fit again.
  const observer = useRef<ResizeObserver | null>(null)
  const watched = useRef(new WeakSet<Element>())
  useEffect(() => {
    if (typeof ResizeObserver === 'undefined') return
    observer.current = new ResizeObserver(() => {
      const el = bar.current
      if (el && signature(el) !== settled.current) again()
    })
    watched.current = new WeakSet()
    return () => observer.current?.disconnect()
  }, [bar])
  // Children come and go with the station's state (the operator chip, a second radio): each is
  // watched from the render it first appears in.
  useEffect(() => {
    const el = bar.current
    const ro = observer.current
    if (!el || !ro) return
    for (const node of [el, ...Array.from(el.children)]) {
      if (watched.current.has(node)) continue
      watched.current.add(node)
      ro.observe(node)
    }
  })
  return fit.level
}
