// THE LITERAL-COLOUR SCANNER — shared by the converter (scripts/tokenize-colours.mjs) and the lint
// (tokens/no-literal-colours.test.ts), so the two can never disagree about what a literal colour is.
//
// What it guarantees:
//   · a LITERAL COLOUR is a hex (#rgb, #rgba, #rrggbb, #rrggbbaa), a colour function written with
//     numbers (rgb(), rgba(), hsl(), hsla(), hwb(), lab(), lch(), oklab(), oklch()), or a CSS named
//     colour (white, black, …). `transparent`, `currentColor` and the CSS-wide keywords are not
//     colours of anyone's choosing and are never counted. Comments, strings and url(…) contents are
//     never read, so a hex inside a data URI or a comment is not a literal;
//   · a TOKEN BLOCK is a rule whose every selector is the page root (`:root`, `html`, or nothing but
//     attribute selectors such as `[data-theme='dark'][data-night='1']`), optionally followed by
//     ` .well` (a display well re-declares the palette on itself), or a scoped token root the caller
//     names (the Remote site's `.remote-site` palette). A token block may define a custom property
//     with a literal value: that is what token blocks are for. Anywhere else a literal is a finding;
//   · the converter replaces each literal in a component rule by a RAW token named after its value
//     (`#7dd3fc` → `var(--raw-7dd3fc)`, `rgba(0, 0, 0, 0.45)` → `var(--raw-000000-a45)`), which a
//     generated `:root` block declares with exactly that value. The same colour therefore paints
//     the same pixels, and the computed style of every element is unchanged. Run twice, it changes
//     nothing: the second run finds no literal outside a token block, and the generated block is
//     rebuilt from the `--raw-*` names the sheet uses, which carry their own values.

import { readdirSync } from 'node:fs'
import { join, relative } from 'node:path'

/** CSS named colours and their sRGB values. A named colour the table lacks is reported, never guessed. */
export const NAMED_COLOURS = {
  white: 'ffffff',
  black: '000000',
  red: 'ff0000',
  green: '008000',
  blue: '0000ff',
  yellow: 'ffff00',
  orange: 'ffa500',
  purple: '800080',
  gray: '808080',
  grey: '808080',
  silver: 'c0c0c0',
  lime: '00ff00',
  aqua: '00ffff',
  cyan: '00ffff',
  magenta: 'ff00ff',
  fuchsia: 'ff00ff',
  navy: '000080',
  teal: '008080',
  maroon: '800000',
  olive: '808000',
  gold: 'ffd700',
  pink: 'ffc0cb',
  crimson: 'dc143c',
  coral: 'ff7f50',
  tomato: 'ff6347',
  orangered: 'ff4500',
  violet: 'ee82ee',
  indigo: '4b0082',
  salmon: 'fa8072',
  khaki: 'f0e68c',
  tan: 'd2b48c',
  brown: 'a52a2a',
  darkred: '8b0000',
  darkgreen: '006400',
  darkblue: '00008b',
  lightgray: 'd3d3d3',
  lightgrey: 'd3d3d3',
  darkgray: 'a9a9a9',
  darkgrey: 'a9a9a9',
  dimgray: '696969',
  dimgrey: '696969',
  whitesmoke: 'f5f5f5',
  gainsboro: 'dcdcdc',
  skyblue: '87ceeb',
  steelblue: '4682b4',
  dodgerblue: '1e90ff',
  royalblue: '4169e1',
  limegreen: '32cd32',
  seagreen: '2e8b57',
  springgreen: '00ff7f',
  turquoise: '40e0d0',
  hotpink: 'ff69b4',
  deeppink: 'ff1493',
  goldenrod: 'daa520',
  chartreuse: '7fff00',
  rebeccapurple: '663399',
}

const COLOUR_FUNCS = ['rgba', 'rgb', 'hsla', 'hsl', 'hwb', 'oklab', 'oklch', 'lab', 'lch']
const NAMED_RE = new RegExp(`(?<![\\w-])(?:${Object.keys(NAMED_COLOURS).join('|')})(?![\\w-])`, 'gi')

/** `css` with every comment, string and url(…) body replaced by spaces, offsets and newlines kept, so
 *  an offset found here is the same offset in the original. */
