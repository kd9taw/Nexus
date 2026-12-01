// MOVING A PANEL WITH THE POINTER — a drag from a panel's cap in edit mode, from a row of the palette, or (on a board
// of the operator's own, outside edit mode) from a panel's own title bar, to where the panel is dropped: onto another
// panel (its left or right splits that panel's column, its top or bottom is a place in its stack, its MIDDLE SWAPS
// the two, its title bar or its tab strip makes a tab pair) or at an edge of the canvas (a column or a row of its
// own). Imperative on purpose: one drag owns the pointer until it ends, and draws one box, the ghost.
//
// WHAT IT GUARANTEES
//   · A DRAG MOVES NOTHING UNTIL THE DROP. While it is in flight the only thing drawn is the ghost, a box that shows
//     where the panel would go, with the result in words; the board changes once, on the release, through the owner
//     (features/boards/boardEditMode `PanelGestures.move`), which reads the on-air and contest lock at that moment.
//   · OUTSIDE EDIT MODE ONLY THE CANVAS IS A PLACE. The head stands over the transmit strip; it says where it is
//     (`data-edit-tier`) in edit mode alone, so a panel carried over it there has no place and drops nothing.
//   · THE GHOST IS INSIDE THE HEAD OR THE CANVAS. It is a child of the region the pointer is over, out of flow, taking
//     no pointer; both regions clip what they hold and stand under the transmit strip and the dock in the frame's
//     stacking, so a drag carried across the strip or the dock draws nothing over them. THE STRIP AND THE DOCK ARE NO
//     TARGET, PARKED OVER THE CANVAS OR NOT: a place is read from the one element that is topmost under the pointer,
//     and only where that element is inside the head or the canvas (`placeAt`). A release over them drops nothing.
//   · A PLACE THE ENGINE WOULD REFUSE IS SHOWN AS REFUSED AND DROPS NOTHING: every place is asked of the owner first,
//     as a dry run of the very edit (a panel that may not stand above the transmit strip has no place in the head; a
//     column the window has no room for is refused), and the ghost says so in words as well as by its look.
//   · ESC CANCELS AND STILL HALTS (the key is read, never prevented or stopped). A drag ends the moment edit mode ends
//     or pauses (a transmission began), when the window loses the keyboard, and when the pointer is found with no
//     button held: nothing is left armed, and the release then asks for nothing.
//   · A PRESS THAT DOES NOT MOVE IS A CLICK: the drag begins only past a few pixels, so a palette row's click and Enter
//     still add, a cap still takes the focus, and a title bar's own buttons and a slip of the hand move nothing.
import { t } from '../../i18n'
import type { MoveTarget } from './boardEdit'
import { currentBoardEdit, currentGestures, subscribeGestures, type BoardEditAt, type DragSource } from './boardEditMode'
import type { BoardTier } from './boardGrid'

/** How far the pointer goes before a press is a drag, in px. */
export const DRAG_START_PX = 6
/** The band along the canvas's own edge that means "a column or a row of its own", in px. */
export const EDGE_BAND_PX = 14

interface Box {
  left: number
  top: number
  width: number
  height: number
}

/** Where on a panel the pointer is: which zone, and the part of the panel's box the ghost shows for it. */
export function zoneOf(r: Box, x: number, y: number): { zone: 'left' | 'right' | 'top' | 'bottom' | 'centre'; box: Box } {
  const fx = r.width > 0 ? (x - r.left) / r.width : 0.5
  const fy = r.height > 0 ? (y - r.top) / r.height : 0.5
  if (fx < 0.25) return { zone: 'left', box: { ...r, width: r.width / 2 } }
  if (fx > 0.75) return { zone: 'right', box: { ...r, left: r.left + r.width / 2, width: r.width / 2 } }
  if (fy < 0.3) return { zone: 'top', box: { ...r, height: r.height / 2 } }
  if (fy > 0.7) return { zone: 'bottom', box: { ...r, top: r.top + r.height / 2, height: r.height / 2 } }
  return { zone: 'centre', box: r }
}

/** The move a zone of a panel means (see the header): its middle swaps, and its title bar (`title`) is a tab. */
export function targetOf(zone: 'left' | 'right' | 'top' | 'bottom' | 'centre' | 'title', anchor: string): MoveTarget {
  if (zone === 'left' || zone === 'right') return { to: 'split', anchor, side: zone }
  if (zone === 'title') return { to: 'tab', anchor }
  if (zone === 'centre') return { to: 'swap', anchor }
  return { to: 'stack', anchor, where: zone === 'top' ? 'before' : 'after' }
}

