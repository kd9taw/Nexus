// THE BAND-PLAN TINTS, HELD APART FROM EVERY SIGNAL COLOUR, IN EVERY PALETTE AND COLOUR MODE.
//
// The band-plan bar under a VFO tints its CW, DATA and PHONE segments (--plan-cw, --plan-data,
// --plan-phone) and letters their names in --plan-ink. They are categories, not states, so they must
// never be mistaken for a colour that means something. Generated, not hand-listed: every palette the
// operator can pick (tokens/palette.ts PALETTES), each in its base's four modes (day and Night, normal
// and High contrast), with every token resolved from the real sheet by the shared cascade resolver:
//   · the names letter readably on their own tint: 4.5:1, 7:1 under High contrast;
//   · the three tints are apart from each other (ΔE 0.1), so a segment is told from its neighbour;
//   · each tint is apart from the transmit red (ΔE 0.15), from every chromatic
//     signal colour drawn in the radio area beside it (receive, the meter and state zones, the alerts,
//     signal strength, the band forecast) and from every meaning the standard signal preset has on by
//     default (0.1). A grey signal (no chroma) is not a hue, and the tints are not held apart from it:
//     a printed name tells a segment from it.
// NOT HELD: the distance from each palette's ACCENT. The skins' accents span the whole hue circle
// (cyan, blue, violet, teal, sand), so three tints that cleared every accent would have to be greys.
// The accent is never a fill on the bar and every segment prints its name; PLAN_REPORT prints the
// distance so a palette pass can see it.
// Set PLAN_REPORT=1 to print the nearest colour to each tint, per mode.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { BASE_MODES, expandWith, parseRules, rootTokensFrom, toRgb, type Mode } from '../cssCascade'
import { PALETTES, type Palette } from './palette'
import { DEFAULT_PRESET, INK_MIN, INK_MIN_HIGH, SIGNAL_DE, TX_DE, contrastOf, deltaEOf, hexOf, isSignalToken, oklchOf, rgbOf } from './signals'

const blank = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
const RAW = readFileSync(new URL('../styles.css', import.meta.url), 'utf8')
const PANES = readFileSync(new URL('../cockpit-panes.css', import.meta.url), 'utf8')
const RULES = parseRules(blank(RAW) + '\n' + blank(PANES))

const TINTS = ['--plan-cw', '--plan-data', '--plan-phone'] as const
/** The signal tokens drawn in the radio area beside the bar: receive, the meter and state zones, the
 *  alerts, signal strength and the band's forecast. The feeds' need colours are held through the
 *  standard preset's meanings (PRESET_ON), the colours the Signals module re-points them to. */
//  `--state-pending` is left out: it is the dim text colour ("no verdict yet"), never a hue.
const RADIO_AREA = ['--rx', '--state-', '--alert-', '--snr-', '--band-open', '--band-marginal', '--on-air-']
/** A colour with less chroma than this is a grey, not a hue. */
const GREY_CHROMA = 0.04

function modesOf(p: Palette): { mode: Mode; high: boolean }[] {
  return BASE_MODES.filter((b) => b.startsWith(p.base)).map((b) => ({
    mode: (p.id === 'dark' || p.id === 'light' ? b : `${b} skin=${p.id}`) as Mode,
    high: b.endsWith('-high'),
  }))
}

function resolver(mode: Mode) {
  const raw = rootTokensFrom(RULES, mode)
  const at = (token: string): string | null => {
    const c = toRgb(expandWith(raw, `var(${token})`), [0, 0, 0])
    return c ? hexOf(c as unknown as readonly [number, number, number]) : null
  }
  return { raw, at }
}

const chromatic = (hex: string) => oklchOf(rgbOf(hex)).C >= GREY_CHROMA
const PRESET_ON: (readonly [string, string])[] = DEFAULT_PRESET.enabled.flatMap((id) => {
  const c = DEFAULT_PRESET.colours[id]?.bg ?? DEFAULT_PRESET.colours[id]?.fg
  return c ? [[`signal ${id}`, c] as const] : []
})

describe('the band-plan tints', () => {
  it('are declared in both themes', () => {
    for (const mode of ['dark', 'light'] as Mode[]) {
      const { at } = resolver(mode)
      for (const t of [...TINTS, '--plan-ink']) expect(at(t), `${mode}: ${t}`).not.toBeNull()
    }
  })

  it('letter, separate and stay clear of every signal colour, in every palette and colour mode', () => {
    const fails: string[] = []
    let measured = 0
    for (const palette of PALETTES) {
      for (const { mode, high } of modesOf(palette)) {
        const { raw, at } = resolver(mode)
        const where = `${palette.id} ${mode.split(' ')[0]}`
        const tints = TINTS.map((t) => [t, at(t)!] as const)
        const ink = at('--plan-ink')!
        const floor = high ? INK_MIN_HIGH : INK_MIN
        const others: (readonly [string, string, number])[] = [
          ['--tx', at('--tx')!, TX_DE],
          ...[...raw.keys()]
            .filter((k) => isSignalToken(k) && k !== '--state-pending' && RADIO_AREA.some((p) => k.startsWith(p)))
            .map((k) => [k, at(k)] as const)
            .filter((x): x is readonly [string, string] => !!x[1] && chromatic(x[1]))
            .map(([k, c]) => [k, c, SIGNAL_DE] as const),
          ...PRESET_ON.filter(([, c]) => chromatic(c)).map(([k, c]) => [k, c, SIGNAL_DE] as const),
        ]
        for (const [t, c] of tints) {
          measured++
          const ratio = contrastOf(rgbOf(ink), rgbOf(c))
          if (ratio < floor) fails.push(`${where}: --plan-ink ${ink} on ${t} ${c} is ${ratio.toFixed(2)}:1 (< ${floor})`)
          let nearest = { k: '', d: Infinity }
          for (const [k, o, min] of others) {
            const d = deltaEOf(rgbOf(c), rgbOf(o))
            if (d < nearest.d) nearest = { k: `${k} ${o}`, d }
            if (d < min) fails.push(`${where}: ${t} ${c} is ΔE ${d.toFixed(3)} from ${k} ${o} (< ${min})`)
          }
          const accent = at('--accent')!
          if (process.env.PLAN_REPORT)
            console.log(`${where} ${t} ${c}: nearest ${nearest.k} ΔE ${nearest.d.toFixed(3)}, accent ${accent} ΔE ${deltaEOf(rgbOf(c), rgbOf(accent)).toFixed(3)}, ink ${ratio.toFixed(2)}:1`)
        }
        for (let i = 0; i < tints.length; i++)
          for (let j = i + 1; j < tints.length; j++) {
            const d = deltaEOf(rgbOf(tints[i][1]), rgbOf(tints[j][1]))
            if (d < SIGNAL_DE) fails.push(`${where}: ${tints[i][0]} and ${tints[j][0]} are ΔE ${d.toFixed(3)} apart (< ${SIGNAL_DE})`)
          }
      }
    }
    expect(measured, 'measured nothing').toBeGreaterThan(20)
    expect(fails).toEqual([])
  })
})
