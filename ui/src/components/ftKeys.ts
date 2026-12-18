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

import type { Tier } from '../types'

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

/** How soon after one Erase a second one erases both windows: WSJT-X 3.0.2's `(ms-m_msErase)<500`
 *  (widgets/mainwindow.cpp:7617, 7625), so a second press exactly 500 ms later is a first press again. */
export const ERASE_TWICE_MS = 500

/** A decode window: Band Activity (WSJT-X's left window) or Rx Frequency (its right one). */
export type EraseWindow = 'band' | 'rx'

/** What asked for an Erase. `key` is Alt+E, which in WSJT-X is the Erase button's own mnemonic (`&Erase`), so it is
 *  that button's click. `click` is a Nexus window's own Erase, clicked; `right` is one right-clicked. */
export type EraseGesture = { by: 'key' } | { by: 'click'; window: EraseWindow } | { by: 'right' }

/** Which windows an Erase empties, and when the last press was (pass it back in as `last` next time): WSJT-X 3.0.2's
 *  Erase, `on_EraseButton_clicked` (widgets/mainwindow.cpp:7612-7631) and its right-click (10175-10178).
 *    · `alternate`, Settings' "Alternate Erase button behavior" (3.0.2's default, Configuration.cpp:2580): a press
 *      empties Band Activity, and one within 500 ms of the last press Rx Frequency as well; a right-click empties
 *      Rx Frequency alone and is not a press (it leaves `last` as it was).
 *    · Classic: a press empties Rx Frequency, and one within 500 ms of the last press Band Activity as well; a
 *      right-click does nothing. In WSPR and FST4W (`tier`) every press empties both (7621-7622; 3.0.2's third such
 *      mode, Echo, is not one Nexus runs), and the alternate behaviour has no such case.
 *  Every press is the last press, so a third quick one empties both again. A window's own Erase starts with its own
 *  window whichever the mode, and is a press like the others: Nexus draws one per window where WSJT-X has one. The
 *  WSPR/FST4W rule is the button's, so it is Alt+E's; a window's own Erase keeps starting with its own window. */
export function eraseWindows(
  g: EraseGesture,
  alternate: boolean,
  now: number,
  last: number | null,
  tier: Tier,
): { windows: EraseWindow[]; last: number | null } {
  if (g.by === 'right') return { windows: alternate ? ['rx'] : [], last }
  const first: EraseWindow = g.by === 'click' ? g.window : alternate ? 'band' : 'rx'
  const always = g.by === 'key' && !alternate && (tier === 'WSPR' || tier === 'FST4W')
  const both = always || (last != null && now - last < ERASE_TWICE_MS)
  return { windows: both ? [first, first === 'band' ? 'rx' : 'band'] : [first], last: now }
}
