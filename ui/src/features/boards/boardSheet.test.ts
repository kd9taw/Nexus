import { ABOVE_THE_EDITOR } from './BoardCanvas'
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { BOARD_GAP_PX, CELL_MIN_EM, HEAD_FILL_ROW } from './boardGrid'
import { HEAD_FILL_MIN_EM } from './boardSchema'
import { WIDGET_CATALOG } from '../widgets/registry'

// THE BOARD GRID'S STRUCTURAL RULES, COMPUTED (cockpit-panes.css, THE BOARD GRID).
//
// The frame, the canvas, a cell and the widget frame are one flat class each, in the structural
// sheet, where cockpit-panes.test.ts already holds every selector to uniform specificity and
// forbids styles.css from naming any of them. With one rule per class and nothing able to
// outrank it, the WINNER of a property is the last declaration of it in that one block. These
// tests compute those winners, shorthands included, and ask of them what the layout contract
// asks of a cockpit shell and its pane region. Nothing here matches CSS text for its own sake,
// and every guard that could pass vacuously is run against a broken sheet to show it bites.

const SHEET = readFileSync(fileURLToPath(new URL('../../cockpit-panes.css', import.meta.url)), 'utf8')
const strip = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, '')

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
    for (const s of sel.split(',')) out.push({ selector: s.trim().replace(/\s+/g, ' '), body: sheet.slice(bodyStart, i - 1) })
    start = i
  }
  return out
}

/** The declarations of a block, in order. */
function decls(body: string): Array<[string, string]> {
  return body
    .split(';')
    .map((d) => /^\s*([a-z-]+)\s*:\s*([^]*?)\s*$/.exec(d))
    .filter((m): m is RegExpExecArray => m != null)
    .map((m) => [m[1], m[2].replace(/\s+/g, ' ')])
}

/** The one block a flat class has in a sheet. Throws unless there is exactly one. */
function block(css: string, cls: string): Array<[string, string]> {
  const own = rules(css).filter((r) => r.selector === `.${cls}`)
  if (own.length !== 1) throw new Error(`.${cls}: expected one rule, found ${own.length}`)
  return decls(own[0].body)
}

/** The winning value of a longhand in a block: its last declaration, or the last shorthand that
 *  resets it, whichever comes later. */
function winner(block: Array<[string, string]>, prop: string): string | null {
  let v: string | null = null
  for (const [p, value] of block) {
    if (p === prop) v = value
    else if (p === 'overflow' && (prop === 'overflow-x' || prop === 'overflow-y')) {
      const parts = value.split(' ')
      v = prop === 'overflow-x' ? parts[0] : (parts[1] ?? parts[0])
    } else if (p === 'flex' && (prop === 'flex-grow' || prop === 'flex-shrink' || prop === 'flex-basis')) {
      const [g = '1', s = '1', b = '0'] = value.split(' ')
      v = prop === 'flex-grow' ? g : prop === 'flex-shrink' ? s : b
    } else if (p === 'inset' && ['top', 'right', 'bottom', 'left'].includes(prop)) v = value
  }
  return v
}

const BOARD = ['board-frame', 'board-head', 'board-canvas', 'board-cell', 'board-widget', 'board-pane'] as const
/** The edit layer's three (cockpit-panes.css, THE EDIT LAYER): one rule each too. */
const EDIT = ['board-edit-cap', 'board-edit-tag', 'board-edit-guide', 'board-palette', 'board-edit-handle', 'board-edit-ghost'] as const
const of = (cls: string, prop: string, css = SHEET) => winner(block(css, cls), prop)

/** A sheet with one declaration of one board rule changed: what a control runs a guard against. */
function broken(cls: string, from: string, to: string): string {
  const at = SHEET.indexOf(`\n.${cls} {`)
  const end = SHEET.indexOf('\n}', at)
  const body = SHEET.slice(at, end)
  if (!body.includes(from)) throw new Error(`.${cls} has no "${from}" to break`)
  return SHEET.slice(0, at) + body.replace(from, to) + SHEET.slice(end)
}

