// THE 3-D GLOBE'S LIGHT: the aurora as curtains standing on its oval, and the stations heard as pools of light on the
// ground. The Earth is dark and radio is light: nothing here is a mark, everything is light where something was heard.
//
// THE THREE PROMISES every piece keeps:
//   · NEVER WHITE. Each is blended OVER what is behind it (never added), by an opacity that stops at a cap, in a color
//     whose light stays under INK_LIGHT, itself under the bloom's threshold. However many lie over each other, a pixel
//     goes toward that color and no further.
//   · NO LIGHT WITHOUT DATA. A curtain stands only where NOAA's grid has a chance, as bright as the chance; a pool lies
//     only on a grid square with a station in it.
//   · STILL WHEN ASKED. All motion reads one clock (`lightSeconds`), and a globe that must not move does not advance it.
import * as THREE from 'three'
import type { AuroraPoint } from '../types'

/** The most light a color here may hold (luminance, 1 = white): under the bloom's threshold. */
export const INK_LIGHT = 0.7
type RGB = readonly [number, number, number]

const dimmed = ([r, g, b]: RGB): RGB => {
  const light = 0.2126 * r + 0.7152 * g + 0.0722 * b
  const k = light > INK_LIGHT ? INK_LIGHT / light : 1
  return [r * k, g * k, b * k]
}

let clock = () => performance.now() / 1000
/** The clock all the light moves by, in seconds. A probe sets its own, to draw a given moment. */
export const setLightClock = (f: () => number) => {
  clock = f
}
/** How often a second the light may move: on a graphics card that keeps up, and on a computer that draws in software or
 *  nearly so slowly, where three a second already held typing up more than the old globe did. It starts at the slow one
 *  and goes faster once the card has shown that it can: the globe's opening is busy enough, and a card that cannot say
 *  is never pressed. */
export const AMBIENT_RATES = [6, 1] as const
/** The most of the time the light's own frames may take. */
export const AMBIENT_SHARE = 0.2
/** How many of the last frames the rate goes by. */
export const AMBIENT_FRAMES = 5
/** While the light is still because the frames are too slow: how often (ms) one is drawn to see whether they still are. */
export const AMBIENT_RETRY_MS = 10_000
/** The rate to go on at, from what the last frames took (ms, oldest first): the fastest at which their middle one fits
 *  in AMBIENT_SHARE, 0 (still light) when none does. The middle one, so a stall or a hidden window in one frame counts
 *  for nothing; only what the card needs now, so the rate comes back up as it went down. */
export function ambientRate(took: readonly number[]): number {
  if (took.length < 3) return AMBIENT_RATES[AMBIENT_RATES.length - 1]
  const frameMs = [...took].sort((a, b) => a - b)[took.length >> 1]
  return AMBIENT_RATES.find((r) => frameMs * r <= AMBIENT_SHARE * 1000) ?? 0
}
/** Say `done` when the graphics card has finished everything drawn so far. A fence, asked now and then: the calls that
 *  draw return long before the card is done, `finish` returns at once in Chrome, and reading a pixel back would hold the
 *  page up. The answer calls it off; undefined: this card cannot say. */
export function whenDrawn(gl: WebGL2RenderingContext, done: () => void): (() => void) | undefined {
  const fence = gl.fenceSync?.(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)
  if (!fence) return undefined
  gl.flush()
  const until = performance.now() + 2000
  const ask = () => {
    if (gl.getSyncParameter(fence, gl.SYNC_STATUS) !== gl.SIGNALED && performance.now() < until) id = window.setTimeout(ask, 8)
    else {
      gl.deleteSync(fence)
      done()
    }
  }
  let id = window.setTimeout(ask, 4)
  return () => {
    window.clearTimeout(id)
    gl.deleteSync(fence)
  }
}
/** The seconds after which the light's clock starts again at 0: ten hours. What drifts by the clock comes round a whole
 *  number of times in them, so nothing jumps then. */
