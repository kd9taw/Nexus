#!/usr/bin/env node
// Gives every selected control ONE look, the finish's selection treatment, and (re)writes the block
// that declares it. Re-run after every forward merge from main: a second run changes nothing.
//
//   node scripts/selection-finish.mjs           convert in place, then print what it did
//   node scripts/selection-finish.mjs --check   change nothing; exit 1 if a run would change the sheet
//
// THE TREATMENT. A selected, active or pressed control (a tier pill, a mode pill, a toggle, a segment
// of a segmented control, a filter chip) is a step-lighter fill, full-strength ink and a thin accent
// underline: `--sel-bg`, `--sel-ink`, `--sel-border`, `--sel-mark` (ui/src/tokens/finish.ts
// SELECTION_TOKENS). It is never a solid block of the accent: the accent marks the selection, it does
// not fill it. The four tokens are declared once, in the block this script writes, from the theme's
// finish (`--pill-sel-*`) where a theme declares one and from the palette's own surfaces where it does
// not, so every palette has the treatment and a theme may still tune it.
//
// GEOMETRY NEVER MOVES. The script rewrites the VALUE of a background, a colour and a border colour
// that the selected rule already declares, and adds a box-shadow (the underline is an inset shadow,
// never a border). It adds no border, no padding and no weight, so no box changes size.
//
// WHAT IT NEVER TOUCHES. A transmit or stop control's state colours are signals, not selection: TX
// On/Off, Tune, Stop TX, PTT, Abort, and Call CQ while a CQ run is in progress (which stays the TX
// red; only its sibling S&P, a receive-side choice, takes the treatment). A pane's one primary action
// (Log QSO, Send) stays the solid accent button. Neither is in the list (ui/src/tokens/selection.mjs,
// which the guard shares), and the list is the whole of what the script edits.
//
// Like scripts/tokenize-colours.mjs it touches only the characters it replaces and its own fenced
// block: it never reformats, reorders or re-indents the sheet. A listed rule it cannot find stops the
// run and nothing is written (main renamed or removed it: fix the list).
import { createRequire } from 'node:module'
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { RAW_END } from '../ui/src/tokens/colourLiterals.mjs'
import { SELECTED_RULES as RULES, SELECTION_BEGIN as BEGIN, SELECTION_BLOCK as BLOCK, SELECTION_END as END, SELECTION_PAINT as WANT } from '../ui/src/tokens/selection.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const SHEET = join(ROOT, 'ui/src/styles.css')
const postcss = createRequire(join(ROOT, 'ui/package.json'))('postcss')
const check = process.argv.includes('--check')

const norm = (s) => s.replace(/\s+/g, ' ').trim()

const before = readFileSync(SHEET, 'utf8')
const problems = []
const done = []

// 1. The block: rebuilt in place, or placed directly after the generated raw-colour block.
let css = before
const at = css.indexOf(BEGIN)
if (at >= 0) {
  const end = css.indexOf(END, at)
  if (end < 0) problems.push('the selection block has no end fence')
  else css = css.slice(0, at) + BLOCK + css.slice(end + END.length + 1)
} else {
  const raw = css.indexOf(RAW_END)
  if (raw < 0) problems.push('the raw-colour block (the anchor for the selection block) is missing')
  else {
    const after = css.indexOf('\n', raw) + 1
    css = css.slice(0, after) + BLOCK + css.slice(after)
  }
}

// 2. The rules: character edits, applied from the end of the sheet backwards so offsets hold.
const edits = []
const root = postcss.parse(css)
for (const want of RULES) {
  const found = []
  root.walkRules((r) => {
    const s = norm(r.selector)
    if (r.parent.type === 'root' && (s === want.sel || s === want.as)) found.push(r)
  })
  if (found.length !== 1) {
    problems.push(`${want.sel}: ${found.length} top-level rules (expected exactly 1)`)
    continue
  }
  const rule = found[0]
  if (want.as && norm(rule.selector) !== want.as) {
    const from = rule.source.start.offset
    edits.push({ from, to: from + rule.selector.length, text: want.as, what: `${want.sel} → ${want.as}` })
  }
  const decls = rule.nodes.filter((n) => n.type === 'decl')
  let paints = false
  for (const d of decls) {
    const to = WANT[d.prop]
    if (!to) continue
    if (d.prop.startsWith('background')) paints = true
    if (d.value === to) continue
    const from = d.source.start.offset
    const m = /^([\w-]+\s*:\s*)/.exec(css.slice(from))
    if (!m || css.slice(from + m[0].length, from + m[0].length + d.value.length) !== d.value) {
      problems.push(`${want.sel} { ${d.prop} }: cannot place the value exactly`)
      continue
    }
    edits.push({ from: from + m[0].length, to: from + m[0].length + d.value.length, text: to, what: `${want.sel} { ${d.prop}: ${d.value} → ${to} }` })
  }
  // The underline: only on a rule that paints the fill (a border-only override gets none).
  if (paints && !decls.some((d) => d.prop === 'box-shadow')) {
    const last = decls[decls.length - 1]
    const semi = css.indexOf(';', last.source.start.offset)
    const indent = last.raws.before.replace(/^[\s\S]*\n/, '')
    if (semi < 0 || semi > rule.source.end.offset) problems.push(`${want.sel}: its last declaration has no semicolon`)
    else edits.push({ from: semi + 1, to: semi + 1, text: `\n${indent}box-shadow: ${WANT['box-shadow']};`, what: `${want.sel} { + box-shadow: ${WANT['box-shadow']} }` })
  }
}

if (problems.length) {
  console.error('selection-finish: nothing written.\n  ' + problems.join('\n  '))
  process.exit(2)
}
for (const e of edits.sort((a, b) => b.from - a.from)) {
  css = css.slice(0, e.from) + e.text + css.slice(e.to)
  done.push(e.what)
}

if (css === before) {
  console.log('selection-finish: nothing to do.')
} else if (check) {
  console.error(`selection-finish --check: a run would change ui/src/styles.css (${done.length} edits${at < 0 ? ', and the block' : ''}).`)
  process.exit(1)
} else {
  writeFileSync(SHEET, css)
  for (const w of done.reverse()) console.log('  ' + w)
  console.log(`selection-finish: ${done.length} edits written to ui/src/styles.css.`)
}
