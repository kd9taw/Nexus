// THE BAND-PLAN SEGMENTS — CW, DATA and PHONE on each HF band, for the band-plan bar under a VFO.
// DISPLAY ONLY: a guide. It never gates, keys or warns; the licence gate lives in the engine and the
// phone-line warning in bandPlanAdvice, and neither reads this.
//
// NEXUS'S OWN LINES, CHOSEN PER STATION THE WAY THE ENGINE CHOOSES THEM. The segments are the lines the
// engine already classes every spot by (crates/propagation `model.rs` `hf_segment`: CW below the CW/data
// line, data between it and the phone line, phone from the phone line to the band top), on the band
// edges the band menu uses (band.ts `bandRangeForLabel`). The engine reads a station in the US (the
// United States, Alaska, Hawaii: `dxcc::is_us_state_entity`) by the FCC sub-band lines, which bind it by
// law, and every other station, or one it cannot place, by the IARU Region 1 plan (`classify_spot_mode`).
// There are only these two: the engine has no Region 2 or Region 3 lines (its `HfLines::Iaru` notes
// that Region 3 shares Region 1's lines on most bands), so a Canadian or a Region 3 station is drawn
// Region 1's lines too, and the tooltip says exactly that.
// This bar reads the OPERATOR'S station the same way (`planLinesFor`, over the operator's call), so a
// European operator is never shown US edges. A test reads model.rs and dxcc.rs and fails when the two
// drift.
//
// ONE DELIBERATE DIFFERENCE: 160 m IN THE US. The classifier's FCC row for 160 m is tuned for spots
// (FT8 at 1.840 must read as data, so it calls 1.810–1.843 data), and the FCC draws no sub-bands on
// 160 m at all. Drawn as a plan it would tell a US operator that the CW segment is data. So the US 160 m
// bar is the ARRL band plan the US station follows: digital modes 1.800–1.810, CW from 1.810, phone from
// 1.843. Region 1's 160 m lines (CW to 1.838, data to 1.843) are its plan and are drawn as the engine
// has them.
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

/** Which lines a station's plan is drawn from: the US FCC sub-bands, or the IARU Region 1 plan. */
export type PlanLines = 'fcc' | 'iaru'

/** The DXCC entities the engine reads by the FCC lines (dxcc.rs `is_us_state_entity`, the same three
 *  names): the US states. Puerto Rico, Guam and the other US-flagged entities are entities of their own
 *  and the engine reads them by the IARU lines, so this does too. */
export const US_ENTITIES: ReadonlySet<string> = new Set(['United States', 'Alaska', 'Hawaii'])

/** The lines for a station in `entity` (its call's resolved DXCC entity), as the engine picks them for a
 *  spotted station: FCC for the US states, IARU for every other entity and for one nothing placed. */
export function planLinesFor(entity: string | null): PlanLines {
  return entity != null && US_ENTITIES.has(entity) ? 'fcc' : 'iaru'
}

/** The engine's lines per HF band, MHz: [band, CW/data line, phone line] (model.rs `hf_segment`).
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

/** The engine's IARU Region 1 lines (model.rs `hf_segment`, `HfLines::Iaru`). */
export const IARU_LINES: readonly (readonly [string, number, number])[] = [
  ['160m', 1.838, 1.843],
  ['80m', 3.57, 3.6],
  ['40m', 7.04, 7.053],
  ['30m', 10.13, 10.151],
  ['20m', 14.07, 14.112],
  ['17m', 18.095, 18.111],
  ['15m', 21.07, 21.151],
  ['12m', 24.915, 24.931],
  ['10m', 28.07, 28.225],
]

/** 160 m in the US: the ARRL band plan (digital modes 1.800–1.810, CW, phone from 1.843), MHz. */
const US_160: readonly PlanSegment[] = [
  { kind: 'data', lo: 1.8, hi: 1.81 },
  { kind: 'cw', lo: 1.81, hi: 1.843 },
  { kind: 'phone', lo: 1.843, hi: 2 },
]

function planOf([band, cwTop, phoneBottom]: readonly [string, number, number]): BandPlan | null {
  const r = bandRangeForLabel(band)
  if (!r) return null
  const segments: PlanSegment[] = [{ kind: 'cw', lo: r.lo, hi: cwTop }, { kind: 'data', lo: cwTop, hi: Math.min(phoneBottom, r.hi) }]
  if (phoneBottom < r.hi) segments.push({ kind: 'phone', lo: phoneBottom, hi: r.hi })
  return { band, lo: r.lo, hi: r.hi, segments }
}

const plans = (rows: readonly (readonly [string, number, number])[]) => rows.map(planOf).filter((p): p is BandPlan => p != null)

/** The HF bands, low to high, in each plan. */
export const BAND_PLANS: Readonly<Record<PlanLines, readonly BandPlan[]>> = {
  fcc: plans(FCC_LINES).map((p) => (p.band === '160m' ? { ...p, segments: US_160 } : p)),
  iaru: plans(IARU_LINES),
}

const BY_BAND = {
  fcc: new Map(BAND_PLANS.fcc.map((b) => [b.band, b])),
  iaru: new Map(BAND_PLANS.iaru.map((b) => [b.band, b])),
}

/** The plan for a band (`'20m'`) in `lines`, or null for a band this table does not cover. */
export function bandPlanFor(band: string, lines: PlanLines): BandPlan | null {
  return BY_BAND[lines].get(band) ?? null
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
