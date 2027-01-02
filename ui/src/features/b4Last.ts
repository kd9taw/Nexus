// The B4 chip's hover (#753): when, and on which band and mode, the station was last worked. Drawn
// from the row itself, so a hover reads nothing from the log. Null when the row does not say, and the
// chip keeps its plain words.
import { t } from '../i18n'
import type { WorkedLast } from '../types'
import { displayUtcDay } from './dateFormat'

export function b4Last(row: { workedBand?: boolean; workedLast?: WorkedLast }): string | null {
  const last = row.workedLast
  if (!last) return null
  const date = displayUtcDay(new Date(last.whenUnix * 1000))
  return row.workedBand
    ? t('operate.b4.sameBand.last', { date, band: last.band, mode: last.mode })
    : t('operate.b4.otherBand.last', { date, band: last.band, mode: last.mode })
}
