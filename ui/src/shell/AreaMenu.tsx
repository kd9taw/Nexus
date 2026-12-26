// THE AREAS' QUICK MENUS — an area of the global bar that has more than one section opens a list of
// them under the bar, so any section of any area is one move away from every screen: an operator goes
// from mode to mode without first opening the area and then finding the section in its row.
//
// HOW IT OPENS
//   · THE POINTER resting on an area for 150 ms opens its list. Leaving the area closes it at once,
//     unless the pointer is heading INTO the list: it left the area moving toward the list's near edge,
//     and every move after stays inside the triangle from where it left to that edge (crossing another
//     area on the way down included). A pointer that stops short, or turns away, closes it. Leaving the
//     list closes it after a short grace. A press on an item within a quarter second of the pointer
//     opening the list is not taken: a click aimed at the screen below, which the list arrived over
//     just before it landed, never switches screens.
//   · THE KEYBOARD: ↓ on a focused area opens its list and puts focus on the section on screen (or the
//     first); ↑ ↓ Home End move; Enter or Space goes; Esc closes it and puts focus back on the area;
//     Tab leaves and closes it.
//   · TOUCH: a long press (half a second) on an area opens its list, and the tap that ends that press
//     does not also press the area.
// A press on the area itself is unchanged: it opens the section the area was left on.
//
// WHAT IT GUARANTEES
//   · A LIST CLOSED FROM OUTSIDE GIVES FOCUS BACK TO ITS AREA: where focus was in the list (the keyboard
//     opened it) and a passing pointer, another area's list or a window resize puts it away, focus goes
//     to the list's area button, never to the page's body.
//   · OPENING BY THE POINTER NEVER MOVES KEYBOARD FOCUS AND NEVER TAKES A KEY. Nothing here listens for
//     keys on the window: a key is read only on an area or a list item that already has focus. A call
//     being typed in a cockpit goes on being typed while a list is open over it.
//   · ESC IS NEVER SWALLOWED. Esc is a stop in the cockpits (the window's own listener): the handler
//     here closes the list and lets the key go on.
//   · THE LIST IS THE ROW: the same sections, in the operator's order, with the sections switched off
//     in Features left out (the caller hands them in, from the one place the row reads them), each
//     with the row button's words, tooltip and accessible name. The section on screen is marked as the
//     row marks it; the section a press on the area would open is marked "last opened".
//   · AN ITEM ONLY NAVIGATES: its press is `openSection`, the section button's own, and nothing else.
//   · IT NEVER LIES OVER THE ROW'S TRANSMIT BUTTONS (`placeAreaMenu`): it hangs under the bar at its
//     area; where that would touch TX On/Off, Tune, Stop TX or Hold Tx it moves left of them, and where
//     the window has no room for that it hangs under the row instead. It moves nothing: it is drawn
//     over the screen, out of the bar's line. A stop control of the cockpit below that it covers is covered
//     until it closes (Esc, or a press outside it), as under every menu.
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ButtonHTMLAttributes } from 'react'
import { t } from '../i18n'
import type { View } from '../features/registry'
import type { AreaId } from './areas'

/** How long the pointer rests on an area before its list opens, and how long after it has left the
 *  list (or, heading for the list, left its area) the list stays. */
export const HOVER_OPEN_MS = 150
export const HOVER_CLOSE_MS = 300
/** How long after the pointer opened a list a press on one of its items is not taken. */
export const HOVER_CLICK_MS = 250
/** How long a touch is held on an area before its list opens. */
export const LONG_PRESS_MS = 500

export interface Box {
  left: number
  top: number
  right: number
  bottom: number
}

/**
 * Where a list of `w` × `h` stands, in the window's px: under the bar at its area's left edge, inside
 * the window. Where that would touch `keepOut` (the row's transmit buttons) it stands left of them,
 * and where the window has no room for that, under `rowBottom` (the row and everything in it).
 */
