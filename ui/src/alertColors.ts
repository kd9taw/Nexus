// THE SPACE-WEATHER ALERTS' COLORS, for every map: each alert has its own, and this is the one place that says which.
// The flat map and the 2-D globe (MapView) and the 3-D globe (Globe3D) both read them here.
//
//   a flare's blackout        pale yellow → orange → deep red, by the highest frequency it takes
//   a proton event's cap      violet, by its absorption
//   the aurora                green, then rose, crimson and deep crimson, by how strong the storm is NOW
//
// They must not be taken for each other, nor for a band's color (bandColors.ts), by any eye: alertColors.test.ts holds
// the distances, for normal, red-blind and green-blind sight. The aurora's steps get darker as the storm gets stronger,
// so they tell apart by lightness alone.

export type Ink = readonly [number, number, number]

/** `rgb(r, g, b)`, for a canvas or a style. */
export const inkCss = ([r, g, b]: Ink): string => `rgb(${r}, ${g}, ${b})`

const mix = (a: number, b: number, u: number) => Math.round(a + (b - a) * u)

/** A flare's blackout by the local Highest Affected Frequency (NOAA D-RAP): pale yellow (fringe) → orange → deep red
 * (everything ≤ 30 MHz eaten). NOT the MUF blue→red scale on purpose — this layer means absorption/loss, not
 * opportunity, and must never be confused with the ionosonde dots. */
export function flareInk(hafMhz: number): Ink {
  const t = Math.max(0, Math.min(1, (hafMhz - 5) / 25))
  if (t < 0.5) {
    const u = t / 0.5
    return [255, mix(225, 140, u), mix(130, 45, u)] // yellow → orange
  }
  const u = (t - 0.5) / 0.5
  return [255, mix(140, 35, u), mix(45, 55, u)] // orange → deep red
}

/** The proton cap by its absorption (dB at 30 MHz). */
export function capInk(db30: number): Ink {
  const t = Math.max(0, Math.min(1, db30 / 10))
  return [mix(150, 210, t), 80, mix(220, 190, t)]
}
/** The cap's edge line and its label. */
export const CAP_EDGE_INK: Ink = [200, 110, 240]

/** The aurora by NOAA's G level: calm and G1, G2, G3, G4 and G5. */
const AURORA_INKS: readonly Ink[] = [
  [150, 240, 185],
  [150, 240, 185],
  [235, 130, 165],
  [196, 40, 100],
  [150, 14, 64],
  [150, 14, 64],
]
/** The aurora's color for a storm of level `g`: the one the Kp shows NOW (capsNow
 * `stormLevels().kp`, 0 below a storm). A watch over a quiet field is a forecast, and stays the calm green. */
export const auroraInk = (g: number): Ink => AURORA_INKS[Math.max(0, Math.min(5, Math.floor(g) || 0))]
/** Its edge line and the line's label: the crimsons are too dark to read on a dark map, so from G2 up the edge is
 * the rose, round an oval that says how strong the storm is. */
export const auroraEdgeInk = (g: number): Ink => auroraInk(Math.min(g, 2))
