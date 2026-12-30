// THE PASSES A BOARD PLANS WITH — the Satellites board's boxes (the pass time line, the next pass, its
// frequencies) all read ONE list, so they can never name different passes.
//
// What it guarantees:
//   · WHAT IS UP OR COMING inside the planning window (`PLAN_HOURS` from now), soonest first; a pass that
//     has set is gone.
//   · THE ★ FILTER IS THE SATELLITE SURFACES' OWN (features/satChase): with it on, the ★ birds; with nothing
//     starred, every bird that can be worked (a beacon-only bird leaves, an unclassified one stays, since an
//     absent class is never a guess). The Satellite Passes box, the map and the globe read the same choice.
//   · A WEATHER SATELLITE (receive only) IS IN IT ONLY WHEN IT IS A ★, whatever the filter says.
//   · GEOMETRY ONLY. A pass says the bird is above the horizon, not that its transponder is on.
//
// Pure: the caller supplies the view, the time and the ★ choice.
import type { SatPass, SatView } from '../../types'
import { filterSatsToChased, passesToOffer, type SatChaseKeys } from '../satChase'

/** The planning window, hours from now. */
export const PLAN_HOURS = 8

/** A pass with what its bird is worked with ('linear', 'fm', 'digital', 'beacon'); null when the catalogue
 *  never classified the bird. */
export interface PlannedPass extends SatPass {
  classes: string[] | null
}

export function plannedPasses(sats: SatView, nowUnix: number, keys: SatChaseKeys, favOnly: boolean, hours = PLAN_HOURS): PlannedPass[] {
  const end = nowUnix + hours * 3600
  const classOf = new Map<string, string[] | null>()
  for (const b of sats.birds ?? []) classOf.set(b.name, b.classes ?? null)
  const all = passesToOffer(sats, keys)
    .filter((p) => p.losUnix > nowUnix && p.aosUnix < end)
    .map((p): PlannedPass => ({ ...p, classes: classOf.get(p.name) ?? null }))
  return (favOnly ? filterSatsToChased(all, keys) : all).sort((a, b) => a.aosUnix - b.aosUnix)
}

/** A pass's bar on the window's line: where it starts and how long it is, as shares of the window, clipped to
 *  it; and how strong it is drawn, from how high the bird gets (a pass at the horizon is faint, never gone). */
export function barOf(p: Pick<SatPass, 'aosUnix' | 'losUnix' | 'maxElDeg'>, nowUnix: number, hours = PLAN_HOURS): { left: number; width: number; strength: number } {
  const span = hours * 3600
  const from = Math.max(0, (p.aosUnix - nowUnix) / span)
  const to = Math.min(1, (p.losUnix - nowUnix) / span)
  return { left: from, width: Math.max(0, to - from), strength: 0.3 + 0.7 * Math.max(0, Math.min(1, p.maxElDeg / 90)) }
}
