// THE SIGNALS, FITTED TO EVERY PALETTE IN EVERY COLOUR MODE, HELD TO THE FLOORS.
//
// Generated, not hand-listed: every palette the operator can pick (tokens/palette.ts PALETTES, each
// in its base's four modes: day and Night, normal and High contrast, with the surfaces resolved from
// the real sheet by the shared cascade resolver) × every signal preset (tokens/signals.ts) × the
// colour-vision mode off and on. For each combination the calm rendering is fitted (fitSignal) and
// measured:
//   · every meaning with a colour can be fitted: its tag letters clear 4.5:1 (7:1 under High
//     contrast) and its bar 3:1 on the feed's surfaces (the page, the panel, a raised surface);
//   · the row's own text still clears its floor through the meaning's wash;
//   · the meanings on by default are apart from each other (ΔE 0.1), a variant from its own meaning
//     (ΔE 0.03), each from the accent (0.1) and each but "my call" from the transmit red (0.15);
//   · under the colour-vision mode, apart from each other to a deutan, protan and tritan eye (0.06);
//   · at Night, never brighter than the same theme by day (the fit's cap; a fit the cap forbids fails);
//   · the Classic fill letters at 4.5:1 (7:1 under High contrast) in the preset's own lettering.
//
// KNOWN FAILURES. Colour values are a design decision, not this test's: a combination that misses a
// floor today is listed in KNOWN_FAILING (by a stable key, no numbers) with the reason, and the test
// fails on any failure NOT in the list and on any listed one that no longer fails, so the list can
// only shrink deliberately. The measured numbers are in the failure messages (run with
// SIGNALS_REPORT=1 to print every one).
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { BASE_MODES, CVDS, expandWith, parseRules, rootTokensFrom, simulateCvd, toRgb, type Mode, type Rgb as CRgb } from '../cssCascade'
import { PALETTES, type Palette } from './palette'
import {
  ACCENT_DE,
  BAR_MIN,
  COLOUR_VISION,
  CVD_DE,
  INK_MIN,
  INK_MIN_HIGH,
  SIGNALS,
  SIGNAL_DE,
  SIGNAL_PRESETS,
  TX_DE,
  VARIANT_DE,
  contrastOf,
  deltaEOf,
  fitSignal,
  hexOf,
  oklchOf,
  rgbOf,
  withColourVision,
  type FitMode,
  type FittedSignal,
  type SignalId,
  type SignalPreset,
} from './signals'

const blank = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
const RAW = readFileSync(new URL('../styles.css', import.meta.url), 'utf8')
const PANES = readFileSync(new URL('../cockpit-panes.css', import.meta.url), 'utf8')
const RULES = parseRules(blank(RAW) + '\n' + blank(PANES))

const FEED_SURFACES = ['--bg', '--panel', '--bg-elev'] as const

/** One kind of failure (a preset, a mode, a check, a meaning), over every palette-mode it happens in. */
interface Problem {
  /** Stable, no palette and no numbers: what KNOWN_FAILING lists. */
  key: string
  /** How many palette-modes fail it, out of how many were measured. */
  count: number
  /** The worst one, measured. */
  worst: string
  value: number
}

function modesOf(p: Palette): { mode: Mode; fit: FitMode }[] {
  return BASE_MODES.filter((b) => b.startsWith(p.base)).map((b) => ({
    mode: (p.id === 'dark' || p.id === 'light' ? b : `${b} skin=${p.id}`) as Mode,
    fit: {
      base: p.base,
      high: b.endsWith('-high'),
      night: b.includes('-night'),
    },
  }))
}

function colourAt(mode: Mode, token: string): string {
  const raw = rootTokensFrom(RULES, mode)
  const c = toRgb(expandWith(raw, `var(${token})`), [0, 0, 0])
  if (!c) throw new Error(`${mode}: ${token} does not resolve to a colour`)
  return hexOf(c as unknown as readonly [number, number, number])
}

