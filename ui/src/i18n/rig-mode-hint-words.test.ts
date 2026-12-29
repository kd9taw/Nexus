// THE RED "rig: AM" NOTE SAYS WHAT TRANSMIT DOES (#793). With TX already on, a PTT press keys the radio in the mode it
// stands in: Nexus does not write its own mode before every over. The hint said "TX uses LSB". It also sent the operator
// to the band button, which leaves the radio alone when it is the band in use; the mode button is what sends the mode.
//
// Read off all nine catalogs.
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

/** "TX uses", and "re-pick" or "pick the band", as each catalog said them. */
const GONE: Record<string, RegExp> = {
  en: /TX uses|pick the band/i,
  de: /TX nutzt|Band (neu )?wählen/,
  es: /TX usa|elegir la banda|elige la banda/,
  fr: /TX utilise|choisissez la bande/,
  it: /TX usa|scegli la banda/,
  ja: /TXは|バンドを選び/,
  ru: /TX использует|выберите диапазон/,
  zh: /发射使用|选择波段/,
  'zh-hant': /發射使用|選擇波段/,
}

describe('the hint of the "rig:" mode note', () => {
  it.each(Object.entries(CATALOGS))('%s: names both modes, the radio’s once more as what goes out, and no band button', (lang, cat) => {
    const phone = String(cat['phone.rigMismatch.title'])
    expect(phone).not.toMatch(GONE[lang])
    expect(phone.match(/\{\{rigMode\}\}/g)?.length, 'on the radio, and on the air').toBe(2)
    expect(phone).toContain('{{mode}}')
    expect(phone).toContain('PTT')
    expect(String(cat['topbar.rigMode.title'])).not.toMatch(GONE[lang])
  })
})
