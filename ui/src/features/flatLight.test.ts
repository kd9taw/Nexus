// The aurora and the polar cap as light on the flat maps: what the pictures hold, and that a map shows each place's light
// at that place. No canvas here: the pictures are numbers until the map lays them (MapView.light.test.tsx).
import { describe, expect, it } from 'vitest'
import { AURORA_LIGHT, CAP_LIGHT, auroraLight, capLight, lightOnFlat, lightOnRound, type LightPicture } from './flatLight'
import { auroraLightInks, capInk, type Ink } from '../alertColors'
import { makeProjection, type MapView3 } from '../mapGeo'
import type { Field } from './earthFields'

const ME = { lat: 42.5, lon: -89 }
const HOME: MapView3 = { zoom: 1, rotate: null, panX: 0, panY: 0 }
/** An oval round both poles, `prob` % on NOAA's 2° grid. */
const oval = (prob: number, from = 62, to = 72) => {
  const out: { lat: number; lon: number; prob: number }[] = []
  for (let lat = from; lat <= to; lat += 2) for (let lon = -180; lon < 180; lon += 2) out.push({ lat, lon, prob }, { lat: -lat, lon, prob })
  return out
}
const at = (f: Field, lat: number, lon: number) => {
  const k = (Math.floor((lat + 90) / 180 * f.h) * f.w + Math.floor((lon + 180) / 360 * f.w)) * 4
  return [...f.px.slice(k, k + 4)]
}
/** The color a cell shows, where it shows one. */
const ink = ([r, g, b, a]: number[]) => [r / a, g / a, b / a]
const between = (c: number[], inks: Ink[]) => c.every((v, i) => v * 255 >= Math.min(...inks.map((k) => k[i])) - 1 && v * 255 <= Math.max(...inks.map((k) => k[i])) + 1)

describe('the aurora’s light', () => {
  for (const pale of [false, true])
    it(`never goes past its strength or its inks, however many points lie on a place (${pale ? 'light' : 'dark'} map)`, () => {
      for (const g of [0, 2, 3, 5]) {
        const many = [...oval(100), ...oval(100), ...oval(100), ...oval(30)]
        const f = auroraLight(many, g, pale)
        const inks = Object.values(auroraLightInks(g, pale))
        let most = 0
        for (let k = 0; k < f.px.length; k += 4) {
          const c = [...f.px.slice(k, k + 4)]
          most = Math.max(most, c[3])
          if (c[3] > 0.01 && !between(ink(c), inks)) throw new Error(`G${g}: ${ink(c).map((v) => v * 255)}`)
        }
        expect(most, `G${g}`).toBeCloseTo(AURORA_LIGHT[pale ? 'pale' : 'dark'], 5)
      }
    })

  it('is where the grid has a chance and nowhere else, fainter for a smaller one', () => {
    const f = auroraLight(oval(80), 0, false)
    for (const lat of [66, 68, -66]) expect(at(f, lat, -100)[3], `${lat}`).toBeGreaterThan(0.5)
    for (const lat of [57, 77, 0, 89, -57]) expect(at(f, lat, -100), `${lat}`).toEqual([0, 0, 0, 0])
    const weak = at(auroraLight(oval(20), 0, false), 67, 10)[3]
    expect(weak).toBeGreaterThan(0.1)
    expect(weak).toBeLessThan(at(f, 67, 10)[3] * 0.5)
    expect(auroraLight([], 0, false).px.some((v) => v > 0)).toBe(false)
    expect(at(auroraLight([...oval(20), ...oval(20), ...oval(20)], 0, false), 67, 10)[3], 'three points on a place are no more chance').toBe(weak)
  })

  it('takes the storm’s color, with the green foot at its edge from G3', () => {
    const [r0, g0] = ink(at(auroraLight(oval(50), 0, false), 67, 0))
    expect(g0).toBeGreaterThan(r0)
    const storm = auroraLight(oval(50), 4, false)
    const [r4, g4] = ink(at(storm, 67, 0))
    expect(r4).toBeGreaterThan(2 * g4)
    const [re, ge] = ink(at(auroraLight(oval(9), 4, false), 67, 0))
    expect(ge, 'where the chance is small').toBeGreaterThan(re)
  })
})

describe('the polar cap’s light', () => {
  const cap = (db30: number) => {
    const out: { lat: number; lon: number; db30: number }[] = []
    for (let lat = 62; lat <= 88; lat += 2) for (let lon = -180; lon < 180; lon += 4) out.push({ lat, lon, db30 })
    return out
  }
  it('is stronger with the absorption, never past its strength, and even where the grid’s points meet at the pole', () => {
    const [faint, full] = [cap(1), [...cap(30), ...cap(30)]].map(capLight)
    for (const [lat, lon] of [[70, 0], [80, 90], [88, -170]]) {
      expect(at(full, lat, lon)[3]).toBeCloseTo(CAP_LIGHT, 5)
      expect(at(faint, lat, lon)[3]).toBeGreaterThan(0.1)
      expect(at(faint, lat, lon)[3]).toBeLessThan(CAP_LIGHT * 0.5)
      ink(at(faint, lat, lon)).forEach((v, i) => expect(v * 255).toBeCloseTo(capInk(1)[i], 0))
    }
  })
  it('ends with the grid: within 3° of its last point', () => {
    const f = capLight(cap(5))
    expect(at(f, 58.5, 0)[3]).toBe(0)
    expect(at(f, -75, 0)[3]).toBe(0)
  })
})

