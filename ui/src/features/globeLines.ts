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
import { INK_LIGHT, lightSeconds } from './globeLight'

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
 *   · `px`, `swellPx`: its width in CSS pixels, and how much wider under the swell.
 *   · `rest`, `swell`: its opacity at rest and under the swell.
 *   · `reach`: the swell's half length, as a share of the line. `pace`: the seconds a swell takes along one line,
 *     shortest and longest; each line has its own between them.
 *   · `near`: the degrees from my station over which a line comes up to its strength (a short line: under half its
 *     length), so a full fan is no knot there.
 *   · `crowd`: a full globe is drawn lighter than a few lines, so that a busy band's bundle toward one continent stays
 *     lines and is no band of color: up to the first count every line has its full strength, from the second on the
 *     third number's share of it, evenly between.
 */
export const LINE_LOOK = { rise: 0.07, riseMost: 0.12, px: 0.75, swellPx: 0.5, rest: 0.3, swell: 0.72, reach: 0.1, pace: [14, 22], near: 9, crowd: [8, 40, 0.6] } as const
/** The strength of each line when `count` are on the globe (`LINE_LOOK.crowd`). */
export const crowded = (count: number): number => {
  const [few, many, share] = LINE_LOOK.crowd
  return 1 - (1 - share) * Math.min(1, Math.max(0, (count - few) / (many - few)))
}
/** The most a line's opacity is, whatever lies on it. */
export const LINE_CAP = 0.9
/** Seconds a line takes to come or go. */
export const LINE_FADE = 1.2
/** The lowest a line runs, in globe radii: over the pools, the path line and the beam. */
const FOOT = 0.007
/** Pieces a line is drawn in. */
const PIECES = 48

const VERTEX = `
uniform vec2 view;
uniform float ratio;
uniform float px;
uniform float swellPx;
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
float since(float t) { return mod(now - t + 3600.0, 3600.0); }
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
  vHalf = (px + swellPx) * ratio * 0.5 + 1.0;
  vSide = at.y;
  a.xy += vec2(-d.y, d.x) * at.y * vHalf / view * 2.0 * a.w;
  gl_Position = a;
}`
const FRAGMENT = `
uniform float ratio;
uniform float px;
uniform float swellPx;
uniform float time;
uniform float rest;
uniform float swell;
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
  float half_ = (px + swellPx * lift) * ratio * 0.5;
  float across = 1.0 - smoothstep(half_ - 0.5, half_ + 0.5, abs(vSide) * vHalf);
  float a = min(mix(rest, swell, lift) * crowd * vTint.a * ends * across * vShown, ${LINE_CAP.toFixed(2)});
  gl_FragColor = vec4(vTint.rgb * a, a);
}`

export type LineMesh = THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>

const dimmed = ([r, g, b]: RGB): RGB => {
  const light = 0.2126 * r + 0.7152 * g + 0.0722 * b
  const k = light > INK_LIGHT ? INK_LIGHT / light : 1
  return [r * k, g * k, b * k]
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
      px: { value: look.px },
      swellPx: { value: look.swellPx },
      rest: { value: look.rest },
      swell: { value: look.swell },
      reach: { value: look.reach },
      near: { value: look.near },
      crowd: { value: 1 },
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
  // The frame's own size, whoever draws it (the bloom draws into a frame of its own), and the moment a coming or going
  // line is at. The swell's moment (`time`) is the caller's to move: it moves with the rest of the light, or not at all.
  mesh.onBeforeRender = (renderer) => {
    const t = renderer.getRenderTarget()
    if (t) mat.uniforms.view.value.set(t.width, t.height)
    else renderer.getDrawingBufferSize(mat.uniforms.view.value)
    mat.uniforms.ratio.value = renderer.getPixelRatio()
    mat.uniforms.now.value = lightSeconds()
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
 */
export function setLines(mesh: LineMesh, me: { lat: number; lng: number } | null, lines: readonly SignalLine[], now: number | null): boolean {
  const look = LINE_LOOK
  const was = mesh.userData.lines as Map<string, SignalLine>
  const next = new Map(lines.map((l) => [keyOf(l), l]))
  // Those that went stay for their fade.
  const drawn: { line: SignalLine; came: number; went: number }[] = lines.map((l) => ({ line: l, came: now !== null && !was.has(keyOf(l)) ? now : -1, went: -1 }))
  if (now !== null) for (const [k, l] of was) if (!next.has(k)) drawn.push({ line: l, came: -1, went: now })
  mesh.userData.lines = next
  mesh.material.uniforms.crowd.value = crowded(next.size)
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
      const pace = look.pace[0] + (look.pace[1] - look.pace[0]) * chance(line, 1)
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