/** A PANEL'S OWN TITLE BAR, as its pane draws it: the pane frame's head, and the heads the operating screens' own
 *  panes draw (a list's title row, the roster's and the recall line's heads). What a panel is carried by outside
 *  edit mode, and never the rows of filters and controls under a title. */
export const PANE_TITLE_BARS = '.pane-head, .panel-header, .od-titlerow, .recall-head'

/** A panel's title bar, in edit mode (its cap's line) and outside it (the pane's own), and a tabbed cell's tabs:
 *  where a drop makes a tab. */
export const TITLE_BARS = `.board-edit-tag, ${PANE_TITLE_BARS}, .pane-tabs`

/** A place in the operator's words. */
export function placeWords(target: MoveTarget, nameOfKey: (key: string) => string): string {
  if (target.to === 'edge') return target.side === 'left' ? t('boardEdit.place.edgeLeft') : target.side === 'right' ? t('boardEdit.place.edgeRight') : target.side === 'top' ? t('boardEdit.place.edgeTop') : t('boardEdit.place.edgeBottom')
  const name = nameOfKey(target.anchor)
  if (target.to === 'tab') return t('boardEdit.place.tab', { name })
  if (target.to === 'swap') return t('boardEdit.place.swap', { name })
  if (target.to === 'split') return target.side === 'left' ? t('boardEdit.place.left', { name }) : t('boardEdit.place.right', { name })
  return target.where === 'before' ? t('boardEdit.place.above', { name }) : t('boardEdit.place.below', { name })
}

/** The canvas's own edge under the pointer, where it is within the band, and the ghost's box for it. */
export function edgeOf(r: Box, x: number, y: number): { side: 'left' | 'right' | 'top' | 'bottom'; box: Box } | null {
  if (x < r.left || x > r.left + r.width || y < r.top || y > r.top + r.height) return null
  const band = EDGE_BAND_PX
  if (x - r.left < band) return { side: 'left', box: { ...r, width: Math.min(r.width, band * 4) } }
  if (r.left + r.width - x < band) return { side: 'right', box: { ...r, left: r.left + r.width - Math.min(r.width, band * 4), width: Math.min(r.width, band * 4) } }
  if (y - r.top < band) return { side: 'top', box: { ...r, height: Math.min(r.height, band * 4) } }
  if (r.top + r.height - y < band) return { side: 'bottom', box: { ...r, top: r.top + r.height - Math.min(r.height, band * 4), height: Math.min(r.height, band * 4) } }
  return null
}

interface Place {
  region: HTMLElement
  target: MoveTarget
  at: BoardEditAt
  box: Box
}

/** Where a region says it is (BoardCanvas writes its size class while it is edited), with the canvas's measured size. */
function atOf(region: HTMLElement): BoardEditAt | null {
  const tier = region.dataset.editTier as BoardTier | undefined
  if (!tier) return null
  const canvas = region.classList.contains('board-canvas')
  const fontPx = parseFloat(getComputedStyle(region).fontSize) || 13
  return { region: canvas ? 'canvas' : 'head', tier, ...(canvas && region.clientWidth > 0 ? { canvas: { widthPx: region.clientWidth, fontPx } } : {}) }
}

/** The place under a point of the frame: a zone of a panel, or an edge of the canvas; null over anything else (the
 *  transmit strip, the dock, the page). `own`: the dragged panel's key, which is no place for itself. */
