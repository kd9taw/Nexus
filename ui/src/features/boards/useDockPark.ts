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
//   · THE LINE NEVER LEAVES THE TOP OF THE WINDOW FOR THE DOCK. What is written is the dock's height
//     or the room the frame has over the parked line, whichever is less: on a frame too short for
//     both, the line stands at the top of the frame and the dock's upper edge is under it. The sheet
//     stacks the strip over the dock inside a frame (`--board-ftstrip-z`), so where the two do meet
//     it is the dock that is covered, never Stop TX.
//   · A FOCUS CLEARS BOTH. The same height, as rendered, is added to what the frame's scroll padding
//     clears (`--board-dock-clear`), so Tab never stops on a control behind the dock either.
//   · OUTSIDE A BOARD FRAME NOTHING IS WRITTEN, so both variables are unset and today's FT cockpit
//     computes exactly what it did.
// The parked line's height is the strip's own measurement, read off the frame where the strip
// writes it (`--cockpit-ftstrip-park-h`, components/OperateQsoStrip). A frame whose strip writes
// none (every screen but FT) gets neither variable.
import { useLayoutEffect, type RefObject } from 'react'

const PARK_H = '--cockpit-ftstrip-park-h'
export const BOARD_DOCK_H = '--board-dock-h'
export const BOARD_DOCK_CLEAR = '--board-dock-clear'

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
      return
    }
    // The frame's zoom: its rendered box over its layout box. The strip's line is written rendered.
    const z = frame.getBoundingClientRect().height / frame.offsetHeight || 1
    const room = Math.max(0, frame.clientHeight - parkRendered / z)
    const lift = Math.min(dock.offsetHeight, Math.floor(room))
    set(frame, BOARD_DOCK_H, `${lift}px`)
    set(frame, BOARD_DOCK_CLEAR, `${Math.ceil(lift * z)}px`)
  }
  // After every render: the strip writes its line in its own layout effect, which runs before this
  // one (a child's effects run first).
  useLayoutEffect(apply)
  useLayoutEffect(() => {
    const frame = ref.current
    if (!frame || !on) return
    const observers: Array<{ disconnect(): void }> = []
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(apply)
      ro.observe(frame)
      for (const child of Array.from(frame.children)) ro.observe(child)
      observers.push(ro)
    }
    // The strip re-measures its line without this component rendering (a resize, an alarm cell):
    // the frame's own style attribute is where that lands.
    if (typeof MutationObserver !== 'undefined') {
      const mo = new MutationObserver(apply)
      mo.observe(frame, { attributes: true, attributeFilter: ['style'] })
      observers.push(mo)
    }
    return () => {
      for (const o of observers) o.disconnect()
      set(frame, BOARD_DOCK_H, null)
      set(frame, BOARD_DOCK_CLEAR, null)
    }
    // `apply` reads only the ref and the DOM; the observers are set up once per mount.
  }, [ref, on])
}
