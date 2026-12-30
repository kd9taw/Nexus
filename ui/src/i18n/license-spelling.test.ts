// "LICENSE", THE AMERICAN SPELLING, WHEREVER AN OPERATOR READS IT.
//
// The app, its messages and the guides wrote the word both ways, sometimes on one screen: "License
// Class" on one page of Settings and "Licence" on the next. Nexus is written in American English, so
// this reads every place an operator does (the English catalogue, English names quoted in the other
// catalogues, the messages the Rust side shows or logs, the guides, the README, the CHANGELOG, the
// release notes and NOTICE) and names each text that spells it with a second c.
//
// Not read, because no operator does: code comments, names in code (`outsideLicence`,
// 'settings.home.safety.licence'), test code, and the words of others
// (licenses/, and what NOTICE gives of other projects: the name of a file, and three quotations).
import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { EN } from './en'
import { DE } from './de'
import { ES } from './es'
import { IT } from './it'
import { JA } from './ja'
import { RU } from './ru'
import { ZH } from './zh'
import { ZH_HANT } from './zh-hant'

/** The British spelling as a word or the start of one; `outsideLicence` is a name, not a word. */
const BRITISH = /\b(?:un|re)?licenc[ei]/i
/** The same as an English word alone: Spanish has "licencia". */
const BRITISH_IN_ANOTHER_LANGUAGE = /\blicence[sd]?\b/i

const repo = fileURLToPath(new URL('../../../', import.meta.url))
const read = (rel: string) => readFileSync(repo + rel, 'utf8')
const files = (dir: string, ext: string): string[] =>
  readdirSync(repo + dir, { recursive: true, encoding: 'utf8' })
    .map((f) => `${dir}/${f.split('\\').join('/')}`)
    .filter((f) => f.endsWith(ext))

const inLines = (name: string, text: string) =>
  text.split('\n').flatMap((l, i) => (BRITISH.test(l) ? [`${name}:${i + 1}: ${l.trim()}`] : []))

