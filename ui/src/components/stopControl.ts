// THE STOP-CONTROL MARKER: `data-stop-control`, on every control whose press stops a transmission (or, for the
// Satellites toolbar's ■, a running track) and does nothing else.
//
// Its value names the stop: `stop-tx` (Stop TX wherever it is drawn: the top bar, the TX strip, FT's strip),
// `esc-stop` (RTTY's, PSK's and JTTY's dock key), `sequencer-abort` (RTTY's sequencer Abort), `sstv-stop` (SSTV's
// Stop) and `sat-track-stop` (the Satellites ■). stop-line.test.tsx holds every Stop TX and dock stop of every
// cockpit to carrying it, and Tune, PTT and the TX latch to not carrying it (the latch's other click turns transmit ON).
//
// What reads it: the menus' fit, which lays a menu out round every stop control (ui/menuClear.ts); the toasts and
// the other surfaces that keep off the transmit controls (features/txSurfaces.ts); the prompt to log, which stands
// clear of them (LogConfirm.tsx); and the shell probes, which find the stop controls they hold to being on screen,
// topmost and clickable with no menu or dialog open.
//
// What it does NOT do: draw a stop control through a menu or dialog. A menu or dialog open over Stop TX covers it,
// like any other control; the operator closes it (Esc, or a click outside it) and Stop TX is there again. Esc is a
// stop of its own in the keyboard cockpits (useEscStop), and the TX watchdog bounds every over.

export const STOP_CONTROL = '[data-stop-control]'

interface Box {
  left: number
  top: number
  right: number
  bottom: number
}

/** The part of `el` the operator can see: its box cut to the window and to every ancestor that clips. Null if none. */
export function visibleBox(el: HTMLElement): Box | null {
  const r = el.getBoundingClientRect()
  if (r.width <= 0 || r.height <= 0) return null
  const box: Box = { left: Math.max(r.left, 0), top: Math.max(r.top, 0), right: Math.min(r.right, innerWidth), bottom: Math.min(r.bottom, innerHeight) }
  for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
    const cs = getComputedStyle(p)
    if (cs.overflowX === 'visible' && cs.overflowY === 'visible') continue
    const q = p.getBoundingClientRect()
    box.left = Math.max(box.left, q.left)
    box.top = Math.max(box.top, q.top)
    box.right = Math.min(box.right, q.right)
    box.bottom = Math.min(box.bottom, q.bottom)
  }
  return box.right > box.left && box.bottom > box.top ? box : null
}
