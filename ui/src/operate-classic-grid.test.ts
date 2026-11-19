import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { CLASSIC_FLOOR, CLASSIC_FR, CLASSIC_VARS, ROSTER_FLOOR, ROSTER_FR, ROSTER_VARS } from './features/operateColumns'

// Guards the DECODE-FIRST Classic rebuild (2026-08, field feedback from an advanced DX
// operator): the Classic lower region is a THREE-column grid — Band Activity | the
// promoted Rx-Frequency column (decode pane + Tx1–Tx6 machine) | the Stations roster —
// and the merged operating strip replaces the old .cockpit-status row + the permanent
// TX-meters row.
//
// Like cockpit-shells.test.ts, this file COMPUTES cascade winners (specificity + source
// order over the parsed sheet) rather than grepping for rule presence — dead fixes pass
// a presence grep, which is how two dead fixes shipped pre-overhaul. Unlike that file it
// must evaluate attribute compounds ([data-cols='two'], [data-viewport='sm']), so it
// carries its own small matcher.

const css = readFileSync(fileURLToPath(new URL('./styles.css', import.meta.url)), 'utf8')
  // Strip comments first so prose is never read as a declaration.
  .replace(/\/\*[\s\S]*?\*\//g, '')

interface Rule {
  selector: string
  body: string
  order: number
  media: string | null
}

/** Brace-aware rule walk (same shape as cockpit-shells.test.ts). */
function parseRules(sheet: string): Rule[] {
  const out: Rule[] = []
  let i = 0
  let order = 0
  const n = sheet.length

  function skipBalanced(): void {
    let depth = 1
    while (i < n && depth > 0) {
      if (sheet[i] === '{') depth++
      else if (sheet[i] === '}') depth--
      i++
    }
  }

  function parseBlock(media: string | null): void {
    let selStart = i
    while (i < n) {
      const ch = sheet[i]
      if (ch === '}') {
        i++
        return
      }
      if (ch === '{') {
        const sel = sheet.slice(selStart, i).trim()
        i++
        if (sel.startsWith('@')) {
          if (/^@(media|supports)\b/.test(sel)) parseBlock(sel)
          else skipBalanced()
        } else {
          const bodyStart = i
          while (i < n && sheet[i] !== '}' && sheet[i] !== '{') i++
          const body = sheet.slice(bodyStart, i)
          if (sheet[i] === '}') i++
          order++
          for (const s of sel.split(',')) {
            const one = s.trim().replace(/\s+/g, ' ')
            if (one) out.push({ selector: one, body, order, media })
          }
        }
        selStart = i
      } else if (ch === ';') {
        i++
        selStart = i
      } else {
        i++
      }
    }
  }

  parseBlock(null)
  return out
}

const RULES = parseRules(css)

/** A modeled element: its class set + exact-match attributes. */
interface El {
  classes: Set<string>
  attrs?: Record<string, string>
}

/** Parse one compound into class + [attr='val'] tokens; null when it holds anything
 *  this matcher cannot evaluate (pseudos, ids, tags) — rejecting is the fail-safe
 *  direction: an unevaluable selector must never win by accident. */
function compoundTokens(compound: string): { classes: string[]; attrs: Array<[string, string]> } | null {
  const parts = compound.match(/\.[a-zA-Z0-9_-]+|\[[a-zA-Z0-9_-]+='[^']*'\]/g)
  if (!parts || parts.join('') !== compound) return null
  const classes: string[] = []
  const attrs: Array<[string, string]> = []
  for (const p of parts) {
    if (p.startsWith('.')) classes.push(p.slice(1))
    else {
      const m = /^\[([a-zA-Z0-9_-]+)='([^']*)'\]$/.exec(p)
      if (!m) return null
      attrs.push([m[1], m[2]])
    }
  }
  return { classes, attrs }
}

function compoundMatches(compound: string, el: El): boolean {
  const t = compoundTokens(compound)
  if (!t) return false
  if (!t.classes.every((c) => el.classes.has(c))) return false
  return t.attrs.every(([k, v]) => el.attrs?.[k] === v)
}

/** Right-to-left descendant/child match against an explicit ancestor chain. */
function matchesChain(selector: string, chain: El[]): boolean {
  const parts = selector.split(/\s*([>+~])\s*|\s+/).filter((p): p is string => !!p)
  if (parts.some((p) => p === '+' || p === '~')) return false
  const last = parts[parts.length - 1] ?? ''
  if (!compoundMatches(last, chain[chain.length - 1])) return false
  let idx = chain.length - 2
  let childOnly = false
  for (let i = parts.length - 2; i >= 0; i--) {
    const p = parts[i]
    if (p === '>') {
      childOnly = true
      continue
    }
    if (childOnly) {
      if (idx < 0 || !compoundMatches(p, chain[idx])) return false
      idx--
      childOnly = false
    } else {
      while (idx >= 0 && !compoundMatches(p, chain[idx])) idx--
      if (idx < 0) return false
      idx--
    }
  }
  return true
}

/** Class-bucket specificity: classes + attribute selectors count equally. */
function specificity(selector: string): number {
  return (selector.match(/\.[a-zA-Z0-9_-]+|\[[^\]]+\]/g) ?? []).length
}