describe('six classes, one rule each', () => {
  it.each(BOARD)('.%s is declared exactly once, as a bare class', (cls) => {
    expect(() => block(SHEET, cls)).not.toThrow()
  })

  it('no other selector in the sheet names a board class: there is no variant to outrank the one rule', () => {
    const naming = rules(SHEET).map((r) => r.selector).filter((s) => /\.board-/.test(s))
    expect(naming.sort()).toEqual([...BOARD, ...EDIT].map((c) => `.${c}`).sort())
  })

  it('no board rule uses !important, the one spelling that would beat the engine’s inline placement', () => {
    for (const cls of [...BOARD, ...EDIT]) for (const [p, v] of block(SHEET, cls)) expect(v, `.${cls} ${p}`).not.toContain('!important')
  })
})

describe('the edit layer: six classes, one rule each, none of them in flow', () => {
  it.each(EDIT)('.%s is declared exactly once, as a bare class', (cls) => {
    expect(() => block(SHEET, cls)).not.toThrow()
  })

  /** Out of flow and inside its containing block's box on all four sides: it can add no size to what holds it and
   *  reach nothing outside it. */
  const overItsBox = (cls: string, css = SHEET) => of(cls, 'position', css) === 'absolute' && ['top', 'right', 'bottom', 'left'].every((side) => of(cls, side, css) === '0')

  it('the cap and the guide are out of flow, over their own box and nothing else: entering edit mode moves no box, and neither can reach the strip or the dock', () => {
    expect(overItsBox('board-edit-cap')).toBe(true)
    expect(overItsBox('board-edit-guide')).toBe(true)
    // What holds each is a containing block and a stacking context of its own: the widget frame the cap, the canvas
    // the guide. So "its own box" is the widget's and the canvas's, both under the strip and the dock.
    expect([of('board-widget', 'position'), of('board-widget', 'isolation')]).toEqual(['relative', 'isolate'])
    expect([of('board-canvas', 'position'), of('board-canvas', 'isolation'), of('board-canvas', 'z-index')]).toEqual(['relative', 'isolate', '0'])
    // The cap clips what it holds: a long name cannot spill out of a narrow widget.
    expect(of('board-edit-cap', 'overflow')).toBe('hidden')
    // The guard bites: a cap in flow, or one let out of its box, is caught.
    expect(overItsBox('board-edit-cap', broken('board-edit-cap', 'position: absolute', 'position: static'))).toBe(false)
    expect(overItsBox('board-edit-cap', broken('board-edit-cap', 'inset: 0', 'inset: -40px 0 0 0'))).toBe(false)
    expect(overItsBox('board-edit-guide', broken('board-edit-guide', 'position: absolute', 'position: fixed'))).toBe(false)
  })

  it('no layer of the editor stands as high in the canvas as the screen’s own table does while its board is edited', () => {
    // The table holds live controls (on Satellites the stop of a running track) and has no cap: nothing the editor
    // draws may lie over it. Each layer's order is the sheet's; the table's is the canvas's own constant.
    const orders = EDIT.map((cls) => Number(of(cls, 'z-index') ?? 0))
    expect(Math.max(...orders)).toBeLessThan(ABOVE_THE_EDITOR)
    expect(Number(of('board-palette', 'z-index')), 'control: the palette is ordered at all').toBeGreaterThan(0)
    // The guard bites: a palette raised to the table's order is caught.
    expect(Number(of('board-palette', 'z-index', broken('board-palette', 'z-index: 3', `z-index: ${ABOVE_THE_EDITOR}`)))).not.toBeLessThan(ABOVE_THE_EDITOR)
  })

  it('the palette is a drawer inside the canvas: out of flow against its right edge, top to bottom, never wider than the canvas, and it scrolls what it cannot show', () => {
    const drawer = (css = SHEET) => of('board-palette', 'position', css) === 'absolute' && ['top', 'right', 'bottom'].every((side) => of('board-palette', side, css) === '0') && /^var\(--board-palette-width, min\(.+, 100%\)\)$/.test(of('board-palette', 'width', css) ?? '')
    expect(drawer()).toBe(true)
    expect(of('board-palette', 'overflow-y')).toBe('auto')
    expect(of('board-palette', 'min-height')).toBe('0')
    // Its level is a number inside the canvas's own stacking context (the canvas is at 0 under the strip and the dock).
    expect(Number(of('board-palette', 'z-index'))).toBeLessThan(4)
    // The guard bites: a drawer fixed to the window, or one wider than the canvas, is caught.
    expect(drawer(broken('board-palette', 'position: absolute', 'position: fixed'))).toBe(false)
    expect(drawer(broken('board-palette', 'width: var(--board-palette-width, min(22em, 100%))', 'width: 22em'))).toBe(false)
  })

  it('a handle is out of flow in its region, placed by data alone, and takes the touch itself', () => {
    expect(of('board-edit-handle', 'position')).toBe('absolute')
    // Its place is inline (measured): the rule gives it none, so no rule can put it anywhere.
    for (const side of ['top', 'right', 'bottom', 'left', 'width', 'height']) expect(of('board-edit-handle', side), side).toBeNull()
    expect(of('board-edit-handle', 'touch-action')).toBe('none')
    expect(Number(of('board-edit-handle', 'z-index'))).toBeLessThan(4)
  })

  it('the ghost of a drag is out of flow, placed by data alone, and takes no pointer', () => {
    expect(of('board-edit-ghost', 'position')).toBe('absolute')
    for (const side of ['top', 'right', 'bottom', 'left', 'width', 'height']) expect(of('board-edit-ghost', side), side).toBeNull()
    expect(of('board-edit-ghost', 'pointer-events')).toBe('none')
    expect(Number(of('board-edit-ghost', 'z-index'))).toBeLessThan(4)
  })

  it('the guide takes no pointer; a cap’s levels stay inside the widget frame’s own stacking context', () => {
    expect(of('board-edit-guide', 'pointer-events')).toBe('none')
    // Small numbers, and they mean nothing outside the widget frame and the canvas (both isolate): the strip and the
    // dock, at 4 in the frame, are over the whole canvas whatever stands in it.
    for (const cls of ['board-edit-cap', 'board-edit-guide']) expect(Number(of(cls, 'z-index')), cls).toBeLessThan(4)
  })

  it('the cap’s one line is its content’s height, no share of the cap’s, and never wraps', () => {
    expect([of('board-edit-tag', 'flex-grow'), of('board-edit-tag', 'flex-shrink')]).toEqual(['0', '0'])
    expect(of('board-edit-tag', 'white-space')).toBe('nowrap')
  })
})

