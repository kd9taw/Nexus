// The lasting sign that the log has not taken a change (`logSaveTrouble` in the snapshot): a database that
// refuses it, or a network folder that is away. The pop-up that says so first can be closed, and the
// change may wait for hours, so this stands in the status lane until every change is saved. Critical, for
// that alone is on screen on every view: the top bar may cut a warning, and the TX strip shows critical
// items beside Stop TX. The store puts this one after every other critical item (status.ts).
//
// ⚠️ THIS FILE IS ON THE MIGRATED LIST (i18n/hardcoded-strings.test.ts) from birth. Every key is
// written literally. The reason is the station's own words.

import type { StatusItem } from '../status'
import type { LogSaveTrouble } from '../types'
import { t } from '../i18n'

/** The lane's item while a change waits, or null. One the logbook refused for good is not saved by
 *  leaving Nexus open, so then it does not say to. */
export function logSaveLane(trouble: LogSaveTrouble | null | undefined): Omit<StatusItem, 'id'> | null {
  if (!trouble) return null
  const message = t('shell.lane.logSave.message')
  if (trouble.retrying === 0) {
    return { tier: 'critical', message, detail: t('shell.logSave.held', { reason: trouble.reason }) }
  }
  return {
    tier: 'critical',
    message,
    detail: t('shell.lane.logSave.detail', { count: trouble.retrying, reason: trouble.reason }),
    brief: t('shell.lane.logSave.brief'),
  }
}
