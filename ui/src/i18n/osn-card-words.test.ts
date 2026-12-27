// THE STATION REPORT CARD'S WORDS. What stands beside its button is consent text: a press sends a callsign, so the
// English is held here word for word, and a change to it is a change of what the operator is told. The status and
// explaining sentences are the network's own, unchanged. Every translation states the facts an operator most needs:
// where the callsign goes, for how long it is kept, and that nothing goes without a press.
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

const APPROVED: Record<string, string> = {
  'osn.card.title': 'Station report card',
  'osn.card.what': 'How strongly a station is heard and how well it hears, band by band, against the middle station of its area. FT8 and FT4, from the last 7 full UTC days, made once a day. A station new to the reports gets a provisional card, renewed every 15 minutes.',
  'osn.card.call': 'Callsign',
  'osn.card.show.mine': 'Show my card',
  'osn.card.show.other': 'Show card',
  'osn.card.back': 'Back to my callsign (sends nothing)',
  'osn.card.only': 'Sent only when you press.',
  'osn.card.only.rest': 'Nexus never asks for a card by itself, and never for the stations you decode.',
  'osn.card.sends.h': 'What a press sends',
  'osn.card.sends.where': "The callsign in the box goes to the Open Spotting Network's server, api.openspotting.org; “Open” sends the card's callsign and the band. You need not take part in the network. One callsign at a time.",
  'osn.card.sends.kept': "The network's server keeps no record of who asked. Cloudflare, which hosts it, keeps the request in its logs for up to seven days: the callsign in the box or on the card, the band you open, your internet address, the name and version of Nexus, and what Cloudflare works out from the address: the name of the network and the rough place, including country, region, city, postal code, approximate coordinates and time zone. Whoever runs the server can read that log.",
  'osn.card.sends.saved': 'Nexus saves neither the callsign you look up nor the card: both are gone when you ask for another or close Nexus.',
  'osn.card.idle': 'No card asked for yet.',
  'osn.card.slow': 'Still waiting. Nexus stops waiting after 20 seconds.',
  'osn.card.noAnswer': 'No answer from the Open Spotting Network. Nothing is asked again until you press.',
  'osn.card.contest': 'Not asked during a contest, Field Day or an Unassisted entry. Nothing was sent. Press again when it is over.',
  'osn.card.notCallsign': 'That is not a callsign Nexus can ask about. Nothing was sent.',
  'osn.card.refused': 'The server did not take this request: {{why}}',
  'osn.card.noCards': 'The server has no report cards to give right now: {{why}}. Nothing is asked again until you press.',
  'osn.card.wait': 'The server asks for a wait. You can press again at {{time}} UTC.',
  'osn.card.unreadable': 'The answer was not in a form this version of Nexus reads. Nothing is shown.',
  'osn.card.driving': "The report card is asked for on the station's own screen.",
  'osn.card.reads': 'The server reads {{typed}} as {{call}}.',
  'osn.card.notShown.why': 'Not shown: {{why}}',
  'osn.card.notShown': 'Not shown.',
  'osn.card.days': '{{days}} full UTC days to {{date}}',
  'osn.card.early': 'Provisional, from reports up to {{time}} UTC',
  'osn.card.readAt': 'read {{time}} UTC',
  'osn.card.col.sending': '{{mode}} sending',
  'osn.card.col.hearing': '{{mode}} hearing',
  'osn.card.col.units': 'dB · ± · pair-hours',
  'osn.card.open': 'Open',
  'osn.card.open.band': 'Open {{band}}',
  'osn.card.open.note': 'Opening a band asks the server again, for that band of this callsign.',
  'osn.card.allBands': 'All bands (asks nothing)',
  'osn.card.sending': 'Sending strength',
  'osn.card.hearing': 'Hearing strength',
  'osn.card.balance': 'Balance — sending less hearing',
  'osn.card.balance.heard': 'heard better than it hears, against the middle station of its area',
  'osn.card.balance.hears': 'hears better than it is heard, against the middle station of its area',
  'osn.card.direction': 'Sending by direction',
  'osn.card.direction.note': 'dB against its own sending. n/s: not shown, under 20 pair-hours that way.',
  'osn.card.ns': 'n/s',
  'osn.card.pattern': 'Pattern',
  'osn.card.pattern.clear': 'Best {{best}}, worst {{worst}}, {{spread}} dB apart',
  'osn.card.pattern.none': 'No clear pattern',
  'osn.card.dayNight': 'Day and night',
  'osn.card.dayNight.note': 'hearing by day less hearing by night',
  'osn.card.worst': 'Worst hour for hearing',
  'osn.card.worst.value': '{{hour}}:00 UTC, {{swing}} dB under its best hour',
  'osn.card.reach': 'Receivers reached',
  'osn.card.reach.value': '{{n}}, of them {{far}} at 3,000 km or more',
  'osn.card.reach.area': "(the area's middle station: {{n}} and {{far}})",
  'osn.card.half': 'Middle half of the area',
  'osn.card.half.sending': 'sending {{from}} to {{to}} dB',
  'osn.card.half.hearing': 'hearing {{from}} to {{to}} dB',
  'osn.card.week': 'Week by week',
  'osn.card.week.note': 'sending / hearing.',
  'osn.card.week.changed': 'Changed by 3 dB or more since the week before.',
  'osn.card.week.same': 'No change of 3 dB or more.',
  'osn.card.status.early': 'Provisional. Early figures from the receivers heard so far today. The next daily run replaces them with full figures.',
  'osn.card.status.thin': '{{call}} was heard, but not enough for any figure yet. A figure needs 50 pair-hours on a band.',
  'osn.card.status.none': 'The last daily run did not see {{call}} in its 7 days of spots, so there is no card.',
  'osn.card.status.withheld': "This card is withheld at the station's request. The station still counts in its area's figures.",
  'osn.card.status.stale': 'These figures come from a daily run more than 36 hours old. They are kept, but out of date.',
  'osn.card.explain.figure': "Each figure is in dB against the middle station of this station's area (its Maidenhead field) on that band: 0 dB is that station. Sending strength is how strongly the station is heard; hearing strength is how well it hears, from the spots it reports.",
  'osn.card.explain.pm': '± is the range that 8 in 10 stations stayed inside from one week to the next; pair-hours are the sender-and-receiver hours a figure rests on.',
}

