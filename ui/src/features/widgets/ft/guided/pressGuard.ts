// A PRESS ON A ROW THAT HAS JUST MOVED IS NOT TAKEN — the Guided board's Call and Answer, each of which starts a
// transmission to the station on its row.
//
// WHY: a list's rows move on the screen without the pointer moving. A station leaves Workable and the rows under it
// slide up one; a contact starts or ends and the card above the lists changes height (one line idle, the full card
// in a contact: about 84 px at the comfort floor, 22 px on a phone), so the whole list moves. A press aimed at one
// station a moment before then lands on another station's button, and that station is called.
//
// THE RULE: a press (pointerdown) on a row whose on-screen position changed within the last `SHIFT_MS` is ignored,
// and the row says so for `MARK_MS` ("moved, press again") rather than doing nothing silently. A press by keyboard
// (Enter or Space on the focused button) has no pointerdown and is never ignored: focus stays on the element, and the
// element stays with its station (rows are keyed by call), so a keyboard press cannot land on another station.
//
// HOW, AND WHY THIS WAY: by the row's own on-screen box, compared with the box it had when last sampled. A stamp of
// "something changed layout" would have to know every cause (the card is another widget; a phone-sized frame scrolls,
// so a growing card moves the list without resizing it; a row leaving changes no size at all), and an unknown cause
// would let a press through. The box knows the result, whatever the cause. Samples are taken:
//   · at the press itself, before the check, so a move not yet sampled still counts (stamped now: ignored);
//   · after every render of the list (a row added, removed or reordered), in the commit, before the paint;
//   · on the next animation frame after a layout change in the board (a MutationObserver on the board frame, for
//     elements added or removed and `class`/`hidden` changes: the card swapping its idle line for the full card, a
//     sibling list growing) and after the list resizes (ResizeObserver), so a move that settled long ago is not
//     mistaken for a new one at the press. Not on `style` changes: the TX meters restyle every frame on the air, and
//     a guard that measured every row on each of them would do so for nothing. A move by style alone that no
//     observer sees is still caught at the press (the safe direction: one press refused, never a wrong station).
// Scrolling re-takes the boxes WITHOUT stamping, whichever scroller moved: the list's own (inside it: the rows are in
// a scroller of their own) or one that holds it (a phone-sized frame). The operator moved it and sees it move; a
// press after a scroll of the list itself was refused once, every time, until this was said. BUT NOT EVERY SCROLL IS
// THE OPERATOR'S: the browser scrolls a scroller itself when its range shrinks under its scroll position (the list
// grows while scrolled near its end: the card above shrinks, a pane is hidden, the window or the UI scale grows) and
// fires a scroll event for it, in the frame's scroll steps, before this guard's animation frame. Taken as the
// operator's, that scroll would record the rows it moved as settled, and the station that slid under the pointer
// would be called. So a scroll counts as the operator's only when the scroller's own place, viewport and content are
// what the last sample saw (`scrollBox`); a scroll with any of them changed, or of a scroller the last sample did not
// see, stamps what moved (one press refused, never a wrong station). A row seen for the first time after the first
// sample is stamped as moved (it appeared under the pointer); the first sample stamps nothing.
//
// A DOUBLE-CLICK ON A ROW is the same press: the gesture works the row its first press landed on (useFirstClick), so
// a first press on a row that had just moved drops the double-click and marks the row, as Call does.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'

/** How long after a row moved a press on it is ignored (ms). */
export const SHIFT_MS = 400
/** How long an ignored press marks its row (ms). */
export const MARK_MS = 1500
/** The attribute a guarded row carries its key in. */
const ATTR = 'data-gd-key'

/** What a scroller's scroll position rests on: its place on the screen, its viewport and its content. An operator's
 *  scroll changes none of them; a scroll the browser made by clamping follows a change in one. The document's
 *  scroller is read without its place (its box moves with its own scroll). */
const scrollBox = (el: Element): string => {
  const sizes = `${el.clientWidth},${el.clientHeight},${el.scrollWidth},${el.scrollHeight}`
  if (el === document.scrollingElement) return sizes
  const q = el.getBoundingClientRect()
  return `${q.left},${q.top},${sizes}`
}

