// The flag of a contact's DXCC entity, beside its call or its country. It draws nothing, and takes no
// room, where the entity has no flag (features/entityFlag.ts) or the app ships no picture of it
// (features/flagArt.ts). Decoration: the words beside it say the country, so it has no alt text.
import { FLAG_ART } from '../features/flagArt'
import { flagCode } from '../features/entityFlag'

export function FlagMark({ entity }: { entity: string | null | undefined }) {
  const code = flagCode(entity)
  const src = code ? FLAG_ART[code] : undefined
  return src ? <img className="flag-mark" src={src} alt="" title={entity ?? undefined} /> : null
}