/** Last declaration of `prop` inside a block (in-block order wins). */
function blockDecl(body: string, prop: string): string | null {
  let v: string | null = null
  for (const decl of body.split(';')) {
    const m = new RegExp(`^\\s*${prop}\\s*:\\s*(\\S[^]*?)\\s*$`).exec(decl)
    if (m) v = m[1].replace(/\s+/g, ' ')
  }
  return v
}

/** Cascade winner of `prop` for the element at the end of `chain` (unconditional rules). */
function winner(chain: El[], prop: string): { value: string; selector: string } | null {
  let win: { value: string; selector: string; spec: number; order: number } | null = null
  for (const r of RULES) {
    if (r.media !== null || !matchesChain(r.selector, chain)) continue
    const v = blockDecl(r.body, prop)
    if (v === null) continue
    const spec = specificity(r.selector)
    if (!win || spec > win.spec || (spec === win.spec && r.order >= win.order)) {
      win = { value: v, selector: r.selector, spec, order: r.order }
    }
  }
  return win && { value: win.value, selector: win.selector }
}

/** Paren-aware top-level track split (minmax(a, b) is one track). */
function splitTracks(v: string): string[] {
  const tracks: string[] = []
  let depth = 0
  let cur = ''
  for (const ch of v) {
    if (ch === '(') depth++
    if (ch === ')') depth--
    if (/\s/.test(ch) && depth === 0) {
      if (cur) tracks.push(cur)
      cur = ''
    } else cur += ch
  }
  if (cur) tracks.push(cur)
  return tracks
}

