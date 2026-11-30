// THE REACH RINGS ROUND THE OPERATOR'S GRID, for a screen that is not a Conditions box (the POTA/SOTA
// table's "can I hear them" chip). It asks the station for the ionosondes the Conditions map already
// reads, every ten minutes, and hands back the rings (features/conditions/reach) and the bands the band
// model calls closed (the window's published propagation snapshot), so the chip and the Reach box agree.
//
// What it guarantees:
//   · NO GRID OR NO SOUNDER, NO RINGS: an empty list, so a caller draws nothing rather than a guess.
//   · A STATION THAT CANNOT ANSWER (an older one, a test's stand-in) is the same as no sounder: the ask
//     never throws into the view.
import { useEffect, useMemo, useState } from 'react'
import type { MufStation } from '../../types'
import { getKc2gMuf } from '../../api'
import { gridToLatLon, haversineKm, bearingDeg } from '../../grid'
import { bandLabelForMhz } from '../../band'
import { closedByModel, reachFrom, reachVerdict, type ReachBand, type ReachVerdict } from './reach'
import { usePublishedPropagation } from '../../bandConditions'

const EVERY_MS = 600_000

/** The rings round `grid`, kept current. */
export function useReach(grid: string | null | undefined): { rings: ReachBand[]; me: { lat: number; lon: number } | null; closed: Set<string> } {
  const [stations, setStations] = useState<MufStation[]>([])
  useEffect(() => {
    let live = true
    const load = () => {
      try {
        void Promise.resolve(getKc2gMuf())
          .then((v) => live && Array.isArray(v) && setStations(v))
          .catch(() => {})
      } catch {
        /* no such command here: no rings */
      }
    }
    load()
    const id = window.setInterval(load, EVERY_MS)
    return () => {
      live = false
      window.clearInterval(id)
    }
  }, [])
  const me = useMemo(() => (grid ? gridToLatLon(grid) : null), [grid])
  const rings = useMemo(() => (me ? reachFrom(stations, me.lat, me.lon) : []), [stations, me])
  // The bands the band advice calls closed, off the window's latest propagation snapshot (bandConditions).
  const prop = usePublishedPropagation()
  const closed = useMemo(() => closedByModel(prop), [prop])
  return { rings, me, closed }
}

/** Whether a station at a place, on a frequency, can be heard on its band's first hop; 'unknown' with
 *  no rings, no place for it, or a band the rings do not cover (VHF). A band in `closed` (the band model's
 *  `closedByModel`, the Reach box's and the map's rule) has no path, whatever its ring gives. */
export function hearVerdict(rings: readonly ReachBand[], me: { lat: number; lon: number } | null, at: { lat?: number | null; lon?: number | null }, freqMhz: number, closed: ReadonlySet<string> = new Set()): ReachVerdict {
  if (!me || at.lat == null || at.lon == null || rings.length === 0) return 'unknown'
  const ring = rings.find((r) => r.band === bandLabelForMhz(freqMhz))
  if (!ring) return 'unknown'
  if (closed.has(ring.band)) return 'none'
  const there = { lat: at.lat, lon: at.lon }
  return reachVerdict(ring, haversineKm(me, there), bearingDeg(me, there))
}
