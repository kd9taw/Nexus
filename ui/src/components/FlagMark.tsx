// The flag of a contact's DXCC entity, beside its call or its country. It draws nothing, and takes no
// room, where the entity has no flag (features/entityFlag.ts) or the app ships no picture of it
// (features/flagArt.ts). Where the line has no room to spare for it, it is not drawn either: it
// never cuts a word or wraps one (styles.css `.flag-mark`).
import type { ReactNode } from 'react'
import { FLAG_ART } from '../features/flagArt'
import { flagCode } from '../features/entityFlag'

interface FlagProps {
  entity: string | null | undefined
  /** No words beside it say the country, so the flag does: to a screen reader, and on hover. Without
   *  it the flag is decoration, hidden from a screen reader. */
  named?: boolean
}

/** A flex line's child: the line's gap must be `--space-2`. */
export function FlagMark({ entity, named }: FlagProps) {
  const code = flagCode(entity)
  const src = code ? FLAG_ART[code] : undefined
  if (!src) return null
  const name = named ? (entity ?? '') : ''
  return (
    <span className="flag-mark" aria-hidden={named ? undefined : true}>
      <img src={src} alt={name} title={name || undefined} draggable={false} />
    </span>
  )
}

/** Words on one line with a flag before them, or `after` them: the words alone where there is none. */
export function FlagLine({ after, children, ...flag }: FlagProps & { after?: boolean; children: ReactNode }) {
  const code = flagCode(flag.entity)
  if (!code || !FLAG_ART[code]) return <>{children}</>
  return (
    <span className="flag-line">
      {!after && <FlagMark {...flag} />}
      <span className="flag-line-text">{children}</span>
      {after && <FlagMark {...flag} />}
    </span>
  )
}
