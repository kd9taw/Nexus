// THE BAND-PLAN SEGMENTS — CW, DATA and PHONE on each HF band, for the band-plan bar under a VFO.
// DISPLAY ONLY: a guide. It never gates, keys or warns; the licence gate lives in the engine and the
// phone-line warning in bandPlanAdvice, and neither reads this.
//
// ONLY WHAT EVERY REGION AGREES ON. Nexus has no region setting, and the three IARU regional HF band plans
// (Region 1 HF band plan, 2023 revision; Region 2; Region 3) differ, most on 160, 80 and 40 m. A wrong
// segment is worse than none, so a segment here is a stretch every region's plan gives that use, and a
// stretch the regions disagree on is left out: the bar draws it as plain track (on 160, 80 and 40 m that
// is most of the band, and no DATA segment survives there). The beacon guard bands (the International
// Beacon Project frequencies) and the mixed-use stretches above the digital windows are left out too.
// Every phone segment starts at or above the worldwide phone line bandPlanAdvice judges by (a test holds
// it), so the bar and the advice can never disagree. 60 m is left out: its allocations differ country by
// country. VHF and up are left out until a plan is chosen for them.
//
// THE LICENCE HATCHING is a second, separate layer: the band outside the spans the engine's licence gate
// allows this class for this emission (`usePrivilegeSpans`), drawn over whatever segment lies there.

import type { PrivilegeSpans } from '../../../types'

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

const seg = (kind: PlanKind, lo: number, hi: number): PlanSegment => ({ kind, lo, hi })

/** The HF bands, low to high. */
export const BAND_PLANS: readonly BandPlan[] = [
  { band: '160m', lo: 1.8, hi: 2.0, segments: [seg('cw', 1.81, 1.838), seg('phone', 1.843, 2.0)] },
  { band: '80m', lo: 3.5, hi: 4.0, segments: [seg('cw', 3.5, 3.535), seg('phone', 3.6, 4.0)] },
  { band: '40m', lo: 7.0, hi: 7.3, segments: [seg('cw', 7.0, 7.025), seg('phone', 7.06, 7.3)] },
  { band: '30m', lo: 10.1, hi: 10.15, segments: [seg('cw', 10.1, 10.13), seg('data', 10.13, 10.15)] },
  { band: '20m', lo: 14.0, hi: 14.35, segments: [seg('cw', 14.0, 14.07), seg('data', 14.07, 14.099), seg('phone', 14.112, 14.35)] },
  { band: '17m', lo: 18.068, hi: 18.168, segments: [seg('cw', 18.068, 18.095), seg('data', 18.095, 18.105), seg('phone', 18.111, 18.168)] },
  { band: '15m', lo: 21.0, hi: 21.45, segments: [seg('cw', 21.0, 21.07), seg('data', 21.07, 21.11), seg('phone', 21.151, 21.45)] },
  { band: '12m', lo: 24.89, hi: 24.99, segments: [seg('cw', 24.89, 24.915), seg('data', 24.915, 24.929), seg('phone', 24.931, 24.99)] },
  { band: '10m', lo: 28.0, hi: 29.7, segments: [seg('cw', 28.0, 28.07), seg('data', 28.07, 28.19), seg('phone', 28.3, 29.0)] },
]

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
