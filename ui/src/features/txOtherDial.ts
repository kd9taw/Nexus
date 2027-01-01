import type { AppSnapshot, LicenseClass, TxLockMode, TxLockReason } from '../types'
import { t } from '../i18n'
import { failureText } from '../radioRefusal'
import { dismissToast, pushToast, type ToastKind } from '../toast'

/** 7.125, 14.150, 5.3515: kilohertz always, a fourth place only where it says something. */
const mhzWords = (mhz: number) => mhz.toFixed(4).replace(/0$/, '')

function modeWords(mode: TxLockMode): string {
  switch (mode) {
    case 'cw': return t('txLock.mode.cw')
    case 'digital': return t('txLock.mode.digital')
    case 'phone': return t('txLock.mode.phone')
  }
}

function classWords(c: LicenseClass): string {
  switch (c) {
    case 'novice': return t('setup.finish.license.novice')
    case 'technician': return t('setup.finish.license.technician')
    case 'general': return t('setup.finish.license.general')
    case 'advanced': return t('setup.finish.license.advanced')
    case 'extra': return t('setup.finish.license.extra')
    case 'open': return t('setup.finish.license.open')
  }
}

/** How long a refused send's pop-up stays: the longest reason is about 25 words. */
const TX_LOCK_TOAST_MS = 8000

/** The last lock pop-up raised, up or long gone. */
let lockToast: number | undefined

/** Say a transmit lock in a pop-up, in the place of the one before: after a few presses of PTT only the newest reason is
 *  true, and in a stack it is the one cut off. */
export function pushLockToast(message: string, kind: ToastKind = 'info'): void {
  if (lockToast !== undefined) dismissToast(lockToast)
  lockToast = pushToast(message, kind, TX_LOCK_TOAST_MS)
}

/** What is wrong. */
function whyWords(r: TxLockReason, mode: string): string {
  switch (r.why) {
    case 'pastAnEdge':
      if (!r.also) return t('txLock.why.pastEdge')
      return r.also === 'dial' ? t('txLock.why.alsoDial') : t('txLock.why.alsoSide', { side: r.also.toUpperCase() })
    case 'outsideBands':
      return t('txLock.why.outside')
    case 'classTooLow': {
      const needs = classWords(r.needs ?? 'extra')
      const own = classWords(r.class)
      return r.needs === 'extra' ? t('txLock.why.classExtra', { mode, needs, class: own }) : t('txLock.why.class', { mode, needs, class: own })
    }
    case 'wrongMode':
      switch (r.here.join()) {
        case 'cw': return r.hereForClass ? t('txLock.why.cwOnlyFor', { class: classWords(r.class) }) : t('txLock.why.cwOnly')
        case 'cw,digital': return t('txLock.why.cwDigitalOnly')
        case 'cw,phone': return t('txLock.why.cwPhoneOnly')
        default: return t('txLock.why.notHere', { mode })
      }
  }
}

/** The stretch of 60 m between its channels (47 CFR 97.303), in MHz. */
const LOW_60 = '5.3515'
const HIGH_60 = '5.3665'

/** The way out, and where an edge is only the class's own, that it is. */
function wayWords(r: TxLockReason, mode: string): string[] {
  const mhz = mhzWords(r.wayMhz ?? 0)
  const own = classWords(r.class)
  const starts = () => (r.wayForClass ? t('txLock.way.startsAtFor', { class: own, mode, mhz }) : t('txLock.way.startsAt', { mode, mhz }))
  const ends = () => (r.wayForClass ? t('txLock.way.endsAtFor', { class: own, mode, mhz }) : t('txLock.way.endsAt', { mode, mhz }))
  switch (r.way) {
    case 'startsAt': return [starts()]
    case 'endsAt': return [ends()]
    case 'tuneUp': return [starts(), t('txLock.way.tuneUp')]
    case 'tuneDown': return [ends(), t('txLock.way.tuneDown')]
    case 'sixtyMeters': return [t('txLock.way.sixtyMeters', { low: LOW_60, high: HIGH_60 })]
    case 'sixtyPhone': return [t('txLock.way.sixtyPhone', { low: LOW_60, high: HIGH_60, a: '5.3305', b: '5.3465', c: '5.3715', d: '5.4035' })]
    case 'sixtyCw': return [t('txLock.way.sixtyCw', { low: LOW_60, high: HIGH_60, a: '5.332', b: '5.348', c: '5.373', d: '5.405' })]
    case 'sixtySoundcardCw': return [t('txLock.way.sixtySoundcardCw', { low: LOW_60, high: HIGH_60 })]
    case 'tenMeterSsb': return [t('txLock.way.tenMeterSsb', { class: own, low: '28.300', high: '28.500' })]
    case 'otherBand': return [t('txLock.way.otherBand', { mode })]
    case 'pickABand': return [t('txLock.way.pickABand')]
  }
}