describe('THE FRAME is a bounded column whose own scrolling is the deficit valve', () => {
  it('it is a flex column', () => {
    expect(of('board-frame', 'display')).toBe('flex')
    expect(of('board-frame', 'flex-direction')).toBe('column')
  })

  it('it takes the room it is given and can shrink to it: grow 1 from a zero basis, no floor', () => {
    expect(of('board-frame', 'flex-grow')).toBe('1')
    expect(of('board-frame', 'flex-basis')).toBe('0')
    expect(of('board-frame', 'min-height')).toBe('0')
    expect(of('board-frame', 'min-width')).toBe('0')
  })

  it('the winning overflow-y is auto: past the canvas’s floor the frame scrolls, it never clips', () => {
    expect(of('board-frame', 'overflow-y')).toBe('auto')
  })

  it('it clears what is parked when it scrolls to a focus, with the shells’ own measurements', () => {
    expect(of('board-frame', 'scroll-padding-top')).toBe('var(--cockpit-txstrip-h, 0px)')
    // Phone's and CW's strip writes what can stand at the foot (itself and the dock or its keep row) and that wins;
    // without it, the shells' arms.
    expect(of('board-frame', 'scroll-padding-bottom')).toBe('var(--cockpit-txstrip-foot-h, var(--cockpit-txdock-keep-h, calc(var(--cockpit-ftstrip-park-h, 0px) + var(--board-dock-clear, 0px))))')
  })

  it('…the same two paddings, arm for arm, as the cockpit shells’ own rule in styles.css: FT’s parked line is cleared too', () => {
    const styles = readFileSync(fileURLToPath(new URL('../../styles.css', import.meta.url)), 'utf8')
    const shells = rules(styles).filter((r) => /scroll-padding-bottom\s*:[^;]*--cockpit-txdock-keep-h/.test(r.body))
    expect(shells.length).toBeGreaterThan(0)
    for (const r of shells) {
      const b = decls(r.body)
      // …plus, in FT's arm, the dock the parked line stands above in a frame (a shell's FT has no dock).
      // …and, outermost, the foot a Phone or CW strip writes in a frame (a shell has no such input).
      const frame = of('board-frame', 'scroll-padding-bottom')!
      expect(frame).toContain(' + var(--board-dock-clear, 0px)')
      const foot = /^var\(--cockpit-txstrip-foot-h, (.*)\)$/.exec(frame)
      expect(foot, 'the frame’s outermost arm is the strip’s foot').not.toBeNull()
      expect(winner(b, 'scroll-padding-bottom'), r.selector).toBe(foot![1].replace('calc(var(--cockpit-ftstrip-park-h, 0px) + var(--board-dock-clear, 0px))', 'var(--cockpit-ftstrip-park-h, 0px)'))
      expect(winner(b, 'scroll-padding-top'), r.selector).toBe(of('board-frame', 'scroll-padding-top'))
    }
  })

  it('the valve guard bites: a frame that clips fails it (control)', () => {
    expect(of('board-frame', 'overflow-y', broken('board-frame', 'overflow-y: auto', 'overflow-y: hidden'))).not.toBe('auto')
    // …and a shorthand written after the longhand wins, as it does in a browser.
    expect(of('board-frame', 'overflow-y', broken('board-frame', 'scroll-padding-top', 'overflow: hidden;\n  scroll-padding-top'))).toBe('hidden')
  })
})