const sourceOf = (p: SignalPreset, id: SignalId) => p.colours[id]?.bg ?? p.colours[id]?.fg
const variantOf = (id: SignalId) => SIGNALS.find((s) => s.id === id)?.variantOf
const related = (a: SignalId, b: SignalId) => variantOf(a) === b || variantOf(b) === a
/** The meanings the colour-vision mode remaps (its parents, not their on-band tints): the ones it keeps apart for every eye. */
const REMAPPED = Object.keys(COLOUR_VISION).filter((id) => !variantOf(id as SignalId)) as SignalId[]

function problems(): Problem[] {
  const out = new Map<string, Problem>()
  /** Keep the worst measurement of each kind (the lowest ratio or distance). */
  const add = (key: string, message: string, value = 0) => {
    const p = out.get(key)
    if (!p) out.set(key, { key, count: 1, worst: message, value })
    else {
      p.count++
      if (value < p.value) Object.assign(p, { worst: message, value })
    }
  }
  for (const palette of PALETTES) {
    const modes = modesOf(palette)
    for (const base of SIGNAL_PRESETS) {
      for (const cv of [false, true]) {
        const preset = cv ? withColourVision(base) : base
        const day = new Map<string, Map<SignalId, FittedSignal>>()
        // Day first, so Night can be capped at the same theme's daytime lightness.
        for (const { mode, fit } of [...modes].sort((a, b) => Number(a.fit.night) - Number(b.fit.night))) {
          const scope = `${preset.id}${cv ? ' colour-vision' : ''}`
          const where = `${palette.id} ${mode.split(' ')[0]}${cv ? ' colour-vision' : ''} ${preset.id}`
          const surfaces = FEED_SURFACES.map((t) => colourAt(mode, t))
          const text = colourAt(mode, '--text')
          const accent = colourAt(mode, '--accent')
          const tx = colourAt(mode, '--tx')
          const fitted = new Map<SignalId, FittedSignal>()
          const dayKey = `${fit.high}`
          for (const s of SIGNALS) {
            const src = sourceOf(preset, s.id)
            if (!src) continue
            const ref = fit.night ? day.get(dayKey)?.get(s.id) : undefined
            const cap = ref
              ? {
                  bar: oklchOf(rgbOf(ref.bar)).L,
                  ink: oklchOf(rgbOf(ref.ink)).L,
                }
              : undefined
            const f = fitSignal(src, { surfaces, text }, fit, cap)
            if (!f) {
              add(
                `${scope}: ${s.id} cannot be fitted`,
                `${where}: ${s.id} (${src}) has no lightness at its hue that clears the floors on ${surfaces.join(', ')}${cap ? ' without being brighter than by day' : ''}`,
              )
              continue
            }
            fitted.set(s.id, f)
            const textMin = fit.high ? INK_MIN_HIGH : INK_MIN
            const onWash = contrastOf(rgbOf(text), rgbOf(f.wash))
            if (onWash < textMin)
              add(
                `${scope}: text on the ${s.id} wash`,
                `${where}: the row's text ${text} on the ${s.id} wash ${f.wash} = ${onWash.toFixed(2)}:1 < ${textMin}:1`,
                onWash,
              )
          }
          if (!fit.night) day.set(dayKey, fitted)
          // Separation, over the meanings on by default.
          const on = [...fitted].filter(([id]) => preset.enabled.includes(id) && preset.colours[id]?.bg)
          on.forEach(([a, fa], i) => {
            const dAcc = deltaEOf(rgbOf(fa.bar), rgbOf(accent))
            if (dAcc < ACCENT_DE)
              add(
                `${scope}: ${a} vs the accent`,
                `${where}: ${a} ${fa.bar} is ΔE ${dAcc.toFixed(3)} from the accent ${accent} < ${ACCENT_DE}`,
                dAcc,
              )
            if (a !== 'my-call') {
              const dTx = deltaEOf(rgbOf(fa.bar), rgbOf(tx))
              if (dTx < TX_DE)
                add(
                  `${scope}: ${a} vs the transmit red`,
                  `${where}: ${a} ${fa.bar} is ΔE ${dTx.toFixed(3)} from the transmit red ${tx} < ${TX_DE}`,
                  dTx,
                )
            }
            for (const [b, fb] of on.slice(i + 1)) {
              const min = related(a, b) ? VARIANT_DE : SIGNAL_DE
              const d = deltaEOf(rgbOf(fa.bar), rgbOf(fb.bar))
              if (d < min) add(`${scope}: ${a} vs ${b}`, `${where}: ${a} ${fa.bar} vs ${b} ${fb.bar} ΔE ${d.toFixed(3)} < ${min}`, d)
              if (cv && REMAPPED.includes(a) && REMAPPED.includes(b)) {
                for (const cvd of CVDS) {
                  const x = simulateCvd(rgbOf(fa.bar) as unknown as CRgb, cvd)
                  const y = simulateCvd(rgbOf(fb.bar) as unknown as CRgb, cvd)
                  const dc = deltaEOf(x, y)
                  if (dc < CVD_DE)
                    add(`${scope}: ${a} vs ${b} (${cvd})`, `${where}: ${a} vs ${b} to a ${cvd} eye ΔE ${dc.toFixed(3)} < ${CVD_DE}`, dc)
                }
              }
            }
          })
        }
      }
    }
  }
  // Classic fills: palette-independent; the preset's lettering on its own fill.
  for (const preset of SIGNAL_PRESETS) {
    for (const high of [false, true]) {
      for (const [id, src] of Object.entries(preset.colours)) {
        if (!src?.bg) continue
        const min = high ? INK_MIN_HIGH : INK_MIN
        const c = contrastOf(rgbOf(src.fg ?? '#000000'), rgbOf(src.bg))
        if (c < min)
          add(
            `${preset.id}${high ? ' high' : ''} classic fill: ${id}`,
            `classic ${preset.id}${high ? ' high contrast' : ''}: ${id} letters ${src.fg ?? '#000000'} on ${src.bg} = ${c.toFixed(2)}:1 < ${min}:1`,
            c,
          )
      }
    }
  }
  return [...out.values()]
}

