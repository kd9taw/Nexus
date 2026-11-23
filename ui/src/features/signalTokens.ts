// THE SIGNALS ON SCREEN — the colours the highlight list (features/signalHighlights) gives each meaning, fitted
// to the theme and the colour modes on screen, written once per document as custom properties on <html>, where
// the feeds' sheets read them (features/widgets/ft/ftSignals.css).
//
// WHAT IT GUARANTEES
//   · PER MEANING, FIVE TOKENS: `--sig-<id>-bar`, `-ink` and `-wash` are the calm rendering, fitted by the
//     signals module (tokens/signals `fitSignal`) to the theme's own feed surfaces and text in its colour mode
//     (High contrast's floors where it is on); `-fill` and `-fill-ink` are the Classic rendering, the source
//     colour exactly and the preset's own lettering (black unless the preset letters in its own colour), as
//     WSJT-X paints a row. A meaning whose colour no lightness can make readable here gets no calm tokens (the
//     sheet falls back to no bar), and the Settings list says so on its row.
//   · THE COLOUR-VISION MODE remaps the preset's own sources (tokens/signals `withColourVision`); a colour the
//     operator picked by hand is theirs and is not remapped.
//   · THE WATCH LIST'S MEANING has the operator's own colour per entry, so it has no tokens here: the sheet
//     reads the row's own watch colour.
//   · WRITTEN ONLY WHEN SOMETHING CHANGED, and a token no longer given is removed, so a meaning switched off
//     leaves nothing behind. Re-read when the list changes and when <html> changes its theme or a mode.
//   · NOT YET: Night is fitted to Night's own surfaces but not capped at the same theme's daytime lightness, as
//     the guard in tokens/signals.test.ts measures it; the page cannot read the daytime surfaces while Night
//     is on.
import { useLayoutEffect, useState } from 'react'
import { COLOUR_VISION, fitSignal, hexOf, type SignalPreset } from '../tokens/signals'
import { presetOf, useSignalHighlights, type HighlightRow } from './signalHighlights'
import { COLOUR_MODES } from '../tokens/modes'
import { PALETTE_ROLES } from './paletteRoles'

/** The theme and modes on screen, as the fit reads them. */
export interface SignalEnv {
  /** The feed's surfaces (the page, the panel, a raised surface) and its text, as #rrggbb. */
  surfaces: string[]
  text: string
  base: 'dark' | 'light'
  high: boolean
  night: boolean
  colourVision: boolean
}

/** EVERY TOKEN THIS MODULE WRITES, spelled out: the sheet's references to them are checked against this list
 *  (token-refs.test.ts counts a token the code names as one the app sets), and signalTokens.test.tsx holds the
 *  writer to it, so a meaning added to the signals module is written only once it is listed here. */
export const SIGNAL_TOKEN_NAMES: readonly string[] = [
  '--sig-classic-ink',
  '--sig-my-call-bar', '--sig-my-call-ink', '--sig-my-call-wash', '--sig-my-call-fill', '--sig-my-call-fill-ink',
  '--sig-new-dxcc-bar', '--sig-new-dxcc-ink', '--sig-new-dxcc-wash', '--sig-new-dxcc-fill', '--sig-new-dxcc-fill-ink',
  '--sig-new-dxcc-band-bar', '--sig-new-dxcc-band-ink', '--sig-new-dxcc-band-wash', '--sig-new-dxcc-band-fill', '--sig-new-dxcc-band-fill-ink',
  '--sig-new-zone-bar', '--sig-new-zone-ink', '--sig-new-zone-wash', '--sig-new-zone-fill', '--sig-new-zone-fill-ink',
  '--sig-new-zone-band-bar', '--sig-new-zone-band-ink', '--sig-new-zone-band-wash', '--sig-new-zone-band-fill', '--sig-new-zone-band-fill-ink',
  '--sig-new-grid-bar', '--sig-new-grid-ink', '--sig-new-grid-wash', '--sig-new-grid-fill', '--sig-new-grid-fill-ink',
  '--sig-new-grid-band-bar', '--sig-new-grid-band-ink', '--sig-new-grid-band-wash', '--sig-new-grid-band-fill', '--sig-new-grid-band-fill-ink',
  '--sig-new-state-bar', '--sig-new-state-ink', '--sig-new-state-wash', '--sig-new-state-fill', '--sig-new-state-fill-ink',
  '--sig-new-call-bar', '--sig-new-call-ink', '--sig-new-call-wash', '--sig-new-call-fill', '--sig-new-call-fill-ink',
  '--sig-new-call-band-bar', '--sig-new-call-band-ink', '--sig-new-call-band-wash', '--sig-new-call-band-fill', '--sig-new-call-band-fill-ink',
  '--sig-new-continent-bar', '--sig-new-continent-ink', '--sig-new-continent-wash', '--sig-new-continent-fill', '--sig-new-continent-fill-ink',
  '--sig-new-continent-band-bar', '--sig-new-continent-band-ink', '--sig-new-continent-band-wash', '--sig-new-continent-band-fill', '--sig-new-continent-band-fill-ink',
  '--sig-new-itu-bar', '--sig-new-itu-ink', '--sig-new-itu-wash', '--sig-new-itu-fill', '--sig-new-itu-fill-ink',
  '--sig-new-itu-band-bar', '--sig-new-itu-band-ink', '--sig-new-itu-band-wash', '--sig-new-itu-band-fill', '--sig-new-itu-band-fill-ink',
  '--sig-cq-bar', '--sig-cq-ink', '--sig-cq-wash', '--sig-cq-fill', '--sig-cq-fill-ink',
  '--sig-my-tx-bar', '--sig-my-tx-ink', '--sig-my-tx-wash', '--sig-my-tx-fill', '--sig-my-tx-fill-ink',
  '--sig-lotw-bar', '--sig-lotw-ink', '--sig-lotw-wash', '--sig-lotw-fill', '--sig-lotw-fill-ink',
]

