import { describe, it, expect } from 'vitest'
import { decollideLabels, placeCalls } from './mapLabels'

// Row height the map's satellite labels use (10 px font + breathing room).
const H = 12
const TOP = 6
const BOTTOM = 494

describe('decollideLabels (band-map push-down/compress-up, adapted to 2-D)', () => {
  it('non-colliding labels keep their anchor y (x-disjoint neighbours included)', () => {
    const boxes = [
      { x: 10, w: 30, y: 50 },
      { x: 200, w: 30, y: 52 }, // same height but x-disjoint — no collision
      { x: 10, w: 30, y: 100 }, // same column, far apart vertically
    ]
    expect(decollideLabels(boxes, H, TOP, BOTTOM)).toEqual([50, 52, 100])
  })

  it('an x-overlapping pair pushes the lower label down clear of the upper', () => {
    const boxes = [
      { x: 10, w: 40, y: 50 },
      { x: 30, w: 40, y: 54 },
    ]
    expect(decollideLabels(boxes, H, TOP, BOTTOM)).toEqual([50, 62])
  })

  it('a three-label pile becomes a chain, returned in INPUT order', () => {
    const boxes = [
      { x: 12, w: 40, y: 51 },
      { x: 10, w: 40, y: 50 },
      { x: 14, w: 40, y: 52 },
    ]
    expect(decollideLabels(boxes, H, TOP, BOTTOM)).toEqual([62, 50, 74])
  })

  it('a pile at the bottom edge clamps and compresses UP (band-map pass 2)', () => {
    const boxes = [
      { x: 10, w: 40, y: 490 },
      { x: 12, w: 40, y: 491 },
    ]
    // Forward pass → [490, 502]; 502 breaches the bottom bound → clamp to 494
    // and compress the chain above it.
    expect(decollideLabels(boxes, H, TOP, BOTTOM)).toEqual([482, 494])
  })
})

describe('placeCalls: a call is written only where there is room', () => {
  const call = (text: string, rank: number, x: number, y: number) => ({ text, rank, box: { x0: x, y0: y - 6, x1: x + 30, y1: y + 6 } })
  const apart = (calls: { box: { x0: number; y0: number; x1: number; y1: number } }[]) =>
    calls.every(({ box: a }, i) => calls.slice(i + 1).every(({ box: b }) => a.x1 <= b.x0 || b.x1 <= a.x0 || a.y1 <= b.y0 || b.y1 <= a.y0))
  it('with room for all, all are written', () => {
    const all = [call('B', 3, 10, 10), call('A', 0, 41, 10), call('C', 5, 10, 23)]
    expect(placeCalls(all).map((c) => c.text).sort()).toEqual(['A', 'B', 'C'])
  })
  it('of two that collide the stronger need is written, whichever came first', () => {
    const [strong, weak] = [call('A', 0, 10, 10), call('B', 3, 30, 15)]
    expect(placeCalls([weak, strong])).toEqual([strong])
    expect(placeCalls([strong, weak])).toEqual([strong])
  })
  it('of two alike the same one stays, in whatever order the stations come', () => {
    const [a, b] = [call('K1AA', 3, 10, 10), call('K1AB', 3, 30, 15)]
    expect(placeCalls([a, b])).toEqual([a])
    expect(placeCalls([b, a])).toEqual([a])
  })
  it('the selected station’s is always written, and the others keep off it', () => {
    const [picked, strong] = [call('SEL', -1, 10, 10), call('A', 0, 12, 12)]
    expect(placeCalls([strong, picked])).toEqual([picked])
  })
  it('in a heap of 600 none overlaps another, and a strong one left out was left out for one as strong', () => {
    const heap = Array.from({ length: 600 }, (_, i) => call(`K${i}`, i % 6, (i * 37) % 300, (i * 53) % 200))
    const kept = placeCalls(heap)
    expect(kept.length).toBeGreaterThan(20)
    expect(apart(kept)).toBe(true)
    for (const c of heap.filter((h) => !kept.includes(h))) expect(kept.some((k) => k.rank <= c.rank && !apart([k, c]))).toBe(true)
  })
})
