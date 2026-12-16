// THE BAND FIGURES' WORDS — what an operator reads before Nexus asks the Open Spotting Network for band
// figures, and what the Conditions boxes say. Most of it is consent text: the English was approved word
// for word, so it is held here word for word, and every translation must state the same three facts
// wherever the English states them: two letters of the locator go out, no callsign does, and the
// server's log keeps them up to seven days.
//
// Two of the messages (`osn.step.scores.figures`, `osn.consent.stop.settings.figures`) took the place of
// wording that did not name the figures; the last describe holds that the old wording is gone.
import { describe, expect, it } from 'vitest'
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

type Catalog = Readonly<Record<string, unknown>>
const OTHERS: Record<string, Catalog> = { de: DE, es: ES, fr: FR, it: IT, ja: JA, ru: RU, zh: ZH, 'zh-hant': ZH_HANT }
const CATALOGS: Record<string, Catalog> = { en: EN, ...OTHERS }

/** The consent text, as approved. A change here is a change of what the operator agrees to. */
const CONSENT: Record<string, string> = {
  // The page for an operator already taking part.
  'osn.step.figures.title': 'Open Spotting Network: band figures',
  'osn.step.figures.what':
    'You take part in the Open Spotting Network. It now also publishes band figures, and Nexus can show them in Conditions: which bands are likely open from your area in the next hour, the DXCC entities being heard there, and where you may be heard.',
  'osn.step.figures.heading': 'What using them sends',
  'osn.step.figures.sends':
    'Nexus asks the server for the figures and sends the first two letters of your locator and, for "Who may hear me", the band. No callsign goes with these requests.',
  'osn.step.figures.when':
    'It asks while one of those boxes is on screen and for up to a minute and a half after (about every 15 minutes for each band; about once an hour for the entities), and about every 15 minutes while opening and closing notices are on. After a failed or late answer it asks sooner.',
  'osn.step.figures.kept':
    'Cloudflare, which hosts the server, keeps your internet address in its request logs with those two letters and, for "Who may hear me", the band, for up to seven days.',
  'osn.step.figures.logbook': 'Your logbook is not sent. The "New" marks beside entities are worked out on this computer.',
  'osn.step.figures.contest': 'Nothing is asked during a contest, Field Day or an Unassisted entry.',
  'osn.step.figures.rest': 'Everything else you share with the network stays as it is, whatever you answer here.',
  'osn.step.figures.join': 'Use the band figures',
  'osn.step.figures.unticked':
    'Left unticked, nothing new is sent. In Settings ▸ App ▸ Open Spotting Network you can turn them on later, or stop them with “Stop using the band figures”.',
  // The welcome step and Settings.
  'osn.consent.figures':
    'For the band figures in Conditions, Nexus asks the server and sends the first two letters of your locator and, for "Who may hear me", the band, with no callsign. It asks while one of those boxes is on screen and for up to a minute and a half after, and about every 15 minutes while notices are on; sooner after a failed or late answer. Cloudflare, which hosts the server, keeps your internet address in its request logs with those two letters and, for "Who may hear me", the band, for up to seven days.',
  // Where the consent page and Settings describe the notices: a yes starts them.
  'osn.consent.notices': 'Opening and closing notices start on the first time you say yes to the band figures.',
  'osn.consent.stop.settings.figures':
    'To stop, turn off both switches below, “Share how my calls end” and “Show scores”. While either is on, Nexus asks for scores about once a minute and, if you use them, for the band figures; with both off, nothing is sent. To stop only the band figures, press “Stop using the band figures” and save.',
  'osn.consent.stop.step':
    'To take part, tick the box; left unticked, nothing is sent. To stop later, turn off “Share how my calls end” and “Show scores” in Settings ▸ App ▸ Open Spotting Network. To stop only the band figures, press “Stop using the band figures” there and save.',
  'osn.step.scores.figures':
    'What it gives you: beside each station on the Needed board, the station list and Band Activity, a score for the chance that calling it ends in a contact, so you can pick the stations you are likely to work. The scores are still being learned, so they appear as the network grows. It also gives you band figures in Conditions: the bands likely open from your area in the next hour, the entities heard there, and where you may be heard.',
  'osn.settings.figures.on': 'Band figures in Conditions: in use.',
  'osn.settings.figures.off':
    'Band figures in Conditions: not in use. Using them sends the first two letters of your locator and, for "Who may hear me", the band, with no callsign.',
  'osn.settings.figures.use': 'Use the band figures',
  'osn.settings.figures.stop': 'Stop using the band figures',
  'osn.settings.figures.needsSwitch': 'Band figures need one of the two switches above to be on.',
  'osn.settings.notices.label': 'Opening and closing notices',
  'osn.settings.notices.hint':
    'A short note when a band is likely to open or close within the hour to an area on your watch list. While this is on, Nexus asks for band figures about every 15 minutes while it runs, except during a contest; sooner after a failed or late answer.',
  'osn.settings.figures.hint':
    'The band figures are three requests that carry no callsign. "Next hour by area" and the notices send the first two letters of your locator, about every 15 minutes. "Entities heard here" sends the same two letters, about once an hour. "Who may hear me" sends those two letters and the band on screen, about every 15 minutes for each band. If an answer fails or is late, Nexus usually asks again sooner, after a minute at first and then less often; if the server asks for a longer wait, Nexus waits. Each is asked while its box is on screen and for up to a minute and a half after; the notices keep the first one going while they are on. The server sees your internet address. Cloudflare, which hosts the server, keeps the address in its request logs with the two letters and, for "Who may hear me", the band, for up to seven days. Nothing about your logbook is sent.',
}

