// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from 'vitest'
import { sectionFeatures } from '../features/registry'
import { toggleSatChasing } from '../features/satChase'
import {
  NO_ORDER,
  areaById,
  areaOf,
  areas,
  areasFor,
  decodeOrder,
  encodeOrder,
  isCustomOrder,
  orderedAreas,
  orderedSections,
  resetSatellitesArea,
  satellitesOwnArea,
  sectionToOpen,
  syncSatellitesArea,
} from './areas'

/** The areas of a station with no satellite set up: the shipped eight. */
const AREAS = areasFor(false)

// Each test starts as a fresh window with no satellite starred.
beforeEach(() => {
  localStorage.clear()
  resetSatellitesArea()
})

// THE "ORPHANED VIEW" GUARD, for the shell's navigation: a section can be declared in the feature
// registry and switched on in Settings, yet have no button — leaving the screen unreachable (`spots`
// once hit exactly this in the rail). Every section is in exactly one area, and every area is in the
// bar, so the whole class of bug cannot recur.
describe('the areas cover every section, once', () => {
  it('every section of the registry belongs to exactly one area, with Satellites under Hunt and as an area of its own', () => {
    for (const own of [false, true]) {
      const placed = areasFor(own).flatMap((a) => a.sections)
      const sections = sectionFeatures().filter((f) => f.view !== undefined).map((f) => f.id)
      // Non-empty = a section the operator can switch on but never open. Give it an area in areas.ts.
      expect(sections.filter((id) => !(placed as string[]).includes(id)), `sections with no area (own: ${own})`).toEqual([])
      expect(placed.filter((v, i) => placed.indexOf(v) !== i), `sections in two areas (own: ${own})`).toEqual([])
      expect((placed as string[]).filter((v) => !(sections as string[]).includes(v)), `areas naming a section the registry lacks (own: ${own})`).toEqual([])
    }
  })

  it('the eight areas, in the shipped order, with their sections in the operator’s long-standing order', () => {
    expect(AREAS.map((a) => a.id)).toEqual(['operate', 'conditions', 'hunt', 'log', 'events', 'station', 'networks', 'settings'])
    expect(areaById('operate').sections).toEqual(['phone', 'cw', 'operate', 'chat', 'rtty', 'psk', 'jtty', 'sstv', 'aprs', 'js8'])
    expect(areaById('hunt').sections).toEqual(['needed', 'spots', 'dxped', 'sats'])
    expect(areaById('log').sections).toEqual(['logbook', 'awards', 'stats'])
    expect(areaById('events').sections).toEqual(['fieldDay', 'pota', 'calendar'])
    expect(areaById('station').sections).toEqual(['memories', 'program', 'card'])
    expect(areaById('networks').sections).toEqual(['mail'])
    expect(areaOf('sats')).toBe('hunt')
    expect(areaOf('connect')).toBe('conditions')
  })

  it('only Conditions has no second row', () => {
    expect(AREAS.filter((a) => a.noRow).map((a) => a.id)).toEqual(['conditions'])
    expect(areasFor(true).filter((a) => a.noRow).map((a) => a.id)).toEqual(['conditions'])
  })
})

