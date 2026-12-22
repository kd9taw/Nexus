// SUPPORT NEXUS IN EVERY LANGUAGE. A key missing from a catalogue falls back to English and nothing else says so.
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

const KEYS = ['support.menu', 'support.title'] as const

describe('Support Nexus: strings', () => {
  it.each(Object.entries({ de: DE, es: ES, fr: FR, it: IT, ja: JA, ru: RU, zh: ZH, 'zh-hant': ZH_HANT } as Record<string, Record<string, unknown>>))(
    '%s has both, in its own words',
    (_lang, cat) => {
      for (const k of KEYS) {
        expect(cat[k], k).toBeTruthy()
        expect(cat[k], k).not.toBe(EN[k])
      }
      expect(cat['support.menu']).toContain('Nexus')
    },
  )
})