/** What the boxes and the notices say, as approved. */
const ON_SCREEN: Record<string, string> = {
  'connect.pane.osnBands.title': 'Next hour by area',
  'connect.pane.osnDxcc.title': 'Entities heard here',
  'connect.pane.osnReach.title': 'Who may hear me',
  'osn.fig.source': 'Open Spotting Network · {{modes}} reports',
  'osn.fig.off': 'Uses the Open Spotting Network, which is off on this station.',
  'osn.fig.notInUse': 'Band figures are not in use. See Settings ▸ App ▸ Open Spotting Network.',
  'osn.fig.paused': 'Paused during a contest. Nothing is asked.',
  'osn.fig.asking': 'Asking the Open Spotting Network…',
  'osn.fig.none': 'No current figures.',
  'osn.fig.why': 'No figures: {{why}}',
  'osn.fig.asOf': 'as of {{time}}',
  'osn.fig.aged': 'as of {{time}}, {{minutes}} min old',
  'osn.fig.hour': 'for the hour {{from}} to {{to}}',
  'osn.fig.noMeasure': 'no measure',
  'osn.fig.usual': '{{usual}} of the last {{days}} days',
  'osn.fig.shortHistory': 'Only {{days}} days of history so far, so "usual" says little yet.',
  'osn.fig.limits': 'From FT8 reports over a few quiet days. Not tested in a storm or a contest weekend.',
  'osn.bands.basic': 'The chance each band is open in the next hour between your area and others, from FT8 reports.',
  'osn.bands.openNow': 'Open now (FT8, last hour)',
  'osn.bands.notHeard': 'Not heard in the last hour. A band nobody is on is never open.',
  'osn.bands.next': 'Chance open next hour: {{pct}}%',
  'osn.bands.best': 'Best band to {{area}} next hour: {{band}}',
  'osn.bands.highest': 'Highest band heard: {{band}}',
  'osn.bands.out': 'Out: your area heard there',
  'osn.bands.in': 'In: heard here',
  'osn.bands.watch': 'Watch {{area}} for notices',
  'osn.dxcc.basic': 'The DXCC entities receivers in your area are hearing, and the chance each is heard there next hour.',
  'osn.dxcc.heading': 'Heard from {{field}}, and likely next hour ({{modes}})',
  'osn.dxcc.heard': 'heard this hour',
  'osn.dxcc.next': '{{pct}}% likely heard next hour',
  'osn.dxcc.veryLikely': '99%+ likely heard next hour',
  'osn.dxcc.caveat':
    'Heard by receivers in your area, not by you. One wrong report can show an entity for an hour. Not a contact chance.',
  'osn.dxcc.neededOnly': 'Needed only',
  'osn.dxcc.local': 'Marked against your log on this computer. Nothing about your log is sent.',
  'osn.reach.basic': 'Where receivers may report you in the next hour on the band on screen, from FT8 reports.',
  'osn.reach.heading': 'Who may hear me on {{band}} (FT8, next hour)',
  'osn.reach.row': '{{pct}}% ({{count}} receivers reporting)',
  'osn.reach.few': 'few receivers',
  'osn.reach.under1': 'under 1%',
  'osn.reach.typical': 'For a typical station in your area. Runs high if you have not been on the air in the last day.',
  'osn.reach.footnote':
    'Chance that a receiver in the area reports you, if you transmit and anyone reports you. Not a contact chance.',
  'osn.notice.opening': '{{band}} to {{areas}}: likely to open within the hour (chance {{pct}}%; closed now). FT8 reports.',
  'osn.notice.openingMany': '{{band}}: likely to open within the hour to {{areas}}. FT8 reports.',
  'osn.notice.closing':
    '{{band}} to {{areas}}: likely to close within the hour (chance open {{pct}}%; open now). FT8 reports.',
  'osn.notice.closingMany': '{{band}}: likely to close within the hour to {{areas}}. FT8 reports.',
  'osn.notice.list': 'Notices',
  'osn.notice.empty': 'No notices yet. Most openings and about half of closings come with no notice.',
  'osn.notice.popups': 'Pop-up notices',
}

