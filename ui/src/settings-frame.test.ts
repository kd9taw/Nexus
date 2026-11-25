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
  it('is a grid whose last track (the cards) is a shrinkable grower; three tracks from md, the section list between', () => {
    for (const tier of TIERS) {
      expect(value(chain(tier), 'display'), tier).toBe('grid')
      const cols = value(chain(tier), 'grid-template-columns')!
      expect(cols, tier).toMatch(/minmax\(0, ?1fr\)$/)
      expect(cols.split(/\s+(?![^(]*\))/).length, tier).toBe(tier === 'xs' || tier === 'sm' ? 2 : 3)
    }
    // Below md the section list is not drawn (its track is gone); from md it is.
    const list = (tier: Tier) => value(chain(tier, el('nav', ['settings-sections'])), 'display')
    expect(list('sm')).toBe('none')
    expect(list('md')).not.toBe('none')
  })

  it('adds the status column from lg on a tab with live read-outs, as a fourth track of fixed width', () => {
    const framed = (tier: Tier) => [...chain(tier).slice(0, -1), el('div', ['settings-frame'], { 'data-status': '' })]
    for (const tier of ['lg', 'xl', 'xxl', 'xxxl'] as const) {
      const cols = value(framed(tier), 'grid-template-columns')!
      expect(cols, tier).toMatch(/minmax\(0, ?1fr\) \d+px$/)
    }
    // Below lg there is no such track: the read-outs stay in place.
    expect(value(framed('md'), 'grid-template-columns')).toMatch(/minmax\(0, ?1fr\)$/)
    // The column scrolls on its own.
    expect(value([...framed('lg'), el('aside', ['settings-status'])], 'overflow-y')).toBe('auto')
  })

  it('keeps Save\'s bar pinned: the frame takes the form\'s free height and only the cards scroll', () => {
    for (const tier of TIERS) {
      const form = chain(tier).slice(0, -1)
      expect(value(form, 'display'), tier).toBe('flex')
      expect(value(form, 'flex-direction'), tier).toBe('column')
      expect(value(chain(tier), 'min-height'), tier).toBe('0')
      expect(value(chain(tier), 'flex'), tier).toBe('1')
      const bar = form.concat(el('div', ['settings-actions']))
      expect(value(bar, 'flex'), tier).toBe('0 0 auto')
    }
  })

  it('shows every help text in full: nothing clamps or hides a field\'s hint', () => {
    for (const tier of TIERS) {
      const hint = chain(tier, SCROLL, CARDS, SECTION, el('span', ['settings-hint']))
      expect(value(hint, 'display'), tier).not.toBe('none')
      expect(value(hint, '-webkit-line-clamp', 'line-clamp'), tier).toBeNull()
      expect(value(hint, 'max-height'), tier).toBeNull()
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

  it('draws a section with named groups as its groups\' cards: its box flows across columns, each group keeps to one', () => {
    const cardsSection = el('fieldset', ['settings-section'], { id: 'settings-js8', 'data-cards': 'true' })
    for (const tier of TIERS) {
      const box = chain(tier, SCROLL, CARDS, cardsSection)
      expect(value(box, 'break-inside'), tier).toBe('auto')
      expect(value(box, 'border', 'border-style'), tier).toMatch(/^(none|0)/)
      for (const child of [el('div', ['settings-featgroup']), el('div', ['settings-field']), el('p', ['settings-note'])]) {
        const card = chain(tier, SCROLL, CARDS, cardsSection, child)
        expect(value(card, 'break-inside'), `${tier} ${child.classes[0]}`).toBe('avoid')
        expect(value(card, 'border'), `${tier} ${child.classes[0]}`).toBe('1px solid var(--border-soft)')
      }
      // The section's own heading is no card.
      expect(value(chain(tier, SCROLL, CARDS, cardsSection, el('legend')), 'border'), tier).not.toBe('1px solid var(--border-soft)')
    }
  })

  it('spans the two tables across every column: Decode highlighting, Working Frequencies', () => {
    // Alerts keeps to the columns: it is taller than a screen there, so it continues in the next
    // column (data-tall) and balances, where spanning them all made Spots & Alerts longer than before.
    for (const id of ['highlighting', 'working-frequencies']) {
      const c = chain('xl', SCROLL, CARDS, el('fieldset', ['settings-section'], { id: `settings-${id}` }))
      expect(value(c, 'column-span'), id).toBe('all')
    }
    // Control: an ordinary card keeps to its column.
    expect(value(chain('xl', SCROLL, CARDS, SECTION), 'column-span')).not.toBe('all')
  })
})