describe('on the map', () => {
  const f = auroraLight(oval(90).filter((p) => p.lat > 0 && p.lon >= -140 && p.lon <= -60), 0, false)
  it('the flat map’s picture has north at its top', () => {
    const p = lightOnFlat(f)
    const a = (lat: number, lon: number) => p.px[(Math.floor((90 - lat) / 180 * p.h) * p.w + Math.floor((lon + 180) / 360 * p.w)) * 4 + 3]
    expect(a(67, -100)).toBeGreaterThan(100)
    expect(a(-67, -100)).toBe(0)
    expect(a(67, 100)).toBe(0)
  })
  /** The opacity the map shows at a place on screen: bilinear, as the canvas lays it. */
  const shown = (p: LightPicture & { step: number }, x: number, y: number) => {
    const [u, v] = [x / p.step - 0.5, y / p.step - 0.5]
    const [i, j] = [Math.floor(u), Math.floor(v)]
    let sum = 0
    for (const [di, dj] of [[0, 0], [1, 0], [0, 1], [1, 1]]) sum += (p.px[((j + dj) * p.w + i + di) * 4 + 3] ?? 0) * (di ? u - i : 1 - u + i) * (dj ? v - j : 1 - v + j)
    return sum / 255
  }
  for (const kind of ['globe', 'aeqd'] as const)
    for (const zoom of [1, 8])
      it(`each place’s light stands at that place (${kind}, zoom ${zoom})`, () => {
        const [w, h] = [900, 600]
        const proj = makeProjection(kind, { lat: 60, lon: -100 }, w, h, { ...HOME, zoom })
        const p = lightOnRound(f, proj, kind, w, h)
        expect(p.w * p.step).toBeGreaterThanOrEqual(w)
        expect(p.h * p.step).toBeGreaterThanOrEqual(h)
        let seen = 0
        for (let lat = 50; lat <= 80; lat += 3)
          for (let lon = -160; lon <= -40; lon += 10) {
            const q = proj([lon, lat])!
            if (q[0] < 20 || q[1] < 20 || q[0] > w - 20 || q[1] > h - 20) continue
            seen++
            expect(Math.abs(shown(p, q[0], q[1]) - at(f, lat, lon)[3]), `${lat} ${lon}`).toBeLessThan(AURORA_LIGHT.dark * (zoom === 1 ? 0.4 : 0.13))
          }
        expect(seen, 'CONTROL: places on screen').toBeGreaterThan(zoom === 1 ? 80 : 4)
      })
  it('costs no more on a big screen or close in: some 25,000 values at most', () => {
    for (const kind of ['globe', 'aeqd', 'street'] as const)
      for (const zoom of [1, 3, 30]) {
        const p = lightOnRound(f, makeProjection(kind === 'street' ? 'aeqd' : kind, ME, 2560, 1400, { ...HOME, zoom }), kind, 2560, 1400)
        expect(p.w * p.h, `${kind} ${zoom}`).toBeLessThan(75_000)
        expect(p.worked, `${kind} ${zoom}`).toBeLessThan(28_000)
      }
  })
  it('goes on a little past the round maps’ edge, so that the smoothing does not darken it', () => {
    for (const kind of ['globe', 'aeqd'] as const) {
      // The oval's middle is at the globe's top edge, and all round the beam map's.
      const proj = makeProjection(kind, kind === 'globe' ? { lat: -23, lon: -100 } : { lat: -67, lon: 80 }, 900, 600, HOME)
      const p = lightOnRound(f, proj, kind, 900, 600)
      const r = kind === 'globe' ? proj.scale() : proj.scale() * Math.PI
      const a = (d: number) => p.px[(Math.floor((300 - d) / p.step) * p.w + Math.floor(450 / p.step)) * 4 + 3]
      expect(a(r - p.step * 0.4), `CONTROL ${kind}: lit at the edge`).toBeGreaterThan(20)
      expect(a(r + p.step * 0.8), kind).toBeGreaterThan(40)
      expect(a(r + p.step * 4), kind).toBe(0)
    }
  })
  it('nothing is lit beyond the globe’s rim that is not lit at it', () => {
    const proj = makeProjection('globe', { lat: 0, lon: 80 }, 900, 600, HOME)
    expect(lightOnRound(f, proj, 'globe', 900, 600).px.some((v) => v > 0)).toBe(false)
  })
})
