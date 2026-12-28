// "SHARE WHAT MY RADIO DECODES" — WHAT AN OPERATOR READS BEFORE NEXUS SENDS WHAT THEIR RADIO DECODES to the
// Open Spotting Network. Consent text: the English is held here word for word, so a change to it is a change
// of what the operator agrees to and shows up as one. Every translation names the switch by its own label
// wherever the English does, and states the two facts an operator most needs: the decodes are kept with no
// time limit, and may be published with the operator's callsign as the receiver.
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
const CATALOGS: Record<string, Catalog> = { en: EN, de: DE, es: ES, fr: FR, it: IT, ja: JA, ru: RU, zh: ZH, 'zh-hant': ZH_HANT }
const text = (cat: Catalog, key: string): string => {
  const v = cat[key]
  return typeof v === 'string' ? v : ''
}

/** The consent text, word for word. */
const CONSENT: Record<string, string> = {
  'osn.consent.heard':
    '“Share what my radio decodes”, which follows “Share how my calls end”: about once a minute Nexus sends the FT8 and FT4 messages your radio decoded, with your callsign and four-character locator: the start of each period, the band and dial frequency, and each message as decoded with its signal report, time offset and audio offset. It also says in which periods your radio decoded nothing and in which you were transmitting, and for those the message you sent, with any locator in it cut to four characters, its audio offset and, only if you entered your radio’s rated power and the radio reports a level, its power. These are kept with no time limit and may be published with your callsign as the receiver, much as PSK Reporter shows who heard whom.',
  'osn.consent.stop.heard.step':
    'To stop only sending what your radio decodes, turn off “Share what my radio decodes” there.',
  'osn.consent.stop.heard.settings':
    'To stop only sending what your radio decodes, turn off “Share what my radio decodes”.',
  'osn.step.heard.title':
    'Open Spotting Network: what your radio decodes',
  'osn.step.heard.what':
    'You share how your calls end with the Open Spotting Network. Nexus can now also send it what your radio decodes, for the network’s open record of who heard whom.',
  'osn.step.heard.heading':
    'What sharing it sends',
  'osn.step.heard.sends':
    'About once a minute, the FT8 and FT4 messages your radio decoded, with your callsign and four-character locator: the start of each period, the band and dial frequency, and each message as decoded with its signal report, time offset and audio offset.',
  'osn.step.heard.periods':
    'In which periods your radio decoded nothing, and in which you were transmitting. For those, the message you sent, with any locator in it cut to four characters, its audio offset and, only if you entered your radio’s rated power in Settings ▸ Power and safety, its power: the level your radio reports, at that rated power. Your Station power setting is not sent with these.',
  'osn.step.heard.kept':
    'These are kept with no time limit and may be published with your callsign as the receiver, much as PSK Reporter shows who heard whom.',
  'osn.step.heard.only':
    'Only what Nexus decodes itself is sent, not what WSJT-X or JTDX passes to it. Audio and your logbook are not sent.',
  'osn.step.heard.contest':
    'Nothing is sent during a contest, Field Day or an Unassisted entry.',
  'osn.step.heard.rest':
    'Everything else you share with the network stays as it is, whatever you answer here.',
  'osn.step.heard.join':
    'Share what my radio decodes',
  'osn.step.heard.unticked':
    'Left unticked, nothing new is sent. In Settings ▸ Spots and alerts ▸ Open Spotting Network you can turn on “Share what my radio decodes” later, or off again.',
  'osn.settings.heard.label':
    'Share what my radio decodes',
  'osn.settings.heard.short':
    'About once a minute, the FT8 and FT4 messages your radio decodes, with your callsign. Kept with no time limit, and may be published with your callsign as the receiver. Nothing during a contest.',
  'osn.settings.heard.needsTakePart':
    'It needs “Share how my calls end” to be on.',
  'osn.settings.heard.hint':
    'While this and “Share how my calls end” are on, about once a minute Nexus sends the FT8 and FT4 messages it decoded itself, period by period, with your callsign without prefix or suffix, your four-character locator, the band and dial frequency, and the name and version of Nexus. Each message goes as decoded, with its signal report, time offset, audio offset and the decoder’s marks for a-priori and low-confidence decodes. A period in which nothing was decoded is sent as such, but only if sound came in for nearly all of it and, if Nexus controls your radio, the radio was answering. A period you transmitted in carries the message you sent, any locator in it cut to four characters, its audio offset and, only if you entered your radio’s rated power in Settings ▸ Power and safety, its power: the level your radio reports, at that rated power, never your Station power setting. A period Nexus did not finish decoding, or in which the dial moved, is left out, and so are decodes no error check accepted and, in a very busy period, all but the strongest 150. What WSJT-X or JTDX passes to Nexus is not sent. These are kept with no time limit and may be published with your callsign as the receiver. They wait in a file of their own on this computer until they are sent: at most 2,000 batches, none older than about a week. While this is off, nothing new is collected, and what waits is sent only once it is on again.',
}

const ALL = [...Object.keys(CONSENT), 'osn.settings.heard.counts.label', 'osn.settings.heard.sent', 'osn.settings.heard.waiting', 'osn.settings.heard.delete', 'osn.settings.heard.delete.failed']

describe('the English consent text is the text the operator approves', () => {
  it.each(Object.entries(CONSENT))('%s', (key, words) => {
    expect(text(EN, key)).toBe(words)
  })
})

