import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { CHIP_BANDS } from './features/myBands'
import { LEFT_SIDE_MAX_SHARE, LEFT_SIDE_MIN_EM, leftSideRange, logColValue } from './features/paneColumns'

// THE PANE-GRID STRUCTURAL SHEET (2026-07-30 layout assessment, design3 §3/§5).
//
// cockpit-panes.css is deliberately a SEPARATE file with one rule of its own: every
// selector is flat — a single class, optionally qualified by `[data-cols]`. Uniform
// specificity means a cascade war between two structural rules is unrepresentable, which
// is the entire reason this file exists. The bug class it retires shipped twice in one
// day: `.phone-cockpit { overflow-y:auto }` lost to `.layout.single.phone-cockpit
// { overflow:hidden }` ((0,1,0) vs (0,3,0)) and CW's twin lost to a shorthand later in
// its own block. Both "fixes" were dead the moment they landed and nothing noticed for
// five weeks.
//
// So the guards below are: flat selectors only (no rule can outrank another by accident),
// a FENCE — styles.css declares none of these classes, so there is no second file to lose
// to — and the two structural contracts the region itself must satisfy.
//
// Honest note on grading: the fence tests are green-by-construction today (the classes
// are new; nothing in styles.css could name them yet). They are regression guards, not
// failing-first repros — their job starts the first time someone "just adds one override"
// to the 19k-line sheet. The specificity and overflow tests were run red against a
// deliberately-broken sheet before landing (a descendant selector and a flipped overflow),
// which is the evidence that they bite.

const read = (name: string) => readFileSync(fileURLToPath(new URL(`./${name}`, import.meta.url)), 'utf8')

const RAW = read('cockpit-panes.css')
const CSS = RAW.replace(/\/\*[\s\S]*?\*\//g, '') // prose must never read as a declaration
const STYLES = read('styles.css').replace(/\/\*[\s\S]*?\*\//g, '')
const MAIN = read('main.tsx')

interface Rule {
  selector: string
  body: string
  order: number
}

/** Brace-aware rule walk (the cockpit-shells.test.ts parser, minus @media handling —
 *  this sheet has no conditional rules, and an at-rule appearing here should FAIL the
 *  flat-selector guard rather than be silently skipped). */
function parseRules(sheet: string): Rule[] {
  const out: Rule[] = []
  let i = 0
  let order = 0
  let selStart = 0
  while (i < sheet.length) {
    const ch = sheet[i]
    if (ch === '{') {
      const sel = sheet.slice(selStart, i).trim()
      i++
      const bodyStart = i
      let depth = 1
      while (i < sheet.length && depth > 0) {
        if (sheet[i] === '{') depth++
        else if (sheet[i] === '}') depth--
        i++
      }
      const body = sheet.slice(bodyStart, i - 1)
      order++
      for (const s of sel.split(',')) {
        const one = s.trim().replace(/\s+/g, ' ')
        if (one) out.push({ selector: one, body, order })
      }
      selStart = i
    } else {
      i++
    }
  }
  return out
}

const RULES = parseRules(CSS)

/** parseRules for the 19k-line sheet: DESCENDS into @media/@supports bodies (a fenced
 *  class or a pane-frame floor hiding inside a media block is still a violation), skips
 *  other at-rule bodies (@keyframes frame selectors are not rules on elements). The flat
 *  guard above deliberately keeps the NON-descending walk for cockpit-panes.css, where an
 *  at-rule must FAIL the flat-selector test rather than be recursed into. */
function parseStylesRules(sheet: string, out: Rule[] = [], counter = { n: 0 }): Rule[] {
  for (const r of parseRules(sheet)) {
    if (r.selector.startsWith('@')) {
      if (/^@(media|supports)\b/.test(r.selector)) parseStylesRules(r.body, out, counter)
    } else {
      counter.n++
      out.push({ ...r, order: counter.n })
    }
  }
  return out
}

const STYLES_RULES = parseStylesRules(STYLES)

/** A selector this sheet is allowed to use: one class, optionally + one region-state
 *  attribute (`[data-cols=…]` or `[data-flow=…]`). Anything else — a descendant, a
 *  combinator, a second class, a tag, an id, a pseudo — is a specificity gradient, i.e.
 *  a future cascade war. */
// `[data-pin='off']`: the pinned header's one state, written by the TX strip (CockpitTxStrip decidePin);
// `[data-menu='open']`: the pinned header while a menu it opens is open (CockpitHeader).
// `[data-fold='on']`: a TX dock that does not fit whole, and its keep row (CockpitTxStrip decideFold).
const FLAT = /^\.[a-z][a-z0-9-]*(\[data-(cols='[123]'|flow='(stack|fill)'|pin='off'|menu='open'|fold='on'|squeeze='on'|capped='on')\])?$/

/** (classes+attributes, ids) — flat rules are all (0,1,0) or (0,2,0). */
function specificity(sel: string): number {
  return (sel.match(/\.[a-z][a-z0-9-]*|\[[^\]]+\]/g) ?? []).length
}

/** Final overflow-y a block computes — in-block declaration order, with the `overflow`
 *  shorthand resetting the longhand (its y value is the last of up to two). */
function blockOverflowY(body: string): string | null {
  let v: string | null = null
  for (const decl of body.split(';')) {
    const m = /^\s*(overflow(?:-y)?)\s*:\s*(\S[^]*?)\s*$/.exec(decl)
    if (!m) continue
    if (m[1] === 'overflow') {
      const parts = m[2].split(/\s+/)
      v = parts.length === 2 ? parts[1] : parts[0]
    } else {
      v = m[2]
    }
  }
  return v
}

/** Final value of a custom property a block computes (last declaration wins in-block).
 *  `name` is a literal property name — no regex metacharacters. */
function blockVar(name: string) {
  return (body: string): string | null => {
    let v: string | null = null
    for (const decl of body.split(';')) {
      const m = new RegExp(`^\\s*${name}\\s*:\\s*(\\S[^]*?)\\s*$`).exec(decl)
      if (m) v = m[1].replace(/\s+/g, ' ')
    }
    return v
  }
}

/** THE REGION'S STAMPED STATE — two facts, deliberately two attributes (useRegionCols).
 *
 *  `cols` is a TRACK COUNT: min(measured tier, the number of column groups the cockpit
 *  can actually fill right now). It is a CONTENT budget, so it may be 1 on a 3440-wide
 *  window — the ⊞ Panels menu reaches it.
 *  `flow` is the WIDTH claim: 'stack' only when the region MEASURED narrow, 'fill'
 *  otherwise. Everything that is true because the region is narrow (content-height rows,
 *  the region owning the scrollbar, fill panes collapsing to content) hangs off `flow`.
 *
 *  Conflating the two is the bug this split exists to kill: `data-cols='1'` used to carry
 *  both, so unticking a cockpit's panes on an ultrawide put the region into the narrow
 *  layout and left the whole surplus blank. */
interface RegionState {
  cols: 1 | 2 | 3
  flow: 'stack' | 'fill'
}

/** Every state useRegionCols can actually stamp. 'stack' implies measured tier 1, and
 *  cols = min(1, maxCols) = 1 — so there is no (2|3, 'stack'). Guarded live in
 *  useRegionCols.test.tsx; enumerated here so a sheet rule for an unreachable state
 *  cannot masquerade as coverage. */
const REGION_STATES: RegionState[] = [
  { cols: 1, flow: 'stack' },
  { cols: 1, flow: 'fill' },
  { cols: 2, flow: 'fill' },
  { cols: 3, flow: 'fill' },
]

const stateName = (st: RegionState) => `data-cols='${st.cols}' data-flow='${st.flow}'`

/** Cascade winner of a per-block-computed property for a `.cockpit-panes` element in
 *  state `st`: the base class rule plus whichever attribute variants match, resolved by
 *  specificity then source order. */
function regionWinner<T>(
  st: RegionState,
  blockValue: (body: string) => T | null,
): { value: T; selector: string } | null {
  const matching = new Set([
    '.cockpit-panes',
    `.cockpit-panes[data-cols='${st.cols}']`,
    `.cockpit-panes[data-flow='${st.flow}']`,
  ])
  let win: { value: T; selector: string; spec: number; order: number } | null = null
  for (const r of RULES) {
    if (!matching.has(r.selector)) continue
    const v = blockValue(r.body)
    if (v === null) continue
    const spec = specificity(r.selector)
    if (!win || spec > win.spec || (spec === win.spec && r.order >= win.order)) {
      win = { value: v, selector: r.selector, spec, order: r.order }
    }
  }
  return win && { value: win.value, selector: win.selector }
}

/** Cascade winner of a property for a `.cockpit-col` element, computed across BOTH
 *  sheets. The fence says styles.css may not name the class at all — but a guard that
 *  only reads its own sheet proves nothing about the cascade, and "the override lived in
 *  the other file" is this codebase's signature failure. styles.css rules sort first
 *  (main.tsx imports it first), so an equal-specificity structural rule wins the tie. */
function colWinner<T>(
  blockValue: (body: string) => T | null,
): { value: T; selector: string; sheet: string } | null {
  const candidates: Array<{ r: Rule; sheet: string; rank: number }> = [
    ...STYLES_RULES.map((r) => ({ r, sheet: 'styles.css', rank: 0 })),
    ...RULES.map((r) => ({ r, sheet: 'cockpit-panes.css', rank: 1 })),
  ]
  let win: { value: T; selector: string; sheet: string; spec: number; key: number } | null = null
  for (const { r, sheet, rank } of candidates) {
    // Subject-only: a rule whose SUBJECT is the column is a rule on the column.
    const parts = r.selector.split(/\s*[>+~]\s*|\s+/)
    if (!/\.cockpit-col(?![a-z0-9-])/.test(parts[parts.length - 1])) continue
    const v = blockValue(r.body)
    if (v === null) continue
    const spec = specificity(r.selector)
    const key = rank * 1e6 + r.order
    if (!win || spec > win.spec || (spec === win.spec && key >= win.key)) {
      win = { value: v, selector: r.selector, sheet, spec, key }
    }
  }
  return win && { value: win.value, selector: win.selector, sheet: win.sheet }
}

/** A box whose computed overflow-y makes it a scroll container. */
const SCROLLS = (v: string) => v === 'auto' || v === 'scroll'

describe('every selector is flat (uniform specificity ⇒ no cascade war is possible)', () => {
  it('cockpit-panes.css uses only single classes and region-state variants', () => {
    const offenders = RULES.map((r) => r.selector).filter((s) => !FLAT.test(s))
    expect(
      offenders,
      `these selectors can outrank (or be outranked by) a sibling structural rule:\n${offenders.join('\n')}\n` +
        'Structural rules here must all be (0,1,0)/(0,2,0). Style the CONTENT in styles.css instead.',
    ).toEqual([])
  })

  it('no selector exceeds (0,2,0)', () => {
    const over = RULES.map((r) => r.selector).filter((s) => specificity(s) > 2)
    expect(over, `over-specific:\n${over.join('\n')}`).toEqual([])
  })
})

describe('the fence: styles.css never names a structural class', () => {
  // The 19k-line sheet is where every previous override crept in. If it cannot name these
  // classes it cannot fight them — the isolation is the guarantee, not a convention.
  // The dashboard rail's track and its parts (components/DashRail) are structural too: the rail is a
  // column beside the cockpit, sized only here. So are Phone's LEFT SIDE and the two wrappers it
  // stands in (2026-10-03): a styles.css rule naming one could give the wrappers a box, or the side a
  // size, from the sheet that has lost every one of these fights before.
  // The RF scope pane's modifier on FT's waterfall strip (2026-10-04) too: the strip's direction is
  // structure, and the styles.css `.panel` it overrides is exactly the kind of rule that wins a tie.
  for (const cls of ['cockpit-panes', 'cockpit-col', 'cockpit-txdock', 'cockpit-txstrip', 'remote-observer-strip', 'cockpit-pane-acts', 'cockpit-recall', 'cockpit-recall-kept', 'cockpit-recall-hold', 'cockpit-recall-box', 'remote-cockpit-lower', 'remote-observer-dock', 'cockpit-colseam', 'cockpit-colseam-2', 'cockpit-colseam-3', 'dash-rail', 'dash-rail-seam', 'dash-rail-head', 'dash-rail-acts', 'dash-rail-col', 'cockpit-flat', 'cockpit-leftrow', 'cockpit-stage', 'cockpit-left', 'cockpit-left-col', 'cockpit-left-seam', 'cockpit-rfbeside', 'op-rail-floor', 'macro-bank', 'macro-bank-shared-12', 'macro-bank-shared-16', 'macro-quad', 'freedv-pane', 'freedv-heard',
    // The 1080p pass (2026-11-01): the compact dock's meters cell and in-row status, the keyboard docks'
    // key floor, the folded top bar and now-bar, the header's ⋯ and the shorter CW speed slider. Each is a flat class a component adds; a styles.css rule naming
    // one could undo the fold or the tier from the sheet that has lost these fights before.
    // The strip's TX-state caption box (#613): one width through the TX cycle, a styles.css width would undo it.
    'cockpit-txstrip-state',
    'cockpit-txstrip-meters', 'cockpit-txstrip-meters-needle', 'txmeters-pane', 'txmeters-pane-meter', 'cockpit-txstrip-catnote', 'cq-catnote', 'dock-status-inrow', 'dock-fkeys', 'tier-menu-folded', 'topbar-now', 'now-bar-inbar',
    // The listening level's button in the top bar (#468), the RX meter itself: a styles.css padding or
    // border on it would widen the bar's line, which has no slack at 1366x768 on FT.
    'listen-trigger',
    'ch-overflow', 'ch-overflow-panel', 'ch-overflow-open', 'ch-overflow-start', 'cw-wpm-compact',
    // The My station picker in the top bar (2026-11-03): it stands over the callsign, out of the bar's
    // line; a styles.css margin or width on it would put it back in the line and wrap the bar.
    'mycall-picker', 'station-profile-picker',
    // The TX dock's keep row (2026-11-05): parked alone while the dock is folded. A styles.css position, offset or
    // background on it would park it, or unpark it, from the sheet that cannot see the fold.
    'cockpit-txdock-keep',
    // The header's state words (2026-11-07): zero wide to the header's line breaker, so a word the radio
    // brings never moves Stop TX. A styles.css width, padding or margin on either would give it width back.
    'ch-statecell', 'ch-stateword',
    // …the amplifier's stacked Operate / Standby word: a styles.css display or position would unstack it.
    'amp-op-face', 'amp-op-word', 'amp-op-word-off',
    // …and the transmitter alarm, now the TX strip's last line (2026-11-07): a styles.css position on it
    // could set it over Stop TX.
    'ch-txalarm', 'ch-txalarm-own',
    // …and the TX strip's meter grid (TxMeters `strip`): its column cap decides how much of the strip the meters take.
    'cockpit-txstrip-meters-grid',
    // …and the lane's flag floor off the operating screens: a styles.css min-width on it could undo it.
    'status-lane-keep',
    // …and the lane's own box (2026-11-08): where it stands decides whether the bar's Stop TX moves for it.
    'status-lane', 'status-lane-gap',
    // …and the operator chip beside it (2026-11-14): a styles.css width, flex or padding on it would put its text
    // width back in the bar's line and wrap the Tx-cycle group in French and Russian at the floor.
    'topbar-opchip', 'topbar-opchip-tag', 'topbar-opchip-text',
    // SSTV's composer row (#479): picture side and options side by side, wrapping by the composer's own width.
    // A styles.css direction, basis or floor on one could stack it again or run it past the pane sideways.
    'sstv-compose-row', 'sstv-compose-stage', 'sstv-compose-stage-packed', 'sstv-compose-opts',
    // SSTV's bar and FT's parked strip (2026-11-08): stop surfaces parked in the scrollport, and squeezed or parked
    // short so that nothing covers Stop TX. A styles.css offset, height or overflow on one would undo that.
    'sstv-tx-bar', 'cockpit-ftstrip',
    // The board grid (features/boards): the frame, the head, the canvas, a cell, the widget frame and the pane box, one
    // class each. A styles.css rule naming one could size a widget, or lift the canvas over the transmit strip or the dock.
    'board-frame', 'board-head', 'board-canvas', 'board-cell', 'board-widget', 'board-pane',
    // FT's Stations panel's box, the container its scrolling is decided by: a height or a display on it in styles.css
    // could cut the stations off again.
    'cockpit-stations-box',
    // The edit layer over a board (features/boards/BoardEditLayer): a cap over a widget's own box, its one line, the
    // guide over the canvas. A styles.css rule naming one could put a cap in flow (edit mode would then move the
    // transmit strip) or let it out of its widget's box.
    'board-edit-cap', 'board-edit-tag', 'board-edit-guide', 'board-palette', 'board-edit-handle', 'board-edit-ghost',
    // The Guided board's fixed card and Calling-you heights, its rows and its Call button (THE GUIDED BOARD below): a
    // styles.css height on the card would let a list move under the pointer between two clicks.
    'gd-contact', 'gd-callers', 'gd-contact-narrow', 'gd-callers-narrow', 'gd-contact-idle', 'gd-row', 'gd-row-narrow', 'gd-call-btn', 'gd-call-btn-narrow']) {
    it(`styles.css declares no .${cls} rule`, () => {
      const hits = STYLES_RULES
        .map((r) => r.selector)
        .filter((s) => new RegExp(`\\.${cls}(?![a-z0-9-])`).test(s))
      expect(
        hits,
        `styles.css styles .${cls}:\n${hits.join('\n')}\nStructural rules live in ` +
          'cockpit-panes.css ONLY — a second home for them is how the last four fixes died.',
      ).toEqual([])
    })
  }

  it('main.tsx imports cockpit-panes.css AFTER styles.css', () => {
    const styles = MAIN.indexOf("'./styles.css'")
    const panes = MAIN.indexOf("'./cockpit-panes.css'")
    expect(styles, 'main.tsx no longer imports styles.css').toBeGreaterThan(-1)
    expect(panes, 'main.tsx does not import cockpit-panes.css — the sheet is dead').toBeGreaterThan(-1)
    expect(
      panes,
      'cockpit-panes.css must be imported after styles.css: equal-specificity ties go to ' +
        'the later sheet, and the structural rules must win those.',
    ).toBeGreaterThan(styles)
  })
})

/** Cascade winner of a per-block-computed property for an element carrying exactly the class `cls`,
 *  across BOTH sheets (colWinner's rule: styles.css sorts first, so an equal-specificity structural
 *  rule wins a tie). Subject-only. */
function classWinner<T>(
  cls: string,
  blockValue: (body: string) => T | null,
): { value: T; selector: string; sheet: string } | null {
  const candidates: Array<{ r: Rule; sheet: string; rank: number }> = [
    ...STYLES_RULES.map((r) => ({ r, sheet: 'styles.css', rank: 0 })),
    ...RULES.map((r) => ({ r, sheet: 'cockpit-panes.css', rank: 1 })),
  ]
  let win: { value: T; selector: string; sheet: string; spec: number; key: number } | null = null
  for (const { r, sheet, rank } of candidates) {
    const parts = r.selector.split(/\s*[>+~]\s*|\s+/)
    if (!new RegExp(`\\.${cls}(?![a-z0-9-])`).test(parts[parts.length - 1])) continue
    const v = blockValue(r.body)
    if (v === null) continue
    const spec = specificity(r.selector)
    const key = rank * 1e6 + r.order
    if (!win || spec > win.spec || (spec === win.spec && key >= win.key)) win = { value: v, selector: r.selector, sheet, spec, key }
  }
  return win && { value: win.value, selector: win.selector, sheet: win.sheet }
}

/** Final value of one longhand (or a shorthand read whole) a block computes. */
const blockDecl = (prop: string) => (body: string): string | null => {
  let v: string | null = null
  for (const decl of body.split(';')) {
    const m = new RegExp(`^\\s*${prop}\\s*:\\s*(\\S[^]*?)\\s*$`).exec(decl)
    if (m) v = m[1].replace(/\s+/g, ' ')
  }
  return v
}

/** The Phone shell's own gap, from styles.css — the gap its scope divider's margins give back. */
const phoneShellGap = () => {
  let v: string | null = null
  for (const r of STYLES_RULES) if (r.selector === '.layout.single.phone-cockpit') v = blockDecl('gap')(r.body) ?? v
  return v
}

describe('THE LEFT SIDE (2026-10-03): a column beside the region, and the five-kind shell is unchanged without it', () => {
  // The operator's pick: ⊞ Panels ▸ Arrange's "Left side", a column from under the TX strip to the
  // dock (2026-10-26; from under the header until then), beside the pane region, for Band Activity,
  // Spots and Needed. The scope and the TX strip are shell children, full width, in both states.
  // Phone renders the region inside TWO WRAPPERS that are always there — so
  // showing the side never moves the voice keyer or the log form to a new parent — and the wrappers
  // generate NO BOX until the side shows. These compute that the two states are what they claim.

  it('the wrappers generate no box until the side shows, so the shell lays out exactly as the five-kind one', () => {
    const win = classWinner('cockpit-flat', blockDecl('display'))
    expect(win, 'nothing declares display on .cockpit-flat — a wrapper with a box changes every Phone screen').not.toBeNull()
    expect(
      win!.value,
      `\`${win!.sheet}: ${win!.selector} { display: ${win!.value} }\` — the region ` +
        'must stay a flex item of the SHELL while no side shows, or the stock Phone screen changes.',
    ).toBe('contents')
    // A flat wrapper is never a scroll container or a clip edge either.
    expect(classWinner('cockpit-flat', blockOverflowY)).toBeNull()
  })

  it('with the side shown, the row lays the side beside the stage, and the stage stacks with the shell’s own gap', () => {
    expect(classWinner('cockpit-leftrow', blockDecl('display'))?.value).toBe('flex')
    expect(classWinner('cockpit-leftrow', blockDecl('flex-direction'))?.value).toBe('row')
    expect(classWinner('cockpit-stage', blockDecl('display'))?.value).toBe('flex')
    expect(classWinner('cockpit-stage', blockDecl('flex-direction'))?.value).toBe('column')
    // The scope's divider gives back a gap of the shell's size (cockpit-shells.test.ts computes the net
    // in both states), so the stage must stack with that same gap or the stock layout moves when the
    // side shows.
    const stage = classWinner('cockpit-stage', blockDecl('gap'))
    expect(stage, '.cockpit-stage declares no gap').not.toBeNull()
    expect(stage!.value, 'the stage stacks with a different gap than the shell it stands in for').toBe(phoneShellGap())
    // The row is the shell's grower in the side state, as the region is the stage's: basis 0, so the
    // scope keeps the height it was dragged to.
    expect(classWinner('cockpit-leftrow', blockDecl('flex'))?.value).toBe('1 1 0')
    expect(classWinner('cockpit-stage', blockDecl('flex'))?.value).toBe('1 1 0')
  })

  it('neither the row nor the stage scrolls or clips: the TX strip keeps the SHELL as its scroll container', () => {
    // A sticky box sticks within its nearest scroll container. A stage that scrolled or clipped would
    // become the strip's, and Stop TX would park inside the stage instead of on the screen.
    for (const cls of ['cockpit-leftrow', 'cockpit-stage']) {
      const win = classWinner(cls, blockOverflowY)
      expect(win, `\`${win?.sheet}: ${win?.selector} { overflow-y: ${win?.value} }\``).toBeNull()
    }
  })

  it('the width is the operator’s, clamped by the layout itself between an em floor and a share of the row', () => {
    const r = RULES.filter((x) => x.selector === '.cockpit-left')
    expect(r.length, 'exactly one .cockpit-left rule').toBe(1)
    const flex = blockDecl('flex')(r[0].body)
    const m = /^0 0 clamp\((\d+(?:\.\d+)?)em, var\(--cockpit-left-w, (\d+(?:\.\d+)?)em\), (\d+(?:\.\d+)?)%\)$/.exec(flex ?? '')
    expect(
      m,
      `.cockpit-left { flex: ${flex} } — the side must neither grow nor shrink, and its basis must be the ` +
        "operator's width clamped by the sheet: clamp(<floor>em, var(--cockpit-left-w, <default>em), <share>%). " +
        'A width stored on a wide window is then clamped on load and on every resize without being rewritten.',
    ).not.toBeNull()
    const [floorEm, defaultEm, sharePct] = [Number(m![1]), Number(m![2]), Number(m![3])]
    expect(defaultEm, 'the default sits on (or under) the floor').toBeGreaterThan(floorEm)
    expect(sharePct, 'the side may take more than half of the row it shares with the scope and the panes').toBeLessThanOrEqual(50)
    // The divider moves through exactly the range the sheet honours (features/paneColumns).
    expect(floorEm).toBe(LEFT_SIDE_MIN_EM)
    expect(sharePct).toBe(LEFT_SIDE_MAX_SHARE * 100)
    for (const [rowW, font] of [[1200, 14], [1900, 14], [3300, 16], [400, 14]]) {
      expect(leftSideRange(rowW, font)).toEqual({ min: floorEm * font, max: Math.max(floorEm * font, (sharePct / 100) * rowW) })
    }
  })

  it('the width token rides inline on the side: no rule declares it, and only .cockpit-left reads it', () => {
    const reads = [
      ...RULES.filter((r) => r.body.includes('var(--cockpit-left-w')).map((r) => `cockpit-panes.css: ${r.selector}`),
      ...STYLES_RULES.filter((r) => r.body.includes('var(--cockpit-left-w')).map((r) => `styles.css: ${r.selector}`),
    ]
    expect(reads).toEqual(['cockpit-panes.css: .cockpit-left'])
    expect([...RULES, ...STYLES_RULES].filter((r) => /--cockpit-left-w\s*:/.test(r.body)).map((r) => r.selector)).toEqual([])
  })

  it('the side’s panes can never stretch the row: its column is out of flow, fills the side, and scrolls', () => {
    // Its content taller than the row would otherwise raise the row's automatic minimum and make the
    // whole SHELL scroll for a long Spots list. Out of flow it contributes nothing; the deficit is the
    // column's own scrollbar — the pane contract's second legal fate.
    expect(classWinner('cockpit-left', blockDecl('position'))?.value, 'the side is not the containing block of its column').toBe('relative')
    expect(classWinner('cockpit-left-col', blockDecl('position'))?.value).toBe('absolute')
    expect(classWinner('cockpit-left-col', blockDecl('inset'))?.value).toBe('0')
    const y = classWinner('cockpit-left-col', blockOverflowY)
    expect(y && SCROLLS(y.value), `the side's column does not scroll: ${JSON.stringify(y)}`).toBe(true)
    expect(classWinner('cockpit-left-col', blockDecl('flex-direction'))?.value).toBe('column')
    // Its frames stack with the region's columns' gap.
    expect(classWinner('cockpit-left-col', blockDecl('gap'))?.value).toBe(classWinner('cockpit-col', blockDecl('gap'))?.value)
    // A fill pane there floors as it does in a bounded column, and the floor yields.
    expect(classWinner('cockpit-left-col', blockVar('--cockpit-fill-min'))?.value).toMatch(/^min\(\d+(\.\d+)?em, ?100%\)$/)
  })

  it('the side’s divider straddles the gap beside it, the full height, over no pane', () => {
    const seam = RULES.filter((x) => x.selector === '.cockpit-left-seam')
    expect(seam.length).toBe(1)
    const d = (p: string) => blockDecl(p)(seam[0].body)
    expect([d('position'), d('top'), d('bottom'), d('margin')]).toEqual(['absolute', '0', '0', '0'])
    const w = /^(\d+)px$/.exec(d('width') ?? '')
    expect(w, `.cockpit-left-seam { width: ${d('width')} }`).not.toBeNull()
    // Centred on the gap between the side and the stage: half the row's gap, then half its own width.
    const gap = classWinner('cockpit-leftrow', blockDecl('gap'))!.value
    expect(d('right')).toBe(`calc(${gap} / -2 - ${Number(w![1]) / 2}px)`)
  })
})

describe("FT'S ARRANGED COLUMNS (2026-10-07): stacks that scroll, FT's gap, and the rail first only by its own class", () => {
  // FT keeps its own grid; once the operator arranges anything, each of its columns is an `.op-stack`
  // (OperateCockpit's arranged branch). Its frames are content-sized strips and floored feeds, so the
  // column itself must be the scroller behind them, or the Tx1–Tx6 machine's tail is past a clip edge.
  it('each column is a flex column that scrolls, and a feed in it floors at a yielding 10em', () => {
    const y = classWinner('op-stack', blockOverflowY)
    expect(y && SCROLLS(y.value), `an arranged column does not scroll: ${JSON.stringify(y)}`).toBe(true)
    expect(classWinner('op-stack', blockDecl('display'))?.value).toBe('flex')
    expect(classWinner('op-stack', blockDecl('flex-direction'))?.value).toBe('column')
    expect(classWinner('op-stack', blockDecl('min-height'))?.value, 'a column that cannot shrink to its track').toBe('0')
    expect(classWinner('op-stack', blockDecl('min-width'))?.value).toBe('0')
    expect(classWinner('op-stack', blockVar('--cockpit-fill-min'))?.value).toMatch(/^min\(10em, ?100%\)$/)
  })

  it("its frames stack with FT's own gap, the stock rail's", () => {
    expect(classWinner('op-stack', blockDecl('gap'))?.value).toBe(classWinner('cockpit-side', blockDecl('gap'))?.value)
  })

  it('the rail goes first by `order` only, through its own class, never every arranged column', () => {
    expect(classWinner('op-stack-lead', blockDecl('order'))?.value).toBe('-1')
    expect(classWinner('op-stack', blockDecl('order')), 'every arranged column would stand first').toBeNull()
  })
})

describe("FT'S STOCK RAIL WITH THE RECENT CONTACTS PANE: a scroller whose feeds floor at a yielding 10em", () => {
  // Ticked, the Recent contacts pane stands at the foot of FT's STOCK rail (`.cockpit-side`), content-height,
  // and FT keeps its stock layout. The host adds `.op-rail-floor` to the rail only then: the feeds above the
  // pane floor through the knob instead of giving it their height, so the rail itself must be the scroller
  // behind those floors.
  it('scrolls, and sets the knob to the yielding 10em the arranged columns use', () => {
    const y = classWinner('op-rail-floor', blockOverflowY)
    expect(y && SCROLLS(y.value), `the floored rail does not scroll: ${JSON.stringify(y)}`).toBe(true)
    expect(classWinner('op-rail-floor', blockVar('--cockpit-fill-min'))?.value).toMatch(/^min\(10em, ?100%\)$/)
    expect(classWinner('op-rail-floor', blockVar('--cockpit-fill-min'))?.value).toBe(
      classWinner('op-stack', blockVar('--cockpit-fill-min'))?.value,
    )
  })
})

describe("PHONE'S FREEDV PANE: its heard list is the pane's one scroller, as Needed's grid is", () => {
  // The pane sits in the feeds' wrapper (`.np-pane`, floored only in the stacking flow). Up to 50
  // heard calls must scroll under the status lines rather than stand at full height above the log
  // form, so each level is a column flex with a ZERO basis (a percentage or auto basis resolves to
  // content height against an indefinite box) and the list is the scroller.
  it('the pane is a column flex that takes the wrapper with a zero basis, and may shrink to it', () => {
    expect(classWinner('freedv-pane', blockDecl('display'))?.value).toBe('flex')
    expect(classWinner('freedv-pane', blockDecl('flex-direction'))?.value).toBe('column')
    expect(classWinner('freedv-pane', blockDecl('flex'))?.value).toBe('1 1 0')
    expect(classWinner('freedv-pane', blockDecl('min-height'))?.value).toBe('0')
  })
  it('the heard list scrolls inside itself, with a zero basis and no floor', () => {
    const y = classWinner('freedv-heard', blockOverflowY)
    expect(y && SCROLLS(y.value), `the heard list does not scroll: ${JSON.stringify(y)}`).toBe(true)
    expect(classWinner('freedv-heard', blockDecl('flex'))?.value).toBe('1 1 0')
    expect(classWinner('freedv-heard', blockDecl('min-height'))?.value).toBe('0')
  })
})

describe('THE RTTY TUNING SCOPE: right of the waterfall in its strip, a square of its own size (2026-10-26)', () => {
  // The operator's placement since 2026-10-26: the scope stands RIGHT of the waterfall in the strip its
  // divider sizes, so the waterfall keeps the common 25 % height and the scope keeps its size; the waterfall
  // gives up the width. The square is the window's share (10em, growing to 14.5em) and the strip's height caps
  // it only where the operator drags the strip shorter than that. The nudges and the words stand BESIDE the
  // square (a strip is short and wide), so they never cost it height.
  const SIZE = /^clamp\(10em, calc\(\S+ \* var\(--vw-eff[^)]*\)\), \S+em\)$/

  it('the column is a grid: the square spans both rows, the nudges and the words stand beside it', () => {
    expect(classWinner('rtty-tuning', blockDecl('display'))?.value).toBe('grid')
    expect(classWinner('rtty-tuning', blockDecl('grid-template-columns'))?.value).toBe('auto min-content')
    expect(classWinner('rtty-tuning', blockDecl('grid-template-rows'))?.value).toBe('minmax(0, 1fr) minmax(0, 1fr)')
    expect(classWinner('rtty-tuning-box', blockDecl('grid-row'))?.value).toBe('1 / 3')
    expect(classWinner('rtty-tuning-nudge', blockDecl('align-self'))?.value).toBe('end')
    expect(classWinner('rtty-tuning-status', blockDecl('align-self'))?.value).toBe('start')
  })

  it('the column neither grows nor shrinks, scrolls its own deficit, and never takes most of the strip', () => {
    const y = classWinner('rtty-tuning', blockOverflowY)
    expect(y && SCROLLS(y.value), `the tuning column does not scroll: ${JSON.stringify(y)}`).toBe(true)
    expect(classWinner('rtty-tuning', blockDecl('min-height'))?.value).toBe('0')
    expect(classWinner('rtty-tuning', blockDecl('flex'))?.value, 'the column must not grow or shrink').toBe('0 0 auto')
    expect(classWinner('rtty-tuning', blockDecl('max-width'))?.value).toBe('45%')
  })

  it('the square is the window\'s share, capped only by the strip\'s own height', () => {
    const width = classWinner('rtty-tuning-box', blockDecl('width'))!.value
    const size = /^min\(([^]*), 100cqh\)$/.exec(width)?.[1]
    expect(size, `the square's width is not min(<size>, 100cqh): ${width}`).toMatch(SIZE)
    // A browser without container units keeps the plain share: declared first, in the same rule.
    const box = RULES.find((r) => r.selector === '.rtty-tuning-box')!
    expect([...box.body.matchAll(/(?:^|;)\s*width\s*:\s*([^;]+)/g)].map((m) => m[1].trim().replace(/\s+/g, ' '))).toEqual([size, width])
    // The cap reads the strip's height: the strip is the size container.
    const strip = STYLES_RULES.find((r) => r.selector === '.rtty-wf-row' && /container-type\s*:/.test(r.body))
    expect(strip && blockDecl('container-type')(strip.body), 'the strip is not a size container').toBe('size')
  })

  it('takes no room from anything else: the 2026-10-17 knobs are gone', () => {
    for (const knob of ['--rtty-stream-floor', '--rtty-wf-floor', '--rtty-fill-min']) {
      const uses = [...RULES, ...STYLES_RULES].filter((r) => r.body.includes(knob)).map((r) => r.selector)
      expect(uses, knob).toEqual([])
    }
    expect([...RULES, ...STYLES_RULES].filter((r) => r.selector.includes('rtty-tuning-on'))).toEqual([])
  })

  it('the square is square and its canvas is out of flow', () => {
    expect(classWinner('rtty-tuning-box', blockDecl('aspect-ratio'))?.value).toBe('1 / 1')
    expect(classWinner('rtty-tuning-box', blockDecl('position'))?.value).toBe('relative')
    expect(classWinner('rtty-tuning-box', blockDecl('min-height'))?.value, 'an aspect-ratio box will not shrink without it').toBe('0')
    expect(classWinner('rtty-tuning-picture', blockDecl('position'))?.value).toBe('absolute')
    expect(classWinner('rtty-tuning-canvas', blockDecl('position'))?.value).toBe('absolute')
    expect(classWinner('rtty-tuning-canvas', blockDecl('inset'))?.value).toBe('0')
  })
})

