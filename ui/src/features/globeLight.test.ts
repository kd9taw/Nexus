// @vitest-environment node
//
// The 3-D globe's light, measured where it is made: curtains only where NOAA has a chance, colors that cannot reach
// white, and a rate that gives way on a slow computer. (Its pixels on the real globe: ui/probe/globeglow-probe.mjs.)
import { describe, it, expect, afterEach } from 'vitest'
import * as THREE from 'three'
import { AMBIENT_RATES, AMBIENT_SHARE, CURTAIN_TALL, LIGHT_RUN, ambientRate, curtainLines, curtainMesh, lightSeconds, lookCurtains, poolMesh, setCurtains, setLightClock, setPools } from './globeLight'
import { GLOBE_BLOOM_THRESHOLD } from './globeBasemap'
import type { AuroraPoint } from '../types'

const light = ([r, g, b]: number[]) => 0.2126 * r + 0.7152 * g + 0.0722 * b
/** An oval over North America only: 60° to 70° N from 130° W to 60° W, strongest at 66° N. */
const OVAL: AuroraPoint[] = []
for (let lon = -130; lon <= -60; lon += 2) for (let lat = 60; lat <= 70; lat += 2) OVAL.push({ lat, lon, prob: 40 - 8 * Math.abs(lat - 66) })
const col = (lon: number) => (lon + 180) / 2

describe('the aurora’s curtains stand where NOAA has a chance, and nowhere else', () => {
  it('no chance anywhere: no curtain', () => {
    expect(curtainLines([])).toEqual([])
    const m = curtainMesh()
    setCurtains(m, [])
    expect(m.geometry.getIndex()?.count ?? 0).toBe(0)
  })
  it('an oval over one continent lights only its own longitudes, on its own side of the Earth', () => {
    const lines = curtainLines(OVAL)
    expect(lines.length, 'three curtains across the oval, north only').toBe(3)
    for (const l of lines) {
      for (let lon = -180; lon < 180; lon += 2) {
        const lit = l.glow[col(lon)] > 0
        expect(lit, `${lon}`).toBe(lon >= -130 && lon <= -60)
        if (lit) expect(l.lat[col(lon)], `${lon}`).toBeGreaterThan(0)
      }
      // Inside the oval's own width, a fold's wander (under two degrees) included.
      expect(l.lat[col(-100)]).toBeGreaterThan(60)
      expect(l.lat[col(-100)]).toBeLessThan(70)
    }
  })
  it('a higher chance is a brighter curtain, and the brightest is the middle one', () => {
    const at = (prob: number) => curtainLines([{ lat: 66, lon: -100, prob }])
    const weak = at(10)
    const strong = at(40)
    expect(strong[1].glow[col(-100)]).toBeGreaterThan(2 * weak[1].glow[col(-100)])
    expect(strong[1].glow[col(-100)]).toBeGreaterThan(strong[0].glow[col(-100)])
    expect(Math.max(...at(100).flatMap((l) => [...l.glow]))).toBeLessThanOrEqual(1)
  })
  it('the mesh holds that light, vertex for vertex: none beyond the oval’s ends', () => {
    const m = curtainMesh()
    setCurtains(m, OVAL)
    const pos = m.geometry.getAttribute('position')
    const glow = m.geometry.getAttribute('glow')
    let lit = 0
    for (let i = 0; i < pos.count; i++) {
      if (glow.getX(i) === 0) continue
      lit++
      // A step beside the last node with data fades to nothing: within one node (2°) of the oval.
      expect(pos.getX(i), `vertex ${i}`).toBeGreaterThan(-132)
      expect(pos.getX(i), `vertex ${i}`).toBeLessThan(-58)
    }
    expect(lit, 'CONTROL: there is a curtain').toBeGreaterThan(100)
  })
})

describe('no light here can turn white', () => {
  it('every piece is blended over what is behind it, never added, and writes no depth', () => {
    for (const m of [curtainMesh(), poolMesh('heard', 0.003, 1)]) {
      expect([m.material.blending, m.material.premultipliedAlpha, m.material.depthWrite, m.material.transparent], m.name).toEqual([THREE.NormalBlending, true, false, true])
      // What the shader may cover of a pixel at most.
      const cap = /a = min\([^;]*,\s*(0\.\d+)\);/.exec(m.material.fragmentShader)
      expect(cap, m.name).not.toBeNull()
      expect(Number(cap![1]), m.name).toBeLessThan(1)
    }
  })
  it('a curtain given pure white is dimmed under the bloom’s threshold', () => {
    const m = curtainMesh()
    lookCurtains(m, { hem: [1, 1, 1], low: [1, 1, 1], top: [1, 1, 1], tall: 0.1 }, 12)
    for (const k of ['hem', 'low', 'top']) expect(light((m.material.uniforms[k].value as THREE.Color).toArray()), k).toBeLessThan(GLOBE_BLOOM_THRESHOLD)
    expect(m.material.uniforms.tall.value).toBe(0.1)
  })
  it('a pool given pure white is dimmed under it too, and keeps its place, power and reach', () => {
    const m = poolMesh('heard', 0.003, 1)
    setPools(m, [{ lat: 42, lng: -88, rgb: [1, 1, 1], power: 0.5, reach: 2 }])
    const tint = m.geometry.getAttribute('tint')
    expect(tint.count).toBe(4)
    expect(light([tint.getX(0), tint.getY(0), tint.getZ(0)])).toBeLessThan(GLOBE_BLOOM_THRESHOLD)
    const pos = m.geometry.getAttribute('position')
    const shape = m.geometry.getAttribute('shape')
    expect([pos.getX(0), pos.getY(0), pos.getZ(0)]).toEqual([42, -88, expect.closeTo(0.003, 6)])
    expect([shape.getX(0), shape.getY(0)]).toEqual([0.5, 2])
  })
  it('no pools: nothing to draw', () => {
    const m = poolMesh('heard', 0.003, 1)
    setPools(m, [])
    expect(m.geometry.getIndex()?.count ?? 0).toBe(0)
  })
  it('a stronger storm has taller curtains', () => {
    for (let g = 1; g < CURTAIN_TALL.length; g++) expect(CURTAIN_TALL[g]).toBeGreaterThanOrEqual(CURTAIN_TALL[g - 1])
    expect(CURTAIN_TALL[5]).toBeGreaterThan(CURTAIN_TALL[0])
  })
})