export const LIGHT_RUN = 36_000
/** Kept small, so a shader's sine and noise stay smooth. */
export const lightSeconds = () => clock() % LIGHT_RUN
/** The seconds from one moment of that clock to a later one, also when it started again between them. */
export const lightSince = (from: number, now: number) => (now - from + LIGHT_RUN) % LIGHT_RUN

// three-globe's own placing (its sphere's radius is 100): x = r cos(lat) sin(lon), y = r sin(lat), z = r cos(lat) cos(lon).
const PLACE = `
vec3 place(float lat, float lon, float r) {
  float la = radians(lat), lo = radians(lon);
  return r * vec3(cos(la) * sin(lo), sin(la), cos(la) * cos(lo));
}`
// A smooth random wave along x that repeats after `period` whole steps, so it meets itself at the dateline.
const WAVE = `
float hash(float n) { return fract(sin(n * 127.1) * 43758.5453); }
float wave(float x, float period) {
  float i = floor(x), f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(hash(mod(i, period)), hash(mod(i + 1.0, period)), f);
}`

// ───────────────────────────── the aurora's curtains ─────────────────────────────

/** NOAA's grid as the station sends it: every 2° (crates/propagation live/aurora.rs `fetch_aurora`). */
const NODE_DEG = 2
const COLS = 360 / NODE_DEG
/** The chance (%) from which a curtain is at its full light. */
const FULL_AT = 30
/** Where across the oval's width the curtains stand: shares of the chance, counted from the equator's side. */
const SHEETS = [0.22, 0.5, 0.78] as const
/** Each curtain's share of the light: the middle one is the brightest. */
const SHEET_LIGHT = [0.75, 1, 0.6] as const
/** Steps round the Earth a curtain is built in. */
const STEPS = 720
/** How high the tallest rays reach by storm level (calm to G5), in globe radii: taller than the sky's own, to be seen
 *  from a globe's distance, and taller the stronger the storm. */
export const CURTAIN_TALL = [0.09, 0.1, 0.12, 0.14, 0.16, 0.16] as const
/** The curtain's foot above the ground, in globe radii (about 100 km). */
export const CURTAIN_FOOT = 0.014

export interface CurtainLine {
  /** Per 2° of longitude from 180° W: where the curtain stands (latitude), and how bright (0 to 1; 0 = no data here). */
  lat: Float32Array
  glow: Float32Array
}

const around = (i: number) => ((i % COLS) + COLS) % COLS

/** The curtains of both ovals: for each hemisphere and each of SHEETS, a line round the pole through NOAA's own
 *  chances. A longitude where NOAA has no chance has no light. */
export function curtainLines(points: readonly AuroraPoint[]): CurtainLine[] {
  const out: CurtainLine[] = []
  for (const side of [1, -1]) {
    const cols: { lat: number; prob: number }[][] = Array.from({ length: COLS }, () => [])
    for (const p of points) {
      if (Math.sign(p.lat) !== side || !(p.prob > 0)) continue
      cols[around(Math.round((p.lon + 180) / NODE_DEG))].push({ lat: Math.abs(p.lat), prob: p.prob })
    }
    for (const c of cols) c.sort((a, b) => a.lat - b.lat)
    SHEETS.forEach((share, s) => {
      const lat = new Float32Array(COLS).fill(NaN)
      const glow = new Float32Array(COLS)
      cols.forEach((c, i) => {
        if (c.length === 0) return
        const all = c.reduce((sum, p) => sum + p.prob, 0)
        let run = 0
        let k = 0
        while (k < c.length - 1 && run + c[k].prob < share * all) run += c[k++].prob
        // Between this node and the next, by how far into this node's chance the share falls.
        const into = Math.max(0, Math.min(1, (share * all - run) / c[k].prob))
        lat[i] = c[k].lat + (into - 0.5) * NODE_DEG
        glow[i] = Math.min(1, c[k].prob / FULL_AT) ** 0.8 * SHEET_LIGHT[s]
      })
      if (!glow.some((g) => g > 0)) return
      // A longitude without data takes its nearest neighbor's latitude (its light stays 0), so the line has no jumps.
      for (let i = 0; i < COLS; i++) {
        if (!Number.isNaN(lat[i])) continue
        for (let d = 1; d < COLS; d++) {
          const near = [lat[around(i - d)], lat[around(i + d)]].find((v, n) => !Number.isNaN(v) && glow[around(n ? i + d : i - d)] > 0)
          if (near !== undefined) {
            lat[i] = near
            break
          }
        }
      }
      // Smoothed round the pole; the light only where its own longitude has data.
      const mean = (a: Float32Array, i: number) => (a[around(i - 2)] + 2 * a[around(i - 1)] + 3 * a[i] + 2 * a[around(i + 1)] + a[around(i + 2)]) / 9
      const lat2 = lat.map((_, i) => mean(lat, i) * side)
      const glow2 = glow.map((g, i) => (g > 0 ? mean(glow, i) : 0))
      out.push({ lat: lat2, glow: glow2 })
    })
  }
  return out
}

