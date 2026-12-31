// What the station paint keeps apart: names off the operator's own mark, off the panels and off each other, and which
// names go first (features/aprsMapDraw; where the marks stand is aprsMapView.test.ts).
import { beforeAll, describe, expect, it } from 'vitest'
import type { AprsStation } from '../api'
import { arrowOf, drawAprsStations, stationR, type StationPaint } from './aprsMapDraw'

beforeAll(() => {
  ;(globalThis as unknown as { Path2D: unknown }).Path2D ??= class {}
})
const NOW = 1_790_000_000
const st = (call: string, over: Partial<AprsStation> = {}): AprsStation =>
  ({ call, lat: 42, lon: -89, symbolTable: '/', symbolCode: '-', kind: 'position', text: '', speedKnots: null, courseDeg: null, path: [], posFrom: { atUnix: NOW, how: 'heard', by: null, path: [] }, rfLast: { atUnix: NOW, how: 'heard', by: null, path: [] }, raw: '', lastHeardUnix: NOW, lastRfUnix: NOW, lastInetUnix: null, sourceKind: 'rf', packets: 1, firstHeardUnix: NOW, wx: null, ...over }) as AprsStation
/** Paint these, each at its place, and answer the names lettered: their boxes, 6 px a character. */
function paint(at: [AprsStation, number, number][], over: Partial<StationPaint> = {}) {
  const names: { text: string; x0: number; x1: number; y0: number; y1: number }[] = []
  const ctx = new Proxy({} as Record<string | symbol, unknown>, {
    get: (t, k) => (k in t ? t[k] : k === 'measureText' ? (x: string) => ({ width: x.length * 6 }) : () => {}),
  }) as unknown as CanvasRenderingContext2D
  drawAprsStations(ctx, {
    stations: at.map(([a, x, y]) => ({ a, x, y, r: stationR(a, false, true, 1) })), groups: [], heard: at.map(([a]) => a), selected: null, labels: true, symbols: true,
    place: () => null, map: { w: 900, h: 600 }, s: 1, nowSec: NOW, fadeAfterMin: 20, ttlMin: 60, opacity: 1, units: 'imperial', me: { lat: 42.1, lon: -89 }, mePx: null, keepOff: [],
    ink: (_t, f) => f, letter: (text, x, y) => names.push({ text, x0: x, x1: x + text.length * 6, y0: y - 6, y1: y + 6 }), ...over,
  })
  return names
}

describe('the names on the APRS map', () => {
  it('never stand over the operator’s own mark', () => {
    // The station is just left of the operator, so its name's first place, on its right, is over the mark.
    const alone = paint([[st('W9AAA'), 400, 300]])[0]
    expect(alone.x0).toBeGreaterThan(400)
    const [n] = paint([[st('W9AAA'), 400, 300]], { mePx: [440, 300] })
    const gap = Math.hypot(Math.max(n.x0 - 440, 0, 440 - n.x1), Math.max(n.y0 - 300, 0, 300 - n.y1))
    expect(gap).toBeGreaterThan(10)
  })
  it('keep off a panel', () => {
    const panel = { x0: 412, y0: 250, x1: 520, y1: 350 }
    const [n] = paint([[st('W9AAA'), 390, 300]], { keepOff: [panel] })
    expect(n.x1 <= panel.x0 || n.x0 >= panel.x1 || n.y1 <= panel.y0 || n.y0 >= panel.y1).toBe(true)
  })
  it('never cover an arrow, its own station’s included', () => {
    // East-bound: the name's first place is on the right, where the arrow is.
    const car = st('W9CAR-9', { speedKnots: 20, courseDeg: 90 })
    const [n] = paint([[car, 400, 300]])
    const tip = arrowOf({ a: car, x: 400, y: 300, r: stationR(car, false, true, 1) }, 1)!.head
    expect(tip.x).toBeGreaterThan(410)
    expect(Math.hypot(Math.max(n.x0 - tip.x, 0, tip.x - n.x1), Math.max(n.y0 - tip.y, 0, tip.y - n.y1))).toBeGreaterThanOrEqual(tip.r)
  })
  it('go to what the radio heard before what the internet reports, and give a moving one’s speed', () => {
    const inet = st('N0NET', { sourceKind: 'inet', speedKnots: 30, courseDeg: 10, lastHeardUnix: NOW + 5 })
    const all = paint([[inet, 100, 100], [st('W9AAA'), 300, 300], [st('W9CAR-9', { speedKnots: 20, courseDeg: 90 }), 500, 300]]).map((n) => n.text)
    expect(all).toEqual(['W9CAR-9', '23 mph', 'W9AAA', 'N0NET'])
  })
})

describe('the words on the picked station’s path', () => {
  it('stand clear of every station’s mark where there is room, and still show where there is none', () => {
    const [sel, other] = [st('W9SEL', { lat: 42 }), st('W9BBB', { lat: 42.05 })]
    const place = (ll: { lat: number }): [number, number] => [400, ll.lat === 42 ? 200 : ll.lat === 42.05 ? 286 : 400]
    const at = (more: [AprsStation, number, number][]) =>
      paint([[sel, 400, 200], ...more], { heard: [sel], selected: 'W9SEL', mePx: [400, 400], place, labels: false }).find((n) => / · direct$/.test(n.text))!
    // Where the words stand on an open map is just where this one is.
    const alone = at([])
    const [x, y] = [alone.x0, (alone.y0 + alone.y1) / 2] // they are lettered from their middle
    const moved = at([[other, x, y]])
    expect([moved.x0, moved.y0]).not.toEqual([alone.x0, alone.y0])
    const wide = moved.text.length * 3
    expect(Math.hypot(Math.max(moved.x0 - wide - x, 0, x - moved.x0 - wide), Math.max(moved.y0 - y, 0, y - moved.y1))).toBeGreaterThan(9)
    const crowd = Array.from({ length: 400 }, (_, i) => [st(`N${i}`), (i % 20) * 45, Math.floor(i / 20) * 30] as [AprsStation, number, number])
    expect(at(crowd)).toBeTruthy()
  })
  it('stand clear of the panels too where no place is clear of both, and cross marks instead', () => {
    // A small map with the "Want streets here?" bar along its top, and marks all round a station near it.
    const bar = { x0: 48, y0: 8, x1: 733, y1: 47 }
    const marks = [[359, 67], [381, 113], [334, 109], [238, 132], [243, 134], [391, 131], [410, 139], [444, 106], [469, 79], [470, 50], [464, 169], [495, 174], [329, 181], [321, 211], [270, 179]]
    const [now, old] = [NOW - 60, NOW - 3000].map((atUnix) => ({ atUnix, how: 'heard' as const, by: null, path: [] }))
    const sel = st('W9OLD-9', { posFrom: { ...now, how: 'inet' }, rfLast: old, sourceKind: 'both' })
    const at = (y: number, panel: typeof bar) =>
      paint([[sel, 304, y], ...marks.map(([mx, my], i) => [st(`N${i}`), mx, my] as [AprsStation, number, number])], {
        heard: [sel], selected: 'W9OLD-9', mePx: [370, 200], place: () => [304, y], labels: false, map: { w: 741, h: 398 }, keepOff: [panel],
      }).find((n) => /APRS-IS/.test(n.text))!
    for (const y of [55, 65, 80]) expect(at(y, bar).y0, `a station ${y} px down`).toBeGreaterThan(bar.y1)
    // Panels everywhere: they still show.
    expect(at(65, { x0: 0, y0: 0, x1: 741, y1: 398 })).toBeTruthy()
  })
})
