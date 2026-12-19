// THE "DATA MODES USE PLAIN SSB" HINT SAYS WHEN TO TURN IT ON (#676). On some radios the data mode Nexus asks for comes
// out as the radio's RTTY or FSK mode, and the switch is the cure, but the hint only said to leave it off.
//
// Read off all nine catalogs: the new sentence stands right after the opening "leave this off" warning, and the warning
// that plain SSB can transmit no RF at all is still there.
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

type Catalog = Readonly<Record<string, unknown>>
const CATALOGS: Record<string, Catalog> = { en: EN, de: DE, es: ES, fr: FR, it: IT, ja: JA, ru: RU, zh: ZH, 'zh-hant': ZH_HANT }
const HINT = 'settings.rigControl.plainSsb.hint'

/** The no-RF warning's bold words in each catalog. */
const NO_RF: Record<string, string> = {
  en: '<b>no RF at all</b>',
  de: '<b>überhaupt keine HF</b>',
  es: '<b>nada de RF</b>',
  fr: '<b>aucune RF</b>',
  it: '<b>nessuna RF</b>',
  ja: '<b>RFがまったく送信されません</b>',
  ru: '<b>совсем не излучает RF</b>',
  zh: '<b>完全不发射频</b>',
  'zh-hant': '<b>完全不發射頻</b>',
}

describe('the "Data modes use plain SSB" hint', () => {
  it.each(Object.entries(CATALOGS))('%s: says to turn it on when a digital mode puts the radio in RTTY or FSK', (lang, cat) => {
    const hint = String(cat[HINT])
    // The bold "leave this off" opening, then the one new sentence.
    const [opening, rest] = hint.split('</b>')
    expect(opening.startsWith('<b>'), 'the leave-it-off opening').toBe(true)
    const sentence = rest.trim().split(/[.。]/)[0]
    expect(sentence).toContain('FT8')
    // FSK on its own: the next sentence already says RTTY-AFSK.
    expect(sentence).toMatch(/RTTY.*(?<!A)FSK/)
    expect(hint, 'the no-RF warning').toContain(NO_RF[lang])
  })
})
