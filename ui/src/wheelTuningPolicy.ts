import { bandLabelForMhz, bandRangeForLabel } from './band'
import type { RadioStatus } from './types'

/** May a wheel move the VFO right now? The ONE gate every wheel-tune surface asks — the main
 * dial, the Phone and CW scopes, VFO A's band display, the band strips and map, the tuning
 * strip's readout — so they cannot disagree. Never move the VFO under a live over:
 * `txBusyReason` is the engine's transmitter arbiter (all its owners); `transmitting` and
 * `tuning` stay as belt-and-braces for a snapshot too old to carry it; `rigKeyed` is the radio
 * keyed by something Nexus did not press (a hand mic, a straight key), which the arbiter cannot
 * see. CAT must be up. Typed frequency entry and the band buttons do not ask this. */
export function wheelTuneOpen(
  radio: Pick<RadioStatus, 'catOk' | 'txBusyReason' | 'transmitting' | 'rigKeyed' | 'tuning'>,
): boolean {
  return radio.catOk === true && !radio.txBusyReason && !radio.transmitting && !radio.rigKeyed && !radio.tuning
}

/** Which receiver's dial a wheel is turning, on a radio that names its two; it also changes with each retune the
 * station did not send (`useWheelTune`'s `dialOf`). Undefined on every other radio, and while the receiver is
 * not known. */
export function wheelDialOf(
  radio: Pick<RadioStatus, 'receiver' | 'receiverMovedTick' | 'receiverUnsaidTick'>,
): string | undefined {
  if (!radio.receiver) return undefined
  return `${radio.receiver} ${radio.receiverMovedTick ?? 0} ${radio.receiverUnsaidTick ?? 0}`
}

/** Shared native wheel policy: a burst parks at a band edge. Leaving that edge
 * requires a new step from a dial already acknowledged by the station. */
export function clampWheelTarget(hz: number, fromHz: number, committedHz: number | null): { hz: number; hitEdge: boolean } {
  const range = bandRangeForLabel(bandLabelForMhz(fromHz / 1e6))
  if (!range) return { hz, hitEdge: false }
  const lo = Math.round(range.lo * 1e6), hi = Math.round(range.hi * 1e6)
  const edge = hz < lo ? lo : hz > hi ? hi : null
  if (edge == null || (fromHz === edge && fromHz === committedHz)) return { hz, hitEdge: false }
  return { hz: edge, hitEdge: true }
}

/** The dial with every digit below the one worth `stepHz` at 0 (Settings ▸ Zero the lower digits), taken from the
 * digits on screen, which end at 10 Hz: 14.074996 reads 14.07500. Integer Hz in, integer Hz out. */
export function withLowerDigitsZero(hz: number, stepHz: number): number {
  const shown = Math.round(hz / 10) * 10
  return shown - (shown % stepHz)
}

/** #273 — move `steps` whole steps of `stepHz` from `fromHz`, the FIRST one landing on the step
 * grid, the way a rig's VFO rounds on its first click. From 14.110.250 at 1 kHz: +1 → 14.111.000,
 * −1 → 14.110.000, +10 → 14.120.000 (rounded, then nine more). A dial already on the grid moves
 * exactly `steps × stepHz`. Integer Hz in, integer Hz out. */
export function stepFrom(fromHz: number, steps: number, stepHz: number): number {
  if (steps === 0 || !(stepHz > 0)) return fromHz
  const off = ((fromHz % stepHz) + stepHz) % stepHz
  if (off === 0) return fromHz + steps * stepHz
  const dir = Math.sign(steps)
  const first = dir > 0 ? fromHz - off + stepHz : fromHz - off
  return first + (steps - dir) * stepHz
}
