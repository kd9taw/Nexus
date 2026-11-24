// @vitest-environment jsdom
//
// THE SECTION TOOLBAR'S RULES, as the cascade resolves them over the real sheets in the order they load (the
// Logbook's, the sections', then styles.css, and the structural sheet). jsdom lays nothing out, so each promise is a
// WINNING declaration on a real element, never text present in a sheet:
//   · a section's toolbar is one line: it does not wrap, its work half never shrinks, its finding half and its
//     title give way (the title's hint is cut with an ellipsis);
//   · the Logbook's toolbar, drawn through the same component, keeps its own rules: it still wraps, and no
//     section rule reaches it;
//   · the section board is the screen's one bounded column, with the laptop-width inset on a md window.
import { describe, it, expect, afterEach } from 'vitest'
import { render, cleanup } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { SectionToolbar } from './SectionToolbar'
import { cmpSpec, parseRules } from '../cssCascade'

const sheet = (...path: string[]) => readFileSync(resolve(process.cwd(), 'src', ...path), 'utf8')
const RULES = parseRules(
  [sheet('components', 'Logbook.css'), sheet('components', 'sections.css'), sheet('styles.css'), sheet('cockpit-panes.css')].join('\n').replace(/\/\*[\s\S]*?\*\//g, ''),
)

/** The declaration that wins `prop` on `el`: important first, then specificity, then source order. */
function winner(el: Element, prop: string): string | null {
  let best: { value: string; important: boolean; spec: readonly number[]; order: number } | null = null
  for (const rule of RULES) {
    if (/::/.test(rule.selector)) continue
    let hit = false
    try {
      hit = el.matches(rule.selector)
    } catch {
      continue
    }
    if (!hit) continue
    for (const d of rule.decls) {
      if (d.prop !== prop) continue
      const important = /!important/.test(d.value)
      const cand = { value: d.value.replace(/\s*!important\s*/, '').trim(), important, spec: rule.spec, order: rule.order }
      const beats =
        !best ||
        (cand.important && !best.important) ||
        (cand.important === best.important && (cmpSpec(cand.spec, best.spec) > 0 || (cmpSpec(cand.spec, best.spec) === 0 && cand.order > best.order)))
      if (beats) best = cand
    }
  }
  return best?.value ?? null
}

const q = (sel: string) => document.querySelector<HTMLElement>(sel)!

afterEach(() => {
  cleanup()
  document.documentElement.removeAttribute('data-viewport')
})

function section() {
  render(
    <SectionToolbar
      className="section-toolbar"
      title={
        <>
          <h2 className="section-name">Needed</h2>
          <span className="section-count">3</span>
          <span className="section-hint">what your log still needs</span>
        </>
      }
      find={<input aria-label="Search" />}
      work={<button type="button">Pop out</button>}
    />,
  )
}

describe('a section toolbar is one line', () => {
  it('does not wrap, and its work half keeps its width while the title and the finding half give way', () => {
    section()
    expect(winner(q('.section-toolbar'), 'flex-wrap')).toBe('nowrap')
    expect(winner(q('.section-toolbar > .log-actions'), 'flex')).toBe('0 0 auto')
    expect(winner(q('.section-toolbar > .log-searchbar'), 'min-width')).toBe('0')
    expect(winner(q('.section-toolbar > .section-title'), 'min-width')).toBe('0')
    expect(winner(q('.section-hint'), 'text-overflow')).toBe('ellipsis')
  })

  it('draws the title first, then the finding half, then the work half', () => {
    section()
    expect([...q('.section-toolbar').children].map((c) => c.className)).toEqual(['section-title', 'log-searchbar', 'log-actions'])
  })
})

describe('the Logbook toolbar, drawn by the same component, keeps its own rules', () => {
  it('still wraps, carries no section class, and draws no title', () => {
    render(
      <section className="panel log-view logbook">
        <SectionToolbar find={<input aria-label="Search" />} work={<button type="button">Log QSO</button>} />
      </section>,
    )
    const bar = q('.log-toolbar')
    expect(bar.className).toBe('log-toolbar')
    expect(bar.querySelector('.section-title')).toBeNull()
    expect(winner(bar, 'flex-wrap')).toBe('wrap')
    expect(winner(q('.logbook .log-toolbar > .log-searchbar'), 'flex')).toBe('1 1 28rem')
  })
})

describe('the section board', () => {
  it('is a bounded column, and takes the narrow inset on a laptop-wide window', () => {
    render(<div className="section-board" />)
    const el = q('.section-board')
    expect(winner(el, 'flex')).toBe('1 1 0')
    expect(winner(el, 'min-height')).toBe('0')
    expect(winner(el, '--free-board-inset')).toBeNull()
    document.documentElement.setAttribute('data-viewport', 'md')
    expect(winner(el, '--free-board-inset')).toBe('8px')
  })
})
