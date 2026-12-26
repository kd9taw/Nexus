// WHERE THE CALLSIGN TAG STANDS (features/ownStationTag): above the ring where it can, on another side where a spot is
// in the way, further out where every side is taken, and never on a spot.
import { describe, expect, it } from 'vitest'
import { drawOwnTag, ownTagSize, placeOwnTag, type Box, type Mark, type OwnTag } from './ownStationTag'

const MAP = { w: 700, h: 400 }
const AT = [350, 200] as const
const SIZE = ownTagSize(50, 1)
const place = (over: Partial<Parameters<typeof placeOwnTag>[0]> = {}) =>
  placeOwnTag({ at: AT, size: SIZE, map: MAP, s: 1, marks: [], panels: [], words: [], ...over })
const gap = (b: Box, m: Mark) => Math.hypot(Math.max(b.x0 - m.x, 0, m.x - b.x1), Math.max(b.y0 - m.y, 0, m.y - b.y1)) - m.r
const side = (o: OwnTag | null) => {
  const b = o!.tag!.box
  return b.y1 < AT[1] - 5 && b.x0 < AT[0] && b.x1 > AT[0] ? 'above' : b.x0 > AT[0] ? 'right' : b.x1 < AT[0] ? 'left' : 'other'
}
/** A crowd of spots filling a disc round the station, with the station itself in the clear or not. */
const crowd = (radius: number, step = 12): Mark[] => {
  const out: Mark[] = []
  for (let x = -radius; x <= radius; x += step)
    for (let y = -radius; y <= radius; y += step) if (Math.hypot(x, y) <= radius) out.push({ x: AT[0] + x, y: AT[1] + y, r: 4 })
  return out
}

