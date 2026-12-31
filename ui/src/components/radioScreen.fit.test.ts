// What two small parts of the Phone and CW frames must hold, read off the cascade (cssCascade computes the winners):
//   · THE LOG LINE'S REPORT BOXES hold a three-character report ("599", "-10") whole: at the default Text size the box's
//     content width is at least three monospace characters. The box was 3.4em wide with the field's 12 px of padding on
//     each side, which left 21.6 px for a 25 px "599" and cut its last digit at every window (CW, RTTY and PSK).
//   · THE STRIP'S READOUT (Phone's transmit contract in the strip) shows only WHOLE cells: it is one line high and its
//     cells wrap onto a second line it does not show, so where the meters leave it too little room a cell goes out of
//     sight whole instead of being cut mid-word ("SPLI"). Every cell is the line's height, so no part of the second line
//     shows under the first.
// jsdom lays nothing out: that the boxes come out right in a real window is scripts/browser-probe's, and the measuring
// run beside this change's notes.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { expandWith, parseRules, tokensAt, winnerAt, type El } from '../cssCascade'
import { STRIP_GIVES } from './CockpitTxStrip'

const blank = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
const read = (rel: string) => blank(readFileSync(new URL(rel, import.meta.url), 'utf8'))
// parseRules splits a selector list at every comma, so a `:not(a, b)` is written as the `:not(a):not(b)` it means. (The
// two differ in specificity by one class; every rule this file reads is far above what it competes with.)
const notList = (s: string) => s.replace(/:not\(([^()]*,[^()]*)\)/g, (_, list: string) => list.split(',').map((x) => `:not(${x.trim()})`).join(''))
const RULES = parseRules(notList([read('../styles.css'), read('../cockpit-panes.css'), read('./radioScreen.css'), read('./keyboardDock.css')].join('\n')))
const el = (tag: string, classes: string[], attrs: Record<string, string> = {}): El => ({ tag, classes, attrs })
const value = (chain: El[], ...props: string[]) => {
  const w = winnerAt(RULES, 'dark', chain, ...props)
  return w ? expandWith(tokensAt(RULES, 'dark', chain), w.value) : null
}

/** A length the sheet writes (`3.4em`, `calc(8px * 1)`, `0 calc(12px * 1)`) in px at a 14 px font, the default Text
 *  size; `side` picks the inline side of a two-value padding shorthand. */
function px(v: string | null, side = false): number {
  if (v == null) throw new Error('no value')
  let s = v.trim()
  if (side) {
    const parts = s.match(/(?:calc\([^)]*\)|[^\s]+)/g) ?? []
    s = parts[1] ?? parts[0] ?? s
  }
  s = s.replace(/var\(--(?:text|space)-scale\)/g, '1')
  const calc = s.match(/^calc\((.*)\)$/)
  const expr = (calc ? calc[1] : s).replace(/(-?[\d.]+)em/g, (_, n) => String(Number(n) * 14)).replace(/(-?[\d.]+)px/g, '$1')
  if (!/^[\d.\s*+/()-]+$/.test(expr)) throw new Error(`cannot read ${v}`)
  return Function(`return (${expr})`)() as number
}

/** A monospace digit is 0.6 em wide in the app's mono stack (every face in it is within a hair of that). */
const MONO_CH = 0.6 * 14

describe("the log line's report boxes hold a three-character report", () => {
  const lines: [string, El[]][] = [
    ['Phone and CW', [el('div', ['radio-dock']), el('div', ['radio-dock-log'], { 'data-form': 'line' }), el('div', ['log-entry']), el('div', ['le-row']), el('span', ['le-rst-field']), el('input', ['settings-input', 'mono', 'le-rst'])]],
    ['the keyboard screens', [el('div', ['kbd-dock']), el('div', ['kbd-log'], { 'data-form': 'line' }), el('div', ['log-entry']), el('div', ['le-row']), el('span', ['le-rst-field']), el('input', ['settings-input', 'mono', 'le-rst'])]],
  ]
  it.each(lines)('%s', (_, chain) => {
    const width = px(value(chain, 'width', 'inline-size'))
    const padWinner = winnerAt(RULES, 'dark', chain, 'padding', 'padding-inline', 'padding-left')
    const pad = px(value(chain, 'padding', 'padding-inline', 'padding-left'), padWinner?.prop === 'padding')
    const border = 1
    expect(width - 2 * pad - 2 * border, `content width of a ${width} px box with ${pad} px padding`).toBeGreaterThanOrEqual(3 * MONO_CH + 1)
  })
})

