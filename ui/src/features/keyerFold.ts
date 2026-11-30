// THE VOICE KEYER'S FOLD — whether Phone's voice keyer stands open in the dock, per window.
//
// The voice keyer is transmit chrome: its F1–F6 keys key the rig and its ■ Stop ends an over. It was a
// pane with an id (`voiceKeyer`, in Phone's pane vocabulary) until the board frames, and its open state
// was that id's entry in the panel record, so a tick, an Undo and a Reset of ⊞ Panels all reached it. It
// is the Phone frame's dock now, and this is the dock's own key for the one thing an operator may still
// do to it: fold it to one button and open it again.
//
// WHAT THIS MODULE GUARANTEES
//   · THE KEYER HAS NO ID IN ANY PANE VOCABULARY. Its fold is kept under a key of its own, outside every
//     panel record, so nothing that reads or writes a panel record (a tick, ⊞ Undo, ⊞ Reset, ⊞ Arrange,
//     a board, an import) can fold it, open it, move it or name it.
//   · AN UPGRADE KEEPS THE OPERATOR'S CHOICE. The first read in a window that has no key of its own
//     looks ONCE at the old panel record as it is stored (raw, before the record's gate drops an id it
//     no longer knows): a keyer hidden there opens folded, one shown there opens open. The answer is
//     written under the new key at once, and the old record is never asked again. `migrateKeyerFold`
//     is also called at start-up, before anything rewrites a panel record.
//   · OPEN UNLESS FOLDED. No key, an unreadable store or junk under the key is the keyer open: the
//     failure direction is "the F-keys are on screen", never "the keyer is gone".
import { durableGet } from './durableStore'
import { panelStorageKey } from './panelState'
import { surfaceGet, surfaceHasOwn, surfaceSet } from './windowScope'

/** The dock's key (per window). Not a pane id, and no panel record holds it. */
export const KEYER_FOLD_KEY = 'nexus.phone.dock.keyerFold'

export type KeyerFold = 'open' | 'folded'

/** The id the keyer had in Phone's pane vocabulary: read from an old record here, and nowhere else. */
const OLD_PANE_ID = 'voiceKeyer'

/** What the old panel record says of the keyer, read raw: null where it says nothing. */
function fromOldRecord(): KeyerFold | null {
  try {
    const raw = durableGet(panelStorageKey('phone'))
    if (raw == null) return null
    const state = (JSON.parse(raw) as { state?: unknown } | null)?.state
    if (!state || typeof state !== 'object') return null
    const was = (state as Record<string, unknown>)[OLD_PANE_ID]
    if (was === 'removed') return 'folded'
    return was === 'docked' || was === 'popped' ? 'open' : null
  } catch {
    return null
  }
}

/** Carry the old panel record's choice to the dock's key, once (see the header). Safe to call at any time. */
export function migrateKeyerFold(): void {
  if (surfaceHasOwn(KEYER_FOLD_KEY)) return
  const was = fromOldRecord()
  if (was) surfaceSet(KEYER_FOLD_KEY, was)
}

/** Whether the keyer is folded in this window. */
export function loadKeyerFold(): KeyerFold {
  migrateKeyerFold()
  return surfaceGet(KEYER_FOLD_KEY) === 'folded' ? 'folded' : 'open'
}

export function saveKeyerFold(fold: KeyerFold): void {
  surfaceSet(KEYER_FOLD_KEY, fold)
}