export function blankInert(css) {
  const keep = (s) => s.replace(/[^\n]/g, ' ')
  return css.replace(/\/\*[\s\S]*?\*\//g, keep).replace(/url\(([^)]*)\)/gi, (m, body) => 'url(' + keep(body) + ')')
}

/** Strings inside declaration VALUES (content: "…"), blanked after the rules are found. */
function blankStrings(s) {
  return s.replace(/"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'/g, (m) => m[0] + m.slice(1, -1).replace(/[^\n]/g, ' ') + m[0])
}

/** Every style rule in [start, end) of the blanked sheet, with its body's offsets, walking into
 *  @media/@supports/@container/@layer; a @keyframes block's steps are rules of their own. */
export function rulesOf(blanked, start = 0, end = blanked.length, at = []) {
  const out = []
  let i = start
  let seg = start
  while (i < end) {
    const ch = blanked[i]
    if (ch === '{') {
      const selector = blanked.slice(seg, i).trim()
      let depth = 1
      let j = i + 1
      while (depth && j < end) {
        if (blanked[j] === '{') depth++
        else if (blanked[j] === '}') depth--
        j++
      }
      if (/^@(media|supports|container|layer|document|-webkit-keyframes|keyframes)\b/.test(selector)) {
        const inner = rulesOf(blanked, i + 1, j - 1, [...at, selector])
        // A keyframe step (`from`, `50%`) is never a token block.
        if (/keyframes/.test(selector)) for (const r of inner) r.keyframe = true
        out.push(...inner)
      } else if (/^@(property|font-face|counter-style|page|font-palette-values)\b/.test(selector)) {
        // A descriptor block, not a style rule: `initial-value` in @property must be a computationally
        // independent value (no var()), so a literal there is left as it is and never reported.
      } else out.push({ selector, start: i + 1, end: j - 1, at, keyframe: false })
      i = j
      seg = j
      continue
    }
    if (ch === ';' || ch === '}') seg = i + 1
    i++
  }
  return out
}

/** The attributes the app sets on <html> (a theme, a mode, a colour-role preset, a size axis): an
 *  attribute-only selector made of these alone addresses the page root. Any other attribute selector
 *  (`[data-foo]`) can match an element anywhere, so it is a component rule. */
export const ROOT_ATTRS = [
  'data-theme',
  'data-skin',
  'data-night',
  'data-contrast',
  'data-accent',
  'data-readout',
  'data-ok',
  'data-amber',
  'data-cyan',
  'data-colour-vision',
  'data-density',
  'data-touch',
  'data-text-size',
  'data-motion',
  'data-viewport',
]

/** Is this rule a token block (see the header)? `scopedRoots` are extra class roots that hold a palette. */
export function isTokenBlock(selector, scopedRoots = []) {
  return selector
    .split(',')
    .map((p) => p.trim().replace(/\s+/g, ' '))
    .every((part) => {
      const words = part.split(' ')
      if (words.length > 2) return false
      const attrs = [...words[0].matchAll(/\[([\w-]+)[^\]]*\]/g)].map((m) => m[1])
      const head = words[0].replace(/\[[^\]]*\]/g, '')
      // Attribute-only, or on `.well` / a scoped root: only the root's own attributes. On :root or html: any.
      if (head !== ':root' && head !== 'html' && !attrs.every((a) => ROOT_ATTRS.includes(a))) return false
      const headOk = head === '' || head === ':root' || head === 'html' || scopedRoots.includes(head) || (words.length === 1 && head === '.well')
      if (!headOk) return false
      if (words.length === 2) return words[1] === '.well' || (scopedRoots.includes(words[1]) && head === '')
      return true
    })
}

/** Each declaration in a rule body: its property, and the value's offsets in the sheet. */
function declsOf(blanked, rule) {
  const out = []
  let i = rule.start
  for (const part of blanked.slice(rule.start, rule.end).split(';')) {
    const colon = part.indexOf(':')
    if (colon > 0) {
      const prop = part.slice(0, colon).trim()
      if (/^-?[\w-]+$/.test(prop)) out.push({ prop, start: i + colon + 1, end: i + part.length })
    }
    i += part.length + 1
  }
  return out
}

