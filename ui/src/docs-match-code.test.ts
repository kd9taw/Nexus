import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { EN, type MessageKey } from './i18n'
import { SETTINGS_SECTIONS, SETTINGS_TABS as SETTINGS_TABS_REGISTRY, resolveTarget } from './settings/registry'

// DOCS-MATCH-CODE — published tables are checked against the code they describe.
//
// Six contradictions shipped in one audit, every one of them the same shape: a table in
// the doc set and a literal in the source said different things, and nothing compared
// them. The worst was operational — docs/manual/CW.md published the F-key macros shifted
// by one from F3, so an operator pressing F3 to send a report sent "73 SK" and ended the
// contact instead.
//
// This file is the docs answer to what cockpit-panes.test.ts / cockpit-shells.test.ts do
// for CSS: they COMPUTE the cascade winner out of the stylesheet rather than regex-ing it
// for a string, which is why that bug class stopped recurring. So nothing below hardcodes
// an expected value. Each guard parses the values out of BOTH sides — the TypeScript
// literal and the published Markdown table — and compares them. A code change that
// outdates a doc fails here; so does a doc edit that drifts from the code. Neither side is
// the fixture. THE CODE IS THE ARBITER: when this file goes red, the doc is what changes,
// unless the code is genuinely wrong.
//
// Failure messages name the file, the row, and both values, because the person reading
// them is fixing a doc they did not write.
//
// What this CANNOT check is written down at the END OF THIS FILE. Read it before trusting
// a green run: prose claims, screenshots, in-app strings and anything not in a parseable
// table are outside every guard here.

const uiSrc = (rel: string) => fileURLToPath(new URL(`./${rel}`, import.meta.url))
const repo = (rel: string) => fileURLToPath(new URL(`../../${rel}`, import.meta.url))
const read = (abs: string) => readFileSync(abs, 'utf8')

// ---------------------------------------------------------------------------
// Source-literal parsing. Quote- and comment-aware scanning, never a regex over
// the whole literal: a macro body is full of `{`/`}` (the token syntax) and a
// bracket-counting regex would mis-slice the first one it met.
// ---------------------------------------------------------------------------

/** The `[...]` or `{...}` starting at `start`, balanced, skipping string bodies. */
function balancedSpan(src: string, start: number): string {
  const open = src[start]
  const close = open === '[' ? ']' : '}'
  let depth = 0
  let quote: string | null = null
  for (let i = start; i < src.length; i++) {
    const c = src[i]
    if (quote) {
      if (c === '\\') i++
      else if (c === quote) quote = null
      continue
    }
    if (c === "'" || c === '"' || c === '`') quote = c
    else if (c === '/' && src[i + 1] === '/') i = src.indexOf('\n', i)
    else if (c === '/' && src[i + 1] === '*') i = src.indexOf('*/', i) + 1
    else if (c === open) depth++
    else if (c === close && --depth === 0) return src.slice(start, i + 1)
    if (i < 0) break
  }
  throw new Error(`unbalanced ${open} at ${start}`)
}

/** The initialiser span of `const <name> ... = <span>`. */
function declValue(src: string, name: string): string {
  const m = new RegExp(`\\b(?:const|let|var)\\s+${name}\\b[^=]*=\\s*`).exec(src)
  if (!m) throw new Error(`no declaration of ${name}`)
  return balancedSpan(src, m.index + m[0].length)
}

/** Top-level `{...}` literals inside an array span, in source order. */
function objectsIn(arraySpan: string): string[] {
  const out: string[] = []
  let quote: string | null = null
  for (let i = 1; i < arraySpan.length - 1; i++) {
    const c = arraySpan[i]
    if (quote) {
      if (c === '\\') i++
      else if (c === quote) quote = null
      continue
    }
    if (c === "'" || c === '"' || c === '`') quote = c
    else if (c === '/' && arraySpan[i + 1] === '/') i = arraySpan.indexOf('\n', i)
    else if (c === '/' && arraySpan[i + 1] === '*') i = arraySpan.indexOf('*/', i) + 1
    else if (c === '{') {
      const span = balancedSpan(arraySpan, i)
      out.push(span)
      i += span.length - 1
    }
  }
  return out
}

/**
 * `key: value` pairs of one object literal, values as written (string literals
 * unquoted, numbers raw). Field order is irrelevant to every caller, so this
 * tolerates the fields being reordered in the source.
 */
