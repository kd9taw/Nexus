// THE 3-D GLOBE'S SOFT LAYERS: the aurora, the band heat, a flare's blackout and the polar cap, each a picture laid over
// the ground instead of a crowd of points added up as light.
//
// WHY. The points were a fixed number of pixels wide and were ADDED (light on light), so their brightness was set by how
// many lay over each other: hundreds of spots on one point, or an oval seen from far out, summed to many times full
// white, and the bloom then spread that over half the globe. A picture has one value per place, so there is nothing to
// add up:
//   · each is blended OVER the ground (never added), by an opacity that stops at a cap;
//   · its color stays under INK_LIGHT in luminance, itself under the bloom's threshold (GLOBE_BLOOM_THRESHOLD).
// So a pixel is a mix of the ground and a color below the threshold: neither layer can turn white or make a halo.
import * as THREE from 'three'
import type { AuroraPoint } from '../types'

/** The most a layer covers the ground, and the most light its color may hold (luminance, 1 = white). */
export const HEAT_COVER = 0.38
export const AURORA_COVER = 0.5
/** A flare's and the polar cap's: they lie over a whole side of the Earth, so the map must read through them. */
export const WASH_COVER = 0.2
/** And the most light such a veil puts over the ground (luminance): yellow is as light as the map's lines and violet or
 *  red is not, so the lighter its color, the thinner it lies. */
export const WASH_LIGHT = 0.048
const INK_LIGHT = 0.7

type RGB = readonly [number, number, number]

/** A picture of the whole Earth: `w` × `h` cells from 180° W and 90° S, each red, green, blue, opacity. Linear light,
 *  the color already multiplied by the opacity, so the edges blend clean. */
export interface Field {
  w: number
  h: number
  px: Float32Array
}

const wrap = (i: number, n: number) => ((i % n) + n) % n

const lightOf = (r: number, g: number, b: number) => 0.2126 * r + 0.7152 * g + 0.0722 * b

/** `rgb` (linear), dimmed to INK_LIGHT where it holds more. */
function belowBloom([r, g, b]: RGB): RGB {
  const light = lightOf(r, g, b)
  const k = light > INK_LIGHT ? INK_LIGHT / light : 1
  return [r * k, g * k, b * k]
}

// ───────────────────────────── the aurora ─────────────────────────────

/** NOAA's grid as the station sends it: every 2° (crates/propagation live/aurora.rs `fetch_aurora`). */
const NODE_DEG = 2
/** Cells per node: the picture is four times as fine, a smooth curve through the nodes (a cubic B-spline). */
const FINER = 4
/** The chance (%) from which the aurora is drawn at its full opacity. */
const FULL_AT = 55

/** The four nodes round a cell and their B-spline weights, for the cell's place `t` (0 to 1) between the middle two. */
const spline = (t: number) => [(1 - t) ** 3 / 6, (3 * t ** 3 - 6 * t ** 2 + 4) / 6, (-3 * t ** 3 + 3 * t ** 2 + 3 * t + 1) / 6, t ** 3 / 6]

/** The aurora's opacity over the Earth: a smooth band where the points were dots. */
export function auroraField(points: readonly AuroraPoint[]): Field {
  const cols = 360 / NODE_DEG
  const rows = 180 / NODE_DEG + 1
  const at = new Float32Array(cols * rows)
  for (const p of points) {
    const i = wrap(Math.round((p.lon + 180) / NODE_DEG), cols)
    const j = Math.max(0, Math.min(rows - 1, Math.round((p.lat + 90) / NODE_DEG)))
    at[j * cols + i] = Math.max(at[j * cols + i], p.prob)
  }
  const w = cols * FINER
  const h = (rows - 1) * FINER
  const px = new Float32Array(w * h * 4)
  // A cell's center, in nodes: (cell + ½) / FINER, the same offsets for every node.
  const weights = Array.from({ length: FINER }, (_, k) => spline((k + 0.5) / FINER))
  for (let y = 0; y < h; y++) {
    const j = Math.floor(y / FINER)
    const wy = weights[y % FINER]
    for (let x = 0; x < w; x++) {
      const i = Math.floor(x / FINER)
      const wx = weights[x % FINER]
      let prob = 0
      for (let b = 0; b < 4; b++) {
        const row = Math.max(0, Math.min(rows - 1, j + b - 1)) * cols
        for (let a = 0; a < 4; a++) prob += wy[b] * wx[a] * at[row + wrap(i + a - 1, cols)]
      }
      px[(y * w + x) * 4 + 3] = AURORA_COVER * Math.min(1, prob / FULL_AT)
    }
  }
  return { w, h, px }
}

