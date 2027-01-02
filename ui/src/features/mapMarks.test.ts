import { describe, expect, it } from 'vitest'
import { NEED_ORDER, drawRarityRing, markFit, markRank, needColor, presenceFade, rarityInk, spotFade } from './mapMarks'

// The flat maps' marks, and the 3-D globe's with them (components/MapView, components/Globe3D).
describe('what a mark shows on every map', () => {
  it('its age: a decode by its presence, a spot at 10 and 30 minutes', () => {
    expect((['active', 'idle', 'stale'] as const).map(presenceFade)).toEqual([1, 0.75, 0.5])
    expect([0, 599, 600, 1799, 1800, 9000].map(spotFade)).toEqual([1, 1, 0.75, 0.75, 0.5, 0.5])
  })
  it('a rare grid square: violet where there is only water, amber for a sliver of land, nothing for the rest', () => {
    expect(rarityInk('ultraRare')).toBe('#c084fc')
    expect(rarityInk('rare')).toBe('#f5a524')
    expect([rarityInk('common'), rarityInk(null), rarityInk(undefined)]).toEqual([null, null, null])
  })
  it('its ring: dashed, 1.2 px at the map’s scale, and the dash is not left on', () => {
    const did: unknown[] = []
    const ctx = new Proxy({} as Record<string, unknown>, { get: (t, k: string) => (...a: unknown[]) => void did.push([k, ...a, ...(k === 'stroke' ? [t.strokeStyle, t.lineWidth] : [])]) })
    drawRarityRing(ctx as unknown as CanvasRenderingContext2D, 10, 20, 7, '#f5a524', 2)
    expect(did).toEqual([['beginPath'], ['setLineDash', [4, 4]], ['arc', 10, 20, 7, 0, Math.PI * 2], ['stroke', '#f5a524', 2.4], ['setLineDash', []]])
  })
})

describe('how large a mark is on a crowded flat map', () => {
  const FULL = [2.8, 3, 3.5, 4, 5]
  const NEEDED = [5.5, 6.5, 7.5]
  it('under 80 marks on screen: its full size, whatever its square', () => {
    for (const n of [0, 1, 79, 80])
      for (const deg of [1, 2.8, 6, 30]) {
        const fit = markFit(n, deg, 1)
        expect([FULL.map((r) => fit.r(r)), NEEDED.map((r) => fit.r(r, true)), fit.k]).toEqual([FULL, NEEDED, 1])
      }
  })
  it('from 400 on, where a square is 6 px: no mark wider than it, outline and all, on a small map and on a wall display', () => {
    for (const s of [1, 1.4, 1.9])
      for (const n of [400, 1500]) {
        const fit = markFit(n, 6, s)
        for (const r of FULL) expect(2 * fit.r(r * s) + s * fit.k, `${r} at ${s}`).toBeLessThanOrEqual(6 + 1e-9)
        for (const r of NEEDED) expect(2 * fit.r(r * s, true), `needed ${r} at ${s}`).toBeLessThanOrEqual(6 + 1e-9)
      }
  })
  it('close up (a square of 20 px and more, at the map’s scale): the full size again', () => {
    for (const s of [1, 1.9]) {
      const fit = markFit(1500, 20 * s, s)
      expect(FULL.map((r) => fit.r(r * s))).toEqual(FULL.map((r) => r * s))
      expect(NEEDED.map((r) => fit.r(r * s, true))).toEqual(NEEDED.map((r) => r * s))
    }
  })
  it('a needed station never goes under 2.8 px, nor any other under 1.2', () => {
    for (const deg of [0.5, 1, 2.8, 4]) {
      const fit = markFit(3000, deg, 1)
      for (const r of NEEDED) expect(fit.r(r, true)).toBeGreaterThanOrEqual(2.8)
      for (const r of FULL) expect(fit.r(r)).toBeGreaterThanOrEqual(1.2)
    }
  })
  it('from 80 to 400 the marks shrink step by step, never in a jump', () => {
    const at = (n: number) => markFit(n, 4, 1).r(5)
    for (let n = 80; n < 400; n++) {
      expect(at(n + 1)).toBeLessThanOrEqual(at(n))
      expect(at(n) - at(n + 1)).toBeLessThan(0.05)
    }
  })
})

describe('which of several on one point is on top', () => {
  it('the strongest need, then one heard, then one worked', () => {
    const ranks = [...NEED_ORDER.map((n) => markRank(n, true)), markRank(undefined, false), markRank(undefined, true)]
    expect(ranks).toEqual([...ranks].sort((a, b) => a - b))
    expect(new Set(ranks).size).toBe(ranks.length)
    expect(NEED_ORDER[0]).toBe('NewEntity')
  })
  it('a need the map has no color for ranks as the plain dot it is drawn as, under every need that has one', () => {
    for (const tag of ['Wanted', 'NewState', 'NewGrid', 'NewPark'] as const) {
      expect([needColor(tag), markRank(tag, false), markRank(tag, true)], tag).toEqual([null, markRank(undefined, false), markRank(undefined, true)])
      expect(markRank(tag, false), tag).toBeGreaterThan(markRank('Confirm', false))
    }
  })
})