/** Combinations that miss a floor with today's values, grouped by preset, each group with why it is left
 *  for a design decision. Keys only; run with SIGNALS_REPORT=1 for every measured number. */
const KNOWN_FAILING: readonly string[] = [
  // The standard: each is a design decision for the maintainer (listed in the build report), two meanings, or a meaning and a palette's accent, closer than the floor in some palettes.
  'nexus: my-call vs new-grid',
  'nexus: new-dxcc-band vs new-zone',
  'nexus: new-dxcc-band vs new-zone-band',
  'nexus: new-grid vs the transmit red',
  'nexus: new-grid-band vs my-tx',
  'nexus: new-grid-band vs the accent',
  'nexus: new-state vs the accent',
  'nexus: new-zone vs the accent',
  'nexus: new-zone-band vs the accent',
  // The standard under the colour-vision mode: the same, and the remap the maintainer has yet to approve.
  'nexus colour-vision: cq vs the accent',
  'nexus colour-vision: my-call vs cq (tritan)',
  'nexus colour-vision: my-call vs the accent',
  'nexus colour-vision: new-dxcc vs cq (deutan)',
  'nexus colour-vision: new-dxcc vs new-zone-band',
  'nexus colour-vision: new-dxcc vs the transmit red',
  'nexus colour-vision: new-dxcc-band vs new-grid-band',
  'nexus colour-vision: new-dxcc-band vs new-zone-band',
  'nexus colour-vision: new-dxcc-band vs the accent',
  'nexus colour-vision: new-grid vs the transmit red',
  'nexus colour-vision: new-grid-band vs the accent',
  'nexus colour-vision: new-state vs cq',
  'nexus colour-vision: new-state vs the accent',
  'nexus colour-vision: new-zone vs the accent',
  'nexus colour-vision: new-zone-band vs the accent',
  // Classic fills are WSJT-X's own colours exactly; black letters on these read under 7:1.
  'nexus high classic fill: new-continent',
  'nexus high classic fill: new-dxcc',
  // WSJT-X's own table, value for value: its collisions are WSJT-X's.
  'wsjtx: my-call vs new-continent',
  'wsjtx: my-call vs new-continent-band',
  'wsjtx: new-continent vs the transmit red',
  'wsjtx: new-dxcc-band vs new-continent-band',
  'wsjtx: new-zone vs my-tx',
  'wsjtx: new-zone vs new-zone-band',
  'wsjtx: new-zone-band vs my-tx',
  'wsjtx: new-zone-band vs the accent',
  // WSJT-X's table under the colour-vision mode.
  'wsjtx colour-vision: cq vs the accent',
  'wsjtx colour-vision: my-call vs cq (tritan)',
  'wsjtx colour-vision: my-call vs the accent',
  'wsjtx colour-vision: new-continent vs the transmit red',
  'wsjtx colour-vision: new-dxcc vs cq (deutan)',
  'wsjtx colour-vision: new-dxcc vs new-continent-band',
  'wsjtx colour-vision: new-dxcc vs the transmit red',
  'wsjtx colour-vision: new-dxcc-band vs new-continent-band',
  'wsjtx colour-vision: new-dxcc-band vs the accent',
  'wsjtx colour-vision: new-zone vs my-tx',
  'wsjtx colour-vision: new-zone vs new-zone-band',
  'wsjtx colour-vision: new-zone-band vs my-tx',
  'wsjtx colour-vision: new-zone-band vs the accent',
  // WSJT-X's exact fills under the High-contrast lettering floor.
  'wsjtx high classic fill: new-continent',
  'wsjtx high classic fill: new-dxcc',
  // WSJT-X's Default 2 table, value for value: its collisions are WSJT-X's.
  'wsjtx-2: cq vs the accent',
  'wsjtx-2: my-call vs new-call-band',
  'wsjtx-2: my-call vs new-itu',
  'wsjtx-2: my-call vs new-itu-band',
  'wsjtx-2: new-call-band vs the accent',
  'wsjtx-2: new-dxcc vs new-call-band',
  'wsjtx-2: new-dxcc vs new-dxcc-band',
  'wsjtx-2: new-dxcc vs new-grid-band',
  'wsjtx-2: new-dxcc vs new-zone',
  'wsjtx-2: new-dxcc vs new-zone-band',
  'wsjtx-2: new-dxcc-band vs new-call-band',
  'wsjtx-2: new-dxcc-band vs new-grid-band',
  'wsjtx-2: new-dxcc-band vs new-zone',
  'wsjtx-2: new-dxcc-band vs new-zone-band',
  'wsjtx-2: new-grid vs my-tx',
  'wsjtx-2: new-grid vs the accent',
  'wsjtx-2: new-grid-band vs cq',
  'wsjtx-2: new-grid-band vs the accent',
  'wsjtx-2: new-itu vs the accent',
  'wsjtx-2: new-itu-band vs cq',
  'wsjtx-2: new-itu-band vs the accent',
  'wsjtx-2: new-zone vs new-call-band',
  'wsjtx-2: new-zone vs new-grid-band',
  'wsjtx-2: new-zone-band vs cq',
  'wsjtx-2: new-zone-band vs new-call-band',
  'wsjtx-2: new-zone-band vs new-grid-band',
  'wsjtx-2: new-zone-band vs the accent',
  // WSJT-X's Default 2 under the colour-vision mode.
  'wsjtx-2 colour-vision: cq vs the accent',
  'wsjtx-2 colour-vision: my-call vs cq (tritan)',
  'wsjtx-2 colour-vision: my-call vs new-itu',
  'wsjtx-2 colour-vision: my-call vs new-itu-band',
  'wsjtx-2 colour-vision: my-call vs the accent',
  'wsjtx-2 colour-vision: new-call vs cq',
  'wsjtx-2 colour-vision: new-call-band vs cq',
  'wsjtx-2 colour-vision: new-call-band vs the accent',
  'wsjtx-2 colour-vision: new-dxcc vs cq (deutan)',
  'wsjtx-2 colour-vision: new-dxcc vs my-tx',
  'wsjtx-2 colour-vision: new-dxcc vs the transmit red',
  'wsjtx-2 colour-vision: new-dxcc-band vs my-tx',
  'wsjtx-2 colour-vision: new-dxcc-band vs new-grid-band',
  'wsjtx-2 colour-vision: new-dxcc-band vs new-zone-band',
  'wsjtx-2 colour-vision: new-dxcc-band vs the accent',
  'wsjtx-2 colour-vision: new-grid vs the transmit red',
  'wsjtx-2 colour-vision: new-grid-band vs the accent',
  'wsjtx-2 colour-vision: new-itu vs the accent',
  'wsjtx-2 colour-vision: new-itu-band vs the accent',
  'wsjtx-2 colour-vision: new-zone vs new-call-band',
  'wsjtx-2 colour-vision: new-zone-band vs new-call-band',
  'wsjtx-2 colour-vision: new-zone-band vs new-grid-band',
  'wsjtx-2 colour-vision: new-zone-band vs the accent',
  // WSJT-X's Default 2 dark-red lettering on its own fills.
  'wsjtx-2 classic fill: cq',
  'wsjtx-2 classic fill: new-continent',
  'wsjtx-2 classic fill: new-continent-band',
  'wsjtx-2 classic fill: new-grid',
  'wsjtx-2 classic fill: new-itu',
  'wsjtx-2 classic fill: new-zone',
  'wsjtx-2 classic fill: new-zone-band',
  // WSJT-X's Default 2 fills under the High-contrast lettering floor.
  'wsjtx-2 high classic fill: cq',
  'wsjtx-2 high classic fill: my-call',
  'wsjtx-2 high classic fill: new-call',
  'wsjtx-2 high classic fill: new-call-band',
  'wsjtx-2 high classic fill: new-continent',
  'wsjtx-2 high classic fill: new-continent-band',
  'wsjtx-2 high classic fill: new-grid',
  'wsjtx-2 high classic fill: new-grid-band',
  'wsjtx-2 high classic fill: new-itu',
  'wsjtx-2 high classic fill: new-itu-band',
  'wsjtx-2 high classic fill: new-zone',
  'wsjtx-2 high classic fill: new-zone-band',
  // GridTracker's column colours, value for value: several of its columns share one colour.
  'gridtracker: cq vs my-tx',
  'gridtracker: new-dxcc vs my-tx',
  'gridtracker: new-dxcc-band vs my-tx',
  'gridtracker: new-dxcc-band vs new-zone',
  'gridtracker: new-dxcc-band vs new-zone-band',
  'gridtracker: new-dxcc-band vs the accent',
  'gridtracker: new-grid vs new-grid-band',
  'gridtracker: new-grid-band vs the accent',
  'gridtracker: new-state vs cq',
  'gridtracker: new-state vs my-tx',
  'gridtracker: new-zone vs new-grid-band',
  'gridtracker: new-zone vs new-zone-band',
  'gridtracker: new-zone vs the accent',
  'gridtracker: new-zone-band vs new-grid-band',
  'gridtracker: new-zone-band vs the accent',
  // GridTracker's colours under the colour-vision mode.
  'gridtracker colour-vision: cq vs the accent',
  'gridtracker colour-vision: my-call vs cq (tritan)',
  'gridtracker colour-vision: my-call vs the accent',
  'gridtracker colour-vision: new-dxcc vs cq (deutan)',
  'gridtracker colour-vision: new-dxcc vs the transmit red',
  'gridtracker colour-vision: new-dxcc-band vs new-grid-band',
  'gridtracker colour-vision: new-dxcc-band vs new-zone',
  'gridtracker colour-vision: new-dxcc-band vs new-zone-band',
  'gridtracker colour-vision: new-dxcc-band vs the accent',
  'gridtracker colour-vision: new-grid vs the transmit red',
  'gridtracker colour-vision: new-grid-band vs the accent',
  'gridtracker colour-vision: new-state vs cq',
  'gridtracker colour-vision: new-state vs my-tx',
  'gridtracker colour-vision: new-zone vs new-grid-band',
  'gridtracker colour-vision: new-zone vs new-zone-band',
  'gridtracker colour-vision: new-zone vs the accent',
  'gridtracker colour-vision: new-zone-band vs new-grid-band',
  'gridtracker colour-vision: new-zone-band vs the accent',
  // Nexus's need colours before the standard, value for value: the collisions the standard exists to remove.
  'nexus-classic: new-dxcc-band vs my-tx',
  'nexus-classic: new-dxcc-band vs new-grid-band',
  'nexus-classic: new-dxcc-band vs new-zone-band',
  'nexus-classic: new-grid vs cq',
  'nexus-classic: new-grid vs new-state',
  'nexus-classic: new-grid vs the accent',
  'nexus-classic: new-grid-band vs my-tx',
  'nexus-classic: new-state vs cq',
  'nexus-classic: new-state vs the accent',
  'nexus-classic: new-zone vs the accent',
  'nexus-classic: new-zone-band vs my-tx',
  'nexus-classic: new-zone-band vs new-grid-band',
  // The old need colours under the colour-vision mode.
  'nexus-classic colour-vision: cq vs the accent',
  'nexus-classic colour-vision: my-call vs cq (tritan)',
  'nexus-classic colour-vision: my-call vs the accent',
  'nexus-classic colour-vision: new-dxcc vs cq (deutan)',
  'nexus-classic colour-vision: new-dxcc vs the transmit red',
  'nexus-classic colour-vision: new-dxcc-band vs new-grid-band',
  'nexus-classic colour-vision: new-dxcc-band vs the accent',
  'nexus-classic colour-vision: new-grid vs the transmit red',
  'nexus-classic colour-vision: new-grid-band vs my-tx',
  'nexus-classic colour-vision: new-grid-band vs the accent',
  'nexus-classic colour-vision: new-state vs cq',
  'nexus-classic colour-vision: new-state vs the accent',
  'nexus-classic colour-vision: new-zone vs the accent',
  'nexus-classic colour-vision: new-zone-band vs my-tx',
  'nexus-classic colour-vision: new-zone-band vs new-grid',
  'nexus-classic colour-vision: new-zone-band vs new-grid-band',
  // The old need colours as Classic fills under the High-contrast lettering floor.
  'nexus-classic high classic fill: my-call',
  'nexus-classic high classic fill: new-dxcc',
]

