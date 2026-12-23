// THE OPEN SPOTTING NETWORK'S TEXTS NAME A PLACE IN SETTINGS AS THE SCREEN DOES, in every catalog. The step
// that asks an operator to take part says where to turn it off later ("Settings ▸ Spots and alerts ▸ Open Spotting
// Network"); five catalogs once left the tab's English name there while the tab itself was translated. So
// every path in an `osn.*` text is read off the catalog's own labels: the Settings window's title, the tab,
// and the section's legend.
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

type Catalog = Readonly<Record<string, unknown>>
const CATALOGS: Record<string, Catalog> = { en: EN, de: DE, es: ES, fr: FR, it: IT, ja: JA, ru: RU, zh: ZH, 'zh-hant': ZH_HANT }

/** The places these texts name, longest first, each as the labels its steps are read from. */
const PLACES = [
  ['settings.panel.title', 'settings.tabs.spots', 'osn.settings.legend'],
  ['settings.panel.title', 'settings.tabs.station'],
  ['settings.panel.title', 'settings.tabs.power'],
]
const pathIn = (c: Catalog, place: string[]) => place.map((k) => c[k]).join(' ▸ ')

/** Every `osn.*` text of the English catalog that names a path, with the place it names. */
const NAMING = Object.entries(EN as Catalog)
  .filter(([k, v]) => k.startsWith('osn.') && JSON.stringify(v).includes('▸'))
  .map(([k, v]) => ({ key: k, place: PLACES.find((p) => JSON.stringify(v).includes(pathIn(EN, p))) }))

describe('the Open Spotting Network texts name Settings in the screen’s own words', () => {
  it('premise: the step names its section, and every path named is a known place', () => {
    expect(NAMING).toContainEqual({ key: 'osn.consent.stop.step', place: PLACES[0] })
    expect(NAMING.filter((n) => !n.place)).toEqual([])
  })

  it.each(Object.entries(CATALOGS))('%s', (_loc, c) => {
    for (const label of PLACES.flat()) expect(typeof c[label], `premise: ${label} exists`).toBe('string')
    for (const { key, place } of NAMING) {
      const text = JSON.stringify(c[key])
      expect(text, key).toContain(pathIn(c, place!))
      // No second path beside the right one: the arrows are all that path's own.
      expect(text.split('▸').length, key).toBe(place!.length)
    }
  })
})
