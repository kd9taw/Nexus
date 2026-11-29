// THE MAP'S EMPTY LINE SAYS WHAT IT IS WAITING FOR, AND NEVER READS AS "YOUR LOCATION IS MISSING". It is shown
// while no decoded station has a grid; it used to open "No located stations yet", which an operator with a grid
// set read as an error about their own location. In all nine languages the line now opens with what has not
// happened yet (nothing decoded with a grid), still says where the map is centred, and names that grid as the
// operator's own, so the two cannot be confused. Read off the catalogues themselves.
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
const KEY = 'map.emptyHint'
/** Each language: how the old line opened (stations with no known position), the word it now opens on (decoded),
 *  and its word for "your" beside the grid. */
const LOCALES: Record<string, { cat: Catalog; old: RegExp; decoded: RegExp; yours: RegExp }> = {
  en: { cat: EN, old: /located stations|no location/i, decoded: /decoded/i, yours: /your grid \{\{grid\}\}/ },
  de: { cat: DE, old: /verorteten Stationen/i, decoded: /dekodiert/i, yours: /Ihren Locator \{\{grid\}\}/ },
  es: { cat: ES, old: /estaciones localizadas/i, decoded: /decodificad/i, yours: /tu locator \{\{grid\}\}/ },
  fr: { cat: FR, old: /station localisée/i, decoded: /décodée/i, yours: /votre locator \{\{grid\}\}/ },
  it: { cat: IT, old: /stazione localizzata/i, decoded: /decodificat/i, yours: /tuo locatore \{\{grid\}\}/ },
  ja: { cat: JA, old: /位置のわかる局/, decoded: /デコード/, yours: /あなたのグリッド\{\{grid\}\}/ },
  ru: { cat: RU, old: /станций с известным положением/i, decoded: /декодирован/i, yours: /вашем локаторе \{\{grid\}\}/ },
  zh: { cat: ZH, old: /已定位电台/, decoded: /解码/, yours: /你的网格 \{\{grid\}\}/ },
  'zh-hant': { cat: ZH_HANT, old: /已定位電台/, decoded: /解碼/, yours: /你的網格 \{\{grid\}\}/ },
}

describe('the map’s empty line', () => {
  for (const [lang, { cat, old, decoded, yours }] of Object.entries(LOCALES)) {
    it(`${lang}: opens with what is not decoded yet, and names the centre as the operator’s own grid`, () => {
      const line = cat[KEY]
      expect(typeof line, `${lang}: ${KEY}`).toBe('string')
      const s = line as string
      expect(s, `${lang}: still reads as a missing location`).not.toMatch(old)
      // Its first clause (up to the dash or colon) is about decoding.
      expect(s.split(/—|:/)[0], `${lang}: its opening`).toMatch(decoded)
      expect(s, `${lang}: whose grid`).toMatch(yours)
      expect(s.match(/\{\{\w+\}\}/g), `${lang}: its one placeholder`).toEqual(['{{grid}}'])
    })
  }
})