const APPROVED = { ...CONSENT, ...ON_SCREEN }
const KEYS = Object.keys(APPROVED)

/** Every form of an entry as one text; '' when the catalogue has no such key. */
const text = (cat: Catalog, key: string): string => {
  const v = cat[key]
  return typeof v === 'string' ? v : v && typeof v === 'object' ? Object.values(v).join('\n') : ''
}
const holes = (s: string) => [...s.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]).sort()

describe('the English is the approved text', () => {
  it.each(Object.entries(APPROVED))('%s', (key, approved) => {
    expect((EN as Catalog)[key]).toBe(approved)
  })
})

describe('every catalogue has every message, with the English placeholders', () => {
  for (const [lang, cat] of Object.entries(CATALOGS))
    it(lang, () => {
      expect(KEYS.filter((k) => text(cat, k).trim() === ''), 'missing').toEqual([])
      const wrong = KEYS.filter((k) => {
        const v = cat[k]
        const forms = typeof v === 'string' ? [v] : Object.values(v as Record<string, string>)
        return forms.some((f) => String(holes(f)) !== String(holes(APPROVED[k])))
      })
      expect(wrong, 'placeholders differ from the English').toEqual([])
    })

  it('no translation is the English left in place', () => {
    for (const [lang, cat] of Object.entries(OTHERS))
      expect(KEYS.filter((k) => text(cat, k) === APPROVED[k]), lang).toEqual([])
  })
})

describe('the figures are never called the MUF', () => {
  // Russian writes the acronym МПЧ.
  const MUF = /MUF|МПЧ/i
  it('the check finds the acronym where it is used', () => {
    expect(text(EN, 'connect.pane.measuredMuf.title')).toMatch(MUF)
    expect(text(RU, 'conditions.board.prop.title')).toMatch(MUF)
  })
  it.each(Object.entries(CATALOGS))('%s', (_lang, cat) => {
    // Every osn.* message, so one added later is held too.
    const keys = [...new Set([...KEYS, ...Object.keys(cat).filter((k) => k.startsWith('osn.'))])]
    expect(keys.filter((k) => MUF.test(text(cat, k)))).toEqual([])
  })
})

describe('the credit line is never copied into a catalogue', () => {
  // The boxes draw the server's own `attribution`, whole. It names where the reports come from.
  const CREDIT = /psk\s*reporter|gladstone/i
  it('the check finds a credit line', () => {
    expect('Data from PSK Reporter').toMatch(CREDIT)
  })
  it.each(Object.entries(CATALOGS))('%s', (_lang, cat) => {
    const keys = [...new Set([...KEYS, ...Object.keys(cat).filter((k) => k.startsWith('osn.fig.'))])]
    expect(keys.length).toBeGreaterThan(0)
    expect(keys.filter((k) => CREDIT.test(text(cat, k)))).toEqual([])
  })
})

