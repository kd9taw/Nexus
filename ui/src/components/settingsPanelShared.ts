// What the Settings panel (SettingsPanel.tsx) and more than one of its sections use. A section's own constants
// live in the section's file; nothing here draws anything or holds state.
import type { Settings } from '../types'

export type FieldKey = keyof Settings

/** Bands offered in the override editor AND in the two band-routing surfaces (per-radio
 * coverage chips, routing-rule bands, the routing test) — the four lists share this one.
 * So it is not "the stock table's coverage": it must cover every stock row (or a row is
 * unreachable to override — 4 m was) plus every band a station might route a rig to.
 * 1.25 m is here for the routing half — no FT8/FT4 row exists upstream, but the band is
 * fully supported (`privileges::VHF` 222–225 all-mode from Technician up, `band_for_dial`,
 * `cw_activity_mhz`, native + Q65/JT65 channels) and a 1.25 m rig could not be declared.
 * The microwave rows (Batch 3): 33 cm's old exclusion rationale is gone — `band_for_dial`
 * names 902 MHz and the privilege table carries 902–928 — and 13 cm/6 cm/3 cm/1.25 cm join
 * for QO-100-class and terrestrial microwave stations (an IC-905 could not be declared).
 * 9 cm is offered for coverage/routing but carries NO US privilege segments (allocation
 * removed) — the picker shows it TX-locked for US classes, which is the honest answer.
 * Modes stay FT8/FT4 — the override table's own scope. */
export const FREQ_BANDS = ['160m', '80m', '60m', '40m', '30m', '20m', '17m', '15m', '12m', '10m', '6m', '4m', '2m', '1.25m', '70cm', '33cm', '23cm', '13cm', '9cm', '6cm', '3cm', '1.25cm']

/**
 * The saved RTTY tone pair's low tone: the range it is used in and the standard it falls back to.
 * A SECOND COPY of `RTTY_LOW_TONE_HZ_MIN/MAX` in `settings.rs` (`Settings::rtty_low_tone`), checked
 * by `SettingsPanel.rttysignal.test.tsx`. 2700 + the widest shift (850) stays inside the passband.
 */
export const RTTY_LOW_TONE_HZ_MIN = 300
export const RTTY_LOW_TONE_HZ_MAX = 2700
export const RTTY_LOW_TONE_HZ_DEFAULT = 2125

/** `v` if it is a low tone the engine uses, else the 2125 standard — what the engine reads. */
export function validLowTone(v: unknown): number {
  return typeof v === 'number' && Number.isInteger(v) && v >= RTTY_LOW_TONE_HZ_MIN && v <= RTTY_LOW_TONE_HZ_MAX
    ? v
    : RTTY_LOW_TONE_HZ_DEFAULT
}

/** A loaded form whose stored low tone is outside the range carries the standard instead, so the
 *  box shows what the engine uses and the next Save writes it (a missing key stays missing). */
export function withValidLowTone(s: Settings): Settings {
  return s.rttyLowToneHz === undefined || s.rttyLowToneHz === validLowTone(s.rttyLowToneHz)
    ? s
    : { ...s, rttyLowToneHz: RTTY_LOW_TONE_HZ_DEFAULT }
}

/**
 * Tokens the panel prints beside a number or stores as a `<select>` value, where the row has
 * no prose in it at all. Named rather than written inline for the `MACRO_SET_QSO` reason: a
 * bare word in JSX text is what the i18n guard reads as un-migrated English. `RTS` is a serial
 * control line, `USB` a sideband and `Hz` a unit symbol — the same category as `LINK_TOKENS` in
 * the Now-Bar.
 */
export const SERIAL_LINE_RTS = 'RTS'

/**
 * THE POSITION-NAME RULE, for each save that can turn club sync on: Save, and the click that joins
 * a found club event. True when the save turns club sync on, or takes away a name that was there,
 * and leaves no position name. `saved` is what is saved before it, `next` what it leaves saved. It
 * asks about the CHANGE, never the state; `checked` in the panel says why.
 */
export function positionNameMissing(saved: Settings | null, next: Settings): boolean {
  const wasHosting = saved?.fdHostEnable === true
  const hadJoin = (saved?.fdJoinAddr ?? '').trim() !== ''
  const hadName = (saved?.fdPositionName ?? '').trim() !== ''
  const turningClubSyncOn =
    (next.fdHostEnable && !wasHosting) || ((next.fdJoinAddr ?? '').trim() !== '' && !hadJoin)
  const clearingTheName = hadName && (next.fdPositionName ?? '').trim() === ''
  return (turningClubSyncOn || clearingTheName) && (next.fdPositionName ?? '').trim() === ''
}
