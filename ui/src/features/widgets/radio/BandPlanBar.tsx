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
//     A dial the engine is blocking transmit at (`dialBlocked`) draws its caret in the weak-state colour.
import { t } from '../../../i18n'
import type { PrivilegeSpans } from '../../../types'
import { bandPlanFor, hatchedSpans, type PlanKind, type PlanLines } from './bandPlan'
import './radio.css'

/** The segment names a front panel and a band plan print. CW is the mode's own name. */
const CW = 'CW'
const name = (k: PlanKind) => (k === 'cw' ? CW : k === 'data' ? t('radioWidgets.plan.data') : t('radioWidgets.plan.phone'))

/** The frequencies printed under the bar: the band's edges and the round steps between them, at most
 *  five, none closer to an edge than three quarters of a step (the labels are six characters wide). From
 *  100 MHz the labels are wider, so there are at most four. */
export function planTicks(lo: number, hi: number): number[] {
  const most = hi >= 100 ? 3 : 4
  const step = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 20, 50, 100, 200].find((st) => (hi - lo) / st <= most) ?? hi - lo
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
  /** The engine is blocking transmit at the dial: the dial's caret says so (a readout, never a gate). */
  dialBlocked?: boolean
  /** The dial caret's tooltip. */
  dialTitle?: string
  /** Draw only this stretch of the band, to scale (the CW screen's display, while the dial is in the CW
   *  segment): the segments, the hatching and the carets are cut to it. Absent: the whole band. */
  view?: { lo: number; hi: number } | null
  /** The band's own edges, for a band this plan table does not cover (6 m, 2 m): the bar is then drawn to
   *  scale across them with the carets and the frequencies and no segment. Absent: such a band says it has no plan. */
  range?: { lo: number; hi: number } | null
}

export function BandPlanBar({ band, lines, dialMhz, txMhz, privileges, dialBlocked, dialTitle, view, range }: BandPlanBarProps) {
  const table = bandPlanFor(band, lines)
  const plan = table ?? (range ? { lo: range.lo, hi: range.hi, segments: [] } : null)
  if (!plan) return <div className="rw-plan rw-plan-none">{t('radioWidgets.plan.none')}</div>
  const lo = view ? Math.max(plan.lo, view.lo) : plan.lo
  const hi = view ? Math.min(plan.hi, view.hi) : plan.hi
  const span = hi - lo
  const at = (mhz: number) => `${(((mhz - lo) / span) * 100).toFixed(4)}%`
  const on = (mhz: number | null | undefined): mhz is number => mhz != null && mhz >= lo && mhz <= hi
  const ticks = planTicks(lo, hi)
  /** A stretch of the band cut to what is drawn, or null where none of it is. */
  const cut = (a: number, b: number): [number, number] | null => (Math.min(b, hi) > Math.max(a, lo) ? [Math.max(a, lo), Math.min(b, hi)] : null)
  const width = ([a, b]: [number, number]) => `${(((b - a) / span) * 100).toFixed(4)}%`
  return (
    <div className="rw-plan" title={!table ? t('radioWidgets.plan.none') : lines === 'fcc' ? t('radioWidgets.plan.guide.fcc') : t('radioWidgets.plan.guide.iaru')}>
      <div className="rw-plan-segs">
        {plan.segments.map((s) => {
          const part = cut(s.lo, s.hi)
          return (
            part && (
              <span key={s.kind + s.lo} className="rw-plan-seg" data-kind={s.kind} style={{ left: at(part[0]), width: width(part) }}>
                <span className="rw-plan-name">{name(s.kind)}</span>
              </span>
            )
          )
        })}
        {(table ? hatchedSpans(table, privileges) : []).map(([a, b]) => {
          const part = cut(a, b)
          return part && <span key={a} className="rw-plan-hatch" title={t('radioWidgets.plan.hatched')} style={{ left: at(part[0]), width: width(part) }} />
        })}
      </div>
      {on(dialMhz) && <i className="rw-plan-caret" data-blocked={dialBlocked ? '' : undefined} title={dialTitle} style={{ left: at(dialMhz) }} />}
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
