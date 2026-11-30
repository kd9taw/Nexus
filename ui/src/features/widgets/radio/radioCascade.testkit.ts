// THE RADIO WIDGETS' CASCADE, AS A TEST READS IT: the app's sheet, the pane sheet and the widgets' own
// sheet (radio.css), parsed once, and the colour a property COMPUTES to on a rendered element — its
// cascade winner (or its inline style, which beats every rule here), with every var() resolved against
// the tokens that element sees. A test asks what wins, never whether a rule is present.
import { readFileSync } from 'node:fs'
import { chainOf, expandWith, parseRules, toRgb, tokensAt, winnerAt, type Mode } from '../../../cssCascade'
import { hexOf } from '../../../tokens/signals'

const blank = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
const read = (rel: string) => blank(readFileSync(new URL(rel, import.meta.url), 'utf8'))
export const RULES = parseRules([read('../../../styles.css'), read('../../../cockpit-panes.css'), read('./radio.css')].join('\n'))

/** The colour `props` compute to on `el` under `mode`, as #rrggbb, or null when nothing sets it. */
export function colourOn(el: Element, mode: Mode, ...props: string[]): string | null {
  const chain = chainOf(el)
  const inline = props.map((p) => (el as HTMLElement).style?.getPropertyValue(p)).find((v) => v)
  const value = inline || winnerAt(RULES, mode, chain, ...props)?.value
  if (!value) return null
  const tokens = tokensAt(RULES, mode, chain)
  const c = toRgb(expandWith(tokens, value), [0, 0, 0])
  return c ? hexOf(c as unknown as readonly [number, number, number]) : null
}

/** A root token's colour under `mode`, as #rrggbb. */
export function tokenColour(token: string, mode: Mode): string | null {
  const tokens = tokensAt(RULES, mode, [])
  const c = toRgb(expandWith(tokens, `var(${token})`), [0, 0, 0])
  return c ? hexOf(c as unknown as readonly [number, number, number]) : null
}

/** The value `props` compute to on `el` under `mode` (its cascade winner or inline style), unresolved. */
export function valueOn(el: Element, mode: Mode, ...props: string[]): string | null {
  const inline = props.map((p) => (el as HTMLElement).style?.getPropertyValue(p)).find((v) => v)
  return inline || winnerAt(RULES, mode, chainOf(el), ...props)?.value || null
}

/** The body's font size at Normal text size, CSS px: where an inherited size starts. */
export const BODY_PX = 14

/** A font-size value in px: `px`, `em` and `%` against the parent's size, numbers, and calc() with
 *  `+ - * /` (enough for the sheet's `calc(12px * var(--text-scale))` and `0.8em`). */
function sizePx(value: string, parentPx: number): number {
  const s = value.trim()
  let i = 0
  const ws = () => {
    while (/\s/.test(s[i] ?? '')) i++
  }
  const expr = (): number => {
    let v = term()
    for (ws(); s[i] === '+' || s[i] === '-'; ws()) {
      const op = s[i++]
      const r = term()
      v = op === '+' ? v + r : v - r
    }
    return v
  }
  const term = (): number => {
    let v = factor()
    for (ws(); s[i] === '*' || s[i] === '/'; ws()) {
      const op = s[i++]
      const r = factor()
      v = op === '*' ? v * r : v / r
    }
    return v
  }
  const factor = (): number => {
    ws()
    if (s.startsWith('calc(', i)) i += 4
    if (s[i] === '(') {
      i++
      const v = expr()
      ws()
      i++
      return v
    }
    const m = /^(-?\d*\.?\d+)(px|em|%)?/.exec(s.slice(i))
    if (!m) throw new Error(`cannot read "${s.slice(i)}" in ${s}`)
    i += m[0].length
    const n = Number(m[1])
    return m[2] === 'em' ? n * parentPx : m[2] === '%' ? (n * parentPx) / 100 : n
  }
  return expr()
}

/** The font size `el` computes to under `mode`, CSS px, at Normal text size: its cascade winner (or
 *  inline size) against its parent's, inherited where nothing sets it, from the body's 14 px. */
export function fontPxOn(el: Element, mode: Mode): number {
  const parentPx = el.parentElement && el.parentElement.tagName !== 'BODY' ? fontPxOn(el.parentElement, mode) : BODY_PX
  const own = valueOn(el, mode, 'font-size')
  if (!own || own === 'inherit') return parentPx
  return sizePx(expandWith(tokensAt(RULES, mode, chainOf(el)), own), parentPx)
}