describe('the English is the text the operator approved', () => {
  it.each(Object.entries(APPROVED))('%s', (key, words) => {
    expect(text(EN, key)).toBe(words)
  })
})

/** What Cloudflare works out from the address, the last two of it: the words each language has for them. */
const WORKED_OUT: Record<string, [string, string]> = {
  de: ['Koordinaten', 'Zeitzone'],
  es: ['coordenadas', 'zona horaria'],
  fr: ['coordonnées', 'fuseau horaire'],
  it: ['coordinate', 'fuso orario'],
  ja: ['座標', 'タイムゾーン'],
  ru: ['координаты', 'часовой пояс'],
  zh: ['坐标', '时区'],
  'zh-hant': ['座標', '時區'],
}

/** What each language calls the card, as the consent sentences name it. */
const CARD: Record<string, string> = {
  de: 'Stationszeugnis',
  es: 'informe de estación',
  fr: 'bulletin de station',
  it: 'pagella di stazione',
  ja: 'レポートカード',
  ru: 'карточку станции',
  zh: '报告卡',
  'zh-hant': '報告卡',
}

/** A band, in each language. */
const BAND: Record<string, string> = { de: 'band', es: 'banda', fr: 'bande', it: 'banda', ja: 'バンド', ru: 'диапазон', zh: '波段', 'zh-hant': '波段' }

