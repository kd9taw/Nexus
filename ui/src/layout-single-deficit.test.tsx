// @vitest-environment jsdom
//
// `.layout.single`: VERTICAL DEFICIT MUST HAVE A LEGAL FATE IN EVERY .panel-ROOTED VIEW.
//
// THE DEFECT THIS FILE EXISTS FOR (2026-08-04). Three rules in styles.css combined into a
// dead scrollbar by CONSTRUCTION, not by content:
//
//   .layout.single          { display: block; overflow-y: auto }   ← the valve
//   .layout.single > .panel { height: 100% }                       ← what welded it shut
//   .panel                  { overflow: hidden }                   ← what ate the deficit
//
// `height: 100%` resolves against the layout's CONTENT box, so the layout's scrollHeight can
// never exceed its clientHeight and its `overflow-y: auto` can never paint a thumb. The panel
// is then a hard clip with nothing between it and the content, so whatever the flex column
// could not shrink went off the bottom and stayed there: Logbook's "Log" submit at 1024×768
// with the manual form open, Program's whole delivery row (Export for CHIRP…/Export CSV/Save
// list to Memories/Clear). Five views had already escaped that rule one at a time — the two
// `:has()` rules, `.aprs-cockpit`, the triple-class cockpit shells, and POTA's own
// `overflow-y: auto` — which is the tell that the base rule, not the views, was wrong.
//
// WHY THE VALVE IS ON THE PANEL AND NOT ON THE LAYOUT. Letting the panel grow past 100%
// (`min-height: 100%`) would make the LAYOUT scroll — and would destroy every view that
// works today, because the panel's DEFINITE height is exactly what bounds the inner
// scrollers. With an auto-height panel a `flex: 1; min-height: 0` child contributes its
// max-content height to the container's intrinsic main size (CSS Flexbox §9.9.1), so
// `.settings-scroll`, `.log-scroll` (the virtualizer's scroll element) and `.rp-results`
// would each inflate to their full content and stop scrolling. The panel keeps its definite
// height and owns its own deficit instead — fate #1 in the cockpit-panes model, "a scrollbar
// inside the pane that overflowed". Both halves are pinned below.
//
// HOW THIS GUARD COMPUTES. jsdom parses the REAL styles.css; matching is done by the REAL
// selector engine (so `:has()`, `>` and `[data-viewport]` behave), and this file resolves the
// cascade itself — importance, then specificity, then source order — because jsdom's
// getComputedStyle does NOT expand the `overflow` shorthand into `overflow-y`. A rule that
// exists and LOSES therefore fails here, which is the failure mode that shipped two dead
// fixes. The two named traps are RENDERED (real components, real markup) and the guard walks
// from the trapped control outward to `.layout.single`, asking the only question that
// matters: going out, is the first box that does not let overflow escape a SCROLLER or a CLIP?
//
// WHAT IT DOES NOT PROVE. jsdom does not lay out, so no pixel claim here is verified. The
// 1024×768 @115%/@120% cases are pinned as the RESPONSIVE STATE they produce
// (data-viewport='sm' plus --vh-eff 667.8px / 640px), which is what a `[data-viewport]` rule
// could re-clip under. THAT the deficit exists at those sizes is an operator observation;
// that it has somewhere to go is what this file computes.
import { describe, it, expect, vi, beforeAll, afterAll, afterEach } from 'vitest'
import { render, cleanup, waitFor } from '@testing-library/react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { Logbook } from './components/Logbook'
import { RadioProgView } from './components/RadioProgView'
import { ContestView } from './components/ContestView'
import type { FieldDayStatus, RepeaterSearchResult, RepeaterSearchRow } from './types'
import { classifyViewport } from './useViewport'

// THE BUDGET (2026-10-09). The slowest case here, "Logbook: the Log submit stays reachable with the manual…", takes
// 1.12 s and 0.93 s on one core (two runs), nearly all of it CPU work (4.64 s at a third of a CPU); a loaded full
// suite on this box has run cases up to 20 times slower than one core, 18.7 s for this one. 20 s holds that; a test
// that hangs still fails, after 20 s.
vi.setConfig({ testTimeout: 20_000 })

/** Repeaters' search: unanswered unless a case sets what it returns (the wide-window cases fetch a map). */
const repeaterSearch = vi.hoisted(() => vi.fn())

