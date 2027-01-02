// THE 3-D GLOBE'S SIGNAL LINES: who hears me and who I hear, as fine lines of light from my station.
//
// One family with the aurora's curtains and the stations' pools (features/globeLight), and their three promises hold
// here too: blended OVER what is behind (a fan of forty goes toward its color, never toward white), in a color under
// the bloom's threshold; a line only where `features/mapPaths` gives one; and still when asked.
//
// WHAT A LINE IS. Whole and readable at every moment: never a dash, never a gap. Fine where it leaves my station, so
// a full fan is no knot there, and fine where it lands. Along it, at most, one slow soft swell of light that says which
// way the signal goes: out from me on a line to a station that hears me, toward me on a line to one I hear. Each line
// has its own pace and its own place in it (from where it ends, so a line keeps its rhythm when the roster changes):
// no two are in step. A line that comes fades in, one that goes fades out.
//
// ONE MESH, ONE SHADER, ONE DRAW for all of them, whatever the roster does: a change of lines is new numbers in the
// same buffers' place, never a new material, so nothing is compiled after the first frame.
import * as THREE from 'three'
import { INK_LIGHT, LIGHT_RUN, lightSeconds, lightSince } from './globeLight'

type RGB = readonly [number, number, number]

export interface SignalLine {
  /** The far station. */
  lat: number
  lng: number
  /** Linear color. */
  rgb: RGB
  /** True: the signal goes out from me (they hear me). False: it comes to me (I hear them). */
  out: boolean
  /** 0 to 1: a fresh report at full strength, an older one less (mapPaths' own fade). */
  strength: number
}

/**
 * THE LOOK. A fine arc just off the ground, and along it one slow swell of light.
 *   · `rise`, `riseMost`: the arc's height at its middle, in globe radii for each radian of its length, and the most:
 *     under the atmosphere's glow (0.18), so no line loops out into space, and over everything that lies on the
 *     ground (the path to the station worked, the beam, the gray line, the range rings), so it is none of them.
 *   · `px`, `swellPx`: its width in CSS pixels, and how much wider under the swell. `rest`, `swell`: its opacity at
 *     rest and under the swell. Each is two numbers: with a few lines on the globe, and on a busy band. A few lines
 *     are each a clear line; thirty out and thirty in, most of them toward one continent, are finer and lighter, so
 *     that the bundle stays lines and is no band of color.
 *   · `few`, `busy`: the counts of lines between which the look goes from the first numbers to the second, evenly, so
 *     that one line more or less is a step no eye finds. A quiet band (a handful of decodes in the last slots, a few
 *     reports) is under a dozen lines; an ordinary evening on a digital band fills the thirty lines in by itself and
 *     has forty to sixty.
 *   · `reach`: the swell's half length, as a share of the line. `pace`: the seconds a swell takes along one line,
 *     shortest and longest; each line has its own between them, a whole number of times in one run of the light's clock.
 *   · `near`: the degrees from my station over which a line comes up to its strength (a short line: under half its
 *     length), so a full fan is no knot there.
 */
export const LINE_LOOK = { rise: 0.07, riseMost: 0.12, px: [1, 0.75], swellPx: [0.8, 0.5], rest: [0.36, 0.18], swell: [0.85, 0.43], few: 12, busy: 40, reach: 0.1, pace: [14, 22], near: 9 } as const
/** How busy the globe is with `count` lines on it: 0 up to `few`, 1 from `busy` on. */
export const crowded = (count: number): number => Math.min(1, Math.max(0, (count - LINE_LOOK.few) / (LINE_LOOK.busy - LINE_LOOK.few)))
/** The most a line's opacity is, whatever lies on it. */
export const LINE_CAP = 0.9
/** Seconds a line takes to come or go. */
export const LINE_FADE = 1.2
/** Seconds the look takes from one count's to another's, so that a roster that swings makes no flicker. */
export const LINE_EASE = 2
/** The lowest a line runs, in globe radii: over the pools, the path line and the beam. */
const FOOT = 0.007
/** Pieces a line is drawn in. */
const PIECES = 48

