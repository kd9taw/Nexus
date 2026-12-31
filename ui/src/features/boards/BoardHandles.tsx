// A PANEL'S HANDLES — the four edges and four corners a pointer drags to resize one panel of a board. Drawn by the
// head and the canvas over their own box, for ONE panel at a time: the selected one in edit mode; outside edit mode,
// on a board of the operator's own, the one the pointer or the keyboard is on (the canvas only).
//
// WHAT THEY GUARANTEE
//   · THEY ARE INSIDE THEIR REGION. Each handle is a child of the head or the canvas, out of flow, placed from the
//     panel's own measured box; both regions clip what they hold and are stacking contexts under the transmit strip
//     and the dock, so a handle, at rest or dragged, cannot reach either. They add no box to the frame.
//   · AN EDGE MOVES WHAT IT TOUCHES. A left or right handle asks for the panel's own edge (features/boards/boardEdit
//     `resizeEdge`): the boundary with the panels directly across it, the neighbours giving way in order. Held with
//     Shift it asks for the whole line. A top or bottom handle trades height with the next feed that way. A corner
//     asks for both in one step.
//   · A DRAG MOVES THE HANDLE AND NOTHING ELSE. While it is held the handle follows the pointer in whole steps (guide
//     units sideways, twelfths up and down) by a transform, which changes no layout, and reads out what the release
//     would leave: both sides of the edge in guide units, by name. The board changes once, on the release, through the
//     owner (features/boards/boardEditMode `PanelGestures.resize`), which reads the on-air and contest lock then.
//   · IT STOPS WHERE THE ENGINE STOPS. Each step is asked of the owner first (a dry run of the same edit, with the
//     region's measured size): the handle goes no further than the last step the engine takes, and says so in words.
//   · WHAT CANNOT MOVE SAYS SO, AND NOT BY COLOUR ALONE. A strip is its own height: its top and bottom handles are
//     drawn hollow, take no drag and say "Fixed height". (One whose height the operator sets, FT's callsign card, has
//     a handle that moves, on the one edge that sets it.) An edge that is the canvas's own has no handle.
//   · ESC CANCELS A DRAG AND STILL HALTS (the key is read, not prevented or stopped). So do a transmission beginning
//     (the handles go while edits are paused), the window losing the keyboard, the pointer found with no button held
//     (it was let go where the window could not see), and the region changing size class under the drag. The drag is
//     followed on the WINDOW, as a carried panel is (BoardDrag): the handle asks to keep the pointer, and does not
//     depend on keeping it (a browser may take it back mid-drag, and the drag must not drop for that).
//   · THE KEYBOARD NEEDS NONE OF THEM: a panel's cap resizes with Shift and the arrows, and its Size dialog with
//     numbers (BoardEditLayer). The handles are a pointer's, so they are no tab stop and are not announced.
//   · OUTSIDE EDIT MODE THEY ARE THIN AND QUIET: a handle there covers the gap between two panels and a few pixels of
//     each, so it takes nothing a panel's own content could be clicked on.
import { useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from 'react'
import { t } from '../../i18n'
import { GUIDE_UNITS, type PanelEdge, type PanelSize } from './boardEdit'
import type { BoardEditAt, EdgeSteps, PanelGestures, ResizeOutcome } from './boardEditMode'
import { BOARD_GAP_PX } from './boardGrid'

/** A handle's hit area across its edge, in px ON SCREEN at the least (`handlesOf` `scale`): in edit mode (a target big enough for an unsteady hand, the
 *  accessibility floor of 24), and outside it (the gap between two panels and three pixels of each). */
export const HANDLE_HIT_EDIT_PX = 24
export const HANDLE_HIT_LIVE_PX = 12
/** A corner's hit area, square, in edit mode. */
export const CORNER_HIT_EDIT_PX = 28
/** The height of a cap's own line (its buttons are 28 px by their own rule, boardEdit.css), with a little to spare:
 *  what a handle keeps clear of in edit mode. */
export const CAP_LINE_PX = 30

interface Rect {
  x: number
  y: number
  w: number
  h: number
}

export type HandleId = PanelEdge | 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right'

export interface Handle {
  id: HandleId
  /** The edges it moves: one for an edge, two for a corner. */
  x: 'left' | 'right' | null
  y: 'top' | 'bottom' | null
  /** Its hit area, in the region's own px (scroll included). */
  box: Rect
  /** It cannot move (a strip's height): drawn hollow, takes no drag. */
  fixed: boolean
}

/**
 * A panel's handles from its measured boxes (see the header). Pure of React: a test hands it boxes. `panel` is the
 * panel's own widget frame and `cell` the cell it stands in (a left or right edge is its cell's); `size` says which
 * edges can move. `live`: outside edit mode, where a handle is thin and a fixed one is not drawn at all. `within`:
 * the region's own box (its width, and the height of what it holds): EVERY HANDLE IS HELD INSIDE IT, so a handle at
 * the region's edge adds nothing for the region to scroll to and reaches nothing outside it (the transmit strip is
 * right under the head). `scale`: how many px on screen one layout px of the region is (the app's own zoom): WHERE THE
 * APP IS DRAWN SMALLER THAN LIFE A HIT AREA IS MADE THAT MUCH BIGGER, so it is never under its size on screen (on the
 * smallest window the app is drawn at about two thirds, and 24 layout px would be 16 to hit). Drawn larger than life
 * it simply grows with everything else.
 */
export function handlesOf(panel: Rect, cell: Rect, size: PanelSize, live: boolean, within?: { w: number; h: number }, scale = 1): Handle[] {
  const out: Handle[] = []
  const grow = 1 / Math.min(1, scale > 0 ? scale : 1)
  const hit = (live ? HANDLE_HIT_LIVE_PX : HANDLE_HIT_EDIT_PX) * grow
  const corner = (live ? HANDLE_HIT_LIVE_PX : CORNER_HIT_EDIT_PX) * grow
  // An edge's line is the middle of the gap beside the panel, so the hit area lies evenly over both neighbours.
  const half = BOARD_GAP_PX / 2
  const lineX = { left: cell.x - half, right: cell.x + cell.w + half }
  const lineY = { top: panel.y - half, bottom: panel.y + panel.h + half }
  // A bar along the middle of its edge: long enough to find, short enough to leave the corners their own ends.
  const along = (side: number) => Math.max(hit, Math.min(side - 2 * corner, Math.max(48, side * 0.4)))
  // IN EDIT MODE A HANDLE NEVER LIES OVER THE CAP'S OWN LINE, whose ⚙, ⋯ and ✕ stand at its right end: a handle is
  // above a cap in the region's stacking, so one that reached into the line would take the press meant for a button
  // (on a narrow panel the middle of the top edge IS the buttons). So the top edge's handle and the top corners stand
  // wholly ABOVE the panel's top edge, over the gap and the foot of what is above it; a left or right handle starts
  // under the line where the panel is tall enough to give it room; and a top handle with no room above it (the panel
  // stands at the top of its region: a strip's fixed one, a corner that could only move sideways) is not drawn, the
  // bottom one saying the same. Outside edit mode there is no cap, and a handle is the gap and a few pixels.
  const capLine = live ? 0 : CAP_LINE_PX * grow
  const topY = (h: number) => (live ? lineY.top - h / 2 : panel.y - h)
  const room = live || panel.y - hit >= 0
  for (const e of ['left', 'right'] as const) {
    if (!size[e]) continue
    const clear = panel.h - capLine >= hit ? capLine : 0
    const len = along(panel.h - clear)
    out.push({ id: e, x: e, y: null, fixed: false, box: { x: lineX[e] - hit / 2, y: panel.y + clear + (panel.h - clear - len) / 2, w: hit, h: len } })
  }
  for (const e of ['top', 'bottom'] as const) {
    const fixed = size.strip
    if (!fixed && !size[e]) continue
    if (fixed && (live || (e === 'top' && !room))) continue
    const len = along(panel.w)
    out.push({ id: e, x: null, y: e, fixed, box: { x: panel.x + (panel.w - len) / 2, y: e === 'top' ? topY(hit) : lineY[e] - hit / 2, w: len, h: hit } })
  }
  // Corners, where the panel is big enough to hold them clear of its edge bars: both axes where both can move, the
  // one that can where only one does (a strip's bottom corner is its width). A top corner is drawn only where the top
  // edge itself can move (see above).
  if (panel.w >= 4 * corner && panel.h >= 2 * corner) {
    for (const ey of ['top', 'bottom'] as const) {
      for (const ex of ['left', 'right'] as const) {
        const [mx, my] = [size[ex], !size.strip && size[ey]]
        if (!mx && !my) continue
        if (ey === 'top' && !live && !my) continue
        out.push({ id: `${ey}-${ex}`, x: mx ? ex : null, y: my ? ey : null, fixed: false, box: { x: lineX[ex] - corner / 2, y: ey === 'top' ? topY(corner) : lineY[ey] - corner / 2, w: corner, h: corner } })
      }
    }
  }
  if (within) {
    for (const h of out) {
      h.box.x = Math.max(0, Math.min(h.box.x, within.w - h.box.w))
      h.box.y = Math.max(0, Math.min(h.box.y, within.h - h.box.h))
    }
  }
  return out
}

const CURSOR: Record<HandleId, string> = { left: 'col-resize', right: 'col-resize', top: 'row-resize', bottom: 'row-resize', 'top-left': 'nwse-resize', 'bottom-right': 'nwse-resize', 'top-right': 'nesw-resize', 'bottom-left': 'nesw-resize' }

/** What a handle reads while it is dragged: both sides of a left or right edge by name, else the panel's own size. */
export function readoutOf(out: ResizeOutcome | null, name: string, nameOfKey: (key: string) => string, axes: { x: boolean; y: boolean }): string {
  if (!out) return name
  const parts: string[] = []
  if (axes.x) parts.push(out.across ? t('boardEdit.handle.both', { name, units: out.size.units, other: nameOfKey(out.across.key), otherUnits: out.across.units }) : t('boardEdit.handle.one', { name, units: out.size.units, of: GUIDE_UNITS }))
  if (axes.y && out.size.tall != null) parts.push(t('boardEdit.handle.tall', { pct: Math.round(out.size.tall * 100) }))
  else if (axes.y && out.size.twelfths != null) parts.push(t('boardEdit.handle.height', { n: out.size.twelfths }))
  return parts.join(' · ') || name
}

export function BoardHandles({ region, gestures, at, active, live = false }: { region: RefObject<HTMLDivElement>; gestures: PanelGestures; at: BoardEditAt; active: string | null; live?: boolean }) {
  const [drawn, setDrawn] = useState<{ handles: Handle[]; unitPx: number; twelfthPx: number; widget: string } | null>(null)
  const size = active ? gestures.sizeOf(active, at) : null
  const sizeKey = JSON.stringify(size)
  // Measured from the panel as it stands, and again whenever the region or the panel changes size.
  useLayoutEffect(() => {
    const el = region.current
    if (!el || !active || !size) return setDrawn(null)
    const panel = [...el.querySelectorAll<HTMLElement>('.board-widget')].find((w) => w.dataset.item === active && !w.hidden)
    const cell = panel?.closest<HTMLElement>('.board-cell')
    if (!panel || !cell) return setDrawn(null)
    const measure = () => {
      const origin = el.getBoundingClientRect()
      const z = origin.width > 0 && el.offsetWidth > 0 ? origin.width / el.offsetWidth : 1
      const box = (target: HTMLElement): Rect => {
        const r = target.getBoundingClientRect()
        return { x: (r.left - origin.left) / z + el.scrollLeft, y: (r.top - origin.top) / z + el.scrollTop, w: r.width / z, h: r.height / z }
      }
      const p = box(panel)
      const cols = Number(el.dataset.boardCols) || 1
      // The region's own box: its width, and the foot of the lowest thing it holds (not its scroll height, which the
      // handles themselves would be part of).
      const foot = [...el.querySelectorAll<HTMLElement>(':scope > .board-cell')].reduce((m, c) => Math.max(m, box(c).y + box(c).h), 0)
      const next = {
        handles: handlesOf(p, box(cell), size, live, { w: el.clientWidth, h: Math.max(el.clientHeight, foot) }, z),
        unitPx: Math.max(1, (el.clientWidth - (cols - 1) * BOARD_GAP_PX) / GUIDE_UNITS),
        // One twelfth of what the panel shares with its neighbour: its own height is `twelfths` of them. A strip whose
        // height is set goes by tenths of its usual height.
        twelfthPx: Math.max(1, p.h / (size.tall != null ? size.tall * 10 : (size.twelfths ?? 6))),
        widget: panel.dataset.widget ?? active,
      }
      setDrawn((was) => (JSON.stringify(was) === JSON.stringify(next) ? was : next))
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    ro.observe(panel)
    ro.observe(cell)
    return () => ro.disconnect()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [region, active, sizeKey, live, at.tier])
  if (!active || !drawn || gestures.paused) return null
  const nameOfKey = (key: string) => gestures.nameOf([...(region.current?.querySelectorAll<HTMLElement>('.board-widget') ?? [])].find((w) => w.dataset.item === key)?.dataset.widget ?? key)
  return (
    <>
      {drawn.handles.map((h) => (
        <PanelHandle key={`${active}:${h.id}`} handle={h} panel={active} name={gestures.nameOf(drawn.widget)} nameOfKey={nameOfKey} gestures={gestures} at={at} unitPx={drawn.unitPx} twelfthPx={drawn.twelfthPx} live={live} />
      ))}
    </>
  )
}

export function PanelHandle({ handle, panel, name, nameOfKey, gestures, at, unitPx, twelfthPx, live }: { handle: Handle; panel: string; name: string; nameOfKey: (key: string) => string; gestures: PanelGestures; at: BoardEditAt; unitPx: number; twelfthPx: number; live: boolean }) {
  const [drag, setDrag] = useState<{ x: number; y: number; limit: boolean; line: boolean; out: ResizeOutcome | null } | null>(null)
  // A drag still in flight when the handle goes (its board changed, edit mode ended, a transmission began) is cancelled.
  const inFlight = useRef<(() => void) | null>(null)
  useLayoutEffect(() => () => inFlight.current?.(), [])
  // …and so is one whose size class changed under it: its steps were measured for the arrangement that was on screen.
  useLayoutEffect(() => () => inFlight.current?.(), [at.tier, at.region])
  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || handle.fixed) return
    e.preventDefault()
    // (A press on a handle is the handle's: the panel under it is not picked up.)
    e.stopPropagation()
    if (gestures.paused) return void gestures.sayPaused?.()
    const el = e.currentTarget
    try {
      el.setPointerCapture(e.pointerId)
    } catch {
      /* a synthetic pointer: the window listeners still track it */
    }
    const rect = el.getBoundingClientRect()
    const z = (el.offsetWidth > 0 ? rect.width / el.offsetWidth : 1) || 1
    const [x0, y0] = [e.clientX, e.clientY]
    let now = { x: 0, y: 0, line: e.shiftKey }
    const steps = (x: number, y: number): EdgeSteps => ({ ...(handle.x && x ? { [handle.x]: x } : {}), ...(handle.y && y ? { [handle.y]: y } : {}) })
    // The furthest step the engine takes on one axis, no further than asked: each one is a dry run of the edit itself.
    const reach = (axis: 'x' | 'y', want: number, line: boolean): number => {
      const dir = Math.sign(want)
      let ok = 0
      for (let s = dir; dir !== 0 && Math.abs(s) <= Math.abs(want); s += dir) {
        if (!gestures.resize(panel, axis === 'x' ? steps(s, 0) : steps(0, s), at, { dry: true, line })) break
        ok = s
      }
      return ok
    }
    const end = () => {
      window.removeEventListener('pointermove', move, true)
      window.removeEventListener('pointerup', up, true)
      window.removeEventListener('pointercancel', cancel, true)
      window.removeEventListener('keydown', key, true)
      window.removeEventListener('keyup', key, true)
      window.removeEventListener('blur', cancel)
      document.body.classList.remove('resizing')
      inFlight.current = null
      setDrag(null)
    }
    let last = { cx: x0, cy: y0 }
    const follow = (cx: number, cy: number, line: boolean) => {
      last = { cx, cy }
      // (No further than the guide is wide or a height can go: past that there is nothing to ask the engine.)
      const within = (v: number, most: number) => Math.max(-most, Math.min(most, v))
      const wantX = handle.x ? within(Math.round((cx - x0) / z / unitPx), GUIDE_UNITS) : 0
      const wantY = handle.y ? within(Math.round((cy - y0) / z / twelfthPx), 14) : 0
      const x = reach('x', wantX, line)
      const y = reach('y', wantY, line)
      now = { x, y, line }
      setDrag({ x, y, limit: x !== wantX || y !== wantY, line, out: x || y ? gestures.resize(panel, steps(x, y), at, { dry: true, line }) : null })
    }
    const move = (ev: PointerEvent) => {
      // The button is no longer held (it was let go outside the window): the drag is over, and nothing is applied.
      if (ev.buttons === 0) return cancel()
      follow(ev.clientX, ev.clientY, ev.shiftKey)
    }
    const up = () => {
      const done = now
      end()
      if (done.x !== 0 || done.y !== 0) gestures.resize(panel, steps(done.x, done.y), at, { line: done.line })
    }
    const cancel = () => end()
    // Esc cancels (read, never stopped: it still halts); Shift pressed or let go mid-drag changes what the edge moves.
    const key = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') cancel()
      else if (ev.key === 'Shift') follow(last.cx, last.cy, ev.type === 'keydown')
    }
    document.body.classList.add('resizing')
    window.addEventListener('blur', cancel)
    // (Heard on the way down, as a carried panel's are: a panel's live content cannot keep the moves to itself.)
    window.addEventListener('pointermove', move, true)
    window.addEventListener('pointerup', up, true)
    window.addEventListener('pointercancel', cancel, true)
    window.addEventListener('keydown', key, true)
    window.addEventListener('keyup', key, true)
    inFlight.current = cancel
    setDrag({ x: 0, y: 0, limit: false, line: e.shiftKey, out: null })
  }
  const dx = (drag?.x ?? 0) * unitPx
  const dy = (drag?.y ?? 0) * twelfthPx
  const words = handle.fixed
    ? t('boardEdit.handle.fixed')
    : drag == null
      ? null
      : [readoutOf(drag.out, name, nameOfKey, { x: handle.x != null, y: handle.y != null }), drag.line ? t('boardEdit.handle.line') : '', drag.limit ? t('boardEdit.bar.limit') : ''].filter(Boolean).join(' · ')
  return (
    <div
      className="board-edit-handle be-handle"
      aria-hidden="true"
      data-handle={handle.id}
      data-handle-of={panel}
      data-corner={handle.x && handle.y ? '' : undefined}
      data-axis={handle.id === 'left' || handle.id === 'right' ? 'x' : handle.id === 'top' || handle.id === 'bottom' ? 'y' : 'xy'}
      data-live={live ? '' : undefined}
      data-fixed={handle.fixed ? '' : undefined}
      data-dragging={drag != null ? '' : undefined}
      data-limit={drag?.limit ? '' : undefined}
      title={handle.fixed ? t('boardEdit.handle.fixed') : undefined}
      style={{
        left: handle.box.x,
        top: handle.box.y,
        width: handle.box.w,
        height: handle.box.h,
        cursor: handle.fixed ? 'not-allowed' : CURSOR[handle.id],
        transform: dx || dy ? `translate(${dx}px, ${dy}px)` : undefined,
      }}
      onPointerDown={onPointerDown}
    >
      {words != null && (drag != null || handle.fixed) ? <span className={handle.fixed ? 'be-bubble be-bubble-fixed' : 'be-bubble'}>{words}</span> : null}
    </div>
  )
}
