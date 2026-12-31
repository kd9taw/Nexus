// The high-SWR stop ("Stop transmitting when SWR is high") that cannot act, the UI half. The station
// judges it (`radio.swrStopUnread`: the stop is on, and two seconds of a transmission brought no SWR
// reading) and takes it back with the next reading. The status lane says so on every screen, with
// the words My station in Settings has for it. Display only.

// ⚠️ THIS FILE IS ON THE MIGRATED LIST (i18n/hardcoded-strings.test.ts) from birth. Every key is
// written literally.

import type { StatusItem } from '../status'
import { t } from '../i18n'

export function swrStopLane(unread: boolean | undefined): Omit<StatusItem, 'id'> | null {
  if (!unread) return null
  return {
    tier: 'warning',
    message: t('settings.home.power.swrDead'),
    detail: t('settings.home.power.swrWaits'),
  }
}
