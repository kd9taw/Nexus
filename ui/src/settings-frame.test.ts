// THE SETTINGS FRAME (the redesign's Settings step): the eighteen tabs as a vertical list in four
// quiet groups beside the sections, and the sections as cards in balanced columns in one scroller.
//
// Computed, never grepped: each check asks which declaration WINS on the element, per viewport tier,
// through the style guards' one cascade resolver (cssCascade.ts), with <html> carrying the tier as the
// app sets it (`data-viewport`). A rule that loses its cascade fails here, as a presence check would not.
//
// What jsdom cannot see (column balancing, a card breaking across columns, the list's real height at
// 1366×768 in every language) is the Settings probe's: `scripts/browser-probe --desktop settings`.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { parseRules, winnerAt, type El } from './cssCascade'

const RULES = parseRules(readFileSync(resolve(process.cwd(), 'src/styles.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, ''))
const TIERS = ['xs', 'sm', 'md', 'lg', 'xl', 'xxl', 'xxxl'] as const
type Tier = (typeof TIERS)[number]

const el = (tag: string, classes: string[] = [], attrs: Record<string, string> = {}): El => ({ tag, classes, attrs })
/** The chain from <html> (carrying the tier) through the panel to `tail`. */
const chain = (tier: Tier, ...tail: El[]): El[] => [
  el('html', [], { 'data-viewport': tier, 'data-theme': 'dark' }),
  el('div', ['app']),
  el('main', ['layout', 'single']),
  el('section', ['panel', 'settings-panel']),
  el('form', ['settings-form']),
  el('div', ['settings-frame']),
  ...tail,
]
const value = (c: El[], ...props: string[]) => winnerAt(RULES, 'dark', c, ...props)?.value ?? null

const TABLIST = el('div', ['settings-tabs'], { role: 'tablist', 'aria-orientation': 'vertical' })
const GROUP = el('div', ['settings-tabgroup'], { role: 'presentation' })
const SCROLL = el('div', ['settings-scroll'])
const CARDS = el('div', ['settings-cards'])
const SECTION = el('fieldset', ['settings-section'], { id: 'settings-radios' })

describe('the frame: the tab list beside one scroller of cards', () => {
  it('is a grid of two tracks, the cards one a shrinkable grower, at every tier', () => {
    for (const tier of TIERS) {
      expect(value(chain(tier), 'display'), tier).toBe('grid')
      const cols = value(chain(tier), 'grid-template-columns')
      expect(cols, tier).toMatch(/minmax\(0, ?1fr\)$/)
    }
  })

  it('stacks the tabs top to bottom and never clips one: the list scrolls rather than cutting a tab', () => {
    for (const tier of TIERS) {
      const c = chain(tier, TABLIST)
      expect(value(c, 'flex-direction'), tier).toBe('column')
      expect(value(c, 'overflow-y'), tier).toBe('auto')
      expect(value(c, 'overflow', 'overflow-x'), tier).not.toBe('hidden')
    }
  })

  it('draws each tab as a 32 px row, so the eighteen and three group lines fit the md pane at 1366×768', () => {
    const tab = chain('md', TABLIST, GROUP, el('button', ['settings-tab'], { role: 'tab' }))
    expect(value(tab, 'min-height')).toBe('32px')
    // At md the group labels are hairlines: 18 × 32 + 3 × 9 = 603 px against a 626 px pane.
    const label = chain('md', TABLIST, GROUP, el('span', ['settings-tabgroup-label']))
    expect(value(label, 'display')).toBe('none')
    // From lg the group label is a 22 px line.
    const lgLabel = chain('lg', TABLIST, GROUP, el('span', ['settings-tabgroup-label']))
    expect(value(lgLabel, 'display')).not.toBe('none')
  })

  it('marks the open tab with the accent as a rule at its edge, not a filled pill', () => {
    const active = chain('lg', TABLIST, GROUP, el('button', ['settings-tab', 'active'], { role: 'tab', 'aria-selected': 'true' }))
    expect(value(active, 'border-left-color')).toBe('var(--accent)')
    expect(value(active, 'color')).toBe('var(--text)')
  })
})

describe('the cards: balanced columns in the one scroller', () => {
  it('the scroller is the one place that scrolls', () => {
    for (const tier of TIERS) {
      const c = chain(tier, SCROLL)
      expect(value(c, 'overflow-y'), tier).toBe('auto')
      expect(value(c, 'min-height'), tier).toBe('0')
    }
  })

  it('flows the cards into up to three columns of at least 420 px from md, one below', () => {
    for (const tier of TIERS) {
      const c = chain(tier, SCROLL, CARDS)
      const cols = value(c, 'columns')
      if (tier === 'xs' || tier === 'sm') expect(cols, tier).toBe('1')
      else expect(cols, tier).toBe('420px 3')
    }
  })

  it('never breaks a card across two columns', () => {
    for (const tier of TIERS) expect(value(chain(tier, SCROLL, CARDS, SECTION), 'break-inside'), tier).toBe('avoid')
  })

  it('spans the three wide cards across every column: Decode highlighting, Working Frequencies, Alerts', () => {
    for (const id of ['highlighting', 'working-frequencies', 'alerts']) {
      const c = chain('xl', SCROLL, CARDS, el('fieldset', ['settings-section'], { id: `settings-${id}` }))
      expect(value(c, 'column-span'), id).toBe('all')
    }
    // Control: an ordinary card keeps to its column.
    expect(value(chain('xl', SCROLL, CARDS, SECTION), 'column-span')).not.toBe('all')
  })
})