vi.mock('./api', () => {
  const fn = () => vi.fn().mockResolvedValue(undefined)
  return {
    getSettings: vi.fn().mockResolvedValue(null),
    setSettings: fn(), exportLog: fn(), openPanelWindow: fn(),
    deleteQsoById: fn(), editQsoById: fn(), exportGeneralLog: fn(), importAdif: fn(),
    logOperators: () => Promise.resolve([]), exportLogForOperator: fn(),
    logActivations: () => Promise.resolve([]), exportLogForActivation: fn(),
    logQso: fn(), markQslSentById: fn(), purgeLog: fn(), qrzLookup: fn(),
    // Empty list => no satellite picker rendered; this suite is about the manual form's
    // submit staying reachable, not about the row cluster's width.
    lotwSatNames: () => Promise.resolve([] as string[]), setSatTagById: fn(),
    syncLotwReport: fn(), uploadLotwReport: fn(), qrzPushQso: fn(),
    clublogPushQso: fn(), hrdlogPushQso: fn(),
    downloadLotwReport: fn(), syncQrz: fn(), importPotaAdif: fn(),
    saveTextToDownloads: fn(),
    exportChannels: fn(), geocodeCity: fn(), repeaterTune: fn(),
    repeaterSearch: (...a: unknown[]) => repeaterSearch(...a),
    radioprogListProjects: vi.fn().mockResolvedValue([]),
    radioprogFileNotice: vi.fn().mockResolvedValue(null),
    radioprogSaveProject: fn(), radioprogDeleteProject: fn(),
    // The contest screen's Removed list, read on mount: none removed.
    contestRemoved: () => Promise.resolve([]),
    contestUnmerged: () => Promise.resolve([]),
  }
})
vi.mock('./toast', () => ({ pushToast: vi.fn(), withErrorToast: vi.fn() }))

/** Read a source file of this UI. The jsdom environment leaves `import.meta.url` a non-file
 *  URL, so the node-env sheets' `new URL(…, import.meta.url)` idiom is unavailable here;
 *  vitest's cwd is the `ui` project root. */
function src(rel: string): string {
  return readFileSync(resolve(process.cwd(), 'src', rel), 'utf8')
}

/** Every style rule of the real sheet, flattened out of its at-rule blocks, in source order.
 *  (The sheet's only at-rules are `prefers-reduced-motion` — size-based `@media` is banned
 *  by the layout contract — so descending unconditionally cannot admit a rule that would not
 *  apply.) */
const FLAT: { rule: CSSStyleRule; order: number }[] = []

beforeAll(() => {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
  const style = document.createElement('style')
  style.textContent = src('styles.css')
  document.head.appendChild(style)
  const walk = (rules: CSSRuleList) => {
    for (let i = 0; i < rules.length; i++) {
      const r = rules[i]
      if ((r as CSSStyleRule).selectorText) FLAT.push({ rule: r as CSSStyleRule, order: FLAT.length })
      else if ((r as CSSGroupingRule).cssRules) walk((r as CSSGroupingRule).cssRules)
    }
  }
  walk(style.sheet!.cssRules)
})

afterEach(() => cleanup())

// ── the cascade, computed ───────────────────────────────────────────────────────────────

/** Selector specificity as one comparable number. `:where()` contributes nothing;
 *  `:is()/:not()/:has()` contribute their most specific argument, per selectors-4. */
function specificity(sel: string): number {
  let a = 0
  let b = 0
  let c = 0
  let rest = sel
  // Functional pseudo-classes first — their arguments are scored, not counted.
  rest = rest.replace(/:(where|is|not|has|matches|any)\(([^()]*)\)/g, (_m, name: string, args: string) => {
    if (name !== 'where') {
      const inner = Math.max(0, ...args.split(',').map((s) => specificity(s.trim())))
      a += Math.floor(inner / 10000)
      b += Math.floor((inner % 10000) / 100)
      c += inner % 100
    }
    return ' '
  })
  rest = rest.replace(/::[a-z-]+/g, () => { c++; return ' ' }) // pseudo-elements
  rest = rest.replace(/#[\w-]+/g, () => { a++; return ' ' })
  rest = rest.replace(/\.[\w-]+|\[[^\]]*\]|:[a-z-]+(\([^()]*\))?/g, () => { b++; return ' ' })
  rest.replace(/[a-zA-Z][\w-]*/g, () => { c++; return ' ' }) // type selectors
  return a * 10000 + b * 100 + c
}

interface Cand { prop: string; value: string; important: boolean; spec: number; order: number }

function better(a: Cand, b: Cand | null): boolean {
  if (!b) return true
  if (a.important !== b.important) return a.important
  if (a.spec !== b.spec) return a.spec > b.spec
  return a.order >= b.order
}

/**
 * The overflow-y that actually applies to `el`: the winner across the `overflow` shorthand
 * and the `overflow-y` longhand, over every rule of the real sheet that matches, plus the
 * inline style. jsdom's getComputedStyle cannot answer this — it reports the two properties
 * from different rules and never expands the shorthand.
 *
 * Two known simplifications, both of which can only make this STRICTER, never laxer:
 * no rule in the sheet declares the shorthand and a longhand in the same block (checked, 0),
 * so declaration order WITHIN a block is not modelled; and the used-value coupling — a box
 * whose other axis is not `visible` computes this one to `auto` — is not applied, so a
 * one-axis declaration reads here as an escape rather than as a scroller.
 */