/** A value as it computes INSIDE a board frame: a `var(--board-…, fallback)` the frame's rule sets reads that; one it
 *  does not set (the measured ones, written inline) reads `measured[name]`, or its fallback. */
function inFrame(value: string | null, measured: Record<string, string> = {}, css = SHEET): string {
  return (value ?? '').replace(/var\((--board-[a-z-]+), ([^()]+)\)/g, (_m, name: string, fallback: string) => of('board-frame', name, css) ?? measured[name] ?? fallback)
}
/** The same value outside any board frame: every such variable is unset. */
const outside = (value: string | null) => (value ?? '').replace(/var\(--board-[a-z-]+, ([^()]+)\)/g, '$1')

describe('FT’S STRIP PARKS ABOVE THE FRAME’S DOCK, and outranks it only where the two must meet', () => {
  it('its sticky offset includes the dock’s height the frame measures: the parked line stands above the dock', () => {
    const bottom = of('cockpit-ftstrip', 'bottom')
    expect(inFrame(bottom, { '--board-dock-h': '83px' })).toBe('calc(83px - var(--cockpit-ftstrip-rest, 0px))')
    expect(of('cockpit-ftstrip', 'position')).toBe('sticky')
  })

  it('with room for both it keeps the dock’s level: the dock, later in the frame, hides the rest of the strip under the line', () => {
    expect(Number(inFrame(of('cockpit-ftstrip', 'z-index')))).toBe(Number(of('cockpit-txdock', 'z-index')))
  })

  it('on a frame too short for both, the level the frame writes puts it over the dock, and over a dock lifted for its macro editor', () => {
    const strip = Number(inFrame(of('cockpit-ftstrip', 'z-index'), { '--board-ftstrip-z': '6' }))
    expect(strip).toBeGreaterThan(Number(of('cockpit-txdock', 'z-index')))
    expect(strip).toBeGreaterThan(Number(of('cockpit-txdock-editing', 'z-index')))
  })

  it('outside a frame both compute to what they always were: the foot of the scrollport, at the dock’s level', () => {
    expect(outside(of('cockpit-ftstrip', 'bottom'))).toBe('calc(0px - var(--cockpit-ftstrip-rest, 0px))')
    expect(Number(outside(of('cockpit-ftstrip', 'z-index')))).toBe(Number(of('cockpit-txdock', 'z-index')))
  })

  it('a focus clears the parked line AND the dock under it: the frame’s scroll padding adds the dock’s rendered height', () => {
    const pad = inFrame(of('board-frame', 'scroll-padding-bottom'), { '--board-dock-clear': '146px' })
    expect(pad).toBe('var(--cockpit-txstrip-foot-h, var(--cockpit-txdock-keep-h, calc(var(--cockpit-ftstrip-park-h, 0px) + 146px)))')
  })

  it('the frame’s rule sets none of the three inputs: they are measured, and written inline by the frame, per window', () => {
    for (const name of ['--board-ftstrip-z', '--board-dock-h', '--board-dock-clear']) expect(of('board-frame', name), name).toBeNull()
  })

  it('the guard bites: an offset without the dock does not carry it (control)', () => {
    const offset = broken('cockpit-ftstrip', 'calc(var(--board-dock-h, 0px) - var(--cockpit-ftstrip-rest, 0px))', 'calc(-1 * var(--cockpit-ftstrip-rest, 0px))')
    expect(inFrame(of('cockpit-ftstrip', 'bottom', offset), { '--board-dock-h': '83px' })).not.toContain('83px')
  })
})

