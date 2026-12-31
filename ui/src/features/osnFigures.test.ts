// @vitest-environment jsdom
//
// WHERE AN AREA IS, IN WORDS. The table is made by scripts/gen-field-places.mjs; the places it is held against here are
// this file's own, not the script's: a city, where it is, and the country (or state) its field must name.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { feature } from 'topojson-client'
import type { Topology } from 'topojson-specification'
import land from 'world-atlas/land-50m.json'
import { latLonToGrid } from '../grid'
import { installCatalog, setLocale } from '../i18n'
import { DE } from '../i18n/de'
import { ES } from '../i18n/es'
import { FR } from '../i18n/fr'
import { IT } from '../i18n/it'
import { JA } from '../i18n/ja'
import { RU } from '../i18n/ru'
import { ZH } from '../i18n/zh'
import { ZH_HANT } from '../i18n/zh-hant'
import { FIELD_PLACES } from './fieldPlaces'
import { areaLabel, areaPath, areaWords, chanceWords, noticeWords, type OsnNotice } from './osnFigures'

const OTHERS = { de: DE, es: ES, fr: FR, it: IT, ja: JA, ru: RU, zh: ZH, 'zh-hant': ZH_HANT }
for (const [locale, catalog] of Object.entries(OTHERS)) installCatalog(locale, catalog)
afterEach(() => {
  setLocale('en')
  vi.unstubAllGlobals()
})

const fieldAt = (lat: number, lon: number) => latLonToGrid(lat, lon).slice(0, 2).toUpperCase()
const countries = (field: string) => (FIELD_PLACES[field] ?? '').split('|').map((c) => c.split(':')[0])

