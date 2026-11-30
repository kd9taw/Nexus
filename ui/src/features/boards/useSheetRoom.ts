// THE ROOM AN ANCHORED SHEET MAY TAKE — the height between the foot of a frame's transmit strip and the top of its
// dock, in layout px, written on the sheet as `--sheet-room`. Measured, because CSS cannot read a sibling's box;
// read again on every resize and every scroll of the frame.
//
// WHAT THIS HOOK GUARANTEES
//   · WITH NO MEASUREMENT THE SHEET HAS NO HEIGHT. The variable is written only from a real measurement, and the
//     sheet's rule caps its height at the variable with a fallback of nothing (cockpit-panes.css `.frame-sheet`): a
//     sheet whose frame, strip or dock cannot be found never grows over either.
//   · THE ROOM IS NEVER MORE THAN THE CANVAS SHOWS: the strip's foot to the dock's top as they stand on screen now,
//     so a parked strip or dock is cleared too.
// (The log form's room in the Phone, CW and keyboard docks is measured the same way by their own older copies of
// this, which are left as they are.)
import { useLayoutEffect, type RefObject } from 'react'

export const SHEET_ROOM = '--sheet-room'

/** The room between `strip` and `dock` in layout px for an element whose rendered and layout widths are given. Pure. */
export function sheetRoom(stripBottom: number, dockTop: number, renderedW: number, layoutW: number): number {
  const k = renderedW > 0 && layoutW > 0 ? layoutW / renderedW : 1
  return Math.max(0, Math.floor((dockTop - stripBottom) * k))
}

/** Keep `--sheet-room` on the sheet `ref` while `open` (see the header). */
export function useSheetRoom(ref: RefObject<HTMLElement | null>, open: boolean) {
  useLayoutEffect(() => {
    const el = ref.current
    const frame = el?.closest('main')
    if (!open || !el || !frame) return
    const apply = () => {
      const strip = frame.querySelector<HTMLElement>(':scope > .cockpit-ftstrip, :scope > .cockpit-txstrip')
      const dock = frame.querySelector<HTMLElement>(':scope > .cockpit-txdock')
      if (!strip || !dock) {
        el.style.removeProperty(SHEET_ROOM)
        return
      }
      const room = sheetRoom(strip.getBoundingClientRect().bottom, dock.getBoundingClientRect().top, el.getBoundingClientRect().width, el.offsetWidth)
      const px = `${room}px`
      if (el.style.getPropertyValue(SHEET_ROOM) !== px) el.style.setProperty(SHEET_ROOM, px)
    }
    apply()
    frame.addEventListener('scroll', apply, { passive: true })
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(apply)
    ro?.observe(frame)
    for (const child of Array.from(frame.children)) ro?.observe(child)
    return () => {
      frame.removeEventListener('scroll', apply)
      ro?.disconnect()
      el.style.removeProperty(SHEET_ROOM)
    }
  }, [ref, open])
}
