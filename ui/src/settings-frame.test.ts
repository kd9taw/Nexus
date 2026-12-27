// THE SETTINGS FRAME (the redesign's Settings step): the 23 pages as a vertical list in four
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
/** A section's place on its page (SettingsSection.tsx), which every section stands in. */
const SLOT = el('div', ['settings-slot'])
const SECTION = el('fieldset', ['settings-section'], { id: 'settings-radios' })

describe('the frame: the tab list beside one scroller of cards', () => {
  it('is a grid whose last track (the cards) is a shrinkable grower; three tracks from md, the section list between', () => {
    for (const tier of TIERS) {
      expect(value(chain(tier), 'display'), tier).toBe('grid')
      const cols = value(chain(tier), 'grid-template-columns')!
      expect(cols, tier).toMatch(/minmax\(0, ?1fr\)$/)
      expect(cols.split(/\s+(?![^(]*\))/).length, tier).toBe(tier === 'xs' ? 1 : tier === 'sm' ? 2 : 3)
    }
    // Below md the section list is not drawn (its track is gone); from md it is.
    const list = (tier: Tier) => value(chain(tier, el('nav', ['settings-sections'])), 'display')
    expect(list('sm')).toBe('none')
    expect(list('md')).not.toBe('none')
  })

  it('on a phone keeps the list behind "All settings"; everywhere else the list stands beside the page, with no button', () => {
    const rail = (tier: Tier, open: boolean) => value(chain(tier, el('div', ['settings-rail'], open ? { 'data-open': '' } : {})), 'display')
    for (const tier of TIERS) {
      const phone = tier === 'xs'
      expect(value(chain(tier, el('button', ['settings-all'])), 'display') === 'none', tier).toBe(!phone)
      expect(rail(tier, false), tier).toBe(phone ? 'none' : 'flex')
      expect(rail(tier, true), tier).toBe('flex')
    }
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

  it('draws Setup health in the column as a list, one full-width row per read-out, and no underlined link', () => {
    const pane = [...chain('lg').slice(0, -1), el('div', ['settings-frame'], { 'data-status': '' }), el('aside', ['settings-status'])]
    const health = [...pane, el('div', ['setup-health'], { role: 'status' })]
    expect(value(health, 'flex-direction')).toBe('column')
    expect(value(health, 'flex-wrap')).toBe('nowrap')
    expect(value([...health, el('button', ['health-item', 'health-item-link', 'ok'])], 'width')).toBe('100%')
    expect(value([...pane, el('div', ['settings-field']), el('button', ['settings-linkbtn'])], 'text-decoration')).toBe('none')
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
      const hint = chain(tier, SCROLL, CARDS, SLOT, SECTION, el('span', ['settings-hint']))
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

  it('draws each tab as a 27 px row at md, and 30 px from lg', () => {
    // At 1366×768 the rows of every page do not fit: the groups the operator is not in fold (SettingsPageList.tsx, and
    // the Settings probe, which holds that nothing is scrolled away).
    const tab = chain('md', TABLIST, GROUP, el('button', ['settings-tab'], { role: 'tab' }))
    expect(value(tab, 'min-height')).toBe('27px')
    expect(value(chain('md', TABLIST, GROUP, el('button', ['settings-tabfold'])), 'min-height')).toBe('27px')
    expect(value(chain('lg', TABLIST, GROUP, el('button', ['settings-tab'], { role: 'tab' })), 'min-height')).toBe('30px')
    const label = chain('md', TABLIST, GROUP, el('span', ['settings-tabgroup-label']))
    expect(value(label, 'display')).toBe('none')
    // From lg the group label is a 22 px line.
    const lgLabel = chain('lg', TABLIST, GROUP, el('span', ['settings-tabgroup-label']))
    expect(value(lgLabel, 'display')).not.toBe('none')
  })

  it('never cuts a page name: one too long for the list takes a second line, in every language', () => {
    // The list folds a group when the taller rows no longer fit (SettingsPageList.tsx).
    for (const tier of TIERS) {
      const row = chain(tier, TABLIST, GROUP, el('button', ['settings-tab'], { role: 'tab' }))
      expect(value(row, 'white-space'), tier).toBeNull()
      const tab = [...row, el('span', ['settings-tab-name'])]
      expect(value(tab, 'white-space'), tier).toBeNull()
      expect(value(tab, 'text-overflow'), tier).toBeNull()
      expect(value(tab, 'overflow', 'overflow-x'), tier).toBeNull()
    }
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
      // Always, not `auto`: a scrollbar that came with a longer page took the width of a column, which made the page
      // short enough to do without it, and the page flickered between the two.
      expect(value(c, 'overflow-y'), tier).toBe('scroll')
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

  it('keeps three columns at lg beside the status column (each at least 360 px)', () => {
    const c = [...chain('lg').slice(0, -1), el('div', ['settings-frame'], { 'data-status': '' }), SCROLL, CARDS]
    expect(value(c, 'columns')).toBe('360px 3')
  })

  it('never breaks a card across two columns', () => {
    for (const tier of TIERS) expect(value(chain(tier, SCROLL, CARDS, SLOT, SECTION), 'break-inside'), tier).toBe('avoid')
  })

  it('draws a section with named groups as its groups\' cards: its box flows across columns, each group keeps to one', () => {
    const cardsSection = el('fieldset', ['settings-section'], { id: 'settings-js8', 'data-cards': 'true' })
    for (const tier of TIERS) {
      const box = chain(tier, SCROLL, CARDS, SLOT, cardsSection)
      expect(value(box, 'break-inside'), tier).toBe('auto')
      expect(value(box, 'border', 'border-style'), tier).toMatch(/^(none|0)/)
      for (const child of [el('div', ['settings-featgroup']), el('div', ['settings-field']), el('p', ['settings-note'])]) {
        const card = chain(tier, SCROLL, CARDS, SLOT, cardsSection, child)
        expect(value(card, 'break-inside'), `${tier} ${child.classes[0]}`).toBe('avoid')
        expect(value(card, 'border'), `${tier} ${child.classes[0]}`).toBe('1px solid var(--border-soft)')
      }
      // The section's own heading is no card.
      expect(value(chain(tier, SCROLL, CARDS, SLOT, cardsSection, el('legend')), 'border'), tier).not.toBe('1px solid var(--border-soft)')
    }
  })

  it('keeps a card in one piece whatever its height, in each of the three shapes a card has', () => {
    // `data-tall` is the mark that used to let a tall card go on in the next column (Linux's engine tore it there).
    const tall = { 'data-tall': '' }
    const grouped = el('fieldset', ['settings-section'], { id: 'settings-js8', 'data-cards': 'true' })
    for (const tier of TIERS) {
      const whole = (...tail: El[]) => value(chain(tier, SCROLL, CARDS, SLOT, ...tail), 'break-inside')
      expect(whole(el('fieldset', ['settings-section'], { id: 'settings-rig-more', ...tall })), tier).toBe('avoid')
      expect(whole(grouped, el('div', ['settings-featgroup'], tall)), tier).toBe('avoid')
      expect(whole(grouped, el('div', ['settings-subsections']), el('fieldset', ['settings-section'], { id: 'settings-ft8', ...tall })), tier).toBe('avoid')
    }
  })

  it('starts a column at the cards settings/cardColumns.ts marks, and holds nothing in place by itself', () => {
    const start = { 'data-column-start': '' }
    const grouped = el('fieldset', ['settings-section'], { id: 'settings-js8', 'data-cards': 'true' })
    for (const tier of TIERS) {
      expect(value(chain(tier, SCROLL, CARDS, SLOT, el('fieldset', ['settings-section'], start)), 'break-before'), tier).toBe('column')
      expect(value(chain(tier, SCROLL, CARDS, SLOT, grouped, el('div', ['settings-featgroup'], start)), 'break-before'), tier).toBe('column')
      expect(value(chain(tier, SCROLL, CARDS, SLOT, SECTION), 'break-before'), tier).not.toBe('column')
      expect(value(chain(tier, SCROLL), 'overflow-anchor'), tier).toBe('none')
    }
  })

  it('opens Station\'s Band & frequency card with no separator line', () => {
    const station = el('fieldset', ['settings-section'], { id: 'settings-operator-radio', 'data-cards': 'true' })
    const freq = chain('lg', SCROLL, CARDS, SLOT, station, el('fieldset', ['settings-fieldgroup']), el('div', ['settings-freq']))
    expect(value(freq, 'border-top', 'border')).toBe('none')
    expect(value(freq, 'padding-top')).toBe('0')
  })

  it('never leaves a section\'s heading alone at a column\'s foot', () => {
    const grouped = el('fieldset', ['settings-section'], { id: 'settings-js8', 'data-cards': 'true' })
    expect(value(chain('md', SCROLL, CARDS, SLOT, grouped, el('legend')), 'break-after')).toBe('avoid')
  })

  it('draws a disclosure\'s title neutral, the search results as wide as the box, and the Ctrl+K hint at 11 px', () => {
    const toggle = chain('lg', SCROLL, CARDS, SLOT, SECTION, el('div', ['settings-group']), el('button', ['settings-featgroup-title', 'settings-group-toggle'], { 'aria-expanded': 'false' }))
    expect(value(toggle, 'color')).not.toBe('var(--accent)')
    const box = (t: string) => [el('html', [], { 'data-viewport': t, 'data-theme': 'dark' }), el('div', ['app']), el('main', ['layout', 'single']), el('section', ['panel', 'settings-panel']), el('div', ['panel-header']), el('div', ['settings-search'])]
    expect(value([...box('xl'), el('ul', ['settings-search-results'], { role: 'listbox' })], 'min-width')).toBe('100%')
    expect(value([...box('lg'), el('kbd', ['settings-search-kbd'])], 'font-size')).toBe('calc(11px * var(--text-scale))')
  })

  it('section headings and Save are neutral bold: the accent is for selection and focus only', () => {
    const legend = chain('lg', SCROLL, CARDS, SLOT, SECTION, el('legend'))
    expect(value(legend, 'color')).not.toBe('var(--accent)')
    expect(value(legend, 'font-weight')).toBe('800')
    const save = [...chain('lg').slice(0, -1), el('div', ['settings-actions']), el('button', ['settings-save'])]
    expect(value(save, 'background', 'background-color')).not.toBe('var(--accent)')
  })

  it('sets every help line at 12 px with room between lines', () => {
    const hint = chain('lg', SCROLL, CARDS, SLOT, SECTION, el('span', ['settings-hint']))
    expect(value(hint, 'font-size')).toBe('calc(12px * var(--text-scale))')
    expect(Number(value(hint, 'line-height'))).toBeGreaterThanOrEqual(1.3)
  })

  it('spans the two tables across every column only at md and lg: from xl a column is wide enough', () => {
    for (const id of ['highlighting', 'working-frequencies']) {
      for (const [tier, spans] of [['md', true], ['lg', true], ['xl', false], ['xxl', false]] as const) {
        const c = chain(tier, SCROLL, CARDS, SLOT, el('fieldset', ['settings-section'], { id: `settings-${id}` }))
        expect(value(c, 'column-span') === 'all', `${id} at ${tier}`).toBe(spans)
      }
    }
  })

  it('the Event card (Contesting\'s first) spans every column at every tier, and holds two columns of its own from md', () => {
    const card = el('fieldset', ['settings-section'], { id: 'settings-contest-pick' })
    for (const tier of TIERS) {
      expect(value(chain(tier, SCROLL, CARDS, SLOT, card), 'column-span'), tier).toBe('all')
      // Inside: the event and its contest beside Contest mode from md; one column below.
      const cols = value(chain(tier, SCROLL, CARDS, SLOT, card, el('div', ['settings-event'])), 'grid-template-columns')!
      expect(cols.split(/\s+(?![^(]*\))/).length, tier).toBe(tier === 'xs' || tier === 'sm' ? 1 : 2)
      // Every track shrinks: a long contest name cannot push the card past its box.
      expect(cols, tier).toMatch(/^minmax\(0, ?1fr\)/)
    }
    // Control: the card under it keeps to its column.
    expect(value(chain('md', SCROLL, CARDS, SLOT, el('fieldset', ['settings-section'], { id: 'settings-contest-station' })), 'column-span')).not.toBe('all')
  })

  it('spans the two tables across every column: Decode highlighting, Working Frequencies', () => {
    // Alerts keeps to the columns: spanning them all made Spots & Alerts longer than before.
    for (const id of ['highlighting', 'working-frequencies']) {
      const c = chain('lg', SCROLL, CARDS, SLOT, el('fieldset', ['settings-section'], { id: `settings-${id}` }))
      expect(value(c, 'column-span'), id).toBe('all')
    }
    // Control: an ordinary card keeps to its column.
    expect(value(chain('lg', SCROLL, CARDS, SLOT, el('fieldset', ['settings-section'], { id: 'settings-scope-source' })), 'column-span')).not.toBe('all')
  })
})

describe('the setting search grows with the window (operator, 2026-11-25: "on larger screens it\'s very small")', () => {
  const input = (tier: Tier) => [
    el('html', [], { 'data-viewport': tier, 'data-theme': 'dark' }),
    el('div', ['app']),
    el('main', ['layout', 'single']),
    el('section', ['panel', 'settings-panel']),
    el('div', ['panel-header']),
    el('div', ['settings-search']),
    el('input', ['settings-search-input'], { role: 'combobox' }),
  ]
  const px = (v: string | null) => Number(/(\d+(?:\.\d+)?)px/.exec(v ?? '')?.[1] ?? NaN)
  it('is wider, larger and taller tier by tier, from md up', () => {
    const widths = (['md', 'lg', 'xl', 'xxl'] as const).map((t) => value(input(t), 'width'))
    expect(widths.every(Boolean), String(widths)).toBe(true)
    expect(widths[1]).not.toBe(widths[0])
    expect(widths[2]).not.toBe(widths[1])
    // Readable text from lg: at least 14 px; a taller target than the old 3 px padding gave.
    for (const t of ['lg', 'xl', 'xxl'] as const) {
      expect(px(value(input(t), 'font-size')), t).toBeGreaterThanOrEqual(14)
      expect(px(value(input(t), 'min-height')), t).toBeGreaterThanOrEqual(34)
    }
  })

  it('stays the small box below md, and never wider than 30 % of the window', () => {
    for (const t of ['xs', 'sm'] as const) expect(value(input(t), 'width'), t).toBe('190px')
    for (const t of TIERS) expect(value(input(t), 'max-width'), t).toBe('calc(var(--vw-eff) * 0.3)')
  })
})
