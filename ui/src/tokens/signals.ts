// THE SIGNALS MODULE — one of the four token modules (palette, signals, finish, modes).
//
// A signal is a colour that MEANS something about a station or a message: CQ, a message to my call,
// my own transmission, a needed DXCC, zone, grid or state. This module is the reconciled Nexus
// standard (the redesign's colour decision: keep what WSJT-X, GridTracker and JTAlert agree on, one
// hue per meaning and one meaning per hue across the app, never spend the transmit red, the caution
// amber or the selection accent on a "new one", a variant of a meaning is a paler tint of its hue
// plus a text tag, everything else is a text tag), the highlight list that orders and enables the
// meanings, and the presets an operator can pick instead of the standard.
//
// What this module guarantees:
//   · every meaning has a TEXT TAG, so a row reads in greyscale; colour is never the only carrier;
//   · a signal is authored ONCE per preset, as a source colour (the exact fill a program publishes:
//     WSJT-X's own table, read from its 3.0.2 source, for its presets). It is never restated per
//     palette: `fitSignal` derives the calm rendering (a bar, a wash and the tag's ink) for any
//     palette and mode by moving only its lightness until it clears the floors, at its own hue, so a
//     new palette never has to know the signals and a new preset never has to know the palettes;
//   · the "Classic highlighting" rendering paints the source exactly, as a full-row fill, with the
//     preset's own lettering (black unless the preset says otherwise), as WSJT-X does;
//   · tokens/signals.test.ts fits every preset to every palette in every colour mode and holds each
//     result to the floors below: readable tags, visible bars, rows still readable through their
//     wash, each meaning apart from every other and from the accent and the transmit red, and Night
//     never brighter than day. A palette cannot declare a signal token (tokens/modules.test.ts).
//
// Nothing renders from this module yet. The feeds, roster, Needed, Spots, the band map and the map
// keep today's need colours (styles.css --need-*, --decode-*) until the redesign's FT step re-points
// them here, in one change per surface.

// ── The meanings ────────────────────────────────────────────────────────────────────────────

export type SignalId =
  | 'my-call'
  | 'watch'
  | 'new-dxcc'
  | 'new-dxcc-band'
  | 'new-zone'
  | 'new-zone-band'
  | 'new-grid'
  | 'new-grid-band'
  | 'new-state'
  | 'new-call'
  | 'new-call-band'
  | 'new-continent'
  | 'new-continent-band'
  | 'new-itu'
  | 'new-itu-band'
  | 'cq'
  | 'my-tx'
  | 'lotw'

export interface Signal {
  id: SignalId
  /** The text tag in the row's fixed tag column. `{band}` is the slot's band or mode, filled in by the row. */
  tag: string
  /** A variant of another meaning (new on this band): drawn as a paler tint of that meaning's hue. */
  variantOf?: SignalId
  /** The colour is the operator's own (the watch list's), never a preset's. */
  ownColour?: boolean
}

export const SIGNALS: readonly Signal[] = [
  { id: 'my-call', tag: 'YOU' },
  { id: 'watch', tag: '★', ownColour: true },
  { id: 'new-dxcc', tag: 'DXCC' },
  { id: 'new-dxcc-band', tag: 'DXCC {band}', variantOf: 'new-dxcc' },
  { id: 'new-zone', tag: 'ZONE' },
  { id: 'new-zone-band', tag: 'ZONE {band}', variantOf: 'new-zone' },
  { id: 'new-grid', tag: 'GRID' },
  { id: 'new-grid-band', tag: 'GRID {band}', variantOf: 'new-grid' },
  { id: 'new-state', tag: 'WAS' },
  { id: 'new-call', tag: 'NEW' },
  { id: 'new-call-band', tag: 'NEW {band}', variantOf: 'new-call' },
  { id: 'new-continent', tag: 'CONT' },
  { id: 'new-continent-band', tag: 'CONT {band}', variantOf: 'new-continent' },
  { id: 'new-itu', tag: 'ITU' },
  { id: 'new-itu-band', tag: 'ITU {band}', variantOf: 'new-itu' },
  { id: 'cq', tag: 'CQ' },
  { id: 'my-tx', tag: 'TX' },
  { id: 'lotw', tag: 'L' },
]

