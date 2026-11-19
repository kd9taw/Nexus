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
//   · under the colour-vision mode, each remapped meaning apart from every meaning on by default,
//     remapped or not, to a deutan, protan and tritan eye (0.06), and the mode's own lettering
//     readable on its own fills;
//   · under the colour-vision mode, no other preset worse than it measured before the remap was
//     re-fitted (CV_BASELINE, a fixed record);
//   · at Night, never brighter than the same theme by day (the fit's cap; a fit the cap forbids fails);
//   · the Classic fill letters at 4.5:1 (7:1 under High contrast) in the preset's own lettering.
//
// KNOWN FAILURES. Colour values are a design decision, not this test's: a combination that misses a
// floor today is listed in KNOWN_FAILING (by a stable key) with the reason and its bound (the worst
// value and the palette-mode count measured), and the test fails on any failure NOT in the list, on a
// listed one that got worse than its bound, and on a listed one that no longer fails, so the list can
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
              // Each remapped meaning against EVERY meaning on by default, remapped or not (its own
              // on-band tint apart: that pair is one hue by design, and the tags tell them apart).
              if (cv && !related(a, b) && (REMAPPED.includes(a) || REMAPPED.includes(b))) {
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
  // The colour-vision mode's own fills, which it lays over whichever preset is picked: its lettering
  // on each (white where the remap says so, black otherwise). Once, not per preset: they are the same.
  for (const high of [false, true]) {
    for (const [id, src] of Object.entries(COLOUR_VISION)) {
      if (!src?.bg) continue
      const min = high ? INK_MIN_HIGH : INK_MIN
      const c = contrastOf(rgbOf(src.fg ?? '#000000'), rgbOf(src.bg))
      if (c < min)
        add(
          `colour-vision${high ? ' high' : ''} classic fill: ${id}`,
          `classic colour-vision${high ? ' high contrast' : ''}: ${id} letters ${src.fg ?? '#000000'} on ${src.bg} = ${c.toFixed(2)}:1 < ${min}:1`,
          c,
        )
    }
  }
  return [...out.values()]
}

/** Combinations that miss a floor with today's values, grouped by preset, each group with why it is left
 *  for a design decision. Each carries its BOUND: the worst value measured when it was listed (a
 *  contrast ratio, or a ΔE) and in how many palette-modes it failed. A listed combination that gets
 *  worse by more than BOUND_SLACK, or fails in more palette-modes, fails the test like a new failure;
 *  run with SIGNALS_REPORT=1 for every measured number. */
