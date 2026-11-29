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
/** The same sheets with the Logbook's loaded AFTER the sections' — the order the running app can load them in (the
 *  Logbook's sheet comes with the Logbook module, the sections' with the toolbar; which is imported first depends on
 *  the import graph, not on anything these sheets control). */
const RULES_LOGBOOK_LAST = parseRules(
  [sheet('components', 'sections.css'), sheet('components', 'Logbook.css'), sheet('styles.css'), sheet('cockpit-panes.css')].join('\n').replace(/\/\*[\s\S]*?\*\//g, ''),
)

/** The declaration that wins `prop` on `el`: important first, then specificity, then source order. */
function winner(el: Element, prop: string, rules = RULES): string | null {
  let best: { value: string; important: boolean; spec: readonly number[]; order: number } | null = null
  for (const rule of rules) {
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
    // …whichever of the two sheets loads last: on order alone the Logbook's `.log-toolbar { flex-wrap: wrap }` won in
    // the running app and Needed's, Spots' and POTA/SOTA's toolbars wrapped.
    expect(winner(q('.section-toolbar'), 'flex-wrap', RULES_LOGBOOK_LAST)).toBe('nowrap')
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

describe('the restyled pages fill the frame', () => {
  it('Statistics: five panes to a row (ten from xl, three below md), the rows sharing the height to the foot', () => {
    render(
      <main className="section-page stats-page">
        <section className="panel section-bar" />
        <div className="stats-grid">
          <section className="pane-frame stats-card stats-tl" />
          <section className="pane-frame stats-card">
            <div className="stats-bars">
              <div className="stats-bar-fill" />
            </div>
          </section>
        </div>
      </main>,
    )
    const page = q('.section-page')
    expect(winner(page, 'padding')).toBe('6px 16px')
    expect(winner(q('.section-bar'), 'flex')).toBe('0 0 auto')
    const grid = q('.stats-grid')
    expect(winner(grid, 'flex')).toBe('1 1 0')
    expect(winner(grid, 'grid-auto-rows')).toBe('minmax(10em, 1fr)')
    const cols = () => winner(grid, 'grid-template-columns')
    for (const [vp, want] of [['md', 5], ['lg', 5], ['xl', 10], ['xxl', 10], ['sm', 3]] as const) {
      document.documentElement.setAttribute('data-viewport', vp)
      expect(cols(), vp).toBe(`repeat(${want}, minmax(0, 1fr))`)
    }
    expect(winner(q('.stats-tl'), 'grid-column')).toBe('1 / -1')
    // Data ink, not the accent: the accent marks selection and focus only.
    expect(winner(q('.stats-bar-fill'), 'background')).toBe('var(--dxc-0)')
    expect(winner(q('.stats-grid > .stats-card:not(.stats-tl)'), 'padding')).toBe('0')
  })

  it('Awards: the tabs take the calm selection look; Journey lays its blocks in a row and the ladders across under them', () => {
    render(
      <main className="awards-journey section-page">
        <div className="section-toolbar">
          <div className="aj-tabs">
            <button type="button" className="aj-tab active">Journey</button>
          </div>
        </div>
        <div className="aj-scroll">
          <div className="journey-view">
            <section className="jy-hero panel" />
            <section className="jy-section jy-section-ladders pane-frame">
              <div className="jy-section-head pane-head">
                <h2>Ladders</h2>
              </div>
            </section>
          </div>
        </div>
      </main>,
    )
    expect(winner(q('.aj-tab.active'), 'color')).toBe('var(--text)')
    expect(winner(q('.aj-scroll'), 'padding')).toBe('0')
    const jv = q('.journey-view')
    expect(winner(jv, 'display')).toBe('grid')
    expect(winner(jv, 'grid-template-rows')).toBe('auto auto 1fr')
    expect(winner(q('.jy-hero'), 'grid-column')).toBe('1 / -1')
    expect(winner(q('.jy-section-ladders'), 'grid-column')).toBe('1 / -1')
    // The ladders stand in the last row, under every block, and that row takes what the page has left.
    expect(winner(q('.jy-section-ladders'), 'grid-row')).toBe('-2')
    expect(winner(q('.jy-section-head > h2'), 'font-size')).toBe('var(--label-size, var(--fs-micro))')
    document.documentElement.setAttribute('data-viewport', 'md')
    expect(winner(jv, 'grid-template-columns')).toBe('repeat(3, minmax(0, 1fr))')
    expect(winner(jv, 'grid-template-rows')).toBe('auto auto auto 1fr')
  })
})

describe('the section tables', () => {
  it('Needed: each need on one 33 px line, the evidence after the headline; Spots keeps its own row height', () => {
    render(
      <>
        <section className="panel needed-panel section-lead np-section needed-section">
          <div className="np-row" data-testid="need">
            <span className="np-why">
              New one<span className="np-evidence">heard by K1ABC</span>
            </span>
          </div>
        </section>
        <section className="panel needed-panel spots-panel section-lead np-section">
          <div className="np-row" data-testid="spot" />
        </section>
      </>,
    )
    const need = document.querySelector('[data-testid=need]')!
    const spot = document.querySelector('[data-testid=spot]')!
    expect(winner(need, 'min-height')).toBe('33px')
    expect(winner(need.querySelector('.np-evidence')!, 'display')).toBe('inline')
    expect(winner(spot, 'min-height')).not.toBe('33px')
    // The head is one line on both.
    expect(winner(q('.np-section'), 'padding')).toBe('0')
  })
})

describe('the restyled DXpeditions, Memories and Repeaters', () => {
  it('DXpeditions: the two lists in one column and the detail beside them from a laptop-sized window; stacked and scrolling below it', () => {
    render(
      <div className="prop dxped-view section-page dxped-page">
        <section className="panel section-bar" />
        <section className="pane-frame dxped-onair">
          <div className="pane-body" data-testid="onair-body" />
        </section>
        <section className="pane-frame dxped-coming">
          <div className="pane-body" data-testid="coming-body" />
        </section>
        <div className="dxped-detail-slot">
          <section className="pane-frame dxped-detail">
            <div className="pane-body" data-testid="detail-body" />
          </section>
        </div>
      </div>,
    )
    const page = q('.dxped-page')
    const slot = q('.dxped-detail-slot')
    // A narrow window (a pop-out): one column, nothing placed, and the page is the scroller.
    document.documentElement.setAttribute('data-viewport', 'sm')
    expect(winner(page, 'display')).toBe('grid')
    expect(winner(page, 'grid-template-columns')).toBe('minmax(0, 1fr)')
    expect(winner(page, 'overflow-y')).toBe('auto')
    // Each pane at its whole height there: the page scrolls, three panes are not squeezed into one window.
    expect(winner(page, 'grid-auto-rows')).toBe('max-content')
    expect(winner(slot, 'grid-column')).toBeNull()
    // From a laptop-sized window: On the air now at its own height (45 % at most), Coming up taking the rest, the
    // detail in the second column down both rows. The page no longer scrolls; each pane's body does.
    for (const [vc, cols] of [
      ['md', 'minmax(0, 1fr) 320px'],
      ['lg', 'minmax(0, 1fr) 420px'],
      ['xl', 'minmax(0, 1fr) clamp(480px, 34%, 640px)'],
      ['xxl', 'minmax(0, 1fr) clamp(480px, 34%, 640px)'],
      ['xxxl', 'minmax(0, 1fr) clamp(480px, 34%, 640px)'],
    ] as const) {
      document.documentElement.setAttribute('data-viewport', vc)
      expect(winner(page, 'grid-template-columns'), vc).toBe(cols)
      expect(winner(page, 'grid-template-rows'), vc).toBe(`auto fit-content(${['xl', 'xxl', 'xxxl'].includes(vc) ? 55 : 45}%) minmax(0, 1fr)`)
      expect(winner(page, 'overflow'), vc).toBe('hidden')
      expect(winner(slot, 'grid-column'), vc).toBe('2')
      // To 2400 px the detail runs down both rows beside the lists. From there it stands beside On the air now
      // only, and Coming up takes the whole width under both.
      const wide = ['xl', 'xxl', 'xxxl'].includes(vc)
      expect(winner(slot, 'grid-row'), vc).toBe(wide ? '2' : '2 / 4')
      expect(winner(q('.dxped-coming'), 'grid-column'), vc).toBe(wide ? '1 / -1' : '1')
      expect(winner(q('.dxped-onair'), 'grid-column'), vc).toBe('1')
      expect(winner(q('.dxped-coming'), 'min-height'), vc).toBe('0')
    }
    expect(winner(q('.section-bar'), 'grid-column')).toBe('1 / -1')
    // The page clips there, so every pane's body is a scroller of its own: a long table, a long time line or a
    // long detail scrolls in its box and is never cut.
    for (const id of ['onair-body', 'coming-body', 'detail-body']) {
      const body = document.querySelector(`[data-testid=${id}]`)!
      expect(winner(body, 'overflow'), id).toBe('auto')
      expect(winner(body, 'min-height'), id).toBe('0')
    }
  })

  it('DXpeditions: a laptop-sized window drops the end date from the table and the entity from the time line’s names, never a control', () => {
    render(
      <div className="prop dxped-view section-page dxped-page">
        <table className="dxo-table">
          <tbody>
            <tr>
              <td className="dxo-where" />
              <td className="dxo-ends" />
              <td className="dxo-window" />
              <td className="dxo-today" />
              <td className="dxo-acts" />
            </tr>
          </tbody>
        </table>
        <button className="dxt-name">
          <b className="dxt-call" />
          <span className="dxt-entity" />
          <span className="dxt-when" />
        </button>
      </div>,
    )
    // THE DAY STRIP KEEPS A WIDTH ITS HOURS CAN BE READ AT (and its header fits in): 13em, 22em from 2400 px.
    // The place name is the cell that gives way: it takes the table's slack, asks for none, and is cut with an
    // ellipsis (its whole name is in its tooltip and in the detail).
    document.documentElement.setAttribute('data-viewport', 'lg')
    expect(winner(q('.dxo-today'), 'min-width')).toBe('13em')
    expect(winner(q('.dxo-today'), 'max-width')).not.toBe('0')
    expect(winner(q('.dxo-where'), 'width')).toBe('100%')
    expect(winner(q('.dxo-where'), 'max-width')).toBe('0')
    expect(winner(q('.dxo-where'), 'overflow')).toBe('hidden')
    expect(winner(q('.dxo-where'), 'text-overflow')).toBe('ellipsis')
    document.documentElement.setAttribute('data-viewport', 'xxl')
    expect(winner(q('.dxo-today'), 'min-width')).toBe('22em')
    // The day strip is a picture of the window the row already names: a narrow window drops it.
    for (const vc of ['xs', 'sm']) {
      document.documentElement.setAttribute('data-viewport', vc)
      expect(winner(q('.dxo-today'), 'display'), vc).toBe('none')
    }
    document.documentElement.setAttribute('data-viewport', 'md')
    expect(winner(q('.dxo-today'), 'display')).not.toBe('none')
    expect(winner(q('.dxo-ends'), 'display')).toBe('none')
    expect(winner(q('.dxt-entity'), 'display')).toBe('none')
    for (const sel of ['.dxo-window', '.dxo-acts', '.dxt-name', '.dxt-call', '.dxt-when']) expect(winner(q(sel), 'display'), sel).not.toBe('none')
    document.documentElement.setAttribute('data-viewport', 'lg')
    expect(winner(q('.dxo-ends'), 'display')).not.toBe('none')
    expect(winner(q('.dxt-entity'), 'display')).not.toBe('none')
  })

  it('Memories: the two band groups stand side by side from xl, each row in its group’s column', () => {
    render(
      <section className="memories-view section-memories">
        <ul className="mv-list mv-scroll" data-bands="2">
          <li className="mv-section" data-band="hf" />
          <li className="mv-row" data-band="vu" />
        </ul>
      </section>,
    )
    const list = q('.mv-list')
    expect(winner(list, 'display')).not.toBe('grid')
    document.documentElement.setAttribute('data-viewport', 'xl')
    expect(winner(list, 'display')).toBe('grid')
    expect(winner(list, 'grid-auto-flow')).toBe('row dense')
    expect(winner(q('[data-band=hf]'), 'grid-column')).toBe('1')
    expect(winner(q('[data-band=vu]'), 'grid-column')).toBe('2')
  })

  it('Repeaters: on a laptop-sized window the Search pane flows its controls along two lines, the place group whole', () => {
    document.documentElement.setAttribute('data-viewport', 'md')
    render(
      <div className="rp-card-body rp-query-body">
        <div className="rp-origin" role="group" />
        <div className="rp-radius" role="group">
          <span className="rp-hint" />
        </div>
        <div className="rp-fetch-row" />
      </div>,
    )
    expect(winner(q('.rp-query-body'), 'flex-direction')).toBe('row')
    expect(winner(q('.rp-query-body'), 'flex-wrap')).toBe('wrap')
    // The radius chips, Auto, its hint and Fetch take the room left on a line one by one, instead of each group
    // taking a line of its own (four lines at 1366, the results getting what was left).
    expect(winner(q('.rp-radius'), 'display')).toBe('contents')
    expect(winner(q('.rp-fetch-row'), 'display')).toBe('contents')
    // The hint goes last and takes what the line leaves, so Fetch is never pushed to a third line by a sentence.
    expect(winner(q('.rp-hint'), 'order')).toBe('1')
    expect(winner(q('.rp-hint'), 'min-width')).toBe('0')
    // The place stays one group: its box never breaks from its label.
    expect(winner(q('.rp-origin'), 'display')).toBe('flex')
  })

  it('Repeaters: Fetch repeaters and Export for CHIRP are neutral and bold, not accent-filled', () => {
    render(
      <>
        <div className="rp-fetch-row">
          <button type="button" className="filter-chip pota-refresh-btn rp-fetch" />
        </div>
        <div className="rp-deliver">
          <button type="button" className="settings-save rp-export-chirp" />
        </div>
      </>,
    )
    for (const sel of ['.rp-fetch', '.rp-export-chirp']) {
      expect(winner(q(sel), 'background'), sel).not.toMatch(/accent/)
      expect(winner(q(sel), 'color'), sel).toBe('var(--text)')
      expect(winner(q(sel), 'font-weight'), sel).toBe('800')
    }
  })
})

// THE CONTEST PAGE, RESTYLED IN PLACE (components/ContestView and the entry over it, App's `.contest-screen`): its
// blocks are panels on the board's gutters, its primary action is neutral and bold, its banner is neutral (the accent
// marks selection and focus only). Nothing moves: the block order and both height dividers are the page's own.
function contestScreen({ beside = false }: { beside?: boolean } = {}) {
  render(
    <div className={beside ? 'contest-screen contest-screen-beside' : 'contest-screen'}>
      <section className="contest-logger-entry">
        <div className="contest-logger-bar">
          <span className="contest-logger-title">Log a contact</span>
        </div>
        <button type="button" className="le-log-btn le-fd-log-btn">
          Log FD
        </button>
      </section>
      <section className="contest-logger-recent">
        <div className="contest-logger-recent-body">
          <h2 className="contest-logger-recent-title">Last contacts</h2>
        </div>
      </section>
      <div className="pane-splitter horizontal contest-seam" data-seam="recent" role="separator" />
      <main className="layout single">
        <section className="conversation panel fieldday">
          <div className="fd-event-banner" />
          <div className="pane-splitter horizontal contest-seam" data-seam="log" role="separator" />
        </section>
      </main>
    </div>,
  )
}

describe('the Contest page, restyled in place', () => {
  it('stands on the board’s gutters: 6 px between its blocks and round them, 16 px at the sides (8 px on a laptop)', () => {
    contestScreen()
    expect(winner(q('.contest-screen'), 'gap')).toBe('6px')
    expect(winner(q('.contest-screen'), 'padding')).toBe('6px 16px')
    expect(winner(q('.contest-screen > .layout.single'), 'padding')).toBe('0')
    cleanup()
    document.documentElement.setAttribute('data-viewport', 'md')
    contestScreen()
    expect(winner(q('.contest-screen'), 'padding')).toBe('6px 8px')
  })

  it('draws the entry and the last contacts as panels, their bars as pane heads', () => {
    contestScreen()
    for (const sel of ['.contest-logger-entry', '.contest-logger-recent']) {
      expect(winner(q(sel), 'border'), sel).toBe('var(--hairline, 1px) solid var(--border-soft)')
      expect(winner(q(sel), 'border-radius'), sel).toBe('var(--radius-panel, var(--radius))')
      expect(winner(q(sel), 'background'), sel).toBe('var(--panel)')
    }
    for (const sel of ['.contest-logger-bar', '.contest-logger-recent-title']) {
      expect(winner(q(sel), 'min-height'), sel).toBe('28px')
      expect(winner(q(sel), 'border-bottom'), sel).toBe('var(--hairline, 1px) solid var(--border-soft)')
    }
  })

  it('makes Log FD neutral and bold, and the banner neutral: no accent fill', () => {
    contestScreen()
    const log = q('.le-fd-log-btn')
    expect(winner(log, 'background')).toBe('color-mix(in srgb, var(--text) 6%, transparent)')
    expect(winner(log, 'color')).toBe('var(--text)')
    expect(winner(log, 'font-weight')).toBe('800')
    expect(winner(q('.fd-event-banner'), 'background')).toBe('var(--panel)')
  })
})

// THE CONTEST PAGE ON A WIDE WINDOW (xl and wider: 2,400 effective px, the sections' widest board): while a contest runs
// (App marks the page `.contest-screen-beside`, the entry and Last contacts drawn) the entry keeps the top line, the
// screen (the scoreboard and everything under it) takes the left column and Last contacts stand beside it at the
// full height. The two height dividers become one: Last contacts' divider stands down there (the column is the
// screen's height), the contest log's stays. Narrower windows, and a page with no contest running, are as they were.
describe('the Contest page on a wide window', () => {
  const seam = (which: 'recent' | 'log') => q(`[data-seam="${which}"]`)
  for (const vp of ['xl', 'xxl', 'xxxl']) {
    it(`${vp}: Last contacts beside the screen, the entry over both, one height divider`, () => {
      document.documentElement.setAttribute('data-viewport', vp)
      contestScreen({ beside: true })
      expect(winner(q('.contest-screen'), 'display')).toBe('grid')
      expect(winner(q('.contest-screen'), 'grid-template-columns')).toBe('minmax(0, 2fr) minmax(0, 1fr)')
      expect(winner(q('.contest-screen'), 'grid-template-rows')).toBe('auto minmax(0, 1fr)')
      expect(winner(q('.contest-logger-entry'), 'grid-column')).toBe('1 / -1')
      expect(winner(q('.contest-screen > .layout.single'), 'grid-column')).toBe('1')
      expect(winner(q('.contest-screen > .layout.single'), 'grid-row')).toBe('2')
      expect(winner(q('.contest-logger-recent'), 'grid-column')).toBe('2')
      expect(winner(q('.contest-logger-recent'), 'grid-row')).toBe('2')
      // A height the divider stored on a narrower window does not cap the column.
      q('.contest-logger-recent').setAttribute('data-sized', '')
      expect(winner(q('.contest-logger-recent'), 'max-height')).toBe('none')
      expect(winner(seam('recent'), 'display')).toBe('none')
      expect(winner(seam('log'), 'display')).not.toBe('none')
    })
  }

  for (const vp of ['lg', 'md', 'sm']) {
    it(`${vp}: one column as before, both height dividers`, () => {
      document.documentElement.setAttribute('data-viewport', vp)
      contestScreen({ beside: true })
      expect(winner(q('.contest-screen'), 'display')).toBe('flex')
      expect(winner(q('.contest-logger-recent'), 'grid-column')).toBeNull()
      expect(winner(seam('recent'), 'display')).not.toBe('none')
      expect(winner(seam('log'), 'display')).not.toBe('none')
    })
  }

  it('xl with no contest running (no entry, no Last contacts): the screen alone, as before', () => {
    document.documentElement.setAttribute('data-viewport', 'xl')
    contestScreen()
    expect(winner(q('.contest-screen'), 'display')).toBe('flex')
    expect(winner(q('.contest-screen > .layout.single'), 'grid-column')).toBeNull()
  })
})
