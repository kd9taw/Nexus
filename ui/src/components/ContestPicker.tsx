// ---------------------------------------------------------------------------
// ⭐ THE CONTEST PICKER — a field that shows the picked contest and opens the shared pick list
// (ContestPickList.tsx) in a floating box under it, the search box on top. Settings ▸ Contesting's
// Event card draws it; the contest setup's pick step draws the same list, so the two cannot differ.
//
// It picks and nothing else: a row calls `onPick` and the box closes. What a pick means is the host's.
//
// ⛔ THE BOX IS OUT OF EVERY LAYOUT AND CONFINED TO ITS SCROLLER. It is portaled to <body> and
// `position: fixed`, so the Settings columns cannot fragment or clip it and nothing moves when it
// opens. It is placed inside the rectangle of the scroller the field sits in (`placePicker`), so it
// can never reach the shell's bars (Stop TX) or Save's bar. Its sizes are inline px from that
// measurement: the stylesheet needs no window units. The box stands in real window pixels and its
// content re-applies `--ui-zoom` (the portal-zoom contract). Geometry is the browser probe's
// (`scripts/browser-probe --desktop contestpick`); jsdom lays nothing out.
//
// CLOSING: a pick, Esc, a press outside it, the trigger again, any scroll of the scroller, a window
// resize, Tab out of either end (forward, on to what follows the field), or the field being locked or
// unmounted. It closes rather than
// follows, so it is never glued to something stale. Esc is never prevented or stopped here: on a
// screen where Esc is the stop key the same press still stops.
//
// THE KEYBOARD: Enter, Space or ArrowDown on the field opens it with the caret in the search box;
// the rest is the list's (arrows, Home, End, Enter, a letter goes to the box). Tab walks search box →
// the rows (one stop) → "Build or import your own…". After a pick or Esc the keyboard is back on the field.
// ---------------------------------------------------------------------------
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { t } from '../i18n'
import type { ContestWindow } from '../api'
import { contestName } from '../fdEvent'
import { ContestPickList, contestWhen } from './ContestPickList'

interface Box {
  left: number
  top: number
  right: number
  bottom: number
}
/** Where the box goes, in window pixels: under the field (`top`) or over it (`bottom`, from the window's bottom edge). */
export interface PickerPlace {
  left: number
  width: number
  maxHeight: number
  top?: number
  bottom?: number
}

const EDGE = 8
const GAP = 4
/** The box's width in effective px: the field's own, within these. */
const MIN_W = 420
const MAX_W = 560
const MAX_H = 440
/** Less room than this under the field, and more over it: it opens upward. */
const FLIP_UNDER = 240
/** Less room than this on both sides: the box stands over the field instead of beside it. */
const MIN_SIDE = 160

/**
 * Place the box for a field at `trigger` inside `bounds` (the scroller's rectangle), in a window
 * `viewH` tall, at the app's `zoom`. Pure, so the rule is tested without a browser. The box never
 * leaves `bounds`: it is as wide as the field (420 to 560 effective px, never wider than the bounds
 * less a margin) and as tall as the room on its side allows, up to 440 effective px. Where neither
 * side has room for a short list it stands over the field, still inside the bounds.
 */
export function placePicker(trigger: Box, bounds: Box, viewH: number, zoom: number): PickerPlace {
  const room = Math.max(0, bounds.right - bounds.left - 2 * EDGE)
  const width = Math.min(Math.max(trigger.right - trigger.left, MIN_W * zoom), MAX_W * zoom, room)
  const left = Math.max(bounds.left + EDGE, Math.min(trigger.left, bounds.right - EDGE - width))
  const under = bounds.bottom - EDGE - (trigger.bottom + GAP)
  const over = trigger.top - GAP - (bounds.top + EDGE)
  const up = under < FLIP_UNDER * zoom && over > under
  // Neither side holds even a short list (a window under the comfort floor): it takes the scroller's
  // height, over the field. Esc, a pick or a press outside still closes it.
  if (Math.max(under, over) < MIN_SIDE * zoom) {
    return { left, width, top: bounds.top + EDGE, maxHeight: Math.max(0, Math.min(MAX_H * zoom, bounds.bottom - bounds.top - 2 * EDGE)) }
  }
  const maxHeight = Math.max(0, Math.min(MAX_H * zoom, up ? over : under))
  return up ? { left, width, maxHeight, bottom: viewH - (trigger.top - GAP) } : { left, width, maxHeight, top: trigger.bottom + GAP }
}

const rectOf = (el: Element): Box => {
  const r = el.getBoundingClientRect()
  return { left: r.left, top: r.top, right: r.right, bottom: r.bottom }
}