/** [place, latitude, longitude, field, the country its field must name first or among the three]. */
const PLACES: [string, number, number, string, string][] = [
  // North and east.
  ['Paris', 48.86, 2.35, 'JN', 'FR'],
  ['Milan', 45.46, 9.19, 'JN', 'IT'],
  ['Hamburg', 53.55, 9.99, 'JO', 'DE'],
  ['Athens', 37.98, 23.73, 'KM', 'GR'],
  ['Moscow', 55.75, 37.62, 'KO', 'RU'],
  ['Helsinki', 60.17, 24.94, 'KP', 'FI'],
  ['Bergen', 60.39, 5.32, 'JP', 'NO'],
  ['Longyearbyen', 78.22, 15.65, 'JQ', 'SJ'],
  ['Lagos', 6.45, 3.39, 'JJ', 'NG'],
  ['Riyadh', 24.71, 46.68, 'LL', 'SA'],
  ['Delhi', 28.61, 77.21, 'ML', 'IN'],
  ['Colombo', 6.93, 79.86, 'MJ', 'LK'],
  ['Bangkok', 13.76, 100.5, 'OK', 'TH'],
  ['Singapore', 1.35, 103.82, 'OJ', 'SG'],
  ['Taipei', 25.03, 121.57, 'PL', 'TW'],
  ['Manila', 14.6, 120.98, 'PK', 'PH'],
  ['Osaka', 34.69, 135.5, 'PM', 'JP'],
  ['Seoul', 37.57, 126.98, 'PM', 'KR'],
  ['Sapporo', 43.06, 141.35, 'QN', 'JP'],
  ['Beijing', 39.9, 116.41, 'OM', 'CN'],
  ['Guam', 13.44, 144.79, 'QK', 'GU'],
  // North and west.
  ['London', 51.51, -0.13, 'IO', 'GB'],
  ['Dublin', 53.35, -6.26, 'IO', 'IE'],
  ['Madrid', 40.42, -3.7, 'IN', 'ES'],
  ['Lisbon', 38.72, -9.14, 'IM', 'PT'],
  ['Las Palmas', 28.12, -15.43, 'IL', 'IC'],
  ['Reykjavik', 64.15, -21.94, 'HP', 'IS'],
  ['Ponta Delgada', 37.74, -25.67, 'HM', 'Azores'],
  ['San Juan', 18.47, -66.11, 'FK', 'PR'],
  ['Santo Domingo', 18.49, -69.93, 'FK', 'DO'],
  ['Mexico City', 19.43, -99.13, 'EK', 'MX'],
  ['Toronto', 43.65, -79.38, 'FN', 'CA'],
  ['Anchorage', 61.22, -149.9, 'BP', 'US-AK'],
  ['Honolulu', 21.31, -157.86, 'BL', 'US-HI'],
  // South and west.
  ['Lima', -12.05, -77.04, 'FH', 'PE'],
  ['Santiago', -33.45, -70.67, 'FF', 'CL'],
  ['Buenos Aires', -34.6, -58.38, 'GF', 'AR'],
  ['Brasilia', -15.79, -47.88, 'GH', 'BR'],
  ['Stanley', -51.7, -57.85, 'GD', 'FK'],
  ['Jamestown', -15.93, -5.72, 'IH', 'SH'],
  ['Hanga Roa', -27.15, -109.43, 'DG', 'Easter Island'],
  ['Papeete', -17.54, -149.57, 'BH', 'PF'],
  // South and east.
  ['Cape Town', -33.92, 18.42, 'JF', 'ZA'],
  ['Nairobi', -1.29, 36.82, 'KI', 'KE'],
  ['Antananarivo', -18.88, 47.51, 'LH', 'MG'],
  ['Jakarta', -6.21, 106.85, 'OI', 'ID'],
  ['Perth', -31.95, 115.86, 'OF', 'AU'],
  ['Wellington', -41.29, 174.78, 'RE', 'NZ'],
  // Either side of the date line.
  ['Suva', -18.14, 178.44, 'RH', 'FJ'],
  ['Nukualofa', -21.14, -175.2, 'AG', 'TO'],
  ['Apia', -13.83, -171.76, 'AH', 'WS'],
  ['Waitangi, Chatham', -43.95, -176.55, 'AE', 'Chatham Islands'],
]
/** The same, for the states and call areas of the countries that fill several fields. */
const PARTS: [string, number, number, string, string][] = [
  ['Los Angeles', 34.05, -118.24, 'DM', 'US:CA'],
  ['Phoenix', 33.45, -112.07, 'DM', 'US:AZ'],
  ['Seattle', 47.61, -122.33, 'CN', 'US:WA'],
  ['San Francisco', 37.77, -122.42, 'CM', 'US:CA'],
  ['Salt Lake City', 40.76, -111.89, 'DN', 'US:UT'],
  ['Chicago', 41.88, -87.63, 'EN', 'US:IL'],
  ['Dallas', 32.78, -96.8, 'EM', 'US:TX'],
  ['Miami', 25.76, -80.19, 'EL', 'US:FL'],
  ['Richmond', 37.54, -77.44, 'FM', 'US:VA'],
  ['New York', 40.71, -74.01, 'FN', 'US:NY'],
  ['Vancouver', 49.28, -123.12, 'CN', 'CA:BC'],
  ['Calgary', 51.05, -114.07, 'DO', 'CA:AB'],
  ['Montreal', 45.5, -73.57, 'FN', 'CA:QC'],
  ['Sydney', -33.87, 151.21, 'QF', 'AU:NSW'],
  ['Hobart', -42.88, 147.33, 'QE', 'AU:TAS'],
  ['Sao Paulo', -23.55, -46.63, 'GG', 'BR:SP'],
  ['Moscow', 55.75, 37.62, 'KO', 'RU:UA3'],
  ['Novosibirsk', 55.03, 82.92, 'NO', 'RU:UA9'],
  ['Shanghai', 31.23, 121.47, 'PM', 'CN:BY4'],
  ['Tokyo', 35.68, 139.77, 'PM', 'JP:JA1'],
]

