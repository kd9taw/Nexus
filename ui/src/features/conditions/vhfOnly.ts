// THE 6M/VHF BOARD SEES 6 M AND UP. It answers "is the magic band open, and how?", so an HF spot, an HF
// receiver hearing the operator or an HF opening on it answers a question the board does not ask, and reads
// as a VHF opening that is not there. These cut what the board's map and boxes are handed to 6 m and up;
// every other board is handed everything, unchanged.
//
// WHAT IT GUARANTEES
//   · A BAND IS VHF FROM 6 M UP (50 MHz and above, by the band table's own edges); a band the table does not
//     know is left out, never guessed in.
//   · NOTHING ELSE MOVES: the snapshot's other parts (space weather, the band advice, the DXpeditions) pass
//     through, and an input with nothing to cut comes back as the same object, so nothing downstream redraws.
import type { GettingOut, OpeningEpisode, PropagationSnapshot } from '../../types'
import { bandRangeForLabel } from '../../band'

/** Whether a band label is 6 m or higher. */
export function sixUp(band: string): boolean {
  const r = bandRangeForLabel(band)
  return r != null && r.lo >= 50
}

/** The snapshot with its live spots and its openings cut to 6 m and up. */
export function vhfSnapshot(prop: PropagationSnapshot | null): PropagationSnapshot | null {
  if (!prop) return prop
  const spots = prop.spots?.filter((s) => sixUp(s.band))
  const openings = prop.openings?.filter((o) => sixUp(o.band))
  if ((spots?.length ?? 0) === (prop.spots?.length ?? 0) && (openings?.length ?? 0) === (prop.openings?.length ?? 0)) return prop
  return { ...prop, ...(spots ? { spots } : {}), ...(openings ? { openings } : {}) }
}

/** Who hears the operator, cut to 6 m and up: one report per receiver, so the count is the reports left. */
export function vhfGettingOut(g: GettingOut | null): GettingOut | null {
  if (!g) return g
  const reports = g.reports.filter((r) => sixUp(r.band))
  if (reports.length === g.reports.length) return g
  return { count: reports.length, maxKm: reports.reduce((m, r) => Math.max(m, r.km), 0), reports }
}

/** The openings log, cut to 6 m and up. */
export function vhfEpisodes(eps: OpeningEpisode[]): OpeningEpisode[] {
  const out = eps.filter((e) => sixUp(e.band))
  return out.length === eps.length ? eps : out
}
