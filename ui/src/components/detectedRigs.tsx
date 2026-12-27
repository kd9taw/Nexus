// What a detected USB device is called and which of its ports is which, in one sentence each: the
// Setup wizard and Settings show the same words from here, so the two lists cannot drift apart.
import { useState } from 'react'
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
