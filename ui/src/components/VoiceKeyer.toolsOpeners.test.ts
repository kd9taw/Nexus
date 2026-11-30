// WHAT OPENS A VOICE KEYER SLOT'S TOOLS IN THE PHONE DOCK: a click on its ⋯, Enter on it, or a recording (the `open`
// class, `.vk-slot.rec`), and nothing else. A state the operator never asked for (a hover, a focus) that showed the
// box was how the tools came to stand open over a Play three times (radioScreen.css). This reads every rule of the
// sheets the app loads that draws the box (`.vk-tools-pop` shown: any display but none or contents), each with its
// whole selector list, and holds that none of them depends on :hover or a :focus state. jsdom has no pseudo-class
// states, so the behaviour is also measured in real Chrome (`scripts/browser-probe --desktop radioframe`, (g) and (j)).
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { parseRules } from '../cssCascade'

const blank = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
const read = (rel: string) => blank(readFileSync(new URL(rel, import.meta.url), 'utf8'))
const RULES = parseRules([read('./radioScreen.css'), read('../styles.css'), read('../cockpit-panes.css')].join('\n'))

/** Each rule as written: parseRules splits a selector list at its commas (inside :is() too) and gives every part the
 *  same declarations, so the parts that share them are one rule again. */
function rulesAsWritten() {
  const by = new Map<unknown, { selector: string; decls: (typeof RULES)[number]['decls'] }>()
  for (const r of RULES) {
    const w = by.get(r.decls)
    if (w) w.selector += `, ${r.selector}`
    else by.set(r.decls, { selector: r.selector, decls: r.decls })
  }
  return [...by.values()]
}

const STATE = /:(hover|focus|focus-visible|focus-within|active)\b/

describe("what opens a voice keyer slot's tools", () => {
  const drawing = rulesAsWritten().filter(
    (r) =>
      /\.vk-tools-pop\b/.test(r.selector) &&
      r.decls.some((d) => d.prop === 'display' && !/^(none|contents)\b/.test(d.value.replace(/!\s*important/, '').trim())),
  )

  it('the dock draws the box by a rule of its own (the scan reads something)', () => {
    expect(drawing.map((r) => r.selector).join(' | ')).toMatch(/\.vk-tools\.open/)
  })

  it('no rule draws the box on a hover or a focus', () => {
    const bad = drawing.filter((r) => STATE.test(r.selector)).map((r) => r.selector)
    expect(bad, 'a rule draws the tools box on a hover or a focus').toEqual([])
  })
})
