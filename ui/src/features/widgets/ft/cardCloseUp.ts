// FT'S CALLSIGN CARD CLOSED UP WHILE NOBODY IS PICKED — when it may close or open (the card's own option, off as it
// comes; features/widgets/palette `CARD_CLOSE_OPTION`). The board does the closing (features/boards/boardItemEmpty).
//
// WHY IT NEEDS A RULE. A double-click calls the station it lands on, and transmits. The card once came and went the
// moment a station did, the rows of the lists beside it jumped under the pointer, and the second click called another
// station. So the card changes only when no row the operator is about to click can move:
//   · NOT AROUND A CLICK: no button is held, and the last press or release is a second old (longer than the slowest
//     double-click a desktop offers, 900 ms);
//   · NOT WHILE THE MOUSE IS ON ITS WAY: it has stood still for half a second, or has left the window;
//   · NEVER UNDER THE MOUSE: the change is made and measured before the screen is painted, and taken back at once if
//     what is under the pointer is not the same thing at the same place, or its panel not of the same height: a list
//     made higher or lower goes back to its newest line, but only once it notices, after this has measured. So with the
//     mouse on a list the card would move, the card waits until the mouse is elsewhere; on a list that stays put it does
//     not have to;
//   · NOT AS THE HAND SETS OFF: a mouse that begins to move within a fifth of a second of the change was aimed before it (no
//     hand answers the eye sooner), so the change is taken back at that first move, and comes when the mouse is still
//     again. Later than that, the hand has seen where the rows stand now. A finger is seen only as it lands, its whole
//     way to the glass behind it: there it is half a second.
// Nothing here reads the transmitter or the receiver, or works a station.
import { useEffect, useRef, useState } from 'react'
import { flushSync } from 'react-dom'

/** How long the mouse has stood still, and how long the card's own reason has held, before the card changes. */
export const STILL_MS = 500
/** How long after the last press or release the card may change. */
export const CLICK_MS = 1000
/** How soon after the card changed a mouse that sets off takes the change back. */
export const UNSEEN_MS = 200
/** The same for a finger that lands. */
export const UNSEEN_TOUCH_MS = 500

const POINTER = ['pointermove', 'pointerover', 'pointerdown', 'pointerup', 'pointercancel'] as const

interface Mouse {
  /** Where it is; null while it is outside the window, or was never seen. A finger's last touch stays its place. */
  at: { x: number; y: number } | null
  movedAt: number
  pressedAt: number
  down: boolean
  /** The change already found to move what is under it here (`nobody` then), so it is not tried again on the spot. */
  refused: boolean | null
  /** The last change, and how it is taken back. */
  changed: { at: number; back: () => void } | null
}

/** Whether `change` moves what is under the point: made, and measured. (No point, or nothing there: nothing moves.) */
function movesUnder(at: Mouse['at'], change: () => void): boolean {
  const el = at && document.elementFromPoint(at.x, at.y)
  const panel = el?.closest('.board-widget')
  const stands = () => [el, panel].flatMap((e) => { const q = e?.getBoundingClientRect(); return q ? [q.top, q.left, q.height] : [] })
  const was = stands()
  change()
  if (!at || !el) return false
  const is = stands()
  return document.elementFromPoint(at.x, at.y) !== el || is.some((n, i) => Math.abs(n - was[i]) > 0.5)
}

/** Where every scrolled box of the boards stands, and the way back: a list that grows for a moment loses its scroll. */
function keepScroll(): () => void {
  const at = [...document.querySelectorAll('.board-frame, .board-frame *')].filter((e) => e.scrollTop || e.scrollLeft).map((e) => [e, e.scrollTop, e.scrollLeft] as const)
  return () => {
    for (const [e, top, left] of at) {
      e.scrollTop = top
      e.scrollLeft = left
    }
  }
}

/** Whether the card is closed up now. `on`: the operator's switch; `nobody`: the card has no station. As the card is
 *  first drawn there is nothing under the mouse yet, so it starts as it should be. */
export function useCloseUp(on: boolean, nobody: boolean): boolean {
  const [closed, setClosed] = useState(nobody)
  const mouse = useRef<Mouse>({ at: null, movedAt: -Infinity, pressedAt: -Infinity, down: false, refused: null, changed: null })
  const look = useRef(() => {})

  useEffect(() => {
    if (!on) return
    const m = mouse.current
    const place = (at: Mouse['at']) => {
      if (at?.x === m.at?.x && at?.y === m.at?.y) return
      m.at = at
      m.movedAt = performance.now()
      m.refused = null
    }
    const seen = (e: PointerEvent) => {
      const still = m.at?.x === e.clientX && m.at.y === e.clientY
      place({ x: e.clientX, y: e.clientY })
      // (Whatever tells it first: a move that enters another element is a pointerover before it is a pointermove.)
      if (!still) {
        if (m.changed && performance.now() - m.changed.at < (e.pointerType === 'touch' ? UNSEEN_TOUCH_MS : UNSEEN_MS)) m.changed.back()
        m.changed = null
      }
      if (e.type === 'pointerdown' || e.type === 'pointerup') m.pressedAt = performance.now()
      m.down = e.type !== 'pointerup' && e.type !== 'pointercancel' && (e.type === 'pointerdown' || e.buttons > 0)
      look.current()
    }
    const left = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') return
      place(null)
      look.current()
    }
    const page = document.documentElement
    for (const type of POINTER) window.addEventListener(type, seen, { capture: true, passive: true })
    page.addEventListener('pointerleave', left)
    return () => {
      for (const type of POINTER) window.removeEventListener(type, seen, { capture: true })
      page.removeEventListener('pointerleave', left)
    }
  }, [on])

  useEffect(() => {
    if (!on) return setClosed(nobody)
    if (closed === nobody) return
    const m = mouse.current
    const since = performance.now()
    let timer: ReturnType<typeof setTimeout> | undefined
    const go = () => {
      clearTimeout(timer)
      if (m.down || m.refused === nobody) return
      const wait = Math.max(since + STILL_MS, m.movedAt + STILL_MS, m.pressedAt + CLICK_MS) - performance.now()
      if (wait > 0) return void (timer = setTimeout(go, wait))
      const scroll = keepScroll()
      const back = () => {
        flushSync(() => setClosed(!nobody))
        scroll()
      }
      if (movesUnder(m.at, () => flushSync(() => setClosed(nobody)))) {
        m.refused = nobody
        back()
      } else m.changed = { at: performance.now(), back }
    }
    look.current = go
    go()
    return () => {
      clearTimeout(timer)
      look.current = () => {}
    }
  }, [on, nobody, closed])

  return on && closed
}