const VERTEX = `
uniform vec2 view;
uniform float ratio;
uniform vec2 px;
uniform vec2 swellPx;
uniform float now;
attribute vec3 along;   // tangent, in the globe's space
attribute vec4 at;      // share of the way from me, side (-1 or 1), degrees from me, the line's degrees
attribute vec4 tint;    // color, strength
attribute vec4 life;    // place in its pace, seconds of its pace, 1 out or -1 in, unused
attribute vec2 when;    // came, went (the light's clock; under 0: long ago, never)
varying vec4 vTint;
varying vec4 vAt;
varying vec4 vLife;
varying float vSide;
varying float vHalf;
varying float vShown;
float since(float t) { return now < t ? now - t + ${LIGHT_RUN.toFixed(1)} : now - t; }
void main() {
  vTint = tint; vAt = at; vLife = life;
  float came = when.x < 0.0 ? 1.0 : smoothstep(0.0, ${LINE_FADE.toFixed(2)}, since(when.x));
  float went = when.y < 0.0 ? 1.0 : 1.0 - smoothstep(0.0, ${LINE_FADE.toFixed(2)}, since(when.y));
  vShown = came * went;
  vec4 a = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  vec4 b = projectionMatrix * modelViewMatrix * vec4(position + along, 1.0);
  vec2 d = (b.xy / b.w - a.xy / a.w) * view;
  d = length(d) > 1e-5 ? normalize(d) : vec2(1.0, 0.0);
  // Half the widest the line gets, and a pixel to go soft in.
  vHalf = (px.x + swellPx.x) * ratio * 0.5 + 1.0;
  vSide = at.y;
  a.xy += vec2(-d.y, d.x) * at.y * vHalf / view * 2.0 * a.w;
  gl_Position = a;
}`
const FRAGMENT = `
uniform float ratio;
uniform vec2 px;
uniform vec2 swellPx;
uniform float time;
uniform vec2 rest;
uniform vec2 swell;
uniform float reach;
uniform float near;
uniform float crowd;
varying vec4 vTint;
varying vec4 vAt;
varying vec4 vLife;
varying float vSide;
varying float vHalf;
varying float vShown;
void main() {
  float u = vAt.x, deg = vAt.z, len = vAt.w;
  // Fine at my station (a fan is no knot there) and soft where it lands.
  float ends = pow(smoothstep(0.2, min(near, 0.45 * len), deg), 1.2) * (1.0 - smoothstep(len - min(1.2, 0.15 * len), len, deg));
  // The swell: the way the signal goes, from before the line's start to past its end, then a rest.
  float way = vLife.z > 0.0 ? u : 1.0 - u;
  float head = fract(time / vLife.y + vLife.x) * (1.6 + 4.0 * reach) - 2.0 * reach;
  float lift = exp(-pow((way - head) / reach, 2.0));
  // The look for this many lines: between a few lines' and a busy band's.
  float half_ = (mix(px.x, px.y, crowd) + mix(swellPx.x, swellPx.y, crowd) * lift) * ratio * 0.5;
  float across = 1.0 - smoothstep(half_ - 0.5, half_ + 0.5, abs(vSide) * vHalf);
  float a = min(mix(mix(rest.x, rest.y, crowd), mix(swell.x, swell.y, crowd), lift) * vTint.a * ends * across * vShown, ${LINE_CAP.toFixed(2)});
  gl_FragColor = vec4(vTint.rgb * a, a);
}`

export type LineMesh = THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>

const dimmed = ([r, g, b]: RGB): RGB => {
  const light = 0.2126 * r + 0.7152 * g + 0.0722 * b
  const k = light > INK_LIGHT ? INK_LIGHT / light : 1
  return [r * k, g * k, b * k]
}

/** A line that is coming (it is in the roster) or going (it is not), and since when. */
interface Fade { line: SignalLine; at: number }
interface Crowd { from: number; to: number; since: number }
/** How busy the look is at the light's moment `t` (its clock starts again at 0 now and then): on its way to the count's. */
export function crowdAt(mesh: LineMesh, t: number): number {
  const crowd = mesh.userData.crowd as Crowd
  const { from, to, since } = crowd
  if (from === to) return to
  const k = Math.min(1, lightSince(since, t) / LINE_EASE)
  // There: done with, or it would begin again when the clock comes round to `since`.
  if (k === 1) crowd.from = to
  return from + (to - from) * k * k * (3 - 2 * k)
}

