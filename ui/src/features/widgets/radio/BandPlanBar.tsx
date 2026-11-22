// THE BAND-PLAN BAR — under a VFO's digits: the band's CW, DATA and PHONE segments (bandPlan) in their
// three tints with their names printed, hatching where the licence class may not transmit this mode,
// and the dial's position marker. A guide, never a gate: it draws, it decides nothing.
//
// WHAT IT GUARANTEES
//   · TO SCALE across the band's edges; the edge frequencies are printed under it.
//   · NAMES, NOT ONLY TINTS. Every segment prints its name (CW, DATA, PHONE) in --plan-ink, so the
//     three are told apart without colour; the tints are categories, held apart from every signal
//     colour (tokens/plan.test.ts).
//   · THE HATCHING IS THE ENGINE'S. It is the band outside the spans the licence gate allows this
//     class for this emission (`usePrivilegeSpans`), drawn only when those spans are known.
//   · THE CARETS. The dial's caret is the readout colour. A transmit caret (VFO B in split) is the
//     transmit red, because that is where the next over goes. A frequency off the band draws no caret.
import { t } from '../../../i18n'
import type { PrivilegeSpans } from '../../../types'
import { bandPlanFor, hatchedSpans, type PlanKind } from './bandPlan'
import './radio.css'

/** The segment names a front panel and a band plan print. CW is the mode's own name. */
const CW = 'CW'
const name = (k: PlanKind) => (k === 'cw' ? CW : k === 'data' ? t('radioWidgets.plan.data') : t('radioWidgets.plan.phone'))

export interface BandPlanBarProps {
  /** The band (`'20m'`). */
  band: string
  /** The dial, MHz. */
  dialMhz: number
  /** Where the next over transmits when it is not the dial (split), MHz. */
  txMhz?: number | null
  /** The licence spans for the mode, or null when not known. */
  privileges: PrivilegeSpans | null
}

export function BandPlanBar({ band, dialMhz, txMhz, privileges }: BandPlanBarProps) {
  const plan = bandPlanFor(band)
  if (!plan) return <div className="rw-plan rw-plan-none">{t('radioWidgets.plan.none')}</div>
  const span = plan.hi - plan.lo
  const at = (mhz: number) => `${(((mhz - plan.lo) / span) * 100).toFixed(4)}%`
  const on = (mhz: number | null | undefined): mhz is number => mhz != null && mhz >= plan.lo && mhz <= plan.hi
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => (plan.lo + span * f).toFixed(3))
  return (
    <div className="rw-plan" title={t('radioWidgets.plan.guide')}>
      <div className="rw-plan-segs">
        {plan.segments.map((s) => (
          <span key={s.kind + s.lo} className="rw-plan-seg" data-kind={s.kind} style={{ left: at(s.lo), width: `${(((s.hi - s.lo) / span) * 100).toFixed(4)}%` }}>
            {name(s.kind)}
          </span>
        ))}
        {hatchedSpans(plan, privileges).map(([lo, hi]) => (
          <span key={lo} className="rw-plan-hatch" title={t('radioWidgets.plan.hatched')} style={{ left: at(lo), width: `${(((hi - lo) / span) * 100).toFixed(4)}%` }} />
        ))}
      </div>
      {on(dialMhz) && <i className="rw-plan-caret" style={{ left: at(dialMhz) }} />}
      {on(txMhz) && <i className="rw-plan-caret" data-tx="" style={{ left: at(txMhz) }} />}
      <div className="rw-plan-ticks" aria-hidden="true">
        {ticks.map((x) => (
          <span key={x}>{x}</span>
        ))}
      </div>
    </div>
  )
}
