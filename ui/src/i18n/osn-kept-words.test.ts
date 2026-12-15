// WHAT THE OPEN SPOTTING NETWORK KEEPS, SAID THE SAME IN EVERY LANGUAGE. These lines are what an operator agrees to,
// so a catalogue left on an older account of it is a false statement, not an untranslated one. The English used to
// say the marker stored in place of an internet address could not be turned back into the address; for about a month
// it can be matched to it. It also gave a copy of every reply eight days whichever switch was on; the server keeps one
// only while the first switch is on.
//
// Each language's own words for a fact are below: a catalogue that drops the fact, or keeps the old promise, is red.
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

const CATALOGS: Record<string, Readonly<Record<string, unknown>>> = { en: EN, de: DE, es: ES, fr: FR, it: IT, ja: JA, ru: RU, zh: ZH, 'zh-hant': ZH_HANT }

interface Words {
  /** The old promise that the marker cannot be reversed, and the old "nothing is recorded or kept". Gone. */
  irreversible: RegExp
  nothingKept: RegExp
  /** The marker: matched to the address for about a month; Cloudflare's logs for up to seven days. */
  month: RegExp
  sevenDays: RegExp
  /** The reply copy's eight days. */
  eightDays: RegExp
  /** The copy kept "as described above", and, with only the second switch on, a marker for up to an hour. */
  above: RegExp
  hour: RegExp
  /** Switched off: nothing NEW is recorded, and waiting records no more than six days old go if it is on again. */
  nothingNew: RegExp
  sixDays: RegExp
}

const WORDS: Record<string, Words> = {
  en: {
    irreversible: /turned back into/, nothingKept: /recorded or kept/,
    month: /For about a month, though, .* could match a marker to the address/, sevenDays: /for up to seven days/, eightDays: /eight days/,
    above: /as described above/, hour: /for up to an hour/, nothingNew: /nothing new is recorded/, sixDays: /no more than six days old/,
  },
  de: {
    irreversible: /zurückverwandel/, nothingKept: /aufgezeichnet oder behalten/,
    month: /Etwa einen Monat lang könnte .* der Adresse zuordnen/, sevenDays: /bis zu sieben Tage/, eightDays: /acht Tage/,
    above: /wie oben beschrieben/, hour: /bis zu einer Stunde/, nothingNew: /nichts Neues aufgezeichnet/, sixDays: /höchstens sechs Tage alt/,
  },
  es: {
    irreversible: /convertirse de nuevo/, nothingKept: /no se registra ni se conserva/,
    month: /durante aproximadamente un mes, .* podría relacionar un marcador con la dirección/, sevenDays: /hasta siete días/, eightDays: /ocho días/,
    above: /como se describe arriba/, hour: /hasta una hora/, nothingNew: /no se registra nada nuevo/, sixDays: /no tengan más de seis días/,
  },
  fr: {
    irreversible: /ne permet pas de retrouver/, nothingKept: /rien n’est enregistré ni conservé/,
    month: /Pendant environ un mois, .* pourrait relier un marqueur à l’adresse/, sevenDays: /sept jours au maximum/, eightDays: /huit jours/,
    above: /comme décrit plus haut/, hour: /une heure au maximum/, nothingNew: /rien de nouveau n’est enregistré/, sixDays: /pas plus de six jours/,
  },
  it: {
    irreversible: /ritrasformabil/, nothingKept: /registrato né conservato/,
    month: /Per circa un mese, .* potrebbe ricondurre un marcatore all’indirizzo/, sevenDays: /fino a sette giorni/, eightDays: /otto giorni/,
    above: /come descritto sopra/, hour: /fino a un’ora/, nothingNew: /non viene registrato nulla di nuovo/, sixDays: /non hanno più di sei giorni/,
  },
  ja: {
    irreversible: /戻すことはできません/, nothingKept: /何も記録・保管されません/,
    month: /約1か月間は、.*元のアドレスと結び付けることが可能です/, sevenDays: /最長7日間/, eightDays: /8日間/,
    above: /上記のとおり/, hour: /最長1時間/, nothingNew: /新しい記録は作られません/, sixDays: /6日以内/,
  },
  ru: {
    irreversible: /превратить обратно/, nothingKept: /ничего не записывается и не хранится/,
    month: /примерно в течение месяца .* мог бы сопоставить метку с адресом/, sevenDays: /до семи дней/, eightDays: /восемь дней/,
    above: /как описано выше/, hour: /до одного часа/, nothingNew: /ничего нового не записывается/, sixDays: /не больше шести дней/,
  },
  zh: {
    irreversible: /无法还原/, nothingKept: /不记录也不保留/,
    month: /大约一个月内，.*能够将标记与其来源地址对应起来/, sevenDays: /最长七天/, eightDays: /八天/,
    above: /如上文所述/, hour: /最长保留一小时/, nothingNew: /不会记录任何新内容/, sixDays: /不超过六天/,
  },
  'zh-hant': {
    irreversible: /無法還原/, nothingKept: /不記錄也不保留/,
    month: /大約一個月內，.*能夠將標記與其來源位址對應起來/, sevenDays: /最長七天/, eightDays: /八天/,
    above: /如上文所述/, hour: /最長保留一小時/, nothingNew: /不會記錄任何新內容/, sixDays: /不超過六天/,
  },
}

