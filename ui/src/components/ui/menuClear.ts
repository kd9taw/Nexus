// MENUS KEEP CLEAR OF STOP TX (the operator's ruling).
//
// Stop TX stands above every overlay (components/StopLayer.tsx), and that rule is untouched. What it left: a menu
// opened over the TX strip had Stop TX drawn on one of its rows. On FT at 1366×768 the band menu's "15 m" row was under
// it, and could be neither read nor picked. So every Radix menu, submenu and menu-built popover (they all open through
// MenuParts.tsx) lays itself out round the stop controls: no part of it stands within GAP of any stop control's box.
//
// A WHOLE MENU BESIDE THE BUTTON WINS (the operator's ruling, 2026-12-01). The moves, in this order, for a menu that
// Radix places (the ⊞ panels sheet, which hangs in its cockpit's scroll, has its own fit: `fitMenu`, PanelsMenu.tsx):
//   · ON ITS OWN BUTTON'S COLUMN, WHOLE: shifted past the stop's column to whichever side is nearer and inside the
//     window, while it still stands on its button; else FLIPPED to the other side of its button, if it is whole there.
//   · BESIDE ITS BUTTON, WHOLE: shifted further, past the stop, off the button's column, wherever it stands whole,
//     uncapped and unscrolled, inside the window. Every row is in sight at once.
//   · CAPPED, only where no place shows it whole: it takes the place with the most room (its own button's column
//     first, if that leaves at least MENU_FLOOR_EM of it) and scrolls inside itself; every row stays reachable, and
//     it opens scrolled to its ticked row. A capped menu is never shorter than its `least` (about two rows): where no
//     place gives even that clear, it takes the place with the most window and shows its two rows there (the stop
//     layer still stands above them, components/StopLayer.tsx), never a menu 0 px tall.
// A submenu, which stands beside its row, moves up or down past the stop instead, or is capped above it.
//
// WHERE IT STANDS IS DECIDED FROM WHAT RADIX CANNOT CHANGE IN ANSWER: the button's box, the menu's whole size, the side
// Radix chose AS IT OPENED, the stops and the window. Radix re-places a menu whose size changes (a capped menu may fit
// the side it did not fit before); the fit then lands on the same place again, by a `translate` over whatever Radix
// did (a property Radix does not write, on the wrapper Radix does place), so the two never chase each other.
// A menu with no stop control near it, whole inside the window, is not touched: no style is written.
//
// Nothing here keys, unkeys or stops a transmission, and no stop control is moved, resized or hidden.
import { STOP_CONTROL, visibleBox } from '../StopLayer'

export interface Rect {
  left: number
  top: number
  right: number
  bottom: number
}

/** The clear space kept between a menu and a stop control's box, px. */
export const GAP = 4
/** The space kept to the window's edge: the menus' own `collisionPadding`. */
export const EDGE = 8
/** The least of a menu worth opening on its own button's column, in its em (the ⊞ sheet's floor, PanelsMenu.tsx). */
const MENU_FLOOR_EM = 6
/** The least a capped menu is ever shown, in its em: about two rows. */
const MENU_LEAST_EM = 4

type Side = 'top' | 'bottom' | 'left' | 'right'

export interface Placing {
  /** The side of its button Radix opened the menu on. */
  side: Side
  /** The menu's button (a submenu's row). */
  trigger: Rect
  /** Where Radix stands the menu across, and its width. */
  left: number
  width: number
  /** The menu's whole height, nothing capped. */
  height: number
  /** A menu above or below its button: the space Radix keeps between the two. */
  offset: number
  /** A submenu: where its top stands. */
  top: number
  /** Every stop control's box in sight. */
  stops: Rect[]
  win: { width: number; height: number }
  /** The least height worth keeping on the button's own column. */
  floor: number
  /** The least a capped menu is ever shown: about two of its rows. */
  least: number
}

/** Where a menu stands so that no stop control is under it: its left, its top and its height (under `height`: capped,
 *  and it scrolls). See the file's header for the order of the moves. */
