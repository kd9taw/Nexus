// TWO LINES AN UPGRADER READS AT LAUNCH, held to what is true on screen. Read off the catalogues themselves.
//
// 1. THE FIRST-CONTACT WALK'S TX LINE names the TX button by the face it shows. That button reads its STATE
//    (TX Off while transmit is off, TX On while it is on: ShellBars, CockpitTxStrip, OperateQsoStrip), and the
//    line once said "{{txOn}} turns TX off", read at a moment the button says TX Off. It now says the button reads
//    {{txOff}} as Nexus opens, that a press turns TX on (and it then reads {{txOn}}), and that a second press turns
//    it off once the current period ends.
// 2. THE WELCOME'S FIRST LINE is shown to a 1.26 beta tester as well as to an operator updating from 1.25, so it
//    names no version: "everything Nexus did before".
import { describe, expect, it } from 'vitest'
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
/** Each language, and how its old TX line had the TX On face turn TX off. */
const LOCALES: Record<string, { cat: Catalog; old: RegExp }> = {
  en: { cat: EN, old: /\{\{txOn\}\} turns TX off/ },
  de: { cat: DE, old: /\{\{txOn\}\} schaltet TX aus/ },
  es: { cat: ES, old: /\{\{txOn\}\} desactiva TX/ },
  fr: { cat: FR, old: /\{\{txOn\}\} désactive TX/ },
  it: { cat: IT, old: /\{\{txOn\}\} spegne/ },
  ja: { cat: JA, old: /\{\{txOn\}\} は現在のピリオド/ },
  ru: { cat: RU, old: /\{\{txOn\}\} выключает/ },
  zh: { cat: ZH, old: /\{\{txOn\}\} 会在/ },
  'zh-hant': { cat: ZH_HANT, old: /\{\{txOn\}\} 會在/ },
}

describe('the walk’s TX line and the welcome’s first line', () => {
  for (const [lang, { cat, old }] of Object.entries(LOCALES)) {
    it(`${lang}: the TX line names the face the button shows, and the welcome names no version`, () => {
      const tx = cat['firstContact.step.tx'] as string
      expect(typeof tx, `${lang}: firstContact.step.tx`).toBe('string')
      expect(tx, `${lang}: the TX On face still turns TX off`).not.toMatch(old)
      for (const p of ['{{txOff}}', '{{txOn}}', '{{stop}}']) expect(tx, `${lang}: ${p}`).toContain(p)
      // The face shown as Nexus opens comes first; the face after a press, second.
      expect(tx.indexOf('{{txOff}}')).toBeLessThan(tx.indexOf('{{txOn}}'))
      const intro = cat['frame.welcome.intro'] as string
      expect(typeof intro, `${lang}: frame.welcome.intro`).toBe('string')
      expect(intro, `${lang}: the welcome names a version a beta tester never ran`).not.toMatch(/\d\.\d/)
    })
  }
})
