// @vitest-environment node
//
// THE GLOBE'S SIGNAL LINES, as the numbers the graphics card is given (features/globeLines). What the pixels then are
// (a whole line, never white, the swell going the signal's way) is the globeglow probe's, in real Chrome; that the globe
// asks for frames slowly and only when seen is Globe3D.light.test.tsx's.
import { describe, it, expect } from 'vitest'
import * as THREE from 'three'
import { LINE_CAP, LINE_EASE, LINE_FADE, LINE_LOOK, crowdAt, crowded, lineMesh, setLines, type SignalLine } from './globeLines'
import { INK_LIGHT } from './globeLight'
import { GLOBE_BLOOM_THRESHOLD } from './globeBasemap'

const ME = { lat: 42.5, lng: -89 }
const GREEN: [number, number, number] = [0.05, 0.72, 0.15]
const BLUE: [number, number, number] = [0.27, 0.48, 0.69]
const line = (lat: number, lng: number, out = true, strength = 1, rgb = out ? GREEN : BLUE): SignalLine => ({ lat, lng, rgb, out, strength })
const BERLIN = line(52.5, 13.4)
const TOKYO = line(35.7, 139.7, false)
const PERTH = line(-32, 116, true, 0.6)
/** One line's vertices: each attribute's values, in the order they are drawn. */
const PER = 98
const of = (mesh: ReturnType<typeof lineMesh>, name: string, k: number) => {
  const a = mesh.geometry.getAttribute(name)
  return Array.from({ length: PER }, (_, i) => Array.from({ length: a.itemSize }, (_, c) => a.array[(k * PER + i) * a.itemSize + c]))
}
const count = (mesh: ReturnType<typeof lineMesh>) => mesh.geometry.getAttribute('position').count / PER
// three-globe's own placing, on a sphere of radius 1.
const place = ({ lat, lng }: { lat: number; lng: number }) => {
  const [la, lo] = [(lat * Math.PI) / 180, (lng * Math.PI) / 180]
  return new THREE.Vector3(Math.cos(la) * Math.sin(lo), Math.sin(la), Math.cos(la) * Math.cos(lo))
}
const light = ([r, g, b]: number[]) => 0.2126 * r + 0.7152 * g + 0.0722 * b

describe('the lines are one mesh, whatever the roster does', () => {
  it('thirty lines and then thirty others: the same material, one geometry, one draw', () => {
    const mesh = lineMesh()
    const mat = mesh.material
    setLines(mesh, ME, Array.from({ length: 30 }, (_, i) => line(10 + i, 20 + i * 3)), null)
    expect(count(mesh)).toBe(30)
    expect(mesh.geometry.groups).toHaveLength(0)
    setLines(mesh, ME, Array.from({ length: 30 }, (_, i) => line(-10 - i, 40 + i * 3, false)), null)
    expect(mesh.material, 'a new material is a new shader to compile').toBe(mat)
    expect(count(mesh)).toBe(30)
  })
  it('no line: the mesh is not drawn; my own square and the point opposite me have none', () => {
    const mesh = lineMesh()
    expect(setLines(mesh, ME, [], null)).toBe(false)
    expect(mesh.visible).toBe(false)
    setLines(mesh, ME, [line(ME.lat, ME.lng), line(-ME.lat, ME.lng + 180), BERLIN], null)
    expect(count(mesh)).toBe(1)
    expect(mesh.visible).toBe(true)
    setLines(mesh, null, [BERLIN], null)
    expect(mesh.visible, 'no station of mine, nothing to draw from').toBe(false)
  })
})