describe("SSTV'S COMPOSER (#479): at the foot of the region, the picture beside the options, wrapping by its own width", () => {
  // The composer is a fit="content" pane at the bottom of SSTV's one column, over the Send/Stop bar. Its body is
  // one row: the picture side (the drop zone and the file picker), then the options (the overlays, what goes out,
  // the ident, the warnings). The row WRAPS — the options fall under the picture where the composer is narrower
  // than both — so the decision is the composer's own width at any zoom, never a viewport rule. Inside the
  // region's column, which clips sideways, nothing here has a floor: every item can shrink to nothing first.
  it('the row is a wrapping flex row, top-aligned, with the gap the composer always had', () => {
    expect(classWinner('sstv-compose-row', blockDecl('display'))?.value).toBe('flex')
    expect(classWinner('sstv-compose-row', blockDecl('flex-wrap'))?.value).toBe('wrap')
    expect(classWinner('sstv-compose-row', blockDecl('align-items'))?.value).toBe('flex-start')
    expect(classWinner('sstv-compose-row', blockDecl('gap'))?.value).toBe('var(--space-3)')
  })

  it('the picture side spans the row while empty, takes the preview\'s width once loaded, and always yields', () => {
    const stage = classWinner('sstv-compose-stage', blockDecl('flex'))
    expect(stage?.value).toBe('1 1 auto')
    expect(stage?.sheet).toBe('cockpit-panes.css')
    expect(classWinner('sstv-compose-stage', blockDecl('min-width'))?.value).toBe('0')
    // The packed modifier is a flat class of its own, after the base: it wins the tie by order.
    const at = (sel: string) => RULES.findIndex((r) => r.selector === sel)
    expect(at('.sstv-compose-stage-packed'), 'the packed rule must come after the base it overrides').toBeGreaterThan(at('.sstv-compose-stage'))
    expect(classWinner('sstv-compose-stage-packed', blockDecl('flex'))?.value).toBe('0 1 auto')
    expect(classWinner('sstv-compose-stage', blockDecl('display'))?.value).toBe('flex')
    expect(classWinner('sstv-compose-stage', blockDecl('flex-direction'))?.value).toBe('column')
  })

  it('the options take the rest from a 24em basis, capped at 64em, and shrink to nothing before overflowing', () => {
    expect(classWinner('sstv-compose-opts', blockDecl('flex'))?.value).toBe('1 1 24em')
    expect(classWinner('sstv-compose-opts', blockDecl('min-width'))?.value).toBe('0')
    expect(classWinner('sstv-compose-opts', blockDecl('max-width'))?.value).toBe('64em')
    expect(classWinner('sstv-compose-opts', blockDecl('display'))?.value).toBe('flex')
    expect(classWinner('sstv-compose-opts', blockDecl('flex-direction'))?.value).toBe('column')
    // No height of its own anywhere in the row: the pane is content-height, and a floor in a clipping column
    // with no scroller between is the bug this sheet exists to prevent.
    for (const cls of ['sstv-compose-row', 'sstv-compose-stage', 'sstv-compose-stage-packed', 'sstv-compose-opts']) {
      for (const prop of ['height', 'min-height', 'max-height']) expect(classWinner(cls, blockDecl(prop)), `.${cls} ${prop}`).toBeNull()
    }
  })
})

describe('the region owns exactly one scroll behaviour per state', () => {
  it("flow='stack': the REGION scrolls (the operator's scrollbar comes back)", () => {
    const st = REGION_STATES[0]
    const win = regionWinner(st, blockOverflowY)
    expect(win, `${stateName(st)}: no rule declares overflow`).not.toBeNull()
    expect(
      win!.value,
      `winner is \`${win!.selector} { overflow-y: ${win!.value} }\` — when the region measured ` +
        'narrow the stacked panes are content-height, so if the region does not scroll the tail ' +
        'is unreachable. This is the 2026-07-30 bug in its original form.',
    ).toBe('auto')
  })

  for (const st of REGION_STATES.filter((s) => s.flow === 'fill')) {
    it(`${stateName(st)}: the region is bounded and its columns scroll`, () => {
      const win = regionWinner(st, blockOverflowY)
      expect(win, `${stateName(st)}: no rule declares overflow`).not.toBeNull()
      expect(
        win!.value,
        `winner is \`${win!.selector} { overflow-y: ${win!.value} }\` — a bounded region that ` +
          'also scrolls has two scroll owners (itself and every column), which is exactly the ' +
          '"which scrollbar am I in" state this rebuild removes.',
      ).toBe('hidden')
    })
  }

  it('the bounded states size rows minmax(0,1fr) (a cell can always shrink)', () => {
    for (const st of REGION_STATES.filter((s) => s.flow === 'fill')) {
      const win = regionWinner(st, (b) => /grid-auto-rows\s*:\s*([^;]+)/.exec(b)?.[1].trim() ?? null)
      expect(win, `${stateName(st)}: no rule declares grid-auto-rows`).not.toBeNull()
      expect(
        win!.value.replace(/\s+/g, ' '),
        `${stateName(st)} rows come from \`${win!.selector}\` — they must be minmax(0, 1fr); an ` +
          'auto/content row cannot shrink, which is a floor by another name.',
      ).toMatch(/^minmax\(0, ?1fr\)$/)
    }
  })

  it('the content-height override is keyed on the measured FLOW, never on the track count', () => {
    // `--cockpit-pane-flex: 0 0 auto` makes every fill pane content-height. That is right
    // when the region MEASURED narrow (rows are auto, so a basis-0 grower would collapse to
    // min-content anyway) and wrong everywhere else. Keyed on data-cols it fired whenever
    // the ⊞ menu emptied a cockpit down to one column — so on a 3440-wide window CW's log
    // pane went content-height and the entire surplus was left blank. The knob must be
    // absent in every 'fill' state, at ANY track count.
    const pf = blockVar('--cockpit-pane-flex')
    const offenders = REGION_STATES.filter((s) => s.flow === 'fill')
      .map((st) => ({ st, win: regionWinner(st, pf) }))
      .filter((x) => x.win !== null && x.win.value !== '1 1 0')
      .map((x) => `${stateName(x.st)} ← ${x.win!.selector} { --cockpit-pane-flex: ${x.win!.value} }`)
    expect(
      offenders,
      `a bounded region forces its fill panes to content height:\n${offenders.join('\n')}\n` +
        'This is the blank-space-hoarding half of the bug class, reached through the ⊞ menu ' +
        'instead of the window. Hang the override off [data-flow=\'stack\'].',
    ).toEqual([])
  })
})