/** Meanings that are tags only in every preset of the standard: never a bar, a wash or a fill.
 *  Worked-before is not a highlight at all (a quiet row, the B4 tag), so it is not in the list. */
export const TAG_ONLY: readonly string[] = ['B4', 'RARE', 'ULTRA', 'IOTA', 'POTA', 'SOTA', 'WWFF', 'DXPED', 'MODE']

// ── The presets ─────────────────────────────────────────────────────────────────────────────

/** A meaning's source colours: the fill (background) and, where a preset letters in its own colour
 *  instead of black, the text. A source with neither is a tag-only meaning in that preset. */
export interface SignalSource {
  bg?: string
  fg?: string
}

export interface SignalPreset {
  /** The invariant id (a stored value, never translated). */
  id: 'nexus' | 'wsjtx' | 'wsjtx-2' | 'gridtracker' | 'nexus-classic'
  /** Where its colours come from, in words. */
  source: string
  /** The highlight list in priority order, highest first: the row takes the bar and wash of the
   *  highest enabled meaning; every other meaning that applies still shows as a tag. */
  order: readonly SignalId[]
  /** The meanings switched on by default. */
  enabled: readonly SignalId[]
  colours: Readonly<Partial<Record<SignalId, SignalSource>>>
}

/** A pale variant made the way WSJT-X makes its "on band" fills: the source mixed toward white. */
export function paleOf(hex: string): string {
  const c = rgbOf(hex)
  return hexOf(c.map((v) => v + (255 - v) * PALE_TOWARD_WHITE) as unknown as Rgb)
}
/** WSJT-X's own pairs sit 0.4 to 0.67 of the way to white (#ff00ff → #ffaaff, #ff8000 → #ffcc99). */
const PALE_TOWARD_WHITE = 0.6

/** THE STANDARD (the default). Sources, meaning by meaning:
 *   · my call, CQ, my transmission, new DXCC, new continent, new ITU zone (and on band): WSJT-X
 *     3.0.2's own default fills, exactly;
 *   · new DXCC on band: WSJT-X's pale magenta, a little pinker and stronger, so it stays apart from
 *     the zone violet and its lavender in a light theme, where every bar has the same lightness;
 *   · new grid (and on band): WSJT-X's orange turned a few degrees toward yellow and lightened, and
 *     its on-band tint kept stronger than WSJT-X's. WSJT-X's own orange sits too near the transmit
 *     red and the red of a message to my call; its pale tint is the cream of the Amber LCD accent;
 *   · new zone: violet, because WSJT-X's amber is the caution colour and sits next to my
 *     transmission's yellow. A purer, pinker violet than the old zone colour, to stay apart from the
 *     Nebula theme's violet accent; on band, a pale lavender;
 *   · new state: teal, brighter and a touch greener than the old state colour, to stay apart from
 *     the Lagoon theme's teal accent; WSJT-X has no state highlight;
 *   · new call: sky, Nexus's own sky (--need-dxped today), because WSJT-X's cyan is the accent;
 *     off by default, as in WSJT-X;
 *   · the watch list: the operator's own colours; LoTW: the L tag only.
 *
 *  The meanings on by default clear every floor below in every palette and colour mode. The values
 *  were chosen against all of them at once, so moving one is a decision the guard must re-measure:
 *  the transmit red comes first (nothing but a message to my call may sit near it), then the
 *  meanings from each other, then each palette's accent. The meanings that are off by default (new
 *  call, continent, ITU zone) are not held to the separation floors. */