describe('a line runs from me to the station, and says which way the signal goes', () => {
  const mesh = lineMesh()
  setLines(mesh, ME, [BERLIN, TOKYO], null)
  it.each([
    ['a station that hears me', 0, BERLIN, 1],
    ['a station I hear', 1, TOKYO, -1],
  ] as const)('%s: from my place to theirs, the share of the way counted from me', (_n, k, far, way) => {
    const pos = of(mesh, 'position', k).map((p) => new THREE.Vector3(...p))
    const at = of(mesh, 'at', k)
    expect(pos[0].clone().normalize().angleTo(place(ME))).toBeLessThan(1e-3)
    expect(pos[PER - 1].clone().normalize().angleTo(place(far))).toBeLessThan(1e-3)
    expect([at[0][0], at[PER - 1][0]]).toEqual([0, 1])
    // The swell travels up the share of the way for 1 (out from me), down it for -1 (toward me).
    expect(new Set(of(mesh, 'life', k).map((l) => l[2]))).toEqual(new Set([way]))
  })
  it('along the great circle: every point in the plane of me and the station, each a step on from the last', () => {
    const pos = of(mesh, 'position', 0).filter((_, i) => i % 2 === 0).map((p) => new THREE.Vector3(...p).normalize())
    const normal = place(ME).cross(place(BERLIN)).normalize()
    for (const p of pos) expect(Math.abs(p.dot(normal))).toBeLessThan(1e-4)
    const from = pos.map((p) => p.angleTo(place(ME)))
    for (let i = 1; i < from.length; i++) expect(from[i]).toBeGreaterThan(from[i - 1])
  })
})

describe('the height of a line', () => {
  it('never under what lies on the ground, never out of the atmosphere’s glow, and a long line no higher than the most', () => {
    const mesh = lineMesh()
    setLines(mesh, ME, [BERLIN, TOKYO, PERTH, line(43, -87)], null)
    for (let k = 0; k < 4; k++) {
      const up = of(mesh, 'position', k).map((p) => new THREE.Vector3(...p).length() / 100 - 1)
      // The path line to the station worked lies at 0.006 at most; the atmosphere's glow ends at 0.18.
      expect(Math.min(...up)).toBeGreaterThan(0.006)
      expect(Math.max(...up)).toBeLessThanOrEqual(0.007 + LINE_LOOK.riseMost + 1e-6)
      expect(Math.max(...up)).toBeLessThan(0.18)
    }
    const top = (k: number) => Math.max(...of(mesh, 'position', k).map((p) => new THREE.Vector3(...p).length()))
    expect(top(3), 'a neighbor’s line hardly leaves the ground').toBeLessThan(top(0))
  })
})

describe('the colors, and never white', () => {
  it('a line has its color and its strength; a color too light is brought under the cap', () => {
    const mesh = lineMesh()
    setLines(mesh, ME, [BERLIN, PERTH, line(0, 0, true, 1, [1, 1, 1])], null)
    expect(of(mesh, 'tint', 0)[0]).toEqual([...GREEN, 1].map((v) => expect.closeTo(v, 5)))
    expect(of(mesh, 'tint', 1)[0][3]).toBeCloseTo(0.6, 5)
    expect(light(of(mesh, 'tint', 2)[0])).toBeCloseTo(INK_LIGHT, 5)
  })
  it('blended over, by an opacity under 1, in a color under the bloom’s threshold: a fan goes toward its color, not toward white', () => {
    const mat = lineMesh().material
    expect(mat.blending).toBe(THREE.NormalBlending)
    expect([mat.transparent, mat.premultipliedAlpha, mat.depthWrite]).toEqual([true, true, false])
    expect(INK_LIGHT).toBeLessThan(GLOBE_BLOOM_THRESHOLD)
    for (const k of [0, 1]) expect(LINE_LOOK.rest[k]).toBeLessThan(LINE_LOOK.swell[k])
    expect(LINE_LOOK.swell[0]).toBeLessThanOrEqual(LINE_CAP)
    expect(LINE_CAP).toBeLessThan(1)
  })
})

