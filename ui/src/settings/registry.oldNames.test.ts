// EVERY OLD NAME STILL LANDS. The eighteen tabs became 23 pages, and links, the manual, a forum post and an
// operator's memory all still say the old names. The fixture is what the registry held on the day before: every tab,
// section and group by id, by label and by its written path ("Settings ▸ Services ▸ Confirmations"), every alias, and
// every search word. Beside each name stands the place it lands on now, read one by one when the pages were sorted.
import { afterEach, beforeAll, describe, it, expect } from 'vitest'
import { SETTINGS_SECTIONS, SETTINGS_TABS, resolveTarget, searchSettings } from './registry'
import { DIVIDED, OLD_PAGES, pageWasUnder, searchOldNames, sectionWasUnder } from './oldPlaces'
import { installCatalog, setLocale, SOURCE_LOCALE } from '../i18n'
import { DE } from '../i18n/de'
import { ES } from '../i18n/es'
import { FR } from '../i18n/fr'
import { IT } from '../i18n/it'
import { JA } from '../i18n/ja'
import { RU } from '../i18n/ru'
import { ZH } from '../i18n/zh'
import { ZH_HANT } from '../i18n/zh-hant'
import old from './__fixtures__/names-of-the-eighteen-tabs.json'

const names = old.names as unknown as Record<string, string[]>
const words = old.words as Record<string, string[]>

describe('the names of the eighteen tabs', () => {
  it('each lands where it was read to land', () => {
    expect(Object.keys(names).length, 'the fixture came through').toBeGreaterThan(200)
    const wrong = Object.entries(names).flatMap(([name, place]) => {
      const at = resolveTarget(name)
      const now = [at?.tab, at?.section, at?.group].filter(Boolean)
      return now.join(' ▸ ') === place.join(' ▸ ') ? [] : [`${name}: ${now.join(' ▸ ') || 'nowhere'}, not ${place.join(' ▸ ')}`]
    })
    expect(wrong).toEqual([])
  })

  it('no old section is without a place, whichever way it was divided', () => {
    const ids = new Set(SETTINGS_SECTIONS.map((s) => s.id))
    const gone = Object.keys(words).flatMap((id) => DIVIDED[id] ?? [id]).filter((id) => !ids.has(id))
    expect(gone).toEqual([])
  })
})

describe('the search words of the eighteen tabs', () => {
  it('each still finds a section that holds what it named', () => {
    expect(Object.values(words).flat().length, 'the fixture came through').toBeGreaterThan(500)
    const lost = Object.entries(words).flatMap(([id, list]) => {
      const heirs = DIVIDED[id] ?? [id]
      return list.filter((w) => !searchSettings(w).some((h) => heirs.includes(h.section.id))).map((w) => `${id}: "${w}"`)
    })
    expect(lost).toEqual([])
  })

  it('control: a word no section declares finds none', () => {
    expect(searchSettings('zzyzx')).toEqual([])
  })
})

describe('an old name, searched for', () => {
  beforeAll(() => {
    for (const [locale, catalog] of Object.entries({ de: DE, es: ES, fr: FR, it: IT, ja: JA, ru: RU, zh: ZH, 'zh-hant': ZH_HANT })) installCatalog(locale, catalog)
  })
  afterEach(() => setLocale(SOURCE_LOCALE))
  const tabs = (q: string) => searchOldNames(q)[0]?.now.map((h) => h.tab)

  it('answers with the pages that hold what it held', () => {
    const services = searchOldNames('services')[0]
    expect(services).toMatchObject({ kind: 'page', name: 'Services' })
    expect(services.now.map((h) => h.tab).sort()).toEqual(['antenna', 'app', 'logbook', 'programs', 'spots', 'uploads'])
    expect(searchOldNames('Integrations & Feeds')[0]).toMatchObject({ kind: 'section', name: 'Integrations & Feeds' })
    expect(tabs('Contesting')).toEqual(['contesting'])
    // The beginning of a name is enough.
    expect(searchOldNames('integr')[0].name).toBe('Integrations & Feeds')
  })

  it('leads "Sound" and "Audio" to the radio they belong to', () => {
    for (const q of ['Sound', 'audio', 'Ton', 'サウンド', '声音']) expect(searchOldNames(q)[0]?.now, q).toEqual([{ tab: 'radio', section: 'audio' }])
  })

  it('knows every old page and section by its name in each of the nine languages', () => {
    // The names the pages had then, read off the catalogues of the day before; one per language.
    for (const q of ['Services', 'Dienste', 'Servicios', 'Servizi', 'サービス', 'Сервисы', '服务', '服務'])
      expect(tabs(q), q).toEqual(tabs('Services'))
    for (const p of OLD_PAGES) {
      const key = p.name
      if (typeof key !== 'string' || !key.startsWith('settings.old.')) continue
      for (const c of [DE, ES, FR, IT, JA, RU, ZH, ZH_HANT]) {
        const word = c[key] as string
        expect(word, key).toBeTruthy()
        expect(searchOldNames(word, 9).some((h) => h.kind === 'page'), word).toBe(true)
      }
    }
  })

  it('answers in the language on screen, whichever the name was typed in', () => {
    setLocale('de')
    expect(searchOldNames('Services')[0].name).toBe('Dienste')
  })

  it('says nothing of a place that is where it was, under its own name', () => {
    for (const q of ['Satellites', 'CW', 'Theme', 'Rotatorr', '', 'a']) expect(searchOldNames(q), q).toEqual([])
  })

  it('holds every page and section the old Settings had, and each still has a home', () => {
    const had = Object.keys(words).sort()
    expect(OLD_PAGES.flatMap((p) => Object.keys(p.sections)).sort()).toEqual(had)
    const byPage = OLD_PAGES.flatMap((p) => Object.keys(p.sections).map((s) => `${p.id} ${s}`))
    expect(new Set(byPage).size).toBe(had.length)
  })
})

describe('"Was under"', () => {
  it('names the old pages of every page but the front one', () => {
    const none = SETTINGS_TABS.filter((x) => pageWasUnder(x.id).length === 0).map((x) => x.id)
    expect(none).toEqual(['home'])
    expect(pageWasUnder('power')).toEqual(['Radio', 'FT8 / FT4'])
    expect(pageWasUnder('uploads')).toEqual(['Logbook', 'Services'])
  })

  it('names the old section of every section but the front page and the ones that are new', () => {
    const none = SETTINGS_SECTIONS.filter((s) => s.tab !== 'home' && !sectionWasUnder(s.id)).map((s) => s.id)
    // The card around this computer's microphone and headphones, which each say it themselves,
    // and About Nexus, which was nowhere.
    expect(none).toEqual(['computer-sound', 'about-nexus'])
    expect(sectionWasUnder('spot-sources')).toBe('Services ▸ Integrations & Feeds')
    expect(sectionWasUnder('cw')).toBe('CW')
    // One setting that came from elsewhere than its neighbours.
    expect(sectionWasUnder('amplifier')).toBe('Radio ▸ Amplifier')
    expect(sectionWasUnder('amplifier', 'settings.digital.stationPower.hint')).toBe('FT8 / FT4 ▸ FT8 and FT4')
  })
})