export function placeAreaMenu(anchor: Box, w: number, h: number, barBottom: number, rowBottom: number | null, keepOut: Box | null, vw: number): { left: number; top: number } {
  const GAP = 2, EDGE = 4
  let left = Math.max(EDGE, Math.min(anchor.left, vw - w - EDGE))
  let top = barBottom + GAP
  const touches = (l: number, tp: number) => keepOut != null && l < keepOut.right + EDGE && l + w > keepOut.left - EDGE && tp < keepOut.bottom + EDGE && tp + h > keepOut.top - EDGE
  if (touches(left, top)) {
    const beside = keepOut!.left - EDGE - w
    if (beside >= EDGE) left = beside
    else top = Math.max(rowBottom ?? keepOut!.bottom, keepOut!.bottom) + GAP + EDGE
  }
  return { left, top }
}

interface Point {
  x: number
  y: number
}

/**
 * Whether a pointer that moved from `from` to `to` is heading into `list` (a box below `from`): `to` is
 * inside the list, or inside the triangle from `from` to the list's top corners. A list with no box
 * cannot be aimed at.
 */
export function aimsAt(from: Point, to: Point, list: Box): boolean {
  if (list.right <= list.left || list.bottom <= list.top) return false
  if (to.x >= list.left && to.x <= list.right && to.y >= list.top && to.y <= list.bottom) return true
  if (from.y >= list.top) return false
  const side = (a: Point, b: Point) => (b.x - a.x) * (to.y - a.y) - (b.y - a.y) * (to.x - a.x)
  const tl = { x: list.left, y: list.top }
  const tr = { x: list.right, y: list.top }
  const d1 = side(from, tl)
  const d2 = side(tl, tr)
  const d3 = side(tr, from)
  return !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0))
}

export interface AreaMenuItem {
  view: View
  label: string
  title: string
}

type How = 'pointer' | 'key' | 'touch'

/** The one open list of the bar, and what each area button needs to open and close it. */
export function useAreaMenus() {
  const [open, setOpen] = useState<{ area: AreaId; how: How } | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  // A long press opened the list: the click that ends that press is not a press on the area.
  const swallowClick = useRef(false)
  // Where the pointer last was on an area, and the window listener following a pointer that left one
  // heading for the open list.
  const lastAt = useRef<Point | null>(null)
  const unfollow = useRef<(() => void) | null>(null)
  const clear = () => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
    unfollow.current?.()
    unfollow.current = null
  }
  const close = useCallback(() => {
    clear()
    setOpen(null)
  }, [])
  const later = (ms: number, fn: () => void) => {
    clear()
    timer.current = setTimeout(fn, ms)
  }
  useEffect(() => clear, [])

  /** The handlers of one area's button. `refocus` is called when Esc closes a list the keyboard opened. */
  const trigger = (area: AreaId): Pick<ButtonHTMLAttributes<HTMLButtonElement>, 'onPointerEnter' | 'onPointerMove' | 'onPointerLeave' | 'onPointerDown' | 'onPointerUp' | 'onPointerCancel' | 'onKeyDown'> => ({
    onPointerEnter: (e: PointerEvent) => {
      if (e.pointerType === 'touch') return
      lastAt.current = { x: e.clientX, y: e.clientY }
      later(HOVER_OPEN_MS, () => setOpen({ area, how: 'pointer' }))
    },
    onPointerMove: (e: PointerEvent) => {
      if (e.pointerType !== 'touch') lastAt.current = { x: e.clientX, y: e.clientY }
    },
    onPointerLeave: (e: PointerEvent) => {
      if (e.pointerType === 'touch') return clear()
      if (open?.how !== 'pointer') return later(HOVER_CLOSE_MS, () => setOpen((o) => (o?.how === 'key' ? o : null)))
      // The pointer's list (this area's, or one this area lies between the pointer and): it stays only
      // while the pointer heads into it.
      const list = (e.currentTarget as HTMLElement).closest('.shell-areas')?.querySelector<HTMLElement>(':scope > .shell-area-menu')
      const to = { x: e.clientX, y: e.clientY }
      let from = lastAt.current
      if (!from || (from.x === to.x && from.y === to.y)) {
        // No move seen on the area before it left: it came from the area's middle.
        const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
        from = { x: (r.left + r.right) / 2, y: (r.top + r.bottom) / 2 }
      }
      lastAt.current = null
      if (!list || !aimsAt(from, to, list.getBoundingClientRect())) return close()
      // Followed until it reaches the list (whose own enter keeps it), turns away, or stops short.
      const apex = from
      clear()
      const onMove = (ev: globalThis.PointerEvent) => {
        if (ev.pointerType !== 'touch' && !aimsAt(apex, { x: ev.clientX, y: ev.clientY }, list.getBoundingClientRect())) close()
      }
      window.addEventListener('pointermove', onMove)
      unfollow.current = () => window.removeEventListener('pointermove', onMove)
      timer.current = setTimeout(close, HOVER_CLOSE_MS)
    },
    onPointerDown: (e: PointerEvent) => {
      swallowClick.current = false
      if (e.pointerType !== 'touch') return clear()
      later(LONG_PRESS_MS, () => {
        swallowClick.current = true
        setOpen({ area, how: 'touch' })
      })
    },
    onPointerUp: (e: PointerEvent) => {
      if (e.pointerType === 'touch' && !swallowClick.current) clear()
    },
    onPointerCancel: clear,
    onKeyDown: (e: KeyboardEvent) => {
      if (e.key === 'ArrowDown') {
        // The key is the list's: the page behind does not scroll.
        e.preventDefault()
        clear()
        setOpen({ area, how: 'key' })
      } else if (e.key === 'Escape' && open?.area === area) close()
    },
  })
  return {
    open,
    close,
    trigger,
    /** Whether the click now landing on an area ends a long press (and is not a press on the area). */
    takeClick: (): boolean => {
      const was = swallowClick.current
      swallowClick.current = false
      return was
    },
    /** Whether a long press has just opened the list: it is also the platform's right-click gesture, and is the list's. */
    longPressed: (): boolean => swallowClick.current,
    /** The list's own pointer handlers: on it the pointer keeps it open; off it and off the area closes it. */
    keep: clear,
    leave: (e: PointerEvent) => {
      if (e.pointerType !== 'touch') later(HOVER_CLOSE_MS, () => setOpen(null))
    },
  }
}