describe("the strip's readout shows whole cells only", () => {
  // CW's strip and Phone's with needles; Phone's with bars is one line that gives way whole (below).
  const readout = [el('div', ['cockpit-txstrip']), el('div', ['cockpit-txstrip-readout']), el('div', ['ph-txcontract'])]
  const cell = [...readout, el('span', ['ph-txc-cell'])]
  it('the contract wraps its cells onto a line it does not show', () => {
    expect(value(readout, 'flex-wrap', 'flex-flow')).toBe('wrap')
    expect(value(readout, 'overflow', 'overflow-y')).toBe('hidden')
    expect(value(readout, 'row-gap', 'gap')).toMatch(/^0(px)?(\s|$)/)
  })
  it('one line high, and every cell exactly that high', () => {
    const h = value(readout, 'height', 'block-size')
    expect(h, 'the contract has a height of its own').not.toBeNull()
    expect(value(cell, 'height', 'block-size')).toBe(h)
  })
})

describe("what leaves Phone's strip line, and that SWR and ALC never do", () => {
  const line = (...gone: string[]) => [el('div', ['cockpit-txstrip']), el('div', ['cockpit-txstrip-share', ...gone.map((g) => `txfit-no-${g}`)])]
  const readout = (...gone: string[]) => [...line(...gone), el('div', ['cockpit-txstrip-readout', 'cockpit-txstrip-readout-words']), el('div', ['ph-txcontract'])]
  const cell = (name: string, ...gone: string[]) => [...readout(...gone), el('span', ['ph-txc-cell'], { 'data-txc': name })]
  const meter = (key: string, ...gone: string[]) => [
    ...line(...gone), el('div', ['cockpit-txstrip-meters', 'cockpit-txstrip-meters-words']), el('div', ['ph-txmeters', 'inline', 'strip', 'cockpit-txstrip-meters-grid']),
    el('div', ['ph-txmeter', ...(key.endsWith('Temp') ? ['temp'] : [])], { 'data-meter': key }),
  ]
  const ITEMS: Record<string, (...gone: string[]) => El[]> = {
    ...Object.fromEntries(['power', 'xit', 'split', 'mode', 'freq', 'vox'].map((n) => [n, (...g: string[]) => cell(n, ...g)])),
    po: (...g) => meter('po', ...g), comp: (...g) => meter('comp', ...g), rigTemp: (...g) => meter('rigTemp', ...g), ampTemp: (...g) => meter('ampTemp', ...g),
  }
  const TAKES: Record<string, string[]> = { bars: [], temp: ['rigTemp', 'ampTemp'], po: ['po', 'comp'] }
  const gone = (chain: El[]) => value(chain, 'display') === 'none'

  it.each(STRIP_GIVES.map((g) => [g]))('%s takes its own item off the line and no other', (g) => {
    const taken = Object.keys(ITEMS).filter((n) => gone(ITEMS[n](g)))
    expect(taken.sort()).toEqual([...(TAKES[g] ?? [g])].sort())
    if (g === 'bars') expect(value(line(g), '--txmeter-bar-floor')).toBe('0.5em')
  })
  it('SWR and ALC stand with everything else gone, and the sheet knows no name the list has not', () => {
    for (const key of ['swr', 'alc']) expect(gone(meter(key, ...STRIP_GIVES)), key).toBe(false)
    const named = new Set(RULES.flatMap((r) => [...JSON.stringify(r).matchAll(/txfit-no-([a-z]+)/g)].map((m) => m[1])))
    expect([...named].sort()).toEqual([...STRIP_GIVES].sort())
  })
  it('nothing round the meters scrolls, and the line is never narrower than its first column of them', () => {
    expect(value(line(), 'overflow-x', 'overflow')).toBe('clip')
    for (const box of [meter('swr').slice(0, 3), meter('swr').slice(0, 4)]) expect(value(box, 'overflow', 'overflow-x')).toBeNull()
    expect(value(line(), 'min-width')).toContain('5.8em')
  })
  it('the words for who holds the transmitter have no width of their own there', () => {
    const busy = [...readout(), el('span', ['ph-txc-cell', 'ph-txc-busy'], { 'data-txc': 'busy' })]
    expect(value(busy, 'width')).toBe('0')
    expect(value(busy, 'flex')).toBe('1 1 0')
    // The gap before it is given back, so it is not on the line at all until there is room for it.
    expect(value(busy, 'margin-inline-start')).toContain('-1 *')
  })
})
