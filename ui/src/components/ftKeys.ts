// FT'S KEYS IN ITS BOARD FRAME — which key is which action, WSJT-X's keyboard, as a pure table the FT cockpit
// (components/OperateCockpit, its board frame) asks on every key press while FT is the screen on screen.
//
// WHAT IT GUARANTEES
//   · A KEY IS A CONTROL'S CLICK. Every action here is something a control on the FT screen already does when
//     clicked (TX On, Stop TX, Tune, Decode, Erase, Generate, Log QSO, QRZ, the Tx period, the free-text box, a
//     Tx row, the Rx and Tx offset boxes), or a setting the Settings screen already sets (Alt+R / Ctrl+R: Tx4's RR73 / RRR, which
//     only change the message and key nothing; components/tx4Final). The cockpit carries each out by clicking that control or calling its own click
//     handler, so a key adds no transmit path, and a control that is disabled is a key that does nothing.
//   · BOUND ON THE PHYSICAL KEY (`code`), WITH EXACT MODIFIERS. The Alt set is Alt alone (AltGr, which a
//     browser reports as Ctrl+Alt, never matches); the Ctrl set is Ctrl alone; nothing here answers ⌘.
//   · TYPING IS SAFE. In a text field only the keys that type nothing act: Alt+letter, Ctrl+letter, and F11 and
//     F12 bare or with Shift or Ctrl. On macOS neither letter set acts in a field: Option+letter composes a character there, and
//     Ctrl+E, Ctrl+F and Ctrl+L are the text field's own moves. Ctrl+digit and Shift+E act only outside a
//     field (a digit and an E are typed there). Esc, F4, F6 and Alt+1–6 are the cockpit's own, unchanged.
//   · NO KEY HERE IS NEW TO THE ENGINE: Ctrl+1–6 fire the Tx row exactly as clicking it (and Alt+1–6) does.
//   · F11 / F12 ARE WSJT-X 3.0.2'S (widgets/mainwindow.cpp, `keyPressEvent` and `bumpFqso`): bare, Rx 1 Hz down /
//     up; Shift, the Tx box down / up by `txKeyStepHz`; Ctrl, Rx 1 Hz and Tx with it when the two were equal.
//     Each moves a box exactly as typing the number into it does (the same call, the same 200–4000 Hz clamp), so
//     none keys the transmitter or touches the sequence. WSJT-X's Ctrl+Shift (the dial ±1000 Hz) is not bound.
//     On WSPR and FST4W the cockpit answers Shift and Ctrl with nothing: there the Tx box is the beacon's own
//     transmit frequency, which WSJT-X's keys never move.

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
  | { kind: 'txDown' }
  | { kind: 'txUp' }
  | { kind: 'rxTxDown' }
  | { kind: 'rxTxUp' }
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
  // An F-key types nothing, so these act in a text field and on macOS too.
  if (e.code === 'F11' || e.code === 'F12') {
    const up = e.code === 'F12'
    if (bare) return { kind: up ? 'rxUp' : 'rxDown' }
    if (shift) return { kind: up ? 'txUp' : 'txDown' }
    if (ctrl) return { kind: up ? 'rxTxUp' : 'rxTxDown' }
    return null
  }
  if (alt) return typing && mac ? null : (ALT[e.code] ?? null)
  if (ctrl) {
    const row = /^Digit([1-6])$/.exec(e.code)
    if (row) return typing ? null : { kind: 'tx', row: Number(row[1]) }
    return typing && mac ? null : (CTRL[e.code] ?? null)
  }
  if (shift) return !typing && e.code === 'KeyE' ? { kind: 'evenOff' } : null
  return null
}

/** How far Shift+F11 / F12 move the Tx offset: WSJT-X 3.0.2's `offset=60; if(m_mode=="FT4") offset=90`. */
export function txKeyStepHz(tier: Tier): number {
  return tier === 'FT4' ? 90 : 60
}

/** How soon after one Erase a second one erases both windows: WSJT-X 3.0.2's `(ms-m_msErase)<500`
 *  (widgets/mainwindow.cpp:7617, 7625), so a second press exactly 500 ms later is a first press again. */
export const ERASE_TWICE_MS = 500

/** A decode window: Band Activity (WSJT-X's left window) or Rx Frequency (its right one). */
export type EraseWindow = 'band' | 'rx'

/** Which windows Alt+E empties, and when the last press was (pass it back in as `last` next time): WSJT-X 3.0.2's
 *  Erase button, `on_EraseButton_clicked` (widgets/mainwindow.cpp:7612-7631), whose mnemonic (`&Erase`) Alt+E is.
 *    · `alternate`, Settings' "Alternate Erase button behavior" (3.0.2's default, Configuration.cpp:2580): a press
 *      empties Band Activity, and one within 500 ms of the last press Rx Frequency as well.
 *    · Classic: a press empties Rx Frequency, and one within 500 ms of the last press Band Activity as well. In WSPR
 *      and FST4W (`tier`) every press empties both (7621-7622; 3.0.2's third such mode, Echo, is not one Nexus runs),
 *      and the alternate behaviour has no such case.
 *  Every press is the last press, so a third quick one empties both again. Only Alt+E is a press: each window's own
 *  Erase is WSJT-X's other Erase, the one on that window's right-click menu (widgets/displaytext.cpp:63-78), which
 *  empties its window alone and never touches the button's last press. 3.0.2's button also takes a right-click
 *  (mainwindow.cpp:10175-10178), which a key cannot have; Nexus has no such right-click. */
export function eraseWindows(
  alternate: boolean,
  now: number,
  last: number | null,
  tier: Tier,
): { windows: EraseWindow[]; last: number } {
  const first: EraseWindow = alternate ? 'band' : 'rx'
  const always = !alternate && (tier === 'WSPR' || tier === 'FST4W')
  const both = always || (last != null && now - last < ERASE_TWICE_MS)
  return { windows: both ? [first, first === 'band' ? 'rx' : 'band'] : [first], last: now }
}