// THE OPERATOR'S PICK: Satellites is a top section of its own, once a satellite is set up. A station with
// none keeps it where it was, under Hunt, so the screen (and the stars that set it up) is always reachable.
describe('Satellites: under Hunt until a satellite is starred, then an area of its own', () => {
  it('as its own area it stands after Hunt, and Hunt lists the other three', () => {
    const own = areasFor(true)
    expect(own.map((a) => a.id)).toEqual(['operate', 'conditions', 'hunt', 'satellites', 'log', 'events', 'station', 'networks', 'settings'])
    expect(own.find((a) => a.id === 'satellites')!.sections).toEqual(['sats'])
    expect(own.find((a) => a.id === 'hunt')!.sections).toEqual(['needed', 'spots', 'dxped'])
    // Every other area is the same list either way.
    for (const a of areasFor(false)) if (a.id !== 'hunt') expect(own.find((o) => o.id === a.id)).toEqual(a)
  })

  it('a window with nothing starred has the shipped eight; the first star makes Satellites its own area', () => {
    expect(satellitesOwnArea()).toBe(false)
    expect(areas().map((a) => a.id)).toEqual(['operate', 'conditions', 'hunt', 'log', 'events', 'station', 'networks', 'settings'])
    expect(areaOf('sats')).toBe('hunt')
    toggleSatChasing('RS-44')
    // Nothing moves until the shell is told (it listens for the star's own event).
    expect(areaOf('sats')).toBe('hunt')
    expect(syncSatellitesArea()).toBe(true)
    expect(satellitesOwnArea()).toBe(true)
    expect(areaOf('sats')).toBe('satellites')
    expect(areaById('satellites').sections).toEqual(['sats'])
    expect(orderedAreas(NO_ORDER).map((a) => a.id)).toContain('satellites')
    expect(sectionToOpen(areaById('satellites'), NO_ORDER, {}, () => true)).toBe('sats')
    expect(sectionToOpen(areaById('hunt'), NO_ORDER, { hunt: 'sats' }, () => true)).toBe('needed')
  })

  it('a window that opens with a satellite starred has it from the first read', () => {
    toggleSatChasing('ISS')
    resetSatellitesArea()
    expect(satellitesOwnArea()).toBe(true)
    expect(areaOf('sats')).toBe('satellites')
  })

  it('NEVER GOES BACK WHILE THE WINDOW IS OPEN: clearing the last star does not pull the area out from under the operator', () => {
    toggleSatChasing('ISS')
    expect(syncSatellitesArea()).toBe(true)
    toggleSatChasing('ISS')
    expect(syncSatellitesArea()).toBe(false)
    expect(satellitesOwnArea()).toBe(true)
    // And the next window keeps it: the operator once set a star themselves.
    resetSatellitesArea()
    expect(satellitesOwnArea()).toBe(true)
  })

  it('ONLY A STAR THE OPERATOR SETS COUNTS: the first-open seed’s stars leave it under Hunt, and so does clearing one of them; the first star set by hand moves it', () => {
    // What the Satellites screen does by itself the first time it is opened.
    localStorage.setItem('nexus.sats.seeded', JSON.stringify({ at: 1, names: ['RS-44', 'ISS'] }))
    toggleSatChasing('RS-44', 44909, 'seed')
    toggleSatChasing('ISS', 25544, 'seed')
    expect(syncSatellitesArea()).toBe(false)
    expect(areaOf('sats')).toBe('hunt')
    // Clearing a suggested star is turning a suggestion down, not setting satellites up.
    toggleSatChasing('ISS', 25544)
    expect(syncSatellitesArea()).toBe(false)
    resetSatellitesArea()
    expect(satellitesOwnArea(), 'a new window with one suggestion cleared').toBe(false)
    // Clearing every one of them: still not the operator's set-up.
    toggleSatChasing('RS-44', 44909)
    resetSatellitesArea()
    expect(satellitesOwnArea(), 'every suggestion cleared').toBe(false)
    // The operator stars one themselves.
    toggleSatChasing('AO-7', 7530)
    expect(syncSatellitesArea()).toBe(true)
    expect(areaOf('sats')).toBe('satellites')
  })

  it('stars from before this rule: a set with no seed on record, or one that differs from the seed’s, is the operator’s', () => {
    const stars = (names: string[]) => localStorage.setItem('nexus.sats.chasing', JSON.stringify(names))
    stars(['RS-44'])
    resetSatellitesArea()
    expect(satellitesOwnArea(), 'no seed ever ran').toBe(true)
    localStorage.setItem('nexus.sats.seeded', JSON.stringify({ at: 1, names: ['RS-44'] }))
    resetSatellitesArea()
    expect(satellitesOwnArea(), 'exactly what the seed starred').toBe(false)
    localStorage.setItem('nexus.sats.seeded', JSON.stringify({ at: 1, names: ['RS-44', 'ISS'] }))
    resetSatellitesArea()
    expect(satellitesOwnArea(), 'what is left of the seed after one was cleared').toBe(false)
    stars(['RS-44', 'AO-7'])
    resetSatellitesArea()
    expect(satellitesOwnArea(), 'the operator added one').toBe(true)
  })

  it('an order saved while it was under Hunt still reads: the other sections keep their order, and nothing is lost', () => {
    const stored = encodeOrder({ areas: ['log', 'operate'], sections: { hunt: ['sats', 'spots', 'needed'] } })
    toggleSatChasing('ISS')
    syncSatellitesArea()
    const order = decodeOrder(stored)
    expect(orderedSections(areaById('hunt'), order)).toEqual(['spots', 'needed', 'dxped'])
    expect(orderedSections(areaById('satellites'), order)).toEqual(['sats'])
    // The area it never named keeps its shipped place after the named ones.
    expect(orderedAreas(order).map((a) => a.id)).toEqual(['log', 'operate', 'conditions', 'hunt', 'satellites', 'events', 'station', 'networks', 'settings'])
    // And an order that names the new area round-trips.
    const mine = { areas: ['satellites', 'operate'], sections: { hunt: ['spots'] } }
    expect(decodeOrder(encodeOrder(mine))).toEqual(mine)
  })
})