const NEXUS: SignalPreset = {
  id: 'nexus',
  source: 'The reconciled Nexus standard (WSJT-X hues where they are free; Nexus violet, teal and sky where they are not)',
  order: [
    'my-call',
    'watch',
    'new-dxcc',
    'new-dxcc-band',
    'new-zone',
    'new-zone-band',
    'new-grid',
    'new-grid-band',
    'new-state',
    'new-call',
    'new-call-band',
    'new-continent',
    'new-continent-band',
    'new-itu',
    'new-itu-band',
    'cq',
    'my-tx',
    'lotw',
  ],
  enabled: [
    'my-call',
    'watch',
    'new-dxcc',
    'new-dxcc-band',
    'new-zone',
    'new-zone-band',
    'new-grid',
    'new-grid-band',
    'new-state',
    'cq',
    'my-tx',
    'lotw',
  ],
  colours: {
    'my-call': { bg: '#ff6666' },
    'new-dxcc': { bg: '#ff00ff' },
    'new-dxcc-band': { bg: '#f688d3' },
    'new-zone': { bg: '#cd6eff' },
    'new-zone-band': { bg: '#d6c4f9' },
    'new-grid': { bg: '#ff9b4a' },
    'new-grid-band': { bg: '#ffb471' },
    'new-state': { bg: '#00fad7' },
    'new-call': { bg: '#38bdf8' },
    'new-call-band': { bg: paleOf('#38bdf8') },
    'new-continent': { bg: '#ff0063' },
    'new-continent-band': { bg: '#ff99c2' },
    'new-itu': { bg: '#a6ff00' },
    'new-itu-band': { bg: '#ddff99' },
    cq: { bg: '#66ff66' },
    'my-tx': { bg: '#ffff00' },
  },
}

/** WSJT-X 3.0.2's "Reset Highlighting to Default" table, value for value and in its order
 *  (models/DecodeHighlightingModel.cpp `defaults_`). Its LoTW entry letters in dark red, no fill. */
const WSJTX: SignalPreset = {
  id: 'wsjtx',
  source: 'WSJT-X 3.0.2 default highlighting',
  order: [
    'my-call',
    'new-continent',
    'new-continent-band',
    'new-zone',
    'new-zone-band',
    'new-itu',
    'new-itu-band',
    'new-dxcc',
    'new-dxcc-band',
    'new-grid',
    'new-grid-band',
    'new-call',
    'new-call-band',
    'lotw',
    'cq',
    'my-tx',
  ],
  enabled: ['my-call', 'new-continent', 'new-continent-band', 'new-zone', 'new-zone-band', 'new-dxcc', 'new-dxcc-band', 'cq', 'my-tx'],
  colours: {
    'my-call': { bg: '#ff6666' },
    'new-continent': { bg: '#ff0063' },
    'new-continent-band': { bg: '#ff99c2' },
    'new-zone': { bg: '#ffbf00' },
    'new-zone-band': { bg: '#ffe499' },
    'new-itu': { bg: '#a6ff00' },
    'new-itu-band': { bg: '#ddff99' },
    'new-dxcc': { bg: '#ff00ff' },
    'new-dxcc-band': { bg: '#ffaaff' },
    'new-grid': { bg: '#ff8000' },
    'new-grid-band': { bg: '#ffcc99' },
    'new-call': { bg: '#00ffff' },
    'new-call-band': { bg: '#99ffff' },
    lotw: { fg: '#990000' },
    cq: { bg: '#66ff66' },
    'my-tx': { bg: '#ffff00' },
  },
}

/** WSJT-X 3.0.2's "Reset Highlighting to Default 2" table (`defaults2_`): dark-red lettering on
 *  its own fills, everything on, LoTW first. */
