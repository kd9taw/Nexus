// TX4'S RRR OR RR73 — WSJT-X 3.0.2's rule for which one Tx4 sends (the panel's messages, components/useFtTxMachine;
// the engine's twin is tempo-core `tx4`), and its Alt+R and Ctrl+R for FT's board-frame keys (components/ftKeys,
// OperateCockpit). Derived from WSJT-X 3.0.2 (https://github.com/WSJTX/wsjtx, tag v3.0.2; GPLv3; Copyright (C)
// 2001-2026 Joseph Taylor, K1JT, and other members of the WSJT Development Group): `widgets/mainwindow.cpp`'s
// `keyPressEvent` (`Qt::Key_R`), `on_txrb4_doubleClicked`, `shortList` and its `m_pfx` / `m_sfx` tables, ported line
// for line, its `readSettings` (which re-applies the rule to the stored choice) and FT4 switch (`m_send_RR73=true`),
// and `Radio.cpp`'s `base_callsign`. The prefix table is also in the vendored `lib/pfx.f90`; this is the
// GUI's copy, which is the one `shortList` reads.
//
// WHAT IT GUARANTEES
//   · TX4 IS WSJT-X'S (`tx4Rrr`): RRR while my call is a compound call that is not on the short list (a prefix in
//     `PFX` or a suffix in `SFX`), RR73 always in FT4, and otherwise what Settings' RRR choice says. WSJT-X keeps
//     one flag that its toggle, its settings load and its FT4 switch rewrite; here the stored choice is left as
//     the operator set it and the rule is applied wherever Tx4 is decided, which sends the same message.
//   · ALT+R ASKS FOR RR73, CTRL+R FOR RRR, and each acts only when Tx4 is the other one (WSJT-X: `if(!m_send_RR73)`
//     / `if(m_send_RR73)` before the toggle). Neither toggles back.
//   · THE TOGGLE IS WSJT-X'S, read against Tx4 as it is sent: so in FT4 neither key does anything, and with a
//     compound call off the list neither does in any other mode.
//   · IT ONLY NAMES A SETTING. The answer is the new value of Settings' RRR choice (`preferRrr`), or null for no
//     change; nothing here sends, keys or arms.

