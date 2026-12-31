// OUR MODE IS RADEV2, AND FREEDV IS THE NAME OF ANOTHER PROJECT'S PROGRAM. No text on a screen of ours calls the mode
// Nexus receives itself "FreeDV": not in one of the nine languages, not in a word written into a component, not in a
// message of the Rust side. "FreeDV" stays where it names their program beside Nexus, the project whose work is used
// and its frequency list, and the mode's name in the log (ADIF's FREEDV). Each of those places is listed here with its
// reason; a new one is red until somebody lists it, and one that no longer says it is red until it is taken off.
import { describe, expect, it } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { EN } from './en'
import { DE } from './de'
import { ES } from './es'
import { FR } from './fr'
import { IT } from './it'
import { JA } from './ja'
import { RU } from './ru'
import { ZH } from './zh'
import { ZH_HANT } from './zh-hant'
import { rustMessages } from './rustMessages.testkit'

const NAME = /free[\s-]?dv/i
const CATALOGS: Record<string, object> = { EN, DE, ES, FR, IT, JA, RU, ZH, ZH_HANT }

const THEIRS = 'their program, which runs beside Nexus'
const LIST = "the FreeDV project's list of stations, by its name: every FreeDV mode is on it"
/** The catalogue texts that may say FreeDV. */
const TEXTS: Record<string, string> = {
  'settings.transmit.share.hint.on': THEIRS,
  'settings.transmit.freedv.log.hint': THEIRS,
  'settings.transmit.freedv.heard.label': THEIRS,
  'settings.transmit.freedv.heard.hint': THEIRS,
  'phone.panel.freedv': `the panel of ${THEIRS}; the screen calls it RADEV2 while that is the mode`,
  'phone.pane.freedv.title': `the panel of ${THEIRS}`,
  'phone.freedv.off': THEIRS,
  'phone.freedv.logOff': THEIRS,
  'phone.freedv.connected': THEIRS,
  'phone.freedv.waiting': THEIRS,
  'phone.freedv.heard.label': THEIRS,
  'palette.describe.freedv': `the one panel is RADEV2's and that of ${THEIRS}: it names both`,
  'credit.freedv': 'the credits of the FreeDV project',
  'spots.freedv.spotter': LIST,
  'settings.integrations.freedvList.label': LIST,
  'settings.integrations.freedvList.hint': LIST,
  'settings.integrations.freedvList.connecting': LIST,
  'settings.integrations.freedvList.connected': LIST,
  'settings.integrations.freedvList.waiting.secs': LIST,
  'settings.integrations.freedvList.waiting.mins': LIST,
  'phone.freedvList.ask': `the stations on ${LIST}`,
}
/** The words written into a file of the screens, a data list among them. */
const WRITTEN: Record<string, string> = {
  'components/LogEntry.tsx': "the log's name for the mode (ADIF)",
  'components/PhoneCockpit.tsx': "the log's name for the mode (ADIF)",
  'features/callHistory.ts': "the log's name for the mode (ADIF)",
}
/** The messages of the Rust side, by file. */
const MESSAGES: Record<string, string> = {
  'src-tauri/src/lib.rs': `the connection log of ${THEIRS}`,
  'src-tauri/src/freedv_list.rs': LIST,
  'src-tauri/src/log_folder.rs': `the source of a contact logged by ${THEIRS}`,
  'crates/freedv-helper/src/main.rs': "the FreeDV project's library, by its name",
  'crates/tempo-app/src/bandplan.rs': "the FreeDV project's frequency list, by its name",
  'crates/tempo-app/src/freedv.rs': THEIRS,
  'crates/tempo-app/src/settings.rs': LIST,
  'crates/tempo-client/src/classes.rs': LIST,
  'crates/tempo-net/src/freedv.rs': `the name ${THEIRS} gives itself`,
}

/** The texts of a catalogue that call something FreeDV and are not listed. */
const unlisted = (catalog: object) => Object.entries(catalog).flatMap(([k, v]) => (NAME.test(JSON.stringify(v)) && !(k in TEXTS) ? [`${k}: ${JSON.stringify(v)}`] : []))

