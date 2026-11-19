// THE SPACE BUDGET FILE (space-budget.json), held to the spec it encodes. The numbers are measured and asserted by
// the space probe in real Chrome (ui/probe/space-probe.mjs, `scripts/browser-probe --desktop space`); this guards
// the file the probe reads, so a hand edit cannot quietly relax the budget or loosen a floor's allowances.
//
// The budget is the UI redesign spec's table: content share at least 62 / 72 / 82 % in FT and the other digital
// cockpits, 56 / 66 / 78 % in Phone and CW, 82 / 87 / 90 % elsewhere (1366×768 / 1920×1080 / 3440×1440 and 4K), and
// at most 2 % unallocated on any screen. A screen's FLOOR is its measured baseline until a redesign step marks it
// `enforce`, after which the probe holds it to the budget itself.
import { describe, expect, it } from 'vitest'
import doc from './space-budget.json'

type Floor = { content: number; unalloc: number; top: number; bottom: number; strips: Record<string, number>; tails: number; tailPx: number }
type Screen = { kind: 'digital' | 'voice' | 'other'; enforce: boolean; floors: Record<string, Floor> }
const screens = doc.screens as Record<string, Screen>

describe('space-budget.json', () => {
  it("is the spec's budget, unrelaxed", () => {
    expect(doc.budget).toEqual({
      digital: { laptop: 62, fhd: 72, wide: 82 },
      voice: { laptop: 56, fhd: 66, wide: 78 },
      other: { laptop: 82, fhd: 87, wide: 90 },
      unallocMax: 2,
    })
  })

  it('keeps its regression allowances tight', () => {
    expect(doc.tolerancePts).toBeLessThanOrEqual(1.5)
    expect(doc.chromeSlackPx).toBeLessThanOrEqual(8)
    expect(doc.tailSlackPx).toBeLessThanOrEqual(16)
  })

  it('has every screen at every spec size, each floor whole', () => {
    const sizes = ['1366×768', '1920×1080', '3840×2160 @150 % maximised', '3440×1440', '3840×1600', '3840×2160', '5120×2160']
    expect(Object.keys(screens).length).toBeGreaterThan(0)
    for (const [view, s] of Object.entries(screens)) {
      expect(['digital', 'voice', 'other'], view).toContain(s.kind)
      expect(Object.keys(s.floors).sort(), view).toEqual([...sizes].sort())
      for (const [size, f] of Object.entries(s.floors)) {
        for (const k of ['content', 'unalloc', 'top', 'bottom', 'tails', 'tailPx'] as const) expect(Number.isFinite(f[k]), `${view} ${size} ${k}`).toBe(true)
        expect(f.content + f.unalloc, `${view} ${size}`).toBeLessThanOrEqual(100)
      }
    }
  })

  it('places each screen in its spec kind', () => {
    const kinds = Object.fromEntries(Object.entries(screens).map(([v, s]) => [v, s.kind]))
    for (const v of ['operate', 'chat', 'rtty', 'psk', 'jtty', 'js8', 'sstv', 'aprs']) expect(kinds[v], v).toBe('digital')
    for (const v of ['phone', 'cw']) expect(kinds[v], v).toBe('voice')
    for (const [v, k] of Object.entries(kinds)) if (!['operate', 'chat', 'rtty', 'psk', 'jtty', 'js8', 'sstv', 'aprs', 'phone', 'cw'].includes(v)) expect(k, v).toBe('other')
  })
})