export interface ShiftGuard {
  /** On the list's outer element (it holds every guarded row). */
  ref: (el: HTMLElement | null) => void
  /** Spread on a guarded row. */
  rowProps: (key: string) => { [ATTR]: string }
  /** On the guarded button's pointerdown. */
  onPress: (key: string) => void
  /** In the guarded button's click: true to act; false when this press was ignored (the row is marked). */
  allow: (key: string) => boolean
  /** On a row's own first press of a gesture (mousedown, click count 1, not on a button in it). */
  onFirstPress: (key: string) => void
  /** In the row's double-click: true to act; false when its first press was ignored (the row is marked). */
  allowDouble: (key: string) => boolean
  /** The row marked now ("moved, press again"), or null. */
  marked: string | null
}

/** A press, as the guard read it. */
interface Press {
  key: string
  blocked: boolean
  at: number
}

export function useShiftGuard(): ShiftGuard {
  const [root, setRoot] = useState<HTMLElement | null>(null)
  const seen = useRef(new Map<string, { x: number; y: number }>())
  const moved = useRef(new Map<string, number>())
  const sampled = useRef(false)
  const scrollers = useRef(new Map<Element, string>())
  const pressed = useRef<Press | null>(null)
  const first = useRef<Press | null>(null)
  const [marked, setMarked] = useState<string | null>(null)

  const sample = useCallback(
    (stamp: boolean) => {
      if (!root) return
      const now = Date.now()
      const next = new Map<string, { x: number; y: number }>()
      // Every element a row's box can be scrolled by (each ancestor of a row, up to the document), as it stands now.
      const boxes = new Map<Element, string>()
      for (const row of root.querySelectorAll<HTMLElement>(`[${ATTR}]`)) {
        for (let el = row.parentElement; el && !boxes.has(el); el = el.parentElement) boxes.set(el, scrollBox(el))
        const key = row.getAttribute(ATTR) ?? ''
        const q = row.getBoundingClientRect()
        const at = { x: q.left, y: q.top }
        const was = seen.current.get(key)
        if (stamp && sampled.current && (!was || Math.abs(was.x - at.x) > 0.5 || Math.abs(was.y - at.y) > 0.5)) moved.current.set(key, now)
        next.set(key, at)
      }
      seen.current = next
      scrollers.current = boxes
      sampled.current = true
    },
    [root],
  )

  // After every render of the list.
  useLayoutEffect(() => sample(true))

  // After any DOM change in the board, a resize of the list, or a scroll of what holds it.
  useEffect(() => {
    if (!root) return
    let frame = 0
    const later = () => {
      if (!frame) frame = requestAnimationFrame(() => {
        frame = 0
        sample(true)
      })
    }
    const mo = new MutationObserver(later)
    mo.observe(root.closest('.board-frame') ?? document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'hidden'] })
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(later)
    ro?.observe(root)
    const onScroll = (e: Event) => {
      const t = e.target === document ? document.scrollingElement : e.target
      if (!(t instanceof Element) || !(t.contains(root) || root.contains(t))) return
      const was = scrollers.current.get(t)
      sample(was === undefined || was !== scrollBox(t))
    }
    document.addEventListener('scroll', onScroll, true)
    window.addEventListener('resize', later)
    return () => {
      if (frame) cancelAnimationFrame(frame)
      mo.disconnect()
      ro?.disconnect()
      document.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('resize', later)
    }
  }, [root, sample])

  // The mark clears itself.
  useEffect(() => {
    if (marked == null) return
    const t = setTimeout(() => setMarked(null), MARK_MS)
    return () => clearTimeout(t)
  }, [marked])

  const press = (key: string): Press => {
    sample(true)
    const now = Date.now()
    // Wall-clock ms (a clock stepped backwards makes the age negative, and the press acts rather than wait).
    const age = now - (moved.current.get(key) ?? Number.NEGATIVE_INFINITY)
    return { key, blocked: age >= 0 && age < SHIFT_MS, at: now }
  }
  const allowed = (p: Press | null, key: string): boolean => {
    // A click with no press of its own (the keyboard), or one whose press was long ago, acts.
    if (!p || p.key !== key || Date.now() - p.at > 2000 || !p.blocked) return true
    setMarked(key)
    return false
  }
  return {
    ref: setRoot,
    rowProps: (key) => ({ [ATTR]: key }),
    onPress: (key) => {
      pressed.current = press(key)
    },
    allow: (key) => {
      const p = pressed.current
      pressed.current = null
      return allowed(p, key)
    },
    onFirstPress: (key) => {
      first.current = press(key)
    },
    allowDouble: (key) => {
      const p = first.current
      first.current = null
      return allowed(p, key)
    },
    marked,
  }
}
