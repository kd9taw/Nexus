// A NUMBER ON A COCKPIT STRIP THAT CAN BE TYPED (#674): the receive filter's width on Phone and CW, and Phone's
// manual notch. Click the number, type hertz, press Enter.
//
// Nothing is sent while typing; Enter sends; Esc sends nothing; the WINDOW losing focus, or a dialog that opens by
// itself, sends nothing and keeps the draft. A box left as it was opened sends nothing, so a radio whose own knob
// moved while the box stood open is not put back.
//
// ⛔ LEAVING THE BOX SENDS ONLY WHERE THE OPERATOR STAYS: Tab to the next control, or a press on a plain part of this
// cockpit or in another box to type in (`pressSends`). Any other way out drops the draft. The station writes a width at
// its next poll, by when a press on another screen's tab has changed the mode: 500 typed on Phone, then the FT tab,
// narrowed the FT8 filter. So a press on anything that acts closes the box at once, before what it does; and a box
// that goes by itself (its screen gone, a shortcut, focus moved by the app) sends nothing, because nothing here saw
// the operator leave it. The press decides, never `relatedTarget`: on a Mac that is null for a button.
//
// A typed number is held to the control's limits and NOT rounded to its button step: 1950 is a filter many radios
// have and no 100 Hz step reaches. The number drawn afterwards is the host's, so it is what the radio reports.
//
// ⚠️ THE BOX STANDS ON THE NUMBER, OUT OF THE FLOW: the number keeps its place, hidden, underneath, so opening the
// box moves nothing beside it.
//
// ⚠️ KEYS. Closing the box removes it, so the keyboard falls back to the page and Space is Phone's PTT again. Only
// Enter is kept from the window. Esc goes on: the stop hears it first (`useEscStop`, capture phase), box or no box.
// So do the F-keys, which the cockpits hold back from the webview.
import { useEffect, useRef, useState } from 'react'
import { parseOperatorNumber } from '../numInput'

/** The hertz typed, or NaN. Where the number is DRAWN in kilohertz ("2.4k"), it may be typed the same way: "2.4",
 *  "2,4", "3.0" or "2.4k". A number with no decimal mark and no k is always hertz: "3" is 3 Hz. */
export function parseTypedHz(raw: string, drawnInKhz: boolean): number {
  const k = drawnInKhz ? /^\s*(.*?)\s*k(?:hz)?\s*$/i.exec(raw) : null
  if (k) return parseOperatorNumber(k[1]) * 1000
  const n = parseOperatorNumber(raw)
  return drawnInKhz && n < 10 && /[.,]/.test(raw) ? n * 1000 : n
}

/** What a press does something to. Every list row is here: many are plain elements with a click of their own. */
const ACTS = [
  'button', 'a', 'select', 'summary', 'label', 'input', 'canvas', 'tr', 'li', '[tabindex]', '[data-pane-grip]',
  ...['button', 'link', 'tab', 'menuitem', 'option', 'row', 'listitem', 'checkbox', 'radio', 'switch', 'slider', 'separator'].map((role) => `[role="${role}"]`),
  // The band display under a dial.
  '.vfo-act',
].join(',')
/** A box to type in, and the number that opens one: a press there changes nothing by itself. */
const TYPES = ['input:not([type])', ...['text', 'search', 'number'].map((type) => `input[type="${type}"]`), 'textarea', '.hz-entry-btn'].join(',')
/** The panes with a plain part. In any other (the spots, Needed, band activity, the operator's own boxes, one added
 *  later) a press may work a station, so all of it counts as acting. */
const PLAIN_PANES = new Set([
  'filterDsp', 'levels', 'receiver', 'transmitter', 'rigctl', 'rigscope', 'contact', 'log', 'modeGrid',
  'vfoA', 'vfoB', 'tuning', 'radioHeadLine', 'radioScope', 'txMetersPane', 'txmeters',
])

/** Whether a press on `target` leaves `box` with its number sent. In doubt, no. */
function pressSends(target: Element, box: Element): boolean {
  const cockpit = box.closest('main')
  if (!cockpit?.contains(target)) return false
  const dialog = target.closest('[role="dialog"],[role="alertdialog"]')
  if (dialog && !dialog.contains(box)) return false
  if (target.closest(TYPES)) return true
  const acts = target.closest(ACTS)
  // What stands round the box as well (the notch's own label) is no control beside it.
  if (acts && cockpit.contains(acts) && !acts.contains(box)) return false
  const pane = target.closest<HTMLElement>('[data-pane],[data-widget]')
  return !pane || !cockpit.contains(pane) || PLAIN_PANES.has(pane.dataset.pane ?? pane.dataset.widget ?? '')
}

