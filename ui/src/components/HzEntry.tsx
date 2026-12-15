// A NUMBER ON A COCKPIT STRIP THAT CAN BE TYPED (#674): the receive filter's width on Phone and CW, and Phone's
// manual notch. Click the number, type hertz, press Enter.
//
// The rules are the dial's own (`FrequencyReadout`): nothing is sent while typing; Enter sends, and so does leaving
// the box for something else in the window; Esc sends nothing; the WINDOW losing focus, or a dialog that opens by
// itself, sends nothing and keeps the draft. One rule more: a box left as it was opened sends nothing, so a radio
// whose own knob moved while the box stood open is not put back.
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
 *  "2,4" or "2.4k". A whole number is always hertz. */
export function parseTypedHz(raw: string, drawnInKhz: boolean): number {
  const k = drawnInKhz ? /^\s*(.*?)\s*k(?:hz)?\s*$/i.exec(raw) : null
  if (k) return parseOperatorNumber(k[1]) * 1000
  const n = parseOperatorNumber(raw)
  return drawnInKhz && n < 10 && !Number.isInteger(n) ? n * 1000 : n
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
}

export function HzEntry({ hz, text, minHz, maxHz, onCommit, disabled = false, drawnInKhz = false, label, openLabel, title, describedBy }: Props) {
  // null = closed. `seed` is what the box opened with.
  const [draft, setDraft] = useState<string | null>(null)
  const seed = useRef('')
  // Closed by Enter or Esc: removing a focused box can fire a blur, which must not send after it.
  const closed = useRef(true)
  // A control that goes dead closes its box, and does not open it again when it comes back.
  useEffect(() => {
    if (!disabled) return
    closed.current = true
    setDraft(null)
  }, [disabled])

  const open = () => {
    seed.current = hz == null ? '' : String(Math.round(hz))
    closed.current = false
    setDraft(seed.current)
  }
  const close = (send: boolean) => {
    if (closed.current) return
    closed.current = true
    setDraft(null)
    if (!send || disabled || draft == null || draft.trim() === seed.current) return
    const typed = parseTypedHz(draft, drawnInKhz)
    if (!Number.isFinite(typed) || typed <= 0) return
    const next = Math.min(maxHz, Math.max(minHz, Math.round(typed)))
    if (next !== hz) onCommit(next)
  }
  const editing = draft != null && !disabled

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
            close(true)
          }}
        />
      )}
    </span>
  )
}
