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
import { CALM_TOKENS, SELECTION_TOKENS } from './finish'
import { CALM_RULES, SELECTED_RULES, SELECTION_BEGIN, SELECTION_END, SELECTION_PAINT, SPLIT_RULES } from './selection.mjs'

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

const ALL: readonly string[] = [...SELECTION_TOKENS, ...CALM_TOKENS]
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
      // The calm controls: lettering on an idle and a hovered control, a plain count on its tag.
      const pairs: [string, string, string][] = [
        ['--ctl-ink', '--ctl-bg', 'an idle control'],
        ['--ctl-ink', '--ctl-hover-bg', 'a hovered control'],
        ['--count-ink', '--count-bg', 'a plain count'],
      ]
      for (const [fg, bg, what] of pairs) {
        const v = contrast(rgbOf(tk, fg), rgbOf(tk, bg))
        if (v < min) out.push(`${where}: ${what}, ${fg} ${hex(rgbOf(tk, fg))} on ${bg} ${hex(rgbOf(tk, bg))} = ${v.toFixed(2)}:1 < ${min}:1`)
      }
      // The keyboard's place stays plain: the focus ring 3:1 off a selected fill and off the row a menu
      // stands on, and that row's own ring is the focus colour, at least a pixel, drawn inside it.
      const ring = rgbOf(tk, '--focus-ring')
      for (const bg of ['--sel-bg', '--ctl-hover-bg', '--ctl-bg', '--count-bg']) {
        const v = contrast(ring, rgbOf(tk, bg))
        if (v < MARK_MIN) out.push(`${where}: the focus ring ${hex(ring)} on ${bg} ${hex(rgbOf(tk, bg))} = ${v.toFixed(2)}:1 < ${MARK_MIN}:1`)
      }
      const inner = /^inset 0(?:px)? 0(?:px)? 0(?:px)? (\d+(?:\.\d+)?)px (.+)$/.exec(valueOf(tk, '--ctl-ring'))
      const innerColour = inner ? toRgb(inner[2], [0, 0, 0]) : null
      if (!inner || !innerColour || Number(inner[1]) < 1 || hex(innerColour) !== hex(ring)) out.push(`${where}: the menu row's ring "${valueOf(tk, '--ctl-ring')}" is not the focus ring drawn inside the row`)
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
          // A switch declares no lettering and takes no underline (its knob is the mark): each rule is
          // held to what it declares itself.
          if (!own.some((r) => r.decls.some((d) => props.includes(d.prop))) || (want.only && !want.only.includes(props[0]))) return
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
    const declaring = RULES.filter((r) => r.decls.some((d) => ALL.includes(d.prop)))
    // Every selection and calm token on the page and in a well; High contrast re-declares the mark alone, a pixel heavier.
    expect(declaring.map((r) => `${r.selector} { ${r.decls.map((d) => d.prop).join(' ')} }`)).toEqual([
      `:root { ${ALL.join(' ')} }`,
      `.well { ${ALL.join(' ')} }`,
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
    // A JS8 send chip (HB, CQ repeat, auto-reply) shares the RX arm's class, but its on and armed
    // faces are signal colours (it can key the rig): it gains no mark and no selection fill, while
    // the receive-side arm beside it still takes the treatment.
    const js8 = (...more: string[]): El[] => [{ tag: 'button', classes: ['cw-macro', 'rtty-arm', 'js8-arm', 'js8-hb', 'on', ...more], attrs: {} }]
    const rx: El[] = [{ tag: 'button', classes: ['rtty-arm', 'on'], attrs: {} }]
    for (const mode of WINNER_MODES) {
      expect(winnerAt(RULES, mode, js8(), 'border-color')?.value, mode).toBe('var(--snr-marginal)')
      expect(winnerAt(RULES, mode, js8('armed'), 'color')?.value, mode).toBe('var(--state-ok)')
      for (const face of [js8(), js8('armed')]) {
        expect(winnerAt(RULES, mode, face, 'box-shadow')?.value, mode).not.toBe('var(--sel-mark)')
        expect(winnerAt(RULES, mode, face, 'background', 'background-color')?.value, mode).not.toBe('var(--sel-bg)')
      }
      expect(winnerAt(RULES, mode, rx, 'box-shadow')?.value, mode).toBe('var(--sel-mark)')
    }
    // No listed rule names a transmit or stop control.
    const tx = /(^|[.\s-])(ptt|txarm|tx-?(on|off|enable)|tune|stop|abort|halt)\b/
    expect(SELECTED_RULES.map((r) => r.sel).filter((s) => tx.test(s))).toEqual([])
  })

  it('the accent decorates nothing in the calm list: every idle outline, count and menu row wins a calm token', () => {
    expect(CALM_RULES.length).toBeGreaterThan(25)
    const bad: string[] = []
    for (const want of CALM_RULES) {
      const props = [...Object.keys(want.swap ?? {}), ...Object.keys(want.set ?? {}), ...Object.keys(want.add ?? {})]
      for (const one of want.sel.split(',').map((x) => x.trim())) {
        const own = RULES.filter((r) => r.selector === one)
        if (own.length !== 1) bad.push(`${one}: ${own.length} rules`)
        // The rule's own declarations: what the converter set, and no accent left in them.
        for (const r of own) {
          for (const d of r.decls) if (props.includes(d.prop) && /var\(--accent\b/.test(d.value)) bad.push(`${one} { ${d.prop}: ${d.value} } still paints the accent`)
        }
        // And the winner on the element, where the selector is one the resolver can stand an element on
        // (a hover is a state no element is in, and a sibling is not an ancestor): the accent wins nowhere.
        if (/:hover|:focus|[+~]/.test(one)) continue
        const chain = chainFor(one)
        for (const prop of props) {
          for (const mode of WINNER_MODES) {
            const w = winnerAt(RULES, mode, chain, prop)
            if (!w || /var\(--accent\b/.test(w.value)) bad.push(`${one} (${mode}): ${prop} is won by ${w ? `${w.rule.selector} { ${w.value} }` : 'nothing'}`)
          }
        }
      }
    }
    expect(bad).toEqual([])
    // A kind tag is one quiet tag whatever its kind: the words say call, DXCC or grid, so no kind
    // keeps a fill of its own under the count's lettering (which could not be read on it).
    for (const kind of ['call', 'dxcc', 'grid']) {
      const tag: El[] = [{ tag: 'span', classes: ['watchlist-kind', `watchlist-kind-${kind}`], attrs: {} }]
      for (const mode of WINNER_MODES) {
        expect(winnerAt(RULES, mode, tag, 'background', 'background-color')?.value, `${kind} ${mode}`).toBe('var(--count-bg)')
        expect(winnerAt(RULES, mode, tag, 'color')?.value, `${kind} ${mode}`).toBe('var(--count-ink)')
      }
    }
    // A split rule is gone, and its two halves stand.
    for (const sp of SPLIT_RULES) {
      const [a, b] = sp.from.split(',').map((x) => x.trim())
      expect(RULES.filter((r) => r.selector === a).length, a).toBe(1)
      expect(RULES.filter((r) => r.selector === b).length, b).toBe(1)
      expect(RULES.find((r) => r.selector === a)!.decls).not.toBe(RULES.find((r) => r.selector === b)!.decls)
    }
  })

  it('no transmit control is in the calm list, and Call CQ at rest loses only its outline colour', () => {
    // Call CQ and S&P AT REST are in the list by the maintainer's ruling (their idle outline was the
    // accent); a CQ run in progress still wins the TX red on the border as on the fill.
    const tx = /ptt|txarm|op-btn|txp-|tx-?(on|off|enable)|stop|abort|halt|cockpit-tune|ph-tune|cw-tune/
    expect(CALM_RULES.map((r) => r.sel).filter((x) => tx.test(x))).toEqual([])
    const rest: El[] = [{ tag: 'button', classes: ['cq-role', 'cq-call'], attrs: {} }]
    const running: El[] = [{ tag: 'button', classes: ['cq-role', 'cq-call', 'active'], attrs: {} }]
    for (const mode of WINNER_MODES) {
      expect(winnerAt(RULES, mode, rest, 'border')?.value, mode).toBe('1px solid var(--ctl-border)')
      expect(winnerAt(RULES, mode, rest, 'border-color'), mode).toBeNull()
      expect(winnerAt(RULES, mode, running, 'border-color')?.value, mode).toBe('var(--tx)')
      expect(winnerAt(RULES, mode, running, 'background', 'background-color')?.value, mode).toBe('var(--tx)')
    }
  })

  it('the keyboard focus ring is still the sheet\'s own outline, in the focus colour', () => {
    const focus = RULES.filter((r) => r.selector === ':focus-visible')
    expect(focus.length).toBe(1)
    expect(focus[0].decls.find((d) => d.prop === 'outline')?.value).toBe('2px solid var(--focus-ring)')
    // No selected or calm rule declares an outline, so none can take the ring away.
    const mine = new Set([...SELECTED_RULES.map((r) => r.as ?? r.sel), ...CALM_RULES.map((r) => r.sel)].flatMap((x) => x.split(',').map((y) => y.trim())))
    expect(RULES.filter((r) => mine.has(r.selector) && r.decls.some((d) => d.prop.startsWith('outline'))).map((r) => r.selector)).toEqual([])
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
      'dark skin=console root: the mark #1b222c on the selected fill #1b222c = 1.00:1 < 3:1 (normal vision)',
      'dark skin=console root: the mark #1b222c on the selected fill #1b222c = 1.00:1 < 3:1 (deutan)',
      'dark skin=console root: the mark #1b222c on the selected fill #1b222c = 1.00:1 < 3:1 (protan)',
      'dark skin=console root: the mark #1b222c on the selected fill #1b222c = 1.00:1 < 3:1 (tritan)',
      'dark skin=console well: the mark #1b222c on the selected fill #1b222c = 1.00:1 < 3:1 (normal vision)',
      'dark skin=console well: the mark #1b222c on the selected fill #1b222c = 1.00:1 < 3:1 (deutan)',
      'dark skin=console well: the mark #1b222c on the selected fill #1b222c = 1.00:1 < 3:1 (protan)',
      'dark skin=console well: the mark #1b222c on the selected fill #1b222c = 1.00:1 < 3:1 (tritan)',
    ])
    expect(paintProblems(theme('--pill-sel-mark: 0 0 6px var(--accent);'), only)).toEqual([
      'dark skin=console root: the mark "0 0 6px #6cb4c8" is not an inset underline',
      'dark skin=console well: the mark "0 0 6px #6cb4c8" is not an inset underline',
    ])
    expect(paintProblems(theme('--pill-sel-bg: var(--accent);'), only).filter((p) => p.includes('root'))).toEqual([
      'dark skin=console root: lettering #e6eaf0 on the selected fill #6cb4c8 = 1.93:1 < 4.5:1',
      'dark skin=console root: the selected fill is the accent #6cb4c8',
      'dark skin=console root: the focus ring #6cb4c8 on --sel-bg #6cb4c8 = 1.00:1 < 3:1',
      'dark skin=console root: the mark #6cb4c8 on the selected fill #6cb4c8 = 1.00:1 < 3:1 (normal vision)',
      'dark skin=console root: the mark #6cb4c8 on the selected fill #6cb4c8 = 1.00:1 < 3:1 (deutan)',
      'dark skin=console root: the mark #6cb4c8 on the selected fill #6cb4c8 = 1.00:1 < 3:1 (protan)',
      'dark skin=console root: the mark #6cb4c8 on the selected fill #6cb4c8 = 1.00:1 < 3:1 (tritan)',
    ])
  })
})