describe('what the Open Spotting Network keeps, in every language', () => {
  it('has the words of every catalogue', () => {
    expect(Object.keys(WORDS).sort()).toEqual(Object.keys(CATALOGS).sort())
  })

  describe.each(Object.entries(CATALOGS))('%s', (lang, cat) => {
    const w = WORDS[lang]
    const say = (key: string) => {
      const v = cat[key]
      expect(typeof v, `${lang} has ${key}`).toBe('string')
      return v as string
    }
    const firstSwitch = () => say('osn.settings.takePart.label')

    it('says nowhere that the marker cannot be matched, nor that nothing is kept while off', () => {
      for (const key of Object.keys(cat).filter((k) => k.startsWith('osn.'))) {
        expect(String(cat[key]), key).not.toMatch(w.irreversible)
        expect(String(cat[key]), key).not.toMatch(w.nothingKept)
      }
    })

    it('says the marker can be matched for about a month, and what Cloudflare logs', () => {
      const marker = say('osn.settings.marker')
      expect(marker).toMatch(w.month)
      expect(marker).toContain('Cloudflare')
      expect(marker).toMatch(w.sevenDays)
    })

    it('ties the copy of each reply to the first switch, by the name on it', () => {
      const scores = say('osn.consent.scores')
      expect(scores).toContain(firstSwitch())
      expect(scores).toMatch(w.eightDays)
      const show = say('osn.settings.showScores.hint')
      expect(show).toContain(firstSwitch())
      expect(show).not.toMatch(w.eightDays)
      expect(show).toMatch(w.above)
      expect(show).toMatch(w.hour)
      expect(show).toContain('Cloudflare')
    })

    it('says what is kept after the eight days, and what becomes of waiting records', () => {
      const take = say('osn.settings.takePart.hint')
      expect(take).toMatch(w.eightDays)
      // The clause on what outlives the eight days is the consent point's own, so the two cannot part.
      expect(take).toContain(AFTER[lang])
      expect(say('osn.consent.scores')).toContain(AFTER[lang])
      // Russian joins how long to the clause with a dash in one string and a comma in the other, so it is looked for by itself.
      if (lang === 'ru') for (const text of [take, say('osn.consent.scores')]) expect(text).toContain('столько же, сколько хранится запись этого вызова')
      expect(take).toMatch(w.nothingNew)
      expect(take).toMatch(w.sixDays)
    })

    it('names the station details with the rest that is sent, just before what happens while it is off', () => {
      const [station, off] = STATION_THEN_OFF[lang]
      const take = say('osn.settings.takePart.hint')
      const from = take.indexOf(station)
      expect(from, station).toBeGreaterThan(0)
      // The sentence after the station details is the switched-off one, and nothing about them follows it.
      expect(take.slice(from).split(/[.。]\s*/)[1]).toContain(off)
      expect(take.lastIndexOf(station)).toBe(from)
    })
  })
})

/** "only the part for a station you called", in each language. */
const AFTER: Record<string, string> = {
  en: 'only the part for a station you called, for as long as that call’s record',
  de: 'nur den Teil zu einer Station, die du angerufen hast, so lange wie den Datensatz dieses Anrufs',
  es: 'solo la parte de una estación a la que llamaste, durante tanto tiempo como el registro de esa llamada',
  fr: 'seulement la partie concernant une station que tu as appelée, aussi longtemps que l’enregistrement de cet appel',
  it: 'solo la parte relativa a una stazione che hai chiamato, per tutto il tempo del record di quella chiamata',
  ja: 'あなたが呼んだ局に関する部分だけを、その呼び出しの記録と同じ期間保管します',
  ru: 'только часть, относящуюся к станции, которую вы вызывали',
  zh: '只保留与你呼叫过的电台有关的部分，保留时间与该次呼叫的记录相同',
  'zh-hant': '只保留與你呼叫過的電台有關的部分，保留時間與該次呼叫的記錄相同',
}

/** How the station details sentence begins, and how the switched-off one does, in each language. */
const STATION_THEN_OFF: Record<string, readonly [string, string]> = {
  en: ['It also sends your station details', 'While this is off, nothing new'],
  de: ['Außerdem sendet es deine Stationsangaben', 'Solange dies ausgeschaltet ist, wird nichts Neues'],
  es: ['También envía los datos de tu estación', 'Mientras esto esté desactivado, no se registra nada nuevo'],
  fr: ['Il envoie aussi les détails de ta station', 'Tant que ceci est désactivé, rien de nouveau'],
  it: ['Invia anche i dati della tua stazione', 'Finché questa opzione è disattivata, non viene registrato nulla di nuovo'],
  ja: ['また、局の設定から取得した局の情報', 'オフの間は新しい記録は作られません'],
  ru: ['Также отправляются сведения о вашей станции', 'Пока это выключено, ничего нового'],
  zh: ['它还会发送取自你电台设置的电台信息', '关闭期间不会记录任何新内容'],
  'zh-hant': ['它還會傳送取自你電台設定的電台資訊', '關閉期間不會記錄任何新內容'],
}
