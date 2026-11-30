// @vitest-environment jsdom
//
// THE LOGBOOK'S LAYOUT RULES, as the cascade resolves them over the real sheets (Logbook.css, then
// styles.css, the order they load in). jsdom lays nothing out, so each promise is checked as the
// WINNING declaration on the real element, never as text present in a sheet:
//   · the toolbar is one line of controls: the search box's chips stand as tall as its buttons;
//   · a header wider than its column breaks onto a second line, while a row's cells stay on one;
//   · a row is scanned by its callsign: the call is the heavy weight, every other figure regular;
//   · a row's two buttons are quiet at rest (no box) and never hidden;
//   · the open filter panel takes the toolbar's width, not the search half's;
//   · a row is as tall as its buttons: their cell reaches into the row's padding by the padding itself;
//   · the form's call field takes two tracks from md up (box and QRZ button on one line) and one below;
//   · the search box says what it looks through in a tooltip too, for a translation its box cuts, without
//     taking a new name.
import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest'
import { render, waitFor, cleanup, fireEvent, screen } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { Logbook } from './Logbook'
import { cmpSpec, parseRules } from '../cssCascade'
import type { LogQuestion } from '../features/logAnswers'

beforeAll(() => {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, value: 600 })
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', { configurable: true, value: 900 })
})

const engineLog = vi.hoisted(() => vi.fn())
vi.mock('../api', () => {
  const noop = () => vi.fn()
  return {
    askLog: vi.fn(async (q: LogQuestion) => (await import('../features/logAnswers.testkit')).answerAs(q, await engineLog())),
    deleteQsoById: noop(), exportGeneralLog: noop(), importAdif: noop(), editQsoById: noop(),
    logOperators: vi.fn(() => Promise.resolve([] as string[])), exportLogForOperator: noop(),
    logActivations: vi.fn(() => Promise.resolve([])), exportLogForActivation: noop(),
    lotwSatNames: vi.fn(async () => [] as string[]), setSatTagById: vi.fn(async () => ({})),
    logQso: noop(), purgeLog: noop(), qrzLookup: noop(), markQslSentById: noop(), markQslCardById: noop(),
    syncLotwReport: noop(), uploadLotwReport: noop(), qrzPushQso: noop(),
    clublogPushQso: noop(), hrdlogPushQso: noop(), wrlPushQso: noop(),
    parkStateReview: vi.fn(async () => []), applyParkStates: noop(),
    getSettings: vi.fn(async () => ({})), setLogbookFilters: vi.fn(async () => ({})),
  }
})
vi.mock('../toast', () => ({
  pushToast: vi.fn(),
  withErrorToast: vi.fn((run: () => Promise<unknown>) => run()),
}))

const LOG = [
  {
    id: 'id-K1AAA', call: 'K1AAA', grid: 'FN31', band: '20m', freqMhz: 14.285, mode: 'SSB',
    rstSent: '59', rstRcvd: '59', name: null, qth: null, comment: null, notes: null,
    country: 'United States', state: null, whenUnix: 1_790_035_800,
    confirmed: false, awardConfirmed: false, qslRcvd: null, qslSent: null, ota: null, upload: undefined,
  },
]