/** The license lock in whole sentences: what is wrong and the way out (the engine's `txLockReason`), and first the
 *  frequency where it is not the dial shown (split, XIT, a repeater's input). */
function licenseLockWords(radio: AppSnapshot['radio'], r: TxLockReason): string {
  const mode = modeWords(r.mode)
  const on = radio.txEmissionMhz
  const elsewhere = on != null && Math.abs(on - radio.dialMhz) > 1e-6
  return [
    t('txLock.locked'),
    elsewhere ? t('txLock.transmitsOn', { mhz: mhzWords(on) }) : undefined,
    whyWords(r, mode),
    ...wayWords(r, mode),
  ]
    .filter((s) => s !== undefined)
    .map((s) => s.charAt(0).toUpperCase() + s.slice(1) + (s.endsWith('。') ? '' : ' '))
    .join('')
    .trim()
}

/** The words for every TX lock that has a reason to name; undefined where there is none, and the screen keeps its
 *  general sentence. Last of them the license (`txLockReason`). Before it, the locks that are not about the dial shown. The satellite picked only sends
 *  (`txSatReceiveOnly`). After a B press the radio has not said that
 *  it transmits on VFO B (`txVfoBUnconfirmed`); or it has not confirmed VFO A (`txVfoAUnconfirmed`) or the split
 *  behind it (`txSplitUnconfirmed`), which may be with B never pressed. A radio on a memory channel does not say
 *  where it transmits (`txLockedOnMemory`). A satellite is held and its uplink is not on the radio
 *  (`txSatUplinkMissing`), or was refused (`txSatUplinkRefused`). A radio left with XIT on may have lost it since (`txXitRemembered`).
 *  A Doppler method for the Moon steers the receiver alone (`moonSteer`).
 *  Else it is another dial than the one shown (`txOtherDial`):
 *  the radio may transmit on it while the operator listens on the other receiver. Never blames the licence for a dial the radio has not told Nexus. */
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
  if (!dial) return radio.txLockReason ? licenseLockWords(radio, radio.txLockReason) : undefined
  if (dial.mhz == null) return t('txLock.mainUnread')
  return t('txLock.otherDial', { receiver: dial.receiver.toUpperCase(), mhz: dial.mhz.toFixed(4) })
}

/** What the engine said of a send it refused. SSTV, JTTY, APRS and the voice keyer send first and show that: its one
 *  English sentence for the license lock becomes the words every screen shows (`lockWords`), any other stays as it is. */
export function refusalWords(err: unknown, lockWords: string | undefined): string {
  const said = err instanceof Error ? err.message : String(err)
  return lockWords && /^TX locked — .*outside your license privileges/.test(said) ? lockWords : said
}

/** A send the engine refused, in a pop-up: a lock as a lock (`pushLockToast`), any other reason beside what stands there.
 *  `what` names what failed, before the reason. */
export function toastRefusal(err: unknown, lockWords: string | undefined, { what, kind = 'error' }: { what?: string; kind?: ToastKind } = {}): void {
  const words = refusalWords(err, lockWords)
  const message = what ? failureText(what, words) : words
  if (/^TX locked — /.test(err instanceof Error ? err.message : String(err))) pushLockToast(message, kind)
  else pushToast(message, kind)
}
