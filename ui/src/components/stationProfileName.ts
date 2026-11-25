// THE NAME A "MY STATION" PROFILE SHOWS, on its own: the top bar's picker, the POTA/SOTA view's notice and the
// profiles editor (./StationProfiles) all say it the same way. It is apart from the editor because the editor
// holds the profiles' writers, and saving the profile the station is on changes the call and power it transmits
// with: a panel that only names a profile must not import those (features/widgets/txSeam.test.ts).
import { t } from '../i18n'
import { HOME_STATION_PROFILE } from '../types'

/** The name a profile shows: Home's in the reader's language, the others as the operator named
 *  them. */
export function stationProfileName(p: { id: string; name: string }): string {
  return p.id === HOME_STATION_PROFILE && !p.name ? t('settings.stationProfiles.home') : p.name
}
