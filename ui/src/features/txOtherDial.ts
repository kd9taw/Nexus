import type { AppSnapshot } from '../types'
import { t } from '../i18n'

/** The words for a TX lock that is not about the dial shown. The satellite picked only sends
 *  (`txSatReceiveOnly`). After a B press the radio has not said that
 *  it transmits on VFO B (`txVfoBUnconfirmed`); or it has not confirmed VFO A (`txVfoAUnconfirmed`) or the split
 *  behind it (`txSplitUnconfirmed`), which may be with B never pressed. A radio on a memory channel does not say
 *  where it transmits (`txLockedOnMemory`). A satellite is held and its uplink is not on the radio
 *  (`txSatUplinkMissing`), or was refused (`txSatUplinkRefused`). A radio left with XIT on may have lost it since (`txXitRemembered`).
 *  A Doppler method for the Moon steers the receiver alone (`moonSteer`).
 *  Else it is another dial than the one shown (`txOtherDial`):
 *  the radio may transmit on it while the operator listens on the other receiver. Undefined where
 *  that is not the reason. Never blames the licence for a dial the radio has not told Nexus. */
export function txOtherDialWords(radio: AppSnapshot['radio']): string | undefined {
  if (radio.txSatReceiveOnly) return t('txLock.satReceiveOnly')
  if (radio.moonSteer && radio.moonSteer.method !== 'none') return t('txLock.moon')
  if (radio.txVfoBUnconfirmed) return t('txLock.vfoB')
  if (radio.txVfoAUnconfirmed) return t('txLock.vfoA')
  if (radio.txSplitUnconfirmed) return t('txLock.splitBehindA')
  if (radio.txLockedOnMemory) return t('txLock.onMemory')
  if (radio.txSatUplinkRefused) return t('txLock.satUplinkRefused')
  if (radio.txSatUplinkMissing) return t('txLock.satUplink')
  if (radio.txXitRemembered) return t('txLock.rememberedXit')
  const dial = radio.txOtherDial
  if (!dial) return undefined
  if (dial.mhz == null) return t('txLock.mainUnread')
  return t('txLock.otherDial', { receiver: dial.receiver.toUpperCase(), mhz: dial.mhz.toFixed(4) })
}