describe('every catalogue', () => {
  it.each(Object.entries(CATALOGS))('%s: has every message, and the counts take both numbers', (_lang, cat) => {
    expect(ALL.filter((k) => text(cat, k).trim() === '')).toEqual([])
    for (const k of ['osn.settings.heard.sent', 'osn.settings.heard.waiting']) {
      expect(text(cat, k), k).toContain('{{periods}}')
      expect(text(cat, k), k).toContain('{{messages}}')
    }
  })
  it.each(Object.entries(CATALOGS))('%s: the switch goes by its own name wherever the text names it', (_lang, cat) => {
    const label = text(cat, 'osn.settings.heard.label')
    expect(text(cat, 'osn.step.heard.join')).toBe(label)
    for (const k of ['osn.consent.heard', 'osn.consent.stop.heard.step', 'osn.consent.stop.heard.settings', 'osn.step.heard.unticked']) expect(text(cat, k), k).toContain(label)
    const takePart = text(cat, 'osn.settings.takePart.label')
    for (const k of ['osn.consent.heard', 'osn.settings.heard.needsTakePart', 'osn.settings.heard.hint']) expect(text(cat, k), k).toContain(takePart)
  })
  const FOREVER: Record<string, RegExp> = {
    en: /no time limit/, de: /ohne zeitliche Begrenzung/i, es: /sin límite de tiempo/, fr: /sans limite de durée/, it: /senza limiti di tempo/,
    ja: /期限なく/, ru: /без ограничения срока/, zh: /无限期/, 'zh-hant': /無限期/,
  }
  const RECEIVER: Record<string, RegExp> = {
    en: /callsign as the receiver/, de: /Rufzeichen als Empfänger/, es: /indicativo como receptor/, fr: /indicatif comme récepteur/, it: /nominativo come ricevitore/,
    ja: /コールサインを受信者として/, ru: /позывным как приёмника/, zh: /呼号作为接收方/, 'zh-hant': /呼號作為接收方/,
  }
  it.each(Object.entries(CATALOGS))('%s: kept with no time limit, and publishable with the callsign as the receiver', (lang, cat) => {
    for (const k of ['osn.consent.heard', 'osn.step.heard.kept', 'osn.settings.heard.short', 'osn.settings.heard.hint']) {
      expect(text(cat, k), k).toMatch(FOREVER[lang])
      expect(text(cat, k), k).toMatch(RECEIVER[lang])
    }
  })
})

// Not every decode is sent (a period not finished, a dial that moved, the weakest past 150, …), so no
// catalogue says "every" message; and the decodes, kept with no time limit, carry that day's scrambled
// marker of the operator's internet address, which the marker sentence and the removal sentence both say.
describe('the decodes: not "every" message, and kept with the scrambled marker', () => {
  const EVERY: Record<string, RegExp> = {
    en: /every FT8/i, de: /jede FT8/i, es: /cada mensaje FT8/i, fr: /chaque message FT8/i, it: /ogni messaggio FT8/i,
    ja: /FT4 のすべて/, ru: /кажд\S* сообщени\S* FT8/i, zh: /每条 FT8/, 'zh-hant': /每則 FT8/,
  }
  const WITH_DECODES: Record<string, RegExp> = {
    en: /with each record, and with what your radio decodes, it stores a scrambled marker of it/,
    de: /Mit jedem Datensatz und mit dem, was dein Funkgerät dekodiert, speichert er eine verwürfelte Kennung/,
    es: /con cada registro, y con lo que decodifica tu radio, guarda un marcador ofuscado/,
    fr: /avec chaque enregistrement, et avec ce que décode ta radio, il en stocke un marqueur brouillé/,
    it: /con ogni record, e con ciò che decodifica la tua radio, ne conserva un marcatore offuscato/,
    ja: /各記録とともに、また無線機がデコードした内容とともに、アドレスを変換した目印/,
    ru: /с каждой записью, а также с тем, что декодирует ваш трансивер, он хранит закодированную метку/,
    zh: /每条记录以及你的电台解码到的内容附带保存的都是由地址生成的加扰标记/,
    'zh-hant': /每筆紀錄以及你的電台解碼到的內容附帶儲存的都是由位址產生的加擾標記/,
  }
  const KEPT_MARKER: Record<string, RegExp> = {
    en: /the times you were transmitting and that day’s scrambled marker of your internet address\./,
    de: /und der verwürfelten Kennung deiner Internetadresse von diesem Tag\./,
    es: /y el marcador ofuscado de tu dirección de internet de ese día\./,
    fr: /et le marqueur brouillé de ton adresse internet de ce jour-là\./,
    it: /e il marcatore offuscato del tuo indirizzo internet di quel giorno\./,
    ja: /およびその日のインターネットアドレスを変換した目印とともに保管されます。/,
    ru: /и с закодированной меткой вашего интернет-адреса за тот день\./,
    zh: /以及当天由你的网络地址生成的加扰标记。/,
    'zh-hant': /以及當天由你的網路位址產生的加擾標記。/,
  }
  it.each(Object.entries(CATALOGS))('%s: no sentence says every message is sent', (lang, cat) => {
    for (const k of ['osn.consent.heard', 'osn.step.heard.sends', 'osn.settings.heard.short', 'osn.settings.heard.hint']) {
      expect(text(cat, k), k).not.toBe('')
      expect(text(cat, k), k).not.toMatch(EVERY[lang])
    }
  })
  it.each(Object.entries(CATALOGS))('%s: the marker is stored with the decodes, and kept with them after a removal', (lang, cat) => {
    expect(text(cat, 'osn.settings.marker')).toMatch(WITH_DECODES[lang])
    expect(text(cat, 'osn.consent.removal')).toMatch(KEPT_MARKER[lang])
  })
})
