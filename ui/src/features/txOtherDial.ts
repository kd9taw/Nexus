import type { AppSnapshot } from '../types'
import { t } from '../i18n'

/** The words for a TX lock that is another dial than the one shown (the engine's `txOtherDial`):
 *  the radio may transmit on it while the operator listens on the other receiver. Undefined where
 *  that is not the reason. Never blames the licence for a dial the radio has not told Nexus. */
export function txOtherDialWords(radio: AppSnapshot['radio']): string | undefined {
  const dial = radio.txOtherDial
  if (!dial) return undefined
  if (dial.mhz == null) return t('txLock.mainUnread')
  return t('txLock.otherDial', { receiver: dial.receiver.toUpperCase(), mhz: dial.mhz.toFixed(4) })
}