/** WSJT-X's `m_pfx`: the prefixes a compound call may carry and still send RR73. */
const PFX: ReadonlySet<string> = new Set([
  '1A', '1S',
  '3A', '3B6', '3B8', '3B9', '3C', '3C0', '3D2', '3D2C',
  '3D2R', '3DA', '3V', '3W', '3X', '3Y', '3YB', '3YP',
  '4J', '4L', '4S', '4U1I', '4U1U', '4W', '4X',
  '5A', '5B', '5H', '5N', '5R', '5T', '5U', '5V', '5W', '5X', '5Z',
  '6W', '6Y',
  '7O', '7P', '7Q', '7X',
  '8P', '8Q', '8R',
  '9A', '9G', '9H', '9J', '9K', '9L', '9M2', '9M6', '9N',
  '9Q', '9U', '9V', '9X', '9Y',
  'A2', 'A3', 'A4', 'A5', 'A6', 'A7', 'A9', 'AP',
  'BS7', 'BV', 'BV9', 'BY',
  'C2', 'C3', 'C5', 'C6', 'C9', 'CE', 'CE0X', 'CE0Y',
  'CE0Z', 'CE9', 'CM', 'CN', 'CP', 'CT', 'CT3', 'CU',
  'CX', 'CY0', 'CY9',
  'D2', 'D4', 'D6', 'DL', 'DU',
  'E3', 'E4', 'E5', 'EA', 'EA6', 'EA8', 'EA9', 'EI', 'EK',
  'EL', 'EP', 'ER', 'ES', 'ET', 'EU', 'EX', 'EY', 'EZ',
  'F', 'FG', 'FH', 'FJ', 'FK', 'FKC', 'FM', 'FO', 'FOA',
  'FOC', 'FOM', 'FP', 'FR', 'FRG', 'FRJ', 'FRT', 'FT5W',
  'FT5X', 'FT5Z', 'FW', 'FY',
  'M', 'MD', 'MI', 'MJ', 'MM', 'MU', 'MW',
  'H4', 'H40', 'HA', 'HB', 'HB0', 'HC', 'HC8', 'HH',
  'HI', 'HK', 'HK0', 'HK0M', 'HL', 'HM', 'HP', 'HR',
  'HS', 'HV', 'HZ',
  'I', 'IS', 'IS0',
  'J2', 'J3', 'J5', 'J6', 'J7', 'J8', 'JA', 'JDM',
  'JDO', 'JT', 'JW', 'JX', 'JY',
  'K', 'KC4', 'KG4', 'KH0', 'KH1', 'KH2', 'KH3', 'KH4', 'KH5',
  'KH5K', 'KH6', 'KH7', 'KH8', 'KH9', 'KL', 'KP1', 'KP2',
  'KP4', 'KP5',
  'LA', 'LU', 'LX', 'LY', 'LZ',
  'OA', 'OD', 'OE', 'OH', 'OH0', 'OJ0', 'OK', 'OM', 'ON',
  'OX', 'OY', 'OZ',
  'P2', 'P4', 'PA', 'PJ2', 'PJ7', 'PY', 'PY0F', 'PT0S', 'PY0T', 'PZ',
  'R1F', 'R1M',
  'S0', 'S2', 'S5', 'S7', 'S9', 'SM', 'SP', 'ST', 'SU',
  'SV', 'SVA', 'SV5', 'SV9',
  'T2', 'T30', 'T31', 'T32', 'T33', 'T5', 'T7', 'T8', 'T9', 'TA',
  'TF', 'TG', 'TI', 'TI9', 'TJ', 'TK', 'TL', 'TN', 'TR', 'TT',
  'TU', 'TY', 'TZ',
  'UA', 'UA2', 'UA9', 'UK', 'UN', 'UR',
  'V2', 'V3', 'V4', 'V5', 'V6', 'V7', 'V8', 'VE', 'VK', 'VK0H',
  'VK0M', 'VK9C', 'VK9L', 'VK9M', 'VK9N', 'VK9W', 'VK9X', 'VP2E',
  'VP2M', 'VP2V', 'VP5', 'VP6', 'VP6D', 'VP8', 'VP8G', 'VP8H',
  'VP8O', 'VP8S', 'VP9', 'VQ9', 'VR', 'VU', 'VU4', 'VU7',
  'XE', 'XF4', 'XT', 'XU', 'XW', 'XX9', 'XZ',
  'YA', 'YB', 'YI', 'YJ', 'YK', 'YL', 'YN', 'YO', 'YS', 'YU', 'YV', 'YV0',
  'Z2', 'Z3', 'ZA', 'ZB', 'ZC4', 'ZD7', 'ZD8', 'ZD9', 'ZF', 'ZK1N',
  'ZK1S', 'ZK2', 'ZK3', 'ZL', 'ZL7', 'ZL8', 'ZL9', 'ZP', 'ZS', 'ZS8',
])
/** WSJT-X's `m_sfx`: the suffixes a compound call may carry and still send RR73. */
const SFX: ReadonlySet<string> = new Set(['P', '0', '1', '2', '3', '4', '5', '6', '7', '8', '9', 'A'])

/** WSJT-X's `shortList`: the part before the first slash is a listed prefix, or the part after it a listed suffix. */
function shortList(call: string): boolean {
  const i = call.indexOf('/')
  return PFX.has(call.slice(0, i)) || SFX.has(call.slice(i + 1))
}

/** WSJT-X's `Radio::base_callsign`: the longer side of the slash, upper-cased. */
function baseCallsign(call: string): string {
  const i = call.indexOf('/')
  if (i < 0) return call.toUpperCase()
  return (call.length - i - 1 >= i ? call.slice(i + 1) : call.slice(0, i)).toUpperCase()
}

/** RR73 is refused for my call: a compound call not on the short list (`on_txrb4_doubleClicked`'s first clause). */
export function rr73Refused(myCall: string): boolean {
  const my = myCall.trim().toUpperCase()
  return my !== baseCallsign(my) && !shortList(my)
}

/** Tx4 sends RRR (true) or RR73 (false): WSJT-X's `!m_send_RR73` for this call and mode, from Settings' choice. */
export function tx4Rrr(preferRrr: boolean, myCall: string, mode: string): boolean {
  if (mode === 'FT4') return false
  if (rr73Refused(myCall)) return true
  return preferRrr
}

/** The Settings RRR choice (`preferRrr`) after Alt+R (`'rr73'`) or Ctrl+R (`'rrr'`), or null when it stays as it
 *  is. `mode` is the FT mode on screen (FT4 is always RR73). */
export function tx4AfterKey(key: 'rr73' | 'rrr', preferRrr: boolean, myCall: string, mode: string): boolean | null {
  const send = !tx4Rrr(preferRrr, myCall, mode) // WSJT-X's m_send_RR73
  if (key === 'rr73' ? send : !send) return null
  // on_txrb4_doubleClicked
  let next = !(rr73Refused(myCall) || send)
  if (mode === 'FT4') next = true
  return next === send ? null : !next
}