export function placeAt(frame: HTMLElement, x: number, y: number, own: string | null): Place | null {
  // ONLY WHAT IS TOPMOST AT THE POINT COUNTS. Where the frame scrolls, the transmit strip and the dock park OVER the
  // canvas, and the canvas and its panels lie on under them: a point on the strip or the dock is then also a point
  // "over" a panel, and must be no place. So the place is read from the one element the pointer is actually on, and
  // it is a place only where that element is inside the head or the canvas.
  const top = document.elementFromPoint?.(x, y) ?? null
  const region = top instanceof Element ? top.closest<HTMLElement>('.board-head, .board-canvas') : null
  if (!region || !frame.contains(region)) return null
  const at = atOf(region)
  if (!at) return null
  // The canvas's own edge first: it is a few pixels of a panel's box too, and means the edge.
  if (region.classList.contains('board-canvas')) {
    const edge = edgeOf(region.getBoundingClientRect(), x, y)
    if (edge) return { region, target: { to: 'edge', side: edge.side }, at, box: edge.box }
  }
  // The panel the pointer is on: its widget frame, or (the pointer on a handle or the guide) the frame under it
  // there; over a tabbed cell's tabs, the tab that is shown. In edit mode only a panel with a cap is a place (the
  // screen's own table has none and stays where it is).
  const tabs = top!.closest<HTMLElement>('.pane-tabs')
  const frameOf = (el: Element | null) => (el instanceof HTMLElement && el.classList.contains('board-widget') && region.contains(el) ? el : null)
  const widget =
    (tabs ? frameOf(tabs.closest('.board-cell')?.querySelector(':scope > .board-widget:not([hidden])') ?? null) : null) ??
    frameOf(top!.closest('.board-widget')) ??
    (document.elementsFromPoint?.(x, y) ?? []).map(frameOf).find((el) => el != null) ??
    null
  const anchor = widget?.dataset.item
  if (!widget || !anchor || anchor === own) return null
  if (!region.hasAttribute('data-board-live') && !widget.querySelector(':scope > .board-edit-cap')) return null
  const r = widget.getBoundingClientRect()
  if (top!.closest(TITLE_BARS) && region.contains(top!.closest(TITLE_BARS))) return { region, target: targetOf('title', anchor), at, box: { left: r.left, top: r.top, width: r.width, height: r.height } }
  const { zone, box } = zoneOf(r, x, y)
  return { region, target: targetOf(zone, anchor), at, box }
}

/** The part of a region's box a place means, on screen: the anchor panel's half (or the whole of it, for a tab), or
 *  the canvas's edge band. Null where the anchor is not drawn there. */
function boxOf(region: HTMLElement, target: MoveTarget): Box | null {
  if (target.to === 'edge') {
    const r = region.getBoundingClientRect()
    const band = EDGE_BAND_PX * 4
    const [w, h] = [Math.min(r.width, band), Math.min(r.height, band)]
    return target.side === 'left' ? { left: r.left, top: r.top, width: w, height: r.height } : target.side === 'right' ? { left: r.right - w, top: r.top, width: w, height: r.height } : target.side === 'top' ? { left: r.left, top: r.top, width: r.width, height: h } : { left: r.left, top: r.bottom - h, width: r.width, height: h }
  }
  const cap = [...region.querySelectorAll<HTMLElement>('.board-edit-cap')].find((c) => c.dataset.editItem === target.anchor && !c.closest('[hidden]'))
  if (!cap) return null
  const r = cap.getBoundingClientRect()
  const whole = { left: r.left, top: r.top, width: r.width, height: r.height }
  if (target.to === 'tab' || target.to === 'swap') return whole
  if (target.to === 'split') return target.side === 'left' ? { ...whole, width: r.width / 2 } : { ...whole, left: r.left + r.width / 2, width: r.width / 2 }
  return target.where === 'before' ? { ...whole, height: r.height / 2 } : { ...whole, top: r.top + r.height / 2, height: r.height / 2 }
}

/** Draw a region's ghost over a box on screen (in the region's own px), or take it away (null). One ghost a region.
 *  `words`: what the drop would do, said on the ghost; a refused place says that it is refused instead. */
function drawGhost(region: HTMLElement, box: Box | null, refused = false, words = ''): void {
  let ghost = region.querySelector<HTMLElement>(':scope > .board-edit-ghost')
  if (!box) return void ghost?.remove()
  if (!ghost) {
    ghost = document.createElement('div')
    ghost.className = 'board-edit-ghost be-ghost'
    ghost.setAttribute('aria-hidden', 'true')
    region.appendChild(ghost)
  }
  const r = region.getBoundingClientRect()
  const z = region.offsetWidth > 0 && r.width > 0 ? r.width / region.offsetWidth : 1
  const px = (v: number) => `${Math.round(v * 10) / 10}px`
  ghost.style.left = px((box.left - r.left) / z + region.scrollLeft)
  ghost.style.top = px((box.top - r.top) / z + region.scrollTop)
  ghost.style.width = px(box.width / z)
  ghost.style.height = px(box.height / z)
  ghost.toggleAttribute('data-refused', refused)
  ghost.textContent = refused ? t('boardEdit.drop.refused') : words
}

/** A panel's name by its key, read off the board as it is drawn (its widget frame says which widget it is). */
function nameIn(frame: HTMLElement, nameOf: (widget: string) => string): (key: string) => string {
  return (key) => nameOf([...frame.querySelectorAll<HTMLElement>('.board-widget')].find((w) => w.dataset.item === key)?.dataset.widget ?? key)
}