/**
 * One area's list, drawn as the last child of the areas' nav (so the nav's buttons stay its only
 * buttons, and the bar's line is measured without it). `anchor` is the area's button.
 */
export function AreaMenu({
  id,
  label,
  items,
  current,
  last,
  how,
  anchor,
  onGo,
  popOutOn,
  onClose,
  onPointerEnter,
  onPointerLeave,
}: {
  id: string
  /** The list's accessible name. */
  label: string
  items: AreaMenuItem[]
  /** The section on screen, and the one a press on the area would open. */
  current: View
  last: View | null
  how: How
  anchor: HTMLElement | null
  onGo: (view: View) => void
  /** An item's right-click and menu keys: its screen in a window of its own (ShellNav `popOutOn`). */
  popOutOn: (view: View, before: () => void) => Pick<ButtonHTMLAttributes<HTMLButtonElement>, 'onContextMenu' | 'onKeyDown'>
  onClose: () => void
  onPointerEnter: () => void
  onPointerLeave: (e: PointerEvent) => void
}) {
  const menu = useRef<HTMLDivElement>(null)
  // A list the pointer opened takes no item press for its first moments (HOVER_CLICK_MS).
  const ready = useRef(how !== 'pointer')
  useEffect(() => {
    if (how !== 'pointer') {
      ready.current = true
      return
    }
    ready.current = false
    const t = setTimeout(() => (ready.current = true), HOVER_CLICK_MS)
    return () => clearTimeout(t)
  }, [how])
  // The list put itself away (an item went, or Tab left it): focus is where that put it.
  const ownClose = useRef(false)
  // Put away from outside with focus in it (a passing pointer, another area's list, a resize): focus
  // goes back to the area. A layout cleanup runs while the list is still in the page, so the focus it
  // holds can still be read. The caller keys the list by its area, so a swap is this unmount too.
  useLayoutEffect(() => {
    const el = menu.current
    return () => {
      if (!ownClose.current && el?.contains(document.activeElement)) anchor?.focus({ preventScroll: true })
    }
  }, [anchor])

  // Placed before it is painted, from where things stand now; a window that changes size closes it.
  useLayoutEffect(() => {
    const el = menu.current
    const parent = el?.offsetParent
    if (!el || !parent || !anchor) return
    const box = el.getBoundingClientRect()
    if (box.width === 0) return
    // Under the app's zoom a rect is in the window's px and `left`/`top` in the list's own: one ratio converts.
    const scale = el.offsetWidth > 0 ? box.width / el.offsetWidth : 1
    const bar = anchor.closest('.shell-bar')?.getBoundingClientRect()
    const row = document.querySelector('.shell-row')
    const tx = row?.querySelector('.shell-tx')?.getBoundingClientRect() ?? null
    const at = placeAreaMenu(anchor.getBoundingClientRect(), box.width, box.height, bar?.bottom ?? anchor.getBoundingClientRect().bottom, row?.getBoundingClientRect().bottom ?? null, tx && tx.width > 0 ? tx : null, window.innerWidth)
    const origin = parent.getBoundingClientRect()
    el.style.left = `${(at.left - origin.left) / scale}px`
    el.style.top = `${(at.top - origin.top) / scale}px`
  }, [anchor, items.length])
  useEffect(() => {
    window.addEventListener('resize', onClose)
    // A press anywhere else puts it away (the press itself goes where it was aimed).
    const onDown = (e: Event) => {
      const tgt = e.target as Node | null
      if (tgt && (menu.current?.contains(tgt) || anchor?.contains(tgt))) return
      onClose()
    }
    document.addEventListener('pointerdown', onDown, true)
    return () => {
      window.removeEventListener('resize', onClose)
      document.removeEventListener('pointerdown', onDown, true)
    }
  }, [anchor, onClose])

  const buttons = () => Array.from(menu.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]') ?? [])
  // Opened from the keyboard: focus goes to the section on screen, else the first. Opened by the
  // pointer or a touch, focus stays where it was.
  useEffect(() => {
    if (how !== 'key') return
    const all = buttons()
    ;(all.find((b) => b.getAttribute('aria-current') === 'page') ?? all[0])?.focus({ preventScroll: true })
  }, [how])

  const onKeyDown = (e: KeyboardEvent) => {
    const all = buttons()
    const i = all.indexOf(document.activeElement as HTMLButtonElement)
    const to = (n: number) => {
      e.preventDefault()
      all[(n + all.length) % all.length]?.focus({ preventScroll: true })
    }
    if (e.key === 'ArrowDown') to(i + 1)
    else if (e.key === 'ArrowUp') to(i - 1)
    else if (e.key === 'Home') to(0)
    else if (e.key === 'End') to(all.length - 1)
    else if (e.key === 'Escape') {
      // Not prevented and not stopped: Esc is also the cockpits' stop, and must reach the window.
      anchor?.focus({ preventScroll: true })
      onClose()
    } else if (e.key === 'Tab') {
      ownClose.current = true
      onClose()
    }
  }

  // Past six, two columns: the list stays short, so it reaches less of the screen below it.
  const rows = items.length > 6 ? Math.ceil(items.length / 2) : items.length
  return (
    <div
      ref={menu}
      id={id}
      className="shell-area-menu"
      role="menu"
      aria-label={label}
      style={{ gridTemplateRows: `repeat(${rows}, auto)` }}
      onKeyDown={onKeyDown}
      onPointerEnter={onPointerEnter}
      onPointerLeave={onPointerLeave}
    >
      {items.map((it) => (
        <button
          key={it.view}
          type="button"
          role="menuitem"
          className={`shell-area-item${it.view === current ? ' active' : ''}`}
          data-section={it.view}
          aria-current={it.view === current ? 'page' : undefined}
          aria-label={it.title}
          aria-description={it.view === last && it.view !== current ? t('frame.areaMenu.last') : undefined}
          title={it.title}
          onClick={() => {
            if (!ready.current) return
            ownClose.current = true
            onClose()
            onGo(it.view)
          }}
          {...popOutOn(it.view, onClose)}
        >
          <span className="shell-area-item-label">{it.label}</span>
          {it.view === last && it.view !== current && <span className="shell-area-item-mark">{t('frame.areaMenu.last')}</span>}
        </button>
      ))}
    </div>
  )
}