const WSJTX_2: SignalPreset = {
  id: 'wsjtx-2',
  source: 'WSJT-X 3.0.2 highlighting "Default 2"',
  order: [
    'lotw',
    'my-call',
    'new-continent',
    'new-continent-band',
    'new-dxcc',
    'new-dxcc-band',
    'new-zone',
    'new-zone-band',
    'new-itu',
    'new-itu-band',
    'new-grid',
    'new-grid-band',
    'new-call',
    'new-call-band',
    'cq',
    'my-tx',
  ],
  enabled: [
    'lotw',
    'my-call',
    'new-continent',
    'new-continent-band',
    'new-dxcc',
    'new-dxcc-band',
    'new-zone',
    'new-zone-band',
    'new-itu',
    'new-itu-band',
    'new-grid',
    'new-grid-band',
    'new-call',
    'new-call-band',
    'cq',
    'my-tx',
  ],
  colours: {
    lotw: { fg: '#000000' },
    'my-call': { bg: '#00ffff', fg: '#aa0000' },
    'new-continent': { bg: '#ff50ff', fg: '#aa0000' },
    'new-continent-band': { bg: '#ff82ff', fg: '#aa0000' },
    'new-dxcc': { bg: '#ffff00', fg: '#aa0000' },
    'new-dxcc-band': { bg: '#ffff9b', fg: '#aa0000' },
    'new-zone': { bg: '#aaaa00', fg: '#aa0000' },
    'new-zone-band': { bg: '#aaaa7f', fg: '#aa0000' },
    'new-itu': { bg: '#37bdff', fg: '#aa0000' },
    'new-itu-band': { bg: '#91deff', fg: '#aa0000' },
    'new-grid': { bg: '#ffa880', fg: '#aa0000' },
    'new-grid-band': { bg: '#ffcd9b', fg: '#aa0000' },
    'new-call': { bg: '#64ff64', fg: '#aa0000' },
    'new-call-band': { bg: '#b4ffb4', fg: '#aa0000' },
    cq: { bg: '#c3c3c3', fg: '#aa0000' },
    'my-tx': { bg: '#ffa5c6', fg: '#000000' },
  },
}

/** GridTracker's roster column colours (its defaults.js), each given to the meaning its column holds:
 *  Calling = CQ, DXCC, Grid, State, Continent, CQ zone and ITU zone (both grey). GridTracker has no
 *  "my call" or "my transmission" column, so those keep the standard's. Several of its columns share
 *  a colour (State and Calling; the two zones), which is why its hues are told apart by column there. */
const GRIDTRACKER: SignalPreset = {
  id: 'gridtracker',
  source: 'GridTracker roster column colours',
  order: NEXUS.order,
  enabled: [
    'my-call',
    'watch',
    'new-dxcc',
    'new-dxcc-band',
    'new-zone',
    'new-zone-band',
    'new-grid',
    'new-grid-band',
    'new-state',
    'cq',
    'my-tx',
    'lotw',
  ],
  colours: {
    'my-call': NEXUS.colours['my-call'],
    'new-dxcc': { bg: '#ffa500' },
    'new-dxcc-band': { bg: paleOf('#ffa500') },
    'new-zone': { bg: '#dddddd' },
    'new-zone-band': { bg: paleOf('#dddddd') },
    'new-grid': { bg: '#00ffff' },
    'new-grid-band': { bg: paleOf('#00ffff') },
    'new-state': { bg: '#90ee90' },
    'new-call': { bg: '#ffff00' },
    'new-call-band': { bg: paleOf('#ffff00') },
    'new-continent': { bg: '#00dddd' },
    'new-continent-band': { bg: paleOf('#00dddd') },
    'new-itu': { bg: '#dddddd' },
    'new-itu-band': { bg: paleOf('#dddddd') },
    cq: { bg: '#90ee90' },
    'my-tx': NEXUS.colours['my-tx'],
  },
}

/** Nexus's own need colours before the standard (styles.css's dark :root need and decode tokens): one
 *  click back to the look current testers know. Its new-band orange is the "on band" variant of every
 *  award, and new mode had its own cyan, which the standard folds into the award's tag. */