const KNOWN_FAILING: Readonly<Record<string, { worst: number; count: number }>> = {
  // The standard, and the standard under the colour-vision mode, clear every floor: they have no entry
  // here but these two, and a guard below keeps it so.
  // The standard's magenta and crimson are WSJT-X's own fills, copied value for value so the Classic
  // highlighting is the one WSJT-X operators know; black letters on those two read under 7:1.
  'nexus high classic fill: new-continent': { worst: 5.4322, count: 1 },
  'nexus high classic fill: new-dxcc': { worst: 6.696, count: 1 },
  // WSJT-X's own table, value for value: its collisions are WSJT-X's.
  'wsjtx: my-call vs new-continent': { worst: 0.0805, count: 12 },
  'wsjtx: my-call vs new-continent-band': { worst: 0.0947, count: 12 },
  'wsjtx: new-continent vs the transmit red': { worst: 0.0791, count: 40 },
  'wsjtx: new-dxcc-band vs new-continent-band': { worst: 0.0669, count: 52 },
  'wsjtx: new-zone vs my-tx': { worst: 0.0579, count: 12 },
  'wsjtx: new-zone vs new-zone-band': { worst: 0.0293, count: 5 },
  'wsjtx: new-zone-band vs my-tx': { worst: 0.0504, count: 12 },
  'wsjtx: new-zone-band vs the accent': { worst: 0.0676, count: 4 },
  // WSJT-X's table under the colour-vision mode. The first is its own crimson (new continent) beside
  // the mode's deep green CQ, which a protan eye reads as two dark colours in the dark themes.
  'wsjtx colour-vision: new-continent vs cq (protan)': { worst: 0.0112, count: 39 },
  'wsjtx colour-vision: new-continent vs the transmit red': { worst: 0.0791, count: 40 },
  'wsjtx colour-vision: new-zone vs my-tx': { worst: 0.0579, count: 12 },
  'wsjtx colour-vision: new-zone vs new-zone-band': { worst: 0.0293, count: 5 },
  'wsjtx colour-vision: new-zone-band vs my-tx': { worst: 0.0504, count: 12 },
  'wsjtx colour-vision: new-zone-band vs the accent': { worst: 0.0676, count: 4 },
  // WSJT-X's exact fills under the High-contrast lettering floor.
  'wsjtx high classic fill: new-continent': { worst: 5.4322, count: 1 },
  'wsjtx high classic fill: new-dxcc': { worst: 6.696, count: 1 },
  // WSJT-X's Default 2 table, value for value: its collisions are WSJT-X's.
  'wsjtx-2: cq vs the accent': { worst: 0.0573, count: 12 },
  'wsjtx-2: my-call vs new-call-band': { worst: 0.0984, count: 12 },
  'wsjtx-2: my-call vs new-itu': { worst: 0.0838, count: 12 },
  'wsjtx-2: my-call vs new-itu-band': { worst: 0.0541, count: 12 },
  'wsjtx-2: new-call-band vs the accent': { worst: 0.0994, count: 2 },
  'wsjtx-2: new-dxcc vs new-call-band': { worst: 0.0768, count: 12 },
  'wsjtx-2: new-dxcc vs new-dxcc-band': { worst: 0.0096, count: 12 },
  'wsjtx-2: new-dxcc vs new-grid-band': { worst: 0.0905, count: 12 },
  'wsjtx-2: new-dxcc vs new-zone': { worst: 0.0, count: 12 },
  'wsjtx-2: new-dxcc vs new-zone-band': { worst: 0.0714, count: 12 },
  'wsjtx-2: new-dxcc-band vs new-call-band': { worst: 0.0764, count: 52 },
  'wsjtx-2: new-dxcc-band vs new-grid-band': { worst: 0.0815, count: 12 },
  'wsjtx-2: new-dxcc-band vs new-zone': { worst: 0.0096, count: 12 },
  'wsjtx-2: new-dxcc-band vs new-zone-band': { worst: 0.0624, count: 12 },
  'wsjtx-2: new-grid vs my-tx': { worst: 0.094, count: 52 },
  'wsjtx-2: new-grid vs the accent': { worst: 0.0978, count: 2 },
  'wsjtx-2: new-grid-band vs cq': { worst: 0.0856, count: 12 },
  'wsjtx-2: new-grid-band vs the accent': { worst: 0.0555, count: 4 },
  'wsjtx-2: new-itu vs the accent': { worst: 0.0467, count: 20 },
  'wsjtx-2: new-itu-band vs cq': { worst: 0.0887, count: 52 },
  'wsjtx-2: new-itu-band vs the accent': { worst: 0.0775, count: 16 },
  'wsjtx-2: new-zone vs new-call-band': { worst: 0.0768, count: 12 },
  'wsjtx-2: new-zone vs new-grid-band': { worst: 0.0905, count: 12 },
  'wsjtx-2: new-zone-band vs cq': { worst: 0.058, count: 12 },
  'wsjtx-2: new-zone-band vs new-call-band': { worst: 0.0849, count: 12 },
  'wsjtx-2: new-zone-band vs new-grid-band': { worst: 0.0568, count: 12 },
  'wsjtx-2: new-zone-band vs the accent': { worst: 0.0543, count: 8 },
  // WSJT-X's Default 2 under the colour-vision mode. The first is its own pink (new continent) beside
  // the mode's blue to a protan eye, in one palette-mode.
  'wsjtx-2 colour-vision: my-call vs new-continent (protan)': { worst: 0.0575, count: 1 },
  'wsjtx-2 colour-vision: new-call-band vs the accent': { worst: 0.0994, count: 2 },
  'wsjtx-2 colour-vision: new-itu vs the accent': { worst: 0.0467, count: 20 },
  'wsjtx-2 colour-vision: new-itu-band vs the accent': { worst: 0.0775, count: 16 },
  'wsjtx-2 colour-vision: new-zone vs new-call-band': { worst: 0.0768, count: 12 },
  'wsjtx-2 colour-vision: new-zone-band vs new-call-band': { worst: 0.0849, count: 12 },
  'wsjtx-2 colour-vision: new-zone-band vs the accent': { worst: 0.0543, count: 8 },
  // WSJT-X's Default 2 dark-red lettering on its own fills.
  'wsjtx-2 classic fill: cq': { worst: 4.3978, count: 1 },
  'wsjtx-2 classic fill: new-continent': { worst: 2.8951, count: 1 },
  'wsjtx-2 classic fill: new-continent-band': { worst: 3.6502, count: 1 },
  'wsjtx-2 classic fill: new-grid': { worst: 4.121, count: 1 },
  'wsjtx-2 classic fill: new-itu': { worst: 3.6488, count: 1 },
  'wsjtx-2 classic fill: new-zone': { worst: 3.1223, count: 1 },
  'wsjtx-2 classic fill: new-zone-band': { worst: 3.2355, count: 1 },
  // WSJT-X's Default 2 fills under the High-contrast lettering floor.
  'wsjtx-2 high classic fill: cq': { worst: 4.3978, count: 1 },
  'wsjtx-2 high classic fill: my-call': { worst: 6.1819, count: 1 },
  'wsjtx-2 high classic fill: new-call': { worst: 5.9168, count: 1 },
  'wsjtx-2 high classic fill: new-call-band': { worst: 6.6085, count: 1 },
  'wsjtx-2 high classic fill: new-continent': { worst: 2.8951, count: 1 },
  'wsjtx-2 high classic fill: new-continent-band': { worst: 3.6502, count: 1 },
  'wsjtx-2 high classic fill: new-grid': { worst: 4.121, count: 1 },
  'wsjtx-2 high classic fill: new-grid-band': { worst: 5.3366, count: 1 },
  'wsjtx-2 high classic fill: new-itu': { worst: 3.6488, count: 1 },
  'wsjtx-2 high classic fill: new-itu-band': { worst: 5.2032, count: 1 },
  'wsjtx-2 high classic fill: new-zone': { worst: 3.1223, count: 1 },
  'wsjtx-2 high classic fill: new-zone-band': { worst: 3.2355, count: 1 },
  // GridTracker's column colours, value for value: several of its columns share one colour.
  'gridtracker: cq vs my-tx': { worst: 0.088, count: 12 },
  'gridtracker: new-dxcc vs my-tx': { worst: 0.0884, count: 12 },
  'gridtracker: new-dxcc-band vs my-tx': { worst: 0.0651, count: 12 },
  'gridtracker: new-dxcc-band vs new-zone': { worst: 0.0919, count: 52 },
  'gridtracker: new-dxcc-band vs new-zone-band': { worst: 0.0919, count: 12 },
  'gridtracker: new-dxcc-band vs the accent': { worst: 0.0568, count: 4 },
  'gridtracker: new-grid vs new-grid-band': { worst: 0.006, count: 12 },
  'gridtracker: new-grid-band vs the accent': { worst: 0.0882, count: 2 },
  'gridtracker: new-state vs cq': { worst: 0.0, count: 52 },
  'gridtracker: new-state vs my-tx': { worst: 0.088, count: 12 },
  'gridtracker: new-zone vs new-grid-band': { worst: 0.0961, count: 12 },
  'gridtracker: new-zone vs new-zone-band': { worst: 0.0, count: 12 },
  'gridtracker: new-zone vs the accent': { worst: 0.0323, count: 4 },
  'gridtracker: new-zone-band vs new-grid-band': { worst: 0.0961, count: 52 },
  'gridtracker: new-zone-band vs the accent': { worst: 0.0699, count: 4 },
  // GridTracker's colours under the colour-vision mode.
  'gridtracker colour-vision: new-state vs my-tx': { worst: 0.088, count: 12 },
  'gridtracker colour-vision: new-zone vs new-zone-band': { worst: 0.0, count: 12 },
  'gridtracker colour-vision: new-zone vs the accent': { worst: 0.0323, count: 4 },
  'gridtracker colour-vision: new-zone-band vs the accent': { worst: 0.0699, count: 4 },
  // Nexus's need colours before the standard, value for value: the collisions the standard exists to remove.
  'nexus-classic: new-dxcc-band vs my-tx': { worst: 0.0565, count: 12 },
  'nexus-classic: new-dxcc-band vs new-grid-band': { worst: 0.0, count: 52 },
  'nexus-classic: new-dxcc-band vs new-zone-band': { worst: 0.0, count: 52 },
  'nexus-classic: new-grid vs cq': { worst: 0.034, count: 52 },
  'nexus-classic: new-grid vs new-state': { worst: 0.0428, count: 52 },
  'nexus-classic: new-grid vs the accent': { worst: 0.0978, count: 2 },
  'nexus-classic: new-grid-band vs my-tx': { worst: 0.0565, count: 12 },
  'nexus-classic: new-state vs cq': { worst: 0.0761, count: 52 },
  'nexus-classic: new-state vs the accent': { worst: 0.0509, count: 12 },
  'nexus-classic: new-zone vs the accent': { worst: 0.0556, count: 2 },
  'nexus-classic: new-zone-band vs my-tx': { worst: 0.0565, count: 12 },
  'nexus-classic: new-zone-band vs new-grid-band': { worst: 0.0, count: 52 },
  // The old need colours under the colour-vision mode.
  'nexus-classic colour-vision: new-state vs the accent': { worst: 0.0509, count: 12 },
  'nexus-classic colour-vision: new-zone vs the accent': { worst: 0.0556, count: 2 },
  'nexus-classic colour-vision: new-zone-band vs my-tx': { worst: 0.0565, count: 12 },
  // The old need colours as Classic fills under the High-contrast lettering floor.
  'nexus-classic high classic fill: my-call': { worst: 5.2485, count: 1 },
  'nexus-classic high classic fill: new-dxcc': { worst: 6.2257, count: 1 },
}