/** The lines' mesh, empty until `setLines`. */
export function lineMesh(): LineMesh {
  const look = LINE_LOOK
  const mat = new THREE.ShaderMaterial({
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    uniforms: {
      view: { value: new THREE.Vector2(1, 1) },
      ratio: { value: 1 },
      px: { value: new THREE.Vector2(...look.px) },
      swellPx: { value: new THREE.Vector2(...look.swellPx) },
      rest: { value: new THREE.Vector2(...look.rest) },
      swell: { value: new THREE.Vector2(...look.swell) },
      reach: { value: look.reach },
      near: { value: look.near },
      crowd: { value: 0 },
      time: { value: 0 },
      now: { value: 0 },
    },
    transparent: true,
    premultipliedAlpha: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  })
  const mesh = new THREE.Mesh(new THREE.BufferGeometry(), mat)
  mesh.frustumCulled = false
  // Over the pools and the ground's lines, under the aurora's curtains.
  mesh.renderOrder = 2
  mesh.name = 'light:lines'
  mesh.userData.lines = new Map<string, SignalLine>()
  mesh.userData.fades = new Map<string, Fade>()
  mesh.userData.crowd = { from: 0, to: 0, since: 0 }
  // The frame's own size, whoever draws it (the bloom draws into a frame of its own), and the moment a coming or going
  // line is at. The swell's moment (`time`) is the caller's to move: it moves with the rest of the light, or not at all.
  mesh.onBeforeRender = (renderer) => {
    const t = renderer.getRenderTarget()
    if (t) mat.uniforms.view.value.set(t.width, t.height)
    else renderer.getDrawingBufferSize(mat.uniforms.view.value)
    mat.uniforms.ratio.value = renderer.getPixelRatio()
    mat.uniforms.now.value = lightSeconds()
    mat.uniforms.crowd.value = crowdAt(mesh, lightSeconds())
  }
  return mesh
}

// three-globe's own placing, on a sphere of radius 1.
const unit = (lat: number, lng: number) => {
  const la = (lat * Math.PI) / 180
  const lo = (lng * Math.PI) / 180
  return new THREE.Vector3(Math.cos(la) * Math.sin(lo), Math.sin(la), Math.cos(la) * Math.cos(lo))
}
const keyOf = (l: SignalLine) => `${l.lat},${l.lng},${l.out ? 1 : 0},${l.rgb.join(',')}`
/** The same for a place every time (the pools' own rule). */
const chance = (l: SignalLine, n: number) => Math.abs(Math.sin(l.lat * 12.9898 + l.lng * 78.233 + n * 37.719) * 43758.5453) % 1

/**
 * Draw `lines` from `me`. `now`: the light's clock, for lines that come and go softly; null: at once (reduced motion,
 * and the tidying up after a fade). True when some line is coming or going: the caller tidies up after LINE_FADE.
 * Decodes stream in, so the next call often comes in the middle of a fade: each line's goes on, and one that turns round
 * goes back from where it stands.
 */
