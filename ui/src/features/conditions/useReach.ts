// THE REACH RINGS ROUND THE OPERATOR'S GRID, for a screen that is not a Conditions box (the POTA/SOTA
// table's "can I hear them" chip). It asks the station for the ionosondes the Conditions map already
// reads, every ten minutes, and hands back the rings (features/conditions/reach).
//
// What it guarantees:
//   · NO GRID OR NO SOUNDER, NO RINGS: an empty list, so a caller draws nothing rather than a guess.
//   · A STATION THAT CANNOT ANSWER (an older one, a test's stand-in) is the same as no sounder: the ask
//     never throws into the view.
import { useEffect, useMemo, useState } from 'react'
import type { MufStation } from '../../types'
import * as api from '../../api'
import { gridToLatLon, haversineKm, bearingDeg } from '../../grid'
import { bandLabelForMhz } from '../../band'
import { reachFrom, reachVerdict, type ReachBand, type ReachVerdict } from './reach'

const EVERY_MS = 600_000

/** The rings round `grid`, kept current. */
export function useReach(grid: string | null | undefined): { rings: ReachBand[]; me: { lat: number; lon: number } | null } {
  const [stations, setStations] = useState<MufStation[]>([])
  useEffect(() => {
    let live = true
    const load = () => {
      try {
        void Promise.resolve(api.getKc2gMuf())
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
  return { rings, me }
}

/** Whether a station at a place, on a frequency, can be heard on its band's first hop; 'unknown' with
 *  no rings, no place for it, or a band the rings do not cover (VHF). */
export function hearVerdict(rings: readonly ReachBand[], me: { lat: number; lon: number } | null, at: { lat?: number | null; lon?: number | null }, freqMhz: number): ReachVerdict {
  if (!me || at.lat == null || at.lon == null || rings.length === 0) return 'unknown'
  const ring = rings.find((r) => r.band === bandLabelForMhz(freqMhz))
  if (!ring) return 'unknown'
  const there = { lat: at.lat, lon: at.lon }
  return reachVerdict(ring, haversineKm(me, there), bearingDeg(me, there))
}