/** The curtains' clock runs this much faster: at the clock's own pace a curtain's rays moved a pixel in ten seconds. */
const CURTAIN_PACE = 3
/** How fast a wave drifts that repeats after `period` steps: `turns` times round in one run of the clock. */
const drift = (turns: number, period: number) => ((turns * period) / (LIGHT_RUN * CURTAIN_PACE)).toFixed(9)

const CURTAIN_VERTEX = `
uniform float time;
uniform float tall;
attribute float glow;
attribute float seed;
varying float vUp;
varying float vGlow;
varying float vAlong;
varying float vSeed;
${WAVE}
${PLACE}
void main() {
  float lon = position.x, lat = position.y;
  vUp = position.z; vGlow = glow; vAlong = lon; vSeed = seed;
  // The folds: the curtain wanders slowly across its line, a long swell and a shorter one.
  float fold = (wave(lon * 0.1 + seed * 7.0 + time * ${drift(33, 36)}, 36.0) - 0.5) * 2.6
             + (wave(lon * 0.4 + seed * 3.0 - time * ${drift(14, 144)}, 144.0) - 0.5) * 1.1;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(place(lat + fold, lon, 100.0 * (1.0 + ${CURTAIN_FOOT} + vUp * tall)), 1.0);
}`
/** `hem`, `low`, `top`: the curtain's colors from its foot up. The rays are waves along the curtain: a slow one says
 *  how high the light reaches there, finer ones stripe it; the finest is left out where it would be finer than a pixel. */
const CURTAIN_FRAGMENT = `
uniform float time;
uniform float strength;
uniform vec3 hem;
uniform vec3 low;
uniform vec3 top;
varying float vUp;
varying float vGlow;
varying float vAlong;
varying float vSeed;
${WAVE}
void main() {
  float slow = wave(vAlong * 0.15 + time * ${drift(20, 54)} + vSeed * 2.0, 54.0);
  // Arcs, not rings: along its line a curtain comes and goes, and the places drift.
  float arc = smoothstep(0.22, 0.62, wave(vAlong * 0.075 - time * ${drift(24, 27)} + vSeed * 9.0, 27.0));
  float mid = wave(vAlong * 0.6 - time * ${drift(12, 216)} + vSeed * 5.0, 216.0);
  float mid2 = wave(vAlong * 1.3 + time * ${drift(7, 468)} + vSeed * 13.0, 468.0);
  float fineAt = vAlong * 2.5 + time * ${drift(6, 900)} + vSeed * 11.0;
  float fine = mix(wave(fineAt, 900.0), 0.5, clamp(fwidth(fineAt) * 1.6, 0.0, 1.0));
  float reach = 0.1 + 0.9 * pow(mid * mid2, 0.6) * (0.4 + 0.6 * slow);
  float h = vUp / reach;
  // A soft lower border, then the light thins upward.
  float body = smoothstep(0.0, 0.07, vUp) * exp(-2.4 * h) * (1.0 - smoothstep(0.85, 1.0, vUp));
  float a = min(vGlow * (0.2 + 0.8 * arc) * body * (0.5 + 0.5 * fine) * (0.6 + 0.4 * slow) * strength, 0.7);
  vec3 c = mix(hem, low, smoothstep(0.0, 0.22, h));
  c = mix(c, top, smoothstep(0.2, 0.95, h));
  gl_FragColor = vec4(c * a, a);
}`

