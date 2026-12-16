// @vitest-environment jsdom
//
// HOVER DOES NOT REPAINT A LIT FILTER CHIP, AND DOES NOT LIGHT AN IDLE ONE (#680).
//
// The Band Activity / Call Roster filter chips (`.od-chip`) take an accent border on hover. A lit
// chip (`.od-chip.active`) keeps its selection border under the pointer: the two rules tie on
// specificity and `.active` wins on source order. When the hover rule learned to skip a disabled
// chip (−B4 under B4), writing it as `:hover:not(:disabled)` raised it one class above `.active`,
// so every lit chip took the accent border on hover. The exclusion now sits in `:where()`, which
// adds nothing to the score.
//
// Resolved the way the other style guards do (cssCascade.testkit): which rule WINS the property,
// not whether a declaration exists. The hover state is jsdom's own: its selector engine matches
// `:hover` on the target of the last mouse event, so a `mouseover` puts a chip under the pointer.
// Every token the chip rules paint with is given its own sentinel colour, so the resolved value
// names the rule that won: in the shipped themes `--sel-ink` and `--text` can resolve alike, which
// would hide a wrong winner.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { css, loadSheets, TOKENS } from './cssCascade.testkit'

const SENTINELS: Record<string, string> = {
  '--border': 'rgb(1, 0, 0)',
  '--accent': 'rgb(2, 0, 0)',
  '--text': 'rgb(3, 0, 0)',
  '--text-dim': 'rgb(4, 0, 0)',
  '--sel-border': 'rgb(5, 0, 0)',
  '--sel-ink': 'rgb(6, 0, 0)',
}
const saved = new Map<string, string | undefined>()

beforeAll(() => {
  loadSheets()
  for (const [name, value] of Object.entries(SENTINELS)) {
    saved.set(name, TOKENS.get(name))
    TOKENS.set(name, value)
  }
})
afterAll(() => {
  for (const [name, prev] of saved) {
    if (prev === undefined) TOKENS.delete(name)
    else TOKENS.set(name, prev)
  }
})

/** A chip as OperateDecodes renders it, inside its `.od-filters` group. */
function chip(className: string, disabled = false): HTMLButtonElement {
  const group = document.createElement('div')
  group.className = 'od-filters'
  const b = document.createElement('button')
  b.type = 'button'
  b.className = className
  b.disabled = disabled
  group.appendChild(b)
  document.body.appendChild(group)
  return b
}

/** Put the pointer on `el` (or nowhere, on the body) and confirm jsdom agrees it is hovered. */
function hover(el: Element | null) {
  document.body.matches(':hover') // the engine starts tracking mouse events on its first match
  ;(el ?? document.body).dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
}

const paint = (el: Element) => ({ border: css(el, 'border-color'), color: css(el, 'color') })

describe('filter chip hover', () => {
  it('lights an idle, live chip (the hover rule is reachable)', () => {
    const idle = chip('od-chip')
    hover(null)
    const before = paint(idle)
    hover(idle)
    expect(idle.matches(':hover')).toBe(true)
    expect(paint(idle)).not.toEqual(before)
    expect(paint(idle)).toEqual({ border: SENTINELS['--accent'], color: SENTINELS['--text'] })
  })

  it('leaves a lit chip on its selection border and ink', () => {
    const lit = chip('od-chip active')
    hover(null)
    expect(paint(lit)).toEqual({ border: SENTINELS['--sel-border'], color: SENTINELS['--sel-ink'] })
    hover(lit)
    expect(lit.matches(':hover')).toBe(true)
    expect(paint(lit)).toEqual({ border: SENTINELS['--sel-border'], color: SENTINELS['--sel-ink'] })
  })

  it('leaves a disabled chip (−B4 under B4) idle under the pointer', () => {
    const off = chip('od-chip od-b4', true)
    hover(null)
    const before = paint(off)
    expect(before.color).toBe(SENTINELS['--text-dim'])
    hover(off)
    expect(off.matches(':hover')).toBe(true)
    expect(paint(off)).toEqual(before)
  })
})