describe('the saved order', () => {
  it('nothing saved is the shipped order, and is not "customised"', () => {
    expect(decodeOrder([])).toEqual(NO_ORDER)
    expect(isCustomOrder(NO_ORDER)).toBe(false)
    expect(orderedAreas(NO_ORDER).map((a) => a.id)).toEqual(AREAS.map((a) => a.id))
  })

  it('THE RAIL’S SAVED ORDER MIGRATES: sections keep their relative order inside each area, and the areas stand in the order their first section stood, after Operate', () => {
    // The rail's list, with Logbook dragged to the top and Spots ahead of Needed.
    const rail = ['logbook', 'connect', 'spots', 'needed', 'dxped', 'sats', 'awards', 'stats', 'fieldDay', 'pota', 'memories', 'program']
    const order = decodeOrder(rail)
    expect(orderedAreas(order).map((a) => a.id)).toEqual(['operate', 'log', 'conditions', 'hunt', 'events', 'station', 'networks', 'settings'])
    expect(orderedSections(areaById('hunt'), order)).toEqual(['spots', 'needed', 'dxped', 'sats'])
    expect(orderedSections(areaById('log'), order)).toEqual(['logbook', 'awards', 'stats'])
    expect(isCustomOrder(order)).toBe(true)
  })

  it('an order round-trips through what is stored, and a build that still has the rail reads its own ids from it', () => {
    const order = { areas: ['log', 'operate'], sections: { operate: ['cw', 'phone'], hunt: ['sats', 'needed'] } }
    const stored = encodeOrder(order)
    expect(decodeOrder(stored)).toEqual(order)
    // The rail's reader keeps the ids it knows, in order, and skips the rest (navOrder.ts `orderNav`).
    expect(stored.filter((id) => ['needed', 'sats'].includes(id))).toEqual(['sats', 'needed'])
    expect(stored.filter((id) => id.startsWith('area:'))).toEqual(['area:log', 'area:operate'])
  })

  it('a section or an area the order does not name keeps its shipped place after the named ones; unknown and repeated ids are dropped', () => {
    const order = decodeOrder(['area:log', 'area:nowhere', 'area:log', 'stats', 'gone', 'stats'])
    expect(orderedAreas(order).map((a) => a.id)).toEqual(['log', 'operate', 'conditions', 'hunt', 'events', 'station', 'networks', 'settings'])
    expect(orderedSections(areaById('log'), order)).toEqual(['stats', 'logbook', 'awards'])
  })

  it('a list that names none of this build’s sections reorders nothing', () => {
    expect(isCustomOrder(decodeOrder(['ft8', 'gone']))).toBe(false)
  })
})

describe('an area reopens on its last section', () => {
  const all = () => true
  it('where it was left, while that section is still on', () => {
    expect(sectionToOpen(areaById('log'), NO_ORDER, { log: 'stats' }, all)).toBe('stats')
    expect(sectionToOpen(areaById('log'), NO_ORDER, { log: 'stats' }, (v) => v !== 'stats')).toBe('logbook')
  })

  it('never visited: Operate opens on FT, every other area on its first section that is on', () => {
    expect(sectionToOpen(areaById('operate'), NO_ORDER, {}, all)).toBe('operate')
    expect(sectionToOpen(areaById('hunt'), NO_ORDER, {}, all)).toBe('needed')
    expect(sectionToOpen(areaById('hunt'), NO_ORDER, {}, (v) => v !== 'needed')).toBe('spots')
    // In the operator's own order, the first of it.
    expect(sectionToOpen(areaById('hunt'), decodeOrder(['sats', 'needed']), {}, all)).toBe('sats')
  })

  it('a remembered value that is not a section of the area (a stale or hand-edited store) is ignored', () => {
    expect(sectionToOpen(areaById('log'), NO_ORDER, { log: 'operate' }, all)).toBe('logbook')
    expect(sectionToOpen(areaById('log'), NO_ORDER, { log: 'nope' }, all)).toBe('logbook')
  })

  it('an area with every section switched off, Networks with Mail off among them, has nowhere to go', () => {
    expect(sectionToOpen(areaById('station'), NO_ORDER, {}, () => false)).toBeNull()
    expect(sectionToOpen(areaById('networks'), NO_ORDER, {}, (v) => v !== 'mail')).toBeNull()
    // CONTROL: Mail on, Networks opens it.
    expect(sectionToOpen(areaById('networks'), NO_ORDER, {}, all)).toBe('mail')
  })

  it('only Networks holds its place in the bar while none of its sections is on', () => {
    expect(AREAS.filter((a) => a.holdsPlace).map((a) => a.id)).toEqual(['networks'])
    expect(areasFor(true).filter((a) => a.holdsPlace).map((a) => a.id)).toEqual(['networks'])
  })
})
