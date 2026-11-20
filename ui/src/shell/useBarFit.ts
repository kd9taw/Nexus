// WHAT LEAVES A FULL BAR, AND IN WHAT ORDER — the global bar's fit level.
//
// The bar is one line of things at their natural widths plus one grower (the status lane). When the
// line cannot hold them, they give way in a fixed order, one level at a time:
//   0  everything
//   1  the version text is gone
//   2  the NOW chips keep their three verdicts (band, getting out, need); the feeds, the propagation
//      source and the dashboard rail's switch fold behind a "Now" button
//   3  every NOW chip is behind the "Now" button
//   4  the dial readout is shortened
//   5  the bar's spacing is tightened
//   6  the brand word is gone (the last thing that is not a reading or a control)
// The callsign, the areas, the TX lamp, CAT and UTC are never part of it. If level 6 still does not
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
import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'

/** The level from which each thing gives way (see the header). */
export const FIT = { noVersion: 1, foldRest: 2, foldAll: 3, shortDial: 4, tight: 5, noBrand: 6 } as const
export const FIT_MAX = FIT.noBrand

/** The width the bar's children need on one line, in the bar's own layout px: each child at its
 *  drawn width (a `data-fit-floor` child at its minimum, which is all it insists on), their margins,
 *  the gaps between them and the bar's padding. */
export function neededWidth(bar: HTMLElement): number {
  const style = getComputedStyle(bar)
  const px = (v: string) => parseFloat(v) || 0
  // Under the app's zoom a rect is in visual px and `clientWidth` in layout px: one ratio converts.
  const rect = bar.getBoundingClientRect().width
  const scale = rect > 0 && bar.offsetWidth > 0 ? rect / bar.offsetWidth : 1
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
      const own = el.hasAttribute('data-fit-floor') ? px(s.minWidth) : el.getBoundingClientRect().width / scale
      sum += own + px(s.marginLeft) + px(s.marginRight)
      n++
    }
  }
  count(Array.from(bar.children))
  return sum + px(style.columnGap) * Math.max(0, n - 1)
}

/** The bar's fit level (see the header). `words` is anything whose change re-words the bar (the
 *  language): the fit is taken again from level 0 when it changes. */
export function useBarFit(bar: RefObject<HTMLElement>, words: string): number {
  const [fit, setFit] = useState({ level: 0, pass: 0 })
  // What the last settled fit measured: the bar's width and what its content needed at that level.
  const settled = useRef('')
  const signature = (el: HTMLElement) => `${el.clientWidth}|${Math.round(neededWidth(el))}`
  const again = () => setFit((f) => ({ level: 0, pass: f.pass + 1 }))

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
    if (fit.level < FIT_MAX && neededWidth(el) > el.clientWidth + 0.5) {
      setFit((f) => ({ ...f, level: f.level + 1 }))
      return
    }
    settled.current = signature(el)
  }, [bar, fit])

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
