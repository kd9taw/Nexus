// WHERE THE PROMPT TO LOG STANDS ONCE THE OPERATOR HAS DRAGGED IT (#661, LogConfirm.tsx).
//
// It goes to the free place nearest where they put it: wholly inside the window, and `gap` clear of every transmit
// surface (`TX_AVOID`: the TX strip, the TX dock with PTT in it, FT's strip, every stop control). Those surfaces cross
// the window in rows, so the free places are stretches of height between them; where a stretch is shorter than the
// card, the card takes the whole stretch and scrolls inside, as it does under its window-height cap.
//
// Everything is in CSS px from the window's top left corner, in the app's own zoom. Pure, so the rule is tested without
// a browser; the real boxes are the logmove probe's (ui/probe/logmove-probe.mjs).

export interface Box {
  left: number
  top: number
  right: number
  bottom: number
}

/** The card's top left corner. */
export interface Spot {
  x: number
  y: number
}

/** Where the card stands and the tallest it may grow there, which keeps it clear when a field makes it taller. */
export interface MovedPlace extends Spot {
  width: number
  maxHeight: number
}

/** A stretch at least this tall is a place to drag the card to, though the card scrolls in it. */
export const ROOMY = 240
/** Under this the card has no room for its heading, a field and its buttons, so it is no place at all. */
export const LEAST = 140

/**
 * The free place nearest `want` for a card `size` in a `view` window, clear of `avoid`; null when the window has none.
 * A stretch counts when it holds the whole card or is at least `ROOMY`; where none does, the tallest there is.
 */
export function placeMovedPrompt(want: Spot, size: { w: number; h: number }, view: { w: number; h: number }, avoid: readonly Box[], gap: number): MovedPlace | null {
  const w = Math.min(size.w, view.w - 2 * gap)
  if (!(w > 0)) return null
  const clampX = (x: number) => Math.max(gap, Math.min(x, view.w - gap - w))
  // Where they put it, and beside each surface that does not cross the whole window.
  const lefts = [...new Set([want.x, ...avoid.flatMap((b) => [b.left - gap - w, b.right + gap])].map(clampX))]
  const free: { x: number; from: number; to: number }[] = []
  for (const x of lefts) {
    let from = gap
    const rows = avoid.filter((b) => b.right + gap > x && b.left - gap < x + w).sort((a, b) => a.top - b.top)
    for (const b of rows) {
      free.push({ x, from, to: Math.min(b.top, view.h) - gap })
      from = Math.max(from, b.bottom + gap)
    }
    free.push({ x, from, to: view.h - gap })
  }
  const tallest = Math.max(...free.map((s) => s.to - s.from))
  if (tallest < Math.min(LEAST, size.h)) return null
  const enough = Math.min(size.h, ROOMY, tallest)
  let best: MovedPlace | null = null
  let bestDist = Infinity
  for (const s of free) {
    const room = s.to - s.from
    if (room < enough) continue
    const y = Math.max(s.from, Math.min(want.y, s.to - Math.min(size.h, room)))
    const dist = Math.hypot(s.x - want.x, y - want.y)
    if (dist < bestDist) {
      bestDist = dist
      best = { x: s.x, y, width: w, maxHeight: s.to - y }
    }
  }
  return best
}

/** The place saved ("x,y"), or null for none or a value that is not one. Fitted into the window by `placeMovedPrompt`. */
export function readSpot(raw: string | null): Spot | null {
  const m = raw?.match(/^(-?\d{1,6}),(-?\d{1,6})$/)
  return m ? { x: Number(m[1]), y: Number(m[2]) } : null
}