describe('where an area is', () => {
  it.each(PLACES)('%s (%f, %f) is in %s, which names %s', (_, lat, lon, field, country) => {
    expect(fieldAt(lat, lon)).toBe(field)
    expect(countries(field)).toContain(country)
  })
  it.each(PARTS)('%s (%f, %f) is in %s, which names %s', (_, lat, lon, field, want) => {
    const [country, part] = want.split(':')
    expect(fieldAt(lat, lon)).toBe(field)
    const entry = FIELD_PLACES[field].split('|').find((c) => c.startsWith(`${country}:`))
    expect(entry?.split(':')[1].split(' ')).toContain(part)
  })
  it('every field with land or a ham entity has words', () => {
    const at = new Set<string>()
    const topology = land as unknown as Topology
    const shapes = feature(topology, topology.objects.land) as unknown as { features: { geometry: { coordinates: number[][][][] } }[] }
    for (const f of shapes.features)
      for (const [lon, lat] of f.geometry.coordinates.flat(2)) if (Math.abs(lon) < 180 && Math.abs(lat) < 90) at.add(fieldAt(lat, lon))
    const cty = readFileSync(resolve(process.cwd(), '..', 'crates', 'propagation', 'data', 'cty.dat'), 'utf8')
    const entities = [...cty.matchAll(/^(\S[^:]*):[^:]+:[^:]+:[^:]+:\s*(-?[\d.]+):\s*(-?[\d.]+):/gm)]
    expect(entities.length, 'CONTROL: the country file is read').toBeGreaterThan(340)
    // The South Pole itself is every field of the last row at once.
    for (const [, , lat, west] of entities) if (Number(lat) > -90) at.add(fieldAt(Number(lat), -Number(west)))
    expect(at.size).toBeGreaterThan(200)
    expect([...at].filter((f) => !areaWords(f)).sort()).toEqual([])
    expect(areaWords('CJ'), 'only sea').toBe('')
    expect(areaLabel('CJ')).toBe('CJ')
  })
  it('names one to three countries, and the platform has a name for each in all nine languages', () => {
    const codes = new Set<string>()
    for (const [field, places] of Object.entries(FIELD_PLACES)) {
      expect(field).toMatch(/^[A-R]{2}$/)
      expect(places.split('|').length, field).toBeLessThanOrEqual(3)
      for (const c of countries(field)) if (/^[A-Z]{2}$/.test(c)) codes.add(c)
    }
    expect(codes.size).toBeGreaterThan(100)
    for (const locale of ['en', ...Object.keys(OTHERS)]) {
      setLocale(locale)
      // "US" and "UK" are short names; a name that is just the code is one the platform lacks.
      const bare = Object.keys(FIELD_PLACES).filter((f) => countries(f).some((c) => /^[A-Z]{2}$/.test(c) && c !== 'US' && areaWords(f).split(', ').some((w) => w === c || w.startsWith(`${c}:`))))
      expect(bare, locale).toEqual([])
    }
  })
  it('says it the same way on every row, the ones that had a region included', () => {
    expect(areaLabel('JO')).toBe('Germany, Netherlands, Poland (JO)')
    expect(areaLabel('JN')).toBe('Italy, Germany, France (JN)')
    expect(areaLabel('CM')).toBe('US: CA (CM)')
    expect(areaLabel('DM')).toBe('US: CA AZ CO (DM)')
    expect(areaLabel('FN')).toBe('US: NY PA NJ, Canada: ON QC (FN)')
    expect(areaLabel('EN')).toBe('US: IL MI WI, Canada: ON MB (EN)')
    expect([areaWords('BL'), areaWords('BP'), areaWords('HP'), areaWords('HM')]).toEqual(['Hawaii', 'Alaska', 'Iceland', 'Azores'])
  })
  it('follows the language on screen', () => {
    setLocale('de')
    expect(areaWords('JN')).toBe('Italien, Deutschland, Frankreich')
    setLocale('ja')
    expect(areaWords('JN')).toBe('イタリア, ドイツ, フランス')
    setLocale('zh')
    expect(areaWords('BL')).toBe(ZH['place.us.hi'])
  })
  it('a web view that cannot name countries shows their codes', () => {
    vi.stubGlobal('Intl', { ...Intl, DisplayNames: undefined })
    setLocale('fr')
    expect(areaLabel('JN')).toBe('IT, DE, FR (JN)')
  })
  it('gives the path to its middle', () => {
    // EN52 to the middle of EN itself (45° N, 90° W) is a short hop north; JO is across the Atlantic.
    expect(areaPath('EN52', 'EN', 'metric')).toMatch(/^\d+° 2\d\d km$/)
    expect(areaPath('', 'JO', 'metric')).toBeNull()
  })
  it('a notice names its areas in the same words, and says where one ends', () => {
    const notice: OsnNotice = { id: 1, at: 0, kind: 'opening', band: '20m', areas: ['EN'], pct: 80 }
    expect(noticeWords(notice)).toContain('20m to US: IL MI WI, Canada: ON MB (EN): likely to open')
    expect(noticeWords({ ...notice, areas: ['JN', 'CM'], pct: null })).toContain('to Italy, Germany, France (JN); US: CA (CM).')
  })
  it('a rounded chance is never certain and never nothing', () => {
    expect([0, 0.004, 0.07, 0.994, 0.996, 1].map(chanceWords)).toEqual(['under 1%', 'under 1%', '7%', '99%', '99%+', '99%+'])
  })
})