describe('a clipping region never contains a rigid stack without an interposed scroller', () => {
  // THE CONTRACT (CLAUDE.md): "an overflow:hidden ancestor may never contain hard-floored
  // descendants without an interposed scroller."
  //
  // .cockpit-col is that ancestor's only child kind, and a column IS a rigid stack:
  // CockpitPaneFrame stamps every fit="content" frame `flex: 0 0 auto` (shrink 0), so a
  // column of control strips — Phone's NR slider / AGC chips / DSP toggles / voice-keyer
  // F4–F6, CW's six aux strips — cannot shrink at all. With the region clipping and the
  // column declaring no overflow, the tail of that stack renders past the region edge and
  // is simply gone: no scrollbar, nothing to drag, controls unreachable.
  //
  // THE SHELL'S OWN VALVE IS NOT A SUBSTITUTE. It fires only once the region bottoms out on
  // its 18em floor, and even then it scrolls the header/scope/dock, never the region's
  // interior. The column is where the deficit is, so the column is where the valve goes.
  for (const st of REGION_STATES) {
    it(`${stateName(st)}: region overflow and column overflow are a legal pair`, () => {
      const region = regionWinner(st, blockOverflowY)
      expect(region, `${stateName(st)}: the region declares no overflow at all`).not.toBeNull()
      const col = colWinner(blockOverflowY)
      if (region!.value === 'hidden') {
        expect(
          col,
          `${stateName(st)}: \`${region!.selector} { overflow-y: hidden }\` clips, and NO rule in ` +
            'either sheet declares overflow on .cockpit-col — a column of fit="content" frames ' +
            '(flex: 0 0 auto) is a rigid stack clipping against the region edge with nothing ' +
            'between them.',
        ).not.toBeNull()
        expect(
          SCROLLS(col!.value),
          `${stateName(st)}: the region clips but the winning column rule is \`${col!.sheet}: ` +
            `${col!.selector} { overflow-y: ${col!.value} }\` — deficit inside a column has ` +
            'nowhere to go.',
        ).toBe(true)
      } else {
        // The region owns the scrollbar here; a column valve is inert (rows are auto, so a
        // column is exactly its content height) but must not clip on its own.
        expect(
          col === null || SCROLLS(col.value),
          `${stateName(st)}: the region scrolls, but \`${col?.sheet}: ${col?.selector} ` +
            `{ overflow-y: ${col?.value} }\` clips inside it — a second clip edge under a ` +
            'scrolling ancestor is the bug in miniature.',
        ).toBe(true)
      }
    })
  }
})

describe('the fill-pane floor exists exactly where a scroller stands behind it', () => {
  // CockpitPaneFrame's fill branch floors at `var(--cockpit-fill-min, 0)`. Unset, every
  // fill pane in a REGION cockpit floors at ZERO — so CW's six content-fit aux strips
  // (flex: 0 0 auto, unshrinkable) starve DECODE, the pane the cockpit exists for and the
  // one declared weight={3}, toward nothing.
  //
  // The floor is legal only where deficit past it has somewhere to go. That used to be
  // nowhere inside a region, which is why the knob was fenced to the two region-less
  // shells; with the column valve above it is the column's scrollbar.
  const fillMin = blockVar('--cockpit-fill-min')
  for (const st of REGION_STATES) {
    it(`${stateName(st)}: the knob matches the state`, () => {
      const knob = regionWinner(st, fillMin)
      const region = regionWinner(st, blockOverflowY)
      if (region!.value === 'hidden') {
        expect(
          knob,
          `${stateName(st)}: --cockpit-fill-min is unset, so every fill pane floors at 0 and the ` +
            "column's unshrinkable content strips starve it to zero height.",
        ).not.toBeNull()
        expect(
          knob!.value,
          `${stateName(st)}: the floor is \`${knob!.value}\` (from ${knob!.selector}). Under a ` +
            'bounded parent a floor must be written to YIELD — min(<em>, <share>) — never a bare ' +
            'length, and never px (zoom-hostile).',
        ).toMatch(/^min\(\d+(\.\d+)?em, ?\d+%\)$/)
      } else {
        expect(
          knob,
          `${stateName(st)}: --cockpit-fill-min is set to \`${knob?.value}\` by ${knob?.selector}, ` +
            'but this state makes every fill pane content-height in a content-height row. A ' +
            'percentage share there resolves against an indefinite height (engine-variable), and ' +
            'an em floor is dead weight the region must scroll past.',
        ).toBeNull()
      }
    })
  }
})

