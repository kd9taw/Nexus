// @vitest-environment jsdom
//
// PSK REPORTER SHARING IS SAID PLAINLY. Spotting to PSK Reporter is on by default, and what it
// sends is public: the operator's callsign and grid go up with every station they hear, onto a map
// anyone can open. So the first-run wizard says so where the callsign and grid are typed, and names
// the place in Settings to turn it off, read off each catalogue's own labels (as the screen shows
// them); and the switch's own hint says the same in a few words.
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, cleanup } from '@testing-library/react'
import { SetupWizard } from './SetupWizard'
import { EN } from '../i18n/en'
import { DE } from '../i18n/de'
import { ES } from '../i18n/es'
import { FR } from '../i18n/fr'
import { IT } from '../i18n/it'
import { JA } from '../i18n/ja'
import { RU } from '../i18n/ru'
import { ZH } from '../i18n/zh'
import { ZH_HANT } from '../i18n/zh-hant'

vi.mock('../api', () => ({
  detectRigs: vi.fn(() => Promise.resolve([])),
  discoverFlex: vi.fn(() => Promise.resolve([])),
  getAudioDevices: vi.fn(() => Promise.resolve({ input: [], output: [] })),
  getRigModels: vi.fn(() => Promise.resolve([])),
  getAllRigModels: vi.fn(() => Promise.resolve([])),
  getSettings: vi.fn(() => Promise.resolve({ radios: [] })),
}))

afterEach(cleanup)

type Catalog = Readonly<Record<string, unknown>>
const CATALOGS: Record<string, Catalog> = { en: EN, de: DE, es: ES, fr: FR, it: IT, ja: JA, ru: RU, zh: ZH, 'zh-hant': ZH_HANT }
/** Settings ▸ Services ▸ Integrations & Feeds ▸ Spot Sources, as each catalogue labels the screen. */
const PLACE = ['settings.panel.title', 'settings.tabs.services', 'settings.integrations.legend', 'settings.integrations.spotSources.title']

describe('PSK Reporter sharing is said plainly', () => {
  it('the wizard’s station step says what is shared and where to turn it off', () => {
    render(<SetupWizard settings={null} onApply={vi.fn()} onSkip={vi.fn()} onTestCat={vi.fn() as never} />)
    const note = screen.getByText(/PSK Reporter’s public map/)
    expect(note.textContent).toContain('your callsign and grid')
    expect(note.textContent).toContain('Settings ▸ Services ▸ Integrations & Feeds ▸ Spot Sources')
    // It sits on the step where the callsign and grid are typed, not a step of its own.
    expect(screen.getByText('Who’s on the air?')).toBeTruthy()
  })

  it.each(Object.entries(CATALOGS))('%s: the wizard names the place in the screen’s own words', (_l, c) => {
    for (const k of PLACE) expect(typeof c[k], `premise: ${k}`).toBe('string')
    const text = c['setup.station.pskReporter']
    expect(typeof text).toBe('string')
    expect(text).toContain(PLACE.map((k) => c[k]).join(' ▸ '))
    expect((text as string).split('▸').length).toBe(PLACE.length)
    expect(text).toContain('PSK Reporter')
  })

  it.each(Object.entries(CATALOGS))('%s: the switch’s hint says callsign and grid go public, on by default', (l, c) => {
    const hint = c['settings.integrations.pskreporter.hint']
    expect(typeof hint).toBe('string')
    // It changed from the old "upload spots to the global map" in every catalogue.
    expect(hint).not.toBe(OLD_HINT[l])
  })

  it('English hint, word for word in substance', () => {
    const hint = EN['settings.integrations.pskreporter.hint'] as string
    expect(hint).toMatch(/On by default/)
    expect(hint).toMatch(/callsign and grid/)
    expect(hint).toMatch(/public map/)
  })
})

/** The hint every catalogue shipped before this change, which said nothing of the callsign. */
const OLD_HINT: Record<string, string> = {
  en: 'upload spots to the global map',
  de: 'Spots an die weltweite Karte senden',
  es: 'subir spots al mapa global',
  fr: 'envoyer les spots vers la carte mondiale',
  it: 'carica gli spot sulla mappa mondiale',
  ja: 'スポットを世界地図にアップロードします',
  ru: 'отправлять споты на глобальную карту',
  zh: '将报点上传到全球地图',
  'zh-hant': '將報點上傳到全球地圖',
}
