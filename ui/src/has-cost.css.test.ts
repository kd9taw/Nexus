// Refused: a `:has()` whose argument holds an `:is()`, `:not()` or `:where()` with a combinator inside, as in
// `main:has(.pane:not([hidden] *))`. For one, WebKit (the Linux window) checks the whole document again each time
// any element is added, moved, removed, hidden or shown; it froze 1.26.2 (#670). Instead keep combinators out of the
// inner brackets, or have the component work it out and mark the element, as OsnCredit does (OsnScoreChip.tsx).
import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
// Both parsers are already here: postcss (Vite's) reads the sheets, css-tree (jsdom's) the selectors.
import postcss, { type Rule } from 'postcss'
// @ts-expect-error css-tree ships no types
import { parse, walk } from 'css-tree'

type Node = { type: string; name: string }

/** A selector of a rule with each `&` written out as what it stands for: an `:is()` of the rule it is nested in. */
function resolved(rule: Rule, selector: string): string {
  let up = rule.parent
  while (up && up.type !== 'rule') up = up.parent as typeof up
  const outer = up as Rule | undefined
  return outer ? selector.replace(/&/g, () => `:is(${resolved(outer, outer.selector)})`) : selector
}

/** Every `:has()` in a stylesheet, nested rules included, and the costly ones as `file:line selector` (its rule's line). */
function scan(file: string, css: string) {
  const costly: string[] = []
  let has = 0
  const check = (rule: Rule, selector: string) => {
    const where = `${file}:${rule.source!.start!.line} ${selector}`
    const onParseError = (e: Error) => {
      throw new Error(`${where}: ${e.message}`)
    }
    let bad = false
    walk(parse(resolved(rule, selector), { context: 'selector', onParseError }), (outer: Node) => {
      if (outer.type !== 'PseudoClassSelector' || outer.name.toLowerCase() !== 'has') return
      has++
      walk(outer, (inner: Node) => {
        if (inner.type !== 'PseudoClassSelector' || !/^(is|not|where)$/i.test(inner.name)) return
        walk(inner, (n: Node) => {
          if (n.type === 'Combinator') bad = true
        })
      })
    })
    if (bad) costly.push(where)
  }
  postcss.parse(css).walkRules((rule) => {
    for (const selector of rule.selectors) if (/:has\(/i.test(selector)) check(rule, selector)
  })
  return { has, costly }
}

describe('no :has() that makes WebKit check the whole document again', () => {
  it('no stylesheet has one', () => {
    const src = fileURLToPath(new URL('.', import.meta.url))
    const files = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.css'))
    const sheets = files.map((f) => scan(f, readFileSync(src + f, 'utf8')))
    expect(files).toContain('styles.css')
    expect(files, 'the stylesheets in subfolders are read too').toContain('components/sections.css')
    expect(sheets.reduce((n, s) => n + s.has, 0), ':has() found in the stylesheets').toBeGreaterThan(0)
    const remedy =
      'freezes the Linux window (#670): keep spaces, >, + and ~ out of the :is()/:not()/:where() inside the :has(), ' +
      'or have the component mark the element, as OsnCredit does (OsnScoreChip.tsx)'
    expect(sheets.flatMap((s) => s.costly), remedy).toEqual([])
  })

  it.each([
    'main:has(.roster > .credit:not([hidden] *)) .credit',
    'main:has(:is(.a > .b, .c))',
    'main:has(.x :where(.a + .b))',
    'main:HAS(.x:not(:is(.a .b)))',
  ])('it refuses %s, nested or not', (sel) => {
    expect(scan('a.css', `.a {}\n${sel} {}`).costly).toEqual([`a.css:2 ${sel}`])
    expect(scan('a.css', `.a {\n@media print {\n${sel} {} } }`).costly).toEqual([`a.css:3 ${sel}`])
  })

  it('it reads & as the rule it is nested in', () => {
    expect(scan('a.css', '.a .b { main:has(&) {} }').costly).toEqual(['a.css:1 main:has(&)'])
    expect(scan('a.css', '.a { main:has(> &) {} }').costly).toEqual([])
  })

  it.each([
    'main:has(> .a .b:not([hidden]))',
    'main:has(:not(:nth-child(2n + 1), [title="a > b"]))',
    'main:not(:has(.a .b)) .c',
    'main:has(.a /* :not(.b .c) */ .d)',
  ])('it allows %s', (sel) => {
    expect(scan('a.css', `${sel} {}`)).toEqual({ has: 1, costly: [] })
  })
})
