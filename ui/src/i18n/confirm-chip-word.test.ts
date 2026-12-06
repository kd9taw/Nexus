// #628: THE CONFIRM TAG HAS ONE WORD ON THE NEEDED BOARD. A Needed row's chip for the Confirm tag read "LoTW" while the
// filter chip for the same bucket read "Needs confirm" ("Da confermare"), so a row looked as if it matched no chip the
// operator had picked. In every catalogue the board's row chip now says the filter chip's word (in capitals, as the row
// chips are). The chip vocabulary itself keeps "LoTW", full and dense: its dense form is what the FT Call Roster's Need
// cell shows, and at the comfort floor that cell holds two chips of four letters; every honest longer word measured in
// real Chrome (`scripts/browser-probe --desktop needchip`) pushed a chip after it out of sight in six languages.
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

describe('the Confirm tag says one word on the Needed board\'s row and on its filter chip', () => {
  for (const [lang, cat] of Object.entries(CATALOGS)) {
    it(lang, () => {
      const filter = cat['needed.filter.confirm'] as string
      expect(typeof filter, `${lang} has the filter word`).toBe('string')
      expect(cat['needed.chip.confirm'], `${lang}: the row chip is the filter chip's word`).toBe(filter.toLocaleUpperCase(lang))
      // Everywhere else the chip keeps the vocabulary's word, which the Need cell has room for.
      expect(cat['need.chip.confirm.label'], `${lang}: the vocabulary's chip`).toBe('LoTW')
      expect(cat['need.chip.confirm.short'], `${lang}: the vocabulary's dense chip`).toBe('LoTW')
    })
  }
})