/** THE OTHER PRESETS UNDER THE COLOUR-VISION MODE, AS THEY MEASURED BEFORE THE REMAP WAS RE-FITTED. The
 *  remap is chosen against the standard, but the mode lays it over whichever preset is picked, so a
 *  remap that suits the standard can land on another preset's own colours (a green on WSJT-X's new
 *  call, a pink on its new continent). This is the record of every pair that missed a floor in those
 *  presets under the remap this one replaced: the worst value and the palette-mode count. A remap may
 *  improve on it and may never loosen it: a pair not recorded here may not fail, and a recorded pair
 *  may not measure lower or fail in more palette-modes. It is a fixed record, not a list to
 *  regenerate: only a decision to accept a worse colour-vision mode for another preset edits it.
 *  (A remapped meaning against a meaning the remap leaves alone, to a colour-deficient eye, was not
 *  measured when this was recorded; those pairs are held by KNOWN_FAILING alone.) */
const CV_BASELINE: Readonly<Record<string, { worst: number; count: number }>> = {
  'wsjtx colour-vision: cq vs the accent': { worst: 0.093, count: 4 },
  'wsjtx colour-vision: my-call vs cq (tritan)': { worst: 0.0561, count: 10 },
  'wsjtx colour-vision: my-call vs the accent': { worst: 0.0099, count: 8 },
  'wsjtx colour-vision: new-continent vs the transmit red': { worst: 0.0791, count: 40 },
  'wsjtx colour-vision: new-dxcc vs cq (deutan)': { worst: 0.0529, count: 12 },
  'wsjtx colour-vision: new-dxcc vs new-continent-band': { worst: 0.0214, count: 12 },
  'wsjtx colour-vision: new-dxcc vs the transmit red': { worst: 0.1436, count: 40 },
  'wsjtx colour-vision: new-dxcc-band vs new-continent-band': { worst: 0.0864, count: 12 },
  'wsjtx colour-vision: new-dxcc-band vs the accent': { worst: 0.0691, count: 4 },
  'wsjtx colour-vision: new-zone vs my-tx': { worst: 0.0579, count: 12 },
  'wsjtx colour-vision: new-zone vs new-zone-band': { worst: 0.0293, count: 5 },
  'wsjtx colour-vision: new-zone-band vs my-tx': { worst: 0.0504, count: 12 },
  'wsjtx colour-vision: new-zone-band vs the accent': { worst: 0.0676, count: 4 },
  'wsjtx-2 colour-vision: cq vs the accent': { worst: 0.093, count: 4 },
  'wsjtx-2 colour-vision: my-call vs cq (tritan)': { worst: 0.0561, count: 10 },
  'wsjtx-2 colour-vision: my-call vs new-itu': { worst: 0.0723, count: 12 },
  'wsjtx-2 colour-vision: my-call vs new-itu-band': { worst: 0.0869, count: 12 },
  'wsjtx-2 colour-vision: my-call vs the accent': { worst: 0.0099, count: 8 },
  'wsjtx-2 colour-vision: new-call vs cq': { worst: 0.0922, count: 12 },
  'wsjtx-2 colour-vision: new-call-band vs cq': { worst: 0.0445, count: 12 },
  'wsjtx-2 colour-vision: new-call-band vs the accent': { worst: 0.0994, count: 2 },
  'wsjtx-2 colour-vision: new-dxcc vs cq (deutan)': { worst: 0.0529, count: 12 },
  'wsjtx-2 colour-vision: new-dxcc vs my-tx': { worst: 0.021, count: 12 },
  'wsjtx-2 colour-vision: new-dxcc vs the transmit red': { worst: 0.1436, count: 40 },
  'wsjtx-2 colour-vision: new-dxcc-band vs my-tx': { worst: 0.0685, count: 52 },
  'wsjtx-2 colour-vision: new-dxcc-band vs new-grid-band': { worst: 0.0768, count: 52 },
  'wsjtx-2 colour-vision: new-dxcc-band vs new-zone-band': { worst: 0.0927, count: 12 },
  'wsjtx-2 colour-vision: new-dxcc-band vs the accent': { worst: 0.0691, count: 4 },
  'wsjtx-2 colour-vision: new-grid vs the transmit red': { worst: 0.0774, count: 40 },
  'wsjtx-2 colour-vision: new-grid-band vs the accent': { worst: 0.0749, count: 6 },
  'wsjtx-2 colour-vision: new-itu vs the accent': { worst: 0.0467, count: 20 },
  'wsjtx-2 colour-vision: new-itu-band vs the accent': { worst: 0.0775, count: 16 },
  'wsjtx-2 colour-vision: new-zone vs new-call-band': { worst: 0.0768, count: 12 },
  'wsjtx-2 colour-vision: new-zone-band vs new-call-band': { worst: 0.0849, count: 12 },
  'wsjtx-2 colour-vision: new-zone-band vs new-grid-band': { worst: 0.055, count: 12 },
  'wsjtx-2 colour-vision: new-zone-band vs the accent': { worst: 0.0543, count: 8 },
  'gridtracker colour-vision: cq vs the accent': { worst: 0.093, count: 4 },
  'gridtracker colour-vision: my-call vs cq (tritan)': { worst: 0.0561, count: 10 },
  'gridtracker colour-vision: my-call vs the accent': { worst: 0.0099, count: 8 },
  'gridtracker colour-vision: new-dxcc vs cq (deutan)': { worst: 0.0529, count: 12 },
  'gridtracker colour-vision: new-dxcc vs the transmit red': { worst: 0.1436, count: 40 },
  'gridtracker colour-vision: new-dxcc-band vs new-grid-band': { worst: 0.0768, count: 52 },
  'gridtracker colour-vision: new-dxcc-band vs new-zone': { worst: 0.0455, count: 52 },
  'gridtracker colour-vision: new-dxcc-band vs new-zone-band': { worst: 0.0455, count: 52 },
  'gridtracker colour-vision: new-dxcc-band vs the accent': { worst: 0.0691, count: 4 },
  'gridtracker colour-vision: new-grid vs the transmit red': { worst: 0.0774, count: 40 },
  'gridtracker colour-vision: new-grid-band vs the accent': { worst: 0.0749, count: 6 },
  'gridtracker colour-vision: new-state vs cq': { worst: 0.0593, count: 12 },
  'gridtracker colour-vision: new-state vs my-tx': { worst: 0.088, count: 12 },
  'gridtracker colour-vision: new-zone vs new-grid-band': { worst: 0.0737, count: 52 },
  'gridtracker colour-vision: new-zone vs new-zone-band': { worst: 0.0, count: 12 },
  'gridtracker colour-vision: new-zone vs the accent': { worst: 0.0323, count: 4 },
  'gridtracker colour-vision: new-zone-band vs new-grid-band': { worst: 0.0737, count: 12 },
  'gridtracker colour-vision: new-zone-band vs the accent': { worst: 0.0699, count: 4 },
  'nexus-classic colour-vision: cq vs the accent': { worst: 0.093, count: 4 },
  'nexus-classic colour-vision: my-call vs cq (tritan)': { worst: 0.0561, count: 10 },
  'nexus-classic colour-vision: my-call vs the accent': { worst: 0.0099, count: 8 },
  'nexus-classic colour-vision: new-dxcc vs cq (deutan)': { worst: 0.0529, count: 12 },
  'nexus-classic colour-vision: new-dxcc vs the transmit red': { worst: 0.1436, count: 40 },
  'nexus-classic colour-vision: new-dxcc-band vs new-grid-band': { worst: 0.0768, count: 52 },
  'nexus-classic colour-vision: new-dxcc-band vs the accent': { worst: 0.0691, count: 4 },
  'nexus-classic colour-vision: new-grid vs the transmit red': { worst: 0.0774, count: 40 },
  'nexus-classic colour-vision: new-grid-band vs my-tx': { worst: 0.0768, count: 12 },
  'nexus-classic colour-vision: new-grid-band vs the accent': { worst: 0.0749, count: 6 },
  'nexus-classic colour-vision: new-state vs cq': { worst: 0.0356, count: 12 },
  'nexus-classic colour-vision: new-state vs the accent': { worst: 0.0509, count: 12 },
  'nexus-classic colour-vision: new-zone vs the accent': { worst: 0.0556, count: 2 },
  'nexus-classic colour-vision: new-zone-band vs my-tx': { worst: 0.0565, count: 12 },
  'nexus-classic colour-vision: new-zone-band vs new-grid': { worst: 0.0688, count: 12 },
  'nexus-classic colour-vision: new-zone-band vs new-grid-band': { worst: 0.0607, count: 12 },
}
/** The recorded values are rounded to four places. */
const BASELINE_ROUNDING = 0.0001
const isOtherPresetCv = (key: string) => key.includes(' colour-vision: ') && !key.startsWith('nexus colour-vision: ')
/** A colour-deficient-eye pair with a meaning the remap leaves alone: measured only since the baseline was recorded. */
function isWidenedPair(key: string): boolean {
  const m = /: (.+) vs (.+) \((?:deutan|protan|tritan)\)$/.exec(key)
  return !!m && !(REMAPPED.includes(m[1] as SignalId) && REMAPPED.includes(m[2] as SignalId))
}
function looserThanBaseline(found: Problem[]): string[] {
  const out: string[] = []
  for (const p of found) {
    if (!isOtherPresetCv(p.key) || isWidenedPair(p.key)) continue
    const b = CV_BASELINE[p.key]
    if (!b) out.push(`${p.key}: fails now and did not before (${p.worst})`)
    else {
      if (p.value < b.worst - BASELINE_ROUNDING) out.push(`${p.key}: worst ${p.value.toFixed(4)}, was ${b.worst} (${p.worst})`)
      if (p.count > b.count) out.push(`${p.key}: fails in ${p.count} palette-modes, was ${b.count}`)
    }
  }
  return out
}