/** Rust's comments, literals and what the test needs to skip an item: the attribute, braces, `;`. */
const RUST =
  /\/\/[^\n]*|\/\*[\s\S]*?\*\/|\bb?r(#*)"[\s\S]*?"\1|"(?:[^"\\]|\\[\s\S])*"|'(?:[^'\\\n]|\\(?:x..|u\{[^}]*\}|.))'|#\[cfg\((?:test|all\(test\b[^\]]*)\)\]|[{};]/g

/** The string literals of `src` outside comments and outside every item under `#[cfg(test)]`. */
function rustMessages(src: string): { at: number; text: string }[] {
  const out: { at: number; text: string }[] = []
  let depth = 0
  /** The depth a `#[cfg(test)]` item stands at while it is being skipped, else null. */
  let skipping: number | null = null
  for (const m of src.matchAll(RUST)) {
    const tok = m[0]
    if (tok === '{') depth++
    else if (tok === '}') {
      depth--
      if (skipping === depth) skipping = null
    } else if (tok === ';') {
      if (skipping === depth) skipping = null
    } else if (tok.startsWith('#[')) skipping ??= depth
    else if (skipping === null && /^b?r?#*"/.test(tok))
      out.push({ at: m.index, text: tok })
  }
  return out
}

const lineOf = (src: string, at: number) => src.slice(0, at).split('\n').length

/** Messages that keep the old spelling, each with its reason. */
const RUST_LEFT: { file: string; text: string; why: string }[] = [
  {
    file: 'src-tauri/src/problem_report.rs',
    text: `" outside the licence's privileges: "`,
    why: 'the problem report cuts a message out of a log line Nexus 1.26 and older wrote, by those words',
  },
  ...[
    `"The shack's licence and band plan."`,
    `"The shack's licence edges."`,
    `"The shack's licence class decides where it may transmit; set at the shack only."`,
  ].map((text) => ({
    file: 'crates/tempo-client/src/classes.rs',
    text,
    why: "a note beside a command's class, for who reads the code; nothing shows it",
  })),
]

const rustSources = () =>
  ['src-tauri/src', ...readdirSync(`${repo}crates`).map((c) => `crates/${c}/src`)]
    .flatMap((dir) => files(dir, '.rs'))
    .filter((f) => !/(?:^|[/_])tests?(?:\.rs$|\/)/.test(f))

describe('"license" is spelled the American way', () => {
  it('in every English text of the app', () => {
    const bad = Object.entries(EN).filter(([, v]) => BRITISH.test(JSON.stringify(v)))
    expect(bad).toEqual([])
  })

  it("in the English names the other languages quote (French, where it is the word itself, aside)", () => {
    const cats = { DE, ES, IT, JA, RU, ZH, ZH_HANT }
    const bad = Object.entries(cats).flatMap(([lang, cat]) =>
      Object.entries(cat)
        .filter(([, v]) => BRITISH_IN_ANOTHER_LANGUAGE.test(JSON.stringify(v)))
        .map(([k]) => `${lang} ${k}`),
    )
    expect(bad).toEqual([])
  })

  it('in every message the Rust side shows or logs', () => {
    const left = new Set<string>()
    const bad = rustSources().flatMap((file) => {
      const src = read(file)
      if (!BRITISH.test(src)) return []
      return rustMessages(src)
        .filter(({ text }) => BRITISH.test(text))
        .filter(({ text }) => {
          const known = RUST_LEFT.find((x) => x.file === file && x.text === text)
          if (known) left.add(known.text)
          return !known
        })
        .map(({ at, text }) => `${file}:${lineOf(src, at)}: ${text}`)
    })
    expect(bad).toEqual([])
    // CONTROL: the reader does find literals, and no exception outlives its text.
    expect([...left].sort()).toEqual(RUST_LEFT.map((x) => x.text).sort())
  })

  it('in the guides, the radio pages, the wiki pages and the README', () => {
    const pages = ['docs/guide', 'docs/rigs', 'docs/launch/wiki'].flatMap((d) => files(d, '.md'))
    expect(pages.length).toBeGreaterThan(30)
    const bad = [...pages, 'README.md', 'MACOS.md', 'src-tauri/resources/hamlib/README.txt'].flatMap((f) => inLines(f, read(f)))
    expect(bad).toEqual([])
  })

  it('in the CHANGELOG, the release notes and NOTICE', () => {
    const notes = files('docs', '.md').filter((f) => f.startsWith('docs/RELEASE_NOTES-'))
    expect(notes.length).toBeGreaterThan(20)
    // One project names its license file `LICENCE`, and NOTICE gives a file's name as it is. So it
    // does with what the FreeDV project wrote, which it quotes.
    const theirs = [
      '`LICENCE`',
      '"radae is under the BSD 2-Clause licence."',
      `"where a file has none, it's under rade_c's licence, as its`,
      'the BSD 3-Clause licence, in `COPYING` in its source',
    ]
    const text = (f: string) => (f === 'NOTICE' ? theirs.reduce((t, q) => t.replace(q, ''), read(f)) : read(f))
    expect([...notes, 'CHANGELOG.md', 'NOTICE'].flatMap((f) => inLines(f, text(f)))).toEqual([])
  })

  it('reads a message, and not a comment, a name or test code', () => {
    const src = [
      '/// outside the licence',
      `fn a() { let q = '"'; say("your licence \\"here\\""); let k = "outsideLicence"; }`,
      '#[cfg(test)]',
      'mod one_tests;',
      'const B: &str = r#"no "licence" here"#;',
      '#[cfg(test)]',
      'mod tests { fn t() { assert!(x, "the licence"); } }',
      'const C: &str = "Licencing";',
    ].join('\n')
    expect(rustMessages(src).filter(({ text }) => BRITISH.test(text)).map(({ at }) => lineOf(src, at))).toEqual([2, 5, 8])
  })
})