function overflowY(el: Element): string {
  let win: Cand | null = null
  const consider = (
    decl: CSSStyleDeclaration,
    spec: number,
    order: number,
  ) => {
    for (const prop of ['overflow', 'overflow-y'] as const) {
      const value = decl.getPropertyValue(prop).trim()
      if (!value) continue
      const cand: Cand = {
        prop,
        value,
        important: decl.getPropertyPriority(prop) === 'important',
        spec,
        order,
      }
      if (better(cand, win)) win = cand
    }
  }
  for (const { rule, order } of FLAT) {
    let hit = false
    try {
      hit = el.matches(rule.selectorText)
    } catch {
      continue // a selector this jsdom cannot parse cannot be applying either
    }
    if (hit) consider(rule.style, specificity(rule.selectorText), order)
  }
  // Inline style: after every author rule, and not specificity-ordered against them.
  consider((el as HTMLElement).style, Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER)
  if (!win) return 'visible'
  const w = win as Cand
  if (w.prop === 'overflow-y') return w.value
  const parts = w.value.split(/\s+/)
  return parts[1] ?? parts[0] // `overflow: <x> <y>` — one value sets both
}

/**
 * The declaration that wins `prop` on `el`, computed the way overflowY() computes its one property:
 * every rule of the real sheet that matches, then the inline style; importance, then specificity,
 * then source order. jsdom expands the `flex` shorthand into `flex-basis`, so a basis declared
 * either way is read here.
 */
function declWinner(el: Element, prop: string): { value: string; selector: string } | null {
  let win: (Cand & { selector: string }) | null = null
  const consider = (decl: CSSStyleDeclaration, spec: number, order: number, selector: string) => {
    const value = decl.getPropertyValue(prop).trim()
    if (!value) return
    const cand = { prop, value, important: decl.getPropertyPriority(prop) === 'important', spec, order, selector }
    if (better(cand, win)) win = cand
  }
  for (const { rule, order } of FLAT) {
    let hit = false
    try {
      hit = el.matches(rule.selectorText)
    } catch {
      continue
    }
    if (hit) consider(rule.style, specificity(rule.selectorText), order, rule.selectorText)
  }
  consider((el as HTMLElement).style, Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER, '(inline style)')
  const w = win as (Cand & { selector: string }) | null
  return w && { value: w.value, selector: w.selector }
}

/** A box that lets its descendants' block-end overflow escape outward. */
const escapes = (v: string) => v === 'visible'
/** A box that can be SCROLLED to reach the overflow it holds. */
const scrolls = (v: string) => v === 'auto' || v === 'scroll'

/**
 * The fate of block-end deficit produced at `el`: walk outward to `stopAt` (inclusive) and
 * report the FIRST box that does not let the overflow escape. `scroll` = reachable,
 * `clip` = trapped, `none` = it reached the view root with nothing owning it.
 */
function deficitFate(el: Element, stopAt: Element): { fate: 'scroll' | 'clip' | 'none'; at: string } {
  const name = (n: Element) => `${n.tagName.toLowerCase()}.${[...n.classList].join('.')}`
  let node: Element | null = el
  while (node) {
    const oy = overflowY(node)
    if (!escapes(oy)) return { fate: scrolls(oy) ? 'scroll' : 'clip', at: `${name(node)} {overflow-y:${oy}}` }
    if (node === stopAt) break
    node = node.parentElement
  }
  return { fate: 'none', at: name(stopAt) }
}

// ── the two operator-reported window states ─────────────────────────────────────────────

const ZOOMS = [1.15, 1.2] as const
const WINDOW_W = 1024
const WINDOW_H = 768

function applyViewport(zoom: number): void {
  const d = document.documentElement
  d.setAttribute('data-viewport', classifyViewport(WINDOW_W / zoom))
  d.style.setProperty('--ui-zoom', String(zoom))
  d.style.setProperty('--vw-eff', `${WINDOW_W / zoom}px`)
  d.style.setProperty('--vh-eff', `${WINDOW_H / zoom}px`)
}

/** `<main class="layout single">` with the view inside it, exactly as App.tsx mounts it. */
function mountSingle(view: React.ReactElement) {
  return render(<main className="layout single">{view}</main>)
}

