// REPORT A PROBLEM IN EVERY LANGUAGE (promise 24) and NOWHERE IN A PANE (promise 19).
//
// The catalogues are partial by design (a missing key falls back to English), so nothing else fails when a new
// surface ships English-only in eight languages. This feature was promised whole: every `report.*` key is in all
// nine catalogues, with the English placeholders. The component and the notice are on the hardcoded-strings
// guard's migrated list (hardcoded-strings.test.ts), so no English can be baked into either.
//
// And it adds nothing to any cockpit: no pane vocabulary names it, so no ⊞ choice can hide or show it, and the
// stop-line sweeps (which read those vocabularies) are untouched by it.
import { describe, it, expect } from 'vitest'
import { EN } from './en'
import { DE } from './de'
import { ES } from './es'
import { FR } from './fr'
import { IT } from './it'
import { JA } from './ja'
import { RU } from './ru'
import { ZH } from './zh'
import { ZH_HANT } from './zh-hant'
import { ALL_PANEL_VOCABULARIES } from '../features/panelState'

const CATALOGUES = { de: DE, es: ES, fr: FR, it: IT, ja: JA, ru: RU, zh: ZH, 'zh-hant': ZH_HANT } as Record<string, Record<string, unknown>>
const KEYS = Object.keys(EN).filter((k) => k.startsWith('report.'))
const placeholders = (s: unknown) => [...String(s).matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]).sort()

describe('Report a problem — strings', () => {
  it('the feature has its strings (the control: an empty list would pass everything below)', () => {
    expect(KEYS.length).toBeGreaterThan(60)
    expect(KEYS).toContain('report.title')
  })

  it.each(Object.keys(CATALOGUES))('%s has every report.* key, with the English placeholders', (lang) => {
    const cat = CATALOGUES[lang]
    expect(KEYS.filter((k) => !(k in cat)), `missing in ${lang}`).toEqual([])
    const wrong = KEYS.filter((k) => JSON.stringify(placeholders(cat[k])) !== JSON.stringify(placeholders((EN as Record<string, unknown>)[k])))
    expect(wrong, `placeholders differ in ${lang}`).toEqual([])
  })
})

describe('Report a problem — in no pane', () => {
  it('no pane vocabulary names any part of it', () => {
    const ids = ALL_PANEL_VOCABULARIES.flatMap((v) => v.panelIds as readonly string[])
    expect(ids.length, 'control: the vocabularies are read').toBeGreaterThan(10)
    expect(ids.filter((id) => /report|problem/i.test(id))).toEqual([])
  })
})
