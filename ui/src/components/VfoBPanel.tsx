// THE VFO B PANEL of the Phone and CW frames: a readout, never a control (Split itself is the strip's).
// Split on, it is where the rig transmits (`splitTxMhz`). Split off, it is the radio's own VFO B as the radio
// reports it (`vfoB`), or a dash and why. ⛔ It says that the rig transmits on VFO A only when the radio itself has
// just said so (`splitOff`): a split set at the radio is one Nexus may not see.
import type { ReactNode } from 'react'
import { t } from '../i18n'
import type { AppSnapshot } from '../types'
import { formatDialMhz } from './FrequencyReadout'
import { RadioVfo } from './radioScreen'

// Fixed radio-face tokens, not prose.
const VFO_B = 'VFO B'
const MHZ = 'MHz'

export function VfoBPanel({ radio, splitMode, splitTitle, children }: {
  radio: AppSnapshot['radio']
  /** The mode a split transmits in: the cockpit's own. */
  splitMode: string
  splitTitle?: string
  children: ReactNode
}) {
  const split = radio.splitTxMhz ?? null
  const onB = split == null && radio.activeVfo === 'B'
  const b = split == null && !onB ? radio.vfoB : null
  const mhz = split ?? b?.mhz ?? null
  const mode = split != null ? splitMode : mhz != null ? b?.mode : null
  const onA = radio.catOk === true && b?.splitOff === true
  const why =
    mhz != null ? null
    : onB ? t('radio.vfo.b.inUse')
    : b?.unreadable ? t('radio.vfo.b.unreadable')
    : radio.catOk === true ? t('radio.vfo.b.notYet')
    : t('radio.vfo.b.noCat')
  return (
    <RadioVfo
      name={VFO_B}
      sub
      tags={
        <>
          {mode && <span className="radio-vfo-tag">{mode}</span>}
          <span className="radio-vfo-note" title={onA ? t('radio.vfo.noSplit') : undefined}>{onA ? t('radio.vfo.splitOff') : t('radio.vfo.txWhenSplit')}</span>
        </>
      }
    >
      <div className="radio-vfo-read mono" data-off={mhz == null ? '' : undefined} title={split != null ? splitTitle : why ?? (onA ? t('radio.vfo.noSplit') : undefined)}>
        {mhz == null ? '—' : formatDialMhz(mhz)}
        <span className="radio-vfo-unit">{MHZ}</span>
        {why && <span className="radio-vfo-why">{why}</span>}
      </div>
      {children}
    </RadioVfo>
  )
}
