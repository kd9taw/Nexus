import { describe, expect, it } from 'vitest'
import { drawRarityRing, presenceFade, rarityInk, spotFade } from './mapMarks'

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
