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
// The pictures themselves are worked out in earthFields.ts, which the flat maps read too.
import { belowBloom, type Field } from './earthFields'

export * from './earthFields'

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
