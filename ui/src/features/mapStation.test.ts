// @vitest-environment jsdom
// WHICH station the maps follow and WHERE it is: the rules alone, without a map.
import { beforeEach, describe, expect, it } from 'vitest'
import { aimedPlace, clearMapFollow, knownPlace, mapFollow, MAP_FOLLOW_KEY, publishStation, seatOf, seatToFollow } from './mapStation'
import type { PropagationSnapshot, Station } from '../types'

beforeEach(() => localStorage.clear())
const followed = (own: string | null = mapFollow().selected?.call ?? null) => seatToFollow(mapFollow(), own)?.call ?? null

describe('which station', () => {
  it('nobody, a blank call and the band’s own channel are no station', () => {
    expect(followed()).toBeNull()
    for (const c of [null, undefined, '', '  ', '*']) expect(seatOf(c)).toBeNull()
  })

  it('the latest turn is followed, and the one before it comes back when it ends', () => {
    publishStation('selected', seatOf('JA1XYZ'))
    publishStation('contact', seatOf('VK2ABC'))
    expect(followed()).toBe('VK2ABC')
    publishStation('log', seatOf('ZL1AA', 'RF73'))
    expect(followed()).toBe('ZL1AA')
    publishStation('selected', seatOf('DL1ABC'))
    expect(followed()).toBe('DL1ABC')
    publishStation('selected', null)
    expect(followed()).toBe('ZL1AA')
    publishStation('log', null)
    expect(followed()).toBe('VK2ABC')
  })

  it('a grid that lands later for the contact is no new turn', () => {
    publishStation('contact', seatOf('VK2ABC'))
    publishStation('selected', seatOf('JA1XYZ'))
    publishStation('contact', seatOf('VK2ABC', 'QF56'))
    expect(followed()).toBe('JA1XYZ')
    expect(mapFollow().contact).toEqual({ call: 'VK2ABC', grid: 'QF56' })
  })

  it('a map’s own selection, unknown to the main window, leads on that map', () => {
    publishStation('contact', seatOf('VK2ABC'))
    expect(followed('DL1ABC')).toBe('DL1ABC')
  })

  it('writes only a change, reads what another window wrote, and survives a damaged record', () => {
    publishStation('contact', seatOf('VK2ABC', 'QF56'))
    const text = localStorage.getItem(MAP_FOLLOW_KEY)!
    expect(mapFollow()).toBe(mapFollow())
    localStorage.setItem(MAP_FOLLOW_KEY, text.replace('VK2ABC', 'VK3DEF'))
    expect(followed()).toBe('VK3DEF')
    for (const bad of ['{', '7', '{"contact":5,"order":["contact"]}', 'null']) {
      localStorage.setItem(MAP_FOLLOW_KEY, bad)
      expect(followed()).toBeNull()
    }
    localStorage.setItem(MAP_FOLLOW_KEY, text)
    clearMapFollow()
    expect(followed()).toBeNull()
  })
})

describe('where it is', () => {
  const me = { lat: 42.5, lon: -89 }
  const heard = [{ call: 'DL1ABC', grid: 'JO31' }] as unknown as Station[]
  const spots = (approx: boolean) => ({ spots: [{ call: 'DL1ABC', lat: 10, lon: 20, approx }] }) as unknown as PropagationSnapshot
  it('its own grid first, then the one decoded, then a spot, a spot by country alone marked so', () => {
    const at = (grid: string | null, s: Station[], p: PropagationSnapshot | null) => knownPlace({ call: 'DL1ABC', grid }, me, s, p)
    expect(at('QF56', heard, spots(false))!.ll.lat).toBeLessThan(0)
    expect(at(null, heard, spots(false))!.ll.lat).toBeCloseTo(51.5, 0)
    expect(at(null, [], spots(false))).toEqual({ ll: { lat: 10, lon: 20 }, approx: false })
    expect(at(null, [], spots(true))!.approx).toBe(true)
    expect(at(null, [], null)).toBeNull()
  })
  it('the station’s own answer places it where a point would aim, a country’s centre marked so', () => {
    const answer = (to: string) => ({ bearing: { pointed: { bearing: 90, to, grid: null, country: null }, km: 1000 } }) as never
    expect(aimedPlace(answer('country'), me)!.approx).toBe(true)
    const p = aimedPlace(answer('grid'), me)!
    expect(p.approx).toBe(false)
    expect(p.ll.lon).toBeGreaterThan(me.lon)
    expect(aimedPlace({ why: 'unknownStation' }, me)).toBeNull()
  })
})
