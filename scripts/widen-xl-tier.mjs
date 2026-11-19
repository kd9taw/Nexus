#!/usr/bin/env node
// Gives every `[data-viewport='xl']` rule its xxl and xxxl twins.
//
// The size classes grew two ultra-wide tiers above xl (ui/src/useViewport.ts). A rule written for xl
// means "this wide or wider" in every sheet that has one, and an attribute selector matches one value,
// so each such selector needs the same selector for xxl and for xxxl beside it, in the same rule (same
// specificity, same place in the cascade). This script writes them, as plain selectors in the rule's
// own list, so every tool that reads the sheets (the cascade tests' parser among them) needs nothing new.
//
// RE-RUNNABLE: a selector that already has its twins is left alone, so running it twice changes nothing.
// Run it after a merge that brings a new xl rule: `node scripts/widen-xl-tier.mjs` (from the repo root);
// `--check` changes nothing and exits 1 if a twin is missing (ui/src/responsive-vocab.test.ts runs that).
//
// It edits lines in place and adds lines; it never reorders, reformats or removes anything.
import { readFileSync, writeFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
export const SHEETS = ['ui/src/styles.css', 'ui/src/cockpit-panes.css', 'ui/src/shell/shell.css']
const XL = "[data-viewport='xl']"
const WIDER = ['xxl', 'xxxl']

/** `css` with the twins added, and how many selectors gained them. */
export function widen(css) {
  const lines = css.split('\n')
  const out = []
  let added = 0
  let inComment = false
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const wasInComment = inComment
    // A comment that opens and does not close on this line carries on; one that closes ends it.
    const open = line.lastIndexOf('/*')
    const close = line.lastIndexOf('*/')
    if (open > close) inComment = true
    else if (close >= 0) inComment = false
    const m = /^(\s*)(\S.*?)(\s*[,{])\s*$/.exec(line)
    // A selector line: outside a comment, holding the xl selector, ending its selector (`,`) or the list (`{`).
    if (wasInComment || !m || !line.includes(XL) || line.trimStart().startsWith('/*')) {
      out.push(line)
      continue
    }
    const [, indent, selector, tail] = m
    const twins = WIDER.map((t) => selector.split(XL).join(`[data-viewport='${t}']`))
    // Already widened: the twins are the next selectors of this list (or the previous, for a rule
    // whose xl line this script moved up when it added them).
    const next = [lines[i + 1], lines[i + 2]].map((l) => (l ?? '').trim().replace(/\s*[,{]$/, ''))
    if (twins.every((t, k) => next[k] === t)) {
      out.push(line)
      continue
    }
    out.push(`${indent}${selector},`)
    twins.forEach((t, k) => out.push(`${indent}${t}${k === twins.length - 1 ? tail : ','}`))
    added++
  }
  return { css: out.join('\n'), added }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const check = process.argv.includes('--check')
  let missing = 0
  for (const rel of SHEETS) {
    let css
    try {
      css = readFileSync(join(ROOT, rel), 'utf8')
    } catch {
      continue
    }
    const r = widen(css)
    missing += r.added
    if (r.added > 0 && !check) writeFileSync(join(ROOT, rel), r.css)
    if (r.added > 0) console.log(`${rel}: ${r.added} xl selector(s) ${check ? 'lack' : 'given'} their xxl and xxxl twins`)
  }
  if (check && missing > 0) process.exit(1)
}