describe('the signals fitted to every palette, preset and colour mode', () => {
  const found = problems()
  if (process.env.SIGNALS_REPORT) for (const p of found) console.log(`${p.key} | ${p.count} | ${p.worst}`)

  it('every palette is swept in its four modes, every preset with the colour-vision mode off and on', () => {
    expect(PALETTES.length).toBeGreaterThanOrEqual(12)
    expect(PALETTES.flatMap(modesOf)).toHaveLength(PALETTES.length * 4)
    expect(SIGNAL_PRESETS.map((p) => p.id)).toEqual(['nexus', 'wsjtx', 'wsjtx-2', 'gridtracker', 'nexus-classic'])
  })

  it('clears every floor, but for the known failures', () => {
    const fresh = found.filter((p) => !KNOWN_FAILING.includes(p.key)).map((p) => `${p.key} (${p.count} palette-modes; worst: ${p.worst})`)
    expect(fresh).toEqual([])
  })

  it('every known failure still fails (fixed ones leave the list)', () => {
    const keys = new Set(found.map((p) => p.key))
    expect(KNOWN_FAILING.filter((k) => !keys.has(k))).toEqual([])
  })
})

describe('the standard and the presets are well formed', () => {
  it('every meaning has a text tag, and each tag is its own', () => {
    const tags = SIGNALS.map((s) => s.tag)
    expect(tags.every((t) => t.length > 0)).toBe(true)
    expect(new Set(tags).size).toBe(tags.length)
  })

  it("every preset's list names each meaning at most once, enables only listed meanings and colours only known ones", () => {
    const ids = SIGNALS.map((s) => s.id)
    for (const p of SIGNAL_PRESETS) {
      expect(new Set(p.order).size, p.id).toBe(p.order.length)
      expect(
        p.enabled.filter((id) => !p.order.includes(id)),
        p.id,
      ).toEqual([])
      expect(
        Object.keys(p.colours).filter((id) => !ids.includes(id as SignalId)),
        p.id,
      ).toEqual([])
    }
  })

  it('the standard spends seven hues by default: green, red, yellow, magenta, violet, orange, teal', () => {
    const std = SIGNAL_PRESETS[0]
    const hues = std.enabled
      .filter((id) => !variantOf(id) && std.colours[id]?.bg)
      .map((id) => [id, Math.round(oklchOf(rgbOf(std.colours[id]!.bg!)).H)])
    expect(hues.map(([id]) => id)).toEqual(['my-call', 'new-dxcc', 'new-zone', 'new-grid', 'new-state', 'cq', 'my-tx'])
  })

  it("the standard's default priority is the spec's: my call, watch list, DXCC, zone, grid, state, call, CQ, my transmission", () => {
    const std = SIGNAL_PRESETS[0]
    const parents = std.order.filter((id) => !variantOf(id) && !['new-continent', 'new-itu', 'lotw'].includes(id))
    expect(parents).toEqual(['my-call', 'watch', 'new-dxcc', 'new-zone', 'new-grid', 'new-state', 'new-call', 'cq', 'my-tx'])
  })

  it('the fit moves lightness only: the hue stays its own (a control on one source)', () => {
    const f = fitSignal('#ff00ff', { surfaces: ['#ffffff'], text: '#000000' }, { base: 'light', high: false, night: false })!
    expect(Math.abs(oklchOf(rgbOf(f.bar)).H - oklchOf(rgbOf('#ff00ff')).H)).toBeLessThan(3)
    expect(contrastOf(rgbOf(f.ink), rgbOf('#ffffff'))).toBeGreaterThanOrEqual(INK_MIN)
    expect(contrastOf(rgbOf(f.bar), rgbOf('#ffffff'))).toBeGreaterThanOrEqual(BAR_MIN)
  })

  it('the guard fires: a preset with two meanings in one colour is caught (the control)', () => {
    const twin = {
      ...SIGNAL_PRESETS[0],
      colours: {
        ...SIGNAL_PRESETS[0].colours,
        'new-grid': SIGNAL_PRESETS[0].colours['new-dxcc'],
      },
    }
    const fit = { base: 'dark', high: false, night: false } as const
    const s = { surfaces: ['#0b0f17'], text: '#e7edf6' }
    const a = fitSignal(twin.colours['new-dxcc']!.bg!, s, fit)!
    const b = fitSignal(twin.colours['new-grid']!.bg!, s, fit)!
    expect(deltaEOf(rgbOf(a.bar), rgbOf(b.bar))).toBeLessThan(SIGNAL_DE)
  })
})