const NEXUS_CLASSIC: SignalPreset = {
  id: 'nexus-classic',
  source: 'Nexus need colours before the redesign',
  order: NEXUS.order,
  enabled: NEXUS.enabled,
  colours: {
    'my-call': { bg: '#e64343' },
    'new-dxcc': { bg: '#f23ec0' },
    'new-dxcc-band': { bg: '#f59e0b' },
    'new-zone': { bg: '#c084fc' },
    'new-zone-band': { bg: '#f59e0b' },
    'new-grid': { bg: '#34d399' },
    'new-grid-band': { bg: '#f59e0b' },
    'new-state': { bg: '#2dd4bf' },
    'new-call': { bg: '#4cc9f0' },
    'new-call-band': { bg: '#f59e0b' },
    cq: { bg: '#69d98d' },
    'my-tx': { bg: '#f5d020' },
  },
}

/** The presets, the standard first (it is the default). */
export const SIGNAL_PRESETS: readonly SignalPreset[] = [NEXUS, WSJTX, WSJTX_2, GRIDTRACKER, NEXUS_CLASSIC]
export const DEFAULT_PRESET = NEXUS

/** THE COLOUR-VISION MODE (tokens/modes.ts): the four hues a red-green deficiency confuses most (the
 *  standard's red, green, magenta and orange) and the on-band tints of the last two, remapped. It
 *  follows Okabe and Ito's colour-universal idea (blue, bluish green, reddish purple and a warm
 *  earth, told apart on the blue to yellow axis, which a red-green deficiency keeps), but as DEEP
 *  colours lettered in white, where the standard's are bright and lettered in black. Deep sources
 *  are what makes the set fit: a light theme draws them as they are, darker than every bright
 *  meaning beside them, and a dark theme lifts them only as far as the bar floor, so lightness
 *  separates them from the meanings that keep their own hue, which hue alone could not do for an
 *  eye that confuses red and green.
 *   · a message to my call: a deep blue, more saturated than any palette's blue accent;
 *   · CQ: a deep bluish green;
 *   · a new DXCC: a deep purple, and on band a lighter, pinker purple;
 *   · a new grid: orange darkened to a bronze, and on band a redder brown of the same depth. It is
 *     not a paler tint, as an on-band variant is everywhere else: every paler one sits on the Amber
 *     LCD accent, the yellow of my transmission or another preset's own orange.
 *
 *  What tokens/signals.test.ts holds it to, in every palette and colour mode, and no more than this:
 *   · over the standard, every floor of the standard itself, and each of the four remapped meanings
 *     apart (0.06) from EVERY meaning on by default, remapped or not, to a deutan, a protan and a
 *     tritan eye, its own on-band tint excepted (that pair is one hue by design);
 *   · its own lettering readable on each of its fills, at the High contrast floor;
 *   · over every other preset, where it meets colours it was not chosen against: no pair worse than
 *     it measured under the remap this one replaced (a recorded baseline). Those presets keep
 *     their own collisions, listed in the test; the colour-vision mode does not cure them.
 *  The other meanings keep their hues, and the tags carry every meaning regardless. It applies over
 *  whichever preset is picked. */
export const COLOUR_VISION: Readonly<Partial<Record<SignalId, SignalSource>>> = {
  'my-call': { bg: '#1616ac', fg: '#ffffff' },
  cq: { bg: '#004237', fg: '#ffffff' },
  'new-dxcc': { bg: '#710077', fg: '#ffffff' },
  'new-dxcc-band': { bg: '#893281', fg: '#ffffff' },
  'new-grid': { bg: '#604d00', fg: '#ffffff' },
  'new-grid-band': { bg: '#5f4115', fg: '#ffffff' },
}

/** A preset with the colour-vision remap applied. */
export function withColourVision(p: SignalPreset): SignalPreset {
  return { ...p, colours: { ...p.colours, ...COLOUR_VISION } }
}

// ── The floors ──────────────────────────────────────────────────────────────────────────────
//
// The floors every theme is already held to (styles-skins.test.ts), applied to the signals.