// ───────────────────────────── the band heat ─────────────────────────────

export interface HeatSpot {
  lat: number
  lng: number
  /** The band's color, linear. */
  rgb: RGB
  /** 0 to 1: how fresh, and whether the band is open. */
  weight: number
}

/** How far a spot's warmth reaches (degrees of arc). */
export const HEAT_REACH_DEG = 5
/** The camera's distance (the globe's radius is 100) from which the heat is at its full strength: closer, one spot's
 *  warmth covers more and more of the screen, and at full strength a busy country lit up as a whole. */
export const HEAT_SPREAD = 232
/** The activity (spots' weights added up at one place) that is as warm as it gets. */
const HEAT_FULL_AT = 100

/** The opacity for an amount of activity: a lone spot shows, a crowd shows more, and no crowd passes HEAT_COVER. */
const heatCover = (activity: number) => HEAT_COVER * Math.min(1, Math.log1p(activity) / Math.log1p(HEAT_FULL_AT)) ** 0.6

/** The band heat over the Earth: each spot warms the ground round it in its band's color, a busy place is denser, and
 *  where bands meet the color is their mean by activity. */
export const heatField = (spots: readonly HeatSpot[]): Field => softField(spots, HEAT_REACH_DEG, heatCover)

/** How far a sample of a flare's or a cap's grid reaches (degrees of arc): over the gaps of the coarsest, 4° by 5°. */
const WASH_REACH_DEG = 6
/** A flare's or the polar cap's shade over the Earth, from the samples of its grid: one even veil in their colors,
 *  however close they lie (at the pole they all meet), soft at its edge. */
export const washField = (samples: readonly Omit<HeatSpot, 'weight'>[]): Field =>
  softField(samples.map((s) => ({ ...s, weight: 1 })), WASH_REACH_DEG, (n, light) => Math.min(WASH_COVER, WASH_LIGHT / light) * Math.min(1, n))

/** Colored places spread over the Earth, 1° cells, each `deg` round: a cell's color is their mean by weight, its opacity
 *  what `coverOf` makes of the weights added up there and of that color's light. */
function softField(spots: readonly HeatSpot[], deg: number, coverOf: (sum: number, light: number) => number): Field {
  const w = 360
  const h = 180
  const px = new Float32Array(w * h * 4)
  for (const s of spots) {
    const [r, g, b] = belowBloom(s.rgb)
    const y0 = Math.floor(s.lat + 90)
    for (let y = Math.max(0, y0 - deg); y <= Math.min(h - 1, y0 + deg); y++) {
      const lat = y + 0.5 - 90
      // Meridians close up toward the poles: a cell is cos(latitude) of a degree wide.
      const wide = Math.max(0.02, Math.cos((lat * Math.PI) / 180))
      const reach = Math.min(w / 2 - 1, Math.ceil(deg / wide))
      const x0 = Math.floor(s.lng + 180)
      for (let x = x0 - reach; x <= x0 + reach; x++) {
        const d2 = ((x + 0.5 - 180 - s.lng) * wide) ** 2 + (lat - s.lat) ** 2
        const near = 1 - d2 / deg ** 2
        if (near <= 0) continue
        const k = s.weight * near * near
        const at = (y * w + wrap(x, w)) * 4
        px[at] += r * k
        px[at + 1] += g * k
        px[at + 2] += b * k
        px[at + 3] += k
      }
    }
  }
  for (let at = 0; at < px.length; at += 4) {
    const activity = px[at + 3]
    if (activity <= 0) continue
    const cover = coverOf(activity, lightOf(px[at], px[at + 1], px[at + 2]) / activity)
    for (let c = 0; c < 3; c++) px[at + c] *= cover / activity
    px[at + 3] = cover
  }
  return { w, h, px }
}

