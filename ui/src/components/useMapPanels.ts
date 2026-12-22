// THE PANELS STANDING OVER A MAP (Layers, Propagation, the chips, a card), as boxes in the map's own layout px, so
// that the callsign tag is not placed where one would hide it (features/ownStationTag). Measured when a panel comes,
// goes, folds or grows, never while the map draws: a read of the layout in a draw would be paid on every redraw.
import { useEffect, useState, type RefObject } from 'react'
import type { Box } from '../features/ownStationTag'

/** The panels are `wrap`'s own children. The map's canvases, the hover card (it comes and goes with the pointer) and
 *  a child as large as the map (the street map, the globe) are not panels. `ready` is whether
 *  `wrap` is on the page; `size` is the map's own, as its owner measures it: a panel held to the right or the foot
 *  moves with it. */
export function useMapPanels(wrap: RefObject<HTMLElement | null>, ready: boolean, size: { w: number; h: number }): Box[] {
  const [boxes, setBoxes] = useState<Box[]>([])
  useEffect(() => {
    const el = wrap.current
    if (!el) return
    const isPanel = (n: Node): n is HTMLElement =>
      n instanceof HTMLElement && n.tagName !== 'CANVAS' && !n.classList.contains('map-hover')
    const read = () => {
      const m = el.getBoundingClientRect()
      // The UI zoom scales a client rect and not `clientWidth`, which is the space the map is drawn in.
      const z = m.width > 0 ? el.clientWidth / m.width : 1
      const next = [...el.children].filter(isPanel).flatMap((c) => {
        const r = c.getBoundingClientRect()
        if (r.width === 0 || r.height === 0 || (r.width >= m.width * 0.95 && r.height >= m.height * 0.95)) return []
        return [{ x0: (r.left - m.left) * z, y0: (r.top - m.top) * z, x1: (r.right - m.left) * z, y1: (r.bottom - m.top) * z }]
      })
      setBoxes((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next))
    }
    // A ResizeObserver calls back after layout, once for each panel it starts on and again when one is taken away.
    const ro = new ResizeObserver(read)
    for (const c of el.children) if (isPanel(c)) ro.observe(c)
    const mo = new MutationObserver((records) => {
      for (const r of records) for (const n of r.addedNodes) if (isPanel(n)) ro.observe(n)
    })
    mo.observe(el, { childList: true })
    return () => {
      ro.disconnect()
      mo.disconnect()
    }
  }, [wrap, ready, size])
  return boxes
}
