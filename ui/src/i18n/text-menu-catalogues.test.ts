// RIGHT-CLICK TO COPY IN EVERY LANGUAGE. The catalogues are partial by design (a missing key falls back to English),
// so nothing else fails when the right-click menu ships English-only in eight languages: every `textMenu.*` key is
// in all nine catalogues. Its two files are on the hardcoded-strings guard's migrated list, so no English is baked in.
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

const CATALOGUES = { de: DE, es: ES, fr: FR, it: IT, ja: JA, ru: RU, zh: ZH, 'zh-hant': ZH_HANT } as Record<string, Record<string, unknown>>
const KEYS = Object.keys(EN).filter((k) => k.startsWith('textMenu.'))

describe('the right-click menu — strings', () => {
  it('has its strings (the control: an empty list would pass everything below)', () => {
    expect(KEYS.sort()).toEqual(['textMenu.aria', 'textMenu.copy', 'textMenu.cut', 'textMenu.paste', 'textMenu.selectAll'])
  })

  it.each(Object.keys(CATALOGUES))('%s has every textMenu.* key, translated', (lang) => {
    const cat = CATALOGUES[lang]
    expect(KEYS.filter((k) => typeof cat[k] !== 'string' || !(cat[k] as string).trim()), `missing in ${lang}`).toEqual([])
  })
})
