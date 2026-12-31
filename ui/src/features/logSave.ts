// The lasting signs that the log lacks something. `logSave`: it has not taken a change (`logSaveTrouble` in
// the snapshot), for a database refuses it or a network folder is away. The pop-up that says so first can
// be closed, and the change may wait for hours, so this stands in the status lane until every change is
// saved. Critical, for that alone is on screen on every view: the top bar may cut a warning, and the TX
// strip shows critical items beside Stop TX. The store puts this one after every other critical item
// (status.ts). `logWaits`: contacts are kept for a log that is not open. They are safe, and may stay for
// good, so it is a warning.
//
// ⚠️ THIS FILE IS ON THE MIGRATED LIST (i18n/hardcoded-strings.test.ts) from birth. Every key is
// written literally. The reason is the station's own words.

import type { StatusItem } from '../status'
import type { LogSaveTrouble, LogWaits } from '../types'
import { t } from '../i18n'

/** The first notice of a change that waits. */
export function logSaveNotice(trouble: LogSaveTrouble): string {
  return trouble.away
    ? t('shell.logSave.away', { folder: trouble.away.folder })
    : t('shell.logSave.retrying', { reason: trouble.reason })
}

/** The lane's item while a change waits, or null. One the logbook refused for good is not saved by
 *  leaving Nexus open, so then it does not say to. */
export function logSaveLane(trouble: LogSaveTrouble | null | undefined): Omit<StatusItem, 'id'> | null {
  if (!trouble) return null
  const message = t('shell.lane.logSave.message')
  if (trouble.retrying === 0) {
    return { tier: 'critical', message, detail: t('shell.logSave.held', { reason: trouble.reason }) }
  }
  if (trouble.away) {
    const waiting = t('shell.lane.logSave.away.waiting', { n: trouble.away.contacts })
    const brief = t('shell.lane.logSave.away.brief')
    return {
      tier: 'critical',
      message: t('shell.lane.logSave.away.message'),
      detail: `${waiting} ${logSaveNotice(trouble)}`,
      brief,
      line: `${brief} · ${waiting}`,
    }
  }
  return {
    tier: 'critical',
    message,
    detail: t('shell.lane.logSave.detail', { count: trouble.retrying, reason: trouble.reason }),
    brief: t('shell.lane.logSave.brief'),
  }
}

/** The lane's item while contacts are kept for a log that is not open, or null: how many, for each folder. */
export function logWaitsLane(waits: LogWaits[] | undefined): Omit<StatusItem, 'id'> | null {
  if (!waits?.length) return null
  const list = waits.map((w) => `${w.folder} (${w.contacts})`).join(', ')
  const message = t('shell.lane.logWaits.message')
  return {
    tier: 'warning',
    message,
    line: `${message}: ${list}`,
    detail: t('shell.lane.logWaits.detail', { list }),
  }
}