describe('placeOwnTag', () => {
  it('stands above the ring on a clear map', () => {
    expect(side(place())).toBe('above')
  })
  it('a spot above sends it to the right, and one there as well to the left', () => {
    const above = { x: 350, y: 176, r: 4 }
    const right = { x: 400, y: 200, r: 4 }
    expect(side(place({ marks: [above] }))).toBe('right')
    expect(side(place({ marks: [above, right] }))).toBe('left')
  })
  it('a ring label or a panel moves it as a spot does', () => {
    const box = { x0: 340, y0: 170, x1: 360, y1: 184 }
    expect(side(place({ words: [box] }))).toBe('right')
    expect(side(place({ panels: [box] }))).toBe('right')
  })
  it('with every side taken it goes out past the crowd, on a longer leader, clear of every spot', () => {
    const marks = crowd(90)
    const o = place({ marks })!
    expect(o.tag, 'the tag is always drawn while it fits anywhere').not.toBeNull()
    for (const m of marks) expect(gap(o.tag!.box, m)).toBeGreaterThanOrEqual(2)
    const { box } = o.tag!
    expect(Math.hypot((box.x0 + box.x1) / 2 - AT[0], (box.y0 + box.y1) / 2 - AT[1])).toBeGreaterThan(90)
  })
  it('the leader stops at a spot it has to pass, and goes on behind it', () => {
    // A closed ring of spots round the station, no near side free: there is no way out between them.
    const wall = Array.from({ length: 24 }, (_, i) => ({ x: AT[0] + 40 * Math.cos((i * Math.PI) / 12), y: AT[1] + 40 * Math.sin((i * Math.PI) / 12), r: 7 }))
    const o = place({ marks: [...wall, ...crowd(30)] })!
    expect(o.tag).not.toBeNull()
    expect(o.leader.length).toBeGreaterThan(1)
  })
  it('the ring stops at a name it would run through', () => {
    const clear = place()!
    const name = { x0: AT[0] + 3, y0: AT[1] - 7, x1: AT[0] + 50, y1: AT[1] + 7 }
    const o = place({ words: [name] })!
    const drawn = (t: OwnTag) => t.arcs.reduce((n, [a, b]) => n + b - a, 0)
    expect(drawn(clear)).toBeCloseTo(2 * Math.PI)
    expect(drawn(o)).toBeLessThan(2 * Math.PI - 1)
    expect(drawn(o)).toBeGreaterThan(Math.PI / 2)
  })
  it('stays where it went while that place is free, and comes home when a side clears', () => {
    const marks = crowd(90)
    const first = place({ marks })!.tag!
    // A new spot opposite would make another way out look as good: it stays.
    const again = place({ marks: [...marks, { x: 20, y: 20, r: 4 }], last: { ux: 1, uy: 0, reach: 130 } })!.tag!
    expect(again.spot).toEqual({ ux: 1, uy: 0, reach: 130 })
    expect(side(place({ last: first.spot }))).toBe('above')
  })
  it('words give way before it is left off, spots never do', () => {
    const everywhere = { x0: 0, y0: 0, x1: MAP.w, y1: MAP.h }
    expect(place({ words: [everywhere] })!.tag).not.toBeNull()
    const full = place({ marks: crowd(600, 14) })!
    expect(full.tag).toBeNull()
    expect(full.ring).toBeGreaterThan(0)
  })
  it('keeps off the base map’s own letters beside the ring, and goes no further out for them', () => {
    const above = { x0: 340, y0: 170, x1: 360, y1: 184 }
    expect(side(place({ letters: [above] }))).toBe('right')
    const everywhere = { x0: 0, y0: 0, x1: MAP.w, y1: MAP.h }
    expect(side(place({ letters: [everywhere] }))).toBe('above')
    expect(place({ letters: [everywhere], marks: crowd(90) })!.tag).toEqual(place({ marks: crowd(90) })!.tag)
  })
  it('stays inside the map beside every edge, a long call and Larger text included', () => {
    const size = ownTagSize(120 * 1.25, 1.25)
    for (const at of [[2, 2], [698, 2], [2, 398], [698, 398], [350, 1], [350, 399]] as const) {
      const b = place({ at, size })!.tag!.box
      expect(b.x0 >= 0 && b.y0 >= 0 && b.x1 <= MAP.w && b.y1 <= MAP.h, String(at)).toBe(true)
    }
  })
  describe('with an opening on the map', () => {
    const under = (x0: number, y0: number, x1: number, y1: number) => (b: Box) => b.x0 < x1 && x0 < b.x1 && b.y0 < y1 && y0 < b.y1
    const right = under(AT[0], 0, MAP.w, MAP.h)
    it('every side taken by spots: it goes out off the wedge, also from a place an opening has come to since', () => {
      const marks = crowd(60)
      const onWedge = (b: Box) => (right(b) ? 0.6 : 0)
      const last = { ux: 1, uy: 0, reach: 130 }
      expect(place({ marks, last })!.tag!.spot, 'CONTROL: with no opening it stays').toEqual(last)
      for (const was of [null, last]) expect(right(place({ marks, onWedge, last: was })!.tag!.box)).toBe(false)
    })
    it('of two places as good, the one that covers less', () => {
      const up = under(0, 0, MAP.w, AT[1])
      expect(up(place({ marks: crowd(60) })!.tag!.box), 'CONTROL: with no opening it goes up').toBe(true)
      expect(up(place({ marks: crowd(60), onWedge: (b) => (up(b) ? 0.15 : 0) })!.tag!.box)).toBe(false)
    })
    it('however far out the first place off it is', () => {
      const wide = under(AT[0] - 250, 0, MAP.w, MAP.h)
      for (const marks of [[], crowd(60)]) expect(wide(place({ marks, onWedge: (b) => (wide(b) ? 0.6 : 0) })!.tag!.box)).toBe(false)
    })
    it('words give way before the wedge does, and with the wedge everywhere it is still drawn', () => {
      const words = [{ x0: 0, y0: 0, x1: AT[0], y1: MAP.h }]
      for (const marks of [[], crowd(60)]) {
        expect(right(place({ marks, words, onWedge: (b) => (right(b) ? 0.6 : 0) })!.tag!.box)).toBe(false)
        expect(place({ marks, words, onWedge: () => 0.6 })!.tag).not.toBeNull()
      }
    })
    it('a sliver of the wedge under a near side is better than a longer leader', () => {
      const near = under(AT[0] - 60, AT[1] - 40, AT[0] + 60, AT[1] + 40)
      const reach = (share: number) => place({ onWedge: (b) => (near(b) ? share : 0) })!.tag!.spot.reach
      expect(reach(0.06)).toBeLessThan(20)
      expect(reach(0.12)).toBeGreaterThan(20)
    })
    it('it keeps the side it has until another covers clearly less', () => {
      const above = (b: Box) => b.y1 < AT[1] - 5 && b.x0 < AT[0] && b.x1 > AT[0]
      const last = place()!.tag!.spot
      const y = (share: number) => above(place({ last, onWedge: (b) => (above(b) ? share : 0.03) })!.tag!.box)
      expect(y(0.06)).toBe(true)
      expect(y(0.1)).toBe(false)
    })
  })
  it('a station off the map has no mark', () => {
    expect(place({ at: [-1, 200] })).toBeNull()
    expect(place({ at: [350, 401] })).toBeNull()
  })
  it('the ring opens round a spot in the station’s own grid square', () => {
    const own = { x: 350, y: 200, r: 6 }
    expect(place({ marks: [own] })!.ring).toBeGreaterThan(own.r + 2)
    expect(place()!.ring).toBe(6)
  })
})

