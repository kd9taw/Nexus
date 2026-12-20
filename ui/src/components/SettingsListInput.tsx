import { useState } from 'react'

/**
 * #370 — a text box that edits a LIST: the APRS-IS Watched calls, the digipeater path, the JS8
 * groups and the three quick-reply chip sets. It shows the operator's own text while they type and
 * hands it to the field's parser on EVERY change, so the list is always current: a separator can be
 * typed, and a Save that never leaves the box (Enter in any box submits this form) saves what is in
 * it. Leaving the box shows the list as it was read, joined the one way.
 *
 * Each of the six used to render `list.join(', ')` as its value. Every keystroke re-parsed the text
 * and React wrote the parsed list straight back into the box, so whatever the parse drops, the comma
 * of `W1ABC,` or the space of `TNX ` in a chip set that trims each entry, could never be typed, and
 * the next call glued on (`W1ABCK2DEF`). The Blocked-callsigns box keeps its raw text the same way,
 * but parses only as it is left, which suits its own save verb and would lose a Save here.
 */
export function ListInput({
  entries,
  onText,
  ...input
}: {
  entries: readonly string[]
  /** The box's text on every change: the field's own parse and set, exactly as before. */
  onText: (text: string) => void
} & Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'onBlur'>) {
  const [draft, setDraft] = useState<string | null>(null)
  return (
    <input
      {...input}
      value={draft ?? entries.join(', ')}
      onChange={(e) => {
        setDraft(e.target.value)
        onText(e.target.value)
      }}
      onBlur={() => setDraft(null)}
    />
  )
}