/** Final flex-grow a block computes (longhand + shorthand). */
function blockGrow(body: string): number | null {
  let grow: number | null = null
  for (const decl of body.split(';')) {
    let m = /^\s*flex-grow\s*:\s*([\d.]+)/.exec(decl)
    if (m) {
      grow = parseFloat(m[1])
      continue
    }
    m = /^\s*flex\s*:\s*(\S[^]*?)\s*$/.exec(decl)
    if (!m) continue
    const v = m[1]
    if (v === 'none' || v === 'initial') grow = 0
    else if (v === 'auto') grow = 1
    else {
      const first = /^([\d.]+|var\()/.exec(v)
      // A var() grow (share-driven panes) is ≥ MIN_SHARE by the writers' clamp — treat
      // as 1 for the "is a grower" question.
      grow = first ? (first[1] === 'var(' ? 1 : parseFloat(first[1])) : 0
    }
  }
  return grow
}

function winnerGrow(chain: El[]): { value: number; selector: string } | null {
  let win: { value: number; selector: string; spec: number; order: number } | null = null
  for (const r of RULES) {
    if (r.media !== null || !matchesChain(r.selector, chain)) continue
    const v = blockGrow(r.body)
    if (v === null) continue
    const spec = specificity(r.selector)
    if (!win || spec > win.spec || (spec === win.spec && r.order >= win.order)) {
      win = { value: v, selector: r.selector, spec, order: r.order }
    }
  }
  return win && { value: win.value, selector: win.selector }
}

/** The Classic lower grid's ancestor chain. `data-viewport` rides the app root
 *  (useViewport stamps it there); `data-cols` is the populated-column count the
 *  cockpit stamps on the grid itself. */
function lowerChain(viewport: string | null, dataCols: string): El[] {
  return [
    { classes: new Set(['app']), attrs: viewport ? { 'data-viewport': viewport } : {} },
    { classes: new Set(['shell']) },
    { classes: new Set(['layout', 'single', 'operate-cockpit']) },
    { classes: new Set(['cockpit-body']) },
    { classes: new Set(['cockpit-lower', 'classic']), attrs: { 'data-cols': dataCols } },
  ]
}

describe('the Classic lower region is the three-column decode-first grid', () => {
  for (const vp of ['lg', 'xl', 'xxl', 'xxxl']) {
    it(`[data-viewport='${vp}'] data-cols='three': 3 minmax tracks, seam vars live, no bare fr`, () => {
      const win = winner(lowerChain(vp, 'three'), 'grid-template-columns')
      expect(win, 'no grid-template-columns rule matches the classic grid').not.toBeNull()
      const tracks = splitTracks(win!.value)
      expect(
        tracks.length,
        `winner \`${win!.selector}\` resolves \`${win!.value}\` — the WSJT-X pair + roster needs 3 columns`,
      ).toBe(3)
      for (const t of tracks) {
        expect(
          /^minmax\(/.test(t),
          `track \`${t}\` (via \`${win!.selector}\`) is not minmax(…) — a bare fr track carries a ` +
            'min-content floor that can force horizontal blow-out (the pre-overhaul bug class)',
        ).toBe(true)
      }
      // The column seam (a PaneSeam, axis='x') paints --op-col-a/--op-col-b on the
      // grid. A template that stops consuming them makes the operator's drag silently
      // dead — the exact dead-fix mechanism this guard style exists to catch.
      expect(win!.value).toContain('var(--op-col-a')
      expect(win!.value).toContain('var(--op-col-b')
      // …and Band Activity's own since layout L5 (its divider with the Rx Frequency column).
      expect(win!.value).toContain('var(--op-col-ba')
    })
  }

  it("data-cols='two': survivors flow into a 2-track template", () => {
    const win = winner(lowerChain('lg', 'two'), 'grid-template-columns')
    expect(win).not.toBeNull()
    const tracks = splitTracks(win!.value)
    expect(tracks.length, `winner \`${win!.selector}\` resolves \`${win!.value}\``).toBe(2)
    for (const t of tracks) expect(/^minmax\(/.test(t), `track \`${t}\` is not minmax(…)`).toBe(true)
  })

  it("data-cols='one': the sole survivor takes one minmax(0,1fr) track", () => {
    const win = winner(lowerChain('lg', 'one'), 'grid-template-columns')
    expect(win).not.toBeNull()
    // Whitespace-normalized: the sheet writes `minmax(0, 1fr)` (its house style).
    expect(
      splitTracks(win!.value).map((t) => t.replace(/\s+/g, '')),
      `winner \`${win!.selector}\``,
    ).toEqual(['minmax(0,1fr)'])
  })

  for (const vp of ['sm', 'xs']) {
    for (const cols of ['three', 'two', 'one']) {
      it(`[data-viewport='${vp}'] outranks data-cols='${cols}': single column, row-auto-flow`, () => {
        const win = winner(lowerChain(vp, cols), 'grid-template-columns')
        expect(win).not.toBeNull()
        expect(
          splitTracks(win!.value).map((t) => t.replace(/\s+/g, '')),
          `winner \`${win!.selector}\` resolves \`${win!.value}\` — the narrow stack must beat ` +
            'every data-cols override or columns crush at phone/pinned-zoom widths',
        ).toEqual(['minmax(0,1fr)'])
        const rows = winner(lowerChain(vp, cols), 'grid-auto-rows')
        expect(rows, 'stacked children need grid-auto-rows to share the height').not.toBeNull()
        // Shared above a floor each since 2026-10-01: unfloored shares were 49 px per pane at the
        // 1024×768 floor at 100 %. The floor and the stack's scroller are guarded below.
        expect(rows!.value.replace(/\s+/g, '')).toBe('minmax(26em,1fr)')
      })
    }
  }
})

describe('inside the promoted column, the decode feed is the grower', () => {
  // Design-3 invariant folded in: the Rx-Frequency feed fills its column while the
  // Tx1–Tx6 machine stays content-sized — reversed, the pane the operator runs the
  // QSO from collapses to a strip under its own Tx machine.
  it('.cockpit-rxfreq in the classic qsocol resolves flex-grow ≥ 1', () => {
    const chain = [
      ...lowerChain('lg', 'three'),
      { classes: new Set(['cockpit-qsocol']) },
      { classes: new Set(['cockpit-rxfreq', 'panel']) },
    ]
    const win = winnerGrow(chain)
    expect(win, '.cockpit-rxfreq: no flex rule at all').not.toBeNull()
    expect(
      win!.value,
      `\`${win!.selector}\` gives the promoted decode pane flex-grow ${win!.value}`,
    ).toBeGreaterThanOrEqual(1)
  })

  it('the Tx1–Tx6 machine resolves flex-grow 0 (content-sized beneath the pane)', () => {
    const chain = [
      ...lowerChain('lg', 'three'),
      { classes: new Set(['cockpit-qsocol']) },
      { classes: new Set(['tx-panel', 'tx-panel-compact', 'panel']) },
    ]
    const win = winnerGrow(chain)
    expect(win, '.tx-panel: no flex rule at all').not.toBeNull()
    expect(win!.value, `\`${win!.selector}\` lets the Tx machine grow`).toBe(0)
  })
})

/** The strip's ancestor chain (no data-viewport: unconditional geometry). */
const STRIP_CHAIN: El[] = [
  { classes: new Set(['app']) },
  { classes: new Set(['shell']) },
  { classes: new Set(['layout', 'single', 'operate-cockpit']) },
  { classes: new Set(['cockpit-body']) },
  { classes: new Set(['cockpit-qso', 'panel']) },
]

describe('the merged operating strip is a wrapping ROW', () => {
  // The strip carries BOTH .cockpit-qso and .panel, and `.panel` declares
  // flex-direction: column. If .cockpit-qso stops declaring row explicitly,
  // .panel wins the cascade and the one-row strip renders as a clipped
  // column-wrap jumble — computed against the whole sheet, exactly the
  // "recompute a changed rule against the sheet" failure mode.
  it('.cockpit-qso resolves flex-direction: row against the whole sheet', () => {
    const win = winner(STRIP_CHAIN, 'flex-direction')
    expect(win, 'no flex-direction rule reaches the strip at all').not.toBeNull()
    expect(
      win!.value,
      `\`${win!.selector}\` wins flex-direction for the strip — .panel's column turns ` +
        'the one-row strip into a clipped column jumble',
    ).toBe('row')
  })

  it('.cockpit-qso resolves flex-wrap: wrap (the deliberate-break discipline needs it)', () => {
    const win = winner(STRIP_CHAIN, 'flex-wrap')
    expect(win, 'no flex-wrap rule reaches the strip').not.toBeNull()
    expect(win!.value, `\`${win!.selector}\` wins flex-wrap`).toBe('wrap')
  })
})

describe('TX-cluster position stability: row neighbours resolve state-independent widths', () => {
  // The other half of OperateQsoStrip.geometry.test.tsx (which pins DOM order:
  // nothing state-variable precedes the clusters). Here: nothing sharing the
  // clusters' row may resolve a width that varies with QSO/TX state — measured
  // before the fix, Stop TX drifted 376 → 648 → 688 across idle/QSO/TX.
  it('.cq-now is a fixed-basis cell, never a grower (its message ellipsizes inside)', () => {
    const chain = [...STRIP_CHAIN, { classes: new Set(['cq-now']) }]
    const grow = winnerGrow(chain)
    expect(grow, '.cq-now: no flex rule at all').not.toBeNull()
    expect(
      grow!.value,
      `\`${grow!.selector}\` lets .cq-now grow — a growing now-cell splits surplus with ` +
        '.cq-spacer and every readout-width change shifts the free-text/Log group',
    ).toBe(0)
  })

  it('.cq-spacer is the single mid-row absorber (flex-grow ≥ 1)', () => {
    const chain = [...STRIP_CHAIN, { classes: new Set(['cq-spacer']) }]
    const grow = winnerGrow(chain)
    expect(grow, '.cq-spacer: no flex rule at all').not.toBeNull()
    expect(grow!.value, `\`${grow!.selector}\``).toBeGreaterThanOrEqual(1)
  })

  // THE CONTACT'S WORDS (2026-11-12). The AUTO-CQ pill, the sequencer state, the DX call and the report change with
  // the contact. Loose on Stop TX's line, a narrow strip (1366×768 at 150–175 %) wrapped the state onto a line of its
  // own when Auto-CQ came on and again when the call and report filled in; the strip, parked at the shell's foot, grew
  // upward and Stop TX moved 29–35 px (Chrome). A zero-basis box kept Stop TX still but cut the words (the state was
  // 0 px wide at 1366×768 at 175 %). So wherever the strip breaks, the box IS a line: the strip's whole width, at one
  // fixed height, empty or full; on the one-row xl strip it is sized by its words, uncut.
  const statusChain = (vp: string, dashRail = false): El[] => [
    { classes: new Set(['app']), attrs: { 'data-viewport': vp } },
    { classes: new Set(['shell']), attrs: dashRail ? { 'data-dash-rail': 'on' } : {} },
    { classes: new Set(['layout', 'single', 'operate-cockpit']) },
    { classes: new Set(['cockpit-body']) },
    { classes: new Set(['cockpit-qso', 'panel']) },
    { classes: new Set(['cq-status']) },
  ]
  for (const [vp, rail] of [['lg', false], ['md', false], ['sm', false], ['xs', false], ['xl', true], ['lg', true]] as const) {
    it(`${vp}${rail ? ' beside the dashboard rail' : ''}: .cq-status is a whole line of one fixed height, where the strip breaks`, () => {
      const chain = statusChain(vp, rail)
      expect(winner(chain, 'flex')?.value, 'the box is not a whole line of the strip').toBe('0 0 100%')
      // A length, or one that follows Text size (`calc(<n>px * var(--text-scale))`, 2026-11-13: the TX state's pill
      // stands in the line, and at Larger text it is taller than 22 px). Either is one height whatever the words are.
      expect(winner(chain, 'height')?.value ?? '', 'the line has no fixed height: the words would change the strip’s').toMatch(/^(\d+(\.\d+)?(px|em)|calc\(\d+(\.\d+)?px \* var\(--text-scale\)\))$/)
      expect(winner(chain, 'overflow')?.value ?? null, 'the words are clipped').not.toBe('hidden')
      expect(winner(chain, 'max-width')?.value ?? null, 'the words are capped').toBeNull()
    })
  }
  it('xl: .cq-status is sized by its words on the one-row strip, uncut', () => {
    const chain = statusChain('xl')
    expect(winner(chain, 'flex')?.value).toBe('none')
    expect(winner(chain, 'height')?.value).toBe('auto')
    expect(winner(chain, 'overflow')?.value ?? null).not.toBe('hidden')
    expect(winner(chain, 'max-width')?.value ?? null).toBeNull()
  })

  it('the TX On/Off toggle carries a fixed em min-width (label flips with txEnabled)', () => {
    // The toggle sits in the TX cluster's group, as rendered: the sizing rule is scoped to that
    // group since every screen's TX strip draws the same cluster (2026-10-01).
    const chain = [...STRIP_CHAIN, { classes: new Set(['op-controls', 'cq-txctl']) }, { classes: new Set(['op-btn', 'monitor']) }]
    const win = winner(chain, 'min-width')
    expect(win, '.op-btn.monitor: no min-width — Tune/Stop TX shift when TX On becomes TX Off').not.toBeNull()
    expect(/^\d+(\.\d+)?em$/.test(win!.value), `min-width is \`${win!.value}\` — must be a fixed em`).toBe(true)
  })

  it('the next-slot countdown carries a fixed em min-width (digit count ticks every second)', () => {
    const chain = [...STRIP_CHAIN, { classes: new Set(['cq-next']) }]
    const win = winner(chain, 'min-width')
    expect(win, '.cq-next: no min-width — the period/Skip Tx1 pills shift as the countdown crosses 10 s').not.toBeNull()
    expect(/^\d+(\.\d+)?em$/.test(win!.value), `min-width is \`${win!.value}\` — must be a fixed em`).toBe(true)
  })
})

describe('the deliberate wrap point engages on the EFFECTIVE-width vocabulary', () => {
  // Tier decision (2026-08): one row is guaranteed to fit only at xl (≥2400
  // effective). lg spans 1600–2400 and INCLUDES the 1366x768 laptop (85 %
  // auto-fit → effective 1607), where the one-row minimum plus the HOUND badge
  // or rotor strip overflowed and wrapped at an arbitrary member — measured
  // 38→70 px mid-QSO. So the break is hidden at xl only.
  const breakChain = (vp: string, dashRail = false): El[] => [
    { classes: new Set(['app']), attrs: { 'data-viewport': vp } },
    { classes: new Set(['shell']), attrs: dashRail ? { 'data-dash-rail': 'on' } : {} },
    { classes: new Set(['layout', 'single', 'operate-cockpit']) },
    { classes: new Set(['cockpit-body']) },
    { classes: new Set(['cockpit-qso', 'panel']) },
    { classes: new Set(['cq-break']) },
  ]

  it('xl: .cq-break resolves display:none (the one row always fits)', () => {
    const win = winner(breakChain('xl'), 'display')
    expect(win, 'no display rule hides the break at xl').not.toBeNull()
    expect(win!.value, `\`${win!.selector}\``).toBe('none')
  })

  // BESIDE THE DASHBOARD RAIL the strip is narrower than the xl window its one-row decision was
  // measured for (the rail takes up to 720 px: 2560×1440 leaves ~2172), so it keeps the lg arrangement
  // at every width while the shell says the rail is taking width.
  for (const vp of ['xxxl', 'xxl', 'xl', 'lg']) {
    it(`${vp} beside the dashboard rail: .cq-break engages (the stable two-row wrap)`, () => {
      const win = winner(breakChain(vp, true), 'display')
      expect(
        win?.value ?? null,
        win ? `\`${win.selector}\` hides the break beside the rail — the strip is no longer xl-wide` : '',
      ).not.toBe('none')
    })
  }

  for (const vp of ['lg', 'md', 'sm', 'xs']) {
    it(`${vp}: .cq-break engages (stable two-row wrap, never a mid-QSO content wrap)`, () => {
      const win = winner(breakChain(vp), 'display')
      expect(
        win?.value ?? null,
        win
          ? `\`${win.selector}\` hides the break at ${vp} — a 1366x768 laptop is lg and needs it`
          : '',
      ).not.toBe('none')
    })
    it(`${vp}: .cq-break spans the full row (flex-basis 100%)`, () => {
      const win = winner(breakChain(vp), 'flex-basis')
      expect(win, 'no flex-basis rule reaches the break').not.toBeNull()
      expect(win!.value, `\`${win!.selector}\``).toBe('100%')
    })
  }
})

describe('the merged operating strip replaced the status row and the meters row', () => {
  // Negative census (the cockpit-shells '.ph-lower is gone' discipline): the old
  // .cockpit-status strip duplicated the strip's TX state + txNow echo and was ~42px of
  // the reported blank gray space. A rule on any of its classes means the row is
  // creeping back. `.cs-opt` (cockpit-source) is a different control and is NOT listed.
  for (const cls of ['cockpit-status', 'cs-state', 'cs-msg', 'cs-spacer', 'cs-period', 'cs-skiptx1', 'cs-next']) {
    it(`.${cls} no longer exists in the sheet`, () => {
      const hits = RULES.filter((r) => {
        const subject = r.selector.split(/\s*[>+~]\s*|\s+/).pop() ?? ''
        return (subject.match(/\.[a-zA-Z0-9_-]+/g) ?? ([] as string[])).includes(`.${cls}`)
      }).map((r) => r.selector)
      expect(
        hits,
        `\`.${cls}\` is back:\n${hits.join('\n')}\nThe TX state / period / Skip Tx1 / next-Ns ` +
          'controls live in the merged .cockpit-qso strip now (cq-* classes).',
      ).toEqual([])
    })
  }

  it('.cq-telemetry is a fixed-width, non-growing cell (zero layout shift per TX cycle)', () => {
    // The 722ef273 anti-bounce ruling at zero vertical cost: the cell's geometry must be
    // independent of whether the rig is keyed. A grow, an auto width, or a px width
    // (zoom-hostile) all re-open the every-15s layout bounce.
    const chain = [
      { classes: new Set(['app']) },
      { classes: new Set(['shell']) },
      { classes: new Set(['layout', 'single', 'operate-cockpit']) },
      { classes: new Set(['cockpit-body']) },
      { classes: new Set(['cockpit-qso', 'panel']) },
      { classes: new Set(['cq-telemetry']) },
    ]
    const grow = winnerGrow(chain)
    expect(grow, '.cq-telemetry: no flex rule at all').not.toBeNull()
    expect(grow!.value, `\`${grow!.selector}\` lets the telemetry cell grow`).toBe(0)
    const w = winner(chain, 'width')
    expect(w, '.cq-telemetry: no width declared — the cell breathes with the TX cycle').not.toBeNull()
    expect(/^\d+(\.\d+)?em$/.test(w!.value), `.cq-telemetry width is \`${w!.value}\` — must be a fixed em width`).toBe(true)
  })

  it('.cq-free input caps at a 16ch basis (maxLength is 13 — a full row was pure surplus)', () => {
    const chain = [
      { classes: new Set(['app']) },
      { classes: new Set(['shell']) },
      { classes: new Set(['layout', 'single', 'operate-cockpit']) },
      { classes: new Set(['cockpit-body']) },
      { classes: new Set(['cockpit-qso', 'panel']) },
      { classes: new Set(['cq-free']) },
      { classes: new Set([]) },
    ]
    // The input is a bare <input> (no class): compute over rules whose subject is
    // exactly `.cq-free input` instead.
    void chain
    let win: { value: string; selector: string; order: number } | null = null
    for (const r of RULES) {
      if (r.media !== null || r.selector !== '.cq-free input') continue
      const v = blockDecl(r.body, 'flex')
      if (v !== null && (!win || r.order >= win.order)) win = { value: v, selector: r.selector, order: r.order }
    }
    expect(win, '.cq-free input: no flex declared').not.toBeNull()
    expect(
      win!.value,
      `.cq-free input flex is \`${win!.value}\` — must be a shrinkable 16ch basis, never a grower`,
    ).toBe('0 1 16ch')
  })
})

// ── OPERATE'S COLUMN DIVIDERS AND THE RAIL SIDE (layout L5) ─────────────────────────────────
/** The lower grid in either layout, optionally with the rail on the left. */
function gridChain(mode: 'classic' | 'roster', viewport: string | null, dataCols: string, rail = false): El[] {
  const chain = lowerChain(viewport, dataCols)
  chain[chain.length - 1] = {
    classes: new Set(['cockpit-lower', mode]),
    attrs: { 'data-cols': dataCols, ...(rail ? { 'data-rail': 'left' } : {}) },
  }
  return chain
}
/** A track's floor in px, read off `minmax(<floor>, …)` (`0` is 0). */
function trackFloor(track: string): number | null {
  const m = /^minmax\((\d+(?:\.\d+)?)(px)?,/.exec(track.replace(/\s+/g, ''))
  return m && (m[2] === 'px' || m[1] === '0') ? parseFloat(m[1]) : null
}
/** A track's token and its fallback, read off `minmax(<floor>, var(--token, <n>fr))`. */
function trackToken(track: string): [string, number] | null {
  const m = /var\((--[a-z0-9-]+),\s*([\d.]+)fr\)/.exec(track)
  return m ? [m[1], parseFloat(m[2])] : null
}

describe("Operate's column dividers read the sheet's own tracks (layout L5)", () => {
  it('Classic at three columns: each track reads its divider token, and its default and floor are the dividers’ own', () => {
    const win = winner(gridChain('classic', 'lg', 'three'), 'grid-template-columns')!
    expect(splitTracks(win.value).map(trackToken), `\`${win.selector}\``).toEqual(CLASSIC_VARS.map((v, i) => [v, CLASSIC_FR[i]]))
    expect(splitTracks(win.value).map(trackFloor), 'a divider would stop short of, or past, a floor').toEqual([...CLASSIC_FLOOR])
    const left = winner(gridChain('classic', 'lg', 'three', true), 'grid-template-columns')!
    expect(splitTracks(left.value).map(trackFloor)).toEqual([2, 0, 1].map((i) => CLASSIC_FLOOR[i]))
  })

  it('Classic with the rail on the left: the same three tracks, mirrored (Stations first)', () => {
    const win = winner(gridChain('classic', 'lg', 'three', true), 'grid-template-columns')!
    expect(splitTracks(win.value).map(trackToken), `\`${win.selector}\``).toEqual([2, 0, 1].map((i) => [CLASSIC_VARS[i], CLASSIC_FR[i]]))
    // The rail keeps its own floor on the left, the Rx Frequency column its own on the right.
    expect(splitTracks(win.value).map((t) => /^minmax\((\S+?),/.exec(t)?.[1])).toEqual(['260px', '0', '300px'])
  })

  it('Classic at two columns with the rail on the left: the rail keeps the narrow track', () => {
    const win = winner(gridChain('classic', 'lg', 'two', true), 'grid-template-columns')!
    expect(splitTracks(win.value).map((t) => t.replace(/\s+/g, '')), `\`${win.selector}\``).toEqual(['minmax(280px,1fr)', 'minmax(0,1.2fr)'])
  })

  it('the collapse and the narrow stack still win with the rail on the left', () => {
    const one = winner(gridChain('classic', 'lg', 'one', true), 'grid-template-columns')!
    expect(splitTracks(one.value).map((t) => t.replace(/\s+/g, '')), `\`${one.selector}\``).toEqual(['minmax(0,1fr)'])
    for (const vp of ['sm', 'xs']) {
      for (const cols of ['three', 'two']) {
        const w = winner(gridChain('classic', vp, cols, true), 'grid-template-columns')!
        expect(splitTracks(w.value).map((t) => t.replace(/\s+/g, '')), `${vp}/${cols}: \`${w.selector}\``).toEqual(['minmax(0,1fr)'])
      }
      const r = winner(gridChain('roster', vp, 'two', true), 'grid-template-columns')!
      expect(splitTracks(r.value).map((t) => t.replace(/\s+/g, '')), `${vp} roster: \`${r.selector}\``).toEqual(['minmax(0,1fr)'])
    }
  })

  it('Roster: its two tracks read the divider’s tokens, and mirror with the rail on the left', () => {
    const right = winner(gridChain('roster', 'lg', 'two'), 'grid-template-columns')!
    expect(splitTracks(right.value).map(trackToken), `\`${right.selector}\``).toEqual(ROSTER_VARS.map((v, i) => [v, ROSTER_FR[i]]))
    const left = winner(gridChain('roster', 'lg', 'two', true), 'grid-template-columns')!
    expect(splitTracks(left.value).map(trackToken), `\`${left.selector}\``).toEqual([1, 0].map((i) => [ROSTER_VARS[i], ROSTER_FR[i]]))
    expect(splitTracks(right.value).map(trackFloor)).toEqual([...ROSTER_FLOOR])
    expect(splitTracks(left.value).map(trackFloor)).toEqual([ROSTER_FLOOR[1], ROSTER_FLOOR[0]])
  })

  it('the rail goes first by `order` only while the grid says so', () => {
    for (const mode of ['classic', 'roster'] as const) {
      const rail = [...gridChain(mode, 'lg', mode === 'classic' ? 'three' : 'two', true), { classes: new Set(['cockpit-side']) }]
      expect(winner(rail, 'order')?.value, `${mode}: the rail did not move`).toBe('-1')
      const stock = [...gridChain(mode, 'lg', mode === 'classic' ? 'three' : 'two'), { classes: new Set(['cockpit-side']) }]
      expect(winner(stock, 'order'), `${mode}: the rail moves with the toggle off`).toBeNull()
    }
  })

  it('a divider is placed on the gap before its track, taking no track: absolute in a positioned grid', () => {
    for (const mode of ['classic', 'roster'] as const) {
      const grid = gridChain(mode, 'lg', mode === 'classic' ? 'three' : 'two')
      expect(winner(grid, 'position')?.value, `${mode}: the grid is not the dividers' containing block`).toBe('relative')
      for (const n of [2, 3]) {
        const seam = [...grid, { classes: new Set(['pane-splitter', 'col-seam', 'seam', 'op-colseam', `op-colseam-${n}`]) }]
        expect(winner(seam, 'position')?.value).toBe('absolute')
        expect(winner(seam, 'grid-column')?.value).toBe(`${n} / ${n + 1}`)
        // Centred on THIS grid's gap: half of it, and half the divider's 12 px, to the left.
        const gap = winner(grid, 'gap')!.value
        expect(winner(seam, 'left')?.value, `${mode}: the divider is not centred on the gap (${gap})`).toBe(`calc(${gap} / -2 - 6px)`)
        expect(winner(seam, 'width')?.value).toBe('12px')
      }
    }
  })
})

// ── THE LOWER REGION AT A NARROW EFFECTIVE SIZE (2026-10-01) ────────────────────────────────
/** Final overflow-y a block computes: the `overflow` shorthand (its second value, or its only
 *  one) and the longhand, in block order. */
function blockOverflowY(body: string): string | null {
  let v: string | null = null
  for (const decl of body.split(';')) {
    const m = /^\s*(overflow|overflow-y)\s*:\s*(\S[^]*?)\s*$/.exec(decl)
    if (!m) continue
    const parts = m[2].split(/\s+/)
    v = m[1] === 'overflow-y' ? parts[0] : (parts[1] ?? parts[0])
  }
  return v
}

function winnerOverflowY(chain: El[]): { value: string; selector: string } | null {
  let win: { value: string; selector: string; spec: number; order: number } | null = null
  for (const r of RULES) {
    if (r.media !== null || !matchesChain(r.selector, chain)) continue
    const v = blockOverflowY(r.body)
    if (v === null) continue
    const spec = specificity(r.selector)
    if (!win || spec > win.spec || (spec === win.spec && r.order >= win.order)) {
      win = { value: v, selector: r.selector, spec, order: r.order }
    }
  }
  return win && { value: win.value, selector: win.selector }
}

describe("Operate's lower region floors itself, and its narrow stack scrolls instead of crushing", () => {
  // THE DEFECT. Below the md tier (data-viewport sm/xs: the 1024×768 floor at a 100 % scale,
  // 1366×768 at 125 %, 1920×1080 at 175 %) the TopBar wraps, the header wraps and the region is
  // whatever the column has left. It was `flex: 1; min-height: 0` under a shell that clipped, so
  // it was the ONLY box that gave: the waterfall (built to yield) kept its 22 %, and the region got
  // 109 px at the floor and 0 px at 1366×768 at 125 %. The narrow stack then split that into equal
  // `minmax(0, 1fr)` rows with no scroller, two or three panes in 49 or 31 px each: Call Roster,
  // Band Activity and Rx Frequency showed their title bars and no row (Chrome, 0 of 8 decodes).
  //
  // THE FIX is the pane grid's own contract (cockpit-panes.css): the region floors at 18em, so the
  // waterfall yields before the decode panes do and, past the floor, the shell's deficit valve
  // scrolls (cockpit-shells.test.ts); and the narrow stack is the interposed scroller, its rows
  // floored so a pane never gets less than a usable box. The QSO strip with Stop TX sits outside
  // the region, so scrolling the stack never moves it. The floor yields to a short window (the
  // hosted FT's `min(18em, 35 % of the window)`): the valve's end shows the floor whole with the
  // strip right above it, and a plain 18em scrolled Stop TX out of view at 1366×768 at 150 %.
  const LAYOUTS: Array<['classic' | 'roster', string[]]> = [['classic', ['one', 'two', 'three']], ['roster', ['one', 'two']]]
  const chains = (vps: readonly string[]) =>
    vps.flatMap((vp) => LAYOUTS.flatMap(([mode, cols]) => cols.flatMap((c) => [false, true].map((rail) => ({ name: `[data-viewport='${vp}'] ${mode} data-cols='${c}'${rail ? ' rail left' : ''}`, chain: gridChain(mode, vp, c, rail) })))))
  const em = (v: string | undefined) => (v && /^\d+(\.\d+)?em$/.test(v) ? parseFloat(v) : NaN)
  /** The region floor: `min(<em>, calc(<share> * var(--vh-eff)))` → its em arm and its share of the window. */
  const floorOf = (v: string | undefined) => {
    const m = /^min\((\d+(?:\.\d+)?)em, calc\(([\d.]+) \* var\(--vh-eff\)\)\)$/.exec(v ?? '')
    return m ? { em: parseFloat(m[1]), share: parseFloat(m[2]) } : null
  }

  it('the region floors at 18em at every tier and in both layouts, yielding to a short window', () => {
    for (const { name, chain } of chains(['xs', 'sm', 'md', 'lg', 'xl', 'xxl', 'xxxl'])) {
      const w = winner(chain, 'min-height')
      const f = floorOf(w?.value)
      expect(
        f,
        `${name}: \`${w?.selector} { min-height: ${w?.value} }\` — an unfloored region is the column's only ` +
          'give, so the decode panes are crushed to their title bars while the waterfall keeps its height; and a ' +
          'floor that does not yield to the window can scroll the QSO strip with Stop TX out of view.',
      ).not.toBeNull()
      expect(f!.em, `${name}: the floor's em arm`).toBeGreaterThanOrEqual(18)
      expect(f!.share, `${name}: the floor's share of the window`).toBeGreaterThan(0)
      expect(f!.share, `${name}: the floor's share of the window`).toBeLessThanOrEqual(0.35)
    }
  })

  it('at sm and xs the stack scrolls, has no explicit row, and floors every row at least as tall as the region', () => {
    for (const { name, chain } of chains(['sm', 'xs'])) {
      const explicit = winner(chain, 'grid-template-rows')
      expect(explicit?.value, `${name}: \`${explicit?.selector}\` leaves an explicit first row the row floor does not reach`).toBe('none')
      const rows = winner(chain, 'grid-auto-rows')
      const m = /^minmax\((\d+(?:\.\d+)?em), 1fr\)$/.exec(rows?.value ?? '')
      expect(m, `${name}: \`${rows?.selector} { grid-auto-rows: ${rows?.value} }\` lets a stacked pane shrink to its title bar`).not.toBeNull()
      expect(em(m![1]), `${name}: a stacked row smaller than the region's own floor`).toBeGreaterThanOrEqual(floorOf(winner(chain, 'min-height')?.value)?.em ?? Infinity)
      const oy = winnerOverflowY(chain)
      expect(oy?.value, `${name}: the stack's rows overflow a region that does not scroll (\`${oy?.selector}\`)`).toBe('auto')
    }
  })

  it('at md and wider the columns are bounded rows again, and the narrow scroller reaches none of them', () => {
    for (const { name, chain } of chains(['md', 'lg', 'xl', 'xxl', 'xxxl'])) {
      expect(winner(chain, 'grid-template-rows')?.value, name).toBe('minmax(0, 1fr)')
      expect(winner(chain, 'grid-auto-rows'), `${name}: a row floor meant for the narrow stack`).toBeNull()
      expect(winnerOverflowY(chain), `${name}: a scroller meant for the narrow stack`).toBeNull()
    }
  })
})