/** A tag's letters on the feed's surfaces: 4.5:1, 7:1 under High contrast. */
export const INK_MIN = 4.5
export const INK_MIN_HIGH = 7
/** A bar (a mark, not lettering) on the feed's surfaces: 3:1. */
export const BAR_MIN = 3
/** The calm wash: the bar's colour at this strength over the row. The row's own text must still clear INK_MIN on it. */
export const WASH_ALPHA = 0.18
/** Apart from every other meaning (ΔE_OK, ≈0.02 is a just-noticeable difference). */
export const SIGNAL_DE = 0.1
/** A variant from its own meaning: the same hue, visibly paler. */
export const VARIANT_DE = 0.03
/** Apart from the accent (selection is never a status) and from the transmit red (except the
 *  message to my call, which shares red with transmit on purpose: both say "act now"). */
export const ACCENT_DE = 0.1
export const TX_DE = 0.15
/** Under the colour-vision mode, apart from every other meaning to a deutan, protan and tritan eye. */
export const CVD_DE = 0.06
// Night dims: a bar's and a tag's lightness at night is never above the same theme's by day
// (`fitSignal`'s cap does it, and the guard measures it).

// ── Fitting a signal to a palette ───────────────────────────────────────────────────────────

export type Rgb = readonly [number, number, number]

/** The surfaces a feed row can sit on, and the row's own text, as hexes. */
export interface Surfaces {
  surfaces: readonly string[]
  text: string
}

export interface FitMode {
  base: 'dark' | 'light'
  high: boolean
  night: boolean
}

export interface FittedSignal {
  /** The row's left bar, and the tag's border. */
  bar: string
  /** The tag's letters. */
  ink: string
  /** The calm wash behind the row: `bar` at WASH_ALPHA over the row's surface (the first surface). */
  wash: string
}

/**
 * The calm rendering of a source colour on these surfaces: its own hue and chroma, its lightness
 * moved (lighter on a dark theme, darker on a light one) only as far as the floors need, chroma
 * reduced only where that lightness has no sRGB colour of the full chroma. Null when no lightness
 * clears the floor, which a guard reports.
 *
 * `cap` is the highest lightness allowed (Night passes the same theme's daytime bar and ink, so it
 * is never brighter than day); the search starts from the source's own lightness, or the cap if lower.
 */
export function fitSignal(source: string, s: Surfaces, mode: FitMode, cap?: { bar: number; ink: number }): FittedSignal | null {
  const { L, C, H } = oklchOf(rgbOf(source))
  const surfaces = s.surfaces.map(rgbOf)
  const inkMin = mode.high ? INK_MIN_HIGH : INK_MIN
  const bar = fitL(L, C, H, surfaces, BAR_MIN, mode.base, cap?.bar)
  const ink = fitL(L, C, H, surfaces, inkMin, mode.base, cap?.ink)
  if (!bar || !ink) return null
  const wash = mix(bar, surfaces[0], WASH_ALPHA)
  return { bar: hexOf(bar), ink: hexOf(ink), wash: hexOf(wash) }
}

function fitL(L0: number, C: number, H: number, surfaces: readonly Rgb[], min: number, base: 'dark' | 'light', cap?: number): Rgb | null {
  const step = base === 'dark' ? 0.005 : -0.005
  let L = cap === undefined ? L0 : Math.min(L0, cap)
  for (let i = 0; i < 220; i++) {
    if (L < 0 || L > 1) return null
    if (cap !== undefined && L > cap + 1e-9) return null
    const c = inGamut(L, C, H)
    if (surfaces.every((sf) => contrastOf(c, sf) >= min)) return c
    L += step
  }
  return null
}

// ── Colour arithmetic (OKLab, WCAG contrast), self-contained so the module has no dependencies ──

export function rgbOf(hex: string): Rgb {
  const h = hex.replace('#', '')
  const f = h.length === 3 ? [...h].map((c) => c + c).join('') : h
  return [0, 2, 4].map((i) => parseInt(f.slice(i, i + 2), 16)) as unknown as Rgb
}
export function hexOf(c: Rgb): string {
  return (
    '#' +
    c
      .map((v) =>
        Math.round(Math.min(255, Math.max(0, v)))
          .toString(16)
          .padStart(2, '0'),
      )
      .join('')
  )
}

