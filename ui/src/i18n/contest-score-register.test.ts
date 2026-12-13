// THE CONTEST SCORE NOTES AND THE LOCATION WARNING ADDRESS THE OPERATOR AS THEIR NEIGHBOURS DO.
//
// The German, French and Spanish catalogues speak to the operator informally (du, tu, tú). The ARRL
// 10-Meter Contest's maritime-region note shipped in the formal form (Sie, vous, su), one sentence
// in a register none of its neighbours use. Read off every key in the two families.
import { describe, it, expect } from 'vitest'
import { DE } from './de'
import { ES } from './es'
import { FR } from './fr'

type Catalog = Readonly<Record<string, unknown>>
const FORMAL: Record<string, { cat: Catalog; formal: RegExp }> = {
  de: { cat: DE, formal: /\b(Sie|Ihr|Ihre|Ihren|Ihrem|Ihrer|Ihnen)\b/ },
  fr: { cat: FR, formal: /\b(vous|votre|vos)\b/i },
  es: { cat: ES, formal: /\b(usted|ustedes|su|sus)\b/i },
}
const FAMILIES = ['settings.contestScore.', 'logEntry.contest.location.']

describe('the contest score notes and the location warning are informal', () => {
  for (const [lang, { cat, formal }] of Object.entries(FORMAL)) {
    it(lang, () => {
      const keys = Object.keys(cat).filter((k) => FAMILIES.some((f) => k.startsWith(f)))
      // The walk found the notes it guards (maritimeRegion among them), not an empty family.
      expect(keys).toContain('settings.contestScore.maritimeRegion')
      expect(keys.length).toBeGreaterThan(5)
      const formalOnes = keys.filter((k) => formal.test(String(cat[k])))
      expect(formalOnes).toEqual([])
      // POSITIVE CONTROL: the shipped formal sentence trips the same pattern.
      const shipped = {
        de: 'Tragen Sie sie wie gesendet ins Feld für die laufende Nummer ein — Ihr Ergebnis dort kann also höher sein.',
        fr: 'Notez-la telle quelle — votre score y sera donc peut-être plus élevé.',
        es: 'Anótela tal como la envía; así que su puntuación allí puede ser mayor.',
      }[lang]
      expect(formal.test(String(shipped))).toBe(true)
    })
  }
})
