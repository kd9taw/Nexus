// THE BEAM HEADING ON THE MAPS: where the rotator says the antenna points, as a line from the station and the beam's two
// sides. The flat maps and the 3-D globe draw the same one. A rotator that does not report gives no heading, and
// nothing is drawn: never a guessed bearing.
import { useEffect, useState } from 'react'
import { readRotatorState } from '../api'
import type { LatLon } from '../grid'
import { destinationPoint } from '../mapGeo'
import { ROTATOR_POLL_MS } from './rotorTargets'
import { DEFAULT_BEAM_DEG } from './widgets/radio/CompassDial'

/** The rotator's reported azimuth, read while `on` (the rotor pane's own cadence). Undefined until the rotator has
 *  been asked, null while it reports none. */
export function useBeamHeading(on: boolean): number | null | undefined {
  const [az, setAz] = useState<number | null | undefined>(undefined)
  useEffect(() => {
    if (!on) {
      setAz(undefined)
      return
    }
    let live = true
    const read = () =>
      readRotatorState()
        .then((r) => live && setAz(r && typeof r.azDeg === 'number' && Number.isFinite(r.azDeg) ? r.azDeg : null))
        .catch(() => live && setAz(null))
    read()
    const id = setInterval(read, ROTATOR_POLL_MS)
    return () => {
      live = false
      clearInterval(id)
    }
  }, [on])
  return az
}

/** The one near-white line on the maps, and the only one with a dark edge: found at once, and taken for no path. Widths
 *  in px. ⚠️ The ink's light is under the globe's bloom threshold (GLOBE_BLOOM_THRESHOLD): lighter, and it glows. */
export const BEAM_LINE = { ink: '#e2ecf8', px: 2.5, sidePx: 1.5, edgeInk: '#02070c', edgeAlpha: 0.7, edgePx: 1 } as const

/** How far out it is drawn. */
const BEAM_KM = 12000
/** The heading's own line and the beam's two sides, from the station out. */
export function beamLines(from: LatLon, az: number): { heading: LatLon[]; sides: LatLon[][] } {
  const line = (bearing: number) => {
    const out: LatLon[] = []
    for (let km = 0; km <= BEAM_KM; km += 250) out.push(destinationPoint(from, bearing, km))
    return out
  }
  return { heading: line(az), sides: [line(az - DEFAULT_BEAM_DEG / 2), line(az + DEFAULT_BEAM_DEG / 2)] }
}