describe('every translation of the consent text states what the English states', () => {
  // Which strings state each fact is read from the approved English.
  const stating = (re: RegExp) => Object.keys(CONSENT).filter((k) => re.test(CONSENT[k]))
  const FACTS = {
    letters: stating(/two letters/),
    noCallsign: stating(/no callsign/i),
    sevenDays: stating(/seven days/),
  }
  const SAYS: Record<string, Record<keyof typeof FACTS, RegExp>> = {
    en: { letters: /two letters/, noCallsign: /no callsign/i, sevenDays: /up to seven days/ },
    de: { letters: /(zwei|beiden) Buchstaben/, noCallsign: /(kein|ohne) Rufzeichen/i, sevenDays: /bis zu sieben Tage/ },
    es: { letters: /dos (primeras )?letras/, noCallsign: /(sin|ningún) indicativo/i, sevenDays: /hasta siete días/ },
    fr: { letters: /deux (premières )?lettres/, noCallsign: /(sans|aucun) indicatif/i, sevenDays: /jusqu’à sept jours/ },
    it: { letters: /due lettere/, noCallsign: /(senza|nessun) nominativo/i, sevenDays: /fino a sette giorni/ },
    ja: { letters: /英字2文字/, noCallsign: /コールサインは(含まれません|送信しません)/, sevenDays: /最長7日間/ },
    ru: { letters: /две буквы|двумя буквами/, noCallsign: /без позывного|позывной (\S+ )?не /i, sevenDays: /до семи дней/ },
    zh: { letters: /两个字母/, noCallsign: /不(带|含)呼号/, sevenDays: /最多七天/ },
    'zh-hant': { letters: /兩個字母/, noCallsign: /不(帶|含)呼號/, sevenDays: /最多七天/ },
  }

  it('the facts are stated where the approved text states them', () => {
    expect(FACTS).toEqual({
      letters: [
        'osn.step.figures.sends',
        'osn.step.figures.kept',
        'osn.consent.figures',
        'osn.settings.figures.off',
        'osn.settings.figures.hint',
      ],
      noCallsign: ['osn.step.figures.sends', 'osn.consent.figures', 'osn.settings.figures.off', 'osn.settings.figures.hint'],
      sevenDays: ['osn.step.figures.kept', 'osn.consent.figures', 'osn.settings.figures.hint'],
    })
  })

  for (const [lang, cat] of Object.entries(CATALOGS))
    for (const fact of Object.keys(FACTS) as (keyof typeof FACTS)[])
      it(`${lang}: ${fact}`, () => {
        expect(FACTS[fact].filter((k) => !SAYS[lang][fact].test(text(cat, k)))).toEqual([])
      })

  // How often it asks is "about", every time it is said: an ask may follow the last one sooner.
  const PACE: Record<string, RegExp> = {
    en: /about every 15 minutes/g,
    de: /etwa alle 15 Minuten/g,
    es: /aproximadamente cada 15 minutos/g,
    fr: /environ toutes les 15 minutes/g,
    it: /circa ogni 15 minuti/g,
    ja: /約15分(ごと|おき)/g,
    ru: /примерно (каждые|раз в) 15 минут/g,
    zh: /大约每 15 分钟/g,
    'zh-hant': /大約每 15 分鐘/g,
  }
  it.each(Object.entries(CATALOGS))('%s: every 15 minutes is "about", each time, and a late answer is asked for again sooner', (lang, cat) => {
    const SOONER: Record<string, RegExp> = {
      en: /usually asks again sooner/, de: /meist früher noch einmal/, es: /suele volver a preguntar antes/, fr: /redemande en général plus tôt/, it: /di solito chiede di nuovo prima/,
      ja: /通常それより早く/, ru: /обычно запрашивает снова раньше/, zh: /通常会提前再次请求/, 'zh-hant': /通常會提前再次請求/,
    }
    for (const [key, times] of [['osn.step.figures.when', 2], ['osn.consent.figures', 1], ['osn.settings.figures.hint', 2], ['osn.settings.notices.hint', 1]] as const) {
      expect(text(cat, key).match(PACE[lang]) ?? [], key).toHaveLength(times)
      expect(text(cat, key).match(/15/g) ?? [], key).toHaveLength(times)
    }
    expect(text(cat, 'osn.settings.figures.hint')).toMatch(SOONER[lang])
  })

  // A request is described by the box that makes it, so the text must call each box what it is called.
  const BOXES = ['connect.pane.osnBands.title', 'connect.pane.osnDxcc.title', 'connect.pane.osnReach.title']
  it.each(Object.entries(CATALOGS))('%s: the boxes and switches go by their own names', (_lang, cat) => {
    for (const key of Object.keys(CONSENT))
      for (const box of BOXES)
        if (CONSENT[key].includes(`"${ON_SCREEN[box]}"`)) expect(text(cat, key), key).toContain(text(cat, box))
    for (const label of ['osn.settings.takePart.label', 'osn.settings.showScores.label'])
      for (const key of ['osn.consent.stop.settings.figures', 'osn.consent.stop.step']) expect(text(cat, key), key).toContain(text(cat, label))
    // Every sentence on how to stop names the button that stops the figures alone.
    for (const key of ['osn.consent.stop.settings.figures', 'osn.consent.stop.step', 'osn.step.figures.unticked'])
      expect(text(cat, key), key).toContain(text(cat, 'osn.settings.figures.stop'))
  })

  // What the station does, as its own rules have it: a box read keeps its figures asked for 90 seconds more, the
  // entities are asked for about once an hour, only "Who may hear me" sends a band, and the address is kept by the
  // server's host, not by the server (which `osn.settings.marker`, in the same section, says stores none).
  const HOW: Record<string, { after: RegExp; hourly: RegExp; longer: RegExp; contest: RegExp; serverLog: RegExp; band: RegExp }> = {
    en: { after: /up to a minute and a half after/, hourly: /about once an hour/, longer: /asks for a longer wait, Nexus waits/, contest: /except during a contest; sooner after/, serverLog: /server's request log|its request log keeps/, band: /letters and the band for|and a band/ },
    de: { after: /bis zu anderthalb Minuten danach/, hourly: /etwa einmal pro Stunde/, longer: /längere Wartezeit, wartet Nexus/, contest: /außer während eines Contests; .* früher/, serverLog: /Anfrageprotokoll(?!en)/, band: /Buchstaben und dem Band|und ein Band/ },
    es: { after: /hasta un minuto y medio después/, hourly: /aproximadamente una vez por hora/, longer: /espera más larga, Nexus espera/, contest: /salvo durante un concurso; antes/, serverLog: /registro de peticiones/, band: /letras y la banda durante|y una banda/ },
    fr: { after: /jusqu’à une minute et demie après/, hourly: /environ une fois par heure/, longer: /attente plus longue, Nexus attend/, contest: /sauf pendant un concours ; plus tôt/, serverLog: /journal des requêtes/, band: /lettres et la bande jusqu|et une bande/ },
    it: { after: /fino a un minuto e mezzo dopo/, hourly: /circa una volta all’ora/, longer: /attesa più lunga, Nexus attende/, contest: /tranne durante un contest; prima/, serverLog: /registro delle richieste/, band: /lettere e la banda fino| e una banda, senza/ },
    ja: { after: /その後最長1分半/, hourly: /約1時間(に1回|おき)/, longer: /より長い待ち時間を求めた場合/, contest: /コンテスト中を除き.*早く/, serverLog: /問い合わせ記録/, band: /2文字とバンドと/ },
    ru: { after: /до полутора минут после этого/, hourly: /примерно раз в час/, longer: /подождать дольше, Nexus ждёт/, contest: /кроме времени контеста; .* раньше/, serverLog: /Журнал запросов|журнал запросов/, band: /буквами и диапазоном|локатора и диапазон,/ },
    zh: { after: /之后最多一分半钟内/, hourly: /大约每小时一次/, longer: /要求等待更久，Nexus 会照办/, contest: /比赛期间除外；.*提前/, serverLog: /服务器的请求日志|能看到你的网络地址，其请求日志/, band: /字母和波段一起|和一个波段/ },
    'zh-hant': { after: /之後最多一分半鐘內/, hourly: /大約每小時一次/, longer: /要求等待更久，Nexus 會照辦/, contest: /比賽期間除外；.*提前/, serverLog: /請求日誌/, band: /字母和波段一起|和一個波段/ },
  }
  it.each(Object.entries(CATALOGS))('%s: says how long, how often, who keeps the address and what sends a band', (lang, cat) => {
    const w = HOW[lang]
    for (const key of ['osn.step.figures.when', 'osn.consent.figures', 'osn.settings.figures.hint']) expect(text(cat, key), key).toMatch(w.after)
    for (const key of ['osn.step.figures.when', 'osn.settings.figures.hint']) expect(text(cat, key), key).toMatch(w.hourly)
    expect(text(cat, 'osn.settings.figures.hint')).toMatch(w.longer)
    expect(text(cat, 'osn.settings.notices.hint')).toMatch(w.contest)
    for (const key of ['osn.step.figures.kept', 'osn.consent.figures', 'osn.settings.figures.hint']) expect(text(cat, key), key).toContain('Cloudflare')
    for (const key of Object.keys(cat).filter((k) => k.startsWith('osn.'))) {
      expect(text(cat, key), key).not.toMatch(w.serverLog)
      expect(text(cat, key), key).not.toMatch(w.band)
    }
    // Wherever a text says a band is sent, it says which box sends it.
    for (const key of ['osn.step.figures.sends', 'osn.step.figures.kept', 'osn.consent.figures', 'osn.settings.figures.off', 'osn.settings.figures.hint'])
      expect(text(cat, key), key).toContain(text(cat, 'connect.pane.osnReach.title'))
  })
  it('nothing mentions records of clicks or of band changes', () => {
    for (const key of Object.keys(EN).filter((k) => k.startsWith('osn.'))) expect(text(EN, key), key).not.toMatch(/\bclick|band[- ]change/i)
  })
})

describe('the wording from before the figures is gone', () => {
  // The welcome step and Settings now say `osn.step.scores.figures` and `osn.consent.stop.settings.figures`. The
  // sentences they replaced said nothing about the figures, so no catalogue may keep them to be drawn again.
  it.each(Object.entries(CATALOGS))('%s', (_lang, cat) => {
    for (const key of ['osn.step.scores', 'osn.consent.stop.settings']) {
      expect(text(cat, `${key}.figures`), key).not.toBe('')
      expect(key in cat, key).toBe(false)
    }
  })
})

describe('the guide says what the band figures send, in the approved words', () => {
  // The FAQ answers "what does it send?", the settings reference describes the section, and the wiki FAQ is
  // generated from the FAQ. Each carries the consent sentence itself, so the pages cannot drift from it.
  const page = (rel: string) => readFileSync(fileURLToPath(new URL(`../../../${rel}`, import.meta.url)), 'utf8')
  const flat = (s: string) => s.replace(/\s+/g, ' ')
  const section = (md: string, heading: string) => {
    const from = md.indexOf(heading)
    const next = md.slice(from + heading.length).search(/\n#{2,3} /)
    return flat(next < 0 ? md.slice(from) : md.slice(from, from + heading.length + next))
  }
  const FAQ = '### What is the Open Spotting Network, and what does it send?'
  const PAGES: Record<string, string> = {
    'docs/guide/faq.md': section(page('docs/guide/faq.md'), FAQ),
    'docs/launch/wiki/FAQ.md': section(page('docs/launch/wiki/FAQ.md'), FAQ),
    'docs/guide/settings-reference.md': section(page('docs/guide/settings-reference.md'), '### Open Spotting Network'),
  }
  const IN_EVERY = ['osn.consent.figures', 'osn.step.figures.logbook', 'osn.step.figures.contest']
  it('control: the check reads each page, finding a sentence it already had', () => {
    for (const [name, text] of Object.entries(PAGES)) expect(text, name).toContain('Cloudflare, which hosts the server')
  })
  it.each(Object.keys(PAGES))('%s carries the consent sentences for the figures', (name) => {
    for (const key of IN_EVERY) expect(PAGES[name], key).toContain(text(EN, key))
  })
  it.each(['docs/guide/faq.md', 'docs/launch/wiki/FAQ.md'])('%s says where to stop them', (name) => {
    expect(PAGES[name]).toContain(text(EN, 'osn.step.figures.unticked').replace(/^[^.]*\. /, ''))
  })
  it('the settings reference describes the button and the notices switch as Settings does', () => {
    const ref = PAGES['docs/guide/settings-reference.md']
    for (const key of ['osn.settings.figures.use', 'osn.settings.figures.stop', 'osn.settings.notices.label'])
      expect(ref, key).toContain(`**${text(EN, key)}**`)
    for (const key of ['osn.settings.figures.hint', 'osn.settings.notices.hint']) expect(ref, key).toContain(text(EN, key))
  })
  // The welcome screen's one box joins with the band figures in use (shell/osnRule OSN_JOIN), notices on, so each
  // page that describes that box says so right after it.
  const WELCOME_TICK = 'The same tick also starts the band figures in Conditions, with their opening and closing notices.'
  it.each(Object.keys(PAGES))("%s says the welcome screen's tick also starts the band figures", (name) => {
    expect(PAGES[name]).toMatch(/tick it and continue\. The same tick also starts the band figures/)
    expect(PAGES[name]).toContain(WELCOME_TICK)
  })
  it.each(Object.keys(PAGES))('%s mentions no records of clicks or of band changes', (name) => {
    expect(PAGES[name]).not.toMatch(/\bclick|band[- ]change/i)
  })
})