export type LightMesh = THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>

const lightMaterial = (vertexShader: string, fragmentShader: string, uniforms: Record<string, THREE.IUniform>) =>
  new THREE.ShaderMaterial({ vertexShader, fragmentShader, uniforms, transparent: true, premultipliedAlpha: true, depthWrite: false, side: THREE.DoubleSide })

/** The curtains' mesh, empty until `setCurtains`. One draw, a few thousand triangles. */
export function curtainMesh(): LightMesh {
  const mat = lightMaterial(CURTAIN_VERTEX, CURTAIN_FRAGMENT, {
    time: { value: 0 },
    tall: { value: 0.05 },
    strength: { value: 1.5 },
    hem: { value: new THREE.Color() },
    low: { value: new THREE.Color() },
    top: { value: new THREE.Color() },
  })
  const mesh = new THREE.Mesh(new THREE.BufferGeometry(), mat)
  // Its points are placed by the shader: three.js cannot know where it is.
  mesh.frustumCulled = false
  mesh.renderOrder = 3
  mesh.name = 'light:curtains'
  return mesh
}

/** Build the curtains from NOAA's grid. */
export function setCurtains(mesh: LightMesh, points: readonly AuroraPoint[]): void {
  const lines = curtainLines(points)
  const n = lines.length * (STEPS + 1) * 2
  const pos = new Float32Array(n * 3)
  const glow = new Float32Array(n)
  const seed = new Float32Array(n)
  const index: number[] = []
  let v = 0
  lines.forEach((line, l) => {
    for (let i = 0; i <= STEPS; i++) {
      const at = (i / STEPS) * COLS
      const a = around(Math.floor(at))
      const b = around(a + 1)
      const t = at - Math.floor(at)
      for (const up of [0, 1]) {
        pos.set([-180 + (i / STEPS) * 360, line.lat[a] + (line.lat[b] - line.lat[a]) * t, up], v * 3)
        glow[v] = line.glow[a] + (line.glow[b] - line.glow[a]) * t
        seed[v] = l + 1
        if (i < STEPS && up === 0) index.push(v, v + 1, v + 2, v + 1, v + 3, v + 2)
        v++
      }
    }
  })
  mesh.geometry.dispose()
  const geom = new THREE.BufferGeometry()
  geom.setAttribute('position', new THREE.BufferAttribute(pos, 3))
  geom.setAttribute('glow', new THREE.BufferAttribute(glow, 1))
  geom.setAttribute('seed', new THREE.BufferAttribute(seed, 1))
  geom.setIndex(index)
  mesh.geometry = geom
}

export interface CurtainLook {
  hem: RGB
  low: RGB
  top: RGB
  /** How high the tallest rays reach, in globe radii. */
  tall: number
}

/** The curtains' colors (linear) and height, and the moment of their motion. */
export function lookCurtains(mesh: LightMesh, look: CurtainLook, seconds: number): void {
  const u = mesh.material.uniforms
  u.hem.value.setRGB(...dimmed(look.hem))
  u.low.value.setRGB(...dimmed(look.low))
  u.top.value.setRGB(...dimmed(look.top))
  u.tall.value = look.tall
  u.time.value = seconds * CURTAIN_PACE
}

// ───────────────────────────── the stations' light ─────────────────────────────

export interface Pool {
  lat: number
  lng: number
  /** Linear color. */
  rgb: RGB
  /** 0 to 1. */
  power: number
  /** Its reach, in degrees of arc. */
  reach: number
}