export function clearOfStops(p: Placing): { left: number; top: number; height: number } {
  const lo = EDGE
  const hi = p.win.height - EDGE
  const inColumn = (x: number) => p.stops.filter((s) => s.left - GAP < x + p.width && s.right + GAP > x)
  // The room from `y` down (or up) to the first stop in the column, or the window's edge. None where `y` is inside a stop.
  const down = (x: number, y: number) => inColumn(x).reduce((end, s) => (s.bottom + GAP > y ? Math.min(end, s.top - GAP) : end), hi) - y
  const up = (x: number, y: number) => y - inColumn(x).reduce((end, s) => (s.top - GAP < y ? Math.max(end, s.bottom + GAP) : end), lo)

  interface Cand { x: number; y: number; dir: 'down' | 'up'; own: boolean }
  const cands: Cand[] = []
  if (p.side === 'top' || p.side === 'bottom') {
    // Across: as Radix stands it, then past each stop in its column, the nearer first, inside the window.
    const xs = inColumn(p.left)
      .flatMap((s) => [s.left - GAP - p.width, s.right + GAP])
      .filter((x) => x >= EDGE && x + p.width <= p.win.width - EDGE)
      .sort((a, b) => Math.abs(a - p.left) - Math.abs(b - p.left))
    const below = Math.max(p.trigger.bottom + p.offset, lo)
    const above = Math.min(p.trigger.top - p.offset, hi)
    for (const dir of p.side === 'bottom' ? (['down', 'up'] as const) : (['up', 'down'] as const)) {
      for (const x of [p.left, ...xs]) cands.push({ x, y: dir === 'down' ? below : above, dir, own: x < p.trigger.right && x + p.width > p.trigger.left })
    }
  } else {
    // A submenu keeps its side: where it stands, then above or below each stop in its column, the nearer first.
    const top = Math.max(p.top, lo)
    cands.push({ x: p.left, y: top, dir: 'down', own: true })
    const moved: Cand[] = inColumn(p.left).flatMap((s) => [
      { x: p.left, y: s.top - GAP, dir: 'up' as const, own: true },
      { x: p.left, y: s.bottom + GAP, dir: 'down' as const, own: true },
    ])
    const topOf = (c: Cand) => (c.dir === 'down' ? c.y : c.y - p.height)
    cands.push(...moved.sort((a, b) => Math.abs(topOf(a) - top) - Math.abs(topOf(b) - top)))
  }
  const room = (c: Cand) => (c.dir === 'down' ? down(c.x, c.y) : up(c.x, c.y))
  const most = (list: Cand[]) => list.reduce<Cand | null>((best, c) => (best == null || room(c) > room(best) ? c : best), null)
  const own = cands.filter((c) => c.own)
  const whole = (list: Cand[]) => list.find((c) => room(c) >= p.height)
  const ownMost = most(own)
  const capped = (ownMost && room(ownMost) >= Math.min(p.floor, p.height) ? ownMost : null) ?? most(cands)!
  // The window's room from a place, stops or none: where no place gives the least clear, the most of it.
  const edge = (c: Cand) => (c.dir === 'down' ? hi - c.y : c.y - lo)
  const least = Math.min(p.least, p.height)
  const pick =
    whole(own) ??
    whole(cands) ??
    (room(capped) >= least ? capped : cands.reduce((best, c) => (edge(c) > edge(best) ? c : best), cands[0]))
  const height = Math.max(0, Math.min(p.height, edge(pick), Math.max(room(pick), least)))
  return { left: pick.x, top: pick.dir === 'down' ? pick.y : pick.y - height, height }
}

/** Keep the open Radix menu `el` (a DropdownMenu Content or SubContent) clear of the stop controls for as long as it is
 *  mounted: fitted as Radix places it, and again whenever Radix moves it, its size changes, anything scrolls or the
 *  window resizes. Returns the cleanup. */
