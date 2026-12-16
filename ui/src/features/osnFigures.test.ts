// The ten regions' fields are the ones their anchor points stand in, read from the station's own table.
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { latLonToGrid } from '../grid'
import { EN } from '../i18n/en'
import { areaLabel, areaPath, chanceWords, REGION_OF_FIELD } from './osnFigures'

describe('areas', () => {
  it('the ten region names stand on the fields of the station’s ten anchor points', () => {
    const rs = readFileSync(resolve(process.cwd(), '..', 'crates', 'propagation', 'src', 'pathday.rs'), 'utf8')
    const table = rs.slice(rs.indexOf('pub const PATH_REGIONS'))
    const anchors = [...table.matchAll(/id: "(\w+)",\s*lat: (-?[\d.]+),\s*lon: (-?[\d.]+),/g)].slice(0, 10)
    expect(anchors).toHaveLength(10)
    const want = Object.fromEntries(anchors.map(([, id, lat, lon]) => [latLonToGrid(Number(lat), Number(lon)).slice(0, 2).toUpperCase(), EN[`pathDay.region.${id}` as keyof typeof EN]]))
    expect(Object.fromEntries(Object.entries(REGION_OF_FIELD).map(([f, name]) => [f, name()]))).toEqual(want)
  })
  it('names a field by its code alone outside them, and gives the path to its middle', () => {
    expect(areaLabel('JO')).toBe('Europe (JO)')
    expect(areaLabel('CM')).toBe('CM')
    // EN52 to the middle of EN itself (45° N, 90° W) is a short hop north; JO is across the Atlantic.
    expect(areaPath('EN52', 'EN', 'metric')).toMatch(/^\d+° 2\d\d km$/)
    expect(areaPath('', 'JO', 'metric')).toBeNull()
  })
  it('a rounded chance is never certain and never nothing', () => {
    expect([0, 0.004, 0.07, 0.994, 0.996, 1].map(chanceWords)).toEqual(['under 1%', 'under 1%', '7%', '99%', '99%+', '99%+'])
  })
})
