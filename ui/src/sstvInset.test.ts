// The reply inset's geometry: the other station's picture, small, in one corner of the reply.
import { describe, it, expect } from 'vitest'
import { insetRect, INSET_CORNERS, INSET_FRACTION } from './sstvInset'

describe('insetRect', () => {
  it('fits a third of the raster width and keeps the received picture’s aspect', () => {
    const r = insetRect(320, 256, 320, 256, 'br')
    expect(r.w).toBe(Math.round(320 * INSET_FRACTION))
    expect(Math.abs(r.w / r.h - 320 / 256)).toBeLessThan(0.02)
  })

  it('a tall received picture is bounded by height instead, never taller than a third', () => {
    const r = insetRect(320, 256, 240, 320, 'br')
    expect(r.h).toBe(Math.round(256 * INSET_FRACTION))
    expect(r.w).toBeLessThan(Math.round(320 * INSET_FRACTION))
  })

  it('sits inside the raster, border included, in the corner it is asked for', () => {
    for (const [W, H] of [[320, 256], [320, 240], [640, 496], [800, 616]] as const) {
      for (const c of INSET_CORNERS) {
        const r = insetRect(W, H, 320, 256, c)
        // The border is drawn outside the picture's rectangle; all of it stays on the raster.
        expect(r.x - r.border).toBeGreaterThanOrEqual(0)
        expect(r.y - r.border).toBeGreaterThanOrEqual(0)
        expect(r.x + r.w + r.border).toBeLessThanOrEqual(W)
        expect(r.y + r.h + r.border).toBeLessThanOrEqual(H)
        for (const v of [r.x, r.y, r.w, r.h, r.border]) expect(Number.isInteger(v)).toBe(true)
        const right = r.x + r.w / 2 > W / 2
        const bottom = r.y + r.h / 2 > H / 2
        expect(right).toBe(c === 'tr' || c === 'br')
        expect(bottom).toBe(c === 'bl' || c === 'br')
      }
    }
  })

  it('the border is at least two pixels, so the inset edge survives the demod', () => {
    expect(insetRect(320, 240, 320, 256, 'tl').border).toBeGreaterThanOrEqual(2)
  })
})