export function setLines(mesh: LineMesh, me: { lat: number; lng: number } | null, lines: readonly SignalLine[], now: number | null): boolean {
  const look = LINE_LOOK
  const was = mesh.userData.lines as Map<string, SignalLine>
  const fades = mesh.userData.fades as Map<string, Fade>
  // Two stations in one grid square are two lines over each other, each with a fade of its own.
  const places = new Map<string, number>()
  const next = new Map(
    lines.map((l) => {
      const k = keyOf(l), n = (places.get(k) ?? 0) + 1
      places.set(k, n)
      return [`${k},${n}`, l]
    }),
  )
  const then = new Map<string, Fade>()
  /** The moment line `k`'s fade began, -1 when it has none. `turns`: it comes or goes from now on. */
  const began = (k: string, line: SignalLine, turns: boolean): number => {
    if (now === null) return -1
    const old = fades.get(k)
    const left = old ? Math.max(0, LINE_FADE - lightSince(old.at, now)) : 0
    if (!turns && left === 0) return -1
    // As far into the new fade as the old one still had to go: the same strength, the other way.
    const at = turns ? (now - left + LIGHT_RUN) % LIGHT_RUN : old!.at
    then.set(k, { line, at })
    return at
  }
  const drawn = [...next].map(([k, line]) => ({ line, came: began(k, line, !was.has(k)), went: -1 }))
  // Those that went stay for their fade.
  for (const [k, line] of [...was, ...[...fades].map(([k, f]) => [k, f.line] as const)]) {
    if (next.has(k) || then.has(k)) continue
    const went = began(k, line, was.has(k))
    if (went >= 0) drawn.push({ line, came: -1, went })
  }
  mesh.userData.lines = next
  mesh.userData.fades = then
  // How busy the globe is, for the look: toward the new count slowly, from wherever it is now. A line that is going
  // does not count. At once where nothing moves, and for the first lines on an empty globe. The tidying up after a
  // fade brings the same count, and so leaves the way there alone.
  const crowd = mesh.userData.crowd as Crowd
  const to = crowded(places.size)
  if (to !== crowd.to) Object.assign(crowd, now === null || was.size + fades.size === 0 ? { from: to, to, since: 0 } : { from: crowdAt(mesh, now), to, since: now })
  const fading = drawn.some((d) => d.came >= 0 || d.went >= 0)

  const per = (PIECES + 1) * 2
  const pos: number[] = []
  const along: number[] = []
  const at: number[] = []
  const tint: number[] = []
  const life: number[] = []
  const when: number[] = []
  const index: number[] = []
  let n = 0
  if (me) {
    const from = unit(me.lat, me.lng)
    for (const { line, came, went } of drawn) {
      const to = unit(line.lat, line.lng)
      const angle = from.angleTo(to)
      // My own square, or the other side of the Earth exactly (no one great circle): no line.
      if (angle < 0.004 || Math.PI - angle < 0.004) continue
      const top = Math.min(look.riseMost, look.rise * angle)
      const pts: THREE.Vector3[] = []
      for (let i = 0; i <= PIECES; i++) {
        const u = i / PIECES
        const p = from
          .clone()
          .multiplyScalar(Math.sin((1 - u) * angle) / Math.sin(angle))
          .addScaledVector(to, Math.sin(u * angle) / Math.sin(angle))
        pts.push(p.multiplyScalar(100 * (1 + FOOT + top * Math.sin(Math.PI * u) ** 0.85)))
      }
      const [r, g, b] = dimmed(line.rgb)
      const pace = LIGHT_RUN / Math.round(LIGHT_RUN / (look.pace[0] + (look.pace[1] - look.pace[0]) * chance(line, 1)))
      const deg = (angle * 180) / Math.PI
      for (let i = 0; i <= PIECES; i++) {
        const t = pts[Math.min(PIECES, i + 1)].clone().sub(pts[Math.max(0, i - 1)]).normalize()
        for (const side of [-1, 1]) {
          pos.push(pts[i].x, pts[i].y, pts[i].z)
          along.push(t.x, t.y, t.z)
          at.push(i / PIECES, side, (i / PIECES) * deg, deg)
          tint.push(r, g, b, line.strength)
          life.push(chance(line, 0), pace, line.out ? 1 : -1, 0)
          when.push(came, went)
        }
        if (i < PIECES) {
          const v = n * per + i * 2
          index.push(v, v + 1, v + 2, v + 1, v + 3, v + 2)
        }
      }
      n++
    }
  }
  mesh.geometry.dispose()
  const geom = new THREE.BufferGeometry()
  geom.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  geom.setAttribute('along', new THREE.Float32BufferAttribute(along, 3))
  geom.setAttribute('at', new THREE.Float32BufferAttribute(at, 4))
  geom.setAttribute('tint', new THREE.Float32BufferAttribute(tint, 4))
  geom.setAttribute('life', new THREE.Float32BufferAttribute(life, 4))
  geom.setAttribute('when', new THREE.Float32BufferAttribute(when, 2))
  geom.setIndex(index)
  mesh.geometry = geom
  mesh.visible = n > 0
  return fading
}
