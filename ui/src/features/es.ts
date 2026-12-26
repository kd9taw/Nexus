import { gridToLatLon, isValidGrid } from '../grid'
import { subsolarPoint } from '../mapGeo'

/** True during the Sporadic-E season at the station's own grid: May to August in the north, November
 *  to February south of the equator. Mirrors the engine's is_es_season (solar declination, which is
 *  the subsolar latitude, beyond 15° on the station's side). No grid, or one that names no place, is
 *  told the northern season. A soft seasonal PRIOR only: it can suggest "watch 6m" but NEVER declares
 *  an opening — real Es status comes from the spot-evidenced openings list. */
export function isEsSeason(nowMs: number, myGrid: string): boolean {
  // The square as the engine reads it: six characters, or the first four of a shorter locator.
  const g = (myGrid ?? '').trim() // defensive, as gridToLatLon is: an absent grid is no grid, never a crash
  const square = g.slice(0, g.length < 6 ? 4 : 6)
  const south = isValidGrid(square) && gridToLatLon(square)!.lat < 0
  const sun = subsolarPoint(nowMs).lat
  return south ? sun < -15 : sun > 15
}