const lin = (v: number) => {
  const s = v / 255
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
}
const delin = (x: number) => (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055) * 255

export function luminanceOf(c: Rgb): number {
  const [r, g, b] = c.map(lin)
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
export function contrastOf(a: Rgb, b: Rgb): number {
  const [x, y] = [luminanceOf(a), luminanceOf(b)].sort((p, q) => q - p)
  return (x + 0.05) / (y + 0.05)
}
export function oklabOf(c: Rgb): readonly [number, number, number] {
  const [r, g, b] = c.map(lin)
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b)
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b)
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ] as const
}
export function oklchOf(c: Rgb): { L: number; C: number; H: number } {
  const [L, a, b] = oklabOf(c)
  const H = (Math.atan2(b, a) * 180) / Math.PI
  return { L, C: Math.hypot(a, b), H: H < 0 ? H + 360 : H }
}
/** Linear sRGB of an OKLCH colour, unclamped (a channel outside 0..1 is out of gamut). */
function linearOf(L: number, C: number, H: number): readonly [number, number, number] {
  const a = C * Math.cos((H * Math.PI) / 180)
  const b = C * Math.sin((H * Math.PI) / 180)
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ] as const
}
/** The sRGB colour at this lightness and hue, with the most chroma up to C that sRGB can show. */
function inGamut(L: number, C: number, H: number): Rgb {
  const ok = (c: number) => linearOf(L, c, H).every((v) => v >= -1e-6 && v <= 1 + 1e-6)
  let lo = 0
  let hi = C
  if (!ok(hi)) {
    for (let i = 0; i < 24; i++) {
      const mid = (lo + hi) / 2
      if (ok(mid)) lo = mid
      else hi = mid
    }
    hi = lo
  }
  return linearOf(L, hi, H).map((v) => delin(Math.min(1, Math.max(0, v)))) as unknown as Rgb
}
const mix = (a: Rgb, b: Rgb, t: number): Rgb => a.map((v, i) => v * t + b[i] * (1 - t)) as unknown as Rgb
export function deltaEOf(x: Rgb, y: Rgb): number {
  const [a, b] = [oklabOf(x), oklabOf(y)]
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])
}

// ── Data graphics: colours that are not signals ─────────────────────────────────────────────

/** Tokens that colour data graphics (map layers, APRS symbol classes, route lines, the sun and the
 *  moon, and the band-plan bar's CW, DATA and PHONE segments with their lettering). They are not
 *  meanings of the standard: no decode or station status is ever drawn in one, and a palette may not
 *  declare them either. The band-plan tints are categories, held apart from every signal colour by
 *  tokens/plan.test.ts. */
export const DATA_TOKEN_PREFIXES: readonly string[] = ['--aprs-cat-', '--dxc', '--route-', '--map-sun', '--map-moon-', '--plan-']

/** Every token the signals own in today's sheet (the meaning colours the standard replaces as each
 *  surface is re-pointed): the need set, the status and decode inks, transmit, receive and on-air,
 *  signal strength, band state, the alerts, the state aliases, rarity and the watch colours. */
export const SIGNAL_TOKEN_PREFIXES: readonly string[] = [
  '--need-',
  '--status-',
  '--decode-me-',
  '--decode-cq-',
  '--snr-',
  '--band-open',
  '--band-marginal',
  '--band-closed',
  '--alert-',
  '--state-',
  '--on-air-',
  '--watch-',
  '--rarity-',
  '--pota-dim',
]
/** Single-name signal tokens. */
export const SIGNAL_TOKENS: readonly string[] = ['--tx', '--rx', '--setting-changed']

export const isSignalToken = (t: string): boolean => SIGNAL_TOKENS.includes(t) || SIGNAL_TOKEN_PREFIXES.some((p) => t.startsWith(p))
export const isDataToken = (t: string): boolean => DATA_TOKEN_PREFIXES.some((p) => t === p || t.startsWith(p))
