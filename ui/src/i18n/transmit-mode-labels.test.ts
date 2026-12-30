// A MODE THAT TRANSMITS IS NOT LABELED RECEIVE, in the mode menu's tooltip or in the Features list,
// in any language.
//
// PSK and JTTY came with their decoder first, so their labels ended "(receive)", and kept it after
// both had learned to send. The modes that transmit are read off the list of commands that put the
// radio on the air (`StartsTx`), so a mode that gets a transmitter is asked here by itself.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { EN } from './en'
import { DE } from './de'
import { ES } from './es'
import { FR } from './fr'
import { IT } from './it'
import { JA } from './ja'
import { RU } from './ru'
import { ZH } from './zh'
import { ZH_HANT } from './zh-hant'

/** Each catalog, with its word for receive as a label in brackets writes it. */
const CATALOGS: Record<string, [catalog: Readonly<Record<string, unknown>>, receive: string]> = {
  en: [EN, 'receive'],
  de: [DE, 'Empfang'],
  es: [ES, 'recepción'],
  fr: [FR, 'réception'],
  it: [IT, 'ricezione'],
  ja: [JA, '受信'],
  ru: [RU, 'приём'],
  zh: [ZH, '接收'],
  'zh-hant': [ZH_HANT, '接收'],
}

const commands = readFileSync(fileURLToPath(new URL('../../../crates/tempo-client/src/classes.rs', import.meta.url)), 'utf8')
/** The modes with a label of their own that have a command that transmits. */
const TRANSMIT = Object.keys(EN)
  .flatMap((k) => /^features\.(\w+)\.oneLine$/.exec(k)?.[1] ?? [])
  .filter((mode) => new RegExp(`^\\s*\\("${mode}_\\w+",\\s*StartsTx,`, 'm').test(commands))

/** What a label says in brackets, in either width of bracket. */
const bracketed = (text: string) => [...text.matchAll(/[(（]([^)）]*)[)）]/g)].map((m) => m[1].toLowerCase())

describe('a mode that transmits', () => {
  it('is found by its transmit commands', () => {
    expect([...TRANSMIT].sort()).toEqual(['aprs', 'js8', 'jtty', 'psk', 'rtty', 'sstv'])
  })

  it.each(Object.keys(CATALOGS))('is not labeled receive: %s', (locale) => {
    const [catalog, receive] = CATALOGS[locale]
    const wrong = TRANSMIT.flatMap((mode) => [`nav.digital.${mode}.title`, `features.${mode}.oneLine`]).filter((key) => {
      expect(catalog[key], key).toBeTypeOf('string')
      return bracketed(catalog[key] as string).some((b) => b.includes(receive.toLowerCase()))
    })
    expect(wrong).toEqual([])
  })
})
