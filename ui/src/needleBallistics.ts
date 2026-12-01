// THE NEEDLE'S BALLISTICS — how every analog needle moves between two readings.
//
// A rig's meter reading arrives a few times a second, and a needle drawn straight onto each one jumps
// (a tester, on Phone: "The needle seems a bit 'jumpy'. Not very smooth."). A real S-meter's movement
// has mass and a damped spring: it swings up to a signal quickly and falls back slowly. This module
// gives the drawn needle that movement, and nothing else:
//
//   · FAST ATTACK, SLOW DECAY. Rising, the needle covers 90 % of the way to the reading in
//     `NEEDLE_ATTACK_MS` (40 ms); falling, in `NEEDLE_DECAY_MS` (400 ms). Both are an exponential
//     approach, so the needle never passes the reading and never leaves the range of the readings.
//   · ONCE A DISPLAY FRAME (requestAnimationFrame), by the time that really passed, so it moves the
//     same on a 60 Hz and a 144 Hz display, and a window that was not drawn for a while (minimised,
//     a hidden host) finds the needle on the reading when it is drawn again. A needle that has
//     arrived asks for no more frames.
//   · ONLY THE DRAWN POSITION. The reading, the number printed beside it, the peak mark and anything
//     recorded are the caller's and are never read from here.
//   · REDUCED MOTION IS NO ANIMATION: with the system's prefers-reduced-motion, or the app's own
//     Motion setting on Reduce (`data-motion`, useMotion.ts), the needle stands on each reading at once.
//   · THE FIRST READING IS NOT A SWEEP: a needle that had no reading stands on the first one at once.
//     Nor is a change of scale (`scale`, the S / PO face going on or off the air): a position on the
//     old scale means nothing on the new one, so the needle stands on the new scale's reading at once.
//
// The caller draws: the hook returns where the needle stands for this render, and calls `draw` with
// each frame's position, which the caller writes to the same attributes its render writes. Frames
// therefore never re-render React, and a render in the middle of a glide redraws the needle exactly
// where the last frame left it.
import { useEffect, useLayoutEffect, useRef } from 'react'

/** Rising: the time to cover 90 % of the way to a higher reading. */
export const NEEDLE_ATTACK_MS = 40
/** Falling: the time to cover 90 % of the way to a lower reading. */
export const NEEDLE_DECAY_MS = 400
/** Closer to the reading than this share of the scale, the needle is on it. */
const ARRIVED = 0.0005

/** Where a needle at `pos` stands `dtMs` later on its way to `target`. Pure. */
export function needleStep(pos: number, target: number, dtMs: number): number {
  if (!(dtMs > 0)) return pos
  const ninety = target > pos ? NEEDLE_ATTACK_MS : NEEDLE_DECAY_MS
  // 10 % of the distance is left after `ninety` ms.
  const next = target + (pos - target) * Math.pow(0.1, dtMs / ninety)
  return Math.abs(next - target) < ARRIVED ? target : next
}

// The system's preference, asked once (it is read every frame); asked again only where `matchMedia`
// itself was replaced (a test's stub).
let reduceQuery: { of: typeof window.matchMedia; list: MediaQueryList } | null = null

/** Whether motion is reduced: the system's preference, or the app's Motion setting (useMotion.ts). */
export function motionReduced(): boolean {
  if (document.documentElement.getAttribute('data-motion') === 'reduce') return true
  if (typeof window.matchMedia !== 'function') return false
  if (reduceQuery?.of !== window.matchMedia) reduceQuery = { of: window.matchMedia, list: window.matchMedia('(prefers-reduced-motion: reduce)') }
  return reduceQuery.list.matches
}

/**
 * Draw a needle toward `target` (a scale fraction, or null for no reading) with the ballistics above.
 * Returns where the needle stands in this render; `draw` is called with each later frame's position.
 * `scale` names the scale `target` is read on, where a face has more than one: when it changes the
 * needle does not glide, it stands on the new reading at once.
 */
export function useNeedleBallistics(target: number | null, draw: (pos: number) => void, scale?: string): number | null {
  const pos = useRef<number | null>(null)
  const onScale = useRef(scale)
  const goal = useRef(target)
  const drawRef = useRef(draw)
  drawRef.current = draw
  const raf = useRef(0)
  const last = useRef(0)

  const stop = () => {
    cancelAnimationFrame(raf.current)
    raf.current = 0
  }
  const tick = () => {
    raf.current = 0
    const to = goal.current
    if (to == null || pos.current == null) return
    const now = performance.now()
    pos.current = motionReduced() ? to : needleStep(pos.current, to, now - last.current)
    last.current = now
    drawRef.current(pos.current)
    if (pos.current !== to) raf.current = requestAnimationFrame(tick)
  }

  useLayoutEffect(() => {
    goal.current = target
    if (onScale.current !== scale) {
      // A new scale: the glide on the old one ends and the needle stands on the reading. Drawn here
      // too, not only by this render: where a frame moved the needle since the last render, a render
      // that returns the last render's position writes nothing.
      onScale.current = scale
      stop()
      pos.current = target
      if (target != null) drawRef.current(target)
      return
    }
    if (target == null) {
      pos.current = null
      stop()
      return
    }
    if (pos.current == null) pos.current = target
    if (pos.current === target) return
    if (motionReduced()) {
      stop()
      pos.current = target
      drawRef.current(target)
    } else if (!raf.current) {
      last.current = performance.now()
      raf.current = requestAnimationFrame(tick)
    }
    // `tick` and `stop` read refs only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target, scale])
  useEffect(() => stop, [])

  if (target == null) return null
  return pos.current == null || onScale.current !== scale || motionReduced() ? target : pos.current
}
