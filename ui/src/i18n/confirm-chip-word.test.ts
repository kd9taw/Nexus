// #628: THE CONFIRM TAG HAS ONE WORD. A Needed row's chip for the Confirm tag read "LoTW" while the filter chip
// for the same bucket read "Needs confirm" ("Da confermare"), so a row looked as if it matched no chip the operator
// had picked. In every catalogue the row's chip now says the filter chip's word (in capitals, as the row chips are),
// and its dense form starts the same word.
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

const CATALOGS: Record<string, Readonly<Record<string, unknown>>> = { en: EN, de: DE, es: ES, fr: FR, it: IT, ja: JA, ru: RU, zh: ZH, 'zh-hant': ZH_HANT }

describe('the Confirm tag says one word on the row and on the filter chip', () => {
  for (const [lang, cat] of Object.entries(CATALOGS)) {
    it(lang, () => {
      const filter = cat['needed.filter.confirm'] as string
      const label = cat['need.chip.confirm.label'] as string
      const short = cat['need.chip.confirm.short'] as string
      expect(typeof filter, `${lang} has the filter word`).toBe('string')
      expect(label, `${lang}: the row chip is the filter chip's word`).toBe(filter.toLocaleUpperCase(lang))
      // The dense form is the word cut short, never another word.
      expect(label.startsWith(short.replace(/\.$/, '')), `${lang}: "${short}" is "${label}" cut short`).toBe(true)
    })
  }
})
