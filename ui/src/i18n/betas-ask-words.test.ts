// THE QUESTION ABOUT BETA VERSIONS: its English words are decided and stay as they are, and in every catalog it names the
// place in Settings as the screen does: the window's title, the page, and the section's legend.
import { describe, it, expect } from 'vitest'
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

describe('the words of the question about beta versions', () => {
  it('English, as decided', () => {
    const en = CATALOGS.en
    expect(['title', 'what', 'where', 'yes', 'no'].map((k) => en[`frame.betas.${k}`])).toEqual([
      'Want to try new features early?',
      "Beta versions of Nexus bring new features before everybody gets them. They're less tested, so now and then something may not work right.",
      'You can change this any time in Settings ▸ Nexus itself ▸ App updates.',
      'Yes, offer me betas',
      'No, regular versions only',
    ])
  })

  it.each(Object.entries(CATALOGS))('%s names the place as the screen does', (_loc, c) => {
    const place = ['settings.panel.title', 'settings.tabs.app', 'settings.betaUpdates.legend'].map((k) => c[k]).join(' ▸ ')
    expect(c['frame.betas.where']).toContain(place)
  })
})
