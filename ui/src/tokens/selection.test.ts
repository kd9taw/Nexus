// A SELECTED CONTROL HAS ONE LOOK, IN EVERY PALETTE, AND IT IS NEVER A BLOCK OF THE ACCENT.
//
// The finish's selection treatment (tokens/finish.ts SELECTION_TOKENS; scripts/selection-finish.mjs
// writes it; tokens/selection.mjs lists the rules that read it). Everything here is computed from the
// real sheets with the shared cascade resolver, in every mode, theme and colour-role set, on the page
// and inside a display well:
//   · the four tokens are declared by the generated block alone, and the sheet is as the converter
//     leaves it (a rule that main adds or renames is caught the day it arrives);
//   · every listed rule's WINNING fill, lettering and mark are the selection's, so no listed control
//     can paint the accent as its fill, whatever else in the sheet reaches it;
//   · the lettering reads on the fill (4.5:1, 7:1 under High contrast);
//   · the selection is unmistakable without colour: the mark is a solid inset underline of at least
//     2px, standing 3:1 off the fill in normal vision and to a deutan, protan and tritan eye. It is a
//     shape, so the selection never rests on hue alone;
//   · the mark is an inset shadow, so it costs no height: nothing a selected rule declares can size a box;
//   · a transmit control is not a selection: Call CQ in progress keeps the TX red and gains no mark.
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it, vi } from 'vitest'
import {
  CVDS,
  MODES,
  SKIN_MODES,
  contrast,
  expandWith,
  isHigh,
  parseRules,
  rgbHex as hex,
  rootTokensFrom,
  simulateCvd,
  toRgb,
  tokensAt,
  winnerAt,
  withProps,
  type El,
  type Mode,
  type Rgb,
  type Rule,
} from '../cssCascade'
import { SELECTION_TOKENS } from './finish'
import { SELECTED_RULES, SELECTION_BEGIN, SELECTION_END, SELECTION_PAINT } from './selection.mjs'

// The sweep is every mode of every theme under every colour-role set, twice (page and well): a loaded
// full suite runs it many times slower than one core does.
vi.setConfig({ testTimeout: 60_000 })

const ROOT = fileURLToPath(new URL('../../..', import.meta.url))
const blank = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
const read = (name: string) => readFileSync(fileURLToPath(new URL(`../${name}`, import.meta.url)), 'utf8')
const RAW = read('styles.css')
const rulesOf = (css: string) => parseRules(blank(css) + '\n' + blank(read('cockpit-panes.css')) + '\n' + blank(read('shell/shell.css')))
const RULES = rulesOf(RAW)

const TEXT_MIN = 4.5
const TEXT_MIN_HIGH = 7
const MARK_MIN = 3
const MARK_PX = 2

const SEL = SELECTION_TOKENS as readonly string[]
const ALL_MODES: readonly Mode[] = [...new Set([...MODES, ...SKIN_MODES])]
const WELL: El[] = [{ tag: 'div', classes: ['well'], attrs: {} }]
type Scope = 'root' | 'well'
const SCOPES: readonly Scope[] = ['root', 'well']

/** Only a rule that declares a custom property can change a token: the cut every token read here uses. */
const tokenRules = (rules: Rule[]) => rules.filter((r) => r.decls.some((d) => d.prop.startsWith('--')))
function tokensIn(rules: Rule[], mode: Mode, scope: Scope): Map<string, string> {
  if (scope === 'well') return tokensAt(rules, mode, WELL)
  const raw = rootTokensFrom(rules, mode)
  return new Map([...raw].map(([k, v]) => [k, expandWith(raw, v).trim()]))
}
const valueOf = (tk: Map<string, string>, token: string) => expandWith(tk, `var(${token})`).trim().toLowerCase()
function rgbOf(tk: Map<string, string>, token: string, backdrop: Rgb = [0, 0, 0]): Rgb {
  const v = valueOf(tk, token)
  const c = v === '' ? null : toRgb(v, backdrop)
  if (!c) throw new Error(`${token} does not resolve to a colour: "${v}"`)
  return c
}
/** The mark as drawn: `inset 0 -Npx 0 <colour>` (an underline, no blur, no spread), or null. */
function markOf(tk: Map<string, string>): { px: number; colour: Rgb } | null {
  const m = /^inset 0(?:px)? -(\d+(?:\.\d+)?)px 0(?:px)? (.+)$/.exec(valueOf(tk, '--sel-mark'))
  const colour = m ? toRgb(m[2], [0, 0, 0]) : null
  return m && colour ? { px: Number(m[1]), colour } : null
}