function parseObjectLiteral(span: string): Record<string, string> {
  const out: Record<string, string> = {}
  const body = span.slice(1, -1)
  let i = 0
  while (i < body.length) {
    while (i < body.length && /[\s,]/.test(body[i])) i++
    if (body.startsWith('//', i)) {
      i = body.indexOf('\n', i) + 1 || body.length
      continue
    }
    if (body.startsWith('/*', i)) {
      i = body.indexOf('*/', i) + 2
      continue
    }
    const key = /^['"]?([A-Za-z_$][\w$]*)['"]?\s*:\s*/.exec(body.slice(i))
    if (!key) break
    i += key[0].length
    const q = body[i]
    if (q === "'" || q === '"' || q === '`') {
      let v = ''
      for (i++; i < body.length && body[i] !== q; i++) {
        if (body[i] === '\\') i++
        v += body[i]
      }
      i++
      out[key[1]] = v
    } else {
      const start = i
      while (i < body.length && body[i] !== ',' && body[i] !== '\n') i++
      out[key[1]] = body.slice(start, i).trim()
    }
  }
  return out
}

/** The string-literal members of `export type <name> = 'a' | 'b' | ...`, wrapped or not. */
function parseUnion(src: string, name: string): string[] {
  const lines = src.split('\n')
  const at = lines.findIndex((l) => new RegExp(`^\\s*(?:export\\s+)?type\\s+${name}\\s*=`).test(l))
  if (at < 0) throw new Error(`no type ${name}`)
  let decl = lines[at].slice(lines[at].indexOf('=') + 1)
  for (let i = at + 1; i < lines.length && lines[i].trim().startsWith('|'); i++) decl += lines[i]
  return [...decl.matchAll(/'([^']*)'/g)].map((m) => m[1])
}

// ---------------------------------------------------------------------------
// Markdown parsing. Tables come back as cells plus the heading they sit under
// and the line they are on, so a failure can say "CW.md:97" and not "somewhere".
// ---------------------------------------------------------------------------

interface Heading {
  level: number
  text: string
  line: number
}

interface MdTable {
  file: string
  heading: string
  headers: string[]
  /** Data rows only, each with its 1-based line number in the file. */
  rows: { cells: string[]; line: number }[]
}

/** Split a table row on unescaped pipes, dropping the border cells. */
function splitRow(line: string): string[] {
  const t = line.trim()
  const cells: string[] = []
  let cur = ''
  for (let i = 0; i < t.length; i++) {
    if (t[i] === '\\' && t[i + 1] === '|') {
      cur += '|'
      i++
    } else if (t[i] === '|') {
      cells.push(cur)
      cur = ''
    } else cur += t[i]
  }
  cells.push(cur)
  if (cells.length && cells[0].trim() === '') cells.shift()
  if (cells.length && cells[cells.length - 1].trim() === '') cells.pop()
  return cells.map((c) => c.trim())
}

const isDelimiterRow = (line: string) => /^\|?[\s:|-]+\|[\s:|-]*$/.test(line.trim()) && line.includes('-')

/** Lines outside fenced code blocks, so a `#` or `|` in a sample can't read as markup. */
function proseLines(md: string): (string | null)[] {
  let fenced = false
  return md.split('\n').map((l) => {
    if (/^\s*(```|~~~)/.test(l)) {
      fenced = !fenced
      return null
    }
    return fenced ? null : l
  })
}

function headings(md: string): Heading[] {
  const out: Heading[] = []
  proseLines(md).forEach((l, i) => {
    const m = l && /^(#{1,6})\s+(.+?)\s*$/.exec(l)
    if (m) out.push({ level: m[1].length, text: m[2], line: i + 1 })
  })
  return out
}

function tables(md: string, file: string): MdTable[] {
  const lines = proseLines(md)
  const out: MdTable[] = []
  let heading = ''
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]
    if (l == null) continue
    const h = /^#{1,6}\s+(.+?)\s*$/.exec(l)
    if (h) heading = h[1]
    const next = lines[i + 1]
    if (!l.trim().startsWith('|') || next == null || !isDelimiterRow(next)) continue
    const table: MdTable = { file, heading, headers: splitRow(l), rows: [] }
    for (let r = i + 2; r < lines.length; r++) {
      const row = lines[r]
      if (row == null || !row.trim().startsWith('|')) break
      table.rows.push({ cells: splitRow(row), line: r + 1 })
      i = r
    }
    out.push(table)
  }
  return out
}

/** A cell that is one `` `code span` `` — the whole cell, unwrapped verbatim. */
const unwrapCode = (cell: string) => (/^`[^`]*`$/.test(cell) ? cell.slice(1, -1) : cell)
/** The first `` `code span` `` in a cell that also carries prose. */
const firstCode = (cell: string) => /^`([^`]*)`/.exec(cell)?.[1] ?? null

/** GitHub's heading-anchor slug, which is what every in-doc `](#...)` link resolves against. */
const slug = (text: string) =>
  text
    .toLowerCase()
    .replace(/`/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*_]/g, '')
    .replace(/[^\w\s-]/g, '')
    .trim()
    .replace(/\s/g, '-')

/** Every .md under docs/, absolute. */
function docCorpus(): string[] {
  const out: string[] = []
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const abs = join(dir, name)
      if (statSync(abs).isDirectory()) walk(abs)
      else if (name.endsWith('.md')) out.push(abs)
    }
  }
  walk(repo('docs'))
  return out.sort()
}

const rel = (abs: string) => abs.slice(repo('').length).replace(/\\/g, '/')

// ---------------------------------------------------------------------------
// 1. CW F-key macros — CwCockpit.tsx vs every doc that publishes the table.
// ---------------------------------------------------------------------------

describe('CW F-key macros match CwCockpit.tsx', () => {
  const CW_TSX = read(uiSrc('components/CwCockpit.tsx'))
  const ESM_ROLES_TS = read(uiSrc('features/esmRoles.ts'))

  // A CAPTION IS EITHER WRITTEN IN THE SOURCE OR NAMED BY A CATALOG KEY (i18n phase 2): the
  // macro captions that are on-air shorthand — CQ, 73, AGN, TU, CQ FD, ? — are invariant and
  // stay written as `label`, and the ones that are words moved into `ui/src/i18n/en.ts` and
  // are named by `labelKey`. What the doc's Label column has to match is what the cockpit
  // SHOWS, so the key is resolved through the English catalog rather than compared as a key.
  const sourceSet = (name: string, src = CW_TSX, file = 'CwCockpit.tsx') =>
    objectsIn(declValue(src, name)).map((span, i) => {
      const o = parseObjectLiteral(span)
      for (const f of ['key', 'text']) {
        if (!(f in o)) throw new Error(`${file} ${name}[${i}] has no ${f}: ${span}`)
      }
      const label = 'labelKey' in o ? EN[o.labelKey as MessageKey] : o.label
      if (typeof label !== 'string') {
        throw new Error(`${file} ${name}[${i}] has no label (nor a catalog one): ${span}`)
      }
      return { key: o.key, label, text: o.text }
    })

  // THE CONTEST AND FIELD DAY SETS ARE THE SIGNED LAYOUT (features/esmRoles.ts), which the
  // cockpit's `CW_CONTEST_SETS` sends; the casual set is the cockpit's own.
  const layout = (name: string) => ({
    const: `${name} (features/esmRoles.ts)`,
    macros: sourceSet(name, ESM_ROLES_TS, 'esmRoles.ts'),
  })

  const SETS = {
    default: { const: 'DEFAULT_MACROS', macros: sourceSet('DEFAULT_MACROS') },
    fieldDay: layout('CW_FIELD_DAY_LAYOUT'),
    contest: layout('CW_CONTEST_LAYOUT'),
    contestNoReport: layout('CW_CONTEST_NO_REPORT_LAYOUT'),
  }

  // A published CW macro table is any table headed Key | Label | … on a CW page (every
  // per-mode page is `<mode>.md`, so RTTY's own four-macro table is not mistaken for this
  // one). The Field Day set is the table under a Field Day heading, the contest set without a
  // report the table under a heading that says "without a report", and the contest set the
  // table under any other heading that says contest and does not say Field Day — the cockpit
  // picks between those the same way. All four classifications are read off the doc, so a
  // renamed section or a reordered column fails rather than silently guarding nothing.
  const macroTables = docCorpus()
    .filter((abs) => /(^|\/)cw\.md$/i.test(rel(abs)))
    .flatMap((abs) => tables(read(abs), rel(abs)))
    .filter((t) => t.headers[0]?.toLowerCase() === 'key' && t.headers[1]?.toLowerCase() === 'label')
    .map((t) => ({
      ...t,
      set: /field day/i.test(t.heading)
        ? SETS.fieldDay
        : /without a report/i.test(t.heading)
          ? SETS.contestNoReport
          : /contest/i.test(t.heading)
            ? SETS.contest
            : SETS.default,
    }))

  // A guard that quietly matches no table is worse than no guard, so what it found is
  // asserted before what it found is compared.
  it('finds a published table for every macro set', () => {
    expect(SETS.default.macros).toHaveLength(8)
    expect(SETS.fieldDay.macros).toHaveLength(8)
    expect(SETS.contest.macros).toHaveLength(8)
    expect(SETS.contestNoReport.macros).toHaveLength(8)
    const files = [...new Set(macroTables.map((t) => t.file))]
    expect(files, 'no CW page publishes a "Key | Label" table — this guard is checking nothing').toContain(
      'docs/guide/cw.md',
    )
    const fd = macroTables.filter((t) => t.set === SETS.fieldDay).map((t) => `${t.file} — ${t.heading}`)
    expect(fd, 'no Field Day macro table found — CW_FIELD_DAY_LAYOUT is unguarded').not.toEqual([])
    const contest = macroTables.filter((t) => t.set === SETS.contest).map((t) => `${t.file} — ${t.heading}`)
    expect(contest, 'no contest macro table found — CW_CONTEST_LAYOUT is unguarded').not.toEqual([])
    const noReport = macroTables.filter((t) => t.set === SETS.contestNoReport).map((t) => `${t.file} — ${t.heading}`)
    expect(noReport, 'no no-report contest table found — CW_CONTEST_NO_REPORT_LAYOUT is unguarded').not.toEqual([])
  })

  it.each(macroTables.map((t) => [`${t.file} — ${t.heading}`, t] as const))(
    'key→label agree in %s',
    (_name, t) => {
      const bad: string[] = []
      const docKeys = t.rows.map((r) => unwrapCode(r.cells[0]))
      const srcKeys = t.set.macros.map((m) => m.key)
      expect(docKeys, `${t.file}:${t.rows[0]?.line} publishes keys ${docKeys.join(',')}, ` +
        `CwCockpit.tsx ${t.set.const} declares ${srcKeys.join(',')}`).toEqual(srcKeys)

      for (const row of t.rows) {
        const key = unwrapCode(row.cells[0])
        const src = t.set.macros.find((m) => m.key === key)
        if (!src) continue // key-set mismatch already reported above
        const label = unwrapCode(row.cells[1])
        if (label !== src.label) {
          bad.push(
            `${t.file}:${row.line} ${key} label says '${label}', ` +
              `CwCockpit.tsx ${t.set.const} says '${src.label}'`,
          )
        }
        // Only a column headed "Content" claims to be the macro verbatim. A column headed
        // "Sends" is a prose gloss and is not compared — see the limitations block.
        if (t.headers[2]?.toLowerCase() === 'content') {
          const text = unwrapCode(row.cells[2])
          if (text !== src.text) {
            bad.push(
              `${t.file}:${row.line} ${key} content says '${text}', ` +
                `CwCockpit.tsx ${t.set.const} says '${src.text}'`,
            )
          }
        }
      }
      expect(bad).toEqual([])
    },
  )
})

// ---------------------------------------------------------------------------
// 2. The mode list — types.ts `Tier` vs docs claiming a mode is not implemented.
// ---------------------------------------------------------------------------

describe('no doc denies a mode that types.ts ships', () => {
  const TIERS = parseUnion(read(uiSrc('types.ts')), 'Tier')

  // Two grammars, because the mode sits on opposite sides of them:
  //   copular — "<subject> is/are not implemented"      → the modes are BEFORE the phrase
  //   verbal  — "does not support <object>"             → the modes are AFTER the phrase
  const COPULAR = /\b(?:is|are|were|was)\s+not\s+(?:yet\s+)?(?:implemented|supported|available|built|shipped)\b|\bnot\s+yet\s+(?:implemented|supported|available|built|shipped)\b/i
  const VERBAL = /\b(?:does|do)\s+not\s+(?:support|implement|decode|transmit|include|offer)\b|\b(?:doesn't|don't)\s+(?:support|implement|decode|transmit|include|offer)\b|\bno\s+support\s+for\b|\b(?:cannot|can't)\s+(?:decode|transmit|receive)\b/i

  /** Markdown blocks (bullets/paragraphs) rejoined from hard-wrapped lines, then split into
   *  sentences — a wrapped sentence in the guide pages spans three source lines. */
  function claims(md: string): { text: string; line: number }[] {
    const lines = proseLines(md)
    const blocks: { text: string; line: number }[] = []
    let cur: { text: string; line: number } | null = null
    lines.forEach((l, i) => {
      if (l == null || l.trim() === '' || /^\s*[#>|]/.test(l)) {
        cur = null
        return
      }
      if (cur && !/^\s*(?:[-*+]|\d+\.)\s/.test(l)) cur.text += ' ' + l.trim()
      else {
        cur = { text: l.trim(), line: i + 1 }
        blocks.push(cur)
      }
    })
    return blocks.flatMap((b) =>
      b.text.split(/(?<=[.;!?])\s+/).map((s) => ({ text: s, line: b.line })),
    )
  }

  // "The in-app note still says Nexus does not transmit JT65" REPORTS someone else's
  // claim — usually to correct it. A reporting verb ahead of the denial marks it as
  // quoted, not asserted.
  const REPORTED = /\b(?:says?|said|claims?|claimed|reads?|warns?|states?)\b/i

  const denials = docCorpus()
    // Release notes are a point-in-time record: "WSPR is not implemented" was TRUE in
    // 0.14.0 and rewriting history there would be the dishonest fix.
    .filter((abs) => !/RELEASE_NOTES-/.test(abs))
    .flatMap((abs) =>
      claims(read(abs)).flatMap(({ text, line }) => {
        const copular = COPULAR.exec(text)
        const verbal = VERBAL.exec(text)
        const before = text.slice(0, (copular ?? verbal)?.index ?? 0)
        if ((copular || verbal) && REPORTED.test(before)) return []
        // A copular subject is the clause immediately before the phrase, not the whole
        // sentence: in "**TempoFast auto-sequencer requires X**: unattended operation is
        // not implemented", the mode is the lead-in, not the subject. Commas are NOT a
        // boundary — the subject is routinely a comma-separated list of modes.
        const scope = copular
          ? before.split(/[:;—]|\s-\s/).pop()!
          : verbal
            ? text.slice(verbal.index + verbal[0].length)
            : null
        if (scope == null) return []
        const named = TIERS.filter((t) => new RegExp(`\\b${t}\\b`).test(scope))
        return named.length
          ? [`${rel(abs)}:${line} says ${named.join(', ')} ${copular ? copular[0] : verbal![0]} — types.ts Tier ships ${named.join(', ')}: "${text.trim()}"`]
          : []
      }),
    )

  it('parses the Tier union', () => {
    expect(TIERS.length).toBeGreaterThan(0)
    expect(TIERS).toContain('FT8')
  })

  it('no doc says Nexus does not do a shipped mode', () => {
    expect(denials).toEqual([])
  })
})

// ---------------------------------------------------------------------------
// 3. Settings tabs — SETTINGS_TABS vs the `##` sections of the settings reference.
// ---------------------------------------------------------------------------

describe('settings-reference.md matches SETTINGS_TABS', () => {
  const REF = 'docs/guide/settings-reference.md'
  const md = read(repo(REF))
  const TABS = objectsIn(declValue(read(uiSrc('components/SettingsPanel.tsx')), 'SETTINGS_TABS')).map(
    parseObjectLiteral,
  )
  const labels = TABS.map((t) => t.label)

  // `##` sections that are page furniture rather than a Settings tab. Everything else at
  // that level must be a tab — this is not a value allowlist, it is the boundary between
  // the tab body and the page's trailing nav.
  const CHROME = new Set(['Related guides'])
  const h2 = headings(md).filter((h) => h.level === 2)
  const tabHeadings = h2.filter((h) => !CHROME.has(h.text))

  it('publishes exactly the tabs the panel renders, in panel order', () => {
    expect(
      tabHeadings.map((h) => h.text),
      `${REF} publishes [${tabHeadings.map((h) => h.text).join(' | ')}], ` +
        `SettingsPanel.tsx SETTINGS_TABS renders [${labels.join(' | ')}]`,
    ).toEqual(labels)
  })

  it('keeps page furniture after the last tab section', () => {
    const lastTab = tabHeadings[tabHeadings.length - 1]?.line ?? 0
    const early = h2.filter((h) => CHROME.has(h.text) && h.line < lastTab)
    expect(early.map((h) => `${REF}:${h.line} '${h.text}' sits between tab sections`)).toEqual([])
  })

  it('the tab nav at the top lists the same tabs in the same order', () => {
    // The nav is the paragraph of same-page links before the first `##`. It is the thing
    // 40-odd cross-page links were modelled on, so it drifts the same way the headings do.
    const head = md.slice(0, md.indexOf('\n## '))
    const nav = [...head.matchAll(/\[([^\]]+)\]\(#([^)]+)\)/g)]
    expect(
      nav.map((m) => m[1]),
      `${REF} nav lists [${nav.map((m) => m[1]).join(' | ')}], SETTINGS_TABS is [${labels.join(' | ')}]`,
    ).toEqual(labels)
    const badAnchors = nav
      .filter((m) => m[2] !== slug(m[1]))
      .map((m) => `${REF} nav link '${m[1]}' points at #${m[2]}, the heading anchor is #${slug(m[1])}`)
    expect(badAnchors).toEqual([])
  })

  // A COUNT IS A CLAIM, AND IT ROTS SILENTLY. Three surfaces published a Settings tab count
  // that nothing compared to the panel: the guide overview said nine, the wiki link hub said
  // eight, and the PDF cover said eight, against ten tabs shipping. The generated page's own
  // count is rewritten by gen-settings-reference.mjs on every run; every OTHER surface is
  // hand-written and had no guard at all. So this reads the whole doc set plus the PDF cover
  // (published manual prose that does not live in a .md) and compares any count it finds.
  //
  // The fix a red here usually wants is to DELETE the number — "every Settings tab" cannot go
  // stale — which is why this asserts nothing about how many surfaces carry one.
  describe('no surface publishes a stale Settings tab count', () => {
    const WORDS = [
      'zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten',
      'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen',
      'nineteen', 'twenty', 'twenty-one', 'twenty-two', 'twenty-three', 'twenty-four', 'twenty-five',
    ]
    // Two phrasings, because the surfaces use two: "<n> Settings tabs" (the guide overview,
    // the wiki hub, the PDF cover) and "organized into <n> tabs" (the generated page's lead,
    // whose wording gen-settings-reference.mjs also depends on).
    // `\s+`, not a space: the manual hard-wraps at ~78 columns, so "all nine Settings\n  tabs"
    // is the normal shape of the claim. A space-literal regex read the wrapped form as absent
    // and passed the planted control — the exact "nothing found is not a result" failure.
    const COUNTS = [/\b([\w-]+)\s+Settings\s+tabs\b/gi, /\borganized\s+into\s+([\w-]+)\s+tabs\b/gi]
    /** The number a word says, or -1 when it is not a number at all ("the tabs", "every tab"). */
    const said = (word: string) =>
      /^\d+$/.test(word) ? Number(word) : WORDS.indexOf(word.toLowerCase())

    /** Every surface that can carry the claim: the doc set, plus the PDF cover copy. */
    const surfaces = () => [...docCorpus(), repo('scripts/build-manual-pdf.py')]

    const scan = (src: string, where: string) =>
      COUNTS.flatMap((re) => [...src.matchAll(re)])
        .map((m) => ({ n: said(m[1]), line: src.slice(0, m.index).split('\n').length, text: m[0] }))
        .filter((h) => h.n >= 0)
        .filter((h) => h.n !== labels.length)
        .map((h) => `${where}:${h.line} says "${h.text.trim()}", SETTINGS_TABS has ${labels.length}`)

    it('control: the scan finds a wrong count when one is planted', () => {
      // Without this, a regex that stopped matching would report every surface as correct.
      expect(scan('Settings is organized into three tabs.', 'planted')).toHaveLength(1)
      // Wrapped, because that is how the guide actually writes it.
      expect(scan('a walk through all three Settings\n  tabs, field by field.', 'planted')).toHaveLength(1)
      expect(scan(`A walk through all ${WORDS[labels.length]} Settings tabs.`, 'planted')).toEqual([])
      // Every count the panel can have is a word the scan reads: past the end of WORDS a stale
      // "eighteen" would read as no number at all and pass.
      expect(WORDS[labels.length], `WORDS stops before ${labels.length}`).toBeDefined()
      expect(scan(`Settings is organized into ${WORDS[labels.length - 1]} tabs.`, 'planted')).toHaveLength(1)
    })

    it('every published Settings tab count matches the panel', () => {
      const stale = surfaces().flatMap((abs) => scan(read(abs), rel(abs)))
      expect(stale, stale.join('\n')).toEqual([])
    })
  })

  it('every link into the settings reference resolves to a section that exists', () => {
    // The dead-tab-name failure was not the headings alone: pages across the doc set link
    // INTO tab anchors, and a consolidated tab leaves those pointing at nothing.
    const anchors = new Set(headings(md).map((h) => slug(h.text)))
    const broken: string[] = []
    for (const abs of docCorpus()) {
      const src = read(abs)
      const isRef = abs === repo(REF)
      for (const m of src.matchAll(/\]\(([^)\s]*settings-reference\.md)?#([^)\s]+)\)/g)) {
        if (!m[1] && !isRef) continue // a same-page anchor in some other file
        if (!anchors.has(m[2])) {
          const line = src.slice(0, m.index).split('\n').length
          broken.push(`${rel(abs)}:${line} links to ${REF}#${m[2]}, which is not a section of it`)
        }
      }
    }
    expect(broken).toEqual([])
  })

  it('every "Settings ▸ …" link into the page lands on the place its words name', () => {
    // A link carries two claims of one place, its words and its anchor, and a regroup can break
    // either: the anchor test above holds the anchor to SOME heading, this holds it to the RIGHT
    // one. The words go through the registry's own resolver (what the app does with a pointer),
    // the anchor to the heading it opens; both must be on the same tab, and when both name a
    // section, the same section (or one nested in the other).
    const pages = [...docCorpus(), repo('README.md')]
    // Each anchor of the page, GitHub's way (a repeated heading gets -1, -2…), and the place its
    // heading is: a tab, a section of it, or a heading inside a section.
    const place = new Map<string, { tab: string; section?: string }>()
    const seen = new Map<string, number>()
    let tab = ''
    let section: string | undefined
    for (const h of headings(md)) {
      const base = slug(h.text)
      const n = seen.get(base) ?? 0
      seen.set(base, n + 1)
      const anchor = n ? `${base}-${n}` : base
      if (h.level === 2) {
        tab = SETTINGS_TABS_REGISTRY.find((t) => t.label === h.text)?.id ?? ''
        section = undefined
      } else if (h.level >= 3) {
        const own = SETTINGS_SECTIONS.find((s) => s.label === h.text && s.tab === tab)
        if (own && (h.level === 3 || own.parent)) section = own.id
        else if (h.level === 3) section = undefined
      }
      place.set(anchor, { tab, section })
    }
    const parentOf = (id?: string) => SETTINGS_SECTIONS.find((s) => s.id === id)?.parent
    const same = (a?: string, b?: string) => !a || !b || a === b || parentOf(a) === b || parentOf(b) === a
    /** What is wrong with one link, or null. A missing anchor is the test above's to report. */
    const check = (raw: string, anchor: string): string | null => {
      const words = raw.replace(/[*_`]/g, '').replace(/\s+/g, ' ')
      const target = resolveTarget(words)
      const at = place.get(anchor)
      if (!target) return `"${words}" names no place in Settings`
      if (!at || (at.tab === target.tab && same(at.section, target.section))) return null
      return `"${words}" lands on ${target.tab}${target.section ? ` ▸ ${target.section}` : ''}, its link #${anchor} opens ${at.tab}${at.section ? ` ▸ ${at.section}` : ''}`
    }
    // Controls: the check can fail, on the tab and on the section.
    expect(check('Settings ▸ JS8', 'rtty')).not.toBeNull()
    expect(check('Settings ▸ RTTY and PSK ▸ PSK', 'rtty')).not.toBeNull()
    expect(check('Settings ▸ RTTY and PSK ▸ PSK', 'psk')).toBeNull()
    expect(check('Settings ▸ Weak signal ▸ Q65', 'q65--eme--vhf-scatter')).toBeNull()
    const wrong: string[] = []
    let walked = 0
    for (const abs of pages) {
      const src = read(abs)
      const isRef = abs === repo(REF)
      for (const m of src.matchAll(/\[(Settings\s*▸[^\]]*)\]\(([^)\s]*settings-reference\.md)?#([^)\s]+)\)/g)) {
        if (!m[2] && !isRef) continue
        walked++
        const problem = check(m[1], m[3])
        if (problem) wrong.push(`${rel(abs)}:${src.slice(0, m.index).split('\n').length} ${problem}`)
      }
    }
    expect(walked, 'no "Settings ▸" link into the page was read — the scan matched nothing').toBeGreaterThan(40)
    expect(wrong, wrong.join('\n')).toEqual([])
  })

  it('every anchor the page had before the 2026-10 regroup still lands, or is knowingly gone', () => {
    // Outside links (a forum post, a bookmark) point at these, and no grep of this repository can
    // see them. A section anchor never encodes its tab, so moving a section keeps its anchor; only
    // a renamed tab loses one, and an old link then opens at the top of the page.
    const BEFORE = [
      'station', 'operator--radio', 'remote', 'remote-access', 'radio', 'setup-health', 'radios',
      'how-a-qsy-picks-a-radio', 'profiles', 'rig--cat', 'audio', 'receive-audio-on-this-computer',
      'scope-source', 'satellite-doppler', 'orbital-elements', 'rotator', 'amplifier',
      'transmit-limits--sharing', 'phone', 'phone-ssb--fm', 'cw', 'digital', 'digital-ft8ft4',
      'jt65--classic-eme', 'msk144--meteor-scatter', 'beacons--wspr--fst4w', 'fst4-qso--fst4w-beacon',
      'q65--eme--vhf-scatter', 'quick-reply-macros', 'rtty', 'psk', 'js8', 'sstv', 'aprs',
      'working-frequencies', 'spots--alerts', 'pounce--new-one-alert', 'alerts', 'logbook',
      'logbook-display', 'deleted-contacts', 'callbook-lookups', 'worked-before-b4--dupes',
      'lotw-users-list', 'callsign--state-database', 'country-file-dxcc', 'iota-island-list',
      'logging--connectors', 'connections', 'integrations--feeds', 'dxkeeper-dxlab-suite',
      'n3fjp-integration-club-master-log', 'n1mm-integration', 'confirmations', 'contesting', 'contest',
      'your-station-data', 'your-entry', 'super-check-partial-and-call-history', 'enter-sends-message',
      'field-day', 'whos-who-at-this-event', 'field-day-club-sync', 'appearance', 'workspace', 'theme',
      'colours', 'waterfall--scopes', 'map--globe', 'performance', 'conditions-on-a-tv', 'features',
      'app-updates', 'start-at-sign-in', 'this-computer', 'accessibility--eyes-free', 'config',
      'data--log-folder', 'backup--reset', 'related-guides',
    ]
    // The renamed tabs and section, and where their content went: Digital split into six tabs
    // (its old name lands on FT8 / FT4), and its FT8 and FT4 section lost the tab's name.
    // And the two Contesting sections whose headings changed: the first card, "Contest", is
    // "Event", and "Field Day Club Sync" is "Club Sync". Their ids did not change.
    // Then the pages were sorted by task (2026-12): five tabs took plainer names, Services and the
    // three sections that held several subjects were divided, and each old anchor is held to the
    // page or section that took the largest part of it.
    const GONE: Record<string, string> = {
      contest: 'event',
      'field-day-club-sync': 'club-sync',
      'logging--connectors': 'uploads-and-lookups',
      config: 'nexus-itself',
      digital: 'ft8-and-ft4',
      station: 'you',
      'spots--alerts': 'spots-and-alerts',
      contesting: 'contests',
      appearance: 'look',
      'transmit-limits--sharing': 'what-stops-a-transmission',
      'integrations--feeds': 'where-spots-come-from-and-who-hears-you',
      'accessibility--eyes-free': 'screen-reader',
      'digital-ft8ft4': 'ft8-and-ft4',
      colours: 'colors', // the same section, in American spelling
    }
    const anchors = new Set(headings(md).map((h) => slug(h.text)))
    const lost = BEFORE.filter((a) => !anchors.has(a) && !(a in GONE))
    expect(lost, `old anchors that no longer land: ${lost.join(', ')}`).toEqual([])
    for (const [old, now] of Object.entries(GONE)) {
      // Keeps the list honest: a name back on the page is not gone, and the successor exists.
      expect(anchors.has(old), `#${old} is on the page again`).toBe(false)
      expect(anchors.has(now), `#${now}`).toBe(true)
    }
  })
})

// ---------------------------------------------------------------------------
// 4. Needed priority tiers — NEED_TIER vs the published priority table.
// ---------------------------------------------------------------------------

describe('needed-dx.md matches NEED_TIER', () => {
  const DOC = 'docs/guide/needed-dx.md'
  const md = read(repo(DOC))
  const TIER = parseObjectLiteral(declValue(read(uiSrc('features/needs.ts')), 'NEED_TIER'))

  const table = tables(md, DOC).find(
    (t) => /need tag/i.test(t.headers[0] ?? '') && /priority/i.test(t.headers[1] ?? ''),
  )

  it('publishes a priority table', () => {
    expect(table, `${DOC} has no "Need tag | Priority" table to check against NEED_TIER`).toBeTruthy()
  })

  it('publishes every tag NEED_TIER declares, and no other', () => {
    const doc = table!.rows.map((r) => firstCode(r.cells[0])).filter((t): t is string => !!t)
    expect(
      [...doc].sort(),
      `${DOC} publishes [${doc.join(', ')}], needs.ts NEED_TIER declares [${Object.keys(TIER).join(', ')}]`,
    ).toEqual(Object.keys(TIER).sort())
  })

  it('publishes the same number for every tag', () => {
    const bad = table!.rows.flatMap((r) => {
      const tag = firstCode(r.cells[0])
      if (!tag || !(tag in TIER)) return []
      const published = r.cells[1].replace(/[`*]/g, '').trim()
      return published === TIER[tag]
        ? []
        : [`${DOC}:${r.line} ${tag} says ${published}, needs.ts NEED_TIER says ${TIER[tag]}`]
    })
    expect(bad).toEqual([])
  })

  it('the stated tag count matches NEED_TIER', () => {
    // "Eleven need tags are recognized" is a number in prose, so it is parseable and it
    // drifts the instant a tag is added. Checked only when the sentence is there.
    const words = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten',
      'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen', 'twenty']
    const m = /(\w+)\s+need tags are recognized/i.exec(md)
    if (!m) return
    const stated = words.indexOf(m[1].toLowerCase())
    expect(
      stated,
      `${DOC} says "${m[1]} need tags are recognized", needs.ts NEED_TIER declares ${Object.keys(TIER).length}`,
    ).toBe(Object.keys(TIER).length)
  })
})

// ---------------------------------------------------------------------------
// 5. Rig & CAT scope — the fields the panel keeps once for the whole station vs the
//    manual's Rig & CAT intro and the banner over the radio cards.
// ---------------------------------------------------------------------------

describe('the Rig & CAT intro and the radio-cards banner name the station-wide controls', () => {
  // The intro said "Every control here is per radio", and the banner said that editing
  // another radio configures it WITHOUT changing the one you are operating, while seven of
  // the section's controls wrote fields the station keeps ONCE. Changing radio 2's serial
  // handshake changed radio 1's. So neither list is typed here: the CODE side is every field
  // the rig-control fieldset writes minus the fields `radioPatch` and `OWN_FIELDS` carry per radio (Save
  // sends exactly those to the edited card), and the DOC side is the control labels the
  // intro bolds and the banner quotes.
  const REF = 'docs/guide/settings-reference.md'
  const panel = read(uiSrc('components/SettingsPanel.tsx'))

  const fn = panel.indexOf('export function radioPatch(')
  const perRadio = new Set(
    [...balancedSpan(panel, panel.indexOf('{', panel.indexOf('return {', fn))).matchAll(/^\s{4}(\w+):/gm)].map(
      (m) => m[1],
    ),
  )
  // …and the radio's own lines, split, scope source and monitor, sent to the edited card where changed.
  const ownAt = panel.indexOf('const OWN_FIELDS = [')
  for (const m of panel.slice(ownAt, panel.indexOf('] as const', ownAt)).matchAll(/'(\w+)'/g)) perRadio.add(m[1])

  /** One section's source, up to the next section. */
  const sourceOf = (id: string): string => {
    const start = panel.indexOf(`<SettingsSection id="${id}"`)
    const next = /<SettingsSection id="/g
    next.lastIndex = start + 1
    return panel.slice(start, next.exec(panel)?.index ?? panel.length)
  }
  // Rig & CAT and, further down the Radio page, the rest of it with the Advanced group.
  const section = sourceOf('rig-control') + sourceOf('rig-more')

  interface RigCatControl {
    field: string
    label: string
    stationWide: boolean
    at: number
  }

  /** Every field the section writes, labelled by the nearest `settings.rigControl.*.label` before the writer. */
  function controlsIn(src: string): RigCatControl[] {
    const writes = [
      ...[...src.matchAll(/\bupdate(?:Bool|Num)?\(\s*'(\w+)'/g)].map((m) => ({ field: m[1], at: m.index ?? 0 })),
      // A field written through a setter of its own (`setSplitMode`) counts when the section
      // reads it back as `form.<field>`; React state setters (`setCatResult`) never are.
      ...[...src.matchAll(/\bset([A-Z]\w*)\(/g)]
        .map((m) => ({ field: m[1][0].toLowerCase() + m[1].slice(1), at: m.index ?? 0 }))
        .filter((w) => new RegExp(`\\bform\\.${w.field}\\b`).test(src)),
    ]
    const labels = [...src.matchAll(/t\('(settings\.rigControl\.[\w.]+?\.label)'\)/g)]
    return writes.map((w) => {
      const key = labels.filter((l) => (l.index ?? 0) < w.at).pop()?.[1]
      const text = key ? EN[key as MessageKey] : undefined
      return {
        field: w.field,
        // A plural entry is an object, never a control's label.
        label: typeof text === 'string' ? text : '(no label)',
        stationWide: !perRadio.has(w.field),
        at: w.at,
      }
    })
  }
  const controls = controlsIn(section)

  /** The names a text gives, whitespace folded because the manual hard-wraps inside a bold span. */
  const named = (text: string, re: RegExp) => new Set([...text.matchAll(re)].map((m) => m[1].replace(/\s+/g, ' ')))

  /** Station-wide controls the text leaves out, and per-radio controls it lists as station-wide. */
  function scopeErrors(names: Set<string>, where: string): string[] {
    const missing = controls
      .filter((c) => c.stationWide && !names.has(c.label))
      .map((c) => `${where} does not name "${c.label}", whose field ${c.field} is station-wide (radioPatch does not carry it)`)
    const wrong = controls
      .filter((c) => !c.stationWide && names.has(c.label))
      .map((c) => `${where} names "${c.label}" as station-wide, but radioPatch carries its field ${c.field} per radio`)
    return [...new Set([...missing, ...wrong])]
  }

  it('control: reads the section through its Advanced group, and a list that drops one is reported', () => {
    const advanced = section.indexOf('id="rig-advanced"')
    expect(advanced, 'the two sections contain the Advanced group').toBeGreaterThan(0)
    expect(controls.some((c) => c.at > advanced), 'a writer is found inside Advanced').toBe(true)
    expect(controls.filter((c) => !c.stationWide).length, 'per-radio writers found').toBeGreaterThan(10)
    const stationWide = controls.filter((c) => c.stationWide)
    expect(stationWide.length, 'station-wide writers found').toBeGreaterThan(0)
    const planted = new Set(stationWide.slice(1).map((c) => c.label))
    expect(scopeErrors(planted, 'planted')).toEqual([expect.stringContaining(`"${stationWide[0].label}"`)])
  })

  it('the manual intro names every station-wide control, and no per-radio one', () => {
    const md = read(repo(REF))
    const at = md.indexOf('\n### Rig & CAT\n')
    const intro = md.slice(at, md.indexOf('\n- **', at))
    const errors = scopeErrors(named(intro, /\*\*([^*]+)\*\*/g), `${REF} Rig & CAT intro`)
    expect(errors, errors.join('\n')).toEqual([])
  })

  it('the banner over the radio cards names the same controls', () => {
    const errors = scopeErrors(named(EN['settings.radios.hint.multi'], /“([^”]+)”/g), "en.ts 'settings.radios.hint.multi'")
    expect(errors, errors.join('\n')).toEqual([])
  })
})

// ---------------------------------------------------------------------------
// WHAT THESE GUARDS DO NOT CATCH — written down rather than chased with more
// guards, because overstating a guard's reach is how the next gap hides.
//
// - PROSE is unguarded. "F3 sends the report and F4 ends the contact" sits two lines under
//   the CW table and is checked by nobody; only table CELLS are compared. Same for every
//   "what it does for the operator" sentence under a settings field.
// - SCREENSHOTS, and the `<!-- TODO: capture screenshot -->` markers standing in for them.
// - The settings reference is checked at `##` (tab) level ONLY. Its ~90 `###` field blocks
//   are never compared against the panel's actual inputs, so a renamed, moved or deleted
//   setting is invisible here. That is the largest remaining gap on that page.
// - The mode guard reads a FIXED VOCABULARY of denial phrasings (see COPULAR/VERBAL).
//   "WSPR is on the roadmap", "no WSPR yet", or a mode simply MISSING from a support
//   matrix all pass. It also skips denials attributed to another surface ("the tooltip
//   says …"), which is how a doc honestly reports a stale in-app string.
// - It reads only Markdown under docs/. In-app strings are not checked against anything —
//   SettingsPanel.tsx's JT65 hint claiming Nexus "does not transmit it" is exactly this
//   class of contradiction and no guard in this repo sees it. The one exception is the
//   English radio-cards banner in section 5; its German, Spanish, French and Japanese
//   copies are not compared.
// - Section 5 sees a Rig & CAT control only through an `update*('<field>'` call or a
//   `set<Field>(` setter whose field the section reads back, and labels it by the nearest
//   `settings.rigControl.*.label` before the writer. A control written any other way
//   (Rig Model's picker, the Detect flow's fills) is outside it, and so is any scope claim
//   about the other sections of the Radio tab.
// - Column-3 macro text is compared only where the column is headed "Content".
//   docs/guide/cw.md heads its column "Sends" and glosses the macro in prose, so its
//   labels are guarded and its bodies are not.
// - Nothing here reaches the Rust side. NEED_TIER mirrors NeedTag::tier() in
//   crates/propagation/src/needalert.rs; that mirror is a Rust concern, guarded there.
// - Release notes are excluded from the mode guard by design (a point-in-time record:
//   "WSPR is not implemented" was true in 0.14.0).
// - A doc that STOPS publishing a table drops silently out of the per-table guards. Only
//   the CW macro tables, the settings tab list and the Needed priority table assert that
//   they found something to check.
// ---------------------------------------------------------------------------
