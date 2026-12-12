// The flag of a contact's DXCC entity, beside its call or its country. It draws nothing, and takes no
// room, where the station's entity is not certain or has no flag (features/entityFlag.ts), or the app
// ships no picture of it (features/flagArt.ts). Where the line has no room to spare for it, it is not
// drawn either: it never cuts a word or wraps one (styles.css `.flag-mark`).
import type { ReactNode } from 'react'
import { FLAG_ART } from '../features/flagArt'
import { flagCode, flagEntity, type FlagStation } from '../features/entityFlag'

interface FlagProps extends FlagStation {
  /** No words beside it say the country, so the flag does: to a screen reader, and on hover. Without
   *  it the flag is decoration, hidden from a screen reader. */
  named?: boolean
}

function flagOf(station: FlagStation): { entity: string; src: string } | null {
  const entity = flagEntity(station)
  const code = flagCode(entity)
  const src = code ? FLAG_ART[code] : undefined
  return entity && src ? { entity, src } : null
}

/** A flex line's child: the line's gap must be `--space-2`. */
export function FlagMark({ named, ...station }: FlagProps) {
  const flag = flagOf(station)
  if (!flag) return null
  const name = named ? flag.entity : ''
  return (
    <span className="flag-mark" aria-hidden={named ? undefined : true}>
      <img src={flag.src} alt={name} title={name || undefined} draggable={false} />
    </span>
  )
}

/** Words on one line with a flag after them, so a line with no room for its flag still starts where its
 *  neighbours do: the words alone where there is none. */
export function FlagLine({ children, ...flag }: FlagProps & { children: ReactNode }) {
  if (!flagOf(flag)) return <>{children}</>
  return (
    <span className="flag-line">
      <span className="flag-line-text">{children}</span>
      <FlagMark {...flag} />
    </span>
  )
}