describe('.layout.single cannot own its deficit — so the .panel it wraps must', () => {
  it('Logbook: the "Log" submit stays reachable with the manual form open', async () => {
    for (const zoom of ZOOMS) {
      applyViewport(zoom)
      const { getByRole, container } = mountSingle(
        <Logbook defaultBand="20m" defaultFreqMhz={14.074} defaultMode="SSB" />,
      )
      // Open the manual entry form — the un-shrinkable block that makes the deficit.
      getByRole('button', { name: 'Log QSO' }).click()
      const submit = await waitFor(() => getByRole('button', { name: 'Log' }))
      const root = container.querySelector('main.layout.single')!
      const { fate, at } = deficitFate(submit, root)
      expect(
        fate,
        `1024×768 @ ${Math.round(zoom * 100)}%: the deficit the open log form makes is ` +
          `${fate === 'clip' ? `CLIPPED at ${at}` : 'owned by nothing'} — the "Log" button ` +
          'goes off the bottom with no scroller between it and the clip.',
      ).toBe('scroll')
      cleanup()
    }
  })

  it('Program: the delivery row (Export for CHIRP…/CSV/Save list to Memories/Clear) stays reachable', async () => {
    for (const zoom of ZOOMS) {
      applyViewport(zoom)
      const { getByRole, container } = mountSingle(<RadioProgView myGrid="EN52" catOk={false} />)
      const chirp = await waitFor(() => getByRole('button', { name: /Export for CHIRP/ }))
      const root = container.querySelector('main.layout.single')!
      const { fate, at } = deficitFate(chirp, root)
      expect(
        fate,
        `1024×768 @ ${Math.round(zoom * 100)}%: the delivery row sits below two 120px-floored ` +
          `scrollers and its deficit is ${fate === 'clip' ? `CLIPPED at ${at}` : 'owned by nothing'} ` +
          '— Export for CHIRP…, Export CSV, Save list to Memories and Clear all go off the bottom.',
      ).toBe('scroll')
      cleanup()
    }
  })
})