describe('THE CANVAS can never overlap the transmit strip or the dock', () => {
  /** In flow, its own scroller, a stacking context at level 0. */
  function contained(css: string): boolean {
    const position = of('board-canvas', 'position', css)
    return (
      (position === 'relative' || position === 'static' || position == null) &&
      of('board-canvas', 'overflow-y', css) === 'auto' &&
      ['hidden', 'auto', 'clip'].includes(of('board-canvas', 'overflow-x', css) ?? '') &&
      of('board-canvas', 'isolation', css) === 'isolate' &&
      of('board-canvas', 'z-index', css) === '0'
    )
  }

  it('it is in flow, scrolls its own overflow both ways, and is a stacking context at level 0', () => {
    expect(contained(SHEET)).toBe(true)
  })

  it('every surface that holds a stop control stacks above it', () => {
    for (const surface of ['cockpit-txstrip', 'cockpit-txdock', 'cockpit-ftstrip']) {
      const z = Number(inFrame(of(surface, 'z-index')))
      expect(z, `.${surface} z-index`).toBeGreaterThan(Number(of('board-canvas', 'z-index')))
    }
  })

  it('no board rule takes a box out of flow, lifts it, or moves it: nothing in the grid can leave its place', () => {
    for (const cls of BOARD) {
      const b = block(SHEET, cls)
      expect(['relative', 'static', null], `.${cls} position`).toContain(winner(b, 'position'))
      expect(Number(winner(b, 'z-index') ?? 0), `.${cls} z-index`).toBeLessThanOrEqual(0)
      for (const prop of ['top', 'right', 'bottom', 'left', 'transform', 'translate', 'float']) expect(winner(b, prop), `.${cls} ${prop}`).toBeNull()
      for (const [p, v] of b) if (p.startsWith('margin')) expect(v.trim().startsWith('-'), `.${cls} ${p}: ${v}`).toBe(false)
    }
  })

  it('the containment guard bites: a canvas that does not scroll, is lifted, or is out of flow fails it (controls)', () => {
    expect(contained(broken('board-canvas', 'overflow-y: auto', 'overflow-y: visible'))).toBe(false)
    expect(contained(broken('board-canvas', 'z-index: 0', 'z-index: 9'))).toBe(false)
    expect(contained(broken('board-canvas', 'isolation: isolate', 'isolation: auto'))).toBe(false)
    expect(contained(broken('board-canvas', 'position: relative', 'position: absolute'))).toBe(false)
  })
})