// The sheets in the order the app loads them: the Logbook's own first, the app's after it.
const sheet = (...path: string[]) => readFileSync(resolve(process.cwd(), 'src', ...path), 'utf8')
const RULES = parseRules((sheet('components', 'Logbook.css') + '\n' + sheet('styles.css')).replace(/\/\*[\s\S]*?\*\//g, ''))

/** The declaration that wins `prop` on `el` as it stands (nothing hovered, nothing focused): important
 *  first, then specificity, then source order; an inline style over all. */
function winner(el: Element, prop: string): string | null {
  const inline = (el as HTMLElement).style?.getPropertyValue(prop)
  if (inline) return inline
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

const q = <T extends Element = HTMLElement>(sel: string) => document.querySelector<T>(sel)!

async function open() {
  engineLog.mockResolvedValue(LOG)
  render(<Logbook defaultBand="20m" defaultFreqMhz={14.074} defaultMode="FT8" />)
  await waitFor(() => expect(document.querySelectorAll('.logbook-row:not(.head):not(.placeholder)').length).toBe(1))
}

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  document.documentElement.removeAttribute('data-viewport')
})

describe('the Logbook toolbar is one line of controls', () => {
  it('stands the search box, its chips and the buttons at one height', async () => {
    await open()
    const button = winner(q('.log-actions > .export-btn'), 'min-height')
    expect(button).toBe('var(--touch)')
    for (const chip of document.querySelectorAll('.log-searchbar > .log-filter-chip')) expect(winner(chip, 'min-height')).toBe(button)
    expect(winner(q('.log-toolbar .log-search'), 'min-height')).toBe(button)
  })

  it('opens the filter panel across the whole bar, last in its half', async () => {
    await open()
    fireEvent.click(screen.getByRole('button', { name: 'Filters' }))
    const panel = q('.log-filter-panel')
    expect(winner(panel, 'flex')).toBe('0 0 100cqw')
    expect(winner(panel, 'margin-right')).toBe('calc(100% - 100cqw)')
    expect(winner(panel, 'order')).toBe('1')
    // The unit is the toolbar's own width only while the toolbar is the size container.
    expect(winner(q('.log-toolbar'), 'container-type')).toBe('inline-size')
  })
})

describe('the Logbook table reads by its callsign', () => {
  it('breaks a header that is wider than its column, and keeps a row’s cells on one line', async () => {
    await open()
    for (const head of document.querySelectorAll('.logbook-row.head > .log-cell')) expect(winner(head, 'white-space')).toBe('normal')
    for (const cell of document.querySelectorAll('.logbook-row:not(.head) > .log-cell')) expect(winner(cell, 'white-space')).toBe('nowrap')
  })

  it('draws the call heavy and every other figure regular', async () => {
    await open()
    const row = q('.logbook-row:not(.head)')
    expect(winner(row.querySelector('.log-call')!, 'font-weight')).toBe('700')
    const figures = [...row.querySelectorAll('.log-cell.mono:not(.log-call)')]
    expect(figures.length).toBeGreaterThan(3)
    for (const cell of figures) expect(winner(cell, 'font-weight')).toBe('400')
    expect(winner(row.querySelector('.log-date')!, 'color')).toBe('var(--text-dim)')
    expect(winner(row.querySelector('.log-time')!, 'color')).toBe('var(--text-dim)')
  })

  it('keeps a resting row’s buttons quiet and never hidden', async () => {
    await open()
    const buttons = [...document.querySelectorAll('.logbook-row:not(.head) .log-rowbtn')]
    expect(buttons.length).toBe(2)
    for (const b of buttons) {
      expect(winner(b, 'border-color')).toBe('transparent')
      expect(winner(b, 'opacity')).toBeNull()
      expect(winner(b, 'visibility')).toBeNull()
      expect(winner(b, 'display')).not.toBe('none')
    }
  })
})

describe('a Logbook row is as tall as its buttons', () => {
  it('lets the buttons’ cell reach into the row’s padding, by the padding’s own 4 px at the density’s scale', async () => {
    await open()
    const row = q('.logbook-row:not(.head)')
    // The row's padding and the cell's reach are the same length, so at Standard the row is its targets and its rule.
    expect(winner(row, 'padding')).toBe('calc(var(--density-scale) * var(--log-row-pad-y)) var(--space-4)')
    const rootRules = RULES.filter((r) => r.selector.trim() === ':root').flatMap((r) => r.decls)
    expect(rootRules.find((d) => d.prop === '--log-row-pad-y')?.value).toBe('4px')
    expect(winner(row.querySelector('.log-rowactions')!, 'margin-block')).toBe('calc(-4px * var(--density-scale, 1))')
    // The targets themselves are untouched: no margin of their own, and the 32 px floor still wins.
    for (const b of row.querySelectorAll('.log-rowbtn')) {
      expect(winner(b, 'margin-block')).toBeNull()
      expect(winner(b, 'height')).toBe('max(calc(32px * var(--density-scale)), calc(24px / var(--ui-zoom, 1)))')
      expect(winner(b, 'min-width')).toBe('max(32px, calc(24px / var(--ui-zoom, 1)))')
    }
  })
})

describe('the Logbook form and search box', () => {
  it('gives the call field two tracks from md up, and one on a narrow window', async () => {
    await open()
    fireEvent.click(screen.getByRole('button', { name: 'Log QSO' }))
    const call = q('.logbook-field-call')
    for (const vp of ['md', 'lg', 'xl', 'xxl', 'xxxl']) {
      document.documentElement.setAttribute('data-viewport', vp)
      expect(winner(call, 'grid-column'), vp).toBe('span 2')
    }
    for (const vp of ['xs', 'sm']) {
      document.documentElement.setAttribute('data-viewport', vp)
      expect(winner(call, 'grid-column'), vp).toBeNull()
    }
  })

  it('says what the search looks through as a tooltip, in the placeholder’s own words, and leaves the box’s name alone', async () => {
    await open()
    const search = q<HTMLInputElement>('.log-toolbar .log-search')
    expect(search.placeholder.length).toBeGreaterThan(0)
    // Not a `title`: that would rename the box. The tooltip opens for the keyboard's focus, and describes it.
    expect(search.hasAttribute('title')).toBe(false)
    expect(search.hasAttribute('aria-label')).toBe(false)
    fireEvent.focus(search)
    const tip = await screen.findByRole('tooltip')
    expect(tip.textContent).toBe(search.placeholder)
    expect(search.getAttribute('aria-describedby')).toBe(tip.id)
  })
})