describe('the look follows the number of lines', () => {
  const some = (n: number) => Array.from({ length: n }, (_, i) => line(-40 + i * 1.1, -170 + i * 2.9, i % 2 === 0))
  const { few, busy } = LINE_LOOK
  it('a few lines are each a clear line, a busy band’s are finer and lighter; between, evenly', () => {
    expect(crowded(1)).toBe(0)
    expect(crowded(few)).toBe(0)
    expect(crowded(busy)).toBe(1)
    expect(crowded(60)).toBe(1)
    expect(crowded((few + busy) / 2)).toBeCloseTo(0.5, 6)
    for (const k of ['px', 'swellPx', 'rest', 'swell'] as const) expect(LINE_LOOK[k][1]).toBeLessThan(LINE_LOOK[k][0])
    // One line more or less is a step no eye finds: under a hundredth of opacity.
    expect((LINE_LOOK.rest[0] - LINE_LOOK.rest[1]) / (busy - few)).toBeLessThan(0.01)
    // A quiet band is a few lines, an ordinary evening a busy band: the two counts lie between them.
    expect(few).toBeGreaterThanOrEqual(10)
    expect(busy).toBeLessThanOrEqual(45)
  })
  it('the first lines on an empty globe have their look at once', () => {
    const mesh = lineMesh()
    setLines(mesh, ME, some(60), 100)
    expect(crowdAt(mesh, 100)).toBe(1)
    const quiet = lineMesh()
    setLines(quiet, ME, some(5), 100)
    expect(crowdAt(quiet, 100)).toBe(0)
  })
  it('a roster that grows: the look goes there slowly, with no jump at the start and none at the end', () => {
    const mesh = lineMesh()
    setLines(mesh, ME, some(few), 100)
    setLines(mesh, ME, some(busy), 200)
    expect(crowdAt(mesh, 200)).toBe(0)
    expect(crowdAt(mesh, 200 + LINE_EASE / 20)).toBeLessThan(0.01)
    expect(crowdAt(mesh, 200 + LINE_EASE / 2)).toBeCloseTo(0.5, 6)
    expect(crowdAt(mesh, 200 + LINE_EASE)).toBe(1)
    expect(crowdAt(mesh, 900)).toBe(1)
    const steps = Array.from({ length: 41 }, (_, i) => crowdAt(mesh, 200 + (LINE_EASE * i) / 40))
    for (let i = 1; i < steps.length; i++) {
      expect(steps[i]).toBeGreaterThanOrEqual(steps[i - 1])
      expect(steps[i] - steps[i - 1]).toBeLessThan(0.05)
    }
    expect(LINE_EASE).toBeGreaterThanOrEqual(1)
    expect(LINE_EASE).toBeLessThanOrEqual(2)
  })
  it('a count that swings makes no flicker: each turn starts from where the look is, and one line is a small step', () => {
    const mesh = lineMesh()
    const mid = Math.round((few + busy) / 2)
    setLines(mesh, ME, some(mid), 100)
    let t = 100, last = crowdAt(mesh, t)
    for (let k = 0; k < 40; k++) {
      t += 0.17
      setLines(mesh, ME, some(mid + (k % 2 ? 0 : 1)), t)
      const v = crowdAt(mesh, t)
      expect(Math.abs(v - last)).toBeLessThan(0.01)
      last = v
    }
    expect(Math.abs(last - crowded(mid))).toBeLessThan(1 / (busy - few) + 1e-6)
  })
  it('one that is going does not count; the tidying up after its fade leaves the way there alone', () => {
    const mesh = lineMesh()
    setLines(mesh, ME, some(60), 100)
    expect(setLines(mesh, ME, some(3), 200)).toBe(true)
    expect(count(mesh)).toBe(60)
    const half = crowdAt(mesh, 200 + LINE_EASE / 2)
    expect(half).toBeCloseTo(0.5, 6)
    setLines(mesh, ME, some(3), null)
    expect(count(mesh)).toBe(3)
    expect(crowdAt(mesh, 200 + LINE_EASE / 2)).toBe(half)
    expect(crowdAt(mesh, 200 + LINE_EASE)).toBe(0)
  })
  it('with nothing moving (no clock) the look is the count’s at once', () => {
    const mesh = lineMesh()
    setLines(mesh, ME, some(60), null)
    setLines(mesh, ME, some(3), null)
    expect(crowdAt(mesh, 0)).toBe(0)
    setLines(mesh, ME, some(60), null)
    expect(crowdAt(mesh, 0)).toBe(1)
  })
  it('across the hour, where the light’s clock starts again, the way goes on', () => {
    const mesh = lineMesh()
    setLines(mesh, ME, some(few), 3000)
    setLines(mesh, ME, some(busy), 3599.5)
    expect(crowdAt(mesh, 0.5)).toBeCloseTo(crowdAt(mesh, 3599.5 + 1) , 6)
    expect(crowdAt(mesh, 3599.5 + LINE_EASE - 3600)).toBe(1)
  })
  it('the look is numbers in the one shader, so a fuller globe compiles nothing', () => {
    const mesh = lineMesh()
    expect(mesh.material.fragmentShader).toMatch(/uniform float crowd;/)
    expect(mesh.material.fragmentShader).toMatch(/mix\(rest\.x, rest\.y, crowd\)/)
    expect(mesh.material.fragmentShader).toMatch(/mix\(px\.x, px\.y, crowd\)/)
    const mat = mesh.material, version = mat.version
    setLines(mesh, ME, some(60), 5)
    setLines(mesh, ME, some(3), 9)
    expect(mesh.material).toBe(mat)
    expect(mat.version).toBe(version)
  })
})