/** How far a listed combination's worst value may fall below its bound before it counts as worse. */
const BOUND_SLACK = 0.01
const unlisted = (found: Problem[]) =>
  found.filter((p) => !(p.key in KNOWN_FAILING)).map((p) => `${p.key} (${p.count} palette-modes; worst: ${p.worst})`)
function beyondBound(found: Problem[]): string[] {
  const out: string[] = []
  for (const p of found) {
    const b = KNOWN_FAILING[p.key]
    if (!b) continue
    if (p.value < b.worst - BOUND_SLACK) out.push(`${p.key}: worst ${p.value.toFixed(3)}, bound ${b.worst} (${p.worst})`)
    if (p.count > b.count) out.push(`${p.key}: fails in ${p.count} palette-modes, bound ${b.count}`)
  }
  return out
}

describe('the signals fitted to every palette, preset and colour mode', () => {
  const found = problems()
  if (process.env.SIGNALS_REPORT) for (const p of found) console.log(`${p.key} | ${p.count} | ${p.value} | ${p.worst}`)

  it('every palette is swept in its four modes, every preset with the colour-vision mode off and on', () => {
    expect(PALETTES.length).toBeGreaterThanOrEqual(12)
    expect(PALETTES.flatMap(modesOf)).toHaveLength(PALETTES.length * 4)
    expect(SIGNAL_PRESETS.map((p) => p.id)).toEqual(['nexus', 'wsjtx', 'wsjtx-2', 'gridtracker', 'nexus-classic'])
  })

  it('clears every floor, but for the known failures', () => {
    expect(unlisted(found)).toEqual([])
  })

  it('no known failure got worse than its bound, in value or in how many palette-modes', () => {
    expect(beyondBound(found)).toEqual([])
  })

  it('the standard clears every floor, colour-vision mode off and on: its only known failures are the two WSJT-X fills it copies', () => {
    const own = Object.keys(KNOWN_FAILING).filter((k) => /^nexus[: ]/.test(k))
    expect(own).toEqual(['nexus high classic fill: new-continent', 'nexus high classic fill: new-dxcc'])
  })

  it('the colour-vision remap loosens no other preset: no pair worse than the recorded baseline, and none newly failing', () => {
    expect(looserThanBaseline(found)).toEqual([])
  })

  it('the baseline guard fires: a recorded pair measured lower, in more palette-modes, or not recorded at all is caught (the control)', () => {
    const key = 'wsjtx colour-vision: new-zone vs my-tx'
    const b = CV_BASELINE[key]
    const at = (value: number, count: number, k = key): Problem[] => [{ key: k, count, worst: 'planted', value }]
    expect(looserThanBaseline(at(b.worst, b.count))).toEqual([])
    expect(looserThanBaseline(at(b.worst - 0.001, b.count))).toHaveLength(1)
    expect(looserThanBaseline(at(b.worst, b.count + 1))).toHaveLength(1)
    expect(looserThanBaseline(at(0.05, 1, 'wsjtx colour-vision: cq vs new-itu'))).toHaveLength(1)
    // The standard's own pairs and the pairs measured only since the record are not this guard's.
    expect(looserThanBaseline(at(0.05, 1, 'nexus colour-vision: cq vs my-tx'))).toEqual([])
    expect(looserThanBaseline(at(0.01, 1, 'wsjtx colour-vision: new-continent vs cq (protan)'))).toEqual([])
  })

  it('every known failure still fails (fixed ones leave the list)', () => {
    const keys = new Set(found.map((p) => p.key))
    expect(Object.keys(KNOWN_FAILING).filter((k) => !keys.has(k))).toEqual([])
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
