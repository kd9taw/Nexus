// Whether LoTW has been set up, and where its settings are: the Logbook's "set it up" signpost.
//
// A new operator looks for LoTW in the Logbook, where the upload button is, and finds no way
// in: the login and the TQSL Station Location are four levels down in Settings. So while LoTW
// is not set up the Logbook's summary line says so and links there.
//
// THE RULE. LoTW counts as set up once ANY of four things is given: the username (what a
// confirmation download needs), the TQSL Station Location (what an upload is signed with), the
// choice to sign from the location in the log itself (the traveller's upload, which names no
// Station Location), or a Station Location named in any station profile (an upload signs each
// contact with its profile's location, and refuses only when the Settings one and every
// profile's are blank). Any one shows the operator has found the place, and one who only
// uploads, or only downloads, is not nagged about the other half. The password is not read: it
// is write-only, kept in the OS keychain.
//
// The profiles are read off the settings, not the snapshot: the snapshot's profile list names
// each one and carries no location, and a profile saved in Settings reads the settings again.
import type { Settings } from '../types'

/** The LoTW group of Settings ▸ Services ▸ Confirmations, as a deep-link target
 *  (settings/registry `resolveTarget`). */
export const LOTW_SETTINGS_TARGET = 'confirmations--lotw'

export function lotwSetUp(
  s: Pick<Settings, 'lotwUsername' | 'lotwStationLocation' | 'lotwUseAdifLocation' | 'stationProfiles'>,
): boolean {
  return Boolean(
    s.lotwUsername?.trim() ||
      s.lotwStationLocation?.trim() ||
      s.lotwUseAdifLocation ||
      s.stationProfiles?.some((p) => p.lotwLocation?.trim()),
  )
}
