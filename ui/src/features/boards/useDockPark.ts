// WHAT IS PARKED AT THE FOOT OF AN OPERATING FRAME, AND THE ROOM IT LEAVES FT'S STRIP. Where a board
// frame scrolls, its dock parks at the foot (cockpit-panes.css `.cockpit-txdock`, sticky), and so
// does the first line of FT's QSO strip, the line with Stop TX (`.cockpit-ftstrip`). Today's FT
// cockpit has no dock, so that strip parks at the very foot; in a frame the dock is there, comes
// later in the frame and painted over the parked line: Stop TX, Tune and TX On under the dock's send
// box, taking no click (measured in Chrome at 780×438).
//
// WHAT THIS HOOK GUARANTEES, for a frame whose strip parks a line that way
//   · THE LINE PARKS ABOVE THE DOCK. The dock's height is written on the frame as a placement input
//     (`--board-dock-h`, layout px: CSS cannot read a sibling's box), and the strip's sticky offset
//     reads it. The other screens' strip (components/CockpitTxStrip) measures the dock itself and
//     reads its own variable, so nothing changes for it.
//     Where both fit, the two cannot overlap, by construction: the line's foot is the dock's top.
//     The strip keeps its level, the dock's own, so the dock (later in the frame) still paints over
//     the rest of the strip that waits under the line, as the window's foot hides it in the cockpit.
//   · THE LINE NEVER LEAVES THE TOP OF THE WINDOW FOR THE DOCK. What is written is the dock's height
//     or the room the frame has over the parked line, whichever is less. On a frame too short for
//     both, the line stands at the top of the frame, inside the dock's box; THERE, AND ONLY THERE,
//     the strip is stacked over the dock (`--board-ftstrip-z`, over a dock lifted for its macro
//     editor too), so it is the dock that is covered and never Stop TX. The whole strip is over the
//     dock in that state, which is the price: a dock nearly as tall as its frame has to fold, as
//     the keyboard docks do, and that is the dock's to do.
//   · A FOCUS CLEARS BOTH. The same height, as rendered, is added to what the frame's scroll padding
//     clears (`--board-dock-clear`), so Tab never stops on a control behind the dock either.
//   · OUTSIDE A BOARD FRAME NOTHING IS WRITTEN, so all three variables are unset and today's FT cockpit
//     computes exactly what it did.
// The parked line's height is the strip's own measurement, read off the frame where the strip
// writes it (`--cockpit-ftstrip-park-h`, components/OperateQsoStrip). A frame whose strip writes
// none (every screen but FT) gets neither variable.
import { useLayoutEffect, type RefObject } from 'react'

const PARK_H = '--cockpit-ftstrip-park-h'
export const BOARD_DOCK_H = '--board-dock-h'
export const BOARD_DOCK_CLEAR = '--board-dock-clear'
export const BOARD_FTSTRIP_Z = '--board-ftstrip-z'
/** Over the dock (4) and over a dock lifted for its macro editor (5): cockpit-panes.css. */
const OVER_DOCK = '6'

function set(el: HTMLElement, name: string, value: string | null) {
  if (value == null) {
    if (el.style.getPropertyValue(name) !== '') el.style.removeProperty(name)
  } else if (el.style.getPropertyValue(name) !== value) el.style.setProperty(name, value)
}

/** Measure the frame's dock (its last child, by the frame's own fixed order) and write the two
 *  placement inputs. `on`: the frame is an operating frame. */
export function useDockPark(ref: RefObject<HTMLElement | null>, on: boolean) {
  const apply = () => {
    const frame = ref.current
    if (!frame) return
    const dock = on ? frame.lastElementChild : null
    const parkRendered = parseFloat(frame.style.getPropertyValue(PARK_H)) || 0
    if (!(dock instanceof HTMLElement) || parkRendered <= 0 || frame.offsetHeight === 0 || getComputedStyle(dock).position !== 'sticky') {
      set(frame, BOARD_DOCK_H, null)
      set(frame, BOARD_DOCK_CLEAR, null)
      set(frame, BOARD_FTSTRIP_Z, null)
      return
    }
    // The frame's zoom: its rendered box over its layout box. The strip's line is written rendered.
    const z = frame.getBoundingClientRect().height / frame.offsetHeight || 1
    const room = Math.max(0, frame.clientHeight - parkRendered / z)
    const lift = Math.min(dock.offsetHeight, Math.floor(room))
    set(frame, BOARD_DOCK_H, `${lift}px`)
    set(frame, BOARD_DOCK_CLEAR, `${Math.ceil(lift * z)}px`)
    set(frame, BOARD_FTSTRIP_Z, lift < dock.offsetHeight ? OVER_DOCK : null)
  }
  // After every render: the strip writes its line in its own layout effect, which runs before this
  // one (a child's effects run first).
  useLayoutEffect(apply)
  useLayoutEffect(() => {
    const frame = ref.current
    if (!frame || !on) return
    const observers: Array<{ disconnect(): void }> = []
    // The frame and whatever its children are NOW. React may replace the dock's element (a new key, a
    // new root type): an observer left on the old one would never hear the new dock grow, and the
    // height written here would go stale under a taller dock, which is the defect this hook exists
    // to remove. So the children are observed again whenever the frame's child list changes.
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(apply) : null
    const watch = () => {
      if (!ro) return
      ro.disconnect()
      ro.observe(frame)
      for (const child of Array.from(frame.children)) ro.observe(child)
    }
    watch()
    if (ro) observers.push(ro)
    // The strip re-measures its line without this component rendering (a resize, an alarm cell):
    // the frame's own style attribute is where that lands.
    if (typeof MutationObserver !== 'undefined') {
      const mo = new MutationObserver((records) => {
        if (records.some((r) => r.type === 'childList')) watch()
        apply()
      })
      mo.observe(frame, { attributes: true, attributeFilter: ['style'], childList: true })
      observers.push(mo)
    }
    return () => {
      for (const o of observers) o.disconnect()
      set(frame, BOARD_DOCK_H, null)
      set(frame, BOARD_DOCK_CLEAR, null)
      set(frame, BOARD_FTSTRIP_Z, null)
    }
    // `apply` reads only the ref and the DOM; the observers are set up once per mount.
  }, [ref, on])
}