const repo = fileURLToPath(new URL('../../../', import.meta.url))
const under = (dir: string, ext: RegExp): string[] =>
  readdirSync(repo + dir, { recursive: true, encoding: 'utf8' }).map((f) => `${dir}/${f.split('\\').join('/')}`).filter((f) => ext.test(f))

/** The literals and the words between tags of a TypeScript file that say FreeDV as a name: `freedv` alone is an id. */
function written(file: string, src: string): string[] {
  const out: string[] = []
  const walk = (n: ts.Node) => {
    if ((ts.isStringLiteralLike(n) || ts.isJsxText(n) || ts.isTemplateHead(n) || ts.isTemplateMiddleOrTemplateTail(n)) && /FreeDV|FREEDV/.test(n.text)) out.push(n.text.trim())
    ts.forEachChild(n, walk)
  }
  walk(ts.createSourceFile(file, src, ts.ScriptTarget.Latest, false, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS))
  return out
}

/** `found` by file against the list of files that may: [not listed, listed and silent]. */
const against = (found: Record<string, string[]>, list: Record<string, string>) => [
  Object.entries(found).filter(([f]) => !(f in list)).flatMap(([f, all]) => all.map((w) => `${f}: ${w}`)),
  Object.keys(list).filter((f) => !(f in found)),
]

describe('our mode is RADEV2 and never FreeDV', () => {
  for (const [name, catalog] of Object.entries(CATALOGS)) {
    it(`in the texts of ${name}`, () => {
      expect(unlisted(catalog)).toEqual([])
      const silent = Object.keys(TEXTS).filter((k) => !NAME.test(JSON.stringify((catalog as Record<string, unknown>)[k] ?? '')))
      expect(silent, 'listed, and it no longer says FreeDV').toEqual([])
      expect((catalog as Record<string, unknown>)['palette.describe.freedv']).toMatch(/RADEV2/)
    })
  }

  it('in the words written into a file of the screens', () => {
    const found: Record<string, string[]> = {}
    for (const f of under('ui/src', /\.tsx?$/)) {
      if (/\.(test|testkit)\.tsx?$|\/i18n\/|\/census\//.test(f)) continue
      const src = readFileSync(repo + f, 'utf8')
      const all = /FreeDV|FREEDV/.test(src) ? written(f, src) : []
      if (all.length) found[f.slice('ui/src/'.length)] = all
    }
    expect(against(found, WRITTEN)).toEqual([[], []])
  })

  it('in the messages of the Rust side', () => {
    const found: Record<string, string[]> = {}
    for (const f of ['src-tauri/src', ...readdirSync(`${repo}crates`).map((c) => `crates/${c}/src`)].flatMap((d) => under(d, /\.rs$/))) {
      if (/(?:^|[/_])tests?(?:\.rs$|\/)/.test(f)) continue
      const src = readFileSync(repo + f, 'utf8')
      const all = /FreeDV/.test(src) ? rustMessages(src).filter(({ text }) => /FreeDV/.test(text)).map(({ text }) => text) : []
      if (all.length) found[f] = all
    }
    expect(against(found, MESSAGES)).toEqual([[], []])
  })

  it('CONTROL: a text, a word in a component and a message that call the mode FreeDV are each caught', () => {
    expect(unlisted({ 'phone.freedvNative.gaveUp': 'FreeDV did not come back after 3 tries and stays off.' })).toHaveLength(1)
    expect(unlisted({ 'phone.freedvNative.notAnswering': 'Free DVが応答していません。' })).toHaveLength(1)
    const tsx = '// FreeDV in a comment\nconst id = "freedv"\nexport const A = () => <p title="FreeDV stopped">{`FreeDV ${id}`} FreeDV here</p>'
    expect(written('a.tsx', tsx)).toEqual(['FreeDV stopped', 'FreeDV', 'FreeDV here'])
    const found = { 'a.tsx': written('a.tsx', tsx) }
    expect(against(found, {})[0]).toHaveLength(3)
    expect(against({}, { 'a.tsx': 'gone' })).toEqual([[], ['a.tsx']])
  })
})