/** What is wrong with the selection as `rules` paint it, in every mode and scope. */
function paintProblems(rules: Rule[], modes: readonly Mode[] = ALL_MODES): string[] {
  const out: string[] = []
  const cut = tokenRules(rules)
  for (const mode of modes) {
    for (const scope of SCOPES) {
      const tk = tokensIn(cut, mode, scope)
      const where = `${mode} ${scope}`
      const fill = rgbOf(tk, '--sel-bg')
      const ink = rgbOf(tk, '--sel-ink')
      const min = isHigh(mode) ? TEXT_MIN_HIGH : TEXT_MIN
      if (contrast(ink, fill) < min) out.push(`${where}: lettering ${hex(ink)} on the selected fill ${hex(fill)} = ${contrast(ink, fill).toFixed(2)}:1 < ${min}:1`)
      if (hex(fill) === hex(rgbOf(tk, '--accent'))) out.push(`${where}: the selected fill is the accent ${hex(fill)}`)
      const mark = markOf(tk)
      if (!mark) {
        out.push(`${where}: the mark "${valueOf(tk, '--sel-mark')}" is not an inset underline`)
        continue
      }
      if (mark.px < MARK_PX) out.push(`${where}: the mark is ${mark.px}px < ${MARK_PX}px`)
      const seen: [string, Rgb, Rgb][] = [['normal vision', mark.colour, fill], ...CVDS.map((c): [string, Rgb, Rgb] => [c, simulateCvd(mark.colour, c), simulateCvd(fill, c)])]
      for (const [eye, m, f] of seen) {
        if (contrast(m, f) < MARK_MIN) out.push(`${where}: the mark ${hex(mark.colour)} on the selected fill ${hex(fill)} = ${contrast(m, f).toFixed(2)}:1 < ${MARK_MIN}:1 (${eye})`)
      }
    }
  }
  return out
}

/** A selector's element chain: one element per compound, with the classes, attributes and tag it names. */
function chainFor(selector: string): El[] {
  return selector
    .replace(/\s*>\s*/g, ' ')
    .split(/\s+/)
    .map((c) => {
      const own = c.replace(/:not\([^)]*\)/g, '')
      const attrs: Record<string, string> = {}
      for (const [, name, value] of own.matchAll(/\[([\w-]+)(?:=['"]?([^'"\]]*)['"]?)?\]/g)) attrs[name] = value ?? ''
      const bare = own.replace(/\[[^\]]*\]/g, '')
      return { tag: bare.replace(/\.[\w-]+/g, '') || 'button', classes: bare.match(/\.[\w-]+/g)?.map((x) => x.slice(1)) ?? [], attrs }
    })
}
const PAINT_PROPS: readonly (readonly string[])[] = [['background', 'background-color'], ['color'], ['box-shadow']]
const WINNER_MODES: readonly Mode[] = ['dark', 'light', 'dark-high', 'light-high', 'dark skin=console']

