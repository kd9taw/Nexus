// STATIONS FROM THE FREEDV LIST, IN THE SPOTS' OWN WORDS.
//
// A row from the list carries what the list says (`SpotRow.freedv`) and no words of its own: no spotter
// where nobody reports hearing the station, and never a comment. Both are filled in here, once, as the
// rows arrive (`api.getAllSpots`), so the Spots board, the band map and every tooltip read alike.
import { t } from '../i18n'
import type { SpotRow } from '../types'

const DB_UNIT = 'dB'

/** The FreeDV mode Nexus is for. The others show in Spots under their own names, and nowhere else. */
export const RADEV2 = 'RADEV2'

/** "sending now", "sent 4 min ago", "+12 dB", or two of them. */
function evidence(f: NonNullable<SpotRow['freedv']>): string {
  const parts: string[] = []
  if (f.sending) parts.push(t('spots.freedv.sending'))
  else if (f.sentAgoSecs != null) {
    parts.push(t('spots.freedv.sent', { mins: Math.max(1, Math.floor(f.sentAgoSecs / 60)) }))
  }
  if (f.snr != null) parts.push(`${f.snr > 0 ? '+' : ''}${f.snr} ${DB_UNIT}`)
  return parts.join(' · ')
}

/** The rows with the list's own stations in words. Every other row as it came. */
export function wordFreedvSpots(rows: SpotRow[]): SpotRow[] {
  return rows.map((s) =>
    s.freedv
      ? { ...s, spotter: s.spotter || t('spots.freedv.spotter'), comment: evidence(s.freedv) }
      : s,
  )
}
