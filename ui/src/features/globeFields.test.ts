// @vitest-environment node
//
// The globe's soft layers can never add up to a glare: the pictures themselves, measured. (Their pixels on the real
// globe: ui/probe/globeglow-probe.mjs.)
import { describe, it, expect } from 'vitest'
import * as THREE from 'three'
import { AURORA_COVER, HEAT_COVER, HEAT_REACH_DEG, WASH_COVER, WASH_LIGHT, auroraField, fieldMesh, heatField, setAurora, setField, washField, type Field, type HeatSpot } from './globeFields'
import { GLOBE_BLOOM_THRESHOLD } from './globeBasemap'
import { BAND_COLOR } from '../bandColors'

const lin = (hex: string) => { const c = new THREE.Color(hex); return [c.r, c.g, c.b] as const }
const at = (f: Field, lat: number, lng: number) => {
  const x = Math.min(f.w - 1, Math.floor(((lng + 180) / 360) * f.w))
  const y = Math.min(f.h - 1, Math.floor(((lat + 90) / 180) * f.h))
  return [...f.px.slice((y * f.w + x) * 4, (y * f.w + x) * 4 + 4)]
}
const light = ([r, g, b]: ArrayLike<number> & Iterable<number>) => 0.2126 * r + 0.7152 * g + 0.0722 * b
const spot = (over: Partial<HeatSpot> = {}): HeatSpot => ({ lat: 38, lng: -92, rgb: lin(BAND_COLOR['40m']), weight: 1, ...over })
const crowd = (n: number, over: Partial<HeatSpot> = {}) => Array.from({ length: n }, () => spot(over))

describe('the band heat', () => {
  it('400 spots on one point, or 4,000, stay under the cap and under the bloom, in every band’s color', () => {
    for (const [band, hex] of Object.entries(BAND_COLOR)) {
      for (const n of [400, 4000]) {
        const f = heatField(crowd(n, { rgb: lin(hex) }))
        for (let i = 0; i < f.px.length; i += 4) {
          const c = f.px.slice(i, i + 4)
          if (c[3] > HEAT_COVER + 1e-6) throw new Error(`${band}: covers ${c[3]}`)
          // Over a ground just under the threshold it stays under it: a mix, never a sum.
          if (light(c) + (1 - c[3]) * GLOBE_BLOOM_THRESHOLD > GLOBE_BLOOM_THRESHOLD + 1e-6) throw new Error(`${band}: ${light(c)} over the ground`)
        }
      }
    }
  })
  it('one spot is there to see, and more spots are warmer, up to a crowd', () => {
    const warmth = [1, 5, 20, 80].map((n) => at(heatField(crowd(n)), 38, -92)[3])
    expect(warmth[0]).toBeGreaterThan(0.1)
    for (let i = 1; i < warmth.length; i++) expect(warmth[i]).toBeGreaterThan(warmth[i - 1] * 1.2)
  })
  it('keeps the band’s color, and mixes two bands by their activity', () => {
    const [r, g, b, a] = at(heatField(crowd(50)), 38, -92)
    const [br, bg, bb] = lin(BAND_COLOR['40m'])
    expect([r / a, g / a, b / a]).toEqual([br, bg, bb].map((v) => expect.closeTo(v, 4)))
    const mixed = at(heatField([...crowd(30), ...crowd(10, { rgb: [1, 0, 0] })]), 38, -92)
    expect(mixed[0] / mixed[3]).toBeCloseTo((30 * br + 10 * 1) / 40, 4)
  })
  it('is round on the ground at any latitude, meets itself at the dateline, and ends', () => {
    const f = heatField([spot({ lat: 60, lng: 179.5 })])
    expect(at(f, 60, -179.5)[3]).toBeCloseTo(at(f, 60, 178.5)[3], 5)
    expect(at(f, 60, 179.5 - 2 * HEAT_REACH_DEG - 3)[3]).toBe(0)
    expect(at(f, 60, 179.5 - 1.5 * HEAT_REACH_DEG)[3]).toBeGreaterThan(0)
    expect(at(f, 60 + HEAT_REACH_DEG + 1, 179.5)[3]).toBe(0)
    expect(heatField([spot({ lat: 90, lng: 0 })]).px.every(Number.isFinite)).toBe(true)
  })
})