describe('no two lines in step', () => {
  const far = Array.from({ length: 30 }, (_, i) => line(20 + i * 1.3, -60 + i * 6.1))
  it('each has its own pace, within the look’s, and its own place in it', () => {
    const mesh = lineMesh()
    setLines(mesh, ME, far, null)
    const life = far.map((_, k) => of(mesh, 'life', k)[0])
    for (const [, pace] of life) {
      expect(pace).toBeGreaterThanOrEqual(LINE_LOOK.pace[0])
      expect(pace).toBeLessThanOrEqual(LINE_LOOK.pace[1])
    }
    expect(new Set(life.map(([, pace]) => pace.toFixed(2))).size).toBeGreaterThan(25)
    expect(new Set(life.map(([phase]) => phase.toFixed(2))).size).toBeGreaterThan(20)
  })
  it('a line keeps its pace and its place when the roster round it changes', () => {
    const [a, b] = [lineMesh(), lineMesh()]
    setLines(a, ME, far, null)
    setLines(b, ME, [far[7], BERLIN], null)
    expect(of(b, 'life', 0)[0]).toEqual(of(a, 'life', 7)[0])
  })
})

describe('a line comes and goes softly', () => {
  it('a new line is marked with the moment it came, the others are not; one that went stays for its fade, marked', () => {
    const mesh = lineMesh()
    setLines(mesh, ME, [BERLIN, TOKYO], null)
    expect(setLines(mesh, ME, [BERLIN, PERTH], 100), 'something is fading').toBe(true)
    expect(count(mesh)).toBe(3)
    expect(of(mesh, 'when', 0)[0]).toEqual([-1, -1])
    expect(of(mesh, 'when', 1)[0]).toEqual([100, -1])
    expect(of(mesh, 'when', 2)[0]).toEqual([-1, 100])
  })
  it('tidied up after the fade: only the lines that are there, none marked', () => {
    const mesh = lineMesh()
    setLines(mesh, ME, [BERLIN, TOKYO], null)
    setLines(mesh, ME, [BERLIN, PERTH], 100)
    expect(setLines(mesh, ME, [BERLIN, PERTH], null)).toBe(false)
    expect(count(mesh)).toBe(2)
    expect([of(mesh, 'when', 0)[0], of(mesh, 'when', 1)[0]]).toEqual([[-1, -1], [-1, -1]])
  })
  it('the same lines again: nothing fades', () => {
    const mesh = lineMesh()
    setLines(mesh, ME, [BERLIN, TOKYO], null)
    expect(setLines(mesh, ME, [BERLIN, TOKYO], 100)).toBe(false)
  })
  it('with no clock (reduced motion): there or gone at once', () => {
    const mesh = lineMesh()
    setLines(mesh, ME, [BERLIN, TOKYO], null)
    expect(setLines(mesh, ME, [PERTH], null)).toBe(false)
    expect(count(mesh)).toBe(1)
    expect(of(mesh, 'when', 0)[0]).toEqual([-1, -1])
  })
  it('the fade is over before the globe goes back to sleep after a change', () => {
    // Globe3D's IDLE_RENDER_MS: the loop stays awake that long after a change, and the fade is drawn in it.
    expect(LINE_FADE * 1000).toBeLessThan(1500)
  })
})
