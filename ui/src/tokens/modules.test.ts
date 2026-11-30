// THE FOUR TOKEN MODULES OWN DISJOINT TOKENS, AND EACH KIND OF BLOCK DECLARES ONLY ITS OWN.
//
// Palette (tokens/palette.ts), Signals (tokens/signals.ts), Finish (tokens/finish.ts) and Modes
// (tokens/modes.ts, which transforms the other two and owns no colour of its own). This holds:
//   · no token belongs to two modules (data-graphics colours and the generated raw colours are
//     their own two lists, apart from all four);
//   · every colour token the sheet's token blocks declare belongs to exactly one of them, so a new
//     colour token has to be given a home before it lands;
//   · a theme block ([data-skin]) and an accent or readout preset block declare palette (and
//     finish) tokens only: a palette can never change what a colour means;
//   · an OK, Amber or Cyan preset block (the signal-colour presets of Settings ▸ Colours) declares
//     signal tokens only.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { expandWith, parseRules, rootTokensFrom, toRgb, type Rule } from '../cssCascade'
import { CALM_TOKENS, FINISH_TOKENS, SELECTION_TOKENS } from './finish'
import { PALETTE_TOKENS } from './palette'
import { isDataToken, isSignalToken } from './signals'

const blank = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
const RAW = readFileSync(new URL('../styles.css', import.meta.url), 'utf8')
const PANES = readFileSync(new URL('../cockpit-panes.css', import.meta.url), 'utf8')
const rulesOf = (css: string) => parseRules(blank(css) + '\n' + blank(PANES))
const RULES = rulesOf(RAW)

type Module = 'palette' | 'signals' | 'finish' | 'data' | 'raw'
function modulesOf(token: string): Module[] {
  const out: Module[] = []
  if (PALETTE_TOKENS.includes(token)) out.push('palette')
  if (isSignalToken(token)) out.push('signals')
  if (([...FINISH_TOKENS, ...SELECTION_TOKENS, ...CALM_TOKENS] as readonly string[]).includes(token)) out.push('finish')
  if (isDataToken(token)) out.push('data')
  if (/^--raw-/.test(token)) out.push('raw')
  return out
}

/** A token block: every selector is the root, or attribute selectors on it, optionally with a well. */
const isTokenBlock = (sel: string) =>
  sel.split(',').every((p) => /^(:root|html)?(\[[^\]]+\])*( \.well)?$/.test(p.trim().replace(/\s+/g, ' ')) || p.trim() === '.well')

/** Every custom property a token block declares whose value is a colour (resolved in the dark theme). */
function colourTokens(rules: Rule[]): string[] {
  const dark = rootTokensFrom(rules, 'dark')
  const out = new Set<string>()
  for (const r of rules) {
    if (!isTokenBlock(r.selector)) continue
    for (const d of r.decls) {
      if (!d.prop.startsWith('--')) continue
      const v = expandWith(dark, d.value).trim()
      if (v && v !== 'transparent' && !/^(inset )?-?\d/.test(v) && toRgb(v, [0, 0, 0])) out.add(d.prop)
    }
  }
  return [...out].sort()
}

/** Each declaration a block may not make: what kind of block it is, and what it declared. */
function blockProblems(rules: Rule[]): string[] {
  const out: string[] = []
  for (const r of rules) {
    const sel = r.selector
    const kind = /\[data-skin=/.test(sel)
      ? 'theme'
      : /\[data-(accent|readout)=/.test(sel)
        ? 'palette preset'
        : /\[data-(ok|amber|cyan)=/.test(sel)
          ? 'signal preset'
          : null
    if (!kind || !isTokenBlock(sel)) continue
    for (const d of r.decls) {
      if (!d.prop.startsWith('--')) continue
      const m = modulesOf(d.prop)
      const ok = kind === 'signal preset' ? m.includes('signals') : m.includes('palette') || (kind === 'theme' && m.includes('finish'))
      if (!ok) out.push(`${sel.replace(/\s+/g, ' ')} { ${d.prop} } — a ${kind} block may not declare a ${m.join('/') || 'unclassified'} token`)
    }
  }
  return out
}

describe('the four token modules', () => {
  it('own disjoint tokens', () => {
    const all = new Set([...PALETTE_TOKENS, ...FINISH_TOKENS, ...SELECTION_TOKENS, ...CALM_TOKENS])
    expect([...all].filter((t) => modulesOf(t).length !== 1)).toEqual([])
  })

  it('every colour token the token blocks declare belongs to exactly one module', () => {
    const found = colourTokens(RULES)
    expect(found.length).toBeGreaterThan(100)
    expect(found.filter((t) => modulesOf(t).length !== 1).map((t) => `${t}: ${modulesOf(t).join(', ') || 'no module'}`)).toEqual([])
  })

  it('a theme, accent or readout block declares palette (and finish) tokens only; an OK, Amber or Cyan block signal tokens only', () => {
    expect(blockProblems(RULES)).toEqual([])
  })

  it('the guard fires: a theme block that sets a meaning colour, and an unclassified colour token, are caught (the controls)', () => {
    const at = "[data-theme='dark'][data-skin='slate'],"
    expect(RAW.includes(at)).toBe(true)
    const planted = rulesOf(RAW.replace(at, `[data-theme='dark'][data-skin='slate'] { --need-entity: #ff0000; }\n${at}`))
    expect(blockProblems(planted)).toEqual([
      "[data-theme='dark'][data-skin='slate'] { --need-entity } — a theme block may not declare a signals token",
    ])
    const stray = rulesOf(RAW.replace(at, `:root { --mystery-ink: #123456; }\n${at}`))
    expect(colourTokens(stray).filter((t) => modulesOf(t).length !== 1)).toEqual(['--mystery-ink'])
  })
})
