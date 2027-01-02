// THE SPACE-WEATHER ALERTS' COLORS, for every map: each alert has its own, and this is the one place that says which.
// The flat map and the 2-D globe (MapView) and the 3-D globe (Globe3D) both read them here.
//
//   a flare's blackout        pale yellow → orange → deep red, by the highest frequency it takes
//   a proton event's cap      violet, by its absorption
//   the aurora                green, then rose, crimson and deep crimson, by how strong the storm is NOW
//                             (on the 3-D globe its curtains mix them as the sky does: green below, violet or red above)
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
/** The aurora's curtains on the 3-D globe, from the foot up: `hem` (the lower border), `low` (the body) and `top`
 * (where the rays thin out). The sky's own mixture: green below with violet tops while it is calm, rose tops in a G2,
 * and from G3 the body in the storm's crimson over a green foot, the tops going as deep as the storm. */
const CURTAIN_INKS: readonly { hem: Ink; low: Ink; top: Ink }[] = [
  { hem: [150, 240, 185], low: [110, 225, 160], top: [120, 105, 225] },
  { hem: [150, 240, 185], low: [110, 225, 160], top: [120, 105, 225] },
  { hem: [150, 240, 185], low: [160, 215, 160], top: [235, 110, 150] },
  { hem: [140, 215, 165], low: [215, 70, 115], top: [196, 40, 100] },
  { hem: [130, 205, 160], low: [205, 45, 95], top: [150, 14, 64] },
  { hem: [130, 205, 160], low: [205, 45, 95], top: [150, 14, 64] },
]
export const auroraCurtainInks = (g: number) => CURTAIN_INKS[Math.max(0, Math.min(5, Math.floor(g) || 0))]
/** The same inks as the flat maps' light: on a light map (`pale`) the greens and the G2's rose are deeper, or the band is
 *  lost on its ground. The crimsons are deep as they are. */
export function auroraLightInks(g: number, pale: boolean): { hem: Ink; low: Ink; top: Ink } {
  const inks = auroraCurtainInks(g)
  if (!pale) return inks
  const deeper = (ink: Ink) => ink.map((v) => Math.round(v * 0.75)) as unknown as Ink
  return g >= 3 ? { ...inks, hem: deeper(inks.hem) } : { hem: deeper(inks.hem), low: deeper(inks.low), top: deeper(inks.top) }
}
/** Its edge line and the line's label: the crimsons are too dark to read on a dark map, so from G2 up the edge is
 * the rose, round an oval that says how strong the storm is. */
export const auroraEdgeInk = (g: number): Ink => auroraInk(Math.min(g, 2))
