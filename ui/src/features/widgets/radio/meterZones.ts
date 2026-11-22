// THE PHONE/CW METER ZONES — where each meter turns green, amber and red. One rule for the needle face
// and the bar stack, so the two can never disagree about one reading. No React, no DOM.
//
// WHAT IT GUARANTEES
//   · THE OPERATOR'S LIMITS, AND ONLY THOSE:
//       S     green to S9, amber to S9+40, red above S9+40. The red here is the classic S-meter red and
//             means only "very strong": a recorded exception to "red means act now".
//       PO    green up to the power the operator set plus 10 %, amber above it (an overshoot worth a
//             look; a rig's ordinary overshoot and its meter's own error stay green).
//       SWR   green under 1.5, amber up to the high-SWR cutoff, red from the cutoff. With the cutoff on
//             (swrCutoff, the operator's) red marks the point where the engine stops the transmission.
//             With the cutoff switched off the engine stops nothing on SWR; red then starts at 2.5, the
//             engine's default threshold, as a display reference only.
//       ALC   green inside the radio's ALC range, red over-driven (the bar pinned against the radio's
//             own zone top, the TX meters' "hot" line). No amber.
//       COMP  green to 10 dB, amber to 20 dB, red above.
//   · NO ZONE WITHOUT A SCALE. A reading whose scale Nexus cannot stand behind (an unverified SWR scale,
//     a power reading with no set power to judge it against) is `none`: drawn neutral, never green.
//   · THE COLOURS ARE THE METER FAMILY'S: the TX meters' three state tokens, never the accent. The value
//     text and the printed scale carry the meaning too, so colour is never the only carrier.
//
// DISPLAY ONLY. Nothing here gates, keys or stops anything; the engine's cutoff reads its own setting.
import { S9_FRAC, sFrac, sLabel } from '../../../components/SMeter'

/** A reading's zone; `none` is the absence of a zone (a scale Nexus cannot vouch for). */
export type MeterZone = 'ok' | 'warn' | 'hot' | 'none'

/** The fill (and value-text) colour of each zone: the TX meters' own three tokens. */
export const ZONE_TOKEN: Readonly<Record<Exclude<MeterZone, 'none'>, string>> = {
  ok: 'var(--state-good)',
  warn: 'var(--alert-warning)',
  hot: 'var(--state-weak)',
}

/** The colour a zone draws in, or null for none (a neutral fill). */
export function zoneColour(z: MeterZone): string | null {
  return z === 'none' ? null : ZONE_TOKEN[z]
}

/** Where SWR turns red when the operator's cutoff is switched off: the engine's default threshold
 *  (`default_swr_stop_threshold`), drawn as a reference. With the cutoff off the engine stops nothing. */
export const DEFAULT_SWR_CUTOFF = 2.5

// ── S ───────────────────────────────────────────────────────────────────────────────────────
// ONE S MAPPING. The fraction and the words are the S-meter's own (components/SMeter `sFrac`, `sLabel`:
// S0 at −54 dB, 6 dB per unit, +60 over S9), the mapping PhoneScope's strip uses too, so this face and
// every other S reading in the app put S9 at the same place and print the same unit for one number.

/** Where S9 sits on the printed scale. */
export const S9_AT = S9_FRAC

/** The S scale's printed marks, as fractions of the scale: the S-meter's own ticks. */
export const S_MARKS: readonly (readonly [string, number])[] = [
  ['1', sFrac(-48)],
  ['3', sFrac(-36)],
  ['5', sFrac(-24)],
  ['7', sFrac(-12)],
  ['9', sFrac(0)],
  ['+20', sFrac(20)],
  ['+40', sFrac(40)],
  ['+60', sFrac(60)],
]

/** An S reading (dB relative to S9) as a fraction of the scale (SMeter `sFrac`). */
export const sFraction = sFrac

/** An S reading in the radio's own words (SMeter `sLabel`): `S7`, `S9`, `S9+12`. */
export { sLabel }

/** S: green to S9, amber to S9+40, red above. */
export function sZone(db: number): MeterZone {
  return db <= 0 ? 'ok' : db <= 40 ? 'warn' : 'hot'
}

// ── Transmit meters ───────────────────────────────────────────────────────────────────────

/** How far over the set power PO stays green: a rig's ordinary overshoot and its meter's own error. */
export const PO_TOLERANCE = 0.1

/** PO against the set power: amber only above the set power plus PO_TOLERANCE; `none` when the set
 *  power is not known. */
export function poZone(watts: number, setWatts: number | null): MeterZone {
  if (setWatts == null || !(setWatts > 0)) return 'none'
  return watts > setWatts * (1 + PO_TOLERANCE) ? 'warn' : 'ok'
}

/** SWR: red from the operator's cutoff (from 2.5, a reference, when it is off), amber from 1.5; `none` on an unverified scale. */
export function swrZone(swr: number, cutoff: number | null, verified: boolean): MeterZone {
  if (!verified) return 'none'
  const red = cutoff ?? DEFAULT_SWR_CUTOFF
  return swr >= red ? 'hot' : swr >= 1.5 ? 'warn' : 'ok'
}

/** ALC: red once the reading is pinned against the radio's own ALC zone top (`txAlcZone`), else green. */
export function alcZone(alc: number, zoneTop = 1): MeterZone {
  const top = zoneTop > 0 ? zoneTop : 1
  return alc >= 0.95 * top ? 'hot' : 'ok'
}

/** COMP: green to 10 dB, amber to 20 dB, red above. */
export function compZone(db: number): MeterZone {
  return db <= 10 ? 'ok' : db <= 20 ? 'warn' : 'hot'
}
