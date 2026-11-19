// THE TYPE SCALE AT THE READABILITY FLOORS, AND THE FONT STACKS THE BUNDLED FACES DROP INTO.
//
// The redesign's floors: nothing that reads is under 12 px at Normal text size and 100 % zoom, and
// feed text (a decode, a spot, a log row) is 13 px. This holds the scale's tokens to them, at the
// root and in every block that re-declares the scale for a scaled box (a pane's own text size, the
// contest logger's), and holds the two font stacks to the shape the bundled faces will drop into: one
// declaration each, at the root, ending in the system's own generic family so a missing face falls
// back to the system font.
//
// Not held here, and counted instead: component rules that still set a literal size under the floor.
// Each screen's redesign step moves its rules onto the scale; the count can only fall.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { parseRules, rootTokensFrom } from '../cssCascade'

const blank = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
const RAW = readFileSync(new URL('../styles.css', import.meta.url), 'utf8')
const PANES = readFileSync(new URL('../cockpit-panes.css', import.meta.url), 'utf8')
const RULES = parseRules(blank(RAW) + '\n' + blank(PANES))

const FLOORS: Record<string, number> = { '--fs-label': 12, '--fs-micro': 12, '--fs-feed': 13, '--fs-body': 13 }
const pxAtNormal = (v: string | undefined) => Number(/^calc\((\d+(?:\.\d+)?)px \* var\(--text-scale\)\)$/.exec((v ?? '').trim())?.[1] ?? NaN)

/** Font sizes under the label floor that component rules still set by hand today, both spellings: a
 *  size times the text scale (`calc(10.5px * var(--text-scale))`, whole or fractional, 9 up to under
 *  12 px) and a bare one that the Text size setting cannot reach (`font-size: 9.45px`). */
const SUB_FLOOR_SCALED_AT_MOST = 291
const SUB_FLOOR_BARE_AT_MOST = 9

describe('the type scale', () => {
  it('every size on the scale clears its floor at Normal, at the root', () => {
    const root = rootTokensFrom(RULES, 'dark')
    for (const [t, floor] of Object.entries(FLOORS)) expect(pxAtNormal(root.get(t)), t).toBeGreaterThanOrEqual(floor)
  })

  it('every block that re-declares the scale declares the same sizes as the root', () => {
    const root = rootTokensFrom(RULES, 'dark')
    const blocks = RULES.filter((r) => !/^:root|^html|^\[data-/.test(r.selector) && r.decls.some((d) => d.prop === '--fs-micro'))
    expect(blocks.length).toBeGreaterThanOrEqual(2)
    // EVERY size token the root declares, the feed size included: a block that left one out would hand its
    // box the root's already-computed size, which does not follow the box's own text size.
    const scale = [...root.keys()].filter((t) => t.startsWith('--fs-'))
    for (const t of Object.keys(FLOORS)) expect(scale, 'the root no longer declares a floored size').toContain(t)
    for (const b of blocks)
      for (const t of scale) expect(b.decls.find((x) => x.prop === t)?.value.trim(), `${b.selector} ${t}`).toBe(root.get(t)?.trim())
  })

  it('the font stacks are declared once, at the root, and end in a generic family', () => {
    for (const [t, generic] of [
      ['--font-sans', 'sans-serif'],
      ['--font-mono', 'monospace'],
    ] as const) {
      const decls = RULES.flatMap((r) => r.decls.filter((d) => d.prop === t).map((d) => [r.selector, d.value] as const))
      expect(decls.map(([sel]) => sel), t).toEqual([':root'])
      expect(decls[0][1].replace(/\s+/g, ' ').trim().endsWith(generic), t).toBe(true)
    }
  })

  it('literal sizes under the floor in component rules only ever fall', () => {
    const sheet = blank(RAW)
    const scaled = [...sheet.matchAll(/font-size:\s*calc\((9|10|11)(\.\d+)?px \* var\(--text-scale\)\)/g)].length
    const bare = [...sheet.matchAll(/font-size:\s*(\d+(?:\.\d+)?)px\s*[;}]/g)].filter((m) => Number(m[1]) < 12).length
    expect(scaled, 'sizes under the floor, times the text scale').toBeLessThanOrEqual(SUB_FLOOR_SCALED_AT_MOST)
    expect(bare, 'bare sizes under the floor').toBeLessThanOrEqual(SUB_FLOOR_BARE_AT_MOST)
  })
})
