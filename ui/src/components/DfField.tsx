// The typed audio-offset entry: WSJT-X's Rx/Tx Hz spinners. FT8/FT4's header has had it since
// the cockpit was built; JS8 takes the same field (#448), so it lives here instead of inside
// OperateCockpit. A display of the engine's offset that commits a typed one: the engine owns
// the clamp per tier and, on JS8, the hold on the TX offset while a message waits or goes out.
import { useEffect, useRef, useState } from 'react'
import { t } from '../i18n'
import { clampOffsetHz } from '../txMessages'
import { MSK144_FTOL_DEFAULT_HZ, MSK144_FTOL_VALUES_HZ, MSK144_RX_MAX_HZ, MSK144_RX_MIN_HZ, MSK144_RX_STEP_HZ } from '../msk144'
import { setMsk144Ftol } from '../api'
import { withErrorToast } from '../toast'
import type { AppSnapshot } from '../types'

/** The two fields' labels: direction tokens that also read out in each field's accessible
 *  name. `Hz` is a unit symbol. */
export const DF_RX = 'Rx'
export const DF_TX = 'Tx'
/** WSJT-X's own name for the control, kept as it is in every language (as JTTY's is). */
export const FTOL_LABEL = 'F Tol'
const HZ_UNIT = 'Hz'

/**
 * A compact labeled DF (audio offset) entry: tracks the snapshot value while
 * idle, commits on Enter/blur (rounded + clamped 200–4000 Hz), and reverts on
 * garbage input. Enter just blurs — the single commit happens in onBlur.
 *
 * `disabled` (with `title` saying why) is for an offset the engine would refuse to move: a typed
 * value it then ignored would sit in the box as if it had been taken.
 *
 * `min`, `max` and `step` are for a mode whose offset has a range of its own (MSK144's Rx,
 * 1400–1600 in steps of 10): the box then holds a typed value to that range, as the engine does.
 */
export function DfField({
  label,
  hz,
  onCommit,
  disabled = false,
  title,
  min = 200,
  max = 4000,
  step = 1,
}: {
  label: string
  hz: number
  onCommit: (hz: number) => void
  disabled?: boolean
  title?: string
  min?: number
  max?: number
  step?: number
}) {
  const [text, setText] = useState(() => String(Math.round(hz)))
  const [editing, setEditing] = useState(false)
  const editingRef = useRef(editing)
  editingRef.current = editing
  // Track the live prop ONLY when it actually changes — keying the effect on
  // `editing` too made the blur's clamped value flash back to the stale prop
  // for the IPC round-trip (commit sets text + editing in the same render).
  useEffect(() => {
    if (!editingRef.current) setText(String(Math.round(hz)))
  }, [hz])
  const commit = () => {
    setEditing(false)
    const n = Number(text)
    if (text.trim() !== '' && Number.isFinite(n)) {
      const clamped = Math.max(min, Math.min(max, clampOffsetHz(n)))
      setText(String(clamped))
      if (clamped !== Math.round(hz)) onCommit(clamped)
    } else {
      setText(String(Math.round(hz))) // revert garbage
    }
  }
  return (
    <label className="df-field" title={title ?? t('operate.header.df.title', { label })}>
      <span className="df-label">{label}</span>
      <input
        type="number"
        inputMode="numeric"
        min={min}
        max={max}
        step={step}
        value={text}
        disabled={disabled}
        aria-label={t('operate.header.df.aria', { label })}
        onFocus={() => setEditing(true)}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault()
            ;(e.target as HTMLInputElement).blur()
          }
        }}
      />
      <span className="df-unit">{HZ_UNIT}</span>
    </label>
  )
}

/**
 * MSK144's F Tol: how far either side of Rx the decoder searches. WSJT-X's control with WSJT-X's
 * values (`msk144.ts`), in the Tx box's place, which WSJT-X hides in this mode: MSK144 transmits
 * on 1500 Hz whatever the Tx offset says. A narrow write of its own, like the T/R period's: a
 * full settings save would clear the TX queue.
 */
export function FtolField({ hz, onSnap }: { hz: number | undefined; onSnap?: (s: AppSnapshot) => void }) {
  const value = hz ?? MSK144_FTOL_DEFAULT_HZ
  // A value the list does not hold (a station older or newer than this one) is still shown.
  const choices = MSK144_FTOL_VALUES_HZ.includes(value) ? MSK144_FTOL_VALUES_HZ : [...MSK144_FTOL_VALUES_HZ, value].sort((a, b) => a - b)
  return (
    <label className="df-field" title={t('operate.header.msk144Ftol.title')}>
      <span className="df-label">{FTOL_LABEL}</span>
      <select
        value={String(value)}
        aria-label={t('operate.header.msk144Ftol.aria')}
        onChange={(e) => {
          // A station that refuses it (an older Remote shack has no F Tol) is said so: the list
          // goes back to the value the station holds, and without words that reads as a dead control.
          void withErrorToast(() => setMsk144Ftol(Number(e.target.value)), t('operate.header.msk144Ftol.failed')).then((s) => {
            if (s) onSnap?.(s)
          })
        }}
      >
        {choices.map((v) => (
          <option key={v} value={v}>
            {v}
          </option>
        ))}
      </select>
      <span className="df-unit">{HZ_UNIT}</span>
    </label>
  )
}

/** What the Rx box takes on MSK144, where it is the centre of the F Tol search: WSJT-X's range
 *  and step for it, and words that say so. */
export function msk144RxProps(): { min: number; max: number; step: number; title: string } {
  return { min: MSK144_RX_MIN_HZ, max: MSK144_RX_MAX_HZ, step: MSK144_RX_STEP_HZ, title: t('operate.header.msk144Rx.title') }
}
