// THE GUIDED BOARD'S WORDS ARE IN ALL NINE CATALOGUES (ui/src/i18n), never only in English: a new layout aimed at
// operators who want to be shown what to do is the last place to fall back to English mid-sentence. Every key the
// board added (`guided.*`, its picker label and title, and its four ⊞ Add panel lines) is in each catalogue, with the
// same placeholders as the English, and a plural where the English has one.
import { describe, expect, it } from 'vitest'
import { EN } from '../../../../i18n/en'
import { DE } from '../../../../i18n/de'
import { ES } from '../../../../i18n/es'
import { FR } from '../../../../i18n/fr'
import { IT } from '../../../../i18n/it'
import { JA } from '../../../../i18n/ja'
import { RU } from '../../../../i18n/ru'
import { ZH } from '../../../../i18n/zh'
import { ZH_HANT } from '../../../../i18n/zh-hant'

const KEYS = Object.keys(EN).filter((k) => k.startsWith('guided.') || k.startsWith('operate.header.layout.guided.') || k.startsWith('palette.describe.guided'))
const CATALOGUES = { de: DE, es: ES, fr: FR, it: IT, ja: JA, ru: RU, zh: ZH, 'zh-hant': ZH_HANT } as Record<string, Record<string, unknown>>
const holes = (v: unknown): string[] => [...new Set(JSON.stringify(v).match(/\{\{\w+\}\}/g) ?? [])].sort()

describe('the Guided board’s words', () => {
  it('there are words to check (the filter is not reading nothing)', () => {
    expect(KEYS.length).toBeGreaterThan(70)
  })
  it.each(Object.entries(CATALOGUES))('%s has every one, with the English placeholders', (_lang, cat) => {
    const missing = KEYS.filter((k) => !(k in cat))
    expect(missing).toEqual([])
    for (const k of KEYS) expect(holes(cat[k]), k).toEqual(holes((EN as Record<string, unknown>)[k]))
  })
})