/** THE KEYBOARD'S PLACES: show where a picked-up panel would go (the same ghost a pointer's drag draws, in the same
 *  region), or show nothing (null). */
export function showPlace(region: HTMLElement | null, target: MoveTarget | null, words = ''): void {
  if (region) drawGhost(region, target ? boxOf(region, target) : null, false, words)
}

/** The pointer and what begins a drag: a React or a DOM pointer-down. */
interface Press {
  button: number
  clientX: number
  clientY: number
  currentTarget: EventTarget | null
}

/**
 * Begin watching a press for a drag (see the header). `frame`: the board frame the source is in. `owner`: the place
 * whose panels are asked (features/boards/boardEditMode `currentGestures`); absent, the place being edited. Returns a
 * function that says whether the press became a drag, for a click handler that must then do nothing.
 */
export function watchBoardDrag(e: Press, source: DragSource, frame: HTMLElement | null, owner: string | null = currentBoardEdit()?.place ?? null): () => boolean {
  if (e.button !== 0 || !frame || owner == null) return () => false
  const now = () => currentGestures(owner)
  const x0 = e.clientX
  const y0 = e.clientY
  let dragging = false
  let ghost: HTMLElement | null = null
  let place: Place | null = null
  let allowed = false
  const palette = frame.querySelector<HTMLElement>('.board-palette')
  const own = source.kind === 'panel' ? source.key : null
  const clear = () => {
    ghost?.remove()
    ghost = null
    place = null
    allowed = false
  }
  const end = () => {
    window.removeEventListener('pointermove', move, true)
    window.removeEventListener('pointerup', up, true)
    window.removeEventListener('pointercancel', cancel, true)
    window.removeEventListener('keydown', esc, true)
    window.removeEventListener('blur', cancel)
    unsubscribe()
    clear()
    if (dragging) {
      frame.removeAttribute('data-board-dragging')
      // The drawer comes back where it was tucked away for the drag.
      palette?.style.removeProperty('visibility')
    }
  }
  const move = (ev: PointerEvent) => {
    const api = now()
    // Edit mode ended or paused under the drag: it is over, and the release asks for nothing.
    if (!api || api.paused) return cancel()
    // The button is no longer held (it was let go outside the window, or the window lost the pointer): the drag is
    // over, and nothing is dropped.
    if (ev.buttons === 0) return cancel()
    if (!dragging) {
      if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < DRAG_START_PX) return
      dragging = true
      // (The frame says a panel is being carried: its cursor is the sheet's, boardEdit.css.)
      frame.setAttribute('data-board-dragging', '')
      // The whole canvas is a target while a panel is carried: the drawer tucks away and comes back on the drop.
      palette?.style.setProperty('visibility', 'hidden')
    }
    const next = placeAt(frame, ev.clientX, ev.clientY, own)
    if (!next) return clear()
    place = next
    allowed = api.move(source, next.target, next.at, true)
    if (ghost && ghost.parentElement !== next.region) ghost.remove()
    drawGhost(next.region, next.box, !allowed, placeWords(next.target, nameIn(frame, api.nameOf)))
    ghost = next.region.querySelector<HTMLElement>(':scope > .board-edit-ghost')
  }
  const up = () => {
    const [was, to, ok] = [dragging, place, allowed]
    end()
    if (was && to && ok) now()?.move(source, to.target, to.at)
  }
  const cancel = () => end()
  const esc = (ev: KeyboardEvent) => {
    if (ev.key === 'Escape') cancel()
  }
  // HEARD FIRST, ON THE WAY DOWN (capture): outside edit mode a panel's own content is live under the pointer, and a
  // list that keeps its pointer moves to itself (a table's own drag) must not be able to hide the carry from the
  // window. Nothing is stopped or prevented here: every other handler still has each event.
  window.addEventListener('pointermove', move, true)
  window.addEventListener('pointerup', up, true)
  window.addEventListener('pointercancel', cancel, true)
  window.addEventListener('keydown', esc, true)
  // The window losing the keyboard (alt-tab) ends a drag: it must not stay armed for a release that never comes.
  window.addEventListener('blur', cancel)
  // EDIT MODE PAUSING OR ENDING ENDS THE DRAG AT ONCE (a transmission began): the ghost, the frame's mark and the
  // tucked-away drawer do not stay up on the air waiting for the pointer to move.
  const unsubscribe = subscribeGestures(() => {
    const api = now()
    if (!api || api.paused) cancel()
  })
  return () => dragging
}