describe('THE CANVAS is the frame’s one grower, and its floor is legal', () => {
  it('it grows from a zero basis, so it is what is left over between the strip and the dock', () => {
    expect(of('board-canvas', 'flex-grow')).toBe('1')
    expect(of('board-canvas', 'flex-shrink')).toBe('1')
    expect(of('board-canvas', 'flex-basis')).toBe('0')
  })

  it('its floor yields to a share of a short window, and the box above it scrolls', () => {
    const m = /^min\((\d+)em, calc\((0?\.\d+) \* var\(--vh-eff\)\)\)$/.exec(of('board-canvas', 'min-height') ?? '')
    expect(m, 'an em floor capped at a share of the effective height').not.toBeNull()
    expect(Number(m![2])).toBeLessThanOrEqual(0.3)
    // A floor is legal only under a scroller: the frame.
    expect(of('board-frame', 'overflow-y')).toBe('auto')
  })

  it('it is a grid whose tracks are the engine’s two custom properties and nothing else', () => {
    expect(of('board-canvas', 'display')).toBe('grid')
    expect(of('board-canvas', 'grid-template-columns')).toBe('var(--board-cols, minmax(0, 1fr))')
    expect(of('board-canvas', 'grid-template-rows')).toBe('var(--board-rows, none)')
  })

  it('it resets the two knobs a pane region hands its frames, so a canvas inside one inherits neither', () => {
    // `initial` on a custom property is "not set": every `var(--knob, stock)` under the canvas reads its stock.
    expect(of('board-canvas', '--cockpit-pane-flex')).toBe('initial')
    expect(of('board-canvas', '--cockpit-fill-min')).toBe('initial')
  })

  it('with nothing laid out yet it is one shrinkable column of content-height rows that scrolls: never a clip', () => {
    expect(of('board-canvas', 'grid-template-columns')).toMatch(/, minmax\(0, 1fr\)\)$/)
    expect(of('board-canvas', 'grid-auto-rows')).toBe('auto')
    expect(of('board-canvas', 'overflow-y')).toBe('auto')
  })

  it('the feeds’ row floor yields too, and stands under the canvas’s scroller', () => {
    const m = /^min\((\d+)em, calc\((0?\.\d+) \* var\(--vh-eff\)\)\)$/.exec(of('board-frame', '--board-row-min') ?? '')
    expect(m).not.toBeNull()
    expect(of('board-canvas', 'overflow-y')).toBe('auto')
  })

  it('the sheet and the engine agree on the gap and on a column’s useful minimum', () => {
    // The frame's gap is the engine's unless a host hands it one (`--free-board-gap`), and a host may only hand
    // it a SMALLER one: the engine counts a row's room with its own gap, so a tighter sheet leaves it room to
    // spare, and a wider one would have it place a column that does not fit.
    expect(of('board-frame', '--board-gap')).toBe(`var(--free-board-gap, ${BOARD_GAP_PX}px)`)
    const handed = rules(SHEET).flatMap((r) => [...r.body.matchAll(/--free-board-gap:\s*([\d.]+)px/g)].map((m) => Number(m[1])))
    expect(handed.length, 'control: the Conditions screen hands the frame its gap').toBeGreaterThan(0)
    for (const px of handed) expect(px).toBeLessThanOrEqual(BOARD_GAP_PX)
    expect(of('board-frame', '--board-col-min')).toBe(`${CELL_MIN_EM}em`)
    expect(of('board-canvas', 'gap')).toBe(`var(--board-gap, ${BOARD_GAP_PX}px)`)
  })
})

