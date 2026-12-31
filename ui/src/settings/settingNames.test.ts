// EVERY SETTING IS FOUND BY ITS NAME, exactly as its page says it, in every language. The list of names is held to the
// source here (each label a Settings file draws, one radio's or one computer's included) and to the drawn pages in
// SettingsPanel.names.test.tsx, so a new setting without its name fails.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { readdirSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import ts from 'typescript'
import { installCatalog, setLocale, t, type MessageKey } from '../i18n'
import { DE } from '../i18n/de'
import { ES } from '../i18n/es'
import { FR } from '../i18n/fr'
import { IT } from '../i18n/it'
import { JA } from '../i18n/ja'
import { RU } from '../i18n/ru'
import { ZH } from '../i18n/zh'
import { ZH_HANT } from '../i18n/zh-hant'
import { isSettingsFile } from './controls.testkit'
import { APPLY_GROUPS, SAFETY } from './howSaves'
import { resolveTarget } from './registry'
import { SETTING_PLACES } from './settingPlaces'
import { searchNames, settingNames } from './settingNames'

const LOCALES = { en: {}, de: DE, es: ES, fr: FR, it: IT, ja: JA, ru: RU, zh: ZH, 'zh-hant': ZH_HANT }

beforeAll(() => {
  for (const [l, c] of Object.entries(LOCALES)) if (l !== 'en') installCatalog(l, c)
})
afterAll(() => setLocale('en'))

/** The catalogue keys the Settings files draw as the name of a setting: in a `settings-label`, or as the words beside a switch or a box. */
function labelsInSource(file: string, text: string): string[] {
  const out: string[] = []
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const classOf = (n: ts.Node | undefined): string =>
    n && ts.isJsxElement(n)
      ? (n.openingElement.attributes.properties.find((p): p is ts.JsxAttribute => ts.isJsxAttribute(p) && p.name.getText() === 'className')?.initializer?.getText() ?? '')
      : ''
  const visit = (node: ts.Node, own: ts.Node | undefined): void => {
    if (ts.isJsxElement(node)) {
      const isLabel = /settings-label/.test(classOf(node)) || (node.openingElement.tagName.getText() === 'span' && !classOf(node) && /settings-(toggle|check)\b/.test(classOf(own)))
      if (isLabel) {
        for (const c of node.children)
          if (ts.isJsxExpression(c)) for (const m of c.getText().matchAll(/\bt\(\s*'([^']+)'\s*\)/g)) out.push(m[1])
        return
      }
      own = node
    }
    ts.forEachChild(node, (c) => visit(c, own))
  }
  visit(source, undefined)
  return out
}

/** Labels that name no setting of their own. */
const NO_SETTING: Record<string, string> = { 'settings.help.always.label': 'at the foot of the list of pages, in sight on every one' }

/** Nor do these: buttons beside a setting, choices in one, names that carry a value (the list has them filled in), a
 *  section's title and a help text. */
const NOT_A_SETTING = [
  'settings.js8.sound.test.label', 'settings.js8.sound.file.choose.label', 'settings.js8.sound.file.reset.label',
  'settings.js8.style.reset.label', 'settings.panel.update.label', 'settings.fdClub.discover.pick.label',
  'theme.light.label', 'theme.dark.label', 'settings.features.profile.custom.label',
  'settings.contestKeys.cw.steps.label', 'settings.sounds.beep.label', 'settings.sounds.tone.label',
  'signals.list.label', 'settings.js8.macros.label',
  // Drawn only in a window of a profile the operator named: the search, one list for every window, would send the others
  // to a page without it.
  'settings.ownLogbook.label',
]

describe('the list of names', () => {
  it('stands at places there are', () => {
    expect(settingNames().filter((s) => !resolveTarget(s.at)).map((s) => `${s.at}: ${s.name}`)).toEqual([])
    // A name with a value still to be filled in could not be typed.
    expect(settingNames().filter((s) => /\{\{/.test(s.name))).toEqual([])
  })

  it('holds every label the Settings files draw', () => {
    const dir = resolve(__dirname, '../components')
    const drawn = readdirSync(dir).filter(isSettingsFile).flatMap((f) => labelsInSource(f, readFileSync(resolve(dir, f), 'utf8')).map((k) => [k, f]))
    expect(drawn.length).toBeGreaterThan(250)
    const have = new Set(settingNames().map((s) => s.name))
    expect(drawn.filter(([k]) => !(k in NO_SETTING) && !have.has(t(k as MessageKey))).map(([k, f]) => `${f}: ${k}`)).toEqual([])
  })

  // Whatever way it reaches the page: handed on in a variable, or drawn as a hint, is still a name on it.
  it('holds every name the Settings files take from the catalogue, however it is drawn', () => {
    const dir = resolve(__dirname, '../components')
    const taken = readdirSync(dir).filter(isSettingsFile).flatMap((f) =>
      [...readFileSync(resolve(dir, f), 'utf8').matchAll(/\bt\(\s*'([^']+\.label)'\s*[,)]/g)].map((m) => [m[1], f]))
    expect(taken.length).toBeGreaterThan(300)
    expect(taken.map(([k]) => k)).toEqual(expect.arrayContaining(['osn.settings.notices.label', 'settings.workspace.scale.cap.label']))
    const have = new Set(settingNames().map((s) => s.name))
    expect([...new Set(taken.filter(([k]) => !(k in NO_SETTING) && !NOT_A_SETTING.includes(k) && !have.has(t(k as MessageKey))).map(([k, f]) => `${f}: ${k}`))]).toEqual([])
  })

  it('and every setting that waits for its Apply or its own Save, by the name the bar gives it', () => {
    const have = new Set(settingNames().map((s) => s.name))
    const named = [...Object.values(APPLY_GROUPS).flatMap((g) => Object.entries(g.keys)), ...Object.entries(SAFETY)]
    // One of three boxes under a name says which it is in the bar; its own page says it by the three's.
    const own = (k: string) => !/^settings\.saving\./.test(k)
    expect(named.filter(([, k]) => k && own(k) && !have.has(t(k))).map(([s, k]) => `${s}: ${k}`)).toEqual([])
  })
})

describe('the search finds every setting by its exact name', () => {
  it.each(Object.keys(LOCALES))('%s', (locale) => {
    setLocale(locale)
    const all = settingNames()
    expect(all.length).toBeGreaterThan(450)
    const lost = all.filter((s) => !searchNames(s.name).some((h) => h.at === s.at && h.name === s.name && h.exact))
    expect(lost.map((s) => `${s.at}: ${s.name}`)).toEqual([])
    // And each of the settings by the table the type makes complete, not only by this list's own count of itself.
    for (const [key, p] of Object.entries(SETTING_PLACES)) {
      if (typeof p === 'string') continue
      const name = typeof p.name === 'string' ? t(p.name) : p.name.name
      expect(searchNames(name).some((h) => h.at === p.at), `${key}: ${name}`).toBe(true)
    }
    setLocale('en')
  })

  it('and by a part of it, the nearest first; nothing for one letter or nonsense', () => {
    expect(searchNames('auto-log')[0].name).toBe('Auto-log QSOs')
    expect(searchNames('swr is high')[0].name).toBe('Stop transmitting when SWR is high')
    expect(searchNames('zzyzx')).toEqual([])
    expect(searchNames('q')).toEqual([])
    expect(searchNames(' ')).toEqual([])
  })
})
