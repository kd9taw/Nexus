import { describe, it, expect } from 'vitest'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

// THE SIMPLE LAYOUT'S STRUCTURAL RULES, COMPUTED (cockpit-panes.css, THE SIMPLE LAYOUT'S SHEETS; styles.css, the
// control-floor token; components/ftStrip.css and ftDock.css, the Simple forms).
//
// The sheets are flat classes in the structural sheet, one rule each, so the WINNER of a property is the last
// declaration of it in that one block. These tests compute those winners and ask of them what the layout contract
// asks: out of flow, capped by a measured room that falls back to nothing, no `vh`, never a state variant. The token
// is resolved in both layouts. Nothing here matches CSS text for its own sake, and every guard that could pass
// vacuously is run against a broken sheet to show it bites.

const read = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8')
const strip = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '')
const SHEET = read('../../cockpit-panes.css')
const STYLES = read('../../styles.css')

interface Rule {
  selector: string
  body: string
}
function rules(css: string): Rule[] {
  const out: Rule[] = []
  const sheet = strip(css)
  let i = 0
  let start = 0
  while (i < sheet.length) {
    if (sheet[i] !== '{') {
      i++
      continue
    }
    const sel = sheet.slice(start, i).trim()
    let depth = 1
    const bodyStart = ++i
    while (i < sheet.length && depth > 0) {
      if (sheet[i] === '{') depth++
      else if (sheet[i] === '}') depth--
      i++
    }
    const body = sheet.slice(bodyStart, i - 1)
    if (sel.startsWith('@')) out.push(...rules(body))
    else for (const s of sel.split(',')) out.push({ selector: s.trim().replace(/\s+/g, ' '), body })
    start = i
  }
  return out
}
const decls = (body: string): Array<[string, string]> =>
  body
    .split(';')
    .map((d) => /^\s*([a-z-]+)\s*:\s*([^]*?)\s*$/.exec(d))
    .filter((m): m is RegExpExecArray => m != null)
    .map((m) => [m[1], m[2].replace(/\s+/g, ' ')])
function block(css: string, cls: string): Array<[string, string]> {
  const own = rules(css).filter((r) => r.selector === `.${cls}`)
  if (own.length !== 1) throw new Error(`.${cls}: expected one rule, found ${own.length}`)
  return decls(own[0].body)
}
const of = (cls: string, prop: string, css = SHEET) => block(css, cls).filter(([p]) => p === prop).pop()?.[1] ?? null
function broken(cls: string, from: string, to: string): string {
  const at = SHEET.indexOf(`\n.${cls} {`)
  const end = SHEET.indexOf('\n}', at)
  const body = SHEET.slice(at, end)
  if (!body.includes(from)) throw new Error(`.${cls} has no "${from}" to break`)
  return SHEET.slice(0, at) + body.replace(from, to) + SHEET.slice(end)
}

const SHEETS = ['frame-sheet', 'frame-sheet-top', 'frame-sheet-bottom', 'frame-drawer', 'panel-sheet', 'panel-sheet-closed'] as const
const ALL = [...SHEETS, 'radio-dock-cw-simple'] as const

describe('one flat rule each, and styles.css names none of them', () => {
  it.each(ALL)('.%s is declared exactly once, as a bare class', (cls) => {
    expect(() => block(SHEET, cls)).not.toThrow()
  })

  it('no other selector in the structural sheet names one: there is no variant to outrank the one rule', () => {
    const naming = rules(SHEET).map((r) => r.selector).filter((s) => ALL.some((c) => new RegExp(`\\.${c}(?![a-z0-9-])`).test(s)))
    expect(naming.sort()).toEqual(ALL.map((c) => `.${c}`).sort())
  })

  it('styles.css declares no rule on any of them (the fence)', () => {
    const hits = rules(STYLES).map((r) => r.selector).filter((s) => ALL.some((c) => new RegExp(`\\.${c}(?![a-z0-9-])`).test(s)))
    expect(hits).toEqual([])
  })

  it('none uses !important, a viewport unit or a size media query', () => {
    for (const cls of ALL) for (const [p, v] of block(SHEET, cls)) {
      expect(v, `.${cls} ${p}`).not.toContain('!important')
      expect(/\d(vh|vw|dvh|svh|lvh)\b/.test(v), `.${cls} ${p}: ${v}`).toBe(false)
    }
  })
})

