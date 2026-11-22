// THE PHONE/CW METER ZONES — where each meter turns green, amber and red. One rule for the needle face
// and the bar stack, so the two can never disagree about one reading. No React, no DOM.
//
// WHAT IT GUARANTEES
//   · THE OPERATOR'S LIMITS, AND ONLY THOSE:
//       S     green to S9, amber to S9+40, red above S9+40. The red here is the classic S-meter red and
//             means only "very strong": a recorded exception to "red means act now".
//       PO    green up to the power the operator set, amber above it (overshoot).
//       SWR   green under 1.5, amber up to the high-SWR cutoff, red from the cutoff: red marks the point
//             where the engine stops the transmission. The cutoff is the operator's (swrCutoff), and
//             the engine's default 2.5 when the cutoff is switched off.
//       ALC   green inside the radio's ALC range, red over-driven (the bar pinned against the radio's
//             own zone top, the TX meters' "hot" line). No amber.
//       COMP  green to 10 dB, amber to 20 dB, red above.
//   · NO ZONE WITHOUT A SCALE. A reading whose scale Nexus cannot stand behind (an unverified SWR scale,
//     a power reading with no set power to judge it against) is `none`: drawn neutral, never green.
//   · THE COLOURS ARE THE METER FAMILY'S: the TX meters' three state tokens, never the accent. The value
//     text and the printed scale carry the meaning too, so colour is never the only carrier.
//
// DISPLAY ONLY. Nothing here gates, keys or stops anything; the engine's cutoff reads its own setting.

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

/** The engine's high-SWR cutoff when the operator has none on (`default_swr_stop_threshold`). */
export const DEFAULT_SWR_CUTOFF = 2.5

// ── S ───────────────────────────────────────────────────────────────────────────────────────

/** Where S9 sits on the printed scale (S1 at 0, S9+60 at 1). */
export const S9_AT = 0.56
/** dB per S unit, below S9. */
const DB_PER_S = 6
/** S1 in dB relative to S9. */
const S1_DB = -48
/** The top of the scale, dB over S9. */
const S_TOP_DB = 60

/** The S scale's printed marks, as fractions of the scale. */
export const S_MARKS: readonly (readonly [string, number])[] = [
  ['1', 0],
  ['3', S9_AT * (2 / 8)],
  ['5', S9_AT * (4 / 8)],
  ['7', S9_AT * (6 / 8)],
  ['9', S9_AT],
  ['+20', S9_AT + (1 - S9_AT) * (20 / S_TOP_DB)],
  ['+40', S9_AT + (1 - S9_AT) * (40 / S_TOP_DB)],
  ['+60', 1],
]

const clamp01 = (v: number) => Math.max(0, Math.min(1, v))

/** An S reading (dB relative to S9) as a fraction of the scale. */
export function sFraction(db: number): number {
  if (db <= 0) return clamp01(((db - S1_DB) / -S1_DB) * S9_AT)
  return clamp01(S9_AT + (1 - S9_AT) * (db / S_TOP_DB))
}

/** An S reading in the radio's own words: `S7`, `S9`, `S9+12`. */
export function sLabel(db: number): string {
  if (db > 0) return `S9+${Math.round(db)}`
  return `S${Math.max(0, Math.min(9, Math.round(9 + db / DB_PER_S)))}`
}

/** S: green to S9, amber to S9+40, red above. */
export function sZone(db: number): MeterZone {
  return db <= 0 ? 'ok' : db <= 40 ? 'warn' : 'hot'
}

// ── Transmit meters ───────────────────────────────────────────────────────────────────────

/** PO against the set power; `none` when the set power is not known. */
export function poZone(watts: number, setWatts: number | null): MeterZone {
  if (setWatts == null || !(setWatts > 0)) return 'none'
  return watts > setWatts ? 'warn' : 'ok'
}

/** SWR: red from the cutoff (the operator's, else 2.5), amber from 1.5; `none` on an unverified scale. */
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
