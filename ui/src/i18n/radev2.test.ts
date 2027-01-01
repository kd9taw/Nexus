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

it('says in no language that RADEV2 only receives, and names the computer microphone in each', () => {
  const words: [catalog: object, receive: RegExp, microphone: RegExp][] = [
    [EN, /receiv/i, /computer microphone/], [DE, /empf[aä]ng/i, /Computermikrofon/], [ES, /recib|recep|escuch/i, /micrófono del ordenador/],
    [FR, /réce|recev|écout/i, /micro de l'ordinateur/], [IT, /ricev|ricez/i, /microfono del computer/], [JA, /受信/, /パソコンのマイク/],
    [RU, /приним|приём/i, /микрофона компьютера/], [ZH, /接收/, /电脑麦克风/], [ZH_HANT, /接收/, /電腦麥克風/],
  ]
  for (const [catalog, receive, microphone] of words) {
    const said = (key: string) => (catalog as Record<string, string>)[`phone.freedvNative.${key}`]
    for (const key of ['title.more', 'mode.title', 'refusal.notYet']) expect(said(key), key).not.toMatch(receive)
    for (const key of ['mode.title', 'refusal.notYet']) expect(said(key), key).toMatch(microphone)
    expect(said('receiving') + said('noMic'), 'CONTROL: the word is found where it stands').toMatch(receive)
  }
})

it('says in nine languages that the radio is keyed by something else than Nexus, and names no mode it may not be in', () => {
  const all = [EN, DE, ES, FR, IT, JA, RU, ZH, ZH_HANT].map((c) => (c as Record<string, unknown>)['phone.freedvNative.radioKeyed'])
  for (const words of all) for (const name of ['RADEV2', 'Nexus']) expect(words).toContain(name)
  for (const words of all) expect(words).not.toContain('USB')
  expect(new Set(all).size).toBe(9)
})

it('an over that ended because RADEV2 stopped finds its reason in nine languages', () => {
  for (const c of [EN, DE, ES, FR, IT, JA, RU, ZH, ZH_HANT]) expect((c as Record<string, unknown>)['shell.lane.pcMic.interrupted']).toContain('RADEV2')
})