/** Every listed rule whose winning fill, lettering or mark is not the selection's. */
function winnerProblems(rules: Rule[]): string[] {
  const out: string[] = []
  const cuts = PAINT_PROPS.map((props) => withProps(rules, props))
  for (const want of SELECTED_RULES) {
    const selector = want.as ?? want.sel
    const own = rules.filter((r) => r.selector === selector.split(',')[0].trim())
    if (own.length === 0) {
      out.push(`${selector}: not in the sheet`)
      continue
    }
    // A rule that only re-colours a border (no fill of its own) rides on the rule that paints the fill.
    if (!own.some((r) => r.decls.some((d) => d.prop.startsWith('background')))) continue
    for (const one of selector.split(',').map((s) => s.trim())) {
      const chain = chainFor(one)
      for (const mode of WINNER_MODES) {
        PAINT_PROPS.forEach((props, i) => {
          const w = winnerAt(cuts[i], mode, chain, ...props)
          const expected = SELECTION_PAINT[props[0]]
          if (w?.value !== expected) out.push(`${one} (${mode}): ${props[0]} is won by ${w ? `${w.rule.selector} { ${w.prop}: ${w.value} }` : 'nothing'}, not ${expected}`)
        })
      }
    }
  }
  return out
}

describe('the selection', () => {
  it('is declared by the generated block alone, once on the page and once in a well', () => {
    const at = RAW.indexOf(SELECTION_BEGIN)
    const end = RAW.indexOf(SELECTION_END)
    expect(at).toBeGreaterThan(-1)
    expect(end).toBeGreaterThan(at)
    const inBlock = parseRules(blank(RAW.slice(at, end)))
    const declaring = RULES.filter((r) => r.decls.some((d) => SEL.includes(d.prop)))
    // All four on the page and in a well; High contrast re-declares the mark alone, a pixel heavier.
    expect(declaring.map((r) => `${r.selector} { ${r.decls.map((d) => d.prop).join(' ')} }`)).toEqual([
      ':root { --sel-bg --sel-ink --sel-border --sel-mark }',
      '.well { --sel-bg --sel-ink --sel-border --sel-mark }',
      "[data-contrast='high'] { --sel-mark }",
      "[data-contrast='high'] .well { --sel-mark }",
    ])
    expect(inBlock.map((r) => r.selector)).toEqual(declaring.map((r) => r.selector))
  })

  it('the sheet is as the converter leaves it (run node scripts/selection-finish.mjs after a merge)', () => {
    const r = spawnSync(process.execPath, [join(ROOT, 'scripts', 'selection-finish.mjs'), '--check'], { encoding: 'utf8' })
    expect(r.stdout + r.stderr).toContain('nothing to do')
    expect(r.status).toBe(0)
  })

  it('every listed rule wins its fill, lettering and mark with the selection tokens, never the accent', () => {
    expect(SELECTED_RULES.length).toBeGreaterThan(30)
    expect(winnerProblems(RULES)).toEqual([])
  })

  it('reads on its fill, and its mark stands off the fill to every eye, in every mode, theme and colour-role set', () => {
    expect(ALL_MODES.length).toBeGreaterThan(100)
    expect(paintProblems(RULES)).toEqual([])
  })

  it('costs no geometry: the mark is a shadow, and a selected rule declares nothing that sizes a box', () => {
    const sizing = /^(border(-(top|right|bottom|left))?(-width)?|border-style|padding.*|margin.*|(min-|max-)?(width|height)|font-size|line-height|outline.*)$/
    const bad: string[] = []
    for (const want of SELECTED_RULES) {
      for (const r of RULES.filter((x) => x.selector === (want.as ?? want.sel).split(',')[0].trim())) {
        for (const d of r.decls) if (sizing.test(d.prop)) bad.push(`${r.selector} { ${d.prop} }`)
      }
    }
    expect(bad).toEqual([])
  })

  it('is never a transmit state: Call CQ in progress keeps the TX red and gains no mark', () => {
    const cq: El[] = [{ tag: 'button', classes: ['cq-role', 'cq-call', 'active'], attrs: {} }]
    const sp: El[] = [{ tag: 'button', classes: ['cq-role', 'active'], attrs: {} }]
    for (const mode of WINNER_MODES) {
      expect(winnerAt(RULES, mode, cq, 'background', 'background-color')?.value, mode).toBe('var(--tx)')
      expect(winnerAt(RULES, mode, cq, 'border-color')?.value, mode).toBe('var(--tx)')
      expect(winnerAt(RULES, mode, cq, 'box-shadow'), mode).toBeNull()
      expect(winnerAt(RULES, mode, sp, 'background', 'background-color')?.value, mode).toBe('var(--sel-bg)')
      expect(winnerAt(RULES, mode, sp, 'box-shadow')?.value, mode).toBe('var(--sel-mark)')
    }
    // No listed rule names a transmit or stop control.
    const tx = /(^|[.\s-])(ptt|txarm|tx-?(on|off|enable)|tune|stop|abort|halt)\b/
    expect(SELECTED_RULES.map((r) => r.sel).filter((s) => tx.test(s))).toEqual([])
  })

  // ── The controls: each check refuses a planted fault ───────────────────────────────────────
  it('a selected rule that paints the accent again is caught', () => {
    const planted = rulesOf(RAW + '\n.tier-btn.active { background: var(--accent); }\n')
    expect(winnerProblems(planted)).toEqual(
      ['dark', 'light', 'dark-high', 'light-high', 'dark skin=console'].map((m) => `.tier-btn.active (${m}): background is won by .tier-btn.active { background: var(--accent) }, not var(--sel-bg)`),
    )
  })
  it('a mark that cannot be seen, a mark that is not an underline and an unreadable fill are caught', () => {
    const theme = (decl: string) => rulesOf(RAW + `\n[data-theme='dark'][data-skin='console'], [data-skin='console'] .well { ${decl} }\n`)
    const only: Mode[] = ['dark skin=console']
    expect(paintProblems(theme('--pill-sel-mark: inset 0 -2px 0 var(--bg-elev-2);'), only)).toEqual([
      'dark skin=console root: the mark #1f2833 on the selected fill #1f2833 = 1.00:1 < 3:1 (normal vision)',
      'dark skin=console root: the mark #1f2833 on the selected fill #1f2833 = 1.00:1 < 3:1 (deutan)',
      'dark skin=console root: the mark #1f2833 on the selected fill #1f2833 = 1.00:1 < 3:1 (protan)',
      'dark skin=console root: the mark #1f2833 on the selected fill #1f2833 = 1.00:1 < 3:1 (tritan)',
      'dark skin=console well: the mark #1f2833 on the selected fill #1f2833 = 1.00:1 < 3:1 (normal vision)',
      'dark skin=console well: the mark #1f2833 on the selected fill #1f2833 = 1.00:1 < 3:1 (deutan)',
      'dark skin=console well: the mark #1f2833 on the selected fill #1f2833 = 1.00:1 < 3:1 (protan)',
      'dark skin=console well: the mark #1f2833 on the selected fill #1f2833 = 1.00:1 < 3:1 (tritan)',
    ])
    expect(paintProblems(theme('--pill-sel-mark: 0 0 6px var(--accent);'), only)).toEqual([
      'dark skin=console root: the mark "0 0 6px #6cb4c8" is not an inset underline',
      'dark skin=console well: the mark "0 0 6px #6cb4c8" is not an inset underline',
    ])
    expect(paintProblems(theme('--pill-sel-bg: var(--accent);'), only).filter((p) => p.includes('root'))).toEqual([
      'dark skin=console root: lettering #dde2ea on the selected fill #6cb4c8 = 1.79:1 < 4.5:1',
      'dark skin=console root: the selected fill is the accent #6cb4c8',
      'dark skin=console root: the mark #6cb4c8 on the selected fill #6cb4c8 = 1.00:1 < 3:1 (normal vision)',
      'dark skin=console root: the mark #6cb4c8 on the selected fill #6cb4c8 = 1.00:1 < 3:1 (deutan)',
      'dark skin=console root: the mark #6cb4c8 on the selected fill #6cb4c8 = 1.00:1 < 3:1 (protan)',
      'dark skin=console root: the mark #6cb4c8 on the selected fill #6cb4c8 = 1.00:1 < 3:1 (tritan)',
    ])
  })
})