// ───────────────────────────── on the globe ─────────────────────────────

const VERTEX = `
varying vec2 at;
varying vec3 up;
varying vec3 eye;
void main() {
  at = uv;
  vec4 p = modelViewMatrix * vec4(position, 1.0);
  up = normalMatrix * normal;
  eye = -p.xyz;
  gl_Position = projectionMatrix * p;
}`
/** `ink`: the layer's one color, over what the picture holds (the aurora's holds only its opacity). At the globe's rim,
 *  where the shell is seen edge-on and would end in a hard line, the layer fades out. `spread`: a layer that covers more
 *  of the screen the closer the camera comes gets dimmer from this distance in, down to about a third (0: never). */
const FRAGMENT = `
uniform sampler2D field;
uniform vec3 ink;
uniform float strength;
uniform float spread;
varying vec2 at;
varying vec3 up;
varying vec3 eye;
void main() {
  vec4 c = texture2D(field, at);
  c.rgb += ink * c.a;
  float rim = smoothstep(0.0, 0.3, dot(normalize(up), normalize(eye)));
  float near = spread > 0.0 ? clamp(length(eye) / spread, 0.34, 1.0) : 1.0;
  gl_FragColor = c * strength * rim * near;
}`
/** How much of its picture the aurora's glow on the ground shows: it lies under the curtains (features/globeLight),
 *  which carry the light. */
const AURORA_GLOW = 0.5

export type FieldMesh = THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>

/** A layer on a shell `alt` globe radii above the ground (three-globe's sphere is 100 across its radius, and faces its
 *  prime meridian along +z, hence the quarter turn). Drawn before every other see-through thing, so the coast, the
 *  borders, the states and the dots stand on it; it never writes depth. */
export function fieldMesh(name: string, alt: number, order: number, spread = 0): FieldMesh {
  const mat = new THREE.ShaderMaterial({
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    uniforms: { field: { value: null }, ink: { value: new THREE.Color(0, 0, 0) }, strength: { value: 1 }, spread: { value: spread } },
    transparent: true,
    premultipliedAlpha: true,
    depthWrite: false,
  })
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(100 * (1 + alt), 180, 90), mat)
  mesh.rotation.y = -Math.PI / 2
  mesh.renderOrder = order
  mesh.name = `field:${name}`
  return mesh
}

/** Lay `field` on the shell. Half floats: every WebGL 2 smooths them, and a dim edge shows no steps. */
export function setField(mesh: FieldMesh, field: Field): void {
  const u = mesh.material.uniforms.field
  ;(u.value as THREE.DataTexture | null)?.dispose()
  const tex = new THREE.DataTexture(Uint16Array.from(field.px, THREE.DataUtils.toHalfFloat), field.w, field.h, THREE.RGBAFormat, THREE.HalfFloatType)
  tex.wrapS = THREE.RepeatWrapping
  tex.minFilter = tex.magFilter = THREE.LinearFilter
  tex.needsUpdate = true
  u.value = tex
}

/** The aurora's glow on the ground, in the storm's color. */
export function setAurora(mesh: FieldMesh, ink: THREE.Color): void {
  const u = mesh.material.uniforms
  u.ink.value.setRGB(...belowBloom([ink.r, ink.g, ink.b]))
  u.strength.value = AURORA_GLOW
}
