// What Nexus says about RepeaterBook's data, everywhere an operator reads it: the only way to it is the
// operator's own token, which works once RepeaterBook lists Nexus on that account's API Apps page. No
// text may say that access for every user, without a token, exists or is on its way: until December 2026
// the README, the guide, Settings and every catalog said it was "pending RepeaterBook's approval".
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { DE } from './de'
import { EN } from './en'
import { ES } from './es'
import { FR } from './fr'
import { IT } from './it'
import { JA } from './ja'
import { RU } from './ru'
import { ZH } from './zh'
import { ZH_HANT } from './zh-hant'

const HINT = 'settings.confirmations.repeaterbook.token.hint'
const GAP = 'program.coverageGap'
/** Each catalog, and the words it promised shared access with. */
const LOCALES: Record<string, { cat: Record<string, unknown>; shared: RegExp }> = {
  en: { cat: EN, shared: /shared|pending|every Nexus user/i },
  de: { cat: DE, shared: /gemeinsam|Freigabe|alle Nexus-Nutzer/i },
  es: { cat: ES, shared: /compartido|pendiente|todos los usuarios/i },
  fr: { cat: FR, shared: /partag|attend|tous les utilisateurs/i },
  it: { cat: IT, shared: /condivis|in attesa|tutti gli utenti/i },
  ja: { cat: JA, shared: /共有|承認待ち|全Nexusユーザー/ },
  ru: { cat: RU, shared: /общий доступ|одобрени|всех пользователей/i },
  zh: { cat: ZH, shared: /共享|等待|所有 Nexus 用户/ },
  'zh-hant': { cat: ZH_HANT, shared: /共享|等待|所有 Nexus 使用者/ },
}

describe("RepeaterBook's data comes with the operator's own token alone", () => {
  for (const [loc, { cat, shared }] of Object.entries(LOCALES)) {
    it(`${loc}: Settings and the coverage note name the API Apps page and promise no shared access`, () => {
      for (const key of [HINT, GAP]) {
        expect(cat[key], key).toContain('API Apps')
        expect(cat[key], key).not.toMatch(shared)
      }
    })
  }

  it.each(['README.md', 'docs/guide/program.md', 'docs/guide/settings-reference.md'])('%s promises none either', (file) => {
    const text = readFileSync(resolve(process.cwd(), '..', file), 'utf8').replace(/\s+/g, ' ')
    expect(text).toMatch(/API Apps/)
    expect(text).not.toMatch(/shared (RepeaterBook )?access|pending RepeaterBook|until RepeaterBook approves/i)
  })
})
