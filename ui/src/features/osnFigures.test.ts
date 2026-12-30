// The regions' fields are the ones their anchor points stand in, read from the station's own table.
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { latLonToGrid } from '../grid'
import { EN } from '../i18n/en'
import { areaLabel, areaPath, chanceWords, noticeWords, OSN_STATE, readOsnNotices, REGION_OF_FIELD, setOsnFiguresSource, type OsnFiguresSource, type OsnNotice } from './osnFigures'

const NOTICE: OsnNotice = { id: 1, at: 0, kind: 'opening', band: '20m', areas: ['EN'], pct: 80 }
/** A station outside North America, or in it, has answered. */
const station = (northAmerica: boolean | undefined) =>
  setOsnFiguresSource({
    state: async () => ({ gate: 'on', field: 'IO', notices: true, watch: [], watchIsDefault: true, northAmerica }),
    notices: async () => [NOTICE],
  } as unknown as OsnFiguresSource)
const from = async (northAmerica: boolean | undefined) => {
  station(northAmerica)
  await OSN_STATE.load()
}

describe('areas', () => {
  it('the region names stand on the fields of the station’s anchor points', async () => {
    await from(true)
    const rs = readFileSync(resolve(process.cwd(), '..', 'crates', 'propagation', 'src', 'pathday.rs'), 'utf8')
    const table = rs.slice(rs.indexOf('pub const PATH_REGIONS'))
    const anchors = [...table.matchAll(/id: "(\w+)",\s*lat: (-?[\d.]+),\s*lon: (-?[\d.]+),/g)].slice(0, 11)
    expect(anchors).toHaveLength(11)
    const want = Object.fromEntries(anchors.map(([, id, lat, lon]) => [latLonToGrid(Number(lat), Number(lon)).slice(0, 2).toUpperCase(), EN[`pathDay.region.${id}` as keyof typeof EN]]))
    expect(Object.fromEntries(Object.entries(REGION_OF_FIELD).map(([f, name]) => [f, name()]))).toStrictEqual(want)
  })
  it('names a field by its code alone outside them, and gives the path to its middle', () => {
    expect(areaLabel('JO')).toBe('Europe (JO)')
    expect(areaLabel('CM')).toBe('CM')
    // EN52 to the middle of EN itself (45° N, 90° W) is a short hop north; JO is across the Atlantic.
    expect(areaPath('EN52', 'EN', 'metric')).toMatch(/^\d+° 2\d\d km$/)
    expect(areaPath('', 'JO', 'metric')).toBeNull()
  })
  it('names North America for a station outside it only: in it, and from a station that does not say, its field stays a bare code', async () => {
    await from(true)
    expect(areaLabel('EN')).toBe('North America (EN)')
    for (const at of [false, undefined]) {
      await from(at)
      expect(areaLabel('EN')).toBe('EN')
      expect(areaLabel('JO'), 'CONTROL').toBe('Europe (JO)')
    }
  })
  it('a notice that pops up with no box open names North America too', async () => {
    await from(false)
    station(true)
    const [n] = await readOsnNotices(0)
    expect(noticeWords(n)).toContain('20m to North America (EN)')
  })
  it('a rounded chance is never certain and never nothing', () => {
    expect([0, 0.004, 0.07, 0.994, 0.996, 1].map(chanceWords)).toEqual(['under 1%', 'under 1%', '7%', '99%', '99%+', '99%+'])
  })
})
