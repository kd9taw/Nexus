// What a detected USB device is called and which of its ports is which, in one sentence each: the
// Setup wizard and Settings show the same words from here, so the two lists cannot drift apart.
import { useEffect, useState, type RefObject } from 'react'
import type { DetectedRig } from '../types'
import { t } from '../i18n'
import { copyText } from './ui/rightClickCopy'

/** One row per radio: a second port that a CAT row already names has no row of its own. */
export function detectedRows(rigs: DetectedRig[]): DetectedRig[] {
  return rigs.filter(
    (r) =>
      r.civSide !== false ||
      !rigs.some((o) => o.civSide === true && o.pairPort === r.portName && r.pairPort === o.portName),
  )
}

/** The radio the operator set up there, else what USB says it is, as far as USB says it. */
export function detectedName(r: DetectedRig): string {
  if (r.knownRadio) return t('settings.rigControl.detect.known', { radio: r.knownRadio })
  const named = r.interfaceName ?? r.suggestedModelName ?? r.deviceName
  if (named) return named
  if (r.looksLike?.length)
    return t('settings.rigControl.detect.looksLike', { radio: r.looksLike.join(' / ') })
  if (r.purposeUnknown) return t('settings.rigControl.detect.anySerial')
  return r.product || t('settings.rigControl.detect.unknownRadio')
}

/** "COM5 is CAT, COM6 is keying": both ports of a radio in one sentence; null for any other row. */
export function detectedPair(r: DetectedRig): string | null {
  if (r.civSide !== true || !r.pairPort) return null
  return r.secondKeys
    ? t('settings.rigControl.detect.pair.keying', { cat: r.portName, other: r.pairPort })
    : t('settings.rigControl.detect.pair.second', { cat: r.portName, other: r.pairPort })
}

/** The clause for a port of a pair whose other half is not known; '' for any other port. */
export function detectedSide(r: DetectedRig): string {
  if (r.civSide === true) return t('settings.rigControl.detect.civ.isCiv')
  if (r.civSide === false) return t('settings.rigControl.detect.civ.notCiv')
  return ''
}

/** The name is only a likeness, so the operator is told that it may be another make. */
export const isLikeness = (r: DetectedRig): boolean => !r.knownRadio && !r.suggestedModelName && !!r.looksLike?.length

/** A second port is never offered for CAT. */
export const offersCat = (r: DetectedRig): boolean => r.civSide !== false

/** A row the click can only give a port: USB does not name the model, and it is no interface cable. */
export const asksForModel = (r: DetectedRig): boolean => r.suggestedModel == null && r.interfaceName == null

/** The speed of a radio nobody has set one for, as in the backend's settings. */
export const NEW_RADIO_BAUD = 38400

/** Do the model, speed and keying on the page belong to another radio than the one on `port`? They do
 * when the page had a radio on another port, or on no serial port at all. That radio's keying line
 * goes with it, to CAT: left, every transmission would open its port and key it. Never the port of
 * the line alone: RTS with no port of its own means RTS on the CAT port. */
export function fromAnotherRadio(port: string, page: { rigConn?: string; serialPort: string }): boolean {
  if ((page.rigConn || 'serial') !== 'serial') return true
  return page.serialPort !== '' && page.serialPort !== port
}

/** A page with no CAT port, keyed by RTS or DTR on a port of its own: the line of a radio that had no CAT. */
export const keyedElsewhere = (port: string, page: { serialPort: string; pttMethod?: string; pttSerialPort?: string }): boolean =>
  page.serialPort === '' && (page.pttMethod === 'rts' || page.pttMethod === 'dtr') && !!page.pttSerialPort && page.pttSerialPort !== port

const PTT_WORDS: Record<string, () => string> = {
  rts: () => t('settings.rigControl.ptt.rts'),
  dtr: () => t('settings.rigControl.ptt.dtr'),
  vox: () => t('settings.rigControl.ptt.vox'),
}

/** The port a click filled in, `ask` when without a model: that puts the keyboard on the model list.
 * The model is wanted for as long as the page still has that port and no model; until then the CAT
 * test is not offered, and it says why. */
export function useDetectedPick(models: RefObject<HTMLSelectElement | null>) {
  const [pick, setPick] = useState<{ port: string; ask: boolean } | null>(null)
  useEffect(() => {
    if (!pick?.ask) return
    models.current?.focus({ preventScroll: true })
    models.current?.scrollIntoView?.({ block: 'nearest' })
  }, [pick, models])
  const onPage = (page: { rigConn?: string; serialPort: string }): boolean =>
    pick !== null && (page.rigConn || 'serial') === 'serial' && page.serialPort === pick.port
  return {
    picked: (port: string, ask: boolean) => setPick({ port, ask }),
    wanted: (page: { rigConn?: string; serialPort: string; rigModel?: number }): boolean =>
      pick?.ask === true && !page.rigModel && onPage(page),
    /** The words for keying that is CAT on the page and something else in what is saved; null else. */
    nowCat: (page: { rigConn?: string; serialPort: string; pttMethod?: string }, saved: string | undefined): string | null => {
      const before = PTT_WORDS[saved ?? 'vox']
      return onPage(page) && page.pttMethod === 'cat' && before
        ? t('settings.rigControl.detect.nowCat', { before: before() })
        : null
    },
  }
}

/** Copies the USB facts of every device in the list. The words beside it say what is copied. */
export function CopyUsbDetails({
  rigs,
  buttonClass,
  hintClass,
}: {
  rigs: DetectedRig[]
  buttonClass: string
  hintClass: string
}) {
  const [copied, setCopied] = useState<boolean | null>(null)
  const report = rigs.map((r) => r.usbReport ?? '').filter(Boolean)
  if (report.length === 0) return null
  return (
    <div>
      <button
        type="button"
        className={buttonClass}
        onClick={() => void copyText(report.join('\n')).then(setCopied)}
      >
        {t('settings.rigControl.detect.copy')}
      </button>
      <span className={hintClass} role="status">
        {' '}
        {copied === null
          ? t('settings.rigControl.detect.copy.hint')
          : copied
            ? t('settings.rigControl.detect.copy.done')
            : t('settings.rigControl.detect.copy.failed')}
      </span>
    </div>
  )
}
