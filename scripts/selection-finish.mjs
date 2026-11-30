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
// THE CALM CONTROLS. The accent means "this is selected" (and marks the keyboard focus), so it is not
// spent on decoration: an idle button's outline is the plain line (`--ctl-border`), a hover is a
// step-lighter surface (`--ctl-hover-bg`), a plain count is a quiet tag (`--count-bg`, `--count-ink`),
// and the row a menu stands on is that surface with the focus ring drawn inside it (`--ctl-ring`).
// tokens/finish.ts CALM_TOKENS; the same block declares them. A colour that MEANS something (a signal:
// transmit, receive, caution, a need, an alert) is not decoration and is not in the list.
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
import { CALM_RULES as CALM, SELECTED_RULES as RULES, SELECTION_BEGIN as BEGIN, SELECTION_BLOCK as BLOCK, SELECTION_END as END, SELECTION_PAINT as WANT, SPLIT_RULES as SPLITS } from '../ui/src/tokens/selection.mjs'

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

// 2. The splits: a rule that paints a hover and a selected state alike becomes two rules, so the
//    selected one can take the treatment and the hover keeps its own. Text edits, then a re-parse.
for (const sp of SPLITS) {
  const rules = []
  postcss.parse(css).walkRules((r) => {
    if (r.parent.type === 'root') rules.push(r)
  })
  const has = (sel) => rules.filter((r) => norm(r.selector) === sel)
  const joined = has(sp.from)
  if (joined.length === 0 && has(sp.keep).length === 1 && has(sp.lift).length === 1) continue
  if (joined.length !== 1) {
    problems.push(`${sp.from}: ${joined.length} top-level rules to split (expected exactly 1)`)
    continue
  }
  const rule = joined[0]
  const from = rule.source.start.offset
  const to = css.indexOf('}', from) + 1
  const text = css.slice(from, to)
  if (!text.startsWith(rule.selector) || !text.endsWith('}')) {
    problems.push(`${sp.from}: cannot place the rule exactly`)
    continue
  }
  const body = text.slice(rule.selector.length)
  css = css.slice(0, from) + sp.keep + body + '\n' + sp.lift + body + css.slice(to)
  done.push(`${sp.from} → ${sp.keep} and ${sp.lift}`)
}

// 3. The rules: character edits, applied from the end of the sheet backwards so offsets hold.
const edits = []
const root = postcss.parse(css)
/** The value of `d` as it stands in the sheet: [start, end) of its characters, or null. */
function valueSpan(d) {
  const from = d.source.start.offset
  const m = /^([\w-]+\s*:\s*)/.exec(css.slice(from))
  if (!m || css.slice(from + m[0].length, from + m[0].length + d.value.length) !== d.value) return null
  return [from + m[0].length, from + m[0].length + d.value.length]
}
for (const want of [...RULES, ...CALM]) {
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
  const calm = want.swap || want.set || want.add
  // What each declaration becomes (whole value), and what the rule gains.
  const set = { ...(calm ? {} : WANT), ...(want.set ?? {}) }
  const add = { ...(want.add ?? {}) }
  if (!calm) {
    const paints = decls.some((d) => d.prop.startsWith('background'))
    if (want.fill && !paints) add.background = WANT.background
    if (want.fill && !decls.some((d) => d.prop === 'color')) add.color = WANT.color
    // The underline: only on a rule that paints the fill (a border-only override gets none).
    if ((paints || want.fill) && want.mark !== false) add['box-shadow'] = WANT['box-shadow']
    else delete set['box-shadow']
  }
  for (const d of decls) {
    if (want.only && !want.only.includes(d.prop)) continue
    let to = set[d.prop]
    const sw = want.swap?.[d.prop]
    if (sw) {
      if (d.value.includes(sw[0])) to = d.value.split(sw[0]).join(sw[1])
      else if (d.value.includes(sw[1])) continue
      else {
        problems.push(`${want.sel} { ${d.prop}: ${d.value} }: neither "${sw[0]}" nor "${sw[1]}" is in it`)
        continue
      }
    }
    if (to === undefined || d.value === to) continue
    const span = valueSpan(d)
    if (!span) {
      problems.push(`${want.sel} { ${d.prop} }: cannot place the value exactly`)
      continue
    }
    edits.push({ from: span[0], to: span[1], text: to, what: `${want.sel} { ${d.prop}: ${d.value} → ${to} }` })
  }
  for (const prop of Object.keys(want.swap ?? {})) {
    if (!decls.some((d) => d.prop === prop)) problems.push(`${want.sel}: no ${prop} declaration to change`)
  }
  const gains = Object.entries(add).filter(([prop]) => !decls.some((d) => d.prop === prop))
  if (gains.length) {
    const last = decls[decls.length - 1]
    const semi = css.indexOf(';', last.source.start.offset)
    const indent = last.raws.before.replace(/^[\s\S]*\n/, '')
    if (semi < 0 || semi > rule.source.end.offset) problems.push(`${want.sel}: its last declaration has no semicolon`)
    else edits.push({ from: semi + 1, to: semi + 1, text: gains.map(([prop, v]) => `\n${indent}${prop}: ${v};`).join(''), what: `${want.sel} { + ${gains.map(([prop, v]) => `${prop}: ${v}`).join('; ')} }` })
  }
}

if (problems.length) {
  console.error('selection-finish: nothing written.\n  ' + problems.join('\n  '))
  process.exit(2)
}
const applied = []
for (const e of edits.sort((a, b) => b.from - a.from)) {
  css = css.slice(0, e.from) + e.text + css.slice(e.to)
  applied.push(e.what)
}
done.push(...applied.reverse())

if (css === before) {
  console.log('selection-finish: nothing to do.')
} else if (check) {
  console.error(`selection-finish --check: a run would change ui/src/styles.css (${done.length} rule edits; the block is rewritten too if it differs).`)
  process.exit(1)
} else {
  writeFileSync(SHEET, css)
  for (const w of done) console.log('  ' + w)
  console.log(`selection-finish: ui/src/styles.css written (${done.length} rule edits; the block rewritten if it differed).`)
}
