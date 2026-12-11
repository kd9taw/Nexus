// THE SAT VUCC CARD SAYS WHAT THE ENGINE DOES WITH THE ISS. The card's tagging note read "ISS excepted — no LoTW
// designator to derive" long after the engine began stamping ISS contacts with LoTW's own name for the station,
// `ARISS`, so the card told the operator the opposite of what the log received. This holds every catalogue's note to
// the engine's table (read from engine.rs, so dropping the mapping there turns this red until the words follow): while
// the ISS maps to ARISS, each note names ARISS; were the mapping gone, none may.
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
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

// Resolved from the cwd (vitest runs in ui/).
const ENGINE = readFileSync(resolve(process.cwd(), '../crates/tempo-app/src/engine.rs'), 'utf8')
const ISS_TAGGED = ENGINE.includes('("ISS (ZARYA)", "ARISS")')

describe("the Sat VUCC card's tagging note matches the engine's ISS mapping", () => {
  for (const [lang, cat] of Object.entries(CATALOGS)) {
    it(lang, () => {
      const note = cat['awards.satVucc.note.tagging'] as string
      expect(typeof note, `${lang} has the note`).toBe('string')
      expect(note.includes('ARISS'), `${lang}: the note names ARISS exactly when the engine tags the ISS so`).toBe(ISS_TAGGED)
    })
  }

  it('the English note does not call the ISS an exception while it is tagged', () => {
    if (ISS_TAGGED) expect(EN['awards.satVucc.note.tagging']).not.toMatch(/except/i)
  })
})
