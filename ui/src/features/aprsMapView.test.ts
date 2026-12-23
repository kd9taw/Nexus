import { describe, expect, it } from 'vitest'
import type { AprsStation } from '../api'
import {
  aprsAgeKey,
  aprsReachKm,
  canPart,
  groupMarks,
  mayGroup,
  pxPerKm,
  ringsFor,
  scaleBar,
  streetZoomForReach,
  usedDigis,
  zoomForReach,
  type GroupMark,
  ringLeft,
} from './aprsMapView'

const HOME = { lat: 48, lon: 11 }
const NOW = 100_000
const st = (call: string, km: number, over: Partial<AprsStation> = {}): AprsStation =>
  ({ call, lat: HOME.lat + km / 111.19, lon: HOME.lon, sourceKind: 'rf', lastHeardUnix: NOW, path: [], ...over }) as AprsStation
const inet = (call: string, km: number) => st(call, km, { sourceKind: 'inet' })

describe('aprsReachKm', () => {
  it('is null with nothing to go by', () => {
    expect(aprsReachKm(HOME, [])).toBeNull()
    expect(aprsReachKm(HOME, [st('A', 1, { lat: null, lon: null } as never)])).toBeNull()
  })
  it('one station: a local view that shows it, wherever it is', () => {
    expect(aprsReachKm(HOME, [st('A', 3)])).toBe(80)
    expect(aprsReachKm(HOME, [st('A', 900)])).toBeGreaterThan(900)
  })
  it('follows what the radio heard, not the internet’s far reports', () => {
    const near = ['A', 'B', 'C', 'D'].map((c, i) => st(c, 20 + i * 5))
    const reach = aprsReachKm(HOME, [...near, ...Array.from({ length: 50 }, (_, i) => inet(`I${i}`, 140))])!
    expect(reach).toBeGreaterThan(35)
    expect(reach).toBeLessThan(50)
  })
  it('is never closer than 15 km', () => {
    expect(aprsReachKm(HOME, ['A', 'B', 'C', 'D'].map((c) => st(c, 0.2)))).toBe(15)
  })
})

describe('zoomForReach', () => {
  for (const kind of ['globe', 'world', 'aeqd'] as const) {
    it(`puts the reach near the edge on ${kind}`, () => {
      const z = zoomForReach(kind, HOME, 60, 900, 600)
      const px = 60 * pxPerKm(kind, HOME, z, 900, 600)
      expect(px).toBeCloseTo(270, 0)
    })
  }
  it('on the Flat map keeps east and west inside, where the latitude stretches them', () => {
    const north = { lat: 65, lon: 11 }
    const px = 60 * pxPerKm('world', north, zoomForReach('world', north, 60, 900, 600), 900, 600)
    expect(px / Math.cos((65 * Math.PI) / 180)).toBeLessThan(450)
  })
  it('for the street map: 512 · 2^zoom px round the world', () => {
    const z = streetZoomForReach(48, 60, 900, 600)
    const perKm = (512 * 2 ** z) / (40075 * Math.cos((48 * Math.PI) / 180))
    expect(60 * perKm).toBeCloseTo(270, 0)
  })
})

describe('rings and scale', () => {
  it('are whole numbers of the operator’s units', () => {
    expect(ringsFor(4, 62, 300, 'metric').map((r) => r.label)).toEqual(['20 km', '40 km', '60 km'])
    const mi = ringsFor(4, 62, 300, 'imperial')
    expect(mi.map((r) => r.label)).toEqual(['10 mi', '20 mi', '30 mi', '40 mi'])
    expect(mi[0].km).toBeCloseTo(16.09, 1)
    expect(scaleBar(4, 120, 'metric')).toEqual({ px: 80, label: '20 km' })
    expect(scaleBar(4, 120, 'imperial').label).toBe('10 mi')
  })
})

describe('usedDigis', () => {
  it('names the hops that are marked, and no other', () => {
    expect(usedDigis(['W0A-1*', 'W0B*', 'WIDE2-1'])).toEqual(['W0A-1', 'W0B'])
    expect(usedDigis(['W0A-1', 'W0B*', 'WIDE2-1'])).toEqual(['W0B'])
    expect(usedDigis(['WIDE1-1', 'WIDE2-1'])).toEqual([])
  })
  it('leaves out the alias a named digipeater answered to, and keeps one that nobody signed', () => {
    expect(usedDigis(['W0A-1*', 'WIDE1*', 'W0B*', 'WIDE2*'])).toEqual(['W0A-1', 'W0B'])
    expect(usedDigis(['WIDE1*', 'WIDE2-1'])).toEqual(['WIDE1'])
    expect(usedDigis(['W0A*', 'WIDE1*', 'WIDE2*'])).toEqual(['W0A', 'WIDE2'])
    expect(usedDigis(['W0A*', 'HILL*'])).toEqual(['W0A', 'HILL'])
    expect(usedDigis(['W0A*', 'HILL1*'])).toEqual(['W0A', 'HILL1'])
    expect(usedDigis(['W0A*', 'MO2*'])).toEqual(['W0A'])
  })
})

