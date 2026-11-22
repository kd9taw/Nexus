// THE BAND-PLAN SEGMENTS — CW, DATA and PHONE on each HF band, for the band-plan bar under a VFO.
// DISPLAY ONLY: a guide. It never gates, keys or warns; the licence gate lives in the engine and the
// phone-line warning in bandPlanAdvice, and neither reads this.
//
// NEXUS'S OWN LINES, NOT A NEW TABLE. The segments are the US FCC sub-band lines the engine already
// classes every spot by (crates/propagation `model.rs` `hf_segment`, `HfLines::Fcc`: CW below the
// CW/data line, data between it and the phone line, phone from the phone line to the band top), on the
// band edges the band menu uses (band.ts `bandRangeForLabel`). The operator's station is in the US
// (IARU Region 2) and the licence gate is the FCC classes', so these are the lines that bind it; a
// test reads model.rs and fails when the two drift. Nexus has no region setting: the engine's IARU
// Region 1 lines exist beside the FCC ones and are the place to start when one is added.
// Bands the engine draws no HF lines for (60 m, VHF and up) have no plan here: the bar says so and
// draws nothing, never a guessed edge. 30 m has no phone line (none in any plan).
//
// THE LICENCE HATCHING is a second, separate layer: the band outside the spans the engine's licence gate
// allows this class for this emission (`usePrivilegeSpans`), drawn over whatever segment lies there.

import type { PrivilegeSpans } from '../../../types'
import { bandRangeForLabel } from '../../../band'

export type PlanKind = 'cw' | 'data' | 'phone'

/** One segment, `[lo, hi)` MHz. */
export interface PlanSegment {
  readonly kind: PlanKind
  readonly lo: number
  readonly hi: number
}

/** One band's edges and its agreed segments, ascending. */
export interface BandPlan {
  readonly band: string
  readonly lo: number
  readonly hi: number
  readonly segments: readonly PlanSegment[]
}

/** The engine's FCC lines per HF band, MHz: [band, CW/data line, phone line] (model.rs `hf_segment`).
 *  A phone line at or above the band top is "no phone on this band". */
export const FCC_LINES: readonly (readonly [string, number, number])[] = [
  ['160m', 1.81, 1.843],
  ['80m', 3.57, 3.6],
  ['40m', 7.07, 7.125],
  ['30m', 10.13, 10.151],
  ['20m', 14.07, 14.15],
  ['17m', 18.095, 18.11],
  ['15m', 21.07, 21.2],
  ['12m', 24.915, 24.93],
  ['10m', 28.07, 28.3],
]

function planOf([band, cwTop, phoneBottom]: readonly [string, number, number]): BandPlan | null {
  const r = bandRangeForLabel(band)
  if (!r) return null
  const segments: PlanSegment[] = [{ kind: 'cw', lo: r.lo, hi: cwTop }, { kind: 'data', lo: cwTop, hi: Math.min(phoneBottom, r.hi) }]
  if (phoneBottom < r.hi) segments.push({ kind: 'phone', lo: phoneBottom, hi: r.hi })
  return { band, lo: r.lo, hi: r.hi, segments }
}

/** The HF bands, low to high. */
export const BAND_PLANS: readonly BandPlan[] = FCC_LINES.map(planOf).filter((p): p is BandPlan => p != null)

const BY_BAND = new Map(BAND_PLANS.map((b) => [b.band, b]))

/** The plan for a band (`'20m'`), or null for a band this table does not cover. */
export function bandPlanFor(band: string): BandPlan | null {
  return BY_BAND.get(band) ?? null
}

/** The stretches of the band the class may NOT transmit this emission on: the band minus its spans.
 *  None when the gate is unrestricted, or when the spans are not known (never a guess). */
export function hatchedSpans(plan: BandPlan, privileges: PrivilegeSpans | null): [number, number][] {
  if (!privileges || privileges.unrestricted) return []
  const out: [number, number][] = []
  let at = plan.lo
  for (const [lo, hi] of [...privileges.spans].sort((a, b) => a[0] - b[0])) {
    if (hi <= plan.lo || lo >= plan.hi) continue
    if (lo > at) out.push([at, Math.min(lo, plan.hi)])
    at = Math.max(at, hi)
  }
  if (at < plan.hi) out.push([at, plan.hi])
  return out
}