interface Props {
  /** The value now, in hertz, or null when the radio has not said. */
  hz: number | null
  /** The number as the host draws it. */
  text: string
  minHz: number
  maxHz: number
  onCommit: (hz: number) => void
  disabled?: boolean
  /** The number is drawn in kilohertz (`parseTypedHz`). */
  drawnInKhz?: boolean
  /** The box's name. */
  label: string
  /** The number's name as a button: it holds the number itself. */
  openLabel: string
  /** The number's tooltip: how to type it, or why it cannot be typed now. */
  title: string
  describedBy?: string
  /** A value that may be zero or below (the IF shift): "-300", "−300" and "0" are numbers to send. */
  signed?: boolean
}

export function HzEntry({ hz, text, minHz, maxHz, onCommit, disabled = false, drawnInKhz = false, label, openLabel, title, describedBy, signed = false }: Props) {
  // null = closed. `seed` is what the box opened with.
  const [draft, setDraft] = useState<string | null>(null)
  const seed = useRef('')
  // Closed by Enter or Esc: removing a focused box can fire a blur, which must not send after it.
  const closed = useRef(true)
  // The operator is leaving by a way that sends: set by the Tab or the press, read by the blur it causes.
  const sends = useRef(false)
  const input = useRef<HTMLInputElement>(null)
  // A control that goes dead closes its box, and does not open it again when it comes back.
  useEffect(() => {
    if (!disabled) return
    closed.current = true
    setDraft(null)
  }, [disabled])

  const open = () => {
    sends.current = false
    seed.current = hz == null ? '' : String(Math.round(hz))
    closed.current = false
    setDraft(seed.current)
  }
  const close = (send: boolean) => {
    if (closed.current) return
    closed.current = true
    setDraft(null)
    if (!send || disabled || draft == null || draft.trim() === seed.current) return
    const typed = parseTypedHz(signed ? draft.replace('−', '-') : draft, drawnInKhz)
    if (!Number.isFinite(typed) || (!signed && typed <= 0)) return
    const next = Math.min(maxHz, Math.max(minHz, Math.round(typed)))
    if (next !== hz) onCommit(next)
  }
  const editing = draft != null && !disabled
  useEffect(() => {
    if (!editing) return
    const onPress = (e: Event) => {
      const box = input.current
      const target = e.target
      if (!box || !(target instanceof Element) || target === box) return
      sends.current = pressSends(target, box)
      if (sends.current) return
      closed.current = true
      setDraft(null)
    }
    // A press that took no focus is over with its click.
    const onClick = () => {
      sends.current = false
    }
    document.addEventListener('pointerdown', onPress, true)
    document.addEventListener('click', onClick, true)
    return () => {
      document.removeEventListener('pointerdown', onPress, true)
      document.removeEventListener('click', onClick, true)
    }
  }, [editing])

  return (
    <span className={`hz-entry${editing ? ' editing' : ''}`}>
      <button
        type="button"
        className="hz-entry-btn"
        disabled={disabled}
        aria-label={openLabel}
        aria-describedby={describedBy}
        title={title}
        onClick={open}
      >
        {text}
      </button>
      {editing && (
        <input
          ref={input}
          className="hz-entry-input"
          type="text"
          inputMode="decimal"
          autoComplete="off"
          autoFocus
          value={draft}
          aria-label={label}
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            sends.current = e.key === 'Tab' && !e.ctrlKey && !e.altKey && !e.metaKey
            if (e.key === 'Enter') {
              e.preventDefault()
              e.stopPropagation()
              close(true)
            } else if (e.key === 'Escape') {
              close(false)
            }
          }}
          onBlur={(e) => {
            if (!document.hasFocus()) return
            const to = e.relatedTarget instanceof Element ? e.relatedTarget : null
            const dialog = to?.closest('[role="dialog"],[role="alertdialog"]')
            if (dialog && !dialog.contains(e.currentTarget)) return
            close(sends.current)
          }}
        />
      )}
    </span>
  )
}