/** The literal colours in one value (offsets relative to the value), var() NAMES excluded. */
function literalsIn(value) {
  const found = []
  const masked = value.replace(/var\(\s*--[\w-]+/g, (m) => m.replace(/[^\s]/g, '_'))
  for (const m of masked.matchAll(/#[0-9a-fA-F]{3,8}(?![\w-])/g)) found.push({ start: m.index, end: m.index + m[0].length })
  for (const m of masked.matchAll(new RegExp(`(?<![\\w-])(?:${COLOUR_FUNCS.join('|')})\\(`, 'gi'))) {
    let depth = 1
    let j = m.index + m[0].length
    while (depth && j < masked.length) {
      if (masked[j] === '(') depth++
      else if (masked[j] === ')') depth--
      j++
    }
    found.push({ start: m.index, end: j })
  }
  for (const m of masked.matchAll(NAMED_RE)) found.push({ start: m.index, end: m.index + m[0].length })
  return found.sort((a, b) => a.start - b.start).map((f) => ({ ...f, text: value.slice(f.start, f.end) }))
}

/**
 * Every literal colour outside a token block in `css`: { line, selector, prop, text, start, end },
 * with `start`/`end` offsets in `css`.
 */
export function findLiterals(css, { scopedRoots = [] } = {}) {
  const blanked = blankInert(css)
  const strung = blankStrings(blanked)
  const out = []
  for (const rule of rulesOf(blanked)) {
    // A token block may DEFINE a custom property with a literal; any other declaration in it is styling.
    const tokens = !rule.keyframe && isTokenBlock(rule.selector, scopedRoots)
    for (const d of declsOf(strung, rule)) {
      if (tokens && d.prop.startsWith('--')) continue
      for (const lit of literalsIn(strung.slice(d.start, d.end))) {
        const start = d.start + lit.start
        out.push({
          line: css.slice(0, start).split('\n').length,
          selector: rule.selector.replace(/\s+/g, ' '),
          prop: d.prop,
          text: css.slice(start, d.start + lit.end),
          start,
          end: d.start + lit.end,
        })
      }
    }
  }
  return out
}

const hex2 = (n) => Math.round(n).toString(16).padStart(2, '0')

/** A colour literal as { hex: 'rrggbb', alpha: '0.45' | null }, or null when it cannot be read exactly. */
export function parseColour(text) {
  const t = text.trim().toLowerCase()
  if (t.startsWith('#')) {
    let h = t.slice(1)
    if (h.length === 3 || h.length === 4) h = [...h].map((c) => c + c).join('')
    if (h.length === 6) return { hex: h, alpha: null }
    if (h.length === 8) return h.endsWith('ff') ? { hex: h.slice(0, 6), alpha: null } : null
    return null
  }
  if (NAMED_COLOURS[t]) return { hex: NAMED_COLOURS[t], alpha: null }
  const m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)\s*(?:[,/]\s*([\d.]+%?)\s*)?\)$/.exec(t)
  if (!m) return null
  const rgb = [m[1], m[2], m[3]].map(Number)
  if (rgb.some((v) => !Number.isInteger(v) || v > 255)) return null
  let alpha = m[4] ?? null
  if (alpha !== null) {
    let a = alpha.endsWith('%') ? Number(alpha.slice(0, -1)) / 100 : Number(alpha)
    if (!(a >= 0 && a <= 1)) return null
    alpha = a === 1 ? null : String(a)
  }
  return { hex: rgb.map(hex2).join(''), alpha }
}

/** The raw token for a literal: `--raw-rrggbb`, or `--raw-rrggbb-aNN` where NN are alpha's decimals. */
export function rawTokenOf(text) {
  const c = parseColour(text)
  if (!c) return null
  return c.alpha === null ? `--raw-${c.hex}` : `--raw-${c.hex}-a${c.alpha.replace(/^0?\./, '')}`
}

/** The value a raw token declares, read back from its own name. */
export function rawValueOf(name) {
  const m = /^--raw-([0-9a-f]{6})(?:-a(\d+))?$/.exec(name)
  if (!m) return null
  if (!m[2]) return `#${m[1]}`
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16))
  return `rgba(${r}, ${g}, ${b}, 0.${m[2]})`
}

// ── Which sheets, and how each is converted ─────────────────────────────────────────────────

/** Sheets that hold a scoped palette of their own: their root class is a token block. Paths are
 *  relative to ui/src. */
export const SCOPED_ROOTS = {
  // The Remote site's account screens, in hamradiotools.io's palette, dark and a derived light.
  'remote-web/remote-site.css': ['.remote-site'],
}

/** Sheets the hosted Remote pages load WITHOUT styles.css, so a raw token declared there would not
 *  exist for them: a colour in one goes into that sheet's own token block, by hand. */
export const STANDALONE_PREFIXES = ['remote-web/', 'remote-monitor/']
export const isStandalone = (rel) => STANDALONE_PREFIXES.some((p) => rel.startsWith(p))

/** What to do about a literal in `rel` (relative to ui/src), in words, for the lint and the converter. */
export const remedyFor = (rel) =>
  isStandalone(rel)
    ? 'this sheet loads without styles.css: declare the colour in its own token block'
    : 'run node scripts/tokenize-colours.mjs'

/** Every stylesheet under `dir` (absolute), as paths relative to it, sorted. */
export function sheetsUnder(dir) {
  const out = []
  const walk = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name)
      if (e.isDirectory()) walk(p)
      else if (e.name.endsWith('.css')) out.push(relative(dir, p).replace(/\\/g, '/'))
    }
  }
  walk(dir)
  return out.sort()
}

export const RAW_BEGIN = '/* ---- RAW COLOURS: generated by scripts/tokenize-colours.mjs. Do not edit by hand. ----'
export const RAW_END = '/* ---- END RAW COLOURS ---- */'
