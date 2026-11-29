#!/usr/bin/env node
// Converts every literal colour outside a token block in the UI's stylesheets to a RAW token, and
// (re)writes the generated `:root` block that declares those tokens. Re-run after every forward
// merge from main: a literal that main added is converted the same day, and a second run changes
// nothing.
//
//   node scripts/tokenize-colours.mjs           convert in place, then print what it did
//   node scripts/tokenize-colours.mjs --check   change nothing; exit 1 if a run would change a file
//
// The rules (what a literal is, what a token block is, how a raw token is named) live in
// ui/src/tokens/colourLiterals.mjs, which the "no literal colour" test shares. The converter
// touches only the characters of each literal and the generated block between its two fence
// comments: it never reformats, reorders or re-indents anything else. A literal it cannot read
// exactly (a colour function it does not parse, a named colour missing from its table) stops the
// run with its line, and nothing is written.
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { RAW_BEGIN, RAW_END, SCOPED_ROOTS, findLiterals, isStandalone, rawTokenOf, rawValueOf, remedyFor, sheetsUnder } from '../ui/src/tokens/colourLiterals.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
/** The sheet that declares the raw tokens; every app sheet loads after it (main.tsx, lan/main.tsx). */
const HOME = join(ROOT, 'ui/src/styles.css')
/** The sheets: every stylesheet under ui/src, the same set the "no literal colour" test scans. A sheet
 *  the app loads beside styles.css is converted (its raw tokens are declared in styles.css's block). A
 *  sheet the hosted Remote pages load WITHOUT styles.css is never converted, because a raw token would
 *  not exist there: a literal in one stops the run with the remedy, like a colour this cannot read. */
const SRC = join(ROOT, 'ui/src')
const ALL = sheetsUnder(SRC)
const SHEETS = ALL.filter((rel) => !isStandalone(rel)).map((rel) => join(SRC, rel))
/** Where the generated block goes the first time: directly after the sheet's first `:root` rule. */
const FIRST_ROOT = /^:root \{\n[\s\S]*?\n\}\n/m

const check = process.argv.includes('--check')

const BLOCK_HEAD = `${RAW_BEGIN}
   Every colour a component rule paints that is not yet a palette, signal or finish token, named after
   its own value: \`--raw-7dd3fc\` is #7dd3fc, \`--raw-000000-a45\` is rgba(0, 0, 0, 0.45). They exist so
   no component rule holds a literal colour (tokens/no-literal-colours.test.ts) and every colour the
   sheet paints is listed in one place. A raw token is a stop on the way: the redesign re-points each
   use at its meaning (a signal, the palette, the finish) and the raw token goes when nothing uses it.
   The block is rebuilt from the --raw-* names the sheets use, so it never holds an unused one. */
`

function rawBlock(names) {
  const body = [...names].sort().map((n) => `  ${n}: ${rawValueOf(n)};`).join('\n')
  return `${BLOCK_HEAD}:root {\n${body}\n}\n${RAW_END}\n`
}

const texts = new Map(SHEETS.map((f) => [f, readFileSync(f, 'utf8')]))
const problems = []
const converted = []

for (const rel of ALL.filter(isStandalone)) {
  for (const lit of findLiterals(readFileSync(join(SRC, rel), 'utf8'), { scopedRoots: SCOPED_ROOTS[rel] ?? [] }))
    problems.push(`ui/src/${rel}:${lit.line}  ${lit.selector} { ${lit.prop} }  "${lit.text}": ${remedyFor(rel)}`)
}

for (const [file, css] of texts) {
  let out = ''
  let at = 0
  const rel = relative(SRC, file).replace(/\\/g, '/')
  for (const lit of findLiterals(css, { scopedRoots: SCOPED_ROOTS[rel] ?? [] })) {
    const name = rawTokenOf(lit.text)
    if (!name) {
      problems.push(`${relative(ROOT, file)}:${lit.line}  ${lit.selector} { ${lit.prop} }  "${lit.text}" is not a colour this script can read exactly`)
      continue
    }
    out += css.slice(at, lit.start) + `var(${name})`
    at = lit.end
    converted.push(`${relative(ROOT, file)}:${lit.line}  ${lit.text} → ${name}`)
  }
  texts.set(file, out + css.slice(at))
}

if (problems.length) {
  console.error(problems.join('\n'))
  console.error(`\n${problems.length} literal(s) could not be converted; nothing was written.`)
  process.exit(2)
}

// The generated block: every --raw-* the sheets reference, declared once in the home sheet.
const used = new Set()
for (const css of texts.values()) for (const m of css.matchAll(/var\(\s*(--raw-[0-9a-f]{6}(?:-a\d+)?)\b/g)) used.add(m[1])
let home = texts.get(HOME)
const begin = home.indexOf(RAW_BEGIN)
if (begin >= 0) {
  const end = home.indexOf(RAW_END, begin)
  if (end < 0) throw new Error('the raw colour block has a head and no end fence')
  home = home.slice(0, begin) + rawBlock(used) + home.slice(end + RAW_END.length + 1)
} else if (used.size) {
  const m = FIRST_ROOT.exec(home)
  if (!m) throw new Error('no :root rule to put the raw colour block after')
  const at = m.index + m[0].length
  home = home.slice(0, at) + '\n' + rawBlock(used) + home.slice(at)
}
texts.set(HOME, home)

const changed = SHEETS.filter((f) => texts.get(f) !== readFileSync(f, 'utf8'))
if (check) {
  if (changed.length) {
    console.error(`would change: ${changed.map((f) => relative(ROOT, f)).join(', ')} (${converted.length} literal(s))`)
    console.error(converted.join('\n'))
    process.exit(1)
  }
  console.log('no literal colours to convert')
  process.exit(0)
}
for (const f of changed) writeFileSync(f, texts.get(f))
console.log(converted.join('\n'))
console.log(`${converted.length} literal(s) converted; ${used.size} raw token(s) declared; changed: ${changed.map((f) => relative(ROOT, f)).join(', ') || 'nothing'}`)