/** Lettering on a Classic fill when the preset names none: WSJT-X's black. */
const CLASSIC_INK = '#000000'

/** The tokens for the list on screen (see the header). Pure. */
export function signalTokens(rows: readonly HighlightRow[], preset: SignalPreset, env: SignalEnv): Record<string, string> {
  // The lettering a Classic fill takes where nothing names its own (the watch list's colours).
  const out: Record<string, string> = { '--sig-classic-ink': CLASSIC_INK }
  for (const row of rows) {
    if (!row.enabled || row.id === 'watch' || row.colour == null) continue
    const given = preset.colours[row.id]
    const cv = !row.own && env.colourVision ? COLOUR_VISION[row.id] : undefined
    const source = row.own ? row.colour : (cv?.bg ?? cv?.fg ?? row.colour)
    const lettering = row.own ? undefined : cv ? cv.fg : given?.bg ? given.fg : undefined
    const name = (part: string) => `--sig-${row.id}-${part}`
    const fit = fitSignal(source, { surfaces: env.surfaces, text: env.text }, { base: env.base, high: env.high, night: env.night })
    if (fit) {
      out[name('bar')] = fit.bar
      out[name('ink')] = fit.ink
      out[name('wash')] = fit.wash
    }
    // A preset that letters a meaning in its own colour with no fill (WSJT-X's LoTW) paints no fill in Classic either.
    const fillless = !row.own && !cv && given != null && given.bg == null && given.fg != null
    out[name('fill')] = fillless ? 'transparent' : source
    out[name('fill-ink')] = fillless ? source : (lettering ?? CLASSIC_INK)
  }
  return out
}

/** A computed colour (`rgb(…)`, `rgba(…)`, `color(srgb …)` or a hex) as #rrggbb, or null. */
export function hexOfComputed(v: string): string | null {
  const s = v.trim()
  if (/^#[0-9a-f]{6}$/i.test(s)) return s.toLowerCase()
  const rgb = /^rgba?\(\s*([\d.]+)[ ,]+([\d.]+)[ ,]+([\d.]+)/i.exec(s)
  if (rgb) return hexOf([Number(rgb[1]), Number(rgb[2]), Number(rgb[3])])
  const srgb = /^color\(srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)/i.exec(s)
  if (srgb) return hexOf([Number(srgb[1]) * 255, Number(srgb[2]) * 255, Number(srgb[3]) * 255])
  return null
}

/** The theme on screen, read from the page through a probe that paints each token; null where the page cannot
 *  say (a test host with no sheet). */
function envOnScreen(): SignalEnv | null {
  const html = document.documentElement
  const probe = document.createElement('span')
  probe.style.cssText = 'position:absolute;visibility:hidden;pointer-events:none'
  document.body.appendChild(probe)
  const paint = (token: string) => {
    probe.style.backgroundColor = `var(${token})`
    return hexOfComputed(getComputedStyle(probe).backgroundColor)
  }
  const surfaces = ['--bg', '--panel', '--bg-elev'].map(paint)
  const text = paint('--text')
  probe.remove()
  if (surfaces.some((c) => c == null) || text == null) return null
  return {
    surfaces: surfaces as string[],
    text,
    base: html.getAttribute('data-theme') === 'light' ? 'light' : 'dark',
    high: html.getAttribute('data-contrast') === 'high',
    night: html.getAttribute('data-night') === '1',
    colourVision: html.getAttribute('data-colour-vision') === '1',
  }
}

/** The attributes on <html> that change the theme's colours (see `useSignalTokens`). */
const LOOK_ATTRS = ['data-theme', 'data-skin', ...COLOUR_MODES.map((m) => m.attr), ...PALETTE_ROLES.map((r) => r.attr)]

/** The tokens this document last wrote. */
let written: Record<string, string> = {}

/** Write `next` on <html>, changing only what changed (see the header). */
function apply(next: Record<string, string>): void {
  const style = document.documentElement.style
  for (const k of Object.keys(written)) if (!(k in next)) style.removeProperty(k)
  for (const [k, v] of Object.entries(next)) if (written[k] !== v) style.setProperty(k, v)
  written = next
}

;(globalThis as { __nexusTestResets?: Set<() => void> }).__nexusTestResets?.add(() => {
  written = {}
})

/** The one writer of the signal tokens, mounted once by App (see the header). */
export function useSignalTokens(): void {
  const { rows, preset } = useSignalHighlights()
  // Bumped whenever <html> changes an attribute that changes the feed's surfaces or text: the theme, a skin, a colour
  // mode, a colour role. Only those: a window resize restamps others (the viewport class) many times a second.
  const [look, setLook] = useState(0)
  useLayoutEffect(() => {
    if (typeof MutationObserver === 'undefined') return
    const mo = new MutationObserver(() => setLook((n) => n + 1))
    mo.observe(document.documentElement, { attributes: true, attributeFilter: LOOK_ATTRS })
    return () => mo.disconnect()
  }, [])
  const key = rows.map((r) => `${r.id}:${r.enabled ? 1 : 0}:${r.colour ?? ''}:${r.own ? 1 : 0}`).join('|')
  useLayoutEffect(() => {
    const env = envOnScreen()
    if (!env) return
    apply(signalTokens(rows, presetOf(preset), env))
    // `rows` is read through `key`, which says everything about it that the tokens depend on.
  }, [key, preset, look])
}
