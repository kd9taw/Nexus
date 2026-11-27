// THE DIVIDERS OF A BOARD IN EDIT MODE — the bars a pointer drags to resize: between two columns, between two rows
// that share height, and between two feeds of one stack. Drawn by the canvas over its own box and by nothing else.
//
// WHAT THEY GUARANTEE
//   · THEY ARE INSIDE THE CANVAS. Each bar is a child of the canvas, out of flow, placed from the cells' own measured
//     boxes; the canvas clips what it holds and is a stacking context under the transmit strip and the dock, so a bar,
//     at rest or dragged, cannot reach either. They add no box to the frame.
//   · A DRAG MOVES THE BAR AND NOTHING ELSE. While it is held the bar follows the pointer in whole steps (guide units
//     for a column, twelfths of what two neighbours share for a row or a stack) by a transform, which changes no
//     layout; the board changes once, on the release, through the owner (features/boards/boardEditMode `divide`).
//   · IT STOPS WHERE THE ENGINE STOPS. Each step is asked of the owner first (a dry run of the same edit, with the
//     canvas's measured size): the bar goes no further than the last step the engine takes, so no panel is dragged
//     under its minimum on this window, and the words on the bar say when it is at its limit. Not by colour alone.
//   · ESC CANCELS A DRAG AND STILL HALTS (the key is read, not prevented or stopped); a transmission that begins
//     cancels it too, and no bar is drawn while edits are paused. So do the window losing the keyboard, the pointer
//     being taken away with no release, and the canvas changing size class under the drag.
//   · THE KEYBOARD NEEDS NONE OF THEM: a panel's cap resizes with Shift and the arrows (BoardEditLayer). The bars are
//     a pointer's, so they are no tab stop and are not announced.
import { useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from 'react'
import { t } from '../../i18n'
import { columnUnits, GUIDE_UNITS } from './boardEdit'
import type { BoardEditApi, BoardEditAt, DividerRef } from './boardEditMode'
import { BOARD_GAP_PX, rowKinds, type ResolvedLayout, type SizingOf } from './boardGrid'

export interface Bar {
  ref: DividerRef
  axis: 'x' | 'y'
  /** Its line, in the canvas's own px (scroll included): the centre across its axis, the start and length along it. */
  at: number
  from: number
  length: number
  /** One step of a drag, in px. */
  stepPx: number
  /** What it reads at rest, for the bubble: the two sides' sizes in the guide's units (a column), else nothing. */
  sides?: [number, number]
}

/** The bars of a canvas, measured from its cells (see the header). Pure of React: a test hands it boxes. */
export function barsOf(
  resolved: ResolvedLayout,
  sizing: SizingOf,
  canvasWidth: number,
  box: (sel: { cell: string } | { item: string }) => { x: number; y: number; w: number; h: number } | null,
): Bar[] {
  const bars: Bar[] = []
  const cells = resolved.cells.map((c) => ({ c, b: box({ cell: c.key }) })).filter((x): x is { c: (typeof resolved.cells)[number]; b: { x: number; y: number; w: number; h: number } } => x.b != null && x.b.w > 0)
  if (cells.length === 0) return bars
  const top = Math.min(...cells.map((x) => x.b.y))
  const bottom = Math.max(...cells.map((x) => x.b.y + x.b.h))
  const left = Math.min(...cells.map((x) => x.b.x))
  const right = Math.max(...cells.map((x) => x.b.x + x.b.w))
  const half = BOARD_GAP_PX / 2
  // Columns: only where the canvas draws the arrangement's own tracks (a reflow merged them, and a merged track is
  // not the one a drag would change).
  if (!resolved.reflowed && resolved.cols > 1) {
    const units = columnUnits(resolved.layout)
    const unitPx = Math.max(1, (canvasWidth - (resolved.cols - 1) * BOARD_GAP_PX) / GUIDE_UNITS)
    for (let i = 0; i < resolved.cols - 1; i++) {
      const ends = cells.find((x) => x.c.x + x.c.w - 1 === i)
      const starts = cells.find((x) => x.c.x === i + 1)
      const at = ends ? ends.b.x + ends.b.w + half : starts ? starts.b.x - half : null
      if (at != null) bars.push({ ref: { kind: 'col', index: i }, axis: 'x', at, from: top, length: bottom - top, stepPx: unitPx, sides: [units[i], units[i + 1]] })
    }
  }
  // Rows: between two rows that share height (a row of strips is its content's).
  const { kinds } = rowKinds(resolved.layout, sizing)
  for (let j = 0; j < resolved.rows - 1; j++) {
    if (kinds[j] !== 'fr' || kinds[j + 1] !== 'fr') continue
    const above = cells.filter((x) => x.c.y + x.c.h - 1 === j)
    const below = cells.filter((x) => x.c.y === j + 1)
    if (above.length === 0 || below.length === 0) continue
    const y0 = Math.min(...cells.filter((x) => x.c.y === j).map((x) => x.b.y), ...above.map((x) => x.b.y))
    const y1 = Math.max(...above.map((x) => x.b.y + x.b.h))
    const y2 = Math.max(...cells.filter((x) => x.c.y + x.c.h - 1 === j + 1).map((x) => x.b.y + x.b.h), ...below.map((x) => x.b.y + x.b.h))
    bars.push({ ref: { kind: 'row', index: j }, axis: 'y', at: y1 + half, from: left, length: right - left, stepPx: Math.max(1, (y2 - y0) / 12) })
  }
  // Stacks: under a feed that has another feed below it in its cell.
  for (const { c, b } of cells) {
    if (c.tabs) continue
    c.items.forEach((item, n) => {
      const next = c.items[n + 1]
      if (!next || item.role !== 'fill' || next.role !== 'fill') return
      const [a, z] = [box({ item: item.key }), box({ item: next.key })]
      if (!a || !z || a.h <= 0 || z.h <= 0) return
      bars.push({ ref: { kind: 'stack', key: item.key }, axis: 'y', at: a.y + a.h + half, from: b.x, length: b.w, stepPx: Math.max(1, (a.h + z.h) / 12) })
    })
  }
  return bars
}

const refId = (r: DividerRef) => (r.kind === 'stack' ? `stack:${r.key}` : `${r.kind}:${r.index}`)

export function BoardDividers({ canvas, edit, at, resolved, sizing }: { canvas: RefObject<HTMLDivElement>; edit: BoardEditApi; at: BoardEditAt; resolved: ResolvedLayout; sizing: SizingOf }) {
  const [bars, setBars] = useState<Bar[]>([])
  // Measured from the cells as they stand, and again whenever the canvas or a cell changes size.
  useLayoutEffect(() => {
    const el = canvas.current
    if (!el) return
    const measure = () => {
      const origin = el.getBoundingClientRect()
      const z = origin.width > 0 && el.offsetWidth > 0 ? origin.width / el.offsetWidth : 1
      const box = (sel: { cell: string } | { item: string }) => {
        const target = 'cell' in sel ? [...el.querySelectorAll<HTMLElement>(':scope > .board-cell')].find((c) => c.dataset.cell === sel.cell) : [...el.querySelectorAll<HTMLElement>('.board-widget')].find((w) => w.dataset.item === sel.item && !w.hidden)
        if (!target) return null
        const r = target.getBoundingClientRect()
        return { x: (r.left - origin.left) / z + el.scrollLeft, y: (r.top - origin.top) / z + el.scrollTop, w: r.width / z, h: r.height / z }
      }
      const next = barsOf(resolved, sizing, el.clientWidth, box)
      setBars((was) => (JSON.stringify(was) === JSON.stringify(next) ? was : next))
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    for (const c of el.querySelectorAll(':scope > .board-cell, .board-widget')) ro.observe(c)
    return () => ro.disconnect()
  }, [canvas, resolved, sizing])
  return (
    <>
      {bars.map((bar) => (
        <DividerBar key={refId(bar.ref)} bar={bar} edit={edit} at={at} />
      ))}
    </>
  )
}

export function DividerBar({ bar, edit, at }: { bar: Bar; edit: BoardEditApi; at: BoardEditAt }) {
  const [steps, setSteps] = useState<number | null>(null)
  const [limit, setLimit] = useState(false)
  // A drag still in flight when the bar goes (its board changed, edit mode ended, a transmission began) is cancelled.
  const inFlight = useRef<(() => void) | null>(null)
  useLayoutEffect(() => () => inFlight.current?.(), [])
  // …and so is one whose size class changed under it: its steps were measured for the arrangement that was on screen.
  useLayoutEffect(() => () => inFlight.current?.(), [at.tier, at.region])
  const x = bar.axis === 'x'
  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    e.preventDefault()
    const el = e.currentTarget
    try {
      el.setPointerCapture(e.pointerId)
    } catch {
      /* a synthetic pointer: the window listeners still track it */
    }
    const rect = el.getBoundingClientRect()
    const z = (x ? rect.width / el.offsetWidth : rect.height / el.offsetHeight) || 1
    const p0 = x ? e.clientX : e.clientY
    let now = 0
    // The furthest step the engine takes, no further than asked: each one is a dry run of the edit itself.
    const reach = (want: number): number => {
      const dir = Math.sign(want)
      let ok = 0
      for (let s = dir; dir !== 0 && Math.abs(s) <= Math.abs(want); s += dir) {
        if (!edit.divide(bar.ref, s, at, true)) break
        ok = s
      }
      return ok
    }
    const end = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', cancel)
      window.removeEventListener('keydown', esc)
      window.removeEventListener('blur', cancel)
      el.removeEventListener('lostpointercapture', lost)
      document.body.classList.remove('resizing')
      inFlight.current = null
      setSteps(null)
      setLimit(false)
    }
    const move = (ev: PointerEvent) => {
      const want = Math.round(((x ? ev.clientX : ev.clientY) - p0) / z / bar.stepPx)
      now = reach(want)
      setSteps(now)
      setLimit(now !== want)
    }
    const up = () => {
      const done = now
      end()
      if (done !== 0) edit.divide(bar.ref, done, at)
    }
    const cancel = () => end()
    const esc = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') cancel()
    }
    // The pointer taken away (another window, the system) with no release: the drag is over, nothing is applied.
    const lost = () => inFlight.current && cancel()
    document.body.classList.add('resizing')
    window.addEventListener('blur', cancel)
    el.addEventListener('lostpointercapture', lost)
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', cancel)
    window.addEventListener('keydown', esc)
    inFlight.current = cancel
    setSteps(0)
  }
  const shift = (steps ?? 0) * bar.stepPx
  const words =
    steps == null
      ? null
      : bar.sides
        ? t('boardEdit.bar.columns', { left: bar.sides[0] + steps, right: bar.sides[1] - steps, of: GUIDE_UNITS })
        : t('boardEdit.bar.share', { steps: Math.abs(steps) })
  return (
    <div
      className="board-edit-bar be-bar"
      aria-hidden="true"
      data-divider={refId(bar.ref)}
      data-axis={bar.axis}
      data-dragging={steps != null ? '' : undefined}
      data-limit={limit ? '' : undefined}
      style={{
        left: x ? bar.at - 6 : bar.from,
        top: x ? bar.from : bar.at - 6,
        width: x ? 12 : bar.length,
        height: x ? bar.length : 12,
        cursor: x ? 'col-resize' : 'row-resize',
        transform: steps ? (x ? `translateX(${shift}px)` : `translateY(${shift}px)`) : undefined,
      }}
      onPointerDown={onPointerDown}
    >
      {words != null && (
        <span className="be-bubble">
          {words}
          {limit ? ` · ${t('boardEdit.bar.limit')}` : ''}
        </span>
      )}
    </div>
  )
}
