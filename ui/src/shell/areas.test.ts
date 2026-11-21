import { describe, it, expect } from 'vitest'
import { sectionFeatures } from '../features/registry'
import {
  AREAS,
  NO_ORDER,
  areaById,
  areaOf,
  decodeOrder,
  encodeOrder,
  isCustomOrder,
  orderedAreas,
  orderedSections,
  sectionToOpen,
} from './areas'

// THE "ORPHANED VIEW" GUARD, for the shell's navigation: a section can be declared in the feature
// registry and switched on in Settings, yet have no button — leaving the screen unreachable (`spots`
// once hit exactly this in the rail). Every section is in exactly one area, and every area is in the
// bar, so the whole class of bug cannot recur.
describe('the areas cover every section, once', () => {
  it('every section of the registry belongs to exactly one area', () => {
    const placed = AREAS.flatMap((a) => a.sections)
    const sections = sectionFeatures().filter((f) => f.view !== undefined).map((f) => f.id)
    // Non-empty = a section the operator can switch on but never open. Give it an area in areas.ts.
    expect(sections.filter((id) => !(placed as string[]).includes(id)), 'sections with no area').toEqual([])
    expect(placed.filter((v, i) => placed.indexOf(v) !== i), 'sections in two areas').toEqual([])
    expect((placed as string[]).filter((v) => !(sections as string[]).includes(v)), 'areas naming a section the registry lacks').toEqual([])
  })

  it('the eight areas, in the shipped order, with their sections in the operator’s long-standing order', () => {
    expect(AREAS.map((a) => a.id)).toEqual(['operate', 'conditions', 'hunt', 'log', 'events', 'station', 'networks', 'settings'])
    expect(areaById('operate').sections).toEqual(['phone', 'cw', 'operate', 'chat', 'rtty', 'psk', 'jtty', 'sstv', 'aprs', 'js8'])
    expect(areaById('hunt').sections).toEqual(['needed', 'spots', 'dxped', 'sats'])
    expect(areaById('log').sections).toEqual(['logbook', 'awards', 'stats'])
    expect(areaById('events').sections).toEqual(['fieldDay', 'pota'])
    expect(areaById('station').sections).toEqual(['memories', 'program'])
    expect(areaOf('sats')).toBe('hunt')
    expect(areaOf('connect')).toBe('conditions')
  })

  it('only Conditions has no second row', () => {
    expect(AREAS.filter((a) => a.noRow).map((a) => a.id)).toEqual(['conditions'])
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

  it('an area with every section switched off, and the reserved Networks area, have nowhere to go', () => {
    expect(sectionToOpen(areaById('station'), NO_ORDER, {}, () => false)).toBeNull()
    expect(sectionToOpen(areaById('networks'), NO_ORDER, {}, all)).toBeNull()
  })
})