describe('AN ANCHORED SHEET is out of the flow and capped by the measured room', () => {
  /** Out of flow, across its anchor, and no taller than the measured room, which is nothing until it is measured. */
  const capped = (css = SHEET) =>
    of('frame-sheet', 'position', css) === 'absolute' &&
    of('frame-sheet', 'left', css) === '0' &&
    of('frame-sheet', 'right', css) === '0' &&
    of('frame-sheet', 'max-height', css) === 'var(--sheet-room, 0px)' &&
    of('frame-sheet', 'height', css) == null &&
    of('frame-sheet', 'min-height', css) == null &&
    of('frame-sheet', 'overflow-y', css) === 'auto'

  it('it is absolute, spans its anchor, scrolls what the room does not hold, and has no height of its own', () => {
    expect(capped()).toBe(true)
  })

  it('WITH NO MEASUREMENT IT HAS NO HEIGHT: the cap’s fallback is zero', () => {
    expect(of('frame-sheet', 'max-height')).toMatch(/^var\(--sheet-room, 0px\)$/)
  })

  it('under the strip it hangs from the strip’s foot; on the dock it stands on the dock’s top: never inside either’s box', () => {
    expect(of('frame-sheet-top', 'top')).toBe('100%')
    expect(of('frame-sheet-bottom', 'bottom')).toBe('100%')
    for (const cls of ['frame-sheet-top', 'frame-sheet-bottom']) expect(block(SHEET, cls).map(([p]) => p), cls).toHaveLength(1)
  })

  it('its anchors are containing blocks: the strip and the dock are sticky', () => {
    for (const cls of ['cockpit-ftstrip', 'cockpit-txdock']) expect(of(cls, 'position'), cls).toBe('sticky')
  })

  it('the guard bites: a sheet in flow, with a height of its own, or with a cap that guesses, fails (controls)', () => {
    expect(capped(broken('frame-sheet', 'position: absolute', 'position: static'))).toBe(false)
    expect(capped(broken('frame-sheet', 'max-height: var(--sheet-room, 0px)', 'max-height: var(--sheet-room, 40vh)'))).toBe(false)
    expect(capped(broken('frame-sheet', 'max-height: var(--sheet-room, 0px)', 'max-height: none'))).toBe(false)
    expect(capped(broken('frame-sheet', 'overflow-y: auto', 'overflow-y: visible'))).toBe(false)
  })
})

describe('A DRAWER AND A PANEL’S TOOLS stay inside the box they stand in', () => {
  const inside = (cls: string, css = SHEET) =>
    of(cls, 'position', css) === 'absolute' && of(cls, 'top', css) === '0' && of(cls, 'left', css) === '0' && of(cls, 'right', css) === '0' && of(cls, 'max-height', css) === '100%' && of(cls, 'overflow-y', css) === 'auto'

  it.each(['frame-drawer', 'panel-sheet'])('.%s is out of the flow, at the top of its box, no taller than it, and scrolls', (cls) => {
    expect(inside(cls)).toBe(true)
  })

  it('what holds each is a containing block and a stacking context under the strip and the dock', () => {
    // The drawer is a child of the canvas; a panel's tools stand in its widget frame.
    expect([of('board-canvas', 'position'), of('board-canvas', 'isolation'), of('board-canvas', 'z-index')]).toEqual(['relative', 'isolate', '0'])
    expect([of('board-widget', 'position'), of('board-widget', 'isolation')]).toEqual(['relative', 'isolate'])
    // Their own levels mean nothing outside those two contexts; the strip and the dock stand at 4 in the frame.
    for (const cls of ['frame-drawer', 'panel-sheet']) expect(Number(of(cls, 'z-index')), cls).toBeLessThan(4)
  })

  it('a panel’s tools closed take no box at all', () => {
    expect(block(SHEET, 'panel-sheet-closed')).toEqual([['display', 'none']])
    // After `.panel-sheet`, so it wins by order alone (equal specificity).
    expect(SHEET.indexOf('\n.panel-sheet-closed {')).toBeGreaterThan(SHEET.indexOf('\n.panel-sheet {'))
  })

  it('the guard bites: a drawer let out of the canvas, or taller than it, fails (controls)', () => {
    expect(inside('frame-drawer', broken('frame-drawer', 'position: absolute', 'position: fixed'))).toBe(false)
    expect(inside('frame-drawer', broken('frame-drawer', 'max-height: 100%', 'max-height: none'))).toBe(false)
    expect(inside('panel-sheet', broken('panel-sheet', 'top: 0', 'top: -40px'))).toBe(false)
  })
})

