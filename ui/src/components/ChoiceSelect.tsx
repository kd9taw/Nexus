import { useRef, useState } from 'react'
import { t } from '../i18n'

/** The sentinel behind "Other…". Never a mode or a tone anything writes — a mode is a trimmed
 * short token and a tone is a number — so picking it can only mean "let me type one". */
const OTHER_CHOICE = '__other__'

/**
 * A picker that always shows EVERY choice — and keeps one it has never heard of.
 *
 * ⚠️ **THIS REPLACES A `<datalist>`, WHICH IS THE WHOLE REASON IT EXISTS. A DATALIST FILTERS
 * ITS SUGGESTIONS BY WHAT IS ALREADY IN THE FIELD.** A new memory is created on the rig's
 * current mode — USB, nearly always — so opening the mode dropdown offered exactly one entry:
 * USB. Eight modes listed, one reachable. Reported as "USB is the only mode I can add", and
 * the CTCSS field had the identical shape: with 103.5 in the box the 38-tone ladder collapsed
 * to 103.5.
 *
 * ⚠️ **AND IT MUST NOT BE A PLAIN `<select>`.** Memories round-trip through CHIRP CSV, which
 * carries modes and tones our lists have never heard of (DV, P25, a 69.3 Hz tone). A select
 * whose options cannot represent the stored value renders as "nothing selected", and the first
 * touch of that row would rewrite the operator's imported value — silent data loss in a file
 * they keep. So an unrecognised value is added to the list as its own option, and `Other…`
 * opens a free-text escape so a new one can still be typed in.
 *
 * The escape commits on blur/Enter like the memory editor's `CommitInput`; Escape blanks it, which
 * commits nothing and drops back to the list. Either key leaves the keyboard on the list, and Enter
 * is not the form's: a value just typed is on show before the form around it is sent.
 */
export function ChoiceSelect({
  value,
  options,
  onCommit,
  onTyping,
  label,
  className,
  title,
  unsetPlaceholder,
}: {
  value: string
  options: readonly string[]
  onCommit: (v: string) => void
  /** What is in the free text as it is typed, before it is committed; '' once the box is left. */
  onTyping?: (text: string) => void
  /** Names the control for a screen reader and labels the free-text escape. */
  label: string
  className?: string
  title?: string
  /** Show a DISABLED "—" row so a field that has no value yet reads as unset rather than
   *  silently displaying the first option. It is a placeholder, never a choice: picking it
   *  could only mean "tone mode on, no tone", which programs the rig with a 0 Hz tone
   *  (`memoryPatch` sends `ctcssEncHz ?? 0`) and opens no repeater. Tone Mode = None is
   *  how tones are turned off, and it hides this field entirely. */
  unsetPlaceholder?: boolean
}) {
  const [typing, setTyping] = useState(false)
  /** The free text was left by Enter or Escape: the list that takes its place takes the keyboard. */
  const byKey = useRef(false)
  if (typing) {
    return (
      <input
        autoFocus
        className={className}
        aria-label={label}
        placeholder={label}
        defaultValue=""
        onChange={(e) => onTyping?.(e.target.value)}
        onBlur={(e) => {
          const v = e.target.value.trim()
          onTyping?.('')
          setTyping(false)
          if (v) onCommit(v)
        }}
        onKeyDown={(e) => {
          byKey.current = e.key === 'Enter' || e.key === 'Escape'
          if (e.key === 'Enter') {
            e.preventDefault()
            ;(e.target as HTMLInputElement).blur()
          }
          if (e.key === 'Escape') {
            // Escape here means "drop back to the list", the contract stated above, and the form
            // or panel around it, which closes on one, must never see it.
            e.stopPropagation()
            ;(e.target as HTMLInputElement).value = ''
            ;(e.target as HTMLInputElement).blur()
          }
        }}
      />
    )
  }
  // String equality, not a numeric compare: both sides of a tone are String(number), so
  // "100" is "100" — and a mode is stored exactly as typed.
  const known = value !== '' && options.includes(value)
  return (
    <select
      autoFocus={byKey.current}
      className={className}
      aria-label={label}
      title={title}
      value={value}
      onChange={(e) => {
        byKey.current = false
        if (e.target.value === OTHER_CHOICE) setTyping(true)
        else onCommit(e.target.value)
      }}
    >
      {unsetPlaceholder && (
        <option value="" disabled>
          —
        </option>
      )}
      {!known && value !== '' && <option value={value}>{value}</option>}
      {options.map((o) => (
        <option key={o} value={o}>
          {o}
        </option>
      ))}
      <option value={OTHER_CHOICE}>{t('memories.picker.other')}</option>
    </select>
  )
}