describe('every translation', () => {
  const others = Object.entries(CATALOGS).filter(([l]) => l !== 'en')
  it.each(others)('%s says all of it, in its own words', (_l, cat) => {
    for (const key of Object.keys(APPROVED)) {
      expect(text(cat, key), key).not.toBe('')
      if (key !== 'osn.card.ns' && key !== 'osn.card.pattern') expect(text(cat, key), key).not.toBe(text(EN, key))
    }
  })
  it.each(others)('%s says what is worked out from the address', (l, cat) => {
    for (const word of WORKED_OUT[l]) expect(text(cat, 'osn.card.sends.kept')).toContain(word)
  })
  it.each(others)('%s says beside "nothing is sent" that a press for a card still sends a callsign', (l, cat) => {
    expect(text(cat, 'osn.consent.stop.step')).toContain(CARD[l])
    expect(text(cat, 'osn.consent.stop.settings.figures')).toContain(CARD[l])
  })
  it.each(others)('%s says by the name on its button that "Open" sends the band, and that the band is kept', (l, cat) => {
    expect(text(cat, 'osn.card.sends.where')).toContain(text(cat, 'osn.card.open'))
    expect(text(cat, 'osn.card.sends.where').toLowerCase()).toContain(BAND[l])
    expect(text(cat, 'osn.card.sends.kept').toLowerCase()).toContain(BAND[l])
  })
  it.each(others)('%s names the server, who keeps the request, and the program', (_l, cat) => {
    expect(text(cat, 'osn.card.sends.where')).toContain('api.openspotting.org')
    expect(text(cat, 'osn.card.sends.where')).toContain('Open Spotting Network')
    expect(text(cat, 'osn.card.sends.kept')).toContain('Cloudflare')
    expect(text(cat, 'osn.card.sends.kept')).toContain('Nexus')
    expect(text(cat, 'osn.card.contest')).toContain('Field Day')
  })
})

/** The cards, more than one, as the status line names them (in Russian the stem: the two sentences take two cases). */
const CARDS: Record<string, string> = {
  de: 'Stationszeugnisse',
  es: 'informes de estación',
  fr: 'bulletins de station',
  it: 'pagelle di stazione',
  ja: 'レポートカード',
  ru: 'карточ',
  zh: '报告卡',
  'zh-hant': '報告卡',
}

/** The band figures, and what they send: the first two letters of the locator, and the band. */
const FIGURES: Record<string, [string, string, string]> = {
  de: ['Banddaten', 'die ersten zwei Buchstaben deines Locators', 'das Band'],
  es: ['datos de bandas', 'las dos primeras letras de tu locator', 'la banda'],
  fr: ['données de bande', 'les deux premières lettres de ton locator', 'la bande'],
  it: ['dati di banda', 'le prime due lettere del tuo locatore', 'la banda'],
  ja: ['バンドデータ', 'ロケーターの先頭の英字2文字', 'バンドを送信'],
  ru: ['по диапазонам', 'первые две буквы вашего локатора', 'диапазон'],
  zh: ['波段数据', '你网格定位的前两个字母', '发送波段'],
  'zh-hant': ['波段資料', '你網格定位的前兩個字母', '傳送波段'],
}

describe('Settings, in every translation', () => {
  const others = Object.entries(CATALOGS).filter(([l]) => l !== 'en')
  it.each(others)('%s says it in Settings too: until there is a callsign and a locator, and under a refused callsign', (l, cat) => {
    expect(text(cat, 'osn.settings.limit')).toContain(CARD[l])
    expect(text(cat, 'osn.settings.status.notAmateur')).toContain(CARDS[l])
  })
  it.each(others)('%s names the band figures and what they send where Settings says that nothing else goes, or that there is nothing to report', (l, cat) => {
    for (const key of ['osn.settings.status.notAmateur', 'osn.settings.status.none']) {
      for (const words of [CARDS[l], ...FIGURES[l]]) expect(text(cat, key), key).toContain(words)
    }
    // The same two letters the figures' own text names.
    expect(text(cat, 'osn.settings.figures.off')).toContain(FIGURES[l][1])
  })
})