describe('CW’S DOCK IN SIMPLE is the same four areas in another arrangement', () => {
  const areas = (cls: string) => [...new Set((of(cls, 'grid-template-areas') ?? '').replace(/'/g, ' ').split(/\s+/).filter(Boolean))].sort()

  it('it names exactly the areas Full’s grid names: no child of the dock loses its place', () => {
    expect(areas('radio-dock-cw-simple')).toEqual(areas('radio-dock-cw'))
    expect(areas('radio-dock-cw-simple')).toEqual(['keys', 'log', 'send'])
  })

  it('the keys take the whole first row; the send line (the keep row) and the log line share the second', () => {
    expect(of('radio-dock-cw-simple', 'grid-template-areas')).toBe("'keys keys' 'send log'")
  })

  it('it comes after Full’s grid, sets no display and no position: it wins by order, and a folded dock is still no box', () => {
    expect(SHEET.indexOf('\n.radio-dock-cw-simple {')).toBeGreaterThan(SHEET.indexOf('\n.radio-dock-cw {'))
    for (const prop of ['display', 'position', 'z-index', 'overflow', 'overflow-y']) expect(of('radio-dock-cw-simple', prop), prop).toBeNull()
  })

  it('its columns can always shrink (minmax(0, …)), as every grid grower here must', () => {
    expect(of('radio-dock-cw-simple', 'grid-template-columns')).toBe('minmax(0, 1fr) minmax(0, 1fr)')
  })
})

describe('THE CONTROL-FLOOR TOKEN: 36 px for a transmit control in Simple, and nothing changed in Full', () => {
  const all = rules(STYLES)
  const setters = all.filter((r) => decls(r.body).some(([p]) => p === '--tx-ctl-min' || p === '--ctl-min'))

  it('one rule sets it: Simple, at the window’s md class and wider', () => {
    expect(setters.map((r) => r.selector)).toEqual([":root[data-layout='simple']:not([data-viewport='xs']):not([data-viewport='sm'])"])
    expect(Object.fromEntries(decls(setters[0].body))).toEqual({ '--tx-ctl-min': '36px', '--ctl-min': '32px' })
  })

  it('no component sheet sets it either: the layout is its one writer', () => {
    for (const f of ['../../cockpit-panes.css', '../../components/ftStrip.css', '../../components/ftDock.css', '../../components/frameSheet.css', '../../components/radioScreen.css', '../widgets/ft/radioLine.css'])
      expect(rules(read(f)).some((r) => decls(r.body).some(([p]) => p === '--tx-ctl-min' || p === '--ctl-min')), f).toBe(false)
  })

  /** A declaration's value with the token resolved for a layout. */
  const resolve = (v: string, simple: boolean) => v.replace(/var\(--tx-ctl-min, ([^)]+)\)/, (_m, fallback: string) => (simple ? '36px' : fallback))
  const minHeight = (selector: string) => {
    const own = all.filter((r) => r.selector === selector)
    const v = own.flatMap((r) => decls(r.body)).filter(([p]) => p === 'min-height').pop()?.[1]
    if (v == null) throw new Error(`${selector}: no min-height`)
    return v
  }

  it('`.op-btn`: 32 px in Full, as it always was; 36 px in Simple', () => {
    expect(resolve(minHeight('.op-btn'), false)).toBe('32px')
    expect(resolve(minHeight('.op-btn'), true)).toBe('36px')
  })

  it('the TX cluster’s buttons (`.cq-txctl .op-btn`): no floor in Full, as it always was; 36 px in Simple', () => {
    expect(resolve(minHeight('.cq-txctl .op-btn'), false)).toBe('0')
    expect(resolve(minHeight('.cq-txctl .op-btn'), true)).toBe('36px')
  })

  it('the guard bites: a floor that ignores the token resolves the same in both layouts (control)', () => {
    expect(resolve('32px', true)).toBe(resolve('32px', false))
  })
})

describe('FT’S STRIP AND DOCK SHEETS: no rule Full reads was edited, and every added rule is under a Simple form', () => {
  const MARK = "/* ── THE SIMPLE LAYOUT'S FORMS"
  // The sheets as they stood before the Simple forms were added (sha-256 of the whole file then: main at 6615956cf,
  // the tree the Simple layout was merged onto). ftStrip.css's was taken again when both layouts' strips gave the whole
  // callsign its room (#750), a change to Full's own rules, when the note cell's words were given a second row, when the
  // note cell took the line that says no power goes out, and when it took the one that says FT2 on Deep runs late.
  const BEFORE: Record<string, string> = {
    'ftStrip.css': '4cb12512a926a132dd022e84eb1e0ffe7908379ee2fb7ea731294494fd050b8f',
    'ftDock.css': 'ef040897125fc79a14f827e39a12df31c32fe04b40d56c2c15d8c443ae098bd9',
  }
  /** What a rule added for Simple may be keyed on: a Simple form's attribute, or a class only a Simple form draws. */
  const SIMPLE_ONLY = /\[data-(strip|dock)-form='(simple|simpleTwo|simpleRows)'\]|\.ftstrip-more\b|\.ftstrip-sheet\b|\[data-w='(msgSimple|more)'\]|\.ftdock-sheet\b/

  it.each(Object.keys(BEFORE))('%s: everything above the Simple section is byte for byte what it was', (f) => {
    const css = read(`../../components/${f}`)
    const at = css.indexOf(MARK)
    expect(at, 'the Simple section’s heading').toBeGreaterThan(0)
    expect(createHash('sha256').update(css.slice(0, at)).digest('hex')).toBe(BEFORE[f])
  })

  it.each(Object.keys(BEFORE))('%s: every rule of the Simple section is keyed on a Simple form or a Simple-only class', (f) => {
    const css = read(`../../components/${f}`)
    const added = rules(css.slice(css.indexOf(MARK)))
    expect(added.length).toBeGreaterThan(5)
    expect(added.map((r) => r.selector).filter((s) => !SIMPLE_ONLY.test(s))).toEqual([])
  })

  it('the guard bites: a rule on a class Full draws is seen (control)', () => {
    expect(SIMPLE_ONLY.test('.cockpit-ftstrip .ftstrip-arm > .op-btn')).toBe(false)
    expect(SIMPLE_ONLY.test('.ft-dock .ftdock-fire')).toBe(false)
  })
})
