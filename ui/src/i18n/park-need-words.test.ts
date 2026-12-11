// #648: THE PARK NEED'S TOOLTIP SAYS WHAT CLEARS IT. It said the need "clears when you log them today", but only a
// contact logged WITH the park clears it, and a contact can be logged without one
// (the station is spotted at two parks, say). The operator worked the park, watched the PARK chip stay, and
// nothing said why. In every catalogue the tooltip now carries the POTA/SOTA board's own sentence about it.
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

// What each language calls the Logbook's own box for the park, the place to add a missing one.
describe('the park need names the box a missing park goes in', () => {
  for (const [lang, cat] of Object.entries(CATALOGS)) {
    it(lang, () => {
      const box = cat['logbook.field.parkTheirs.label'] as string
      expect(typeof box, `${lang} has the Logbook's box`).toBe('string')
      for (const key of ['need.chip.newPark.title', 'need.badge.park.title']) {
        expect(cat[key], `${lang}: ${key}`).toContain(box)
      }
    })
  }
})