export function ContestPicker({
  value,
  onPick,
  windows,
  exclude,
  disabled = false,
  open,
  onOpenChange,
  onBuild,
}: {
  /** The picked contest's id; blank while none is chosen (the field then asks for one). */
  value: string
  onPick: (id: string) => void
  /** Each contest's running-or-next window; null while not known. */
  windows: readonly ContestWindow[] | null
  /** Contests left out of the list, by id. */
  exclude?: readonly string[]
  /** Locked: the field cannot open, and an open box closes. */
  disabled?: boolean
  open: boolean
  onOpenChange: (open: boolean) => void
  /** "Build or import your own…": the host opens the contest setup, where both are. */
  onBuild: () => void
}) {
  const trigger = useRef<HTMLButtonElement>(null)
  const box = useRef<HTMLDivElement>(null)
  const [place, setPlace] = useState<PickerPlace | null>(null)
  const shown = open && !disabled
  const now = Date.now() / 1000
  const window_ = value ? (windows?.find((w) => w.id === value) ?? null) : null

  /** Close; `back` puts the keyboard on the field again (a pick, Esc, Tab out), a press outside does not. */
  const close = useCallback(
    (back: boolean) => {
      onOpenChange(false)
      if (back) trigger.current?.focus({ preventScroll: true })
    },
    [onOpenChange],
  )

  // A locked field holds no open box.
  useEffect(() => {
    if (open && disabled) onOpenChange(false)
  }, [open, disabled, onOpenChange])

  // Placed once, as it opens: it closes on anything that would move the field.
  useLayoutEffect(() => {
    if (!shown || !trigger.current) return setPlace(null)
    const scroller = trigger.current.closest('.settings-scroll')
    const view: Box = { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight }
    const s = scroller ? rectOf(scroller) : view
    // Nothing laid out (no scroller box): the window is the bounds.
    const bounds: Box =
      s.right - s.left > 0 && s.bottom - s.top > 0
        ? { left: Math.max(s.left, 0), top: Math.max(s.top, 0), right: Math.min(s.right, view.right), bottom: Math.min(s.bottom, view.bottom) }
        : view
    const zoom = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--ui-zoom')) || 1
    setPlace(placePicker(rectOf(trigger.current), bounds, window.innerHeight, zoom))
    const shut = () => onOpenChange(false)
    scroller?.addEventListener('scroll', shut)
    window.addEventListener('resize', shut)
    return () => {
      scroller?.removeEventListener('scroll', shut)
      window.removeEventListener('resize', shut)
    }
  }, [shown, onOpenChange])

  // Once placed: the caret in the search box, the picked row in view.
  const placed = shown && !!place
  useEffect(() => {
    if (!placed) return
    box.current?.querySelector<HTMLInputElement>('.contest-pick-search')?.focus({ preventScroll: true })
    box.current?.querySelector('.contest-setup-pick.sel')?.scrollIntoView?.({ block: 'nearest' })
  }, [placed])

  // Esc closes it (never prevented: it may be the stop key too); so does a press outside it, which
  // still lands where it was aimed. A press on the field is the field's own (it toggles).
  useEffect(() => {
    if (!shown) return
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') close(true)
    }
    const onDown = (e: PointerEvent) => {
      const at = e.target as Node | null
      if (at && (box.current?.contains(at) || trigger.current?.contains(at))) return
      close(false)
    }
    window.addEventListener('keydown', onKey)
    document.addEventListener('pointerdown', onDown, true)
    return () => {
      window.removeEventListener('keydown', onKey)
      document.removeEventListener('pointerdown', onDown, true)
    }
  }, [shown, close])

  // Tab out of either end closes it, as a dropdown does: Shift+Tab off the search box lands on the field;
  // Tab off the last stop puts the keyboard on the field and lets the browser's own Tab carry on from
  // there, to whatever follows the field. Tab between the stops (search, a row, the foot) is the browser's.
  const onBoxKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== 'Tab') return
    const stops = [...(box.current?.querySelectorAll<HTMLElement>('input, button:not([tabindex="-1"])') ?? [])].filter((el) => !el.hasAttribute('disabled'))
    if (e.target !== (e.shiftKey ? stops[0] : stops[stops.length - 1])) return
    if (e.shiftKey) e.preventDefault()
    close(true)
  }

  const build = () => {
    close(false)
    onBuild()
  }
  const style: CSSProperties = place
    ? { left: place.left, top: place.top, bottom: place.bottom, width: place.width, maxHeight: place.maxHeight }
    : { left: 0, top: 0, visibility: 'hidden' }
  const name = value ? contestName(value) : t('settings.contestPick.contest.choose')
  return (
    <>
      <button
        ref={trigger}
        type="button"
        className="contest-picker-trigger"
        aria-haspopup="dialog"
        aria-expanded={shown}
        disabled={disabled}
        // The full name, where a long one ends in an ellipsis.
        title={value ? name : undefined}
        onClick={() => onOpenChange(!shown)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' && !shown) {
            e.preventDefault()
            onOpenChange(true)
          }
        }}
      >
        <span className="contest-picker-name">{name}</span>
        <span className="contest-picker-caret" aria-hidden="true">▾</span>
      </button>
      {window_ && <span className="settings-hint mono contest-picker-when">{contestWhen(window_, now)}</span>}
      {shown &&
        createPortal(
          <div
            ref={box}
            className="contest-picker-box"
            role="dialog"
            aria-modal="false"
            aria-label={t('contestPick.dialog.aria')}
            data-placed={place ? 'yes' : 'no'}
            style={style}
            onKeyDown={onBoxKeyDown}
          >
            <div className="contest-picker-body" style={{ zoom: 'var(--ui-zoom, 1)' }}>
              <ContestPickList
                value={value}
                onPick={(id) => {
                  onPick(id)
                  close(true)
                }}
                windows={windows}
                exclude={exclude}
                roving
                empty={
                  <button type="button" className="settings-refresh" onClick={build}>
                    {t('customContest.pick.build')}
                  </button>
                }
              />
              <button type="button" className="contest-picker-foot" onClick={build}>
                {t('contestPick.own.action')}
              </button>
            </div>
          </div>,
          document.body,
        )}
    </>
  )
}
