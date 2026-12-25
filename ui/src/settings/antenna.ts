// THE STATION'S ANTENNA, as the setup wizard's first page and Settings ▸ Antenna and rotator ask for it: its
// type, its gain, and the usual gain Nexus fills in for a type that has one.
//
// ⚠️ THE FILLED-IN GAIN IS KEPT APART (`antTypeGainDbi`) from the one the operator typed (`antTxGainDbi`): the
// typed one is among the station details the Open Spotting Network trial is sent, and a figure Nexus chose must
// never go out as the operator's. The predictions count the typed one, else the filled-in one, once
// (`Settings::prediction_gain_dbi`).
import { t } from '../i18n'
import type { Settings } from '../types'

/** The antenna types, the trial server's kinds in its order (`tempo_app::osn::ANTENNA_KINDS`), each read
 *  through a literal key. Shared with the station profile's own type (StationProfiles.tsx). */
export const ANTENNA_KINDS: { kind: string; label: () => string }[] = [
  { kind: 'dipole', label: () => t('settings.stationProfiles.antennaKind.dipole') },
  { kind: 'vertical', label: () => t('settings.stationProfiles.antennaKind.vertical') },
  { kind: 'yagi', label: () => t('settings.stationProfiles.antennaKind.yagi') },
  { kind: 'loop', label: () => t('settings.stationProfiles.antennaKind.loop') },
  { kind: 'endfed', label: () => t('settings.stationProfiles.antennaKind.endfed') },
  { kind: 'magloop', label: () => t('settings.stationProfiles.antennaKind.magloop') },
  { kind: 'other', label: () => t('settings.stationProfiles.antennaKind.other') },
]

/** The usual free-space gain (dBi) of the types that have one honest figure: a half-wave dipole, and a loop one
 *  wavelength round. The others do not: a vertical's depends on its radials and the soil (about −9 to −1 at low
 *  angles), a beam's on its elements (about 6 to 10), a magnetic loop's on its size and band, and an end-fed's on
 *  its length and transformer. Those stay blank. */
const USUAL_GAIN_DBI: Partial<Record<string, number>> = { dipole: 2.15, loop: 3.3 }

export const hasUsualGain = (kind: string | undefined): boolean => USUAL_GAIN_DBI[kind ?? ''] !== undefined

export type AntennaAnswer = Pick<
  Settings,
  'antennaKind' | 'antTxGainDbi' | 'antRxGainDbi' | 'antTypeGainDbi' | 'antGainAnswered'
>

/** The gain kept from the RX box Nexus had before, while it stands in as the antenna's: no TX gain was typed and
 *  the one box is not answered yet. It is never written as a typed TX gain, which the Open Spotting Network trial
 *  may be sent. 0 for none. */
export const oldRxGainDbi = (s: AntennaAnswer): number =>
  s.antTxGainDbi || s.antGainAnswered ? 0 : (s.antRxGainDbi ?? 0)

/** The gain the predictions count (`Settings::prediction_gain_dbi`), 0 for none. */
export const predictionGainDbi = (s: AntennaAnswer | null | undefined): number =>
  s ? s.antTxGainDbi || oldRxGainDbi(s) || s.antTypeGainDbi || 0 : 0

/** A type picked: its usual gain is filled in, unless the operator answered the gain, which is never replaced. A
 *  typed 0 and a cleared box are answers too, stored alike: both count as 0. */
export const pickAntennaKind = (now: AntennaAnswer, kind: string): AntennaAnswer => ({
  antennaKind: kind,
  antTxGainDbi: now.antTxGainDbi ?? 0,
  antTypeGainDbi: now.antTxGainDbi || now.antGainAnswered || oldRxGainDbi(now) ? 0 : (USUAL_GAIN_DBI[kind] ?? 0),
})

/** A gain typed, or the box cleared (`null`): it is the operator's from here on. */
export const typeAntennaGain = (now: AntennaAnswer, gain: number | null): AntennaAnswer => ({
  antennaKind: now.antennaKind ?? '',
  antTxGainDbi: gain ?? 0,
  antTypeGainDbi: 0,
  antGainAnswered: true,
})
