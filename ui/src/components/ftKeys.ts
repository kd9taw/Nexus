// FT'S KEYS IN ITS BOARD FRAME — which key is which action, WSJT-X's keyboard, as a pure table the FT cockpit
// (components/OperateCockpit, its board frame) asks on every key press while FT is the screen on screen.
//
// WHAT IT GUARANTEES
//   · A KEY IS A CONTROL'S CLICK. Every action here is something a control on the FT screen already does when
//     clicked (TX On, Stop TX, Tune, Decode, Erase, Generate, Log QSO, QRZ, the Tx period, the free-text box, a
//     Tx row, the Rx offset), or a setting the Settings screen already sets (Alt+R / Ctrl+R: Tx4's RR73 / RRR, which
//     only change the message and key nothing; components/tx4Final). The cockpit carries each out by clicking that control or calling its own click
//     handler, so a key adds no transmit path, and a control that is disabled is a key that does nothing.
//   · BOUND ON THE PHYSICAL KEY (`code`), WITH EXACT MODIFIERS. The Alt set is Alt alone (AltGr, which a
//     browser reports as Ctrl+Alt, never matches); the Ctrl set is Ctrl alone; nothing here answers ⌘.
//   · TYPING IS SAFE. In a text field only the keys that type nothing act: Alt+letter, Ctrl+letter, F11 and
//     F12. On macOS neither letter set acts in a field: Option+letter composes a character there, and
//     Ctrl+E, Ctrl+F and Ctrl+L are the text field's own moves. Ctrl+digit and Shift+E act only outside a
//     field (a digit and an E are typed there). Esc, F4, F6 and Alt+1–6 are the cockpit's own, unchanged.
//   · NO KEY HERE IS NEW TO THE ENGINE: Ctrl+1–6 fire the Tx row exactly as clicking it (and Alt+1–6) does.

/** What a key asks for. `tx` carries the Tx row (1–6). */
export type FtKeyAction =
  | { kind: 'txEnable' }
  | { kind: 'halt' }
  | { kind: 'tune' }
  | { kind: 'decode' }
  | { kind: 'erase' }
  | { kind: 'generate' }
  | { kind: 'log' }
  | { kind: 'rr73' }
  | { kind: 'rrr' }
  | { kind: 'lookup' }
  | { kind: 'evenOn' }
  | { kind: 'evenOff' }
  | { kind: 'freeText' }
  | { kind: 'rxDown' }
  | { kind: 'rxUp' }
  | { kind: 'tx'; row: number }

/** The part of a key event the table reads. */
export interface FtKey {
  code: string
  altKey: boolean
  ctrlKey: boolean
  metaKey: boolean
  shiftKey: boolean
}

const ALT: Readonly<Record<string, FtKeyAction>> = {
  KeyN: { kind: 'txEnable' },
  KeyH: { kind: 'halt' },
  KeyT: { kind: 'tune' },
  KeyD: { kind: 'decode' },
  KeyE: { kind: 'erase' },
  KeyG: { kind: 'generate' },
  KeyQ: { kind: 'log' },
  KeyR: { kind: 'rr73' },
}
const CTRL: Readonly<Record<string, FtKeyAction>> = {
  KeyL: { kind: 'lookup' },
  KeyE: { kind: 'evenOn' },
  KeyF: { kind: 'freeText' },
  KeyR: { kind: 'rrr' },
}

/** The action a key asks for on the FT screen, or null (see the header). `typing`: the key landed in a text
 *  field. `mac`: the platform composes characters with Option. */
export function ftKeyAction(e: FtKey, typing: boolean, mac: boolean): FtKeyAction | null {
  const alt = e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey
  const ctrl = e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey
  const shift = e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey
  const bare = !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey
  if (alt) return typing && mac ? null : (ALT[e.code] ?? null)
  if (ctrl) {
    const row = /^Digit([1-6])$/.exec(e.code)
    if (row) return typing ? null : { kind: 'tx', row: Number(row[1]) }
    return typing && mac ? null : (CTRL[e.code] ?? null)
  }
  if (shift) return !typing && e.code === 'KeyE' ? { kind: 'evenOff' } : null
  if (bare && e.code === 'F11') return { kind: 'rxDown' }
  if (bare && e.code === 'F12') return { kind: 'rxUp' }
  return null
}

/** How long after one Alt+E a second one erases both windows (WSJT-X's Erase: once the Rx Frequency window, twice
 *  quickly both). */
export const ERASE_TWICE_MS = 500

/** Which window an Erase clears: the Rx Frequency window (1), or, a second time within `ERASE_TWICE_MS`, Band
 *  Activity too (0, the other one). `last` is when the previous Erase was, in ms. */
export function eraseTarget(now: number, last: number | null): 0 | 1 {
  return last != null && now - last <= ERASE_TWICE_MS ? 0 : 1
}
