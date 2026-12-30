// What RADEV2 says in every language: why a press does nothing (the mode it is about and the two that talk), and what
// goes out when the radio itself is keyed.
import { expect, it } from 'vitest'
import { EN } from './en'
import { DE } from './de'
import { ES } from './es'
import { FR } from './fr'
import { IT } from './it'
import { JA } from './ja'
import { RU } from './ru'
import { ZH } from './zh'
import { ZH_HANT } from './zh-hant'

it('names RADEV2, USB and LSB in nine languages, each in words of its own', () => {
  const all = [EN, DE, ES, FR, IT, JA, RU, ZH, ZH_HANT].map((c) => (c as Record<string, unknown>)['phone.freedvNative.refusal.notYet'])
  for (const words of all) for (const name of ['RADEV2', 'USB', 'LSB']) expect(words).toContain(name)
  expect(new Set(all).size).toBe(9)
})

it('says in nine languages that the radio sends USB voice and not RADEV2', () => {
  const all = [EN, DE, ES, FR, IT, JA, RU, ZH, ZH_HANT].map((c) => (c as Record<string, unknown>)['phone.freedvNative.radioKeyed'])
  for (const words of all) for (const name of ['RADEV2', 'USB']) expect(words).toContain(name)
  expect(new Set(all).size).toBe(9)
})
