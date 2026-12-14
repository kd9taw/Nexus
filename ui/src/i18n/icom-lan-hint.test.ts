// THE CONNECTION HINT NO LONGER SAYS EVERY ICOM ON ITS LAN PORT NEEDS A PROGRAM IN BETWEEN (#563). Nexus has its own
// Icom network connection: the Icoms it supports there connect directly, for receive and control (Beta, no transmit
// yet). A program in between (wfview, RS-BA1) is still the way to transmit, or to reach an Icom it does not support.
//
// Read off all nine catalogs: the hint names the catalog's own word for the Icom network choice, and no longer makes the
// program in between a rule for every Icom.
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
const HINT = 'settings.rigControl.conn.hint'

/** The stale rule as each catalog worded it: every Icom on its LAN port needs a program in between. */
const STALE: Record<string, string> = {
  en: 'needs a program in between',
  de: 'braucht ein Programm dazwischen',
  es: 'necesita un programa intermedio',
  fr: "a besoin d'un programme intermédiaire",
  it: 'ha bisogno di un programma in mezzo',
  ja: '間に入るプログラムが必要です',
  ru: 'требует промежуточной программы',
  zh: '时需要中间程序',
  'zh-hant': '時需要中間程式',
}

describe('the Connection hint on an Icom LAN port', () => {
  it.each(Object.entries(CATALOGS))('%s: names the Icom network choice, and the stale rule is gone', (lang, cat) => {
    const hint = String(cat[HINT])
    // The choice as the Connection picker shows it in this language: "Icom network (LAN / Wi-Fi) — Beta" → "Icom network".
    const choice = String(cat['settings.rigControl.conn.icomlan']).split(/\s*[（(]/)[0]
    expect(hint, 'the Icom network choice').toContain(choice)
    expect(hint, 'the stale sentence').not.toContain(STALE[lang])
  })
})