export function keepClearOfStops(el: HTMLElement): () => void {
  // What this fit has applied, and what Radix chose as the menu opened (latched: see the header).
  let dx = 0
  let dy = 0
  let opened: { side: Side; offset: number; top: number } | null = null
  let shown = false
  // What is moved is Radix's wrapper, the menu's box in the window: moved alone, the menu would leave the wrapper
  // behind, unseen, taking the clicks aimed at whatever it stood over (Stop TX among them).
  const mover = el.parentElement?.hasAttribute('data-radix-popper-content-wrapper') ? el.parentElement : el

  const placed = new MutationObserver(() => fit())

  const fit = () => {
    const id = el.getAttribute('aria-labelledby')
    const button = id ? document.getElementById(id) : null
    const r = el.getBoundingClientRect()
    const t = button?.getBoundingClientRect()
    // Not laid out (jsdom), or not yet placed: Radix holds a menu above the window until it has measured it.
    if (!t || t.width <= 0 || r.width <= 0 || r.height <= 0 || (!opened && r.bottom <= 0)) return
    if (!opened) {
      const side = (el.dataset.side as Side | undefined) ?? 'bottom'
      opened = { side, offset: Math.max(0, side === 'bottom' ? r.top - t.bottom : side === 'top' ? t.top - r.bottom : 0), top: r.top - t.top }
    }
    const stops: Rect[] = []
    for (const s of document.querySelectorAll<HTMLElement>(STOP_CONTROL)) {
      const box = s.closest('[hidden]') == null && !el.contains(s) ? visibleBox(s) : null
      if (box) stops.push(box)
    }
    // Its whole height: what it holds, where something already caps it.
    const height = el.scrollHeight > el.clientHeight ? el.scrollHeight + el.offsetHeight - el.clientHeight : r.height
    // The menu's rows are drawn at the app's zoom, inside it (the portal is outside `.app`).
    const inner = el.firstElementChild as HTMLElement | null
    const zoom = inner && inner.offsetWidth > 0 ? inner.getBoundingClientRect().width / inner.offsetWidth : 1
    const at = clearOfStops({
      side: opened.side,
      trigger: t,
      left: r.left - dx,
      width: r.width,
      height,
      offset: opened.offset,
      top: t.top + opened.top,
      stops,
      win: { width: window.innerWidth, height: window.innerHeight },
      floor: MENU_FLOOR_EM * (parseFloat(getComputedStyle(el).fontSize) || 16) * zoom,
      least: MENU_LEAST_EM * (parseFloat(getComputedStyle(el).fontSize) || 16) * zoom,
    })
    const capped = at.height < height - 0.5
    const moved = Math.abs(at.left - (r.left - dx)) > 0.5 || Math.abs(at.top - (r.top - dy)) > 0.5
    if (!capped && !moved && dx === 0 && dy === 0 && !el.style.maxHeight) return
    const kept = el.scrollTop
    const maxHeight = capped || moved ? `${at.height}px` : ''
    if (el.style.maxHeight !== maxHeight) el.style.maxHeight = maxHeight
    if (el.style.overflowY !== (capped ? 'auto' : '')) el.style.overflowY = capped ? 'auto' : ''
    const now = el.getBoundingClientRect()
    dx += at.left - now.left
    dy += at.top - now.top
    if (Math.abs(dx) < 0.5) dx = 0
    if (Math.abs(dy) < 0.5) dy = 0
    const translate = dx !== 0 || dy !== 0 ? `${dx}px ${dy}px` : ''
    if (mover.style.translate !== translate) mover.style.translate = translate
    // A move that did not take (a rule that outranks it holds the menu where it is) is given up, not added to.
    const got = el.getBoundingClientRect()
    if (Math.abs(got.left - at.left) > 1 || Math.abs(got.top - at.top) > 1) {
      dx = 0
      dy = 0
      mover.style.translate = ''
    }
    if (el.scrollTop !== kept) el.scrollTop = kept
    // As it is first capped, the row that is ticked (the band the radio is on) is brought into what is left of it.
    if (capped && !shown) {
      shown = true
      const on = el.querySelector('[aria-checked="true"]')?.getBoundingClientRect()
      if (on && on.bottom > got.bottom) el.scrollTop += on.bottom - got.bottom + GAP
    }
    // This fit's own writes to the wrapper are not Radix moving the menu: they must never call the fit again.
    placed.takeRecords()
  }

  // Radix moves the menu by its wrapper's style; the menu's own scroll moves nothing of its box.
  if (el.parentElement) placed.observe(el.parentElement, { attributes: true, attributeFilter: ['style'] })
  const sized = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(fit)
  sized?.observe(el)
  if (el.firstElementChild) sized?.observe(el.firstElementChild)
  const onScroll = (e: Event) => {
    if (!(e.target instanceof Node && el.contains(e.target))) fit()
  }
  document.addEventListener('scroll', onScroll, true)
  window.addEventListener('resize', fit)
  fit()
  return () => {
    placed.disconnect()
    sized?.disconnect()
    document.removeEventListener('scroll', onScroll, true)
    window.removeEventListener('resize', fit)
  }
}