describe('the light’s own motion goes by what the graphics card needs', () => {
  const [fast, slow] = AMBIENT_RATES
  it('until three frames are timed: the slowest rate', () => {
    for (const took of [[], [5], [5, 5]]) expect(ambientRate(took)).toBe(slow)
    expect(ambientRate([5, 5, 5])).toBe(fast)
  })
  it('at the rate it picks, the frames take no more than the share, and the next faster one would take more', () => {
    for (const ms of [1, 20, 40, 80, 150, 199, 201, 900]) {
      const rate = ambientRate([ms, ms, ms, ms, ms])
      expect(rate * ms).toBeLessThanOrEqual(AMBIENT_SHARE * 1000)
      const faster = [...AMBIENT_RATES].reverse().find((r) => r > rate)
      if (faster) expect(faster * ms, `${ms} ms at ${rate}`).toBeGreaterThan(AMBIENT_SHARE * 1000)
    }
  })
  it('one or two bad frames of five change nothing, three do, and good ones bring it back', () => {
    expect(ambientRate([5, 1500, 5, 5, 5])).toBe(fast)
    expect(ambientRate([1500, 5, 1500, 5, 5])).toBe(fast)
    expect(ambientRate([1500, 5, 1500, 5, 1500])).toBe(0)
    expect(ambientRate([1500, 1500, 5, 5, 5])).toBe(fast)
  })
})

describe('the clock the light moves by', () => {
  afterEach(() => setLightClock(() => performance.now() / 1000))
  it('is the one a probe sets, kept small', () => {
    setLightClock(() => 7)
    expect(lightSeconds()).toBe(7)
    setLightClock(() => 1_798_000_000)
    expect(lightSeconds()).toBeLessThan(LIGHT_RUN)
    expect(LIGHT_RUN, 'a shader counts in 32 bits').toBeLessThanOrEqual(36_000)
  })
  it('starts again without a jump: everything that drifts by it is then back where it began', () => {
    // A curtain's shader is given three times the clock, and its waves repeat after a number of whole steps.
    const mesh = curtainMesh()
    lookCurtains(mesh, { hem: [0, 1, 0], low: [0, 1, 0], top: [0, 1, 0], tall: 0.1 }, 1)
    const run = LIGHT_RUN * mesh.material.uniforms.time.value
    const src = mesh.material.vertexShader + mesh.material.fragmentShader.replace('wave(fineAt,', `wave(${/float fineAt = (.*);/.exec(mesh.material.fragmentShader)![1]},`)
    const waves = [...src.matchAll(/wave\([^()]*time \* ([\d.]+)[^(),]*, ([\d.]+)\)/g)].map(([, pace, period]) => [Number(pace), Number(period)])
    // The pace each was picked at, in steps a second of the curtains' clock: the folds (two), how high the light
    // reaches, where a curtain comes and goes, the rays (three).
    const PICKED = [0.011, 0.019, 0.01, 0.006, 0.024, 0.031, 0.05]
    expect(waves).toHaveLength(PICKED.length)
    for (const [i, [pace, period]] of waves.entries()) {
      expect(Math.abs(pace / PICKED[i] - 1), `wave ${i} drifts at ${pace}`).toBeLessThan(0.03)
      const turns = (run * pace) / period
      expect(Math.abs(turns - Math.round(turns)), `${turns} times round`).toBeLessThan(1e-3)
    }
    const breath = Number(/sin\(time \* ([\d.]+)/.exec(poolMesh('x', 0, 0).material.vertexShader)![1]) * LIGHT_RUN / (2 * Math.PI)
    expect(Math.abs(breath - Math.round(breath)), `${breath} breaths`).toBeLessThan(1e-3)
    expect(LIGHT_RUN / breath, 'seconds a breath').toBeCloseTo(14, 1)
  })
})