describe('mayGroup', () => {
  it('only what the internet alone reports, never the picked one or the operator’s own', () => {
    expect(mayGroup(inet('N0A', 1), null, 'KD9TAW')).toBe(true)
    expect(mayGroup(st('N0A', 1), null, 'KD9TAW')).toBe(false)
    expect(mayGroup(st('N0A', 1, { sourceKind: 'both' }), null, 'KD9TAW')).toBe(false)
    expect(mayGroup(inet('N0A', 1), 'n0a', 'KD9TAW')).toBe(false)
    expect(mayGroup(inet('KD9TAW-9', 1), null, 'kd9taw')).toBe(false)
    expect(mayGroup(inet('N0A', 1), null, '')).toBe(true)
  })
})

describe('groupMarks', () => {
  const O = { near: 23, s: 1, map: { w: 900, h: 600 } }
  const mark = (key: string, x: number, y: number, may = true): GroupMark => ({ key, x, y, r: may ? 11.5 : 13.5, may })
  const same = (n: number) => Array.from({ length: n }, (_, i) => mark(`I${i}`, 300, 200))
  /** A net like a city's: piles of internet stations with the radio's among them, the same on every run. */
  const city = (n: number) => {
    let seed = 7
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647
    return Array.from({ length: n }, (_, i) => mark(`S${i}`, 450 + (rnd() + rnd() + rnd() - 1.5) * 380, 300 + (rnd() + rnd() + rnd() - 1.5) * 260, i % 7 !== 0))
  }
  const check = (marks: GroupMark[], fixed: Array<{ x: number; y: number; r: number }> = []) => {
    const got = groupMarks(marks, { ...O, fixed })
    const counted = got.groups.reduce((n, g) => n + g.keys.length, 0)
    expect(counted + got.loose.size, 'every station is in one circle or on the map').toBe(marks.length)
    expect(new Set([...got.groups.flatMap((g) => g.keys), ...got.loose]).size).toBe(marks.length)
    const solid = [...marks.filter((m) => got.loose.has(m.key)), ...fixed]
    for (const [i, g] of got.groups.entries()) {
      expect(g.keys.length).toBeGreaterThanOrEqual(3)
      for (const m of [...solid, ...got.groups.slice(i + 1)])
        expect(Math.hypot(m.x - g.x, m.y - g.y), 'a circle over a mark').toBeGreaterThanOrEqual(m.r + g.r)
    }
    for (const m of marks) if (!m.may) expect(got.loose.has(m.key)).toBe(true)
    return got
  }

  it('0, 2, 3 and 330 on one spot', () => {
    expect(check([]).groups).toEqual([])
    expect(check(same(2)).groups).toEqual([])
    expect(check(same(3)).groups.map((g) => g.keys.length)).toEqual([3])
    expect(check(same(330)).groups.map((g) => g.keys.length)).toEqual([330])
  })
  it('steps off a station the radio heard, and off the operator’s own mark', () => {
    const got = check([...same(5), mark('RF', 300, 200, false)], [{ x: 312, y: 190, r: 12 }])
    expect(got.groups[0].home).toEqual({ x: 300, y: 200 })
    expect(Math.hypot(got.groups[0].x - 300, got.groups[0].y - 200)).toBeLessThan(60)
  })
  it('no circle overlaps another or a mark in a crowd of 330, and of 1,000', () => {
    for (const n of [330, 1000]) {
      const got = check(city(n), [{ x: 450, y: 300, r: 12 }])
      expect(got.groups.length).toBeGreaterThan(3)
    }
  })
  it('gives up on a clear place soon where there is none', () => {
    // 1,000 stations all over a laptop's map, 400 of them on the radio. Counted, not timed: a clock is not the rule.
    let seed = 7
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647
    let looks = 0
    const marks = Array.from({ length: 1000 }, (_, i) => {
      const m = mark(`S${i}`, rnd() * 740, rnd() * 400, i >= 400)
      return m.may ? m : { ...m, get x() { looks++; return m.x } }
    })
    expect(groupMarks(marks, { ...O, map: { w: 740, h: 400 } }).groups.length).toBeGreaterThan(5)
    expect(looks).toBeLessThan(400_000)
  })
  it('a new station joins the circles there are', () => {
    const was = groupMarks(city(330), O).groups.map((g) => g.id)
    const now = groupMarks([...city(330), mark('NEW', 20, 20)], O).groups.map((g) => g.id)
    expect(now).toEqual(was)
  })
})

describe('canPart', () => {
  it('not one position, however far in; and not where the zoom is at its end', () => {
    expect(canPart([{ x: 5, y: 5 }, { x: 5, y: 5 }], 100, 23)).toBe(false)
    expect(canPart([{ x: 5, y: 5 }, { x: 9, y: 5 }], 100, 23)).toBe(true)
    expect(canPart([{ x: 5, y: 5 }, { x: 200, y: 5 }], 1, 23)).toBe(false)
  })
})

describe('aprsAgeKey', () => {
  it('holds for a few seconds and changes as a station ages', () => {
    const net = [st('A', 1), st('B', 2, { lastHeardUnix: NOW - 1500 })]
    const k = (s: number) => aprsAgeKey(net, NOW + s, 20, 60)
    expect(k(4)).toBe(k(0))
    expect(k(300)).not.toBe(k(0))
  })
})

describe('ringLeft', () => {
  it('empties over the time a station is kept, never quite, and stays full where stations are kept for good', () => {
    expect(ringLeft(NOW, NOW, 60)).toBe(1)
    expect(ringLeft(NOW - 1800, NOW, 60)).toBeCloseTo(0.5)
    expect(ringLeft(NOW - 9999, NOW, 60)).toBeGreaterThan(0)
    expect(ringLeft(NOW - 9999, NOW, 0)).toBe(1)
  })
})
