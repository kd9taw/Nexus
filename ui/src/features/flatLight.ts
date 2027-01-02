// THE AURORA AND THE POLAR CAP AS LIGHT ON THE FLAT MAPS: a band that follows NOAA's chance and a veil that follows the
// absorption, where each was a crowd of dots on the grid. Both are a picture of the Earth (earthFields.ts, the 3-D globe's
// own), one value per place, so nothing adds up where points crowd: a place never goes past its ink or its strength.
//
// The World map lays the picture itself. The round maps and the street map work out theirs from it, a value every few
// pixels, and the canvas smooths between them.
import type { GeoProjection } from 'd3-geo'
import { auroraLightInks, capInk, type Ink } from '../alertColors'
import type { Projection } from '../mapGeo'
import { AURORA_COVER, auroraField, softField, type Field } from './earthFields'
import type { AuroraPoint } from '../types'

/** How strongly the aurora is laid where its chance is full: a light map takes more to show it. */
export const AURORA_LIGHT = { dark: 0.75, pale: 0.82 }
/** And the polar cap at 10 dB and more: the map still reads through it. */
export const CAP_LIGHT = 0.5
/** How far a point of the cap's grid (2° by 4°) reaches, in degrees of arc: over the grid's own gaps and no further. */
const CAP_REACH_DEG = 3

const clamp = (v: number) => Math.max(0, Math.min(1, v))

/** `f` colored in place: each cell's `look` from the cell's own values, multiplied by its opacity. */
function colored(f: Field, look: (px: Float32Array, k: number) => { ink: readonly number[]; a: number }): Field {
  for (let k = 0; k < f.px.length; k += 4) {
    if (f.px[k + 3] <= 0) continue
    const { ink, a } = look(f.px, k)
    for (let c = 0; c < 3; c++) f.px[k + c] = (ink[c] / 255) * a
    f.px[k + 3] = a
  }
  return f
}

const toward = (a: readonly number[], b: readonly number[], t: number) => a.map((v, c) => v + (b[c] - v) * t)

/** The aurora's light in a storm of level `g`, in the colors of the globe's curtains: the body, from G3 over their green
 *  foot where the chance is small, and toward their tops where it is full. */
export function auroraLight(points: readonly AuroraPoint[], g: number, pale: boolean): Field {
  const { hem, low, top } = auroraLightInks(g, pale)
  const foot: Ink = g >= 3 ? hem : low
  const most = pale ? AURORA_LIGHT.pale : AURORA_LIGHT.dark
  return colored(auroraField(points), (px, k) => {
    const chance = clamp(px[k + 3] / AURORA_COVER)
    const ink = chance < 0.5 ? toward(foot, low, clamp((chance - 0.15) / 0.35)) : toward(low, top, 0.45 * clamp((chance - 0.5) / 0.5))
    return { ink, a: most * chance ** 0.8 }
  })
}

/** The polar cap's light, by the absorption at each place. */
export function capLight(points: readonly { lat: number; lon: number; db30: number }[]): Field {
  // The share of 10 dB is carried as a color, so that a cell has the mean of the points that reach it.
  const spread = softField(points.map((p) => ({ lat: p.lat, lng: p.lon, rgb: [clamp(p.db30 / 10), 0, 0] as const, weight: 1 })), CAP_REACH_DEG, (n) => Math.min(1, n))
  return colored(spread, (px, k) => {
    const share = px[k] / px[k + 3]
    return { ink: capInk(share * 10), a: CAP_LIGHT * (0.25 + 0.75 * share) * px[k + 3] }
  })
}

/** What a canvas takes: `w` × `h` pixels from the top left, each red, green, blue, opacity (0 to 255). */
export interface LightPicture {
  w: number
  h: number
  px: Uint8ClampedArray
}

function put(px: Uint8ClampedArray, k: number, r: number, g: number, b: number, a: number): void {
  if (a <= 0) return
  px[k] = (r / a) * 255
  px[k + 1] = (g / a) * 255
  px[k + 2] = (b / a) * 255
  px[k + 3] = a * 255
}

/** The picture as the World map lays it: the whole Earth, north at the top. */
export function lightOnFlat(f: Field): LightPicture {
  const px = new Uint8ClampedArray(f.px.length)
  for (let y = 0; y < f.h; y++)
    for (let x = 0; x < f.w; x++) {
      const k = (y * f.w + x) * 4
      put(px, ((f.h - 1 - y) * f.w + x) * 4, f.px[k], f.px[k + 1], f.px[k + 2], f.px[k + 3])
    }
  return { w: f.w, h: f.h, px }
}

/** How many values a map's picture has at most, about: on a big screen they stand further apart. */
const VALUES = 25_000

/** The picture as a map that is not the World shows it, a value every `step` pixels (`worked`: how many were worked out).
 *  The round maps' rim goes on a little past their edge, so that the smoothing does not darken it: clip it there. */
export function lightOnRound(f: Field, proj: GeoProjection, kind: Projection, width: number, height: number): LightPicture & { step: number; worked: number } {
  const perDeg = (proj.scale() * Math.PI) / 180
  const [cx, cy] = proj.translate()
  const rim = kind === 'globe' ? proj.scale() : kind === 'aeqd' ? proj.scale() * Math.PI : Infinity
  const seen = Math.min(width * height, Math.PI * rim * rim)
  const step = Math.max(2, perDeg / 2, Math.sqrt(seen / VALUES))
  const w = Math.ceil(width / step)
  const h = Math.ceil(height / step)
  const px = new Uint8ClampedArray(w * h * 4)
  let worked = 0
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let dx = (x + 0.5) * step - cx
      let dy = (y + 0.5) * step - cy
      const d = Math.hypot(dx, dy)
      if (d > rim + 1.5 * step) continue
      if (d > rim * 0.999) {
        dx *= (rim * 0.999) / d
        dy *= (rim * 0.999) / d
      }
      const ll = proj.invert!([cx + dx, cy + dy])
      if (!ll) continue
      worked++
      // The four cells round the place, by how near each is.
      const u = ((ll[0] + 180) / 360) * f.w - 0.5
      const v = Math.max(0, Math.min(f.h - 1.001, ((ll[1] + 90) / 180) * f.h - 0.5))
      const i = Math.floor(u)
      const j = Math.floor(v)
      const at = (row: number, col: number) => (row * f.w + ((col % f.w) + f.w) % f.w) * 4
      const [a, b, c, e] = [at(j, i), at(j, i + 1), at(j + 1, i), at(j + 1, i + 1)]
      const [s, t] = [u - i, v - j]
      const mix = (n: number) => (f.px[a + n] * (1 - s) + f.px[b + n] * s) * (1 - t) + (f.px[c + n] * (1 - s) + f.px[e + n] * s) * t
      const o = mix(3)
      if (o > 0) put(px, (y * w + x) * 4, mix(0), mix(1), mix(2), o)
    }
  return { w, h, px, step, worked }
}
