// THE VFO B PANEL of the Phone and CW frames (Split itself, on and off, is the strip's).
// Split on, it is where the rig transmits (`splitTxMhz`), and its digits step it as the main dial's step that dial
// (#647). Split off, it is the radio's own VFO B as the radio reports it (`vfoB`), or a dash and why: a reading, which
// nothing here writes. ⛔ A step goes out by `set_split`, the Split buttons' own road, never by `set_frequency`: the
// licence check, the VFO lock and the wait for an over to end are the station's, on that road. Nothing is sent while
// anything is keyed (`wheelTuneOpen`, asked again as it is sent). It is no stop control and starts nothing.
// ⛔ On a satellite pass whose uplink Nexus steers (`splitUplinkSteered`) the digits do not step, and say so: one step
// would take the transmitter off the uplink's VFO and sideband. The station refuses such a step too (`byDigit`).
// ⛔ It says that the rig transmits on VFO A only when the radio itself has just said so (`splitOff`): a split set at
// the radio is one Nexus may not see.
import { useRef, type ReactNode } from 'react'
import { t } from '../i18n'
import { setSplit } from '../api'
import { pushToast } from '../toast'
import type { AppSnapshot } from '../types'
import { useWheelTune } from '../useWheelTune'
import { wheelDialOf, wheelTuneOpen } from '../wheelTuningPolicy'
import { zeroLowerDigits } from '../features/zeroLowerDigits'
import { edgeMessage } from './CockpitHeader'
import { FrequencyReadout, formatDialMhz } from './FrequencyReadout'
import { RadioVfo } from './radioScreen'

// Fixed radio-face tokens, not prose.
const VFO_B = 'VFO B'
const MHZ = 'MHz'

/** The decade of the digit under `target`, in Hz; null off the digits, where the page keeps its scroll. */
const digitStep = (target: EventTarget | null) => {
  const decade = (target as Element | null)?.closest?.('[data-decade]')?.getAttribute('data-decade')
  return decade == null ? null : 10 ** Number(decade)
}
/** The station's word for a digit step it refused because it steers the uplink (`SPLIT_STEERED`, engine.rs). */
const STEERED = 'splitSteered'
const writeSplit = (mhz: number) =>
  setSplit(mhz, { byDigit: true }).catch((e: unknown) => {
    pushToast(e === STEERED ? t('radio.vfo.b.steered') : typeof e === 'string' && e ? e : t('phone.split.setFailed'), 'error')
    throw e
  })
/** How long the reason a step does nothing stays up: a spin of the wheel says it once. */
const WHY_MS = 3000

export function VfoBPanel({ radio, splitMode, splitTitle, onSnap, wheelSensitivity, children }: {
  radio: AppSnapshot['radio']
  /** The mode a split transmits in: the cockpit's own. */
  splitMode: string
  splitTitle?: string
  onSnap?: (s: AppSnapshot) => void
  wheelSensitivity?: number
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
  const readRef = useRef<HTMLDivElement>(null)
  // The split last asked for, while the station keeps it for the end of an over.
  const asked = radio.splitWaiting ? radio.splitWaiting.txMhz : split
  const from = asked ?? 0
  const steered = split != null && radio.splitUplinkSteered === true
  const whyAt = useRef(-Infinity)
  const tuneBy = useWheelTune(readRef, {
    dialMhz: from,
    dialOf: wheelDialOf(radio),
    sideband: radio.sideband,
    enabled: split != null && asked != null && !steered && wheelTuneOpen(radio),
    onClosed: () => {
      if (!steered || performance.now() - whyAt.current < WHY_MS) return
      whyAt.current = performance.now()
      pushToast(t('radio.vfo.b.steered'), 'info', WHY_MS)
    },
    stepHz: 0, // no selected step here: a digit's own, always, with the digits below it as they are
    sensitivity: wheelSensitivity,
    resolveStepHz: digitStep,
    zeroLower: zeroLowerDigits,
    write: writeSplit,
    onEdge: (to) => {
      const said = edgeMessage(from, to)
      if (said) pushToast(said, 'info', 3000)
    },
    onSnap,
  })
  const hint = steered ? t('radio.vfo.b.steered') : t('cockpit.header.readout.digitTune.title')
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
      <div ref={readRef} className="radio-vfo-read mono" data-off={mhz == null ? '' : undefined} title={split != null ? splitTitle : why ?? (onA ? t('radio.vfo.noSplit') : undefined)}>
        {split != null ? (
          <FrequencyReadout
            dialMhz={split}
            size="compact"
            digitTune
            onTuneHz={tuneBy}
            disabled={radio.catOk !== true}
            title={splitTitle ? `${splitTitle}\n${hint}` : hint}
          />
        ) : (
          <>
            {mhz == null ? '—' : formatDialMhz(mhz)}
            <span className="radio-vfo-unit">{MHZ}</span>
          </>
        )}
        {why && <span className="radio-vfo-why">{why}</span>}
      </div>
      {children}
    </RadioVfo>
  )
}