describe('THE HEAD is its own height, above the strip, and its fill rows are clamped to the window', () => {
  it('it is its own height: neither grows nor shrinks, so the strip’s place is the head’s height and nothing else', () => {
    expect([of('board-head', 'flex-grow'), of('board-head', 'flex-shrink'), of('board-head', 'flex-basis')]).toEqual(['0', '0', 'auto'])
    expect(of('board-head', 'min-width')).toBe('0')
  })

  it('it is the canvas’s grid: the engine’s two custom properties, the board’s gap, the content-height knob reset', () => {
    expect(of('board-head', 'display')).toBe('grid')
    for (const prop of ['grid-template-columns', 'grid-template-rows', 'grid-auto-rows', 'gap', '--cockpit-pane-flex']) {
      expect(of('board-head', prop), prop).toBe(of('board-canvas', prop))
    }
    // No floor knob: a floor is legal only where something scrolls behind it, and the head does not scroll.
    expect(of('board-head', '--cockpit-fill-min')).toBeNull()
  })

  it('it never scrolls itself (its deficit is the frame’s valve) and clips only sideways, making no scroller', () => {
    expect(of('board-head', 'overflow-y')).toBe('visible')
    expect(of('board-head', 'overflow-x')).toBe('clip')
  })

  it('it is a stacking context at level 0, under every surface that holds a stop control', () => {
    expect([of('board-head', 'isolation'), of('board-head', 'z-index'), of('board-head', 'position')]).toEqual(['isolate', '0', 'relative'])
    for (const surface of ['cockpit-txstrip', 'cockpit-txdock', 'cockpit-ftstrip']) {
      expect(Number(inFrame(of(surface, 'z-index'))), surface).toBeGreaterThan(0)
    }
  })

  it('its fill row is the stored height clamped on every resize: at least 5em, at most the cap’s share of the effective height, and never under its measured picture floor', () => {
    const m = /^max\(clamp\((\d+)em, var\(--board-head-fill, [\d.]+em\), calc\(var\(--board-head-fill-cap, (0?\.\d+)\) \* var\(--vh-eff\)\)\), var\(--board-head-floor, 0px\)\)$/.exec(of('board-head', '--board-head-fill-h') ?? '')
    expect(m, 'a clamp of the stored em between 5em and a share of --vh-eff, under a max() with the measured floor').not.toBeNull()
    expect(Number(m![1])).toBe(HEAD_FILL_MIN_EM)
    expect(Number(m![2])).toBeLessThanOrEqual(0.3)
    // The engine writes the fill rows as this variable, so the clamp is what every fill row is.
    expect(HEAD_FILL_ROW).toBe('var(--board-head-fill-h)')
  })

  it('the guard bites: a head that grows, scrolls or is lifted fails (controls)', () => {
    expect(of('board-head', 'flex-grow', broken('board-head', 'flex: 0 0 auto', 'flex: 1 1 0'))).toBe('1')
    expect(of('board-head', 'overflow-y', broken('board-head', 'overflow-y: visible', 'overflow-y: auto'))).toBe('auto')
    expect(of('board-head', 'z-index', broken('board-head', 'z-index: 0', 'z-index: 9'))).toBe('9')
  })
})

describe('THE CELL is a rectangle of tracks and the interposed scroller', () => {
  it('its placement is the engine’s two custom properties', () => {
    expect(of('board-cell', 'grid-column')).toBe('var(--board-cell-col, auto)')
    expect(of('board-cell', 'grid-row')).toBe('var(--board-cell-row, auto)')
  })

  it('it can always shrink to its tracks, and scrolls what does not fit', () => {
    expect(of('board-cell', 'min-height')).toBe('0')
    expect(of('board-cell', 'min-width')).toBe('0')
    expect(of('board-cell', 'overflow-y')).toBe('auto')
  })

  it('it declares no size of its own: no width, height, cap or flex', () => {
    for (const prop of ['width', 'height', 'max-height', 'max-width', 'flex-grow', 'flex-basis', 'flex-shrink', 'aspect-ratio']) {
      expect(of('board-cell', prop), prop).toBeNull()
    }
  })

  it('it lays its stack of widget frames out in a column with the board’s gap, which is what each frame’s inline role is read against', () => {
    expect(of('board-cell', 'display')).toBe('flex')
    expect(of('board-cell', 'flex-direction')).toBe('column')
    expect(of('board-cell', 'gap')).toBe(of('board-canvas', 'gap'))
  })

  it('the scroller guard bites: a cell that clips fails it (control)', () => {
    expect(of('board-cell', 'overflow-y', broken('board-cell', 'overflow-y: auto', 'overflow-y: hidden'))).toBe('hidden')
  })
})

