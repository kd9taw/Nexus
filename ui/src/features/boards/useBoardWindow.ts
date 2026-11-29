// THE WINDOW A BOARD IS DRAWN FOR — the size class `useViewport` publishes, and the canvas's own
// width and em. Read, never computed a second time: the class is the one on <html>, so a board and
// the stylesheet cannot disagree about the window.
//
// The canvas is MEASURED rather than taken from the window, because a canvas is not the window: a
// side stage, a rail or a pop-out makes it narrower. A hidden or mid-layout canvas (0×0: a
// keep-alive host, a view switch) keeps the width it last had, so being hidden never costs a
// one-column flash on the way back. Before the first measurement the width is unknown and the
// engine merges nothing (boardGrid `resolveLayout`); the canvas scrolls, so that is safe.
import { useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { useViewportClass } from '../../useViewport'
import type { BoardWindow } from './boardGrid'

export function useBoardWindow<T extends HTMLElement>(): { ref: RefObject<T>; win: BoardWindow } {
  const ref = useRef<T>(null)
  const tier = useViewportClass()
  const [box, setBox] = useState<{ width: number | null; fontPx: number }>({ width: null, fontPx: 16 })

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    let raf = 0
    const measure = () => {
      const width = el.clientWidth
      if (width < 2) return
      const fontPx = parseFloat(getComputedStyle(el).fontSize) || 16
      setBox((cur) => (cur.width === width && cur.fontPx === fontPx ? cur : { width, fontPx }))
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => {
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(measure)
    })
    ro.observe(el)
    return () => {
      cancelAnimationFrame(raf)
      ro.disconnect()
    }
  }, [])

  const win = useMemo<BoardWindow>(() => ({ tier, width: box.width, fontPx: box.fontPx }), [tier, box])
  return { ref, win }
}