describe('a flare’s blackout and the polar cap', () => {
  const orange = [1, 0.28, 0.03] as const
  const COVER = WASH_LIGHT / light(orange)
  // The flare's own grid, 4° by 5°, and a cap's, 2° by 4°.
  const side = Array.from({ length: 21 }, (_, i) => Array.from({ length: 37 }, (_, k) => ({ lat: i * 4 - 40, lng: k * 5 - 90, rgb: orange }))).flat()
  const cap = Array.from({ length: 15 }, (_, i) => Array.from({ length: 90 }, (_, k) => ({ lat: 60 + i * 2, lng: k * 4 - 180, rgb: orange }))).flat()
  it('is one even veil: the same between its samples as on them, and at the pole where they all meet', () => {
    const f = washField(side)
    for (let lat = -36; lat <= 36; lat += 1) for (let lng = -84; lng <= 84; lng += 1) expect(at(f, lat, lng)[3], `${lat}, ${lng}`).toBeCloseTo(COVER, 3)
    const c = washField(cap)
    for (const lat of [62, 70, 80, 88, 89.5]) expect(at(c, lat, 33)[3], `at ${lat}`).toBeCloseTo(COVER, 3)
  })
  it('the lighter its color the thinner it lies: no more light than WASH_LIGHT over the ground, no more cover than WASH_COVER', () => {
    const yellow = [1, 0.75, 0.22] as const
    const violet = [0.3, 0.08, 0.7] as const
    const covers = [yellow, orange, violet].map((rgb) => at(washField(side.map((p) => ({ ...p, rgb }))), 0, 0))
    for (const c of covers) expect(light(c)).toBeLessThanOrEqual(WASH_LIGHT + 1e-6)
    expect(covers[0][3]).toBeLessThan(covers[1][3])
    expect(covers[2][3]).toBeCloseTo(WASH_COVER, 5)
  })
  it('keeps its color, ends softly past its edge, and is nothing without samples', () => {
    const f = washField(side)
    const [r, g, b, a] = at(f, 0, 0)
    expect([r / a, g / a, b / a]).toEqual(orange.map((v) => expect.closeTo(v, 4)))
    const edge = [90, 92, 94, 97].map((lng) => at(f, 0, lng)[3])
    expect(edge[1]).toBeGreaterThan(0)
    expect(edge[2]).toBeLessThan(edge[0])
    expect(edge[3]).toBe(0)
    expect(washField([]).px.some((v) => v > 0)).toBe(false)
  })
})

describe('the aurora', () => {
  // The oval as the station sends it: every 2°, from 8 %.
  const oval = Array.from({ length: 180 }, (_, i) => [62, 64, 66, 68, 70].map((lat) => ({ lat, lon: i * 2 - 180, prob: 90 }))).flat()
  it('is a band and not dots: smooth from cell to cell, as strong between the points as on them, never over its cap', () => {
    const f = auroraField(oval)
    let step = 0
    for (let y = 1; y < f.h; y++) for (let x = 0; x < f.w; x++) {
      const p = (y * f.w + x) * 4 + 3
      if (f.px[p] > AURORA_COVER + 1e-6) throw new Error(`covers ${f.px[p]}`)
      step = Math.max(step, Math.abs(f.px[p] - f.px[p - f.w * 4]), Math.abs(f.px[p] - f.px[(y * f.w + ((x + 1) % f.w)) * 4 + 3]))
    }
    // Half a degree from cell to cell, at the edge of an oval that goes from nothing to 90 % in one step of NOAA's grid.
    expect(step).toBeLessThan(AURORA_COVER * 0.35)
    expect(at(f, 66, -100)[3]).toBeCloseTo(AURORA_COVER, 5)
    expect(at(f, 67, -99)[3]).toBeCloseTo(AURORA_COVER, 5)
    expect(at(f, 50, -100)[3]).toBe(0)
  })
  it('a chance of 40 % is dimmer than one of 90 %, and there to see', () => {
    const weak = at(auroraField(oval.map((p) => ({ ...p, prob: 40 }))), 66, 0)[3]
    expect(weak).toBeGreaterThan(0.2)
    expect(weak).toBeLessThan(AURORA_COVER * 0.8)
  })
})

describe('on the globe', () => {
  it('a layer is blended over the ground, under the lines and dots, and writes no depth', () => {
    const m = fieldMesh('heat', 0.0025, -2)
    setField(m, heatField(crowd(3)))
    expect([m.material.blending, m.material.premultipliedAlpha, m.material.transparent, m.material.depthWrite]).toEqual([THREE.NormalBlending, true, true, false])
    expect(m.renderOrder).toBeLessThan(0)
  })
  it('puts a picture’s cell where the globe has that place', () => {
    const m = fieldMesh('aurora', 0, -1)
    m.updateMatrixWorld()
    const { position, uv } = m.geometry.attributes
    const v = new THREE.Vector3()
    for (let i = 200; i < position.count; i += 997) {
      v.fromBufferAttribute(position, i).applyMatrix4(m.matrixWorld)
      const lat = uv.getY(i) * 180 - 90
      const lng = uv.getX(i) * 360 - 180
      // three-globe's own placing (polar2Cartesian).
      const [phi, th] = [((90 - lat) * Math.PI) / 180, ((90 - lng) * Math.PI) / 180]
      expect([v.x, v.y, v.z]).toEqual([100 * Math.sin(phi) * Math.cos(th), 100 * Math.cos(phi), 100 * Math.sin(phi) * Math.sin(th)].map((c) => expect.closeTo(c, 3)))
    }
  })
  it('the aurora’s glow on the ground never passes the bloom, and is dimmer than its picture', () => {
    const m = fieldMesh('aurora', 0.01, -1)
    setAurora(m, new THREE.Color(1, 1, 1))
    expect(light((m.material.uniforms.ink.value as THREE.Color).toArray())).toBeLessThan(GLOBE_BLOOM_THRESHOLD)
    expect(m.material.uniforms.strength.value).toBeLessThan(1)
    expect(m.material.uniforms.strength.value).toBeGreaterThan(0)
  })
})
