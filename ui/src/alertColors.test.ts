// The alerts' colors tell apart from each other and from the bands' colors, for normal, red-blind and green-blind
// sight: distances in OKLab (0.02 is just seen side by side), the two kinds of color blindness as Machado, Oliveira and
// Fernandes (2009) model them at full strength.
import { describe, it, expect } from 'vitest'
import { CAP_EDGE_INK, auroraEdgeInk, auroraInk, capInk, flareInk, type Ink } from './alertColors'
import { BAND_COLOR } from './bandColors'

type V3 = [number, number, number]
const SIGHT: Record<string, V3[]> = {
  normal: [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
  redBlind: [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
  greenBlind: [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.01182, 0.04294, 0.968881]],
}
const linear = (c: Ink): V3 => c.map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)) as V3
function oklab(c: Ink, sight: string): V3 {
  const l = linear(c)
  const [r, g, b] = SIGHT[sight].map((row) => Math.max(0, Math.min(1, row[0] * l[0] + row[1] * l[1] + row[2] * l[2])))
  const L = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const M = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const S = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  return [0.2104542553 * L + 0.793617785 * M - 0.0040720468 * S, 1.9779984951 * L - 2.428592205 * M + 0.4505937099 * S, 0.0259040371 * L + 0.7827717662 * M - 0.808675766 * S]
}
const apart = (a: Ink, b: Ink, sight: string) => Math.hypot(...oklab(a, sight).map((v, i) => v - oklab(b, sight)[i]))
const hex = (s: string): Ink => [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16)) as unknown as Ink
const light = (c: Ink) => { const [r, g, b] = linear(c); return 0.2126 * r + 0.7152 * g + 0.0722 * b }

const AURORA = { calm: auroraInk(0), G2: auroraInk(2), G3: auroraInk(3), G4: auroraInk(4) }
const OTHERS = { 'flare fringe': flareInk(5), 'flare middle': flareInk(17.5), 'flare full': flareInk(30), 'polar cap': capInk(3), 'polar cap edge': CAP_EDGE_INK }

describe('the alert colors', () => {
  it('no two alerts look alike, to any of the three eyes', () => {
    for (const sight of Object.keys(SIGHT)) {
      for (const [a, ink] of Object.entries(AURORA)) {
        for (const [b, other] of Object.entries({ ...OTHERS, ...AURORA })) {
          if (a !== b) expect(apart(ink, other, sight), `aurora ${a} and ${b}, ${sight}`).toBeGreaterThan(0.06)
        }
      }
    }
  })
  it('the aurora is not taken for an HF or 6 m band', () => {
    for (const sight of Object.keys(SIGHT)) {
      for (const [a, ink] of Object.entries(AURORA)) {
        for (const band of ['160m', '80m', '60m', '40m', '30m', '20m', '17m', '15m', '12m', '10m', '6m']) {
          expect(apart(ink, hex(BAND_COLOR[band]), sight), `aurora ${a} and ${band}, ${sight}`).toBeGreaterThan(0.045)
        }
      }
    }
  })
  it('CONTROL: the green the aurora had is caught beside 20 m for a red-blind or green-blind eye', () => {
    expect(apart([80, 255, 120], hex(BAND_COLOR['20m']), 'greenBlind')).toBeLessThan(0.1)
    expect(apart([61, 220, 106], hex(BAND_COLOR['20m']), 'normal')).toBeLessThan(0.045)
  })
  it('a stronger storm is a darker aurora: green to deep crimson, calm and G1 alike', () => {
    expect(auroraInk(1)).toEqual(auroraInk(0))
    expect(auroraInk(5)).toEqual(auroraInk(4))
    const steps = [0, 2, 3, 4].map((g) => light(auroraInk(g)))
    for (let i = 1; i < steps.length; i++) expect(steps[i]).toBeLessThan(steps[i - 1] * 0.7)
    const [r, g] = auroraInk(0)
    expect(g).toBeGreaterThan(r)
    const [cr, cg, cb] = auroraInk(5)
    expect(cr).toBeGreaterThan(2 * Math.max(cg, cb))
  })
  it('the edge line and its label stay light enough to read on a dark map, in any storm', () => {
    for (let g = 0; g <= 5; g++) expect((light(auroraEdgeInk(g)) + 0.05) / 0.06, `G${g}`).toBeGreaterThan(4.5)
    expect((light(auroraInk(5)) + 0.05) / 0.06, 'CONTROL: the deep crimson would not').toBeLessThan(4.5)
  })
  it('a flare runs from yellow to red, the polar cap is violet', () => {
    expect(flareInk(5)).toEqual([255, 225, 130])
    expect(flareInk(30)).toEqual([255, 35, 55])
    for (const db of [0, 5, 20]) {
      const [r, g, b] = capInk(db)
      expect(Math.min(r, b)).toBeGreaterThan(1.5 * g)
    }
  })
})
