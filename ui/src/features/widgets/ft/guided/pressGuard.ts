// A PRESS ON A ROW THAT HAS JUST MOVED IS NOT TAKEN — the Guided board's Call and Answer, each of which starts a
// transmission to the station on its row.
//
// WHY: a list's rows move on the screen without the pointer moving. A station leaves Workable and the rows under it
// slide up one; a contact starts or ends and the card above the lists changes height (one line idle, the full card
// in a contact: about 84 px at the comfort floor, 165 px on a phone), so the whole list moves. A press aimed at one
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
//   · on the next animation frame after any DOM change in the board (a MutationObserver on the board frame: the
//     card swapping its idle line for the full card, a sibling list growing) and after the list resizes
//     (ResizeObserver), so a move that settled long ago is not mistaken for a new one at the press.
// Scrolling the list, or a scroller that holds it, re-takes the boxes WITHOUT stamping: the operator moved it and
// sees it move. A row seen for the first time after the first sample is stamped as moved (it appeared under the
// pointer); the first sample stamps nothing.
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'

/** How long after a row moved a press on it is ignored (ms). */
export const SHIFT_MS = 400
/** How long an ignored press marks its row (ms). */
export const MARK_MS = 1500
/** The attribute a guarded row carries its key in. */
const ATTR = 'data-gd-key'

export interface ShiftGuard {
  /** On the list's outer element (it holds every guarded row). */
  ref: (el: HTMLElement | null) => void
  /** Spread on a guarded row. */
  rowProps: (key: string) => { [ATTR]: string }
  /** On the guarded button's pointerdown. */
  onPress: (key: string) => void
  /** In the guarded button's click: true to act; false when this press was ignored (the row is marked). */
  allow: (key: string) => boolean
  /** The row marked now ("moved, press again"), or null. */
  marked: string | null
}

export function useShiftGuard(): ShiftGuard {
  const [root, setRoot] = useState<HTMLElement | null>(null)
  const seen = useRef(new Map<string, { x: number; y: number }>())
  const moved = useRef(new Map<string, number>())
  const sampled = useRef(false)
  const pressed = useRef<{ key: string; blocked: boolean; at: number } | null>(null)
  const [marked, setMarked] = useState<string | null>(null)

  const sample = useCallback(
    (stamp: boolean) => {
      if (!root) return
      const now = Date.now()
      const next = new Map<string, { x: number; y: number }>()
      for (const row of root.querySelectorAll<HTMLElement>(`[${ATTR}]`)) {
        const key = row.getAttribute(ATTR) ?? ''
        const q = row.getBoundingClientRect()
        const at = { x: q.left, y: q.top }
        const was = seen.current.get(key)
        if (stamp && sampled.current && (!was || Math.abs(was.x - at.x) > 0.5 || Math.abs(was.y - at.y) > 0.5)) moved.current.set(key, now)
        next.set(key, at)
      }
      seen.current = next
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
    mo.observe(root.closest('.board-frame') ?? document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'style', 'hidden'] })
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(later)
    ro?.observe(root)
    const onScroll = (e: Event) => {
      const t = e.target
      if (t === document || (t instanceof Node && t.contains(root))) sample(false)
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

  return {
    ref: setRoot,
    rowProps: (key) => ({ [ATTR]: key }),
    onPress: (key) => {
      sample(true)
      const now = Date.now()
      // Wall-clock ms (a clock stepped backwards makes the age negative, and the press acts rather than wait).
      const age = now - (moved.current.get(key) ?? Number.NEGATIVE_INFINITY)
      pressed.current = { key, blocked: age >= 0 && age < SHIFT_MS, at: now }
    },
    allow: (key) => {
      const p = pressed.current
      pressed.current = null
      // A click with no pointerdown of its own (the keyboard), or one whose press was long ago, acts.
      if (!p || p.key !== key || Date.now() - p.at > 2000 || !p.blocked) return true
      setMarked(key)
      return false
    },
    marked,
  }
}