describe('THE WIDGET FRAME declares no size: its role arrives inline, from the catalogue', () => {
  const SIZING = ['width', 'height', 'min-height', 'max-height', 'max-width', 'flex-grow', 'flex-shrink', 'flex-basis', 'overflow-x', 'overflow-y', 'aspect-ratio', 'grid-column', 'grid-row']

  it('no sizing property has a winner on it', () => {
    for (const prop of SIZING) expect(of('board-widget', prop), prop).toBeNull()
  })

  it('it may shrink to its cell’s width', () => {
    expect(of('board-widget', 'min-width')).toBe('0')
  })

  it('it is the containing block and the stacking context of what its widget draws', () => {
    expect(of('board-widget', 'position')).toBe('relative')
    expect(of('board-widget', 'isolation')).toBe('isolate')
  })

  it('the no-size guard bites: a floor on the widget frame is seen (control)', () => {
    const css = broken('board-widget', 'min-width: 0', 'min-width: 0;\n  min-height: 10em')
    expect(of('board-widget', 'min-height', css)).toBe('10em')
    const flexed = broken('board-widget', 'min-width: 0', 'min-width: 0;\n  flex: 1 1 0')
    expect(of('board-widget', 'flex-grow', flexed)).toBe('1')
  })
})

describe('THE PANE BOX fills its widget frame and hands the pane all of it, scrolling, never clipping', () => {
  it('it grows into its widget frame and may shrink to it', () => {
    expect(of('board-pane', 'flex-grow')).toBe('1')
    expect(of('board-pane', 'min-height')).toBe('0')
    expect(of('board-pane', 'min-width')).toBe('0')
  })

  it('it is a one-track grid whose track is its whole content box, so the pane in it fills it both ways', () => {
    expect(of('board-pane', 'display')).toBe('grid')
    expect(of('board-pane', 'grid-template-columns')).toBe('minmax(0, 1fr)')
    expect(of('board-pane', 'grid-template-rows')).toBe('minmax(0, 1fr)')
  })

  it('the winning overflow-y is auto: a head taller than a short box scrolls into view', () => {
    expect(of('board-pane', 'overflow-y')).toBe('auto')
  })

  it('the fill guard bites: a pane box that clips, or that keeps a content-height track, is seen (controls)', () => {
    expect(of('board-pane', 'overflow-y', broken('board-pane', 'overflow-y: auto', 'overflow-y: hidden'))).toBe('hidden')
    expect(of('board-pane', 'grid-template-rows', broken('board-pane', 'grid-template-rows: minmax(0, 1fr)', 'grid-template-rows: auto'))).toBe('auto')
  })
})

describe('THE MAP’S PANEL fills its widget frame, over a least height that yields on a short window', () => {
  it('it grows into its widget frame and may shrink to it', () => {
    expect(of('section-map', 'flex-grow')).toBe('1')
    expect(of('section-map', 'min-height')).toBe('0')
    expect(of('section-map', 'min-width')).toBe('0')
  })

  it('its least height is the frame’s, and the screens that lay their own map out keep the widget’s', () => {
    expect(WIDGET_CATALOG.get('conditionsMap')?.minHeightKnob).toBe('--board-map-floor')
    expect(of('board-frame', '--board-map-floor')).toBe('var(--free-board-map-floor, min(22em, calc(0.375 * var(--vh-eff))))')
    for (const screen of ['conditions-screen', 'section-board']) expect(of(screen, '--free-board-map-floor'), screen).toBe('0px')
  })

  it('the fill guard bites: a map as tall as its own bars is seen (control)', () => {
    expect(of('section-map', 'flex-grow', broken('section-map', 'flex: 1 1 auto', 'flex: 0 1 auto'))).toBe('0')
  })
})
