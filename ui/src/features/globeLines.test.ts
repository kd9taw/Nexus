// @vitest-environment node
//
// THE GLOBE'S SIGNAL LINES, as the numbers the graphics card is given (features/globeLines). What the pixels then are
// (a whole line, never white, the swell going the signal's way) is the globeglow probe's, in real Chrome; that the globe
// asks for frames slowly and only when seen is Globe3D.light.test.tsx's.
import { describe, it, expect } from 'vitest'
import * as THREE from 'three'
import { LINE_CAP, LINE_EASE, LINE_FADE, LINE_LOOK, crowdAt, crowded, lineMesh, setLines, type SignalLine } from './globeLines'
import { INK_LIGHT, LIGHT_RUN, lightSince } from './globeLight'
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
  it('a change of lines gives the old numbers’ memory on the graphics card back', () => {
    const mesh = lineMesh()
    let [made, freed] = [0, 0]
    for (let i = 0; i < 20; i++) {
      made++
      mesh.geometry.addEventListener('dispose', () => freed++)
      setLines(mesh, ME, [line(10 + i, 20)], i)
    }
    expect([made, freed]).toEqual([20, 20])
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
    const steps = Array.from({ length: 41 }, (_, i) => crowdAt(mesh, 200 + (LINE_EASE * i) / 40))
    expect(crowdAt(mesh, 200 + LINE_EASE)).toBe(1)
    expect(crowdAt(mesh, 900)).toBe(1)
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
  it('where the light’s clock starts again, the way goes on', () => {
    const mesh = lineMesh()
    setLines(mesh, ME, some(few), 3000)
    setLines(mesh, ME, some(busy), LIGHT_RUN - 0.5)
    expect(crowdAt(mesh, 0.5)).toBeCloseTo(0.5, 6)
    expect(crowdAt(mesh, LINE_EASE - 0.5)).toBe(1)
  })
  it('a whole run of the clock after the last change, the look stays as it is', () => {
    const mesh = lineMesh()
    setLines(mesh, ME, some(few), 100)
    setLines(mesh, ME, some(busy), 200)
    expect(crowdAt(mesh, 300)).toBe(1)
    expect([199.9, 200, 200.5, 201].map((t) => crowdAt(mesh, t))).toEqual([1, 1, 1, 1])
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

describe('the light along a line, where its clock starts again', () => {
  it('each line’s light is then back where it began: no line’s light jumps', () => {
    const mesh = lineMesh()
    setLines(mesh, ME, Array.from({ length: 30 }, (_, i) => line(20 + i * 1.3, -60 + i * 6.1)), null)
    expect(mesh.material.fragmentShader).toContain('fract(time / vLife.y + vLife.x)')
    for (let k = 0; k < 30; k++) {
      const times = LIGHT_RUN / of(mesh, 'life', k)[0][1]
      expect(Math.abs(times - Math.round(times)), `line ${k}: ${times} times along it`).toBeLessThan(2e-3)
    }
  })
})

// Nexus shows decodes as they are found: on a busy band the list is another one every 0.3 s, well within a line's fade.
describe('a line comes and goes softly while the list goes on changing', () => {
  const some = (n: number, from = 0) => Array.from({ length: n }, (_, i) => line(-40 + (i + from) * 1.1, -170 + (i + from) * 2.9, i % 2 === 0))
  const soft = (k: number) => {
    const x = Math.min(1, Math.max(0, k))
    return x * x * (3 - 2 * x)
  }
  /** How much of the lines to `far` the vertex shader shows at the light's moment `t`: 1 a whole line, 2 two on one another. */
  const shown = (mesh: ReturnType<typeof lineMesh>, far: SignalLine, moment: number) => {
    // The card's numbers have 32 bits, the moments of the lines and this one alike.
    const t = Math.fround(moment)
    const [pos, at, when, life] = ['position', 'at', 'when', 'life'].map((n) => mesh.geometry.getAttribute(n))
    const end = place(far)
    let sum = 0
    for (let j = PER - 1; j < (pos?.count ?? 0); j += PER) {
      if (at.getX(j) !== 1 || life.getZ(j) !== (far.out ? 1 : -1)) continue
      if (new THREE.Vector3(pos.getX(j), pos.getY(j), pos.getZ(j)).normalize().distanceTo(end) > 1e-3) continue
      const [came, went] = [when.getX(j), when.getY(j)]
      sum += (came < 0 ? 1 : soft(lightSince(came, t) / LINE_FADE)) * (went < 0 ? 1 : 1 - soft(lightSince(went, t) / LINE_FADE))
    }
    return sum
  }
  const clock = (t: number) => (t + LIGHT_RUN) % LIGHT_RUN
  /** The most that any line of `all`, and the look, changes from one frame to the next (60 a second) while `lists` come one after another. */
  const worst = (mesh: ReturnType<typeof lineMesh>, all: SignalLine[], lists: SignalLine[][], from: number, gap = 0.3) => {
    let was: number[] | null = null
    let most = 0
    let soft = 0
    const look = (t: number) => {
      const now = [...all.map((l) => shown(mesh, l, clock(t))), crowdAt(mesh, clock(t))]
      if (was) for (const [k, v] of now.entries()) most = Math.max(most, Math.abs(v - was[k]))
      soft += now.filter((v) => v > 0.1 && v < 0.9).length
      was = now
    }
    lists.forEach((list, i) => {
      const t = from + i * gap
      look(t)
      setLines(mesh, ME, list, clock(t))
      // The same moment again, after the change: what a line shows may not differ.
      for (let f = 0; f < gap * 60; f++) look(t + f / 60)
    })
    const end = from + lists.length * gap
    for (let f = 0; f < 130; f++) look(end + f / 60)
    return { most, soft }
  }
  /** The steepest a fade is, in one frame of 60 a second, and a hair (32 bits late in the clock's run are 4 ms). */
  const STEP = 1.5 / LINE_FADE / 60 + 0.01

  it.each([
    ['one that comes, when another comes', (b: SignalLine[], x: SignalLine, y: SignalLine) => [b, [...b, x], [...b, x, y]]],
    ['one that goes, when another comes', (b: SignalLine[], x: SignalLine, y: SignalLine) => [[...b, x], b, [...b, y]]],
    ['one that comes, and the list in another order', (b: SignalLine[], x: SignalLine) => [b, [...b, x], [x, ...b]]],
    ['one that comes and goes again halfway', (b: SignalLine[], x: SignalLine) => [b, [...b, x], b]],
    ['one that goes and comes back halfway', (b: SignalLine[], x: SignalLine) => [[...b, x], b, [...b, x]]],
  ] as const)('%s 0.3 s later: it goes on from where it stands', (_n, lists) => {
    const base = some(5), [x, y] = some(2, 20)
    // And the same just before, at and just after the moment the clock starts again.
    for (const t of [200, LIGHT_RUN - 0.45, LIGHT_RUN - 0.3, LIGHT_RUN - 0.1]) {
      const [first, ...rest] = lists(base, x, y)
      const mesh = lineMesh()
      setLines(mesh, ME, first, null)
      const { most, soft } = worst(mesh, [...base, x, y], rest, t)
      expect(most, `from ${t}`).toBeLessThan(STEP)
      expect(soft, 'CONTROL: something faded').toBeGreaterThan(5)
      const last = rest[rest.length - 1]
      for (const l of [...base, x, y]) expect(shown(mesh, l, clock(t + 3))).toBe(last.includes(l) ? 1 : 0)
    }
  })
  it('a busy band: sixty lines, three others in place of three every 0.3 s, some of them back while they still fade', () => {
    const all = some(75)
    const lists = Array.from({ length: 20 }, (_, i) => {
      // Out go three that move on through the list; every fourth time the last three come back at once.
      const out = new Set(Array.from({ length: 15 }, (_, k) => ((i % 4 === 3 ? i - 1 : i) * 3 + k) % 75))
      return all.filter((_, k) => !out.has(k))
    })
    const mesh = lineMesh()
    setLines(mesh, ME, lists[0], null)
    const { most, soft } = worst(mesh, all, lists, LIGHT_RUN - 3)
    expect(most).toBeLessThan(STEP)
    expect(soft, 'CONTROL: many faded').toBeGreaterThan(500)
    for (const l of all) expect(shown(mesh, l, 10)).toBe(lists[19].includes(l) ? 1 : 0)
    expect(setLines(mesh, ME, lists[19], null), 'tidied up').toBe(false)
    expect(count(mesh)).toBe(60)
  })
  it('another band: every line goes, and the new band’s come in pieces while they do; the look does not jump either', () => {
    const [old, other] = [some(60), some(45, 70)]
    const mesh = lineMesh()
    setLines(mesh, ME, old, null)
    const { most } = worst(mesh, [...old, ...other], [[], [], other.slice(0, 20), other.slice(0, 30), other], 500)
    expect(most).toBeLessThan(STEP)
    expect(shown(mesh, old[0], 510)).toBe(0)
    expect(shown(mesh, other[44], 510)).toBe(1)
  })
  it('two stations in one grid square: the second line comes, and goes, as softly as the first', () => {
    const base = some(5)
    const mesh = lineMesh()
    setLines(mesh, ME, [...base, BERLIN], null)
    const two = [...base, BERLIN, { ...BERLIN }]
    expect(worst(mesh, [BERLIN], [two], 200).most).toBeLessThan(STEP)
    expect(shown(mesh, BERLIN, 200 + LINE_FADE / 2)).toBeCloseTo(1.5, 4)
    expect(shown(mesh, BERLIN, 205)).toBe(2)
    setLines(mesh, ME, two, null)
    expect(worst(mesh, [BERLIN], [[...base, { ...BERLIN }]], 210).most).toBeLessThan(STEP)
    expect(shown(mesh, BERLIN, 215)).toBe(1)
  })
  it('reduced motion asked for in the middle of it: all there or gone at once, and nothing of the fade left', () => {
    const base = some(5), [x, y] = some(2, 20)
    const mesh = lineMesh()
    setLines(mesh, ME, [...base, y], 100)
    setLines(mesh, ME, [...base, x], 200)
    expect(setLines(mesh, ME, [...base, x], null)).toBe(false)
    expect([shown(mesh, x, 200.1), shown(mesh, y, 200.1)]).toEqual([1, 0])
    expect(setLines(mesh, ME, [...base, x], 200.2)).toBe(false)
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