describe("Program's narrow stack: neither half is ever shorter than what it holds", () => {
  // THE DEFECT (2026-10-01). At a narrow effective width — data-viewport sm or xs, which is
  // the 1024×768 floor at a 100 % scale, 1366×768 at 125 % and 1920×1080 at 175 % — the source
  // pane and the channel list stack in one column. Its rows were `minmax(0, 1fr)`: two equal
  // halves of whatever the panel had left, 187 px each at the floor, while the source half holds
  // the origin, radius, fetch and filter rows above a results list floored at 120 px, 392 px in
  // all. Nothing between the rows scrolls, so the source overflowed its row and the channel list,
  // painted later, sat on top of the results: in Chrome `elementFromPoint` found `.rp-chan-rows`
  // at all 24 Tune and Add buttons of a 12-machine search, scrolled or not. The panel's own
  // scrollbar (the fate this file pins above) never fired, because a row that may shrink to zero
  // never pushes on the panel.
  //
  // THE RULE. The narrow rows floor at their content, `minmax(min-content, 1fr)`, so the stack
  // grows past the panel and the panel scrolls. That floor is only honest if each list puts its
  // OWN floor into it and not its whole list: `flex: 1` is a 0 % basis, and a percentage basis in
  // a column whose height is being worked out from its content resolves to `content` (CSS Flexbox
  // §7.2.3), so the source row grew to the full list (669 px for 14 machines in Chrome) and the
  // results stopped scrolling. A zero LENGTH basis on both lists keeps them scrollers at their
  // 120 px floor. Both halves are computed here; whether the floor is big enough is geometry,
  // which only a real browser can measure (it was, at the three narrow sizes above).
  const NARROW = ['sm', 'xs'] as const
  /** The minimum of a track size: `minmax(<min>, <max>)` → <min>; a single keyword is its own. */
  const trackMin = (v: string) => /^minmax\(\s*([^,]+?)\s*,/.exec(v)?.[1] ?? v.trim()

  afterEach(() => document.documentElement.removeAttribute('data-viewport'))

  for (const vp of NARROW) {
    it(`[data-viewport='${vp}']: the stacked rows floor at their content, and each list adds only its own floor`, async () => {
      document.documentElement.setAttribute('data-viewport', vp)
      const { container } = mountSingle(<RadioProgView myGrid="EN52" catOk={false} />)
      const body = await waitFor(() => {
        const b = container.querySelector('.rp-body')
        expect(b, 'Program rendered no .rp-body').not.toBeNull()
        return b!
      })
      const explicit = declWinner(body, 'grid-template-rows')
      expect(
        explicit === null || explicit.value === 'none',
        `\`${explicit?.selector} { grid-template-rows: ${explicit?.value} }\` gives the stack an explicit row, ` +
          'which the content floor on the implicit rows does not reach.',
      ).toBe(true)
      const rows = declWinner(body, 'grid-auto-rows')
      expect(rows, 'no rule sizes the stacked rows').not.toBeNull()
      expect(
        trackMin(rows!.value),
        `\`${rows!.selector} { grid-auto-rows: ${rows!.value} }\`: a stacked row may be shorter than the ` +
          'half it holds, so the source spills under the channel list (Tune and Add unclickable).',
      ).toBe('min-content')
      // The results card and its body (2026-10-02, the cards) sit between the list and the stacked row, so they
      // carry the same zero LENGTH basis: a percentage there would hand the row the whole list just the same. So do
      // the box the map and the list share and the list's own column (2026-10-03, side by side on a wide window).
      for (const sel of ['.rp-results', '.rp-chan-rows', '.rp-found', '.rp-found-body', '.rp-split', '.rp-list']) {
        const list = container.querySelector(sel)
        expect(list, `Program rendered no ${sel}`).not.toBeNull()
        const basis = declWinner(list!, 'flex-basis')
        expect(
          basis?.value,
          `${sel} resolves flex-basis \`${basis?.value}\` (${basis?.selector}): a percentage or content basis puts ` +
            'the WHOLE list into the stacked row, which then grows to it and the list stops scrolling.',
        ).toMatch(/^0(px|em|rem)$/)
      }
    })
  }

  it('the wider tiers keep the two columns, and the narrow rows reach none of them', async () => {
    // From lg the source column holds the map and the list side by side, so it takes the room, and the channel
    // list's column keeps a width of its own: a floor its rows fit in (the Remote page's Tune included) and a measure.
    const COLUMNS = { md: 'minmax(0, 1.3fr) minmax(320px, 1fr)', lg: 'minmax(0, 1fr) clamp(520px, 26%, 600px)', xl: 'minmax(0, 1fr) clamp(520px, 26%, 600px)', xxl: 'minmax(0, 1fr) clamp(520px, 26%, 600px)', xxxl: 'minmax(0, 1fr) clamp(520px, 26%, 600px)' }
    for (const vp of ['md', 'lg', 'xl', 'xxl', 'xxxl'] as const) {
      document.documentElement.setAttribute('data-viewport', vp)
      const { container } = mountSingle(<RadioProgView myGrid="EN52" catOk={false} />)
      const body = await waitFor(() => container.querySelector('.rp-body')!)
      expect(declWinner(body, 'grid-auto-rows'), `[data-viewport='${vp}'] .rp-body sizes rows it does not stack`).toBeNull()
      expect(declWinner(body, 'grid-template-columns')?.value, `[data-viewport='${vp}']`).toBe(COLUMNS[vp])
      cleanup()
    }
  })
})

describe('Repeaters on a wide window: the map and the list side by side, each the whole height', () => {
  // THE REPORT (the operator, testing 2026-10-03): "the screen is narrow and in the middle and you have a lot of
  // room on the screen to resize everything, the list is at the bottom and could be bigger." THE RULING: "On a wide
  // window the map and the list sit side by side, each the full height, so the list shows many more rows. On a
  // narrow window: the map above, the list below filling the rest." Wide is lg and xl, an effective width of 1600
  // px and up (1366×768 at the default 85 %, 1920×1080, 2560×1440, 3440×1440); md and below are narrow. Before, the
  // map took two parts of the column to the list's one and the list sat at its 120 px floor (2.5 rows at 1366×768).
  // This computes what the winning rules say; what Chrome lays out from them was measured at those four sizes.
  const WIDE = ['lg', 'xl', 'xxl', 'xxxl'] as const
  const NARROW = ['md', 'sm', 'xs'] as const
  const ZERO = /^0(px|em|rem)$/

  /** hearham's, with its map pin, so the map is drawn above (or beside) the list. */
  const machine = (call: string, mhz: number, dLat: number): RepeaterSearchRow => ({
    record: {
      source: 'hearham', sourceId: `hh-${call}`, callsign: call, outputMhz: mhz, inputMhz: mhz + 0.6,
      ctcssEncHz: 103.5, ctcssDecHz: null, dcs: null, lat: 42.3 + dLat, lon: -89.0, city: 'Rockford', county: '',
      state: 'IL', fm: true, dmr: false, dstar: false, fusion: false, dmrColorCode: null, bandwidthKhz: null,
      operational: true, openUse: true, updated: null, distanceKm: 10, bearingDeg: 90,
    },
    channel: {
      id: `hearham:${call}`, name: call, rxMhz: mhz, duplex: 'plus', offsetMhz: 0.6, toneMode: 'tone',
      rtoneHz: 103.5, ctoneHz: 103.5, dtcsCode: 23, mode: 'fm', comment: 'Rockford',
      source: { source: 'hearham', sourceId: `hh-${call}`, callsign: call },
    },
    sources: [{ source: 'hearham', sourceId: `hh-${call}`, channelId: `hearham:${call}`, updated: null }],
    disagreements: [],
    map: { lat: 42.3 + dLat, lon: -89.0, callsign: call, outputMhz: mhz, city: 'Rockford' },
  })
  const RESULT: RepeaterSearchResult = {
    lists: [{ source: 'hearham', fetchedUtc: Math.floor(Date.now() / 1000) - 3600, stale: false }],
    coverageGap: null, missingStates: [], rsgbUnavailable: false, rsgbBeyond: [],
    rows: [machine('W9AAA', 146.94, 0), machine('W9BBB', 147.18, 0.1), machine('W9CCC', 444.35, 0.2)],
  }

  /** The view at `vp`, fetched, with its map drawn: the split, its map and its list, and the Search card's body. */
  async function fetchedAt(vp: string) {
    document.documentElement.setAttribute('data-viewport', vp)
    repeaterSearch.mockResolvedValue(RESULT)
    const { getByRole, container } = mountSingle(<RadioProgView myGrid="EN52" catOk={false} />)
    getByRole('button', { name: /Fetch repeaters/ }).click()
    const map = await waitFor(() => {
      const m = container.querySelector('.rp-map')
      expect(m, `[data-viewport='${vp}']: no map after a fetch`).not.toBeNull()
      return m!
    })
    const split = map.parentElement!
    const list = container.querySelector('.rp-results')!.parentElement!
    expect(split.classList.contains('rp-split'), 'the map is not in the box it shares with the list').toBe(true)
    expect(list.classList.contains('rp-list') && list.parentElement === split, 'the list is not in its own column beside the map').toBe(true)
    return { split, map, list, stage: map.querySelector('.rp-map-stage')!, search: container.querySelector('.rp-query > .rp-card-body')! }
  }
  const grows = (el: Element) => Number(declWinner(el, 'flex-grow')?.value ?? '0') > 0

  // jsdom has no 2-D canvas; the map draws nothing here, and its box is all this reads.
  let canvas: { mockRestore(): void } | undefined
  beforeAll(() => {
    canvas = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
  })
  afterAll(() => canvas?.mockRestore())
  afterEach(() => {
    document.documentElement.removeAttribute('data-viewport')
    repeaterSearch.mockReset()
  })

  for (const vp of WIDE) {
    it(`[data-viewport='${vp}']: the map and the list share one row, each taking the whole height; the Search card flows`, async () => {
      const { split, map, list, stage, search } = await fetchedAt(vp)
      expect(declWinner(split, 'flex-direction')?.value, `[data-viewport='${vp}']: the map is not beside the list`).toBe('row')
      for (const [name, el] of [['the split', split], ['the map', map], ['the list', list]] as const) {
        expect(grows(el), `[data-viewport='${vp}']: ${name} does not take the room it is given`).toBe(true)
        expect(declWinner(el, 'flex-basis')?.value, `[data-viewport='${vp}']: ${name}'s basis`).toMatch(ZERO)
      }
      expect(grows(stage), `[data-viewport='${vp}']: the drawing does not take the map's whole height`).toBe(true)
      // A reading width inside the card: the list's rows stop growing where a row reads as one line.
      expect(declWinner(list, 'max-width')?.value ?? 'none', `[data-viewport='${vp}']: the list's rows stretch across the window`).toMatch(/^\d+px$/)
      // Compact: the Search card's rows flow along its width instead of stacking one under another.
      expect(declWinner(search, 'flex-direction')?.value, `[data-viewport='${vp}']: the Search card stacks its rows`).toBe('row')
      expect(declWinner(search, 'flex-wrap')?.value, `[data-viewport='${vp}']: the Search card's rows cannot wrap`).toBe('wrap')
    })
  }

  for (const vp of NARROW) {
    it(`[data-viewport='${vp}']: the map above at a height of its own, the list below taking the rest`, async () => {
      const { split, map, list, stage, search } = await fetchedAt(vp)
      expect(declWinner(split, 'flex-direction')?.value, `[data-viewport='${vp}']: the map is not above the list`).toBe('column')
      expect(grows(map), `[data-viewport='${vp}']: the map shares the surplus the list should take`).toBe(false)
      expect(grows(list), `[data-viewport='${vp}']: the list does not take the height left under the map`).toBe(true)
      expect(declWinner(list, 'flex-basis')?.value, `[data-viewport='${vp}']: the list's basis`).toMatch(ZERO)
      // The map's height is its drawing's floor, never nothing: a map that short is no map (2026-10-02).
      expect(declWinner(stage, 'min-height')?.value ?? '0px', `[data-viewport='${vp}']: the drawing has no floor`).not.toMatch(/^0(px)?$/)
      expect(declWinner(search, 'flex-direction')?.value ?? 'column', `[data-viewport='${vp}']`).toBe('column')
    })
  }
})

describe('the .panel-rooted views of .layout.single, as a class', () => {
  // The views App.tsx mounts as `.layout.single > .panel`. Two were the reported traps;
  // Settings and POTA were already safe and are here so the check cannot go vacuous — they
  // were green before the fix and must stay green after it.
  //
  // The Field Day DASHBOARD joined them on 2026-08-30, when it was moved out of the
  // three-pane operating workspace (see the describe below for why). It arrives already
  // safe — this rule is where its valve now comes from — but it is the view whose column
  // has a proven deficit, so it is the one that most needs to stay in the census.
  const PANEL_VIEWS: { file: string; classes: string; what: string }[] = [
    { file: 'components/Logbook.tsx', classes: 'panel log-view logbook', what: 'Logbook' },
    { file: 'components/RadioProgView.tsx', classes: 'radioprog panel', what: 'Program' },
    { file: 'components/SettingsPanel.tsx', classes: 'panel settings-panel', what: 'Settings' },
    { file: 'components/PotaSotaView.tsx', classes: 'panel pota-view pota-hunter', what: 'POTA/SOTA' },
    { file: 'components/ContestView.tsx', classes: 'conversation panel fieldday', what: 'Field Day dashboard' },
  ]

  /** The panel as App.tsx mounts it, attached so ancestor selectors really match. */
  function mountPanel(classes: string): HTMLElement {
    const main = document.createElement('main')
    main.className = 'layout single'
    const panel = document.createElement('section')
    panel.className = classes
    main.appendChild(panel)
    document.body.appendChild(main)
    return panel
  }

  it('each still roots on the class list this file reasons about', () => {
    for (const v of PANEL_VIEWS) {
      expect(src(v.file), `${v.what} no longer roots on \`${v.classes}\``).toContain(
        `className="${v.classes}"`,
      )
    }
  })

  it('each resolves overflow-y to a SCROLL, not the .panel clip, at every viewport class', () => {
    // Collected rather than asserted view by view, so the failure names EVERY offender and
    // — just as usefully — everything that was already safe. A guard that stops at the first
    // view cannot show it is distinguishing anything.
    const trapped: string[] = []
    for (const vp of ['xs', 'sm', 'md', 'lg', 'xl', 'xxl', 'xxxl'] as const) {
      document.documentElement.setAttribute('data-viewport', vp)
      for (const v of PANEL_VIEWS) {
        const panel = mountPanel(v.classes)
        const oy = overflowY(panel)
        if (!scrolls(oy)) trapped.push(`${v.what} [data-viewport='${vp}'] → overflow-y: ${oy}`)
        panel.parentElement!.remove()
      }
    }
    expect(
      trapped,
      'These `.layout.single > .panel` views resolve overflow-y to a CLIP. Their parent is ' +
        'welded shut by `> .panel { height: 100% }` (scrollHeight can never exceed ' +
        'clientHeight), so whatever the panel\'s flex column cannot shrink is content the ' +
        `operator can never reach:\n  ${trapped.join('\n  ')}\n`,
    ).toEqual([])
  })

  it('keeps the DEFINITE height that bounds the inner scrollers', () => {
    // The other half of the fix, and the reason it is not `min-height`. `.settings-scroll`,
    // `.log-scroll` and `.rp-results` are `flex: 1` boxes: they bound only while the panel's
    // height is definite. Relax this to `min-height` and each inflates to its whole content
    // (Flexbox §9.9.1) — Settings would stop scrolling and the Logbook virtualizer, which
    // measures `.log-scroll`, would mount every row.
    for (const v of PANEL_VIEWS) {
      const panel = mountPanel(v.classes)
      expect(
        getComputedStyle(panel).height,
        `${v.what}: the panel's height is no longer definite — the inner scrollers lose their bound`,
      ).toBe('100%')
      panel.parentElement!.remove()
    }
  })
})

// ── the same defect class, one level down inside the Field Day column ────────────────────
//
// The Field Day view is a plain `.layout.single > .panel` view — `<main class="layout single">`
// → `<section class="conversation panel fieldday">` — and is in the PANEL_VIEWS census above
// accordingly. (It used to mount in the three-pane operating workspace,
// `.layout[data-three-pane]` → `.grid-center`; the operator asked on 2026-08-30 why a
// scoreboard was wearing a waterfall, and App.tsx moved it. The shell swap is guarded in
// fdDashboardShell.test.tsx; what is guarded HERE is that the column's own deficit story
// survived it, which is why this block re-mounts the view in the new chain rather than
// trusting that it did.)
//
// THE DEFECT (2026-08-04). The Field Day column is: banner, header, operator row, score
// tiles, sections board, the Bonuses disclosure, the log. Every one of them is
// `flex: 0 0 auto` EXCEPT the sections board (`SECTIONS_BOARD_WRAP { flex: 1 1 auto;
// minHeight: 0 }`), which made the board the column's single unfloored absorber: it paid
// for every sibling's growth all the way down to zero, and past zero `.panel`'s clip ate
// the rest. `.fd-bonuses-list`'s `max-height: calc(0.3 * var(--vh-eff))` was written as the
// fix and carried a comment claiming "the growth now stops here instead of travelling to
// the siblings" — but a cap is a fraction of the SAME viewport the slack comes from, so it
// bounds the list's own height and does nothing about that height displacing anyone. Open
// Bonuses at 1200×750 and the club-loved sections board still went to a blank strip, with
// the residual off the bottom of the log and no scrollbar anywhere in the chain.
//
// THE TWO HALVES, and neither works alone. A floor on the board with no valve above it
// converts the crush into a CLIP (strictly worse); a valve with no floor never fires,
// because an unfloored `flex: 1 1 auto` child shrinks to zero before the column can
// overflow. So: the board carries the floor, and `.fieldday` owns the deficit past it.
//
// WHAT THIS CANNOT PROVE: jsdom does not lay out, so "the board keeps 180px" is not
// verified here — what is verified is that the floor exists on the box the outer flex
// actually sizes, that nothing inside it competes for that floor, and that the deficit the
// floor creates has somewhere to go.
describe('Field Day: opening Bonuses must not pay for itself out of the sections board', () => {
  const FD: FieldDayStatus = {
    composing: [
      { key: 'CLASS', raw: '2A' },
      { key: 'SECTION', raw: 'WI', domain: 'fd_sections' },
    ],
    running: false,
    state: 'Idle',
    qsoCount: 0,
    sections: 0,
    points: 0,
    log: [],
  }

  /** The view inside the real chain App.tsx mounts it in — the single-column panel shell
   *  (App.tsx, the `case 'fieldDay':` dashboard branch), NOT the three-pane workspace it
   *  left. Pinned to the source in fdDashboardShell.test.tsx. */
  function mountFieldDay() {
    return render(
      <main className="layout single">
        <ContestView fieldDay={FD} onSetMode={() => {}} />
      </main>,
    )
  }

  it('the log the open Bonuses list pushes down has a legal fate at every viewport class', async () => {
    // The subject is the LOG HEAD, deliberately: the bonus rows themselves sit in
    // `.fd-bonuses-list`, which scrolls, so a walk started there stops at the list's own
    // scroller and reports success no matter how broken the column is. The log head is the
    // displaced sibling — `flex: 0 0 auto`, no scroller of its own — so it asks the real
    // question the cap never answered.
    const trapped: string[] = []
    for (const vp of ['xs', 'sm', 'md', 'lg', 'xl', 'xxl', 'xxxl'] as const) {
      document.documentElement.setAttribute('data-viewport', vp)
      const { getByRole, container } = mountFieldDay()
      getByRole('button', { name: /Bonuses/ }).click()
      await waitFor(() => getByRole('group', { name: 'Claimed FD bonuses' }))
      const head = container.querySelector('.fd-log-head')!
      const { fate, at } = deficitFate(head, container.querySelector('main.layout')!)
      if (fate !== 'scroll') trapped.push(`[data-viewport='${vp}'] → ${fate} at ${at}`)
      cleanup()
    }
    expect(
      trapped,
      'With Bonuses open the log is pushed below the fold and its deficit is owned by ' +
        `nothing that can be scrolled:\n  ${trapped.join('\n  ')}\n` +
        '`.fd-bonuses-list { max-height: calc(0.3 * var(--vh-eff)) }` cannot fix this — it ' +
        'caps the LIST, not the displacement. The column needs the valve.',
    ).toEqual([])
  })

  /** The board wrap, and the grid inside it (header + grid; the grid is the scrolling one). */
  function boardBoxes() {
    const { container } = mountFieldDay()
    const wrap = container.querySelector<HTMLElement>('[aria-label="Worked sections board"]')!
    return { wrap, grid: wrap.lastElementChild as HTMLElement }
  }
  const px = (v: string) => parseFloat(v) || 0

  it('the sections board carries the floor the column stops shrinking at', () => {
    const board = boardBoxes().wrap
    expect(
      px(board.style.minHeight),
      `SECTIONS_BOARD_WRAP declares min-height: ${board.style.minHeight || '(none)'}. It is the ` +
        'ONLY flex-grow child of the Field Day column, so with no floor it is where every ' +
        "sibling's growth is charged — the operator's blank-strip sections board. The floor " +
        'must be on THIS box: it is the one the outer flex sizes.',
    ).toBeGreaterThan(0)
  })

  it("the board's own scroller does not compete for that floor", () => {
    const grid = boardBoxes().grid
    expect(
      px(grid.style.minHeight),
      `SECTIONS_GRID declares min-height: ${grid.style.minHeight || '(none)'}. This box is the ` +
        'board\'s interposed SCROLLER; a hard floor on it is invisible to the outer column ' +
        'and cannot shrink, so once the wrap is squeezed the grid paints straight through ' +
        'the Bonuses section below it. The floor belongs on the wrap, which yields to it.',
    ).toBe(0)
  })
})
