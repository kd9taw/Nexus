// THE BAND-PLAN BAR — under a VFO's digits: the band's CW, DATA and PHONE segments (bandPlan), in the
// plan the station's own lines are drawn from (the US plan or IARU Region 1, which the tooltip names), in
// their three tints with their names printed, hatching where the licence class may not transmit this mode,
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
import { bandPlanFor, hatchedSpans, type PlanKind, type PlanLines } from './bandPlan'
import './radio.css'

/** The segment names a front panel and a band plan print. CW is the mode's own name. */
const CW = 'CW'
const name = (k: PlanKind) => (k === 'cw' ? CW : k === 'data' ? t('radioWidgets.plan.data') : t('radioWidgets.plan.phone'))

/** The frequencies printed under the bar: the band's edges and the round steps between them, at most
 *  five, none closer to an edge than three quarters of a step (the labels are six characters wide). */
export function planTicks(lo: number, hi: number): number[] {
  const step = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5].find((st) => (hi - lo) / st <= 4) ?? 1
  const out = [lo]
  for (let f = Math.ceil(lo / step - 1e-9) * step; f < hi - (step * 3) / 4; f += step) if (f - lo > (step * 3) / 4) out.push(Math.round(f * 1000) / 1000)
  out.push(hi)
  return out
}

export interface BandPlanBarProps {
  /** The band (`'20m'`). */
  band: string
  /** The plan the station's lines are drawn from (bandPlan `planLinesFor`). */
  lines: PlanLines
  /** The dial, MHz. */
  dialMhz: number
  /** Where the next over transmits when it is not the dial (split), MHz. */
  txMhz?: number | null
  /** The licence spans for the mode, or null when not known. */
  privileges: PrivilegeSpans | null
}

export function BandPlanBar({ band, lines, dialMhz, txMhz, privileges }: BandPlanBarProps) {
  const plan = bandPlanFor(band, lines)
  if (!plan) return <div className="rw-plan rw-plan-none">{t('radioWidgets.plan.none')}</div>
  const span = plan.hi - plan.lo
  const at = (mhz: number) => `${(((mhz - plan.lo) / span) * 100).toFixed(4)}%`
  const on = (mhz: number | null | undefined): mhz is number => mhz != null && mhz >= plan.lo && mhz <= plan.hi
  const ticks = planTicks(plan.lo, plan.hi)
  return (
    <div className="rw-plan" title={lines === 'fcc' ? t('radioWidgets.plan.guide.fcc') : t('radioWidgets.plan.guide.iaru')}>
      <div className="rw-plan-segs">
        {plan.segments.map((s) => (
          <span key={s.kind + s.lo} className="rw-plan-seg" data-kind={s.kind} style={{ left: at(s.lo), width: `${(((s.hi - s.lo) / span) * 100).toFixed(4)}%` }}>
            <span className="rw-plan-name">{name(s.kind)}</span>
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
          <span key={x} className="rw-plan-tick" style={{ left: at(x) }}>
            {x.toFixed(3)}
          </span>
        ))}
      </div>
    </div>
  )
}
