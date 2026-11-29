// A PASS'S FREQUENCIES WITH DOPPLER — the bird's published frequencies shifted by the range rate at the
// pass's rise, its closest approach and its set: where to listen and where to transmit at each.
//
// What it guarantees:
//   · THE ENGINE'S CONVENTION AND ITS FIRST-ORDER SHIFT (tempo-core doppler `tuning`): a range rate is
//     positive while the bird recedes; receding, you hear it low and transmit high; each leg is its
//     frequency times (1 ∓ range rate / c).
//   · THE RANGE RATES ARE THE STATION'S (`SatDetail.passRates`, computed from the bird's elements for this
//     pass). Without all three there is no table: nothing is estimated here.
//   · A PASSBAND IS PLANNED AT ITS CENTRE, as the tracker starts it. An inverting transponder is marked.
//   · A SIMPLEX CHANNEL IS PARKED ON ITS PUBLISHED FREQUENCY, as the tracker parks it: one dial cannot carry
//     the two equal and opposite corrections, and the published frequency serves both.
//   · FOR PLANNING. The tracker in the Satellites section corrects continuously from the live range rate;
//     this is where the dial will be at three instants, to the hertz the arithmetic gives.
//
// Pure.
import type { SatTransmitter } from '../../types'

/** The speed of light, km/s. */
const C_KM_S = 299_792.458

/** How many of a bird's transmitters the table carries. */
const MAX_ROWS = 4

/** Where a downlink published at `hz` is heard at `rateKmS` (positive = receding: heard low). */
export function downlinkAt(hz: number, rateKmS: number): number {
  return Math.round(hz * (1 - rateKmS / C_KM_S))
}

/** Where to transmit so the bird hears `hz` at `rateKmS` (positive = receding: sent high). */
export function uplinkAt(hz: number, rateKmS: number): number {
  return Math.round(hz * (1 + rateKmS / C_KM_S))
}

/** One transmitter's legs at the rise, the closest approach and the set (Hz). */
export interface DopplerRow {
  description: string
  mode: string | null
  invert: boolean
  /** One frequency for both legs: parked on it. */
  simplex: boolean
  down: [number, number, number]
  /** Null for a beacon: nothing to transmit to. */
  up: [number, number, number] | null
}

/** A leg's planning frequency: the centre of its passband, or its one frequency. */
const centre = (lo: number | null, hi: number | null) => (lo == null ? null : hi != null && hi > lo ? Math.round((lo + hi) / 2) : lo)

/** The table for `transmitters` at `rates` (the station's `[unix, km/s]` for the rise, the closest approach
 *  and the set). Live transmitters with a downlink, the ones that can be worked before the beacons. */
export function dopplerRows(transmitters: readonly SatTransmitter[], rates: readonly [number, number][] | undefined): DopplerRow[] {
  if (!rates || rates.length !== 3) return []
  const at = rates.map(([, r]) => r) as [number, number, number]
  const rows: DopplerRow[] = []
  for (const t of transmitters) {
    if (!t.alive) continue
    const down = centre(t.downlinkLowHz, t.downlinkHighHz)
    if (down == null) continue
    const up = centre(t.uplinkLowHz, t.uplinkHighHz)
    const simplex = up != null && up === down
    const three = (f: (r: number) => number) => [f(at[0]), f(at[1]), f(at[2])] as [number, number, number]
    rows.push({
      description: t.description,
      mode: t.mode,
      invert: t.invert,
      simplex,
      down: simplex ? [down, down, down] : three((r) => downlinkAt(down, r)),
      up: up == null ? null : simplex ? [up, up, up] : three((r) => uplinkAt(up, r)),
    })
  }
  // What can be worked first; within each, the catalogue's order.
  return [...rows.filter((r) => r.up), ...rows.filter((r) => !r.up)].slice(0, MAX_ROWS)
}
