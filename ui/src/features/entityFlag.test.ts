// Not a jsdom test: it reads the vendored country file off disk, as countryExclude.catalog.test.ts does.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { ENTITY_FLAG, NO_FLAG, flagCode, flagEntity } from './entityFlag'

const data = (name: string) =>
  readFileSync(fileURLToPath(new URL(`../../../crates/propagation/data/${name}`, import.meta.url)), 'utf8')

/** Every entity the country file names, the WAE-only areas included. */
const entities = data('cty.dat')
  .split(/\r?\n/)
  .filter((l) => /^\S/.test(l) && l.split(':').length >= 8)
  .map((l) => l.split(':')[0].trim())

const deleted = data('dxcc_deleted.csv')
  .split(/\r?\n/)
  .filter((l) => l.trim() && !l.startsWith('#'))
  .map((l) => l.slice(l.indexOf(',') + 1).trim())

describe('the entity flag table', () => {
  it('reads the whole country file', () => {
    expect(entities.length).toBeGreaterThanOrEqual(346)
    expect(deleted).toHaveLength(62)
  })

  it('gives every entity a flag or a reason for none, never both', () => {
    const wrong = entities.filter((e) => (e in ENTITY_FLAG) === (e in NO_FLAG))
    expect(wrong).toEqual([])
  })

  it('names no entity the country file does not', () => {
    const known = new Set(entities)
    expect([...Object.keys(ENTITY_FLAG), ...Object.keys(NO_FLAG)].filter((e) => !known.has(e))).toEqual([])
  })

  it('uses real codes only', () => {
    const extra = ['GB-ENG', 'GB-SCT', 'GB-WLS', 'SH-AC', 'SH-TA', 'XK', 'UN']
    const regions = new Intl.DisplayNames(['en'], { type: 'region', fallback: 'none' })
    const bad = [...new Set(Object.values(ENTITY_FLAG))].filter(
      (c) => !extra.includes(c) && !(/^[A-Z]{2}$/.test(c) && regions.of(c)),
    )
    expect(bad).toEqual([])
  })

  // Two codes swapped would both be real ones: where an entity's name is a region's own English name, that says which.
  it("gives an entity that has a region's name that region's code", () => {
    const regions = new Intl.DisplayNames(['en'], { type: 'region', fallback: 'none' })
    const letters = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ']
    const plain = (name: string) => name.replace(/&/g, 'and').replace(/\bSt\./g, 'St').replace(/ Islands?$/, '').toLowerCase()
    // A name can have an old code beside its own (Benin: DY, BJ).
    const codesOf = new Map<string, string[]>()
    for (const c of letters.flatMap((a) => letters.map((b) => a + b))) {
      const name = regions.of(c)
      if (name) codesOf.set(plain(name), [...(codesOf.get(plain(name)) ?? []), c])
    }
    // Regions with a code of their own that fly another's flag, and Ascension, whose code here is not ISO's.
    const other = ['Ascension Island', 'Bouvet', 'Canary Islands', 'Ceuta & Melilla', 'Clipperton Island', 'Martinique']
    const named = Object.entries(ENTITY_FLAG).filter(([e]) => codesOf.has(plain(e)) && !other.includes(e))
    expect(named.length).toBeGreaterThan(150)
    expect(named.filter(([e, code]) => !codesOf.get(plain(e))?.includes(code))).toEqual([])
  })
})

describe('flagEntity', () => {
  const G = 'England'
  it.each(['G3ABC', 'g3abc', 'G3ABC/P', 'G3ABC/M', 'G3ABC/QRP', 'G/W1AW', 'W1AW/G3', 'VP2V/W9XYZ', 'W9XYZ/VP2V', 'W1AW/KH6', '3B8/G3ABC'])(
    '%s flies its entity',
    (call) => expect(flagEntity({ call, entity: G })).toBe(G),
  )

  it.each(['W1AW/MM', 'W1AW/AM', 'w1aw/mm', 'W1AW/MM/QRP'])('%s is in no country, whatever its record says', (call) => {
    expect(flagEntity({ call, entity: 'United States' })).toBeNull()
    expect(flagEntity({ call, entity: 'United States', dxcc: 291 })).toBeNull()
  })

  // A trailing word can be read as a country (LH and LGT as Norway, R as Russia), and a digit alone as the same one
  // (KP4ABC/4 is on the mainland).
  it.each(['W9XYZ/R', 'G3ABC/R', 'G3ABC/LH', 'DL1ABC/LGT', 'G3ABC/YL', 'KP4ABC/4', 'SV2ABC/A', 'G3ABC/EA8/P', 'KH6/VE3ABC/M', 'W1A/KH6', '/G3ABC', 'G3ABC/'])(
    '%s does not say where it is, so only the DXCC number logged for it does',
    (call) => {
      expect(flagEntity({ call, entity: G })).toBeNull()
      expect(flagEntity({ call, entity: G, dxcc: null })).toBeNull()
      expect(flagEntity({ call, entity: G, dxcc: 223 })).toBe(G)
    },
  )

  it('is none where nothing resolved, or the record says no entity', () => {
    for (const entity of [null, undefined, '']) expect(flagEntity({ call: '1B1AB', entity, dxcc: 215 })).toBeNull()
    expect(flagEntity({ call: 'W1AW', entity: 'United States', dxcc: 0 })).toBeNull()
  })
})

describe('flagCode', () => {
  it.each([
    ['Spain', 'ES'],
    ['Wales', 'GB-WLS'],
    ['Martinique', 'FR'],
    ['Crete', 'GR'],
    ['Sicily', 'IT'],
    ['Fed. Rep. of Germany', 'DE'],
    ['Republic of Korea', 'KR'],
    ['DPR of Korea', 'KP'],
    ['Republic of the Congo', 'CG'],
    ['Dem. Rep. of the Congo', 'CD'],
    ['Dominica', 'DM'],
    ['Niger', 'NE'],
  ])('%s is %s', (entity, code) => expect(flagCode(entity)).toBe(code))

  it.each(['Antarctica', 'Chagos Islands', 'ITU HQ', 'Sov Mil Order of Malta', 'Spratly Islands'])('%s has none', (e) =>
    expect(flagCode(e)).toBeNull(),
  )

  it('gives a deleted entity none', () => {
    expect(deleted.filter((e) => flagCode(e) !== null)).toEqual([])
  })

  it('guesses at nothing', () => {
    for (const e of [null, undefined, '', 'GERMANY', 'spain', 'constructor', '—']) expect(flagCode(e)).toBeNull()
  })
})