describe('drawOwnTag', () => {
  it('stops the ring and the leader at every spot they meet', () => {
    const marks = [{ x: 350, y: 200, r: 4 }, { x: 362, y: 203, r: 4 }, ...crowd(90).filter((m) => Math.hypot(m.x - 350, m.y - 200) > 20)]
    const strokes: [number, number][] = []
    let texts = 0
    let path: [number, number][] = []
    const ctx = new Proxy({} as Record<string, unknown>, {
      get: (t, k) => {
        if (k in t) return t[k as string]
        return (...a: never[]) => {
          const n = a as number[]
          if (k === 'beginPath') path = []
          if (k === 'moveTo') path.push([n[0], n[1]])
          if (k === 'lineTo') {
            const [px, py] = path[path.length - 1]
            for (let i = 1; i <= 200; i++) path.push([px + ((n[0] - px) * i) / 200, py + ((n[1] - py) * i) / 200])
          }
          if (k === 'arc') for (let i = 0; i <= 200; i++) path.push([n[0] + n[2] * Math.cos(n[3] + ((n[4] - n[3]) * i) / 200), n[1] + n[2] * Math.sin(n[3] + ((n[4] - n[3]) * i) / 200)])
          if (k === 'stroke' || k === 'fill') strokes.push(...path)
          if (k === 'fillText') texts++
        }
      },
      set: (t, k, v) => ((t[k as string] = v), true),
    }) as unknown as CanvasRenderingContext2D
    const own = place({ marks })!
    expect(own.dot, 'a spot stands on the dot').toBe(false)
    expect(own.arcs.length, 'a spot meets the ring').toBeGreaterThan(0)
    drawOwnTag(ctx, own, 'W1ABC', { s: 1, k: 1, ink: '#fff', paper: '#000' })
    expect(strokes.length).toBeGreaterThan(1000)
    for (const m of marks) expect(Math.min(...strokes.map(([x, y]) => Math.hypot(x - m.x, y - m.y)))).toBeGreaterThan(m.r)
    expect(texts).toBe(1)
  })
  it('a busy map is placed in well under a frame', () => {
    const marks = Array.from({ length: 2000 }, (_, i) => ({ x: (i * 137.5) % 700, y: (i * 71.3) % 400, r: 4 }))
    const t0 = performance.now()
    for (let i = 0; i < 20; i++) place({ marks })
    expect((performance.now() - t0) / 20).toBeLessThan(30)
  })
})
