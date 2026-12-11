// Not a jsdom test: it reads the vendored country file off disk, as countryExclude.catalog.test.ts does.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { ENTITY_FLAG, NO_FLAG, flagCode } from './entityFlag'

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
})

describe('flagCode', () => {
  it.each([
    ['Spain', 'ES'],
    ['Wales', 'GB-WLS'],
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

  it.each(['Antarctica', 'ITU HQ', 'Sov Mil Order of Malta', 'Spratly Islands'])('%s has none', (e) =>
    expect(flagCode(e)).toBeNull(),
  )

  it('gives a deleted entity none', () => {
    expect(deleted.filter((e) => flagCode(e) !== null)).toEqual([])
  })

  it('guesses at nothing', () => {
    for (const e of [null, undefined, '', 'GERMANY', 'spain', 'constructor', '—']) expect(flagCode(e)).toBeNull()
  })
})