describe('the rail-bound callsign card is a CEILING, and a small one', () => {
  // #168 gave the Operate rail's callsign card a bound so a selected station could not take
  // the rail apart. On 2026-09-15 the operator sent a screenshot of a station with ELEVEN
  // previous contacts at 100 %: the card had squeezed Band Activity out and shortened Rx
  // Frequency. The first bound was written against the TWO-pane Classic rail (card +
  // Stations); Roster's rail holds THREE panes, and 45 % of it is half the rail once the two
  // feeds have paid their gaps.
  //
  // What is computed here is the SHAPE and the BOUNDS, never the exact number — a guard that
  // pins a literal goes red on a healthy re-tune, which is how two of them blocked a release
  // in one day. Measurement is what says whether the number is RIGHT; headless Chrome does
  // that (ui/layout-harness, and the numbers are in the cockpit-panes.css comment).
  const recall = () => RULES.filter((r) => r.selector === '.cockpit-recall')

  it('exists, exactly once', () => {
    expect(recall(), 'the card lost its placement rule — it would take the whole rail').toHaveLength(1)
  })

  it('is a max-height and never a min-height', () => {
    const body = recall()[0].body
    expect(/max-height\s*:/.test(body)).toBe(true)
    // A FLOOR here would sit under the region's own clipping and be the crush mechanism
    // reborn — the whole reason the 2026-07 rebuild deleted the 18em floors it found.
    expect(
      /(^|[;{\s])min-height\s*:/.test(body),
      '.cockpit-recall declares a min-height — a floor under a clipping ancestor is the bug ' +
        'this sheet exists to retire',
    ).toBe(false)
  })

  it('yields two ways: an em ceiling AND a share of the rail', () => {
    const m = /max-height\s*:\s*min\(\s*([\d.]+)em\s*,\s*([\d.]+)%\s*\)/.exec(recall()[0].body)
    expect(
      m,
      'the cap is no longer min(<em>, <share>). One arm alone is wrong in a known direction: ' +
        'a bare em cannot yield on a short rail, and a bare % scales the card with the screen ' +
        'when it is a reference card, not a feed.',
    ).not.toBeNull()
    const [, em, pct] = m!.map(Number) as unknown as [string, number, number]
    // THE SHARE. Roster's rail holds three panes; the card is one of them and is the only one
    // that is not a live feed, so it may never claim more than an equal share. At 45 % it was
    // taking half the rail and both feeds paid for it.
    expect(pct, 'the card may not claim more than a third of a rail it shares with two feeds').toBeLessThanOrEqual(34)
    // THE CEILING. Identity + badges + a few prior contacts; past that the card scrolls
    // inside itself (below). A long history must not buy a bigger card.
    expect(em, 'the em ceiling is large enough for a long history to claim a big screen').toBeLessThanOrEqual(16)
  })

  it('scrolls inside itself past the ceiling, so the tail is reachable rather than clipped', () => {
    expect(blockOverflowY(recall()[0].body)).toBe('auto')
  })
})

describe("in FT's arranged columns the card keeps its size, and the column scrolls instead", () => {
  // The operator's pick (2026-10-07, "Card keeps its size"): an arranged column floors its feeds and boxes
  // at a yielding 10em (`.op-stack`), which left the card the only item that could shrink, so in a crowded
  // column it gave up its whole height, down to its padding, before the column scrolled. The host adds a
  // second flat class to the card in the arranged branch only: the card keeps its stock bound and never
  // shrinks, and the column, which is a scroller, takes the overflow. Computed for the element the arranged
  // branch draws, which carries both classes (`recall-card cockpit-recall cockpit-recall-kept`).
  const CARD = ['recall-card', 'cockpit-recall', 'cockpit-recall-kept']
  const kept = () => RULES.filter((r) => r.selector === '.cockpit-recall-kept')

  /** Cascade winner for an element carrying all of `classes`: a rule applies when its subject is made of
   *  those classes only (this sheet's rules are one class each), by specificity, then the later sheet and
   *  the later rule (classWinner's order). */
  function cardWinner<T>(blockValue: (body: string) => T | null): { value: T; selector: string } | null {
    const candidates = [
      ...STYLES_RULES.map((r) => ({ r, rank: 0 })),
      ...RULES.map((r) => ({ r, rank: 1 })),
    ]
    let win: { value: T; selector: string; spec: number; key: number } | null = null
    for (const { r, rank } of candidates) {
      const parts = r.selector.split(/\s*[>+~]\s*|\s+/)
      const subject = parts[parts.length - 1]
      if (parts.length !== 1 || !/^(\.[a-z][a-z0-9-]*)+$/.test(subject)) continue
      if (!subject.slice(1).split('.').every((c) => CARD.includes(c))) continue
      const v = blockValue(r.body)
      if (v === null) continue
      const spec = specificity(r.selector)
      const key = rank * 1e6 + r.order
      if (!win || spec > win.spec || (spec === win.spec && key >= win.key)) win = { value: v, selector: r.selector, spec, key }
    }
    return win && { value: win.value, selector: win.selector }
  }

  /** The flex-shrink a block computes: the longhand, or the shorthand's second number (`flex: 0 0 auto`). */
  const blockShrink = (body: string): string | null => {
    let v: string | null = null
    for (const decl of body.split(';')) {
      const long = /^\s*flex-shrink\s*:\s*(\S+)\s*$/.exec(decl)
      if (long) v = long[1]
      const short = /^\s*flex\s*:\s*(\S[^]*?)\s*$/.exec(decl)
      if (short) {
        const parts = short[1].trim().split(/\s+/)
        v = parts[0] === 'none' ? '0' : parts.length > 1 && /^[\d.]+$/.test(parts[1]) ? parts[1] : '1'
      }
    }
    return v
  }

  it('is one flat class, declared once', () => {
    expect(kept(), 'the arranged card lost its rule: it shrinks to its padding in a crowded column again').toHaveLength(1)
  })

  it('never shrinks: its flex-shrink wins over the stock bound’s', () => {
    const shrink = cardWinner(blockShrink)
    expect(shrink?.selector).toBe('.cockpit-recall-kept')
    expect(shrink?.value).toBe('0')
  })

  it('keeps the stock ceiling and its own scroll: the kept class bounds nothing differently', () => {
    expect(cardWinner(blockDecl('max-height'))?.value).toBe(blockDecl('max-height')(RULES.find((r) => r.selector === '.cockpit-recall')!.body))
    expect(cardWinner(blockOverflowY)?.value).toBe('auto')
  })

  it('is never a floor: no min-height and no height, from either sheet', () => {
    expect(/(^|[;{\s])(min-)?height\s*:/.test(kept()[0]?.body ?? ''), 'a floor in a column is the crush mechanism reborn').toBe(false)
    expect(cardWinner(blockDecl('min-height')), 'something gives the card a floor').toBeNull()
    expect(cardWinner(blockDecl('height')), 'something gives the card a fixed height').toBeNull()
  })
})

describe('the card on a board keeps one height, whoever it is about', () => {
  // The list under it must not move when it fills or empties: a double-click begun just after worked the station that
  // slid under the pointer. Two flat classes stand on the held card beside the board's (RecallPanel, RecallIdle).
  const CARD = ['recall-card', 'cockpit-recall', 'cockpit-recall-kept', 'cockpit-recall-board', 'cockpit-recall-hold', 'recall-rail', 'recall-idle']
  /** What the held card computes for one property: styles.css under this sheet, one-class rules, the last one wins. */
  const held = (prop: string) =>
    [...STYLES_RULES, ...RULES]
      .filter((r) => /^\.[a-z][a-z0-9-]*$/.test(r.selector) && CARD.includes(r.selector.slice(1)))
      .map((r) => blockDecl(prop)(r.body))
      .filter((v) => v !== null)
      .pop()

  it('its height is a basis of its own, never its content’s, and what it cannot hold scrolls inside it', () => {
    expect(held('flex')).toBe('1 0 min(calc(var(--card-share, 1) * var(--card-usual, 6.4em)), calc(0.5 * var(--vh-eff)))')
    expect(held('min-height')).toBe('0')
    expect(held('max-height')).toBe('none')
    expect(held('height') ?? null).toBeNull()
    expect(held('margin-top')).toBe('0')
    expect(RULES.find((r) => r.selector === '.cockpit-recall-hold')).toBeDefined()
    expect(blockOverflowY(RULES.find((r) => r.selector === '.cockpit-recall')!.body)).toBe('auto')
  })

  it('on FT its usual height follows the width of the box it stands in, taller where the card is narrower, and is set nowhere else', () => {
    const sheets = `${STYLES}\n${CSS}`
    const usual = [...sheets.matchAll(/@container ([^{]+?)\s*\{\s*\.recall-card\s*\{\s*--card-usual:\s*([^;]+);[^}]*\}\s*\}/g)].map((m) => [m[1], m[2]])
    expect(usual).toEqual([['recall-box (min-width: 0)', '10.7em'], ['recall-box (max-width: 25em)', '12.4em'], ['recall-box (max-width: 20em)', '13.2em']])
    expect(sheets.match(/--card-usual\s*:/g)).toHaveLength(3)
    expect([...STYLES_RULES, ...RULES].filter((r) => /--card-share\s*:/.test(r.body))).toEqual([])
    const box = [...STYLES_RULES, ...RULES].filter((r) => r.selector === '.cockpit-recall-box')
    expect(box.map((r) => blockDecl('container')(r.body)).filter(Boolean)).toEqual(['recall-box / inline-size'])
    expect(box.map((r) => blockDecl('flex')(r.body)).filter(Boolean)).toEqual(['1 0 auto'])
  })
})

describe('panes are sized by the grid, never by themselves', () => {
  it('cockpit-panes.css does not restyle the shared .pane-frame family', () => {
    // The frame CSS (styles.css ~1497) is Connect's, shipped and correct. Forking it here
    // would give two owners of one box — and the pane-grid contract is that a pane declares
    // no size at all.
    // Anywhere in the selector, not just as the subject: `.cockpit-panes .pane-frame {…}`
    // is a fork too (and a specificity gradient the flat-selector guard also catches).
    const forks = RULES.map((r) => r.selector).filter((s) =>
      /\.pane-(frame|head|body|title|basic|pick)(?![a-z0-9-])/.test(s),
    )
    expect(forks, `forked shared pane CSS:\n${forks.join('\n')}`).toEqual([])
  })

  it('declares no min-height floor except regions with a shell scrolling fallback', () => {
    // The 18em floors this rebuild deleted (styles.css 5915/6988) sat under a CLIPPING
    // ancestor — that is what put the log form below the clip edge. The ONE legal floor
    // is on `.cockpit-panes` itself, and only because its ancestor is the shell whose
    // `overflow-y: auto` valve cockpit-shells.test.ts guards: past the floor, deficit
    // becomes the shell scrollbar, never a clip. Everything else keeps min-height: 0 —
    // a floor on a column or a tier variant sits under the region's own
    // `overflow: hidden` and is the clip mechanism reborn.
    const offenders: string[] = []
    for (const r of RULES) {
      for (const m of r.body.matchAll(/min-height\s*:\s*([^;]+)/g)) {
        const v = m[1].trim()
        if (v === '0') continue
        // The one knob over the stock floor (`--cockpit-region-floor`, fenced below): an em floor that yields to a share of
        // a short window, as FT's lower region and the hosted FT's do (2026-11-12).
        if (r.selector === '.cockpit-panes' && /^var\(--cockpit-region-floor, max\(min\(\d+(\.\d+)?em, calc\(0?\.\d+ \* var\(--vh-eff\)\)\), min\(\d+(\.\d+)?em, \(\d+px - var\(--vh-eff\)\) \* \d+\)\)\)$/.test(v)) continue
        // The hosted FT region has the same shell-valve contract. Its smaller
        // viewport-capped floor is paired with computed overflow guards in
        // cockpit-shells.test.ts and real compiled-browser reachability tests.
        if (r.selector === '.remote-cockpit-lower' && v === 'min(18em, calc(0.35 * var(--vh-eff)))') continue
        // The board canvas (features/boards): the region's stock floor, always yielding. Its ancestor is the board
        // frame, whose own `overflow-y: auto` is the valve (computed in features/boards/boardSheet.test.ts).
        if (r.selector === '.board-canvas' && v === 'min(18em, calc(0.25 * var(--vh-eff)))') continue
        offenders.push(`${r.selector} { min-height: ${v} }`)
      }
    }
    expect(
      offenders,
      `manufactured floor:\n${offenders.join('\n')}\nA floor under a bounded ancestor is how ` +
        'deficit becomes clipping. Growth is expressed as fr shares (and fill weights) only; ' +
        'only the declared region floors have a shell scrolling fallback.',
    ).toEqual([])
  })

  it('the region base rule carries the shell-valve floor (the anti-crush guarantee)', () => {
    // Without it the region is the shell column's only unfloored shrinkable child, so a
    // big scope drag absorbs the whole deficit at overflow:hidden and Batch 1's shell
    // valve can never fire — panes crush to their title bars with no scrollbar anywhere.
    const r = RULES.find((x) => x.selector === '.cockpit-panes')
    expect(r, 'no .cockpit-panes rule').toBeDefined()
    expect(
      r!.body.replace(/\s+/g, ' '),
      'the region must floor itself (em units — px are zoom-hostile) so vertical deficit ' +
        'overflows the shell and its valve scrolls.',
    ).toMatch(/min-height: var\(--cockpit-region-floor, max\(min\(\d+(\.\d+)?em, /)
  })

  it('the stock floor is 18em and yields to 25 % of a short window from 600 px up (2026-11-12, 25 % since 2026-11-13)', () => {
    // On the smallest supported screen (1366×768 at 175 %, which the app fits to 65 %: a 674 px effective window) a
    // plain 18em held every scope at its own 8em floor and still overflowed the shell: CW scrolled 15 px, Phone 20, and
    // Phone's scope drew a 10 px picture (Chrome). Under 600 px every shell scrolls whatever the floor, and a yielding
    // floor there put SSTV's composer warning out of reach (900×600 at 175 %), so it does not yield there.
    // 30 % until the now-bar took a line of the top bar (2026-11-13): the cockpit lost 33 px at the floor screen and at
    // 30 % the scope paid all of it (Phone's picture 26 → 6 px); at 25 % the feeds and the log pay it.
    // The declaration is RESOLVED, at the font's 14 px, across the heights that matter.
    const r = RULES.find((x) => x.selector === '.cockpit-panes')!
    const v = /min-height\s*:\s*var\(--cockpit-region-floor, (.*)\)\s*$/m.exec(r.body.replace(/;\s*$/gm, ''))?.[1] ?? ''
    const at = (vh: number) => {
      const js = v.replace(/var\(--vh-eff\)/g, `${vh}px`).replace(/(\d+(?:\.\d+)?)em/g, (_, n) => `${Number(n) * 14}px`)
        .replace(/(\d+(?:\.\d+)?)px/g, '$1').replace(/\bmax\(/g, 'Math.max(').replace(/\bmin\(/g, 'Math.min(').replace(/\bcalc\(/g, '(')
      return Function(`return (${js})`)() as number
    }
    expect(() => at(674), `\`${v}\` does not resolve`).not.toThrow()
    expect(at(674), 'the floor screen at its fit: 25 % of 674').toBeCloseTo(0.25 * 674, 6)
    expect(at(674), '…and room for a pane at its 10em floor under its 2em title bar').toBeGreaterThanOrEqual(12 * 14)
    for (const vh of [840, 900]) expect(at(vh), `at ${vh} px, 25 %`).toBeCloseTo(0.25 * vh, 6)
    for (const vh of [1008, 1080, 1440]) expect(at(vh), `at ${vh} px, the 18em it always was`).toBe(18 * 14)
    for (const vh of [343, 438, 512, 599]) expect(at(vh), `at ${vh} px (under 600), the 18em it always was`).toBe(18 * 14)
  })

  it('the region-floor knob is set by RTTY alone, from the frames’ own yielding floors', () => {
    // `.cockpit-panes { min-height: var(--cockpit-region-floor, 18em) }`. RTTY's transcript and log strip
    // stood on a yielding floor of their own before they moved into a region (`--rtty-fill-floor`, 5em to
    // 10em with the shell's height); the knob makes the region stand on exactly that, so the shell's valve
    // fires no sooner than it did (`scripts/browser-probe --desktop rttyfit`). Anywhere else a lower floor
    // is the crush the base floor exists to stop, and a higher one is more shell scroll. Both sheets.
    const sets = [...RULES, ...STYLES_RULES].filter((r) => /--cockpit-region-floor\s*:/.test(r.body))
    expect(sets.map((r) => r.selector)).toEqual(['.rtty-cockpit'])
    expect(/--cockpit-region-floor\s*:\s*([^;]+)/.exec(sets[0].body)![1].trim()).toBe('calc(2 * var(--rtty-fill-floor) + var(--space-3))')
    // The floor it is built from still yields and floors at 5em (a title bar and two lines; 6em until the now-bar took
    // a line of the top bar and RTTY's waterfall picture fell under 28 px at the floor screen on CI).
    expect(/--rtty-fill-floor\s*:\s*([^;]+)/.exec(sets[0].body)![1].trim()).toBe('max(5em, min(10em, calc((100% - 30em) / 2)))')
  })

  it('the log column cap cannot out-pay the feed track (§11.6 maximize-tracks)', () => {
    // css-grid §11.6 pays a fixed-max track to its FULL growth limit before any fr track
    // sees free space (Chrome-verified on the Connect strip — "a cap that always paid
    // out"). A bare 44em max therefore made the log a constant 616px and left the feed
    // NARROWER than the form at region 1080–1244. The cap's max must stay
    // proportion-bounded: min(<em cap>, <percentage>).
    //
    // Since layout L2 the max is the operator's (`--cockpit-col-log`, the log column divider),
    // so BOTH its values are held to it: the stock fallback the template carries, and the only
    // value the divider ever writes (features/paneColumns.logColValue), at any width it could
    // write — a narrow one, a wide one and one far past any window.
    for (const tier of [2, 3] as const) {
      const r = RULES.find((x) => x.selector === `.cockpit-panes[data-cols='${tier}']`)
      expect(r, `no .cockpit-panes[data-cols='${tier}'] rule`).toBeDefined()
      const cols = /grid-template-columns\s*:\s*([^;]+)/.exec(r!.body)?.[1].trim() ?? ''
      const log = /minmax\(24em, var\(--cockpit-col-log, (min\(44em, \d+%\))\)\)\s*$/.exec(cols)
      expect(
        log,
        `tier ${tier} log track is \`${cols}\`: not the 24em-floored track whose max is the log ` +
          'divider\'s width with a proportion-bounded stock fallback.',
      ).not.toBeNull()
    }
    for (const px of [336, 900, 100_000]) {
      expect(
        logColValue(px),
        'the log divider writes a width that is not capped by a share of the region — its fixed ' +
          'max would pay out in full before the feed track gets anything.',
      ).toMatch(/^min\(\d+px, (\d+)%\)$/)
      expect(Number(/, (\d+)%\)$/.exec(logColValue(px))![1])).toBeLessThanOrEqual(50)
    }
  })

  it('the column dividers’ tokens are read by the two- and three-track templates and nothing else', () => {
    // The tokens ride INLINE on the region (RegionColumnSeams), so whatever rule reads one is the
    // whole of what a divider can resize. Computed over every rule of both sheets.
    const reads = (name: string) => [
      ...RULES.filter((r) => r.body.includes(`var(${name}`)).map((r) => `cockpit-panes.css: ${r.selector}`),
      ...STYLES_RULES.filter((r) => r.body.includes(`var(${name}`)).map((r) => `styles.css: ${r.selector}`),
    ]
    expect(reads('--cockpit-col-log')).toEqual([
      "cockpit-panes.css: .cockpit-panes[data-cols='2']",
      "cockpit-panes.css: .cockpit-panes[data-cols='3']",
    ])
    for (const t of ['--cockpit-col-a', '--cockpit-col-b']) {
      expect(reads(t), `${t} is read outside the three-track template`).toEqual([
        "cockpit-panes.css: .cockpit-panes[data-cols='3']",
      ])
    }
    // And nothing DECLARES them in either sheet: the region's inline style is their only source,
    // so the stacking tier (which reads none) is untouched by a stored width.
    const declares = [...RULES, ...STYLES_RULES].filter((r) => /--cockpit-col-(a|b|log)\s*:/.test(r.body))
    expect(declares.map((r) => r.selector)).toEqual([])
  })

  it('three columns: the feed columns keep a floor a dragged split cannot pass, and it always fits', () => {
    // The divider between the two feed columns stops their shares at MIN_SHARE, 7.5 % of the
    // pair — ~85 px at 1920×1080. The template floors both at 16em; that must never bind at the
    // stock split and must always fit, with the log at its 50 % ceiling, in the narrowest region
    // the tier is used at (classifyRegionCols: 1700 CSS px). Computed at the 14 px body font.
    const r = RULES.find((x) => x.selector === ".cockpit-panes[data-cols='3']")!
    const tracks = /grid-template-columns\s*:\s*minmax\((\d+)em, var\(--cockpit-col-a, ([\d.]+)fr\)\) minmax\((\d+)em, var\(--cockpit-col-b, ([\d.]+)fr\)\)/.exec(r.body)
    expect(tracks, `the three-track template no longer floors both feed columns: ${r.body.trim()}`).not.toBeNull()
    const [, aEm, aFr, bEm, bFr] = tracks!.map(Number) as unknown as [string, number, number, number, number]
    const FONT = 14
    const REGION = 1700
    const GAP = 12
    const stockLog = Math.min(44 * FONT, 0.4 * REGION)
    const pair = REGION - stockLog - 2 * GAP
    expect(pair * Math.min(aFr, bFr) / (aFr + bFr), 'the stock split already sits on a floor').toBeGreaterThan(Math.max(aEm, bEm) * FONT)
    expect((aEm + bEm) * FONT + 0.5 * REGION + 2 * GAP, 'two floors and a log at its ceiling overrun the region').toBeLessThan(REGION)
  })

  it('the TX dock is pinned and unshrinkable (flex: 0 0 auto)', () => {
    const r = RULES.find((x) => x.selector === '.cockpit-txdock')
    expect(r, 'no .cockpit-txdock rule').toBeDefined()
    expect(
      r!.body.replace(/\s+/g, ' '),
      'the dock carries PTT/send: it must never be a flex grower or a shrink victim.',
    ).toMatch(/flex: 0 0 auto/)
  })

  // THE TX STRIP (2026-10-01) carries Stop TX, Tune and the latch on every screen but
  // FT's. The fence above is what makes this one rule the whole cascade for it: styles.css may
  // not name the class, so no later or heavier rule can unpin it.
  it('the TX strip is unshrinkable and sticky on BOTH edges, the bottom clearing the dock', () => {
    const r = RULES.filter((x) => x.selector === '.cockpit-txstrip')
    expect(r.length, 'exactly one .cockpit-txstrip rule').toBe(1)
    const decl = (prop: string) => {
      let v: string | null = null
      for (const d of r[0].body.split(';')) {
        const m = new RegExp(`^\\s*${prop}\\s*:\\s*([^]*?)\\s*$`).exec(d)
        if (m) v = m[1].replace(/\s+/g, ' ')
      }
      return v
    }
    expect(decl('flex'), 'a grower or a shrink victim').toBe('0 0 auto')
    expect(decl('position'), 'not sticky: at a large pin it scrolls out of the window').toBe('sticky')
    // Under a pinned header (SSTV, RTTY, PSK) the strip parks at the header's height, which it measures
    // (CockpitTxStrip.pinnedHeader.test.tsx); everywhere else that is 0.
    expect(decl('top'), 'scrolled down, it would leave through the top, or park over a pinned header').toBe('var(--cockpit-txstrip-top, 0px)')
    expect(decl('bottom'), 'parked at the bottom, it must clear the sticky dock').toBe('var(--cockpit-txstrip-bottom, 0px)')
    // A sticky box over scrolled content must be opaque and stack above the panes it covers.
    expect(decl('background')).toBe('var(--panel)')
    expect(Number(decl('z-index'))).toBeGreaterThanOrEqual(1)
  })

  // THE PINNED HEADER (SSTV, RTTY, PSK). Sticky at the top of the shell's scrollport so the dial, the
  // band, ⊞ Panels, power and CAT stay in the window when the shell's valve scrolls. The fence makes
  // this one rule its whole cascade (styles.css may not name the class); the shells' side is computed
  // in cockpit-shells.test.ts.
  it('the pinned header is sticky at the top, opaque, over the dividers, and NEVER over the strip or the dock', () => {
    const r = RULES.filter((x) => x.selector === '.cockpit-header-pinned')
    expect(r.length, 'exactly one .cockpit-header-pinned rule').toBe(1)
    const decl = (prop: string) => {
      let v: string | null = null
      for (const d of r[0].body.split(';')) {
        const m = new RegExp(`^\\s*${prop}\\s*:\\s*([^]*?)\\s*$`).exec(d)
        if (m) v = m[1].replace(/\s+/g, ' ')
      }
      return v
    }
    expect(decl('position')).toBe('sticky')
    expect(decl('top')).toBe('0')
    // Content scrolls under it: the page colour, which both themes define (styles.css theme blocks).
    expect(decl('background')).toBe('var(--bg)')
    // …and the shell's top padding above it, which a sticky box leaves open, is covered in that colour.
    expect(decl('box-shadow')).toBe('0 calc(-1 * var(--space-4) - 1px) 0 var(--bg)')
    const z = (rules: Rule[], selector: string) => Number(/(?:^|;)\s*z-index\s*:\s*(-?\d+)/.exec(rules.find((x) => x.selector === selector)!.body)![1])
    // In any overlap the stop surfaces win: the header is no higher than the strip or the dock, and
    // it is their EARLIER sibling (the structure tests hold it first), so at equal z it paints under.
    expect(Number(decl('z-index'))).toBeLessThanOrEqual(z(RULES, '.cockpit-txstrip'))
    expect(Number(decl('z-index'))).toBeLessThanOrEqual(z(RULES, '.cockpit-txdock'))
    expect(Number(decl('z-index'))).toBeGreaterThan(z(STYLES_RULES, '.pane-splitter'))
    // …and where the three would not fit, the strip turns the pin off: static, nothing parked.
    const off = RULES.filter((x) => x.selector === ".cockpit-header-pinned[data-pin='off']")
    expect(off.length, "no .cockpit-header-pinned[data-pin='off'] rule").toBe(1)
    expect(/(?:^|;)\s*position\s*:\s*static\s*(?:;|$)/.test(off[0].body), 'the unpinned header still sticks').toBe(true)
    // A flex item's z-index stacks even when it is static: unpinned, the header must drop it.
    expect(/(?:^|;)\s*z-index\s*:\s*auto\s*(?:;|$)/.test(off[0].body), 'a static header at z 4 still paints over a dock').toBe(true)
    // It comes AFTER the pinned rule (same specificity, so source order decides).
    expect(RULES.indexOf(off[0])).toBeGreaterThan(RULES.indexOf(r[0]))
    // THE MENU LIFT: one step over the strip and the dock while a menu the header opens is open, so the
    // menu is never under them; and BEFORE the unpinned rule, so an unpinned header is never lifted.
    const lift = RULES.filter((x) => x.selector === ".cockpit-header-pinned[data-menu='open']")
    expect(lift.length, "no .cockpit-header-pinned[data-menu='open'] rule").toBe(1)
    const liftZ = Number(/(?:^|;)\s*z-index\s*:\s*(-?\d+)/.exec(lift[0].body)![1])
    expect(liftZ).toBeGreaterThan(z(RULES, '.cockpit-txstrip'))
    expect(liftZ).toBeGreaterThan(z(RULES, '.cockpit-txdock'))
    expect(RULES.indexOf(lift[0]), 'the lift would outrank the unpinned rule').toBeLessThan(RULES.indexOf(off[0]))
    expect(RULES.indexOf(lift[0])).toBeGreaterThan(RULES.indexOf(r[0]))
    // Not a size: the header stays exactly as tall as what it holds (cockpit-header-crush.test.tsx).
    for (const p of ['height', 'min-height', 'max-height', 'flex', 'overflow', 'overflow-y']) expect(decl(p), p).toBeNull()
  })

  // THE MACRO EDITOR stands on the dock's top edge, over the pane region, so it paints at the
  // dock's level; a column divider (`.pane-splitter`, styles.css) that outranks the dock took the
  // click on a strip of it, measured in Chrome. The dock is lifted while an editor is open.
  it('a dock with its macro editor open stacks above the pane region’s dividers', () => {
    const z = (rules: Rule[], selector: string) => {
      const r = rules.filter((x) => x.selector === selector)
      expect(r.length, `exactly one ${selector} rule`).toBe(1)
      const m = /(?:^|;)\s*z-index\s*:\s*(-?\d+)\s*(?:;|$)/.exec(r[0].body)
      expect(m, `${selector} declares a z-index`).not.toBeNull()
      return Number(m![1])
    }
    const lifted = z(RULES, '.cockpit-txdock-editing')
    expect(lifted).toBeGreaterThan(z(STYLES_RULES, '.pane-splitter'))
    expect(lifted).toBeGreaterThan(z(RULES, '.cockpit-txdock'))
  })
})

// THE FOLDED DOCK (2026-11-05). On a small window at a large zoom the whole dock was taller than the shell's
// scrollport and, parked at the bottom, covered Stop TX in the strip and pushed Send out of the window (measured,
// 900×600 and 700×800 at 175 %). Where it does not fit, the strip folds it (CockpitTxStrip.fold.test.tsx): the dock
// stops being a box, its rows scroll with the panes, and its keep row parks alone. Computed from both sheets.
describe('a TX dock that does not fit folds, and only its keep row parks', () => {
  const one = (rules: Rule[], selector: string) => {
    const r = rules.filter((x) => x.selector === selector)
    expect(r.length, `exactly one ${selector} rule`).toBe(1)
    return r[0]
  }
  const zOf = (rules: Rule[], selector: string) => Number(blockDecl('z-index')(one(rules, selector).body))

  it('folded, the dock generates no box, so its rows are the shell’s and scroll with the panes', () => {
    const fold = one(RULES, ".cockpit-txdock[data-fold='on']")
    expect(blockDecl('display')(fold.body), 'a folded dock that is still a box parks whole, over Stop TX').toBe('contents')
    // It outranks the base dock rule by its attribute, whatever their order.
    expect(specificity(fold.selector)).toBeGreaterThan(specificity('.cockpit-txdock'))
    // …and only there: the base dock is still a pinned, unshrinkable flex box.
    expect(blockDecl('display')(one(RULES, '.cockpit-txdock').body)).toBe('flex')
    expect(blockDecl('position')(one(RULES, '.cockpit-txdock').body)).toBe('sticky')
  })

  it('the keep row parks at the bottom, opaque, at the dock’s level and with the dock’s padding', () => {
    const keep = one(RULES, ".cockpit-txdock-keep[data-fold='on']")
    const d = blockDecl
    expect(d('position')(keep.body), 'a folded keep row scrolls away with Send and Esc/Stop').toBe('sticky')
    expect(d('bottom')(keep.body)).toBe('0')
    // Last in the shell: a dock row below it (JS8's beacon row) lifts it onto Stop TX at the end of the scroll.
    expect(Number(d('order')(keep.body)), 'a dock row can stand below the parked row').toBeGreaterThan(0)
    expect(d('background')(keep.body), 'the panes would show through the parked row').toBe('var(--panel)')
    expect(zOf(RULES, ".cockpit-txdock-keep[data-fold='on']"), 'not at the dock’s own level').toBe(zOf(RULES, '.cockpit-txdock'))
    expect(zOf(RULES, ".cockpit-txdock-keep[data-fold='on']")).toBeGreaterThan(zOf(STYLES_RULES, '.pane-splitter'))
    // Folding moves no control of the row by a pixel: a pointer held on PTT while the dock folds stays on it.
    expect(d('padding')(keep.body), 'the keep row’s controls jump when the dock folds').toBe(d('padding')(one(RULES, '.cockpit-txdock').body))
    // Not a size.
    for (const p of ['height', 'min-height', 'max-height', 'flex']) expect(d(p)(keep.body), p).toBeNull()
  })

  it('unfolded, nothing restyles the keep row: inside the parked dock it is the row it always was', () => {
    // Its squeeze (below) is written by the strip only while the row is parked folded, and taken off with the fold
    // (CockpitTxStrip.squeeze.test.tsx).
    const bare = [...RULES, ...STYLES_RULES]
      .map((r) => r.selector)
      .filter((sel) => /\.cockpit-txdock-keep(?![a-z0-9-])/.test(sel) && sel !== ".cockpit-txdock-keep[data-fold='on']" && sel !== ".cockpit-txdock-keep[data-squeeze='on']")
    expect(bare).toEqual([])
  })

  it('the macro editor stands on the dock’s edge, and joins the flow while the dock has no edge', () => {
    // styles.css owns the editor; its position reads the custom property only the folded dock sets.
    const pos = classWinner('rtty-macro-editor', blockDecl('position'))
    expect(pos?.value, 'the editor no longer reads the fold').toBe('var(--cockpit-txdock-float, absolute)')
    // JS8's heartbeat menu stands on the same edge, and its keep row folds the same way.
    expect(classWinner('js8-hb-menu', blockDecl('position'))?.value, 'the heartbeat menu no longer reads the fold').toBe('var(--cockpit-txdock-float, absolute)')
    expect(blockVar('--cockpit-txdock-float')(one(RULES, ".cockpit-txdock[data-fold='on']").body)).toBe('static')
    // Nothing else sets it: unfolded, the fallback (absolute) stands.
    const setters = [...RULES, ...STYLES_RULES].filter((r) => blockVar('--cockpit-txdock-float')(r.body) !== null).map((r) => r.selector)
    expect(setters).toEqual([".cockpit-txdock[data-fold='on']"])
  })

  it('JTTY’s refusal is an overlay on the parked keep row while folded, so showing it moves no stop; in its line otherwise', () => {
    const pos = classWinner('jtty-dock-reason', blockDecl('position'))
    expect(pos?.value, 'the reason no longer reads the fold').toBe('var(--cockpit-txdock-reason-pos, static)')
    expect(blockVar('--cockpit-txdock-reason-pos')(one(RULES, ".cockpit-txdock[data-fold='on']").body), 'folded, a reason in flow grows the keep row and moves Send and Esc/Stop').toBe('absolute')
    expect(classWinner('jtty-dock-reason', blockDecl('bottom'))?.value, 'it does not stand on the row’s top edge').toBe('100%')
    // The strip parks directly above the keep row at some scrolls: the overlay keeps to the column right of Stop TX.
    expect(classWinner('jtty-dock-reason', blockDecl('left'))?.value, 'it can stand over Stop TX').toBe('var(--cockpit-txdock-reason-left, 0px)')
    expect(classWinner('jtty-dock-reason', blockDecl('background'))?.value, 'the panes show through it').toBe('var(--panel)')
    // It hides what is under it, so it takes its own clicks: with `pointer-events: none` a click on the words went to the
    // hidden key behind them, and called it (measured).
    expect(classWinner('jtty-dock-reason', blockDecl('pointer-events')), 'a click on the words reaches a key the operator cannot see').toBeNull()
    // Clamped while folded, to the lines the strip writes; the whole text is in its tooltip and a click's toast.
    const fold = one(RULES, ".cockpit-txdock[data-fold='on']").body
    expect(classWinner('jtty-dock-reason', blockDecl('display'))?.value).toBe('var(--cockpit-txdock-reason-display, block)')
    expect(blockVar('--cockpit-txdock-reason-display')(fold), 'folded, it is not clamped').toBe('-webkit-box')
    expect(classWinner('jtty-dock-reason', blockDecl('-webkit-line-clamp'))?.value).toBe('var(--cockpit-txdock-reason-lines, none)')
    expect(classWinner('jtty-dock-reason', blockDecl('overflow'))?.value).toBe('var(--cockpit-txdock-reason-overflow, visible)')
    expect(blockVar('--cockpit-txdock-reason-overflow')(fold)).toBe('hidden')
    // The shell's scroll ends that much later, or the row above the keep row never comes out from under the words.
    expect(blockDecl('margin-top')(one(RULES, ".cockpit-txdock-keep[data-fold='on']").body)).toBe('var(--cockpit-txdock-reason-room, 0px)')
    // In flow, the dock's own gap above it, not the send row's: a refusal replacing the hint moves nothing.
    const dockGap = blockDecl('gap')(one(RULES, '.cockpit-txdock').body)
    const sendGap = classWinner('cw-send', blockDecl('gap'))?.value
    expect(classWinner('jtty-dock-reason', blockDecl('margin-top'))?.value, 'Send and Esc/Stop shift as a refusal arrives').toBe(`calc(${dockGap} - ${sendGap})`)
    // Its own line when it is in flow, under the send row as main draws it.
    expect(classWinner('jtty-dock-reason', blockDecl('flex'))?.value).toBe('0 0 100%')
  })

  it('the keyboard docks’ send rows wrap rather than leave the window, and their stops never shrink', () => {
    // CW's His Call, text box and Send came to 908 px on a 700 px window at 175 %: Send stood off the edge.
    expect(classWinner('cw-send-wrap', blockDecl('flex-wrap'))?.value).toBe('wrap')
    // The stops (TX latch and Esc/Stop, RTTY and PSK) are a fixed group at the row's right end.
    expect(classWinner('rtty-send-stops', blockDecl('flex'))?.value, 'the stops are a shrink victim').toBe('0 0 auto')
    expect(classWinner('rtty-send-stops', blockDecl('margin-left'))?.value).toBe('auto')
    // …and the send row itself is still never a shrink victim in the dock's column.
    expect(classWinner('cw-send', blockDecl('flex'))?.value).toBe('0 0 auto')
  })
})

describe('styles.css cannot size a pane frame either (the fence has two sides)', () => {
  // The fence above stops styles.css naming the STRUCTURAL classes — but a pane can also
  // be re-sized through its own shared chrome: `.phone-cockpit .pane-frame { flex: 1 1 0 }`
  // names no fenced class, passes the flat guard (wrong sheet), and is exactly the
  // per-cockpit grower/floor mechanism the rebuild deletes. This closes that gap: in
  // styles.css, a rule ON .pane-frame may style paint/type, never growth or floors.
  //
  // No exceptions. The former one (`.rtty-cockpit > .pane-frame { min-height: 10em }`)
  // was discovered DEAD in the 2026-07-31 review round: CockpitPaneFrame stamps
  // `min-height: 0` inline on fill frames, and an inline declaration outranks every
  // sheet selector — the rule shipped as exactly the dead-fix class this file documents.
  // The sanctioned floor channel for a region-less cockpit (RTTY / SSTV) is now the
  // frame's own inline `min-height: var(--cockpit-fill-min, 0)`, with the knob set by
  // the shell rule and fenced below.
  const ALLOWED = new Set<string>([])

  /** Per-PROPERTY exemptions: a rule that may declare one named size property because a
   *  scroller stands behind it. `.connect-strip > .pane-frame` caps the Connect bottom
   *  strip at 30% of --vh-eff — the strip's real ceiling, since a grid track max always
   *  pays out (cockpit-shells.test.ts computes that the cap stays --vh-eff-bounded) — and
   *  a pane taller than the cap scrolls inside its own `.pane-body`, which the same file
   *  now COMPUTES for this exact chain instead of regex-matching. */
  const SIZED_OK = new Map<string, Set<string>>([
    ['.connect-strip > .pane-frame', new Set(['max-height'])],
    // Once the operator sizes the strip (layout L7) the ROW is its height (`.connect`'s
    // grid-auto-rows) and this lifts the cap so the panes fill it — each still scrolls inside its
    // own `.pane-body`; in the xs stack the same cap as above comes back.
    ['.connect-strip[data-sized] > .pane-frame', new Set(['max-height'])],
    ["[data-viewport='xs'] .connect-strip[data-sized] > .pane-frame", new Set(['max-height'])],
  ])

  /** A flex-basis that leaves the frame's height to the grid/column. Anything else is the
   *  frame sizing itself, which is what this file exists to forbid. */
  const OK_BASIS = new Set(['0', '0px', '0%', 'auto', 'content'])

  /** Final flex triple a block computes (longhands + shorthand, in-block declaration
   *  order). The shorthand's omitted components take their SHORTHAND defaults, not the
   *  property initials — `flex: 2` is `2 1 0`, and `flex: 0 0 12em` pins a frame at 12em
   *  with a grow of 0, i.e. sails straight past a grow-only census. */
  function blockFlex(body: string): {
    grow: number | null
    shrink: number | null
    basis: string | null
  } {
    let grow: number | null = null
    let shrink: number | null = null
    let basis: string | null = null
    for (const decl of body.split(';')) {
      // `!important` must NOT hide a declaration from this census. It is the one spelling that
      // actually beats CockpitPaneFrame's inline `flex`, so an anchored `\s*$` here made the
      // most dangerous rule the only invisible one. Caught by adversarial review, 2026-08-04.
      let m = /^\s*flex-grow\s*:\s*([\d.]+)\s*(?:!\s*important\s*)?$/.exec(decl)
      if (m) {
        grow = parseFloat(m[1])
        continue
      }
      m = /^\s*flex-shrink\s*:\s*([\d.]+)\s*(?:!\s*important\s*)?$/.exec(decl)
      if (m) {
        shrink = parseFloat(m[1])
        continue
      }
      m = /^\s*flex-basis\s*:\s*(\S[^]*?)\s*$/.exec(decl)
      if (m) {
        basis = m[1].replace(/\s+/g, ' ')
        continue
      }
      m = /^\s*flex\s*:\s*(\S[^]*?)\s*$/.exec(decl)
      if (!m) continue
      const v = m[1].replace(/\s+/g, ' ')
      if (v === 'none') [grow, shrink, basis] = [0, 0, 'auto']
      else if (v === 'initial') [grow, shrink, basis] = [0, 1, 'auto']
      else if (v === 'auto') [grow, shrink, basis] = [1, 1, 'auto']
      else {
        const parts = v.split(' ')
        grow = /^[\d.]+$/.test(parts[0]) ? parseFloat(parts[0]) : 0
        if (parts[1] !== undefined && /^[\d.]+$/.test(parts[1])) {
          shrink = parseFloat(parts[1])
          basis = parts[2] ?? '0'
        } else {
          shrink = 1
          basis = parts[1] ?? '0'
        }
      }
    }
    return { grow, shrink, basis }
  }

  /** Subject (rightmost compound) of a selector. */
  const subject = (sel: string) => {
    const parts = sel.split(/\s*[>+~]\s*|\s+/)
    return parts[parts.length - 1]
  }

  it('the census itself sees `!important` — the one spelling that beats the inline flex', () => {
    // A REGRESSION GUARD ON THE GUARD. blockFlex's grow/shrink patterns were once anchored
    // `\s*$`, so `flex-grow: 1 !important` parsed as nothing and the census reported a clean
    // tree. That is precisely backwards: CockpitPaneFrame stamps `flex` INLINE, so a plain
    // stylesheet `flex-grow` loses to it and is nearly harmless, while `!important` wins and
    // is the rule that can actually re-size a frame from styles.css. The most dangerous
    // spelling was the only invisible one, and the full suite stayed green.
    expect(blockFlex('flex-grow: 2 !important').grow).toBe(2)
    expect(blockFlex('flex-grow:1!important').grow).toBe(1)
    expect(blockFlex('flex-shrink: 0 !important').shrink).toBe(0)
    // and the ordinary spellings still parse
    expect(blockFlex('flex-grow: 1').grow).toBe(1)
    expect(blockFlex('flex-shrink: 0').shrink).toBe(0)
    // a value that is not a bare number must still not be mistaken for one
    expect(blockFlex('flex-grow: var(--x)').grow).toBeNull()
  })

  it('no styles.css rule on .pane-frame sizes it (grow, shrink pin, basis, floor, height or cap)', () => {
    // The census used to read flex-GROW and min-height only, so four properties that size a
    // frame just as hard walked straight through it: `height`/`max-height` (a definite box,
    // the mechanism `.connect-strip > .pane-frame` already legitimately uses — an exemption
    // that was invisible rather than declared), a flex-BASIS length, and `flex-shrink: 0`,
    // which under the region's `overflow: hidden` is the rigid-stack-with-no-scroller shape
    // the contract forbids. All of them are reachable through the flex SHORTHAND too, where
    // a grow of 0 made them doubly invisible.
    const offenders: string[] = []
    for (const r of STYLES_RULES) {
      if (!/\.pane-frame(?![a-z0-9-])/.test(subject(r.selector)) || ALLOWED.has(r.selector)) continue
      const { grow, shrink, basis } = blockFlex(r.body)
      if (grow != null && grow > 0) offenders.push(`${r.selector} { flex-grow: ${grow} }`)
      if (shrink === 0) offenders.push(`${r.selector} { flex-shrink: 0 }`)
      if (basis != null && !OK_BASIS.has(basis)) offenders.push(`${r.selector} { flex-basis: ${basis} }`)
      for (const m of r.body.matchAll(/min-height\s*:\s*([^;]+)/g)) {
        if (m[1].trim() !== '0') offenders.push(`${r.selector} { min-height: ${m[1].trim()} }`)
      }
      // Declaration-split so a `height` probe can never match `min-height`/`max-height`.
      for (const prop of ['height', 'max-height'] as const) {
        if (SIZED_OK.get(r.selector)?.has(prop)) continue
        for (const decl of r.body.split(';')) {
          const m = new RegExp(`^\\s*${prop}\\s*:\\s*(\\S[^]*?)\\s*$`).exec(decl)
          if (m) offenders.push(`${r.selector} { ${prop}: ${m[1].replace(/\s+/g, ' ')} }`)
        }
      }
    }
    expect(
      offenders,
      `a pane frame sized from styles.css:\n${offenders.join('\n')}\nThe grid cell sizes the ` +
        'frame (design3 §5 rule 2). A grower/floor/cap/pin here is the per-cockpit sizing ' +
        'mechanism that recurred five times — express prominence as a fill weight via ' +
        'CockpitPaneFrame `weight`, or add the exact selector to ALLOWED (whole rule) or ' +
        'SIZED_OK (one property) with the scroller that stands behind it documented.',
    ).toEqual([])
  })

  it('no styles.css rule on .pane-body declares a min-height floor', () => {
    // `.pane-body { flex: 1 }` is the frame's internal contract (the body IS the frame's
    // grower) — but a floor on the body sits under `.pane-frame { overflow: hidden }`,
    // which is the documented clip mechanism. Content floors belong INSIDE the body
    // (e.g. `.pane-body > .cw-decode { min-height: 6em }`), where overflow:auto scrolls.
    const offenders: string[] = []
    for (const r of STYLES_RULES) {
      if (!/\.pane-body(?![a-z0-9-])/.test(subject(r.selector))) continue
      for (const m of r.body.matchAll(/min-height\s*:\s*([^;]+)/g)) {
        if (m[1].trim() !== '0') offenders.push(`${r.selector} { min-height: ${m[1].trim()} }`)
      }
    }
    expect(offenders, `floored pane body:\n${offenders.join('\n')}`).toEqual([])
  })

  it('only a scroller-backed owner may set --cockpit-fill-min (the inline floor knob)', () => {
    // The knob inherits, so ANY ancestor rule could floor every fill frame below it —
    // including frames with nothing between them and a clip edge, where a floor IS the
    // clip mechanism. So the allowlist is not "these files" but "these owners, each of
    // which has a scroller standing behind the floor":
    //   · the region's BOUNDED flow: the column valve above (.cockpit-col scrolls).
    // Anything else — a shell that clips, a column, a tier variant, `:root` — is refused. (RTTY, PSK
    // and SSTV set it on their shells while their frames were bare shell children; since 2026-11-04
    // their frames are in a pane region, which sets it itself, so no shell in styles.css may.)
    const ALLOWED_KNOB = new Set<string>()
    // …and Phone's LEFT SIDE (2026-10-03), whose column IS the scroller its frames sit in
    // (`.cockpit-left-col`, overflow-y: auto — computed in the left-side block above), and FT's arranged
    // columns (2026-10-07), the same: `.op-stack` scrolls (computed in its block above). So does FT's stock
    // rail while it holds the Recent contacts pane (`.op-rail-floor`, computed in its block above).
    const ALLOWED_REGION = new Set([".cockpit-panes[data-flow='fill']", '.cockpit-left-col', '.op-stack', '.op-rail-floor'])
    // The board canvas (features/boards) RESETS the knob (`initial`: not set), so that a canvas inside something
    // that sets it inherits no floor. A reset is the opposite of an owner: it is admitted by its value alone.
    const isReset = (r: Rule) => r.selector === '.board-canvas' && /--cockpit-fill-min\s*:\s*initial\s*(;|$)/.test(r.body)
    const offenders = [
      ...STYLES_RULES.filter(
        (r) => /--cockpit-fill-min\s*:/.test(r.body) && !ALLOWED_KNOB.has(r.selector),
      ).map((r) => `styles.css: ${r.selector}`),
      ...RULES.filter(
        (r) => /--cockpit-fill-min\s*:/.test(r.body) && !ALLOWED_REGION.has(r.selector) && !isReset(r),
      ).map((r) => `cockpit-panes.css: ${r.selector}`),
    ]
    expect(
      offenders,
      `--cockpit-fill-min set by an owner with no scroller behind it:\n${offenders.join('\n')}\n` +
        'A frame floor with a clip edge and nothing else beneath it is the documented clip ' +
        'bug; the knob is legal only where a deficit valve scrolls behind it.',
    ).toEqual([])
  })
})

describe('a pane frame holds its own positioned content, without a backdrop blur', () => {
  // The region's comment (cockpit-panes.css, `.cockpit-panes`) relies on every frame being the
  // containing block of what is absolutely positioned inside it, and on each frame stacking on
  // its own: that is why the region contains only the column dividers and a drag's marks. A
  // backdrop blur used to supply both, as a side effect. It was dropped from the frames (it cost
  // a blurred compositing surface per pane and blurred only the page behind an 82 %-opaque fill),
  // so the two are now declared outright, and these winners pin them.
  it('the winning position on .pane-frame is relative (the containing block of its content)', () => {
    const w = classWinner('pane-frame', blockDecl('position'))
    expect(w?.value, `.pane-frame position is won by ${w?.selector} in ${w?.sheet}`).toBe('relative')
  })

  it('the winning isolation on .pane-frame is isolate (a stacking context of its own)', () => {
    const w = classWinner('pane-frame', blockDecl('isolation'))
    expect(w?.value, `.pane-frame isolation is won by ${w?.selector} in ${w?.sheet}`).toBe('isolate')
  })

  it('no rule on .pane-frame brings the backdrop blur back', () => {
    for (const prop of ['backdrop-filter', '-webkit-backdrop-filter']) {
      const w = classWinner('pane-frame', blockDecl(prop))
      expect(w?.value ?? 'none', `${prop} on .pane-frame from ${w?.selector} in ${w?.sheet}`).toBe('none')
    }
  })
})

/** Cascade winner of a property for the element at the end of `chain` (outermost first; each entry
 *  the classes — and `[attr='v']` attributes — that element carries), across BOTH sheets: styles.css
 *  sorts first, so an equal-specificity structural rule wins a tie. Compound selectors with
 *  descendant and child combinators are matched against the chain; a rule with a pseudo-class or a
 *  tag cannot be matched and is left out, as the other computers here leave it. */
function chainWinner<T>(
  chain: ReadonlyArray<ReadonlySet<string>>,
  blockValue: (body: string) => T | null,
): { value: T; selector: string; sheet: string } | null {
  const compound = (c: string): string[] | null => {
    const parts = c.match(/\.[a-z][a-z0-9-]*|\[[^\]]+\]/g)
    return parts && parts.join('') === c ? parts.map((x) => (x.startsWith('.') ? x.slice(1) : x)) : null
  }
  const has = (at: number, c: string[]) => c.every((x) => chain[at].has(x))
  const matches = (selector: string): boolean => {
    const parts = selector.split(/\s*(>)\s*|\s+/).filter((x): x is string => !!x)
    const subject = compound(parts[parts.length - 1])
    if (!subject || !has(chain.length - 1, subject)) return false
    let at = chain.length - 2
    let child = false
    for (let i = parts.length - 2; i >= 0; i--) {
      if (parts[i] === '>') {
        child = true
        continue
      }
      const c = compound(parts[i])
      if (!c) return false
      if (child) {
        if (at < 0 || !has(at, c)) return false
      } else {
        while (at >= 0 && !has(at, c)) at--
        if (at < 0) return false
      }
      at--
      child = false
    }
    return true
  }
  const candidates = [
    ...STYLES_RULES.map((r) => ({ r, sheet: 'styles.css', rank: 0 })),
    ...RULES.map((r) => ({ r, sheet: 'cockpit-panes.css', rank: 1 })),
  ]
  let win: { value: T; selector: string; sheet: string; spec: number; key: number } | null = null
  for (const { r, sheet, rank } of candidates) {
    if (!matches(r.selector)) continue
    const v = blockValue(r.body)
    if (v === null) continue
    const spec = specificity(r.selector)
    const key = rank * 1e6 + r.order
    if (!win || spec > win.spec || (spec === win.spec && key >= win.key)) win = { value: v, selector: r.selector, sheet, spec, key }
  }
  return win && { value: win.value, selector: win.selector, sheet: win.sheet }
}

// ── THE 1080p PASS (2026-11-01) ─────────────────────────────────────────────────────────────────────
// The compact dock, the one-row top bar and header, and the short-window tier, COMPUTED: every rule
// below is the cascade winner across BOTH sheets for an element modelled with the classes the
// components give it (and its parent's, where a combinator could reach it), never a presence match.

/** Right-to-left match of a class-only selector against an element modelled as a chain of class sets
 *  (outermost → the element). Descendant and child combinators; a compound with anything but classes
 *  (an attribute, a pseudo, a tag) does not match — a viewport or state rule is not the unconditional
 *  cascade these tests compute, and the fold rules are deliberately keyed on no viewport at all. */
function chainMatch(selector: string, chain: string[][]): boolean {
  const parts = selector.split(/\s*(>)\s*|\s+/).filter((p): p is string => !!p)
  const classes = (compound: string): string[] | null => {
    const m = compound.match(/\.[a-zA-Z0-9_-]+/g)
    return m && m.join('') === compound ? m.map((c) => c.slice(1)) : null
  }
  const subject = classes(parts[parts.length - 1] ?? '')
  if (!subject || !subject.every((c) => chain[chain.length - 1].includes(c))) return false
  let idx = chain.length - 2
  for (let i = parts.length - 2; i >= 0; i--) {
    const child = parts[i] === '>'
    if (child) i--
    const want = classes(parts[i] ?? '')
    if (!want) return false
    if (child) {
      if (idx < 0 || !want.every((c) => chain[idx].includes(c))) return false
      idx--
    } else {
      while (idx >= 0 && !want.every((c) => chain[idx].includes(c))) idx--
      if (idx < 0) return false
      idx--
    }
  }
  return true
}

/** The cascade winner of one property for the LAST element of `chain`, across both sheets (styles.css
 *  first, as main.tsx imports it), by specificity then order. */
function classChainWinner(chain: string[][], prop: string): { value: string; selector: string; sheet: string } | null {
  const spec = (sel: string) => (sel.match(/\.[a-zA-Z0-9_-]+|\[[^\]]+\]|:[a-z-]+/g) ?? []).length
  const candidates = [
    ...STYLES_RULES.map((r) => ({ r, sheet: 'styles.css', key: r.order })),
    ...RULES.map((r) => ({ r, sheet: 'cockpit-panes.css', key: 1e6 + r.order })),
  ]
  let win: { value: string; selector: string; sheet: string; spec: number; key: number } | null = null
  for (const { r, sheet, key } of candidates) {
    if (!chainMatch(r.selector, chain)) continue
    const v = blockDecl(prop)(r.body)
    if (v === null) continue
    const sp = spec(r.selector)
    if (!win || sp > win.spec || (sp === win.spec && key >= win.key)) win = { value: v, selector: r.selector, sheet, spec: sp, key }
  }
  return win && { value: win.value, selector: win.selector, sheet: win.sheet }
}

describe('a dock of 12 or 16 macro keys is the keyboard: groups of four, wrapping by width', () => {
  // Settings ▸ CW / RTTY / PSK ▸ Macro keys: 8 (the dock as it always was, none of the classes
  // below on it), 12 or 16. At 12 and 16 the keys stand in groups of four — F1–F4, F5–F8, F9–F12,
  // 13–16, as a keyboard groups its F-keys — in a bank that puts as many groups on a line as the
  // dock's own width holds and wraps the rest under them, in keyboard order: a wide window shows one
  // row, a narrower one two or more, a phone-width one a group per row. Width-driven, so it follows
  // the dock at any zoom and needs no viewport rule. The keys are senders; Esc/Stop and the latch are
  // never in the bank.
  const VIEWPORTS = ['xs', 'sm', 'md', 'lg', 'xl', 'xxl', 'xxxl'] as const
  const html = (vp: string) => new Set([`[data-viewport='${vp}']`])
  const shell = (cockpit: string) => [new Set(['app']), new Set(['shell']), new Set(['layout', 'single', cockpit])]
  const dock = new Set(['cockpit-txdock'])
  const CW_BANK = new Set(['cw-macros', 'macro-bank'])
  const KEYS_ROW = new Set(['rtty-dock-keys'])
  const bankIn = (count: 12 | 16, ...more: string[]) => new Set(['cw-macros', 'macro-bank', `macro-bank-shared-${count}`, ...more])
  const CHAINS: Array<[string, (vp: string) => Array<Set<string>>, Set<string>]> = [
    ['CW', (vp) => [html(vp), ...shell('cw-cockpit'), dock, CW_BANK], new Set(['macro-quad'])],
    ...([12, 16] as const).flatMap((n): Array<[string, (vp: string) => Array<Set<string>>, Set<string>]> => [
      [`RTTY ×${n}`, (vp) => [html(vp), ...shell('rtty-cockpit'), dock, KEYS_ROW, bankIn(n)], new Set(['rtty-macros', 'macro-quad'])],
      [`PSK ×${n}`, (vp) => [html(vp), ...shell('psk-cockpit'), dock, KEYS_ROW, bankIn(n, 'psk-macros')], new Set(['rtty-macros', 'macro-quad'])],
    ]),
  ]
  const QUAD_TRACKS = 'repeat(auto-fit, minmax(min(32em, 100%), 1fr))'

  for (const [mode, chainAt, quad] of CHAINS) {
    for (const vp of VIEWPORTS) {
      it(`${mode} at ${vp}: the bank lays groups of four by width, and each group is four keys`, () => {
        const bank = chainAt(vp)
        const display = chainWinner(bank, blockDecl('display'))
        expect(display?.value, `the bank's display came from \`${display?.sheet}: ${display?.selector}\``).toBe('grid')
        const tracks = chainWinner(bank, blockDecl('grid-template-columns'))
        expect(
          tracks?.value,
          `\`${tracks?.sheet}: ${tracks?.selector}\` decides the bank's tracks — the eight-key grid or the ` +
            "96 px auto-fill would scatter the groups, and a fixed floor would overflow a phone-width dock",
        ).toBe(QUAD_TRACKS)
        const quads = chainWinner([...bank, quad], blockDecl('grid-template-columns'))
        expect(quads?.value, `\`${quads?.sheet}: ${quads?.selector}\` decides a group's tracks`).toBe('repeat(4, minmax(0, 1fr))')
        expect(chainWinner([...bank, quad], blockDecl('display'))?.value).toBe('grid')
        expect(chainWinner([...bank, quad], blockDecl('min-width'))?.value, 'a long caption must not widen its group').toBe('0')
      })
    }
  }

  it("CW's bank is a row of the dock's column: it never shrinks (the keys stay hit-able)", () => {
    const win = chainWinner([...shell('cw-cockpit'), dock, CW_BANK], blockDecl('flex'))
    expect(win?.value, `\`${win?.sheet}: ${win?.selector}\``).toBe('0 0 auto')
  })

  // The basis is the bank's whole line — three groups of 32em at 12, four at 16, and their gaps — so the
  // fixed row stands beside the bank only where every group fits beside it, and folds under it otherwise.
  for (const [n, basis] of [[12, '97em'], [16, '129em']] as const) {
    for (const [mode, cockpit, more] of [['RTTY', 'rtty-cockpit', []], ['PSK', 'psk-cockpit', ['psk-macros']]] as const) {
      it(`${mode}'s bank of ${n} shares the keys row only where its whole line fits beside the fixed row`, () => {
        const chain = [...shell(cockpit), dock, KEYS_ROW, bankIn(n, ...more)]
        const flex = chainWinner(chain, blockDecl('flex'))
        expect(flex?.value, `\`${flex?.sheet}: ${flex?.selector}\``).toBe(`999 1 ${basis}`)
        expect(chainWinner(chain, blockDecl('min-width'))?.value).toBe('0')
      })
    }
  }

  it('control: the eight-key grid in the keys row is what it always was', () => {
    // The eight-key grid carries `.dock-fkeys`, where the 1080p pass moved the keys' share of the line.
    const eight = [...shell('rtty-cockpit'), dock, KEYS_ROW, new Set(['cw-macros', 'rtty-macros', 'dock-fkeys'])]
    expect(chainWinner(eight, blockDecl('flex'))?.value).toBe('999 1 76em')
    expect(chainWinner(eight, blockDecl('grid-template-columns'))?.value).toBe('repeat(8, minmax(0, 1fr))')
  })

  it('control: the eight-key docks are untouched — CW keeps its auto-fill grid', () => {
    const win = chainWinner([...shell('cw-cockpit'), dock, new Set(['cw-macros'])], blockDecl('grid-template-columns'))
    expect(win?.value).toBe('repeat(auto-fill, minmax(96px, 1fr))')
  })
})

/** A length expression evaluated the way the browser resolves it at an effective window height:
 *  `--vh-eff` (and its 100vh fallback) at `vhEff`, the spacing tokens at their stock sizes, then
 *  max()/min() and the arithmetic. One number per top-level value (a padding shorthand has two). */
const TOKENS: Record<string, number> = { '--space-1': 4, '--space-2': 8, '--space-3': 12, '--gap': 12 }
/** `var(--name, fallback)` for the tier's own custom properties, resolved the way the cascade does for an
 *  element inside `.app`: the winning declaration on `.app` (across both sheets), else the fallback. */
function resolveChromeVars(value: string): string {
  let out = value
  for (;;) {
    const at = out.search(/var\(\s*--chrome-/)
    if (at < 0) return out
    let depth = 0
    let end = at
    for (; end < out.length; end++) {
      if (out[end] === '(') depth++
      else if (out[end] === ')' && --depth === 0) break
    }
    const inner = out.slice(at + 4, end)
    const comma = inner.indexOf(',')
    const name = (comma < 0 ? inner : inner.slice(0, comma)).trim()
    const fallback = comma < 0 ? '' : inner.slice(comma + 1).trim()
    const onApp = classChainWinner([['app']], name)
    out = out.slice(0, at) + (onApp?.value ?? fallback) + out.slice(end + 1)
  }
}
function lengthsAt(value: string, vhEff: number): number[] {
  const subst = resolveChromeVars(value)
    .replace(/var\(\s*--vh-eff\s*,\s*100vh\s*\)/g, `${vhEff}px`)
    .replace(/var\(\s*(--[a-z0-9-]+)\s*\)/g, (_, name: string) => {
      if (!(name in TOKENS)) throw new Error(`unmodelled token ${name} in ${value}`)
      return `${TOKENS[name]}px`
    })
  const values: string[] = []
  let depth = 0
  let cur = ''
  for (const ch of subst) {
    if (ch === '(') depth++
    if (ch === ')') depth--
    if (/\s/.test(ch) && depth === 0) {
      if (cur) values.push(cur)
      cur = ''
    } else cur += ch
  }
  if (cur) values.push(cur)
  return values.map((v) => {
    const js = v.replace(/(\d+(?:\.\d+)?)px/g, '$1').replace(/\bmax\(/g, 'Math.max(').replace(/\bmin\(/g, 'Math.min(')
    if (!/^[\d\s.+\-*/(),Mathmaxin]*$/.test(js)) throw new Error(`not a length expression: ${v}`)
    return Function(`return (${js})`)() as number
  })
}

describe('THE SHORT-WINDOW TIER (1080p pass): the chrome tightens at an effective height of 1100 px and below', () => {
  // Each line: the element as the components build it, the property, its TIGHT value at 1100 and below,
  // its STOCK value above. 1040 is 1080p at 100 % (the taskbar's window), 920 the same screen at 125 %
  // with the auto zoom, 1440 the 4K reference, which must not move.
  const CASES: Array<[name: string, chain: string[][], prop: string, tight: number[], stock: number[]]> = [
    ['the TX dock', [['cockpit-txdock']], 'gap', [4], [8]],
    ['the TX dock', [['cockpit-txdock']], 'padding', [4, 8], [8, 8]],
    ['the TX strip', [['cockpit-txstrip']], 'padding', [1, 10], [3, 10]],
    // The header keeps its rules in styles.css and reads the tier's custom properties from `.app`
    // (cockpit-panes.css), so its winner is styles.css's and the value resolves through `.app`. (The
    // global bar and its second row do not step: they are 44 and 34 px at every height, shell/shell.css.)
    ['the cockpit header', [['app'], ['cockpit-header']], 'gap', [8], [12]],
    ['the header’s mode controls', [['app'], ['cockpit-header'], ['ch-mode-extras']], 'gap', [8], [12]],
  ]
  it.each(CASES)('%s: %s steps from STOCK above 1100 to TIGHT at 1100 and below', (name, chain, prop, tight, stock) => {
    const w = classChainWinner(chain, prop)
    expect(w, `nothing declares ${prop} on ${name}`).not.toBeNull()
    expect(
      w!.sheet === 'cockpit-panes.css' || /var\(--chrome-/.test(w!.value),
      `${name}'s ${prop} is won by ${w!.selector} in ${w!.sheet} (${w!.value}) — neither the tier's rule nor a reader of its property`,
    ).toBe(true)
    for (const vh of [700, 920, 1040, 1100]) expect(lengthsAt(w!.value, vh), `${name} ${prop} at an effective ${vh} px`).toEqual(tight)
    for (const vh of [1101, 1200, 1440, 2160]) expect(lengthsAt(w!.value, vh), `${name} ${prop} at an effective ${vh} px`).toEqual(stock)
  })

  it('the evaluator bites: a stock-only value does not step (control)', () => {
    expect(lengthsAt('var(--space-2)', 900)).toEqual([8])
    expect(lengthsAt('max(var(--space-1), min(var(--space-2), (var(--vh-eff, 100vh) - 1100px) * 100))', 1100.5)).toEqual([8])
    expect(() => lengthsAt('var(--unknown)', 900)).toThrow()
  })
})

describe('THE DIGITAL SCREENS’ GUTTERS: a wrapper that is no box hands the frame, the strip and the dock their tight inputs', () => {
  it('the wrapper is no box, so the frame stays the shell’s own child', () => {
    expect(classWinner('digital-screen', blockDecl('display'))?.value).toBe('contents')
  })

  it('hands the frame an 8 px side inset and a 4 px gap, through the two inputs the frame reads', () => {
    expect(classWinner('digital-screen', blockDecl('--free-board-inset'))?.value).toBe('8px')
    expect(classWinner('digital-screen', blockDecl('--free-board-gap'))?.value).toBe('4px')
    expect(classWinner('board-frame', blockDecl('--board-inset'))?.value, 'control: the frame reads the handed inset').toBe('var(--free-board-inset, 8px)')
  })

  it('hands the strip its TIGHT padding on every window, through the input the strip’s own rule reads', () => {
    const handed = classWinner('digital-screen', blockDecl('--chrome-txstrip-pad'))?.value
    expect(handed).toBe('1px')
    const strip = classChainWinner([['cockpit-txstrip']], 'padding')!.value
    expect(strip.startsWith('var(--chrome-txstrip-pad, '), 'the strip reads it, with its stepped padding as the fallback').toBe(true)
    // The handed value is the strip's own tight step, never a smaller one.
    expect(lengthsAt(strip, 1040)[0]).toBe(1)
  })

  it('the keyboard dock keeps the small padding above and below on every window, after the dock’s stepped rule', () => {
    const w = classChainWinner([['cockpit-txdock', 'kbd-dock']], 'padding-block')
    expect(w?.value).toBe('var(--space-1)')
    expect(w?.sheet).toBe('cockpit-panes.css')
    const order = (cls: string) => RULES.find((r) => r.selector === `.${cls}`)!.order
    expect(order('kbd-dock'), 'later than .cockpit-txdock: equal specificity, so order decides').toBeGreaterThan(order('cockpit-txdock'))
  })

  it('the picture box fills its widget frame and takes nothing from the picture', () => {
    expect(classWinner('digital-pane-box', blockDecl('display'))?.value).toBe('grid')
    expect(classWinner('digital-pane-box', blockDecl('grid-template-rows'))?.value).toBe('minmax(0, 1fr)')
    expect(classWinner('digital-pane-box', blockDecl('padding')), 'no padding of its own').toBeNull()
  })
})

describe('THE COMPACT DOCK (1080p pass): the read-only meters stand in the TX strip, and nothing can wrap a keying row', () => {
  it('the strip’s meters cell has a zero basis, so the strip’s line breaking can never put it on a second line', () => {
    const chain = [['cockpit-txstrip'], ['cockpit-txstrip-meters']]
    expect(classChainWinner(chain, 'flex')?.value).toBe('1 1 0')
    expect(classChainWinner(chain, 'min-width')?.value).toBe('0')
    expect(classChainWinner(chain, 'max-width')?.value, 'its content’s width: the meters’ useful width').toBe('max-content')
    expect(classChainWinner(chain, 'margin-left')?.value, 'right-packed: after the cluster and the TX state').toBe('auto')
    // …in a strip that still wraps as it did (a control: the cluster itself may wrap on a phone).
    expect(classChainWinner([['cockpit-txstrip']], 'flex-wrap')?.value).toBe('wrap')
  })

  it('in the row the contract clips only at its end, the busy cell shrinks first, and VOX never shrinks (it is drawn first)', () => {
    const row = [['phone-cockpit'], ['cockpit-txdock'], ['ph-ptt-row'], ['ph-txcontract', 'dock-status-inrow']]
    const busy = classChainWinner([...row, ['ph-txc-cell', 'ph-txc-busy']], 'min-width')
    expect(busy?.value, 'the busy cell may shrink to nothing before anything is clipped').toBe('0')
    expect(classChainWinner([...row, ['ph-txc-cell', 'ph-txc-busy']], 'overflow')?.value).toBe('hidden')
    // VOX: a whole cell or none, never part of one — nowrap at the flex default minimum (its own text).
    expect(classChainWinner([...row, ['ph-txc-cell', 'ph-txc-warn']], 'white-space')?.value).toBe('nowrap')
    expect(classChainWinner([...row, ['ph-txc-cell', 'ph-txc-warn']], 'min-width'), 'nothing lets VOX shrink').toBeNull()
  })

  it('Phone’s transmit contract in the PTT row takes only the room left: zero basis, clipped, one line', () => {
    const chain = [['phone-cockpit'], ['cockpit-txdock'], ['ph-ptt-row'], ['ph-txcontract', 'dock-status-inrow']]
    expect(classChainWinner(chain, 'flex')?.value).toBe('1 1 0')
    expect(classChainWinner(chain, 'min-width')?.value).toBe('0')
    expect(classChainWinner(chain, 'overflow')?.value).toBe('hidden')
    expect(classChainWinner(chain, 'flex-wrap')?.value, 'the contract is still one line').toBe('nowrap')
    // The row it joins still never shrinks (cockpit-shells.test.ts ROWS holds the same pin in styles.css).
    expect(classChainWinner([['phone-cockpit'], ['cockpit-txdock'], ['ph-ptt-row']], 'flex')?.value).toBe('0 0 auto')
  })

  // THE KEYS' WIDTH, COMPUTED AT EVERY DOCK WIDTH. The keys are one-click senders, and no key may be
  // narrower than the pre-1080p rule (`flex: 999 1 76em; min-width: 0`) made it, at any window. A flex
  // line is modelled from the WINNING declarations: the keys' group and the fixed row share the line when
  // the keys' hypothetical size (basis, floored by min-width) plus the gap plus the row fit, and then grow
  // 999 : 1; otherwise the row folds and the keys take the whole line. Eight tracks, 4 px gaps, 14 px em.
  const KEYS = [['cockpit-txdock'], ['rtty-dock-keys'], ['cw-macros', 'rtty-macros', 'dock-fkeys']]
  const EM = 14
  const lengthPx = (v: string, line: number): number => {
    const em = /^([\d.]+)em$/.exec(v)
    if (em) return Number(em[1]) * EM
    const px = /^([\d.]+)px$/.exec(v)
    if (px) return Number(px[1])
    if (v === '0' || v === 'auto') return 0
    const mn = /^min\(100%,\s*([\d.]+)em\)$/.exec(v)
    if (mn) return Math.min(line, Number(mn[1]) * EM)
    throw new Error(`unmodelled length ${v}`)
  }
  const keyWidth = (flex: string, minWidth: string, line: number, row: number): number => {
    const [grow, , basis] = flex.split(/\s+/)
    const hyp = Math.max(lengthPx(basis, line), lengthPx(minWidth, line))
    const shared = hyp + 8 + row <= line
    const keys = shared ? hyp + ((line - hyp - 8 - row) * Number(grow)) / (Number(grow) + 1) : line
    return (keys - 7 * 4) / 8
  }
  it('every F-key is at least as wide as the pre-1080p rule made it, at every dock width (computed)', () => {
    const flex = classChainWinner(KEYS, 'flex')
    const minW = classChainWinner(KEYS, 'min-width')
    expect(flex, 'the keys have a flex rule (a group without one falls back to 0 1 auto)').not.toBeNull()
    const bad: string[] = []
    // Fixed rows measured in Chrome: 551 px in English, wider in other catalogs and with a contest's plate.
    for (const row of [400, 551, 700, 900])
      for (let line = 600; line <= 3000; line++) {
        const now = keyWidth(flex!.value, minW?.value ?? 'auto', line, row)
        const before = keyWidth('999 1 76em', '0', line, row)
        if (now < before - 0.01) bad.push(`dock ${line} px, row ${row} px: key ${now.toFixed(1)} < ${before.toFixed(1)}`)
      }
    expect(bad.slice(0, 5), `${bad.length} widths where a key got narrower`).toEqual([])
  })

  it('the key-width guard bites: the zero-basis 70em floor tried in the 1080p pass fails it (control)', () => {
    // 1080p at 125 %: a ~1580 px dock with the 551 px English row. The floor shared the line and made each
    // key 120 px of CSS; the basis folds the row there and gives each key the whole line.
    expect(keyWidth('999 1 0', 'min(100%, 70em)', 1580, 551)).toBeLessThan(keyWidth('999 1 76em', '0', 1580, 551))
    expect(keyWidth('999 1 76em', '0', 1580, 551)).toBeCloseTo((1580 - 28) / 8, 6)
    expect(keyWidth('999 1 76em', '0', 1800, 551), 'at 1920 the row shares the line, as it always did').toBeLessThan(200)
  })

  it('the keys group stays the plain row without the class (control: the class is what carries the rule)', () => {
    expect(classChainWinner([['cockpit-txdock'], ['rtty-dock-keys'], ['cw-macros', 'rtty-macros']], 'flex')?.value).toBe('0 0 auto')
    expect(classChainWinner([['cockpit-txdock'], ['rtty-dock-keys']], 'flex-wrap')?.value, 'the fold is a wrap').toBe('wrap')
  })
})

describe('THE ONE-ROW TOP BAR AND HEADER (1080p pass): what the folds show and hide', () => {
  it('the folded mode button is drawn (it beats styles.css’s `.tier-menu-btn { display: none }`), the bare one is not', () => {
    expect(classChainWinner([['topbar'], ['tier-toggle'], ['tier-btn', 'active', 'tier-menu-btn', 'tier-menu-folded']], 'display')?.value).toBe('inline-flex')
    expect(classChainWinner([['topbar'], ['tier-toggle'], ['tier-btn', 'active', 'tier-menu-btn']], 'display')?.value).toBe('none')
  })

  it('the NOW chips in the global bar draw no frame of their own (the bar is the frame)', () => {
    // Whether they are on the bar's line or behind its Now button is the bar's fit level (shell/useBarFit),
    // never their own width: no state or chip decides the bar's height (the topbarnow probe holds it in Chrome).
    const bar = [['shell-bar'], ['shell-now'], ['now-bar', 'now-bar-inbar']]
    expect(classChainWinner(bar, 'padding')?.value).toBe('0')
    expect(classChainWinner(bar, 'background')?.value).toBe('transparent')
    expect(classChainWinner(bar, 'border-bottom')?.value).toBe('0')
    // Control: its own line keeps its frame.
    expect(classChainWinner([['now-bar']], 'border-bottom')?.value).toBe('1px solid var(--border)')
  })

  it('the My station picker adds no width to the bar’s line: it stands over the callsign, out of flow', () => {
    // The bar is one line with little slack at 1366×768. A picker in the line (its old 9.5em beside the
    // callsign) wrapped the bar there. So the callsign block IS the picker: the select covers it.
    const id = [['shell-bar'], ['mycall', 'mycall-picker']]
    expect(classChainWinner(id, 'position')?.value, 'the callsign block is the picker’s containing block').toBe('relative')
    const sel = [...id, ['station-profile-picker']]
    expect(classChainWinner(sel, 'position')?.value, 'out of the bar’s line').toBe('absolute')
    expect(classChainWinner(sel, 'margin-left'), 'no margin in the line').toBeNull()
    expect(classChainWinner(sel, 'height')?.value).toBe('100%')
    // It reaches 10 px past the call, into the bar's own gap (shell/shell.css `--chrome-bar-gap`, held
    // to 10 px in shell/shell-sheet.test.ts), and draws its arrow there, clear of the call.
    expect(classChainWinner(sel, 'width')?.value).toBe('calc(100% + 10px)')
    expect(classChainWinner(sel, 'background-position')?.value).toBe('right 5px center, right 0 center !important')
    expect(classChainWinner(sel, 'max-width')?.value, 'nothing caps it short of the callsign').toBe('none')
    // High Contrast forces a select's text to CanvasText; with its own text drawn, it covers the call.
    expect(classChainWinner(sel, 'forced-color-adjust')?.value).toBe('none')
    expect(classChainWinner(sel, 'color')?.value).toBe('transparent')
    // Control: the callsign block without profiles is the plain block, no containing block of its own.
    expect(classChainWinner([['shell-bar'], ['mycall']], 'position')).toBeNull()
  })

  it('the header’s ⋯ group is not drawn while closed (out of the tab order too), and is a wrapping row while open', () => {
    expect(classChainWinner([['ch-overflow'], ['ch-overflow-panel']], 'display')?.value).toBe('none')
    expect(classChainWinner([['ch-overflow'], ['ch-overflow-panel', 'ch-overflow-open']], 'display')?.value).toBe('flex')
    expect(classChainWinner([['ch-overflow'], ['ch-overflow-panel', 'ch-overflow-open']], 'flex-wrap')?.value).toBe('wrap')
    // Out of flow, so opening it moves no control in the header, the strip or the dock.
    expect(classChainWinner([['ch-overflow'], ['ch-overflow-panel']], 'position')?.value).toBe('absolute')
    expect(classChainWinner([['ch-overflow']], 'position')?.value).toBe('relative')
  })

  it('the header’s ⋯ group opens leftward from its button by default, rightward (and slid back inside) on the start side', () => {
    expect(classChainWinner([['ch-overflow'], ['ch-overflow-panel', 'ch-overflow-open']], 'right')?.value).toBe('0')
    expect(classChainWinner([['ch-overflow'], ['ch-overflow-panel', 'ch-overflow-open']], 'left')).toBeNull()
    const start = [['ch-overflow'], ['ch-overflow-panel', 'ch-overflow-open', 'ch-overflow-start']]
    expect(classChainWinner(start, 'left')?.value).toBe('var(--ch-overflow-offset, 0px)')
    expect(classChainWinner(start, 'right')?.value, 'the base rule’s right: 0 would pin both edges').toBe('auto')
  })

  it('FT8 Roster’s rail gives Band Activity three shares to Rx Frequency’s one by default (a stored share still wins)', () => {
    expect(classChainWinner([['cockpit-decodes-side', 'panel']], 'flex')?.value).toBe('var(--pane-share, 3) 1 0')
    expect(classChainWinner([['cockpit-rxfreq', 'panel']], 'flex')?.value).toBe('var(--pane-share, 1) 1 0')
  })

  it('the CW speed slider is shorter only where the header folds: a placement input the stock rule reads', () => {
    const stock = STYLES_RULES.find((r) => r.selector === ".cw-wpm input[type='range']")
    expect(blockDecl('width')(stock!.body)).toBe('var(--cw-wpm-w, 160px)')
    expect(classChainWinner([['cw-wpm', 'cw-wpm-compact']], '--cw-wpm-w')?.value).toBe('80px')
    expect(classChainWinner([['cw-wpm']], '--cw-wpm-w'), 'nothing sets it on the stock label').toBeNull()
  })
})

describe('THE HEADER’S STATE WORDS: a word the radio brings or takes adds nothing to the header’s line breaking', () => {
  // The header is in flow above the TX strip. A state word with a width of its own that appeared on a full
  // line re-wrapped the header and moved Stop TX 32 px (Phone, 1920x1080, real Chrome). The cell is zero
  // wide to the line breaker: the row gap before it, its margin, its width, padding and border sum to 0.
  const row = [['app'], ['cockpit-header'], ['ch-mode-extras']]
  const cell = [...row, ['ch-statecell']]
  const px = (v: string | undefined, vh: number) => (v == null ? 0 : lengthsAt(v.replace(/\bcalc\(/g, '('), vh)[0])
  it.each([700, 1040, 1100, 1101, 1440])('gap + margin + width + padding + border is 0 at an effective %i px', (vh) => {
    const gap = classChainWinner(row, 'gap')
    expect(gap, 'the header row has a gap').not.toBeNull()
    const margin = classChainWinner(cell, 'margin-inline-start') ?? classChainWinner(cell, 'margin-left')
    expect(margin, 'nothing cancels the row gap in front of the cell').not.toBeNull()
    const width = classChainWinner(cell, 'width')
    expect(width?.value, 'the cell must be zero wide: its width is its contribution to the row').toBe('0')
    for (const p of ['padding', 'padding-left', 'padding-inline-start', 'padding-inline', 'border', 'border-left', 'border-width'])
      expect(classChainWinner(cell, p), `${p} on the cell is width the line breaker sees`).toBeNull()
    expect(px(gap!.value, vh) + px(margin!.value, vh) + px(width!.value, vh)).toBe(0)
  })
  it('it grows into the room left and clips; its words shorten rather than wrap', () => {
    expect(classChainWinner(cell, 'flex')?.value).toBe('1 1 0')
    expect(classChainWinner(cell, 'min-width')?.value).toBe('0')
    expect(classChainWinner(cell, 'overflow')?.value).toBe('hidden')
    const word = [...cell, ['ch-stateword']]
    expect(classChainWinner(word, 'min-width')?.value).toBe('0')
    expect(classChainWinner(word, 'white-space')?.value).toBe('nowrap')
    expect(classChainWinner(word, 'text-overflow')?.value).toBe('ellipsis')
    // Each word carries the gap the cell gave back, so two words do not touch.
    expect(classChainWinner(word, 'margin-inline-start')?.value).toBe(classChainWinner(row, 'gap')?.value)
  })
  it('the evaluator bites: a cell with the row gap left in front of it does not sum to 0 (control)', () => {
    expect(px('var(--chrome-extras-gap, var(--space-3))', 1440) + px('0', 1440)).not.toBe(0)
  })
})

describe('THE TRANSMITTER ALARM CELL: one constant width to the TX strip’s line breaker, whatever it holds', () => {
  // The cell is always drawn; what the breaker sees of it is its row gap + margin + max(basis, min-width) +
  // padding + border. With a zero basis, the margin cancelling the gap and no padding or border, that is
  // exactly `min-width`, an em length its content cannot change: an alarm, a critical lane item or none
  // leaves every line of the strip where it was. (Padding is counted: the CAT words leaked 8 px of it.)
  // Where the floor does not fit beside the TX state the cell stands on a line of its own, so it has ONE
  // HEIGHT whatever it holds: an empty cell's own line was 0 px tall and an alarm grew the strip (Stop TX
  // -26.5 px, Russian at 900x600 175 %). FT's strip has no such cell: its note cell holds the alarms, on a line of
  // fixed cells (components/OperateQsoStrip.sheet.test.tsx computes it).
  const STRIPS: Array<[string, string[][], string[]]> = [['the TX strip', [['cockpit-txstrip']], ['ch-txalarm']]]
  const columnGap = (gap: string) => {
    const parts = gap.trim().split(/\s+(?![^(]*\))/)
    return parts[parts.length - 1]
  }
  const first = (v: string, vh: number) => lengthsAt(v.replace(/\bcalc\(/g, '('), vh)
  /** A value of the cell where its strip sets no alarm variable: every strip but Phone's with bars and no alarm up,
   *  where the readout holds the same floor instead ('beside a readout of what goes out…', below). */
  const unset = (v?: string) => v?.replace(/var\(--txstrip-alarm-(?:grow|floor), ([^)]+)\)/g, '$1')
  it.each(STRIPS)('in %s: gap + margin + padding + border is 0, and the rest is a fixed em floor', (_name, strip, classes) => {
    const cell = [...strip, classes]
    const gap = classChainWinner(strip, 'gap')
    expect(gap, 'the strip has a gap').not.toBeNull()
    expect(unset(classChainWinner(cell, 'flex')?.value)).toBe('1 1 0')
    const margin = classChainWinner(cell, 'margin')
    expect(margin, 'nothing cancels the strip’s gap in front of the cell').not.toBeNull()
    const [, , , left] = first(margin!.value, 1440)
    for (const vh of [700, 1040, 1440]) {
      const g = first(columnGap(gap!.value), vh)[0]
      const [, , , l] = first(margin!.value, vh)
      expect(g + l, `the column gap and the margin at an effective ${vh} px`).toBe(0)
    }
    expect(left).toBeLessThan(0)
    expect(classChainWinner(cell, 'padding')?.value ?? '0').toBe('0')
    expect(classChainWinner(cell, 'border')?.value ?? '0').toBe('0')
    for (const p of ['padding-left', 'padding-inline-start', 'border-left', 'border-width', 'width'])
      expect(classChainWinner(cell, p), `${p} on the cell is width the breaker sees`).toBeNull()
    expect(unset(classChainWinner(cell, 'min-width')?.value), 'the floor: a length no content changes').toMatch(/^\d+(\.\d+)?em$/)
    const floorEm = parseFloat(unset(classChainWinner(cell, 'min-width')!.value)!)
    expect(floorEm).toBeGreaterThan(0)
    const height = classChainWinner(cell, 'height')
    expect(height, 'one height, empty or full: its own line is never 0 px tall').not.toBeNull()
    // Its one height is exactly its content line: line-height-1 words (and "+N") plus the words' padding and
    // border, top and bottom. So the cell is never taller than what it holds, beside the buttons it is
    // shorter than they are, and alone on a line that line is the same height alarm or none.
    expect(height!.value).toBe('calc(1em + 4px)')
    for (const part of ['ch-txalarm-text', 'ch-txalarm-queue'])
      expect(classChainWinner([...cell, [part]], 'line-height')?.value, `${part} is line-height 1`).toBe('1')
    const pad = classChainWinner([...cell, ['ch-txalarm-text']], 'padding')!.value.split(/\s+/)[0]
    const border = classChainWinner([...cell, ['ch-txalarm-text']], 'border')!.value.match(/(\d+)px/)![1]
    expect(2 * parseFloat(pad) + 2 * parseFloat(border), 'the words\u2019 padding and border, top and bottom').toBe(4)
    expect(classChainWinner(cell, 'overflow')?.value).toBe('hidden')
  })
  it('within the floor the words shorten; the count and the ✕ never do', () => {
    const cell = [['cockpit-txstrip'], ['ch-txalarm']]
    expect(classChainWinner([...cell, ['ch-txalarm-text']], 'min-width')?.value).toBe('0')
    expect(classChainWinner([...cell, ['ch-txalarm-text']], 'text-overflow')?.value).toBe('ellipsis')
    expect(classChainWinner([...cell, ['ch-txalarm-text']], 'white-space')?.value).toBe('nowrap')
    expect(classChainWinner([...cell, ['ch-txalarm-queue']], 'flex')?.value).toBe('none')
    expect(classChainWinner([...cell, ['ch-txalarm-dismiss']], 'flex')?.value).toBe('none')
  })
  it('the top bar’s lane has no floor now: the bar never takes a line for it', () => {
    expect(classChainWinner([['topbar'], ['status-lane']], 'min-width')?.value).toBe('0')
    expect(classChainWinner([['topbar'], ['status-lane']], 'width')?.value).toBe('0')
  })
  it('beside a meters cell the meters stop at their useful width and the alarm takes the rest', () => {
    // Both cells grow by 1 from a zero basis, so the line breaker still sees constants. The meters' growth stops
    // at their content's own width (`max-content`), and each meter column of the strip's grid stops at the
    // width Operate's fixed cell gives one of its two columns (`.cq-telemetry`). So two columns are Operate's
    // cell, and COMP's controls or a temperature that add a column add a column's width, a constant per rig
    // that no reading changes. What is left past the meters goes to the alarm. A 30em ceiling gave two columns
    // of bars 9em more than that, taken from the alarm's words (RTTY, PSK and JTTY, 1366x768 100 %: 400 px of
    // words); an alarm that grew by nothing left 22 px of them at 1920x1080.
    const meters = [['cockpit-txstrip'], ['cockpit-txstrip-meters']]
    const cell = [['cockpit-txstrip'], ['ch-txalarm']]
    expect(classChainWinner(meters, 'flex')?.value).toBe('1 1 0')
    expect(unset(classChainWinner(cell, 'flex')?.value), 'the alarm grows into what the meters leave').toBe('1 1 0')
    expect(classChainWinner(meters, 'max-width')?.value, 'the meters stop at their content').toBe('max-content')
    const operate = classChainWinner([['cq-telemetry']], 'width')?.value
    expect(operate, 'Operate’s cell has its fixed width').toMatch(/^\d+(\.\d+)?em$/)
    // The strip's meter grid, as TxMeters draws it (`strip`): its column cap is structure, so it is
    // cockpit-panes.css's, on the one fenced class, and wins there over anything styles.css says.
    const grid = [['cockpit-txstrip-meters'], ['ph-txmeters', 'inline', 'strip', 'cockpit-txstrip-meters-grid']]
    const gap = classChainWinner(grid, 'gap')?.value.trim().split(/\s+/).pop()
    const cols = classChainWinner(grid, 'grid-auto-columns')
    expect(cols?.value, 'each column stops at half of Operate’s cell, less the gap between them')
      .toBe(`minmax(var(--txstrip-meters-col-floor, 0), calc((${operate} - ${gap}) / 2))`)
    expect(cols?.sheet, 'the column cap is cockpit-panes.css’s; a styles.css rule on the meters would outrank it').toBe('cockpit-panes.css')
    // Its floor: none beside bars, which shrink with their column. Beside the needle faces (#613), whose column
    // gives way to what the cell has, COMP's and the temperatures' columns keep their content's width, so COMP's
    // level bar, PROC and bandwidth chip are never pushed past the strip's end by a zero track.
    expect(classChainWinner([['cockpit-txstrip-meters'], ['ph-txmeters', 'inline', 'strip', 'cockpit-txstrip-meters-grid']], '--txstrip-meters-col-floor'), 'no floor beside bars').toBeNull()
    expect(classChainWinner([['cockpit-txstrip-meters', 'cockpit-txstrip-meters-needle']], '--txstrip-meters-col-floor')?.value, 'beside the faces').toBe('min-content')
    // …and the needle cell grows by 3 from the same zero basis, so the faces get the room they draw in (at an equal
    // share they were 29 px each at 1366x768 in Phone's frame strip, narrower than their readings) and the line
    // breaker still sees a zero-wide cell.
    const needleCell = [['cockpit-txstrip'], ['cockpit-txstrip-meters', 'cockpit-txstrip-meters-needle']]
    expect(classChainWinner(needleCell, 'flex-grow')?.value).toBe('3')
    expect(classChainWinner(needleCell, 'flex')?.value, 'the zero basis stands').toBe('1 1 0')
    expect(classChainWinner(needleCell, 'flex-basis'), 'no basis of its own').toBeNull()
    expect(classChainWinner(needleCell, 'min-width')?.value, 'no floor for the line breaker to see').toBe('0')
  })

  it('beside a readout of what goes out the line gives way whole: nothing scrolls, SWR’s column has its floor, and an alarm has its third', () => {
    // Phone's frame strip with bars. What leaves it, and in what order, is measured (CockpitTxStrip `ReadingsLine`); what the
    // sheet alone must hold is here. radioScreen.fit.test.ts holds the rule for each thing that leaves.
    const share = [['cockpit-txstrip'], ['cockpit-txstrip-share']]
    const alarmed = [['cockpit-txstrip'], ['cockpit-txstrip-share', 'cockpit-txstrip-share-alarm']]
    const meters = [...share, ['cockpit-txstrip-meters', 'cockpit-txstrip-meters-words']]
    const read = [...share, ['cockpit-txstrip-readout', 'cockpit-txstrip-readout-words']]
    const alarm = [['cockpit-txstrip'], ['ch-txalarm']]
    // SWR over ALC was scrolled off the strip and stayed off through the next over: no box round the meters scrolls.
    for (const c of [share, alarmed]) expect(classChainWinner(c, 'overflow-x')?.value).toBe('clip')
    for (const p of ['overflow', 'overflow-x', 'container', 'container-type']) expect(classChainWinner(meters, p), `${p} on the meters`).toBeNull()
    expect(classChainWinner(meters, '--txstrip-meters-col-floor')?.value, 'no column under its words').toBe('min-content')
    expect(classChainWinner(meters, 'white-space')?.value, 'a reading is one line, so it never makes the strip taller').toBe('nowrap')
    // Without a level the bars give way first and then the readout, which is cut at its end; the meters keep their columns.
    const shrink = (c: string[][]) => Number(classChainWinner(c, 'flex')?.value.split(' ')[1])
    expect(shrink(meters)).toBeGreaterThan(100 * shrink(read))
    expect(classChainWinner(meters, 'min-width')?.value).toBe('auto')
    expect(classChainWinner(read, 'min-width')?.value).toBe('0')
    // An alarm's cell and the box grow one to two from nothing, so the words have a third of the free room at every Text size.
    expect(classChainWinner(alarm, 'flex')?.value).toBe('var(--txstrip-alarm-grow, 1) 1 0')
    for (const c of [share, alarmed]) expect(classChainWinner(c, 'flex')?.value).toBe('2 1 0')
    // Whichever of the two is idle has no floor beside the other's, so the breaker sees one width, alarm or none: the first
    // column of meters and the alarm cell's 4.5em.
    expect(classChainWinner(alarm, 'min-width')?.value).toBe('var(--txstrip-alarm-floor, 4.5em)')
    expect(classChainWinner(alarm, 'font-size')?.value).toBe('var(--fs-label)')
    expect(classChainWinner(share, 'min-width')?.value).toBe('calc(var(--txstrip-lead) + 4.5 * var(--fs-label))')
    expect(classChainWinner(alarmed, 'min-width')?.value).toBe('var(--txstrip-lead)')
    expect(classChainWinner(alarmed, '--txstrip-lead')?.value).toBe('5.8em')
  })

  it('the TX-state caption is one width through the TX cycle, in the sheet’s units (#613)', () => {
    // "▼ Receiving" and "▲ TRANSMITTING" were 106 and 146 px: every key and unkey handed the difference to the
    // zero-basis cells beside it, so the needle faces changed size on every over (416 → 392 px at 1600x900).
    // A floor in em, the caption's own text size, wide enough for the longest of its over words in all nine
    // catalogues (Italian's "▲ IN TRASMISSIONE", 13.2em measured in Chrome), border and padding included.
    const cap = [['cockpit-txstrip'], ['cq-statecap', 'rx', 'cockpit-txstrip-state']]
    // From md up (the token is set to 0 on xs and sm in styles.css: TxNeedles.cascade.test.tsx resolves it per tier).
    const floor = /^var\(--txstrip-state-floor, (\d+(?:\.\d+)?)em\)$/.exec(classChainWinner(cap, 'min-width')?.value ?? '')
    expect(floor, 'a floor in em, behind its tier token').not.toBeNull()
    expect(parseFloat(floor![1])).toBeGreaterThanOrEqual(13.5)
    expect(classChainWinner(cap, 'box-sizing')?.value).toBe('border-box')
    expect(classChainWinner(cap, 'text-align')?.value).toBe('center')
    // …never a fixed width: a word wider than the floor on some platform's font grows the box rather than cut.
    expect(classChainWinner(cap, 'width')).toBeNull()
    expect(classChainWinner(cap, 'max-width')).toBeNull()
    expect(STYLES_RULES.concat(RULES).filter((r) => /\bch-txalarm-yield\b/.test(r.selector)).map((r) => r.selector), 'no rule stops the alarm growing').toEqual([])
  })
})

describe('THE AMPLIFIER’S OPERATE / STANDBY WORD: one width in every state', () => {
  // AmpStrip rides in the cockpit header, above Stop TX; a word of its own width re-wrapped the header
  // when the amplifier went to standby (CW 1024x768, Stop TX moved 26.6 px). The three words share one
  // grid cell, so the button is the widest one's width, and only the current one is seen.
  it('the three words stack in one cell, and the others are hidden, not removed', () => {
    expect(classChainWinner([['amp-op-face']], 'display')?.value).toBe('inline-grid')
    expect(classChainWinner([['amp-op-face'], ['amp-op-word']], 'grid-area')?.value).toBe('1 / 1')
    expect(classChainWinner([['amp-op-face'], ['amp-op-word', 'amp-op-word-off']], 'visibility')?.value).toBe('hidden')
    expect(classChainWinner([['amp-op-face'], ['amp-op-word', 'amp-op-word-off']], 'display'), 'display:none would take its width away').toBeNull()
  })
})

describe('THE LANE OFF THE OPERATING SCREENS keeps a critical item’s flag', () => {
  // No TX strip there, so no alarm cell: the lane is the only place a critical item shows (StatusLane
  // `keepCritical`). Its flag floor must win over the bar's zero floor; on the operating screens it is absent.
  it('`.status-lane-keep` wins the lane’s min-width with the flag’s floor', () => {
    const keep = classChainWinner([['app'], ['shell-bar'], ['status-lane', 'status-lane-keep']], 'min-width')
    expect(keep?.sheet).toBe('cockpit-panes.css')
    // The bar's gap (which the lane's margin cancels: the bar's own `--chrome-bar-gap`, 10 px in the global
    // bar, the lane's 18 px fallback outside one), the 13 px icon, the chip's 2 x 8 px padding and 2 px border.
    expect(keep!.value).toContain('var(--chrome-bar-gap, 18px)')
    for (const vh of [900, 1440]) expect(lengthsAt(keep!.value.replace(/\bcalc\(/g, '('), vh)).toEqual([18 + 13 + 16 + 2])
    expect(classChainWinner([['shell-bar'], ['status-lane']], 'min-width')?.value, 'control: no floor without it').toBe('0')
  })
})

describe('THE STATUS LANE: zero wide to the bar’s line breaker, and nothing grows when a message comes', () => {
  // It stands right after the brand group, in front of the group with the bar's auto margin, and takes that
  // margin's room. Inside the TX/RX group, which grew while a message was up (`.txrx:has(> .status-lane)`),
  // the margin went to 0 and the bar's own Stop TX slid left 937 → 450 px at 1920x1080 on the Logbook.
  const lane = [['app'], ['shell-bar'], ['status-lane']]
  const px = (v: string, vh: number) => lengthsAt(v.replace(/\bcalc\(/g, '('), vh)
  // The bar's gap is ONE custom property (`--chrome-bar-gap`), which the bar spaces its children by and the
  // lane cancels: the two cannot drift apart. Here it is the lane's own fallback (18 px, a lane outside any
  // bar); the global bar's value and its tight fit level are held in shell/shell-sheet.test.ts.
  it.each([700, 1040, 1100, 1101, 1440])('the bar’s gap + the lane’s margin + width + padding + border is 0 at an effective %i px', (vh) => {
    const gap = { value: 'var(--chrome-bar-gap, 18px)' }
    const margin = classChainWinner(lane, 'margin')
    expect(margin?.value, 'the lane cancels the very property the bar spaces by').toContain('var(--chrome-bar-gap, 18px)')
    expect(margin, 'nothing cancels the bar’s gap in front of the lane').not.toBeNull()
    expect(classChainWinner(lane, 'width')?.value).toBe('0')
    expect(classChainWinner(lane, 'flex')?.value).toBe('1 1 0')
    expect(classChainWinner(lane, 'padding')?.value ?? '0').toBe('0')
    expect(classChainWinner(lane, 'border')?.value ?? '0').toBe('0')
    const g = px(gap!.value, vh)[0]
    const [, , , left] = px(margin!.value, vh)
    expect(g + left).toBe(0)
    // …and the gap it gives back inside it: the bar's gap less the lane's own (the first chip's distance).
    const giveBack = classChainWinner([...lane, ['status-lane-gap']], 'width')
    const inner = classChainWinner(lane, 'gap')
    expect(px(giveBack!.value, vh)[0] + px(inner!.value, vh)[0]).toBe(g)
  })
  it('no rule grows the TX/RX group, or any group, while a lane is up', () => {
    const growers = [...STYLES_RULES, ...RULES].filter((r) => /:has\([^)]*status-lane/.test(r.selector))
    expect(growers.map((r) => r.selector), 'a group that grows with the lane gives it the bar’s auto margin, and Stop TX moves').toEqual([])
  })
})

describe('THE TOP BAR’S OPERATOR CHIP: a small floor to the bar’s line breaker, first to the free room, the call before “OP”', () => {
  // In the Help group at its text width, "Set operator" wrapped the Tx-cycle group in French and Russian at the floor when
  // contest mode came on, and FT's Stop TX moved down a row. The geometry is real Chrome's (stopvisible's operator-chip guard).
  const chip = [['app'], ['topbar'], ['theme-chip', 'op-chip', 'topbar-opchip']]
  it('a zero basis and a 6.5em floor, never its text width, so the bar decides its lines without its words', () => {
    const flex = classChainWinner(chip, 'flex')
    expect(flex?.sheet).toBe('cockpit-panes.css')
    const [grow, shrink, basis] = flex!.value.split(/\s+/)
    expect(basis).toBe('0')
    expect(shrink).toBe('1')
    expect(classChainWinner(chip, 'min-width')?.value).toBe('6.5em')
    // …and it takes the free room before the lane does, so its text is whole wherever the line has the room.
    const lane = classChainWinner([['app'], ['topbar'], ['status-lane']], 'flex')!.value.split(/\s+/)[0]
    expect(Number(grow), 'it grows ahead of the lane').toBeGreaterThan(100 * Number(lane))
  })
  it('it stops at its own text; inside it “OP” gives way before the call, and the words end in an ellipsis', () => {
    expect(classChainWinner(chip, 'max-width')?.value).toBe('max-content')
    expect(classChainWinner(chip, 'overflow')?.value).toBe('hidden')
    expect(classChainWinner(chip, 'white-space')?.value).toBe('nowrap')
    expect(classChainWinner(chip, 'display')?.value).toBe('inline-flex')
    const shrinkOf = (cls: string) => Number(classChainWinner([...chip, [cls]], 'flex')!.value.split(/\s+/)[1])
    expect(shrinkOf('topbar-opchip-tag'), '“OP” shrinks first').toBeGreaterThan(100 * shrinkOf('topbar-opchip-text'))
    for (const part of ['topbar-opchip-tag', 'topbar-opchip-text']) {
      expect(classChainWinner([...chip, [part]], 'min-width')?.value, part).toBe('0')
      expect(classChainWinner([...chip, [part]], 'overflow')?.value, part).toBe('hidden')
    }
    expect(classChainWinner([...chip, ['topbar-opchip-text']], 'text-overflow')?.value).toBe('ellipsis')
  })
  it('control: without the class nothing here takes it out of the line', () => {
    expect(classChainWinner([['app'], ['topbar'], ['theme-chip', 'op-chip']], 'flex')).toBeNull()
  })
})

describe('NOTHING PARKED COVERS STOP TX: the bottom surface squeezes into the room the strip leaves, and FT’s strip parks its first line', () => {
  // Computed across both sheets for elements modelled with the classes and attributes the components give them
  // (chainWinner), never a presence match. The geometry itself is real Chrome's: scripts/browser-probe --desktop
  // stopvisible.
  const v = (chain: string[][], prop: string) => chainWinner(chain.map((c) => new Set(c)), blockDecl(prop))
  const SPLITTER_Z = Number(blockDecl('z-index')(STYLES_RULES.find((r) => r.selector === '.pane-splitter')!.body))
  const STRIP_Z = Number(v([['layout', 'single', 'rtty-cockpit'], ['cockpit-txstrip']], 'z-index')?.value)
  const RTTY = ['layout', 'single', 'rtty-cockpit']
  const keep = (...attrs: string[]) => [RTTY, ['cockpit-txdock', "[data-fold='on']"], ['cw-send', 'cockpit-txdock-keep', "[data-fold='on']", ...attrs]]
  const SSTV = ['layout', 'single', 'sstv-view']

  it('a squeezed keep row is capped at the room the strip writes and scrolls inside, still parked', () => {
    const sq = keep("[data-squeeze='on']")
    expect(v(sq, 'max-height')?.value, 'a squeezed keep row still grows over Stop TX').toBe('var(--cockpit-txdock-room)')
    expect(v(sq, 'overflow-y')?.value, 'what the cap leaves out could not be scrolled back').toBe('auto')
    expect(v(sq, 'position')?.value, 'squeezing unparked the row').toBe('sticky')
    expect(v(sq, 'bottom')?.value).toBe('0')
    // Not squeezed, the folded keep row is uncapped and does not scroll (JTTY's refusal stands out of it, on its top edge).
    expect(v(keep(), 'max-height'), 'the cap applies to a keep row with room').toBeNull()
    expect(v(keep(), 'overflow-y')).toBeNull()
  })

  it('SSTV’s bar is the dock’s kind: parked at the bottom, opaque, at the strip’s level, and squeezed the same way', () => {
    const bar = [SSTV, ['sstv-tx-bar']]
    expect(v(bar, 'position')?.value, 'Stop scrolls away with the bar').toBe('sticky')
    expect(v(bar, 'bottom')?.value).toBe('0')
    expect(v(bar, 'flex')?.value, 'a grower or a shrink victim').toBe('0 0 auto')
    expect(v(bar, 'background')?.value, 'the panes show through the parked bar').toBe('var(--bg-elev)')
    // At the strip's level and after the header in the shell: at equal z the later box wins, so Send and Stop are never
    // under the dial. Above the region's dividers.
    expect(Number(v(bar, 'z-index')?.value)).toBe(STRIP_Z)
    expect(Number(v(bar, 'z-index')?.value)).toBeGreaterThan(SPLITTER_Z)
    expect(v(bar, 'max-height'), 'a bar with room is capped').toBeNull()
    const sq = [SSTV, ['sstv-tx-bar', "[data-squeeze='on']"]]
    expect(v(sq, 'max-height')?.value, 'the dropped-picture sentence grows the bar over Stop TX').toBe('var(--cockpit-txdock-room)')
    expect(v(sq, 'overflow-y')?.value).toBe('auto')
    expect(v(sq, 'position')?.value).toBe('sticky')
  })

  it('FT’s body has no box, so its strip is a flex item of the shell and its sticky edge is the shell’s', () => {
    const FT = [['app'], ['shell'], ['layout', 'single', 'operate-cockpit']]
    expect(v([...FT, ['cockpit-body', 'cockpit-flat']], 'display')?.value, 'in a box of its own the strip cannot leave it').toBe('contents')
    // The shell is the scroller the strip parks in.
    expect(v(FT, 'overflow-y')?.value).toBe('auto')
  })

  it('FT’s strip parks at the foot with only its first line in the window, above the dividers, and never at the top', () => {
    const strip = [['app'], ['shell'], ['layout', 'single', 'operate-cockpit'], ['cockpit-body', 'cockpit-flat'], ['cockpit-qso', 'cockpit-ftstrip', 'panel']]
    expect(v(strip, 'position')?.value, 'Stop TX scrolls below the window as FT opens').toBe('sticky')
    // Two inputs only a board frame sets (features/boards/useDockPark, `.board-frame`): the dock's height in the offset and
    // the strip's level over that dock. HERE, in the cockpit, neither is set, so each reads its fallback: the offset is
    // `0px − rest`, which is what `-1 × rest` was, and the level is the strip's own.
    const unset = (value: string | undefined) => (value ?? '').replace(/var\(--board-[a-z-]+, ([^()]+)\)/g, '$1')
    expect(v(strip, 'bottom')?.value).toBe('calc(var(--board-dock-h, 0px) - var(--cockpit-ftstrip-rest, 0px))')
    expect(unset(v(strip, 'bottom')?.value), 'parked whole, a strip taller than the scrollport puts Stop TX above the window').toBe('calc(0px - var(--cockpit-ftstrip-rest, 0px))')
    for (const name of ['--board-dock-h', '--board-ftstrip-z', '--board-dock-clear']) {
      const setters = [...RULES, ...STYLES_RULES].filter((r) => new RegExp(`(^|[;\\s])${name}\\s*:`).test(r.body)).map((r) => r.selector)
      expect(setters.filter((sel) => sel !== '.board-frame'), `${name} is set outside a board frame: today’s FT would park somewhere else`).toEqual([])
    }
    // Parked at the top, a strip of 300–400 px would cover every pane under it at every scroll position.
    expect(v(strip, 'top'), 'FT’s strip parks at the top').toBeNull()
    expect(Number(unset(v(strip, 'z-index')?.value))).toBe(STRIP_Z)
    expect(Number(unset(v(strip, 'z-index')?.value))).toBeGreaterThan(SPLITTER_Z)
    expect(v(strip, 'background')?.value, 'what scrolls under the parked strip shows through it').toBe('var(--panel)')
    // What parks is cleared by a focus: the shell's scroll padding reads the parked line's height (OperateQsoStrip writes
    // it), as it reads a folded keep row's on the other screens, so Tab never stops on a control behind the parked line.
    const pad = v([['app'], ['shell'], ['layout', 'single', 'operate-cockpit']], 'scroll-padding-bottom')?.value
    expect(pad, 'Tab stops on controls behind FT’s parked line').toContain('var(--cockpit-ftstrip-park-h')
    expect(pad, 'the keyboard docks’ parked keep row is no longer cleared').toContain('var(--cockpit-txdock-keep-h')
    // Keyed, the strip's wash is an animation of opaque colours over the same box; nothing unparks it.
    expect(v([...strip.slice(0, -1), ['cockpit-qso', 'cockpit-ftstrip', 'panel', 'tx']], 'position')?.value).toBe('sticky')
  })
})

describe('Settings ▸ Uploads and lookups ▸ Confirmations: the LoTW Sync buttons stay inside their column (#532)', () => {
  // The two buttons ("Download confirmations", "Download everything again") shared a flex row that
  // could not wrap, each at its full text width. In a column narrower than the pair the row ran out
  // of its grid track and over the Station Location field beside it — width-driven, worse in a
  // longer language. The row now wraps, and a button may shrink (its text wrapping) rather than
  // stand wider than the column, so neither line can leave the track at any width.
  const VIEWPORTS = ['xs', 'sm', 'md', 'lg', 'xl', 'xxl', 'xxxl'] as const
  const at = (vp: string) => [
    new Set([`[data-viewport='${vp}']`]),
    new Set(['settings-grid']),
    new Set(['settings-field']),
    new Set(['settings-input-row', 'settings-input-row--wrap']),
  ]
  for (const vp of VIEWPORTS) {
    it(`at ${vp} the row wraps and a button can shrink to the column`, () => {
      const row = at(vp)
      const display = chainWinner(row, blockDecl('display'))
      expect(display?.value, `\`${display?.sheet}: ${display?.selector}\``).toBe('flex')
      const wrap = chainWinner(row, blockDecl('flex-wrap'))
      expect(wrap?.value, `\`${wrap?.sheet}: ${wrap?.selector}\` decides whether the buttons wrap`).toBe('wrap')
      const button = [...row, new Set(['settings-refresh'])]
      const flex = chainWinner(button, blockDecl('flex'))
      expect(flex?.value, `\`${flex?.sheet}: ${flex?.selector}\` — a button that cannot shrink stands wider than a narrow column`).toBe('0 1 auto')
      const max = chainWinner(button, blockDecl('max-width'))
      expect(max?.value, `\`${max?.sheet}: ${max?.selector}\``).toBe('100%')
      const ws = chainWinner(button, blockDecl('white-space'))
      expect(ws?.value ?? 'normal', `\`${ws?.sheet}: ${ws?.selector}\` — a label that cannot wrap cannot shrink`).not.toBe('nowrap')
    })
  }

  it('control: every other input row keeps its one-line layout, and its buttons their width', () => {
    const row = [new Set(['settings-grid']), new Set(['settings-field']), new Set(['settings-input-row'])]
    expect(chainWinner(row, blockDecl('flex-wrap'))).toBeNull()
    expect(chainWinner([...row, new Set(['settings-refresh'])], blockDecl('flex'))?.value).toBe('0 0 auto')
  })
})

describe('THE BAND GRID HOLDS ITS STOCK HEIGHT: more bands than the stock twelve scroll inside it', () => {
  // Computed across both sheets for the grid as BandButtons draws it (`data-capped` past twelve bands). The geometry
  // is real Chrome's: scripts/browser-probe --desktop radioframe, check (n) with bands added.
  const v = (attrs: string[], prop: string) => chainWinner([new Set(['radio-arranged']), new Set(['rw-bands', ...attrs])], blockDecl(prop))

  it('a capped grid is held to the stock rows and scrolls down inside, never sideways', () => {
    const sq = ["[data-capped='on']"]
    expect(v(sq, 'max-height')?.value, 'a grid of more bands grows the head and the frame scrolls').toBe('calc(var(--rw-bands-rows, 3) * (28px + 0.3em) - 0.3em)')
    expect(v(sq, 'overflow-y')?.value, 'what the cap leaves out could not be scrolled to').toBe('auto')
    // overflow-y: auto alone computes overflow-x to auto: at Text size Larger a face a pixel past the last column drew
    // a horizontal scrollbar a quarter of the grid's height.
    expect(v(sq, 'overflow-x')?.value, 'the grid grows a horizontal scrollbar inside its stock height').toBe('hidden')
  })

  it('the stock grid is untouched: no cap, no scroller', () => {
    for (const prop of ['max-height', 'overflow-x', 'overflow-y']) expect(v([], prop), prop).toBeNull()
  })

  it('the capped grid is not a parked transmit surface: it never wears `data-squeeze`', () => {
    // `[data-squeeze='on']` is how a probe finds the TX surface parked over Stop TX; the band grid matching it read
    // as that surface.
    const names = [...readFileSync(fileURLToPath(new URL('./features/widgets/radio/BandButtons.tsx', import.meta.url)), 'utf8').matchAll(/data-squeeze=/g)]
    expect(names).toHaveLength(0)
    expect(v(["[data-squeeze='on']"], 'max-height')).toBeNull()
  })

  it('the rows the cap counts are the stock twelve’s at each column count', () => {
    // The column counts live with the widget (radio.css, four across) and the Strip's row (radioScreen.css, six
    // across, which writes the rows beside them); the cap's default is the four-across count.
    const cols = (sheet: string, sel: string) => {
      const body = sheet.slice(sheet.indexOf(`${sel} {`)).split('}')[0]
      return Number(/grid-template-columns:\s*repeat\((\d+),/.exec(body)?.[1])
    }
    const radio = read('features/widgets/radio/radio.css')
    const screen = read('components/radioScreen.css')
    const strip = ".radio-arranged[data-arranged='strip'] .rw-bands"
    expect(Math.ceil(CHIP_BANDS.length / cols(radio, '.rw-bands'))).toBe(3)
    const stripBody = screen.slice(screen.indexOf(`${strip} {`)).split('}')[0]
    expect(Number(/--rw-bands-rows:\s*(\d+)/.exec(stripBody)?.[1])).toBe(Math.ceil(CHIP_BANDS.length / cols(screen, strip)))
  })
})

describe('THE GUIDED BOARD: the contact card and Calling you never change height', () => {
  // A list that moved down when a contact started would put another station under the pointer between two clicks,
  // and a click on the Guided board transmits. So the card and the slot are one fixed height in every state: a
  // `height` in em, never a floor that content could push past, clipped, and the two level with each other.
  const GUIDED = parseRules(read('features/widgets/ft/guided/guided.css').replace(/\/\*[\s\S]*?\*\//g, ''))
  const sizeProps = ['height', 'min-height', 'max-height', 'flex', 'flex-basis', 'block-size']
  const declares = (body: string, prop: string) => body.split(';').some((d) => new RegExp(`^\\s*${prop}\\s*:`).test(d))
  const orderOf = (sel: string) => RULES.find((r) => r.selector === sel)?.order ?? -1

  it.each(['gd-contact', 'gd-callers'])('.%s: a fixed height in em, clipped, and no floor or ceiling of its own', (cls) => {
    const h = classWinner(cls, blockDecl('height'))
    expect(h?.sheet, `.${cls} has no height in cockpit-panes.css`).toBe('cockpit-panes.css')
    expect(h!.value).toMatch(/^\d+(\.\d+)?em$/)
    expect(classWinner(cls, blockDecl('overflow'))?.value).toBe('hidden')
    expect(classWinner(cls, blockDecl('min-height'))).toBeNull()
    expect(classWinner(cls, blockDecl('max-height'))).toBeNull()
  })

  it('the card and Calling you are the same height, so the two lists under them start level', () => {
    expect(classWinner('gd-contact', blockDecl('height'))!.value).toBe(classWinner('gd-callers', blockDecl('height'))!.value)
  })

  it('each phone-size height comes after its base, so it wins by order alone, and is a length too', () => {
    for (const cls of ['gd-contact', 'gd-callers', 'gd-row', 'gd-call-btn']) {
      expect(orderOf(`.${cls}-narrow`), cls).toBeGreaterThan(orderOf(`.${cls}`))
    }
    expect(classWinner('gd-contact-narrow', blockDecl('height'))!.value).toMatch(/^\d+(\.\d+)?em$/)
    expect(classWinner('gd-callers-narrow', blockDecl('height'))!.value).toMatch(/^\d+(\.\d+)?em$/)
  })

  it('the widgets’ own sheet sizes neither box: no height, floor, ceiling or flex on the card, the slot or their states', () => {
    const hits = GUIDED.filter((r) => /\.gd-(contact|callers)(-narrow|-idle)?(?![a-z-])/.test(r.selector.split(' ').pop()!) && sizeProps.some((p) => declares(r.body, p)))
    expect(hits.map((r) => r.selector)).toEqual([])
  })

  it('not in a contact the card is one line: a fixed height in em of its own, after both card heights so it wins by order at every width class, and well under the full card', () => {
    const idle = classWinner('gd-contact-idle', blockDecl('height'))
    expect(idle?.sheet, '.gd-contact-idle has no height in cockpit-panes.css').toBe('cockpit-panes.css')
    expect(idle!.value).toMatch(/^\d+(\.\d+)?em$/)
    expect(orderOf('.gd-contact-idle')).toBeGreaterThan(orderOf('.gd-contact'))
    expect(orderOf('.gd-contact-idle')).toBeGreaterThan(orderOf('.gd-contact-narrow'))
    // One line: at most three em (a line of the card's text and its padding), and less than half the full card.
    const em = (v: string) => parseFloat(v)
    expect(em(idle!.value)).toBeLessThanOrEqual(3)
    expect(em(idle!.value)).toBeLessThan(em(classWinner('gd-contact', blockDecl('height'))!.value) / 2)
    expect(classWinner('gd-contact-idle', blockDecl('min-height'))).toBeNull()
  })

  it('a phone-size Call button is a 44 px target and a row is two lines tall', () => {
    expect(classWinner('gd-call-btn-narrow', blockDecl('height'))!.value).toBe('max(var(--touch), 44px)')
    expect(classWinner('gd-call-btn-narrow', blockDecl('min-width'))!.value).toBe('84px')
    expect(classWinner('gd-row-narrow', blockDecl('height'))!.value).toBe('56px')
  })
})