const POOL_VERTEX = `
uniform float time;
attribute vec3 tint;
attribute vec3 shape;
attribute vec2 corner;
varying vec3 vTint;
varying vec2 vAt;
varying float vPower;
varying vec3 vUp;
varying vec3 vEye;
${PLACE}
void main() {
  vec3 c = place(position.x, position.y, 1.0);
  vec3 east = normalize(cross(vec3(0.0, 1.0, 0.0), c)), north = cross(c, east);
  vTint = tint; vAt = corner;
  // Each breathes by itself, slowly and slightly: a breath in 14 seconds.
  vPower = shape.x * (0.86 + 0.14 * sin(time * ${((2578 * 2 * Math.PI) / LIGHT_RUN).toFixed(9)} + shape.z * 6.2832));
  vec3 p = normalize(c + (east * corner.x + north * corner.y) * tan(radians(shape.y))) * 100.0 * (1.0 + position.z);
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  vUp = normalMatrix * c; vEye = -mv.xyz;
  gl_Position = projectionMatrix * mv;
}`
const POOL_FRAGMENT = `
varying vec3 vTint;
varying vec2 vAt;
varying float vPower;
varying vec3 vUp;
varying vec3 vEye;
void main() {
  float d = dot(vAt, vAt);
  // Soft from the middle out, with no heart to read as a dot; nothing at the square's own edge.
  float a = exp(-d * 3.4) * (1.0 - smoothstep(0.6, 1.0, d));
  float rim = smoothstep(0.0, 0.25, dot(normalize(vUp), normalize(vEye)));
  // Closer than the usual view a pool covers more of the screen, so it dims: the map under a crowd stays readable.
  float near = clamp(length(vEye) / 160.0, 0.5, 1.0);
  a = min(a * vPower * rim * near * near, 0.8);
  gl_FragColor = vec4(vTint * a, a);
}`

/** A layer of pools of light on the ground, `alt` globe radii up. Empty until `setPools`. */
export function poolMesh(name: string, alt: number, order: number): LightMesh {
  const mesh = new THREE.Mesh(new THREE.BufferGeometry(), lightMaterial(POOL_VERTEX, POOL_FRAGMENT, { time: { value: 0 } }))
  mesh.frustumCulled = false
  // Over the soft fields (-1) and under the coast, the borders and every other line (0): the map reads through a crowd.
  mesh.renderOrder = -0.5 + order * 0.1
  mesh.name = `light:${name}`
  mesh.userData.alt = alt
  return mesh
}

const CORNERS = [-1, -1, 1, -1, 1, 1, -1, 1]

/** Lay `pools` on the ground: four corners each, placed and shaded by the shader. */
export function setPools(mesh: LightMesh, pools: readonly Pool[]): void {
  const n = pools.length * 4
  const pos = new Float32Array(n * 3)
  const tint = new Float32Array(n * 3)
  const shape = new Float32Array(n * 3)
  const corner = new Float32Array(n * 2)
  const index: number[] = []
  pools.forEach((p, k) => {
    const [r, g, b] = dimmed(p.rgb)
    // The same for a place every time, so a pool does not change its breath when the roster does.
    const phase = Math.abs(Math.sin(p.lat * 12.9898 + p.lng * 78.233) * 43758.5453) % 1
    for (let c = 0; c < 4; c++) {
      const v = k * 4 + c
      pos.set([p.lat, p.lng, mesh.userData.alt as number], v * 3)
      tint.set([r, g, b], v * 3)
      shape.set([p.power, p.reach, phase], v * 3)
      corner.set([CORNERS[c * 2], CORNERS[c * 2 + 1]], v * 2)
    }
    index.push(k * 4, k * 4 + 1, k * 4 + 2, k * 4, k * 4 + 2, k * 4 + 3)
  })
  mesh.geometry.dispose()
  const geom = new THREE.BufferGeometry()
  geom.setAttribute('position', new THREE.BufferAttribute(pos, 3))
  geom.setAttribute('tint', new THREE.BufferAttribute(tint, 3))
  geom.setAttribute('shape', new THREE.BufferAttribute(shape, 3))
  geom.setAttribute('corner', new THREE.BufferAttribute(corner, 2))
  geom.setIndex(index)
  mesh.geometry = geom
}
