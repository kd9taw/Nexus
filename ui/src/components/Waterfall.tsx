// ⚠️ THIS FILE IS ON THE **MIGRATED** LIST (i18n/hardcoded-strings.test.ts): the wide graph's
// prose — its heading, the gesture hint, the zoom/gain/zero controls, the scroll, 3D, pause and
// pop-out buttons, the canvas and the legend — is in the catalog under `waterfall.*`. It is an
// INSTRUMENT: its gestures set the RX and TX audio offsets, and it holds no transmit control.
//
// The units rule lands on the SPECTRUM: every span in kHz, the `dBr` legend and its ticks, the
// frequency axis and the scrollback time tape drawn into the bitmap, and the RX/TX marker names
// are measurements and tokens, so they stay in the code — as do the zoom LABELS, which live in
// `waterfall.ts` and are not this batch's file. The one thing drawn on the canvas that IS prose
// is the paused chip, and it comes from the catalog.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type Ref } from 'react'
import { getSpectrumRow } from '../api'
import { sampleLut, type ColormapName } from '../colormaps'
import { drawScaleStrip, scaleStripHeight, scaleTicks, SCALE_MIN_GAP_PX } from '../freqScale'
import {
  agcRange,
  applyGainZero,
  bakeLut,
  DIGITAL_WATERFALL_RANGE,
  flattenRow,
  isRfScopeSource,
  parkFloor,
  resolveColormap,
  curveForPalette,
  RowFetchLatch,
  WATERFALL_ZOOMS,
  overlayTextScale,
  WF_DB_SPAN,
  WF_FLOOR_PCT,
  WF_F_MAX,
  WF_FLATTEN_FIT_HZ,
  coerceZoomSpan,
  zoomWindow,
  MIN_SPAN,
  spanDb,
  tuneTarget,
  laneTags,
} from '../waterfall'
import { useWaterfallPalette } from '../waterfallPalette'
import { ageLabel } from '../waterfallHistory'
import { createSpectrumRenderer, type SpectrumRenderer, type SpectrumScene } from '../spectrum'
import { autoRange } from '../spectrum/scaleRange'
import { audioRowPassband, noiseFloorWindowHz } from '../spectrum/markers'
import { surfaceGet, surfaceHasOwn, surfaceSet } from '../features/windowScope'
import { PalettePicker } from './PalettePicker'
import { MOD_LABEL } from '../platform'
import { t } from '../i18n'
import { PaneCloseButton } from './panes/PaneCloseButton'
import { usePaletteKey } from '../usePaletteRoles'
import { useNightActive } from '../useNight'
import { useSkinActive } from '../useSkin'
import { useScaleDigitsFactor } from '../features/scaleDigits'

/** The legend's unit — relative dB, the scale WSJT-X uses. A unit, not a word. */
const DBR = 'dBr'

/** Persist the operator's manual waterfall contrast (gain/zero) in localStorage; 0 = auto.
 * The palette lives in the shared master store (see `waterfallPalette.ts`).
 *
 * gain/zero stay SHARED (app-wide): they are a contrast calibration against the station's
 * own noise floor, and re-calibrating per window is the surprise. Their true scope is the
 * RADIO — when `r<id>` surfaces exist they should move to `scopedKey(_, 'radio')`, which
 * leaves the key bare until then, NOT to per-surface. */
const GAIN_KEY = 'nexus.waterfall.gain'
const ZERO_KEY = 'nexus.waterfall.zero'
/** PER-SURFACE: a wide overview docked plus a zoomed-in torn-off waterfall is the reason
 *  to pop the waterfall out at all.
 *
 *  ⚠️ READ ONLY NOW. Every mode's waterfall kept its span here, so a 1 kHz pick in RTTY made FT8,
 *  PSK and JS8 open on a 1 kHz window too. Each mode now keeps its span under its own key (the
 *  `zoomKey` prop) and opens at Std until the operator picks one there. This key is still read
 *  after the mode's own, so a span chosen before each mode had its own keeps opening as it did;
 *  nothing writes it, so it can never again carry a pick from one mode into another. */
const ZOOM_KEY = 'nexus.waterfall.zoom'
/** The least colour bar, layout px, the legend is shown with (see `legendBarRef`). */
const LEGEND_BAR_MIN_PX = 12
/** PER-SURFACE: FT's span (the Operate cockpit and its torn-off copy), the `zoomKey` default. */
const FT_ZOOM_KEY = 'nexus.waterfall.ft.zoom'
/** PER-SURFACE: 2D scroll vs 3D stacked-spectrum (3DSS) view. A torn-off 3D display next to a
 *  docked 2D one is a legitimate multi-monitor setup, so this is per-surface like the zoom. */
const THREED_KEY = 'nexus.waterfall.dss'
/** PER-SURFACE: which way the flat 2D waterfall scrolls — `down` = newest row at the TOP.
 *
 *  ⚠️ THE DEFAULT IS `down` (operator ruling, 2026-08-15). It was `up` — newest at the BOTTOM —
 *  for every build through 1.3.2, and the opt-in ran the other way. Flipping a default is not
 *  free: every operator who never touched the toggle sees their waterfall reverse on upgrade,
 *  which is exactly what the previous wording existed to prevent. That was a deliberate call,
 *  not a silent one, and the button is right there in the waterfall header for anyone who wants
 *  the old direction back.
 *
 *  Only the exact string `up` opts out now. ABSENT, blank, stale, or written by some other build
 *  all resolve to `down` — the reading is unchanged in shape, just inverted in polarity, so a
 *  foreign value can still never select a direction nobody chose. An operator who already tried
 *  `down` and went back keeps `up`, because the toggle writes both strings explicitly.
 *
 *  Per-surface for the same reason as the zoom and the 3D toggle: a torn-off waterfall on a
 *  second monitor may legitimately run the other way from the docked one. */
const FLOW_KEY = 'nexus.waterfall.flow'
/** Load a persisted [-1,1] slider value (gain/zero); missing/blocked → 0 (= auto). */
function loadKnob(key: string): number {
  try {
    const v = parseFloat(localStorage.getItem(key) ?? '')
    return Number.isFinite(v) ? Math.max(-1, Math.min(1, v)) : 0
  } catch {
    return 0
  }
}
/** Load the mode's persisted waterfall view; missing/blocked/out-of-range → 0 (the default
 * 200–3000 Hz "Std" view). Only the picker's own option values are legitimate — "any finite
 * value is kept" (the old rule) let a stale/foreign span render a view the zoom select
 * cannot represent.
 *
 * The mode's own key first, then the old shared one (see `ZOOM_KEY`). A value THIS window
 * stored under either beats the main window's, so a torn-off waterfall keeps the span it was
 * given before each mode had a key of its own. */
function loadZoom(zoomKey: string): number {
  const oldOnly = !surfaceHasOwn(zoomKey) && surfaceHasOwn(ZOOM_KEY)
  const v = parseFloat((oldOnly ? surfaceGet(ZOOM_KEY) : (surfaceGet(zoomKey) ?? surfaceGet(ZOOM_KEY))) ?? '')
  return Number.isFinite(v) ? coerceZoomSpan(v) : 0
}

/** What the overlay paints with. */
interface OverlayInks {
  tx: string
  rx: string
  /** The axis strip's ground and its scale. */
  ground: string
  scale: string
  /** A named cursor's colour: `var(--token)` resolves against the overlay, anything else is
   *  already a colour (the canvas cannot read a var() itself). */
  color: (value: string) => string
}

/** The overlay's inks, read off the OVERLAY CANVAS (the MiniSpectrum pattern). Read there and
 *  not off <html>, because the waterfall's stage is a display well (styles.css DISPLAY WELLS):
 *  the markers are drawn on the dark floor in either theme, so they take the dark theme's
 *  `--tx`/`--rx`, which is what the well resolves them to. They used to be fixed colour
 *  literals that no theme could reach (Waterfall.markers.test.tsx now sweeps for them). Every
 *  token here is declared in both themes (styles-wells.test.ts), so a mounted overlay never
 *  reads one empty. */
function readOverlayInks(el: Element): OverlayInks {
  const style = getComputedStyle(el)
  const read = (name: string) => style.getPropertyValue(name).trim()
  const named = new Map<string, string>()
  return {
    tx: read('--tx'),
    rx: read('--rx'),
    ground: read('--well-bg'),
    scale: read('--well-ink'),
    color: (value) => {
      const m = /^var\(\s*(--[\w-]+)\s*\)$/.exec(value.trim())
      if (!m) return value
      if (!named.has(m[1])) named.set(m[1], read(m[1]))
      return named.get(m[1])!
    },
  }
}

interface Props {
  transmitting: boolean
  /** Receive audio offset (Hz) — the green marker (where we listen). */
  rxOffsetHz: number
  /** Transmit audio offset (Hz) — the red marker (where we transmit). */
  txOffsetHz: number
  theme: string
  /** Tune from a waterfall click: set the TX offset, the RX offset, or both. */
  onTune?: (freqHz: number, target: 'tx' | 'rx' | 'both') => void
  /** False while the Operate cockpit is navigated away (kept mounted but hidden):
   * pause the spectrum fetch/scroll/overlay and preserve the canvas backing store
   * so returning shows the accumulated waterfall intact (no CPU spent while away). */
  active?: boolean
  /** Pop the waterfall into its own window. When set, a ⧉ button renders as the last
   * item of the header row (kept in-flow so it never overlaps the Gain/Zero knobs). */
  onPopOut?: () => void
  /** Hide the whole strip — the pane's own ✕, the SAME act as unticking this strip's ⊞
   * entry (panelHost.closeProps). Omitted ⇒ no button, which is how a surface with no panel
   * record (the torn-off waterfall window) renders none. */
  onRemove?: () => void
  /** What this hide ENDS, if anything. No spectrum strip in the app ends anything on its way
   * out — display plus click-to-tune, no stop control (THE STOP LINE) — so it is unset
   * everywhere today; the prop exists so the ✕ speaks the same way wherever it renders. */
  hideNote?: string
  /** This strip's ⊞ label ("Scope" / "Waterfall"), for the ✕'s accessible name. */
  paneTitle?: string
  /** Named vertical cursors (Hz + color + short label) drawn IN PLACE OF the RX/TX
   * markers — e.g. RTTY mark/space. When set, the RX/TX marker block is skipped; the
   * FT8 path is byte-identical when this is undefined. A cursor that stands for a marker
   * passes its token (`var(--rx)`), which resolves the way the markers' own do. */
  cursors?: { hz: number; color: string; label: string }[]
  /** A shaded band between two audio frequencies (Hz), under the cursors: RTTY's mark and space
   *  tones and the shift between them, where the decoder is listening. Painted in `--rx`, and in
   *  `--tx` while `keyed` — the tones we are transmitting on. PAINT ONLY, like the cursors.
   *  Unset = no band (every surface but RTTY). */
  toneBand?: { loHz: number; hiHz: number }
  /** The signal's WIDTH above each marker's frequency, Hz: `markerWidthHz(tier, …)`, the bracket
   * WSJT-X's Wide Graph draws for the mode. Each marker is then two lines, at its frequency and at
   * the signal's top tone, closed by a bar: TX's along the top edge and RX's along the bottom,
   * where their labels sit, the way WSJT-X stacks its red bracket over its green one. Unset, null
   * or 0 = the single line. PAINT ONLY: no click, gesture or hit-test reads it. Named `cursors`
   * replace the markers, width and all. */
  markerWidthHz?: number | null
  /** Header hint text override (default: the left/right/Shift/Ctrl legend). */
  hint?: string
  /** New-row poll cadence (ms) — and, because the producer publishes every 20 ms
   * (`tempo_audio::rxdsp::TICK_MS`), also how many published frames each drawn row stands
   * for: ~6 at the default 120 (the FT surfaces), ~2.5 at 50.
   *
   * ⚠️ This doc used to claim 120 was "slot-synchronous mode" and "matches WSJT-X". BOTH
   * WERE FALSE and went unexamined for it: nothing in this component synchronises to an FT
   * slot (`acc`/`rowMs` is a free-running accumulator), and WSJT-X draws 0.69 rows/s
   * (`m_waterfallAvg` 5 × a 288 ms symspec hop, widegraph.cpp:66,160-172) — 12× SLOWER
   * than us, not equal.
   *
   * Why 120 stays 120 on the FT surfaces, now that it has a real reason: it buys ~6 frames
   * per row, and a viewport of ~450 device rows holds ~54 s of history — 3½ FT8 cycles,
   * which is what the operator actually reads the waterfall for. Halving it would halve
   * BOTH (noisier floor, ~1½ cycles on screen) and cost 2.4× the IPC, which several mounted
   * waterfalls each pay a 512-float row for.
   *
   * ⚠️ DO NOT READ "~6 frames" AS PARITY WITH WSJT-X's 5. The counts are not comparable and
   * an earlier revision of this comment let them look it. Our six frames are 171 ms windows
   * overlapping 88%, worth roughly ENL 1.7; theirs are five 1.365 s windows overlapping 79%,
   * integrating ~2.5 s at about ENL 3. We are still the noisier picture by ~1 dB rms — the
   * honest figure is in the `spectrum.rs` module header and this is the number to carry away.
   *
   * The live-instrument surfaces (RTTY cockpit, SSTV band) pass 50 to match the rig scope's
   * 20 Hz (PhoneScope) — at 120 they discarded 5 of every 6 rows, the operator's "smoothed
   * out" report (2026-07-30). Reduced-motion still overrides to the gentler 480 either way. */
  rowMs?: number
  /** Palette scope (see `waterfallPalette.ts`). The FT8/FT4 surfaces pass
   * `FT_PALETTE_SCOPE` so they keep their own palette, defaulting to Turbo, instead of
   * inheriting a pick made in another mode. Unset = the shared master palette, which is
   * what the RTTY and SSTV waterfalls want (they move with the CW/Phone scopes). */
  paletteScope?: string
  /** Paint a DARK BAND for the duration of our own transmission (and freeze the visual AGC
   * with it). See the fill site in `drawRow` for the full argument.
   *
   * ⚠️ DEFAULT FALSE, and the default is the point. This is an FT-surface behavior: an FT8/FT4
   * over is 13 seconds, so a black band is read as "that was us transmitting" and the picture
   * is honest about having no receiver during it. The SAME component draws the RTTY cockpit's
   * and SSTV's band, where an over runs MINUTES — there a scrolling black band is
   * indistinguishable from a dead waterfall, and field reports (2026-08-17) read it as exactly
   * that. Those surfaces keep the pre-1.5 behavior of painting the rows they are served, which
   * under the backend's transmit hold is the last real picture of the band. */
  txBlanks?: boolean
  /** Pin the view to this audio window (Hz) and withdraw the zoom picker (#101). WSPR passes
   * its 200 Hz sub-band: every WSPR decoder searches only that, so the rest of the passband is
   * audio no WSPR signal can occupy. Unset = the operator's zoom, exactly as before. */
  fixedWindow?: { lo: number; hi: number }
  /** We are keying on THIS surface (#230). The receive picture is held while we transmit — the
   * backend drops the rows captured from the rig's muted receiver and readers repeat the last
   * real one — and on a surface that paints no dark band (`txBlanks` off: RTTY, PSK, SSTV, JS8)
   * a held picture is indistinguishable from a dead waterfall, which is what W9GTY reported.
   * This draws a label saying the display is held. It never feeds TX audio to the waterfall.
   *
   * ⚠️ NOT `transmitting`: that prop is the SLOT-TX indicator (`Engine::set_transmitting` is
   * called only from the slot/beacon paths and JS8), so it is false through an RTTY, PSK or
   * SSTV over — the three surfaces this label exists for. Each cockpit passes its own keyed
   * state. */
  keyed?: boolean
  /** The strip's own box, for the divider under it to measure and size (PaneSeam's strip kind:
   *  JS8's waterfall height, layout L2). Omitted ⇒ no ref. */
  stripRef?: Ref<HTMLDivElement>
  /** Told the audio window the strip shows (Hz), when it mounts and whenever it moves — a zoom
   *  pick, or the RX marker paging a zoomed view. JTTY's decoder searches its fixed channels
   *  only inside the range WSJT-X's wide graph shows, so its cockpit hands this on. */
  onViewChange?: (loHz: number, hiHz: number) => void
  /** A left double-click (not with Ctrl) on a row of the flat picture: that row's time, UTC ms, as
   *  it was drawn. JTTY decodes again from it, as WSJT-X's wide graph does
   *  (`CPlotter::mouseDoubleClickEvent`). Omitted ⇒ a double-click is two clicks, as before. */
  onRowDoubleClick?: (utcMs: number) => void
  /** A control of the host's own in the header row, after the hint (JS8's decode-filter plate,
   *  which opens its waterfall controls). Display and receive only: it hosts no stop control and
   *  no sender. Omitted ⇒ the header as before. */
  headerExtra?: ReactNode
  /** THE COMPACT FORM (a placement's `form: 'compact'`, features/widgets/formOption): the picture only, with `button`
   *  (the ⚙ that toggles the tools) at its right end, and this title bar, whole, as the sheet the ⚙ opens over the
   *  top of the picture (components/FrameSheet `.panel-sheet`: out of the flow, inside this panel's own box). Closed,
   *  the bar is not drawn; every control in it is the one Full draws, with its own handler. Absent: the title bar
   *  stands over the picture as ever. */
  tools?: { open: boolean; id: string; label: string; button: ReactNode }
  /** Span BUTTONS in place of the zoom select (RTTY's `RTTY_WATERFALL_SPANS`). Each value must be
   *  one of `WATERFALL_ZOOMS`: the buttons set and persist the same span the select does. Omitted ⇒
   *  the select. */
  spanChoices?: { value: number; label: string; widthHz: number }[]
  /** Where this mode keeps its span (`nexus.waterfall.<mode>.zoom`): every mode opens at Std
   *  until the operator picks a span in it, and a pick in one mode never moves another's.
   *  Omitted ⇒ FT's. */
  zoomKey?: string
  /** A contrast curve every value is drawn through, 0..1 → 0..1 (RTTY's `traceContrast`). It is
   *  baked into the palette, so the picture, the history it is redrawn from and the legend all
   *  carry it. Omitted ⇒ the linear map every other surface draws. Pass a stable function. */
  contrastCurve?: (t: number) => number
  /** Labels at audio frequencies near the top of the picture (RTTY's callsign tags). Display
   *  only: the waterfall decides nothing about them. Outside the view ⇒ not drawn. */
  tags?: WaterfallTag[]
  /** A tag's click, with the tag's frequency. Omitted ⇒ the tags are labels and do nothing.
   *  Disabled while `keyed`: the host's own handler must refuse as well. */
  onTag?: (hz: number) => void
  /** Stack crowded tags in up to this many rows, each over its own frequency, and count the ones
   *  that fit in none (the FT decodes' callsigns, dozens to a slot). Omitted ⇒ one row, every tag
   *  drawn (RTTY's few). */
  tagLanes?: number
  /** Rows at the true `rowMs` (RTTY): the part of a frame a row overshot is carried into the
   *  next, so 50 ms rows on 60 Hz land every 3 frames, not 3 or 4. Omitted ⇒ the overshoot is
   *  dropped, so a row lands on the first frame at or past `rowMs` after the last: 120 ms is
   *  8 frames at 60 Hz, ~133 ms, the cadence the FT surfaces' history depth is judged at. */
  keepRowRemainder?: boolean
  /** JS8's decode filter, lo–hi Hz: the audio outside it is darkened as JS8Call's waterfall darkens
   *  it, black at its 50 % (127 of 255) over the whole height with a yellow line at each edge,
   *  painted last, over the markers (`CPlotter::drawFilter`, CPlotter.cpp:468-503 and :150-154;
   *  WideGraph.cpp:239-240, :616-618). PAINT ONLY: no click, gesture or hit-test reads it. Unset or
   *  null = nothing, so every other mode's waterfall draws exactly as before. */
  shade?: { loHz: number; hiHz: number } | null
  /** The radio's REPORTED filter width, Hz (`snap.radio.filterWidthHz`): drawn as a thin edge
   *  marker at each end of the filter that falls inside the view, so the dark stopband above a
   *  narrow filter reads as the radio's filter rather than as a waterfall cut short. null/absent =
   *  the radio does not report one, and nothing is drawn (a fallback width would place a filter the
   *  radio never said it had).
   *
   *  PLACEMENT IS `audioRowPassband` (spectrum/markers.ts) for `passbandMode`, the radio's mode:
   *  on USB/LSB and their data modes the audio runs up from 0 Hz, so the passband is 0..width and
   *  its upper edge is drawn at the width. The radio never reports its low cut, so the true edge sits
   *  that far higher (typically 100–300 Hz). Only the sideband modes are placed, and only at widths
   *  of 1.8 kHz or more (a narrower data filter may sit on a data shift): every other mode, and any
   *  mode name the allow-list does not know, draws none.
   *
   *  DRAWN UNDER EVERYTHING ELSE on the overlay, one pixel wide at half strength in the well's scale
   *  ink, never filled: it may not hide a decode, a marker or a tag. PAINT ONLY: no click, gesture or
   *  hit-test reads it. */
  passbandHz?: number | null
  /** The radio's mode for `passbandHz`'s placement (the rig's read-back mode, else the sideband). */
  passbandMode?: string | null
}

/** One label on the picture: its text at `hz`. `opacity` 0..1 is the host's (a fading tag);
 *  `dim` marks it as already dealt with (a contest dupe) and is shown as a class. `selected` is
 *  the station the operator is working, which WSJT-X marks in red. `rank` orders a crowd: lower is
 *  kept first (`tagLanes`). */
export interface WaterfallTag {
  key: string
  hz: number
  label: string
  title: string
  opacity: number
  dim: boolean
  selected?: boolean
  rank?: number
}

/** A tag's width before it is drawn, CSS px at text scale 1: `.wf-tag`'s bold 10 px callsign,
 *  its padding and its border. An estimate, generous so two neighbours never touch. */
const tagWidthPx = (label: string) => label.length * 6.6 + 12
/** The gap kept between two tags in one row, CSS px. */
const TAG_GAP_PX = 4
/** Room kept at the right for the count of tags left out, CSS px at text scale 1. */
const TAG_COUNT_PX = 36

/** JS8Call's "Filter Opacity" default, 50 %, as it hands it to the plotter: `int(0.5 * 255)`. */
const SHADE_ALPHA = 127 / 255
/** The filter edge's line: Qt's yellow, as JS8Call draws it. */
const SHADE_EDGE = '#ffff00'

// Default FT8/digital view window (Hz) — the FT8 signals live here, now spanning the full 5 kHz
// spectrum row (`WF_F_MAX`) so stations calling above ~2.9 kHz are visible + clickable. drawRow
// maps the view onto the row via the DTO's lo/hi, so the row and view share the same span.
const F_MIN = 200
const F_MAX = WF_F_MAX
/** The filter-edge marker's strength (`passbandHz`): half, so a signal under it still shows. */
const PASSBAND_ALPHA = 0.5

// Display mapping over the current view window [lo, hi] (defaults = the FT8 view), so
// the waterfall can zoom into a sub-range of the band.
/** The host's contrast curve, fitted to the palette (`curveForPalette`). */
function curveOn(name: ColormapName, curve?: (t: number) => number): ((t: number) => number) | undefined {
  return curve && curveForPalette(name, curve)
}
/** The palette LUT the picture draws through. */
function lutFor(name: ColormapName, curve?: (t: number) => number): Uint8ClampedArray {
  return bakeLut(name, 256, curveOn(name, curve))
}

function freqToX(hz: number, width: number, lo = F_MIN, hi = F_MAX): number {
  const f = Math.max(lo, Math.min(hi, hz))
  return ((f - lo) / (hi - lo)) * width
}

function xToFreq(x: number, width: number, lo = F_MIN, hi = F_MAX): number {
  return lo + (x / width) * (hi - lo)
}

export function Waterfall({
  transmitting,
  rxOffsetHz,
  txOffsetHz,
  theme,
  onTune,
  active = true,
  onPopOut,
  onRemove,
  hideNote,
  paneTitle,
  cursors,
  toneBand,
  markerWidthHz,
  hint,
  rowMs = 120,
  paletteScope,
  txBlanks = false,
  fixedWindow,
  keyed = false,
  stripRef,
  onViewChange,
  headerExtra,
  tools,
  spanChoices,
  zoomKey = FT_ZOOM_KEY,
  contrastCurve,
  tags,
  onTag,
  tagLanes,
  keepRowRemainder = false,
  onRowDoubleClick,
  shade,
  passbandHz,
  passbandMode,
}: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  // Separate transparent overlay for the axis + Rx/Tx markers, so they are NEVER baked into
  // the scrolling spectrum canvas (a moved marker used to freeze into the image and scroll up
  // as a streak — one per past tune). The overlay is cleared every frame.
  const overlayRef = useRef<HTMLCanvasElement>(null)
  const rafRef = useRef<number | null>(null)
  // Master palette ('auto' = theme-driven), shared across every scope; changing it in any
  // mode recolors them all. Manual contrast (gain/zero, 0 = pure auto-AGC) stays local.
  const [palette] = useWaterfallPalette(paletteScope)
  const [gain, setGain] = useState<number>(() => loadKnob(GAIN_KEY))
  const [zero, setZero] = useState<number>(() => loadKnob(ZERO_KEY))
  // Span/zoom: the displayed audio-band window. 0 = the default Std 0–3 kHz view, -1 = Full
  // 0–5 kHz, positive = a sub-window centered on the RX marker. Only the SPAN is state; the
  // window is DERIVED from (span, RX marker) on every render and never stored.
  //
  // ⚠️ The window used to be `useState` too, and that is issue #115 (akhepcat — "waterfall
  // X-axis labels incorrect when switching bandpass"). A stored copy of a derived value has
  // to be re-synced by hand, and there was exactly one writer — the zoom <select>'s onChange
  // below — plus a useState INITIALISER that ran at FIRST RENDER. So a persisted span centered
  // on whatever `rxOffsetHz` happened to be at mount (0 before the first snapshot lands) and
  // then froze: the axis went on labelling 200–800 Hz however far the operator tuned. The
  // labels were always right FOR the window — the window was stale. Deriving it retires the
  // staleness class outright rather than adding a second hand-written writer.
  //
  // Std/Full are FIXED windows (see `zoomRange`), so a retune is a no-op for them — the same
  // edges come back and the rebuild effect below sees no change. And `rxOffsetHz` moves only
  // when the operator moves it (a waterfall click, a decode double-click, `rtty_net`/`psk_net`
  // — RTTY/PSK AFC is reported separately and does NOT drag the netted center), so following
  // it costs one cold re-render per retune, not one per poll.
  const [zoomSpan, setZoomSpan] = useState<number>(() => loadZoom(zoomKey))
  // ⚠️ THE WINDOW HAS MEMORY, so this is not a pure re-derivation (#164). Re-centring on the
  // marker every render made the display PAN: a left-click moves the RX marker, so each click
  // slid the view by up to half a span. `zoomWindow` holds the slice still while the marker is
  // inside it and pages only when it leaves — which keeps #115's guarantee that the window can
  // never be stale. The ref is the previous window; nothing else reads it.
  const prevViewRef = useRef<{ lo: number; hi: number } | null>(null)
  // A fixed window (#101) wins outright and leaves `prevViewRef` alone, so leaving WSPR hands
  // the operator's own zoom window back where they left it. Primitives in the deps: a caller
  // passing a fresh object literal each render must not force a cold rebuild every poll.
  const fixedLo = fixedWindow?.lo
  const fixedHi = fixedWindow?.hi
  const view = useMemo(() => {
    if (fixedLo != null && fixedHi != null) return { lo: fixedLo, hi: fixedHi }
    const next = zoomWindow(prevViewRef.current, rxOffsetHz, zoomSpan)
    prevViewRef.current = next
    return next
  }, [rxOffsetHz, zoomSpan, fixedLo, fixedHi])
  // The tag layer's width and text scale, for stacking crowded tags (`tagLanes`). Until it is
  // measured every tag is drawn in the one row, as without `tagLanes`.
  const tagsRef = useRef<HTMLDivElement>(null)
  const [tagBox, setTagBox] = useState({ w: 0, scale: 1 })
  const hasTags = !!tags && tags.length > 0
  useEffect(() => {
    const el = tagsRef.current
    if (!tagLanes || !el || typeof ResizeObserver === 'undefined') return
    const measure = () => {
      const scale = parseFloat(getComputedStyle(el).getPropertyValue('--text-scale')) || 1
      const w = el.clientWidth
      setTagBox((b) => (b.w === w && b.scale === scale ? b : { w, scale }))
    }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [tagLanes, hasTags])
  const tagLayout = useMemo(() => {
    if (!tags || !tagLanes || !(tagBox.w > 0)) return null
    const span = view.hi - view.lo
    const inView = tags.filter((tag) => tag.hz >= view.lo && tag.hz <= view.hi)
    const lay = (widthPx: number) =>
      laneTags(
        inView.map((tag) => ({
          x: ((tag.hz - view.lo) / span) * tagBox.w,
          w: tagWidthPx(tag.label) * tagBox.scale,
          rank: tag.rank ?? 0,
        })),
        widthPx,
        tagLanes,
        TAG_GAP_PX * tagBox.scale,
      )
    // With some left out, the count takes the right end of the rows.
    let laid = lay(tagBox.w)
    if (laid.hidden > 0) laid = lay(tagBox.w - TAG_COUNT_PX * tagBox.scale)
    return { lane: new Map(inView.map((tag, i) => [tag.key, laid.lane[i]])), hidden: laid.hidden }
  }, [tags, tagLanes, tagBox, view.lo, view.hi])
  // The window, told to whoever asked (`onViewChange`) — on the edges, never on a fresh callback.
  const onViewChangeRef = useRef(onViewChange)
  onViewChangeRef.current = onViewChange
  useEffect(() => {
    onViewChangeRef.current?.(view.lo, view.hi)
  }, [view.lo, view.hi])
  // refs so the animation loop always reads current props without re-subscribing
  const txRef = useRef(transmitting)
  const txBlanksRef = useRef(txBlanks)
  // The overlay's inks, read off the overlay canvas on its first frame and again after every
  // theme or colour-role change (the effect below drops them). See `readOverlayInks`.
  const inksRef = useRef<OverlayInks | null>(null)
  // Settings ▸ Appearance ▸ Colours moves --rx (OK / green) without touching the theme, and Night
  // retunes the well's ground and ink; both move this key.
  const colourRoles = usePaletteKey()
  // Night: an Auto palette resolves to Amber CRT after dark, and on a built-in theme to the
  // theme's own palette (`resolveColormap`).
  const night = useNightActive()
  const skin = useSkinActive()
  const rxOffRef = useRef(rxOffsetHz)
  const txOffRef = useRef(txOffsetHz)
  const cursorsRef = useRef(cursors)
  const toneBandRef = useRef(toneBand)
  const keyedRef = useRef(keyed)
  const markerWidthRef = useRef(markerWidthHz)
  const shadeRef = useRef(shade)
  const passband = audioRowPassband(passbandHz, passbandMode)
  const passbandRef = useRef(passband)
  const activeRef = useRef(active)
  const rowMsRef = useRef(rowMs)
  const keepRemainderRef = useRef(keepRowRemainder)
  const gainRef = useRef(gain)
  const zeroRef = useRef(zero)
  const viewLoRef = useRef(view.lo)
  const viewHiRef = useRef(view.hi)
  // pre-baked colormap LUT (256×RGBA) for the render hot path; rebuilt on palette/theme/night.
  const lutRef = useRef<Uint8ClampedArray>(lutFor(resolveColormap(palette, theme, night, skin), contrastCurve))
  // live legend readout (updated directly, no React re-render at 8 Hz)
  const dbLabelRef = useRef<HTMLSpanElement>(null)
  /** The legend's colour bar: under `LEGEND_BAR_MIN_PX` tall (a short waterfall, the legend held off
   *  the scale) the legend is hidden whole rather than left as a lone "0" that reads as a frequency. */
  const legendBarRef = useRef<HTMLDivElement>(null)
  // The picture is the spectrum renderer's (ui/src/spectrum). It keeps every row as DATA, the
  // flattened values at the feed's own resolution, each with its own frequency span and the range it
  // was drawn in, and draws through WebGL2 or canvas-2D from that history: a palette, zoom, resize,
  // flow, pause or 3D change is a redraw from data, never a resample of pixels. It draws into its own
  // layer (`.waterfall-render`), over `.waterfall-canvas` and under the overlay. `.waterfall-canvas` is
  // no longer painted, and stays exactly where it was as the box every gesture lands on and the
  // click→offset mapping measures: the layers above it take no pointer events, so where a click
  // tunes did not move (Waterfall.offsets.test.tsx, and the harness's `offsets` probe, pin it).
  const renderHostRef = useRef<HTMLDivElement>(null)
  const rendererRef = useRef<SpectrumRenderer | null>(null)
  const [paused, setPaused] = useState(false)
  const pausedRef = useRef(paused)
  pausedRef.current = paused
  // 3DSS: the perspective stacked-spectrum "alternate waterfall", drawn from the SAME history
  // ring. Per-surface persisted.
  const [dss, setDss] = useState<boolean>(() => surfaceGet(THREED_KEY) === '1')
  const dssRef = useRef(dss)
  dssRef.current = dss
  // Scroll direction of the flat 2D waterfall. true (THE DEFAULT since 2026-08-15) = newest row
  // at the TOP, history travelling down. false mirrors it — what every build through 1.3.2 did.
  // ⚠️ BOTH render paths read this ref and must never disagree: the hot path's copyWithin +
  // where the new row is written, and `renderInto`'s cold rebuild (which re-runs on palette,
  // theme, zoom, resize, pause/scrollback and 2D↔3D). A half-flip tears the picture.
  // The 3DSS view is deliberately unaffected — it keeps its own front-to-back perspective.
  const [newestAtTop, setNewestAtTop] = useState<boolean>(() => surfaceGet(FLOW_KEY) !== 'up')
  const newestAtTopRef = useRef(newestAtTop)
  newestAtTopRef.current = newestAtTop
  /** Scrollback while paused: the age of the newest row on screen (0 = the live tail). A row
   *  committed while paused adds one, so the paused picture holds still. */
  const offsetRef = useRef(0)
  /** The time a row of the flat picture was drawn, from its height in the canvas (CSS px), read
   *  through the renderer's own row mapping; set by the drawing effect, which owns the geometry. */
  const rowTimeAtRef = useRef<((yCss: number) => number | null) | null>(null)
  /** Cold-path re-render hook, owned by the canvas effect (null until mounted). */
  const rebuildRef = useRef<(() => void) | null>(null)
  /** Restarts the draw loop, which stops while the waterfall is hidden (`active` false); owned by
   *  the canvas effect (null until mounted). A no-op while the loop runs. */
  const wakeRef = useRef<(() => void) | null>(null)
  /** Settings ▸ Appearance ▸ Scale digits size (#586): multiplies the frequency scale's text scale
   *  only — its digits, their spacing and the strip's height. 1 as it ships. */
  const scaleDigits = useScaleDigitsFactor()
  const scaleDigitsRef = useRef(scaleDigits)
  scaleDigitsRef.current = scaleDigits

  txRef.current = transmitting
  txBlanksRef.current = txBlanks
  rxOffRef.current = rxOffsetHz
  txOffRef.current = txOffsetHz
  cursorsRef.current = cursors
  toneBandRef.current = toneBand
  keyedRef.current = keyed
  markerWidthRef.current = markerWidthHz
  shadeRef.current = shade
  passbandRef.current = passband
  activeRef.current = active
  rowMsRef.current = rowMs
  keepRemainderRef.current = keepRowRemainder
  gainRef.current = gain
  zeroRef.current = zero
  viewLoRef.current = view.lo
  viewHiRef.current = view.hi

  // Rebuild the LUT synchronously before paint (useLayoutEffect, not useEffect)
  // so it changes atomically with the legend gradient (a sync useMemo below) on
  // a theme switch — no frame where the legend and the canvas colormap disagree.
  useLayoutEffect(() => {
    lutRef.current = lutFor(resolveColormap(palette, theme, night, skin), contrastCurve)
    // Recolor the ACCUMULATED history in the new palette — the old pixel-scroll canvas
    // could only affect rows painted after the switch.
    rebuildRef.current?.()
  }, [palette, theme, night, skin, contrastCurve])
  // …and the overlay's inks are read afresh on the next frame after a theme switch or a colour-role
  // pick, before paint for the same reason: the markers must never lag the sign they agree with.
  useLayoutEffect(() => {
    inksRef.current = null
  }, [theme, colourRoles])

  // The view window moved — a zoom pick, or the RX marker moving under a zoomed view (issue
  // #115). Re-render the ACCUMULATED history at the new edges, the same cold path a palette
  // switch takes; without it the operator watches the old image scroll under a re-labelled
  // axis. `viewLoRef`/`viewHiRef` are assigned in the render body above, so they already hold
  // the new edges by the time this runs. useLayoutEffect (not useEffect) for the same reason
  // as the LUT: the picture and the axis overlay must never disagree for a frame.
  // ⚠️ This is the ONLY repaint-on-window-change path now. The zoom <select> used to poke the
  // refs and call the rebuild by hand, which is exactly why the window followed a zoom pick
  // and nothing else. Do not re-add that poke — a second writer is how #115 happened.
  useLayoutEffect(() => {
    rebuildRef.current?.()
  }, [view.lo, view.hi])
  // The scale digits' size moved: the strip's height moved with it, so the picture above it is drawn
  // again at once (the overlay follows on the next frame, its key carrying the size), and the legend's
  // height cap moved too (below), so whether its bar is squeezed is read again.
  useLayoutEffect(() => {
    rebuildRef.current?.()
    const bar = legendBarRef.current
    if (bar) bar.parentElement?.toggleAttribute('data-squeezed', bar.clientHeight < LEGEND_BAR_MIN_PX)
  }, [scaleDigits])

  // Legend gradient (weak→strong, bottom→top) for the active colormap.
  const legendGradient = useMemo(() => {
    const name = resolveColormap(palette, theme, night, skin)
    const curve = curveOn(name, contrastCurve)
    const stops: string[] = []
    // A curve bends the ramp, so the legend takes twice the stops to follow it.
    const N = curve ? 16 : 8
    for (let i = 0; i <= N; i++) {
      const [r, g, b] = sampleLut(name, curve ? curve(i / N) : i / N)
      stops.push(`rgb(${r},${g},${b}) ${Math.round((i / N) * 100)}%`)
    }
    return `linear-gradient(to top, ${stops.join(', ')})`
  }, [palette, theme, night, skin, contrastCurve])

  useEffect(() => {
    const canvas = canvasRef.current
    const host = renderHostRef.current
    if (!canvas || !host) return
    // `canvas` is the gesture box and is measured, never painted; the renderer puts its own canvas
    // in `host` (see `renderHostRef`) and draws the picture there.
    const renderer = createSpectrumRenderer(host)
    rendererRef.current = renderer
    // Marker/axis overlay context (transparent, cleared when it redraws). Optional — if it can't be
    // acquired, drawOverlay simply no-ops on the markers rather than crashing the spectrum loop.
    const overlay = overlayRef.current
    const octx = overlay?.getContext('2d') ?? null
    const release = () => {
      renderer.destroy()
      if (rendererRef.current === renderer) rendererRef.current = null
    }
    // Nothing to draw on at all (no canvas context of either kind, as under jsdom): no loop, as the
    // waterfall has always done where it could not paint.
    if (renderer.backend === 'none' && !octx) return release

    let running = true
    // Single-flight guard WITH a watchdog: never overlap async drawRow calls, and never let
    // one that does not settle latch the waterfall dead for the life of the mount. See
    // `RowFetchLatch` for the failure this closes and why the generation counter is load-bearing.
    const latch = new RowFetchLatch('waterfall')
    let acc = 0
    let last = performance.now()
    // Row cadence comes from the rowMs prop (via ref — this effect runs once): 120 on the FT
    // surfaces, 50 on the live-instrument surfaces (RTTY / SSTV band). See the prop doc.
    const ROW_MS_REDUCED = 480 // gentler cadence under reduced-motion

    // Reduced motion: the OS preference OR the in-app `data-motion=reduce`
    // escape hatch (slow field rigs). The waterfall is a live instrument, so we
    // slow the scroll cadence rather than freezing it. Read live each frame so
    // the toggle takes effect without a remount.
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)')
    const reducedMotion = () =>
      mq.matches || document.documentElement.getAttribute('data-motion') === 'reduce'

    // visual-AGC state: EMA-smoothed floor/ceiling across rows (slow attack/
    // release so a strong signal keying up doesn't black out the noise floor).
    let agcFloor = 0
    let agcCeil = 1
    // Display window after the operator's manual gain/zero is applied (the values the
    // row + legend actually render with); identical to agc* when gain=zero=0.
    let dispFloor = 0
    let dispCeil = 1
    let agcInit = false
    const AGC_ALPHA = 0.1
    /** The last auto range (`DIGITAL_WATERFALL_RANGE` 'auto'), held through our own transmission. */
    let autoBase = { floor: 0, ceil: 1 }

    // Reused FLATTENED-row scratch (bin count) — no per-row garbage. `flattenRow` writes here and
    // every downstream read in drawRow is of this buffer, never of the raw DTO row; the renderer
    // copies it into its history when the row is committed.
    let flatBuf: Float32Array | null = null
    /** The number the next committed row carries (the audio row command numbers nothing itself). */
    let seq = 0
    /** The picture needs drawing: a committed row, a resize, or a cold change (palette, view, flow,
     *  3D, pause, scrollback). It is drawn at most once a frame, and not at all while nothing moved. */
    let dirty = true
    /** Everything the overlay drew from last time (see `overlayKeyOf`); '' = draw it again. */
    let overlayKey = ''
    const drawPicture = () => {
      dirty = false
      renderer.draw(scene())
    }
    // Cold-path re-render: palette/theme switch, zoom change, scrollback, resize, 2D↔3D, flow. Drawn
    // at once while the waterfall shows (the layout effects call this before paint, so the picture
    // and the legend change together); a hidden one draws when it shows again.
    const rebuildFromHistory = () => {
      dirty = true
      if (activeRef.current) drawPicture()
    }
    rebuildRef.current = rebuildFromHistory

    // Backing-store + CSS↔device mapping. The app scales the whole UI with CSS
    // `zoom` (90/110/125%), so `getBoundingClientRect() × devicePixelRatio` does
    // NOT equal the real device-pixel count — under zoom the two never line up, so
    // the old sizing oscillated and the resize re-cleared the canvas every frame
    // (the flicker, present only at zoom ≠ 100%). The fix: size the backing store
    // from the ResizeObserver's `devicePixelContentBoxSize` — the EXACT device
    // pixels the canvas occupies, correct under any zoom × dpr — and derive the
    // draw scale (device px per CSS px) from it for the overlay transform.
    let devW = 0 // backing-store width  (device px)
    let devH = 0 // backing-store height (device px)
    let cssW = 1 // CSS px width  (for overlay coords)
    let cssH = 1 // CSS px height
    let scaleX = 1 // device px per CSS px (= zoom × dpr)
    let scaleY = 1
    const measure = (entry?: ResizeObserverEntry): { dW: number; dH: number } => {
      const dpcb = entry?.devicePixelContentBoxSize?.[0]
      if (dpcb) return { dW: Math.max(1, dpcb.inlineSize), dH: Math.max(1, dpcb.blockSize) }
      // Fallback (no device-pixel-content-box support): rect × dpr.
      const dpr = window.devicePixelRatio || 1
      return {
        dW: Math.max(1, Math.round(cssW * dpr)),
        dH: Math.max(1, Math.round(cssH * dpr)),
      }
    }
    // Bottom freq-axis strip (CSS px) — thinner when the waterfall is a short
    // horizontal strip (top layout) so it doesn't eat the limited height.
    // (Defined BEFORE resize(): the history-rebuild path inside resize uses it.)
    // #215: every piece of overlay text (and the strip that holds the digits) follows the UI
    // scale. Refreshed in resize() from the canvas box — see `overlayTextScale` for why the
    // transform alone does not carry the zoom on Chromium.
    let textScale = 1
    // The scale strip's own text scale: the UI scale's, times the scale digits' size (#586). At
    // 100 % that is `textScale` itself, so the strip is drawn exactly as before the setting.
    const stripScale = () => textScale * scaleDigitsRef.current
    const axisHFor = (h: number) => scaleStripHeight(h, stripScale())
    /** What the renderer draws, read off the refs. No trace: the waterfall fills the canvas above the
     *  frequency-axis strip, which stays the palette floor under the overlay's axis. */
    const scene = (): SpectrumScene => ({
      view: { loHz: viewLoRef.current, hiHz: viewHiRef.current },
      lut: lutRef.current,
      layout: { traceH: 0, stripH: Math.round(axisHFor(cssH) * scaleY), lineWidth: 1 },
      // A pixel over several bins shows their maximum, as `resampleRow` always drew it.
      detector: 'peak',
      mode: dssRef.current ? 'dss' : '2d',
      offsetRows: offsetRef.current,
      newestAtTop: newestAtTopRef.current,
      trace: null,
    })

    // The row under a height in the canvas, by the mapping the paused time tape reads (newest row
    // at the top by default, at the bottom when the flow is flipped): its drawn time, or null on
    // the axis strip, past the history, or in the 3D view.
    rowTimeAtRef.current = (yCss: number) => {
      const wfH = cssH - axisHFor(cssH)
      if (dssRef.current || yCss < 0 || yCss >= wfH) return null
      const devRows = Math.max(1, Math.round(wfH * scaleY))
      const yDev = Math.min(devRows - 1, Math.round(yCss * scaleY))
      const age = offsetRef.current + (newestAtTopRef.current ? yDev : devRows - 1 - yDev)
      return renderer.rowAt(age)?.tMs ?? null
    }

    const resize = (entry?: ResizeObserverEntry) => {
      const rect = canvas.getBoundingClientRect()
      // While the cockpit is hidden (kept mounted but display:none across nav) the
      // canvas measures ~0. Do NOT reclear/shrink the backing store to 1×1 — keep
      // the accumulated waterfall so it's intact when we navigate back. (A genuine
      // 0-size only happens when hidden or mid-layout; never resize away real history.)
      if ((canvas.offsetParent === null || rect.width < 2 || rect.height < 2) && devW > 0 && devH > 0) {
        return
      }
      cssW = Math.max(1, rect.width)
      cssH = Math.max(1, rect.height)
      textScale = overlayTextScale(rect.width, canvas.offsetWidth)
      const bar = legendBarRef.current
      if (bar) bar.parentElement?.toggleAttribute('data-squeezed', bar.clientHeight < LEGEND_BAR_MIN_PX)
      const { dW, dH } = measure(entry)
      // Keep the draw scale fresh even when the pixel size is unchanged.
      scaleX = dW / cssW
      scaleY = dH / cssH
      if (dW === devW && dH === devH) return // exact-integer size stable → no reclear
      // The renderer's canvas takes the same device-pixel size. Sizing it CLEARS it — but history
      // lives as DATA, so a (rare, real) size change simply redraws the picture from it: smear-free
      // at the new geometry, and an empty history still reads as a quiet band (the palette floor).
      devW = dW
      devH = dH
      renderer.resize(dW, dH)
      rebuildFromHistory()
      // Keep the overlay backing store the same device size (it holds no history, so a plain resize
      // is fine — and it clears it, so it is drawn again).
      if (overlay && (overlay.width !== dW || overlay.height !== dH)) {
        overlay.width = dW
        overlay.height = dH
        overlayKey = ''
      }
    }
    resize()
    const ro = new ResizeObserver((entries) => resize(entries[0]))
    // Observe in device-pixel-content-box so we get the exact backing-store size
    // under CSS zoom; fall back to the default box if unsupported.
    try {
      ro.observe(canvas, { box: 'device-pixel-content-box' })
    } catch {
      ro.observe(canvas)
    }

    const drawRow = async (myGen: number) => {
      // Fetch FIRST, so the scroll + new-row blit stay atomic and 1:1 with data:
      // an empty/failed row must NOT scroll (that would duplicate + smear the
      // bottom line and desync the AGC/legend from the displayed pixels).
      let spec
      try {
        spec = await getSpectrumRow(txRef.current)
      } catch {
        return
      }
      // Superseded while we were awaiting: the watchdog gave this call up for lost and the
      // waterfall has moved on. Resolving late must not append a row out of order — a stale
      // row would put a wrong scanline into the history every picture is drawn from.
      if (!latch.owns(myGen)) return
      const row = spec.row
      if (!row || row.length === 0) return
      // The FT8/FT4 waterfall shows the AUDIO passband (0–5000 Hz) and is NOT source-aware, so a
      // native RF-panadapter row (absolute MHz span, e.g. a native-CI-V Icom scope) would map every
      // column out of range → a flat colormap-floor field. Backend gating stops feeding RF rows in
      // DATA mode, but skip one here too as defense in depth: keep the last audio frame rather than
      // blanking. (PhoneScope, the CW/Phone scope, IS source-aware and renders RF rows correctly.)
      if (spec.source && isRfScopeSource(spec.source)) return

      const nBins = row.length
      const rowLo = spec.loHz ?? F_MIN
      const rowHi = spec.hiHz ?? F_MAX

      // FLATTEN FIRST — before anything measures, draws or stores this row. `flattenRow`
      // removes the rig's passband tilt and filter curvature and nothing else, which is what
      // lets the parked black point below be stated as an absolute number of dB over the noise
      // rather than over "the median of whatever is in view". Without it the effective park
      // drifts to 10 dB at the quiet end of a 15 dB-tilt passband and goes NEGATIVE at the loud
      // end — a bright field and deleted signals at once, and which signal survives decided by
      // where it sits in the passband instead of by its SNR.
      //
      // Every downstream read is of `frow`, deliberately: the AGC and the history the renderer
      // draws every picture from (live, and on every zoom/palette/resize) must describe the same
      // row, or the accumulated waterfall would not be the one the legend measured.
      //
      // NOT in the producer. `tuneSnap.ts::detectSignal` thresholds a click against a
      // percentile of the row it is handed and then MOVES THE RADIO; PhoneScope/MiniSpectrum
      // draw a trace whose shape IS the rig's passband. Flattening at the source would have
      // reached all three. See `flattenRow`'s header.
      if (!flatBuf || flatBuf.length !== nBins) flatBuf = new Float32Array(nBins)
      // The baseline is fitted over 0–4000 Hz only, the span it was measured on (`WF_FLATTEN_FIT_HZ`).
      flattenRow(row, flatBuf, ((WF_FLATTEN_FIT_HZ - rowLo) / (rowHi - rowLo)) * nBins)
      const frow = flatBuf
      // ⚠️ OUR OWN TX ZEROES THE ROW AT THE SOURCE (operator retest, 2026-08-16: the first
      // dark-band fix darkened only the HISTORY copy, and the live hot path below paints
      // `frow` independently — so the drawn waterfall still replayed the held row bright,
      // and live and rebuild disagreed, the exact divergence the shared-mapping discipline
      // in this file exists to prevent). Zeroing `frow` itself puts the floor into the history
      // by construction, so the live picture and every rebuild show it alike. The
      // AGC is frozen on the same flag, so the darkness cannot re-create the key-up clamp.
      //
      // ⚠️ ONLY WHERE THE OVER IS SHORT — see the `txBlanks` prop. The dark band is honest
      // ONLY because an FT8/FT4 over lasts 13 seconds: it reads as "that was us", and during
      // it there genuinely is no receiver to picture. The same band under RTTY or SSTV runs
      // for minutes, and a waterfall that scrolls solid black for minutes is
      // indistinguishable from one that has died — field reports (2026-08-17) called exactly
      // that "the waterfall stops". Those surfaces therefore paint the row they are served;
      // the backend's transmit hold makes that the last real picture of the band rather than
      // the muted codec, so the key-up clamp this whole mechanism exists to prevent cannot
      // come back through this branch either.
      const blanking = txBlanksRef.current && txRef.current
      if (blanking) frow.fill(0)

      // visual-AGC over the VISIBLE window only, EMA-smoothed across frames.
      //
      // The window used to be fitted to the WHOLE row, and that is not a detail: the row spans
      // 0–4000 Hz while the default view draws 200–3000, and every SSB/DATA filter leaves a ~40 dB
      // dead cliff above ~3.3 kHz. So ~15% of the row sat 40 dB below anything drawn, the 5th
      // percentile landed INSIDE it, and ~38 dB of the window was spent bridging digital silence to
      // the noise floor — which is what put the noise at mid-palette. PhoneScope.tsx:414-419 has
      // done it over the visible window since it was written, for the same reason (a loud signal
      // outside the view must not compress what is shown); this is that fix, arriving late.
      //
      // ⭐ AND INSIDE THE RADIO'S PASSBAND where it reports one (`noiseFloorWindowHz`, the audio
      // scope's rule): Full now reaches 5000 Hz, and over a 2.4 kHz filter half of that is stopband,
      // where the median would land and light the whole passband.
      const binHz = (rowHi - rowLo) / nBins
      const pbNow = passbandRef.current
      const fw = noiseFloorWindowHz(
        { lo: viewLoRef.current, hi: viewHiRef.current },
        pbNow ? { lo: pbNow.loHz, hi: pbNow.hiHz, anchor: pbNow.loHz } : null,
        false,
        8 * binHz,
      )
      const vLo = Math.max(0, Math.floor((fw.lo - rowLo) / binHz))
      const vHi = Math.min(nBins, Math.ceil((fw.hi - rowLo) / binHz))
      const visible = vHi - vLo >= 8 ? frow.slice(vLo, vHi) : frow
      const { floor, ceil } = agcRange(visible, WF_FLOOR_PCT)
      // ⚠️ THE AGC FREEZES WHILE TRANSMITTING — the post-TX red band (operator-relayed
      // report, 2026-08-16). While keyed, the rig's codec returns a muted receiver, the row
      // collapses toward digital silence, and this EMA followed it down; on key-up the
      // returning band noise sat ~40 dB above the collapsed window and every bin clamped to
      // the hot end of the palette for the EMA's ~2.7 s recovery — a full-width red band,
      // 10-23 rows tall. Holding the window through TX means key-up resumes from the
      // pre-TX picture. The backend holds its published row through TX as well (the same
      // report's second seam), so this guard mostly sees the LAST REAL row anyway — it
      // remains because a monitor path or an in-flight row can still arrive keyed.
      //
      // Paired with the fill above on the SAME condition, deliberately: the freeze is what
      // stops the zeroed row from re-creating the key-up clamp, so a surface that does not
      // blank must not freeze either — it is being served the real band and its AGC should
      // track it. Splitting the two conditions is how the clamp comes back.
      if (!blanking) {
        if (!agcInit) {
          agcFloor = floor
          agcCeil = ceil
          agcInit = true
        } else {
          agcFloor += (floor - agcFloor) * AGC_ALPHA
          agcCeil += (ceil - agcCeil) * AGC_ALPHA
        }
        if (DIGITAL_WATERFALL_RANGE === 'auto') autoBase = autoRange(frow, WF_DB_SPAN, vLo, vHi)
      }
      // Park the black point WF_PARK_DB above the measured noise median and hold a minimum
      // window (see parkFloor) — the default that makes an empty band read black instead of a
      // bright dancing field. Then the operator's manual gain (contrast) / zero (baseline) on
      // top: both 0 → exactly this default, and Zero still slides ±½ window either side of it.
      // (`DIGITAL_WATERFALL_RANGE` in waterfall.ts is where the rig scope's auto range would
      // replace the park; it is the park until the operator rules.)
      const base = DIGITAL_WATERFALL_RANGE === 'auto' ? autoBase : parkFloor(agcFloor, agcCeil)
      ;({ floor: dispFloor, ceil: dispCeil } = applyGainZero(
        base.floor,
        base.ceil,
        gainRef.current,
        zeroRef.current,
      ))
      // live legend readout: dynamic range bottom→top, in dB relative to the current
      // strongest signal (top = 0 dBr). A degenerate span (silent/all-zero band) reads
      // ~0 dBr, not a fabricated full-scale range.
      //
      // The row's intensity axis is LINEAR IN dB (2026-08-04), so the displayed range is
      // just the AGC window's height scaled by WF_DB_SPAN — one multiply, and it is now
      // actually true. The old `20·log10(dispFloor/dispCeil)` read the axis as an amplitude
      // ratio, which it no longer is; left alone it would have gone on printing a confident
      // number that no longer meant anything.
      //
      // Written only when it changes (#670): the same text written again still replaces the text
      // node, and in WebKitGTK that lays out the whole document, eight times a second. Measured on
      // FT's screen with a busy Band Activity, it was about a quarter of the web process's load.
      if (dbLabelRef.current) {
        const range = dispCeil - dispFloor > MIN_SPAN ? -Math.round(spanDb(dispFloor, dispCeil)) : 0
        const reading = String(range).replace('-', '−')
        if (dbLabelRef.current.textContent !== reading) dbLabelRef.current.textContent = reading
      }

      // Commit the row to the renderer's history: the flattened values themselves, over the ROW's
      // OWN frequency span (carried in the DTO), with the range they are drawn in. Every picture —
      // the live one and every cold rebuild (palette, zoom, resize, flow, 3D, scrollback) — is drawn
      // from it through the same per-pixel mapping, so a rebuild repaints history exactly as it was
      // drawn live. TX rows arrive already zeroed at the source above, so an over reads as the quiet
      // gap it actually was (WSJT-X's own picture), live and in every rebuild.
      renderer.commitRow(
        { seq: ++seq, tMs: Date.now(), loHz: rowLo, hiHz: rowHi, bins: frow, dbPerUnit: WF_DB_SPAN },
        { floor: dispFloor, ceil: dispCeil },
      )

      // PAUSED: history keeps accumulating (nothing is lost) but the VIEW is frozen — the newest
      // row on screen ages by one, so the picture holds still and a scrollback stays where it was.
      // drawOverlay renders the pause chip + time tape. Live, the row scrolls in on the next frame
      // (and the 3D stack redraws), in the direction the operator chose (FLOW_KEY).
      if (pausedRef.current) {
        offsetRef.current = Math.min(offsetRef.current + 1, Math.max(0, renderer.rows - 1))
      } else {
        dirty = true
      }
    }

    /** The words the paused overlay prints: the chip, then the time tape's four ages top to
     *  bottom ('' where no row is there yet). The overlay key is built from these same strings,
     *  so it is drawn exactly when one of them changes — each age ticks over on its own row's
     *  rounded second (`ageLabel`), not when the wall clock's second turns. Each tape age is read
     *  off the SAME mapping the renderer paints with — newest end at the bottom by default, at
     *  the top when the operator has flipped the scroll direction.
     *  ⚠️ This used to be a plain `off + (devRows-1)·i/5`, i.e. ages increasing DOWNWARD, which
     *  was upside down against the picture in the only direction that existed: it labelled the
     *  top (oldest) rows as the most recent. Mirrored, not merely flipped. */
    const pausedLabels = (wfH: number): string[] => {
      const off = offsetRef.current
      const at = Date.now()
      // The chip is a STATE MESSAGE and comes from the catalog; the age beside it (and the
      // time tape below, and the axis) are measurements drawn as tick labels.
      const newest = renderer.rowAt(off)
      const backLabel = newest ? ageLabel(at - newest.tMs) : t('waterfall.paused.now')
      const labels = [off > 0 ? t('waterfall.paused.back', { age: backLabel }) : t('waterfall.paused')]
      const devRows = Math.max(1, Math.round(wfH * scaleY))
      for (let i = 1; i <= 4; i++) {
        const yDev = Math.round(((devRows - 1) * i) / 5)
        const fr = renderer.rowAt(off + (newestAtTopRef.current ? yDev : devRows - 1 - yDev))
        labels.push(fr ? `−${ageLabel(at - fr.tMs)}` : '')
      }
      return labels
    }

    const drawOverlay = () => {
      // The axis + Rx/Tx markers render on the SEPARATE overlay canvas (transparent, fully
      // cleared each time it is drawn). This is what keeps a moved marker from freezing into the
      // scrolling picture, which only the renderer touches.
      if (!octx) return
      // Draw in CSS px; map to the device-pixel store via the measured scale
      // (= zoom × dpr), so the axis + markers stay aligned with the spectrum at
      // any UI zoom. (The spectrum path blits in device px and ignores this.)
      octx.setTransform(scaleX, 0, 0, scaleY, 0, 0)
      const W = cssW
      const H = cssH
      // Clear the entire overlay — no marker/axis pixel survives into the next drawing.
      octx.clearRect(0, 0, W, H)
      const AXIS_H = axisHFor(H)
      const wfH = H - AXIS_H
      const ink = (inksRef.current ??= readOverlayInks(overlay!))

      // --- bottom frequency axis ---
      // Part of the dark display in either theme (styles.css DISPLAY WELLS) — it used to turn
      // pale in the light theme, a light band across the bottom of a dark picture. The alphas
      // are the old strip's: the ground lets a trace of the floor through, the scale is dimmed.
      // The strip is the one every waterfall and scope draws (`freqScale.ts`): audio hertz at a step
      // the span and the room choose — 500 Hz on Std and Full, finer when zoomed in, wider apart on
      // a narrow pane or a large text size.
      const vlo = viewLoRef.current
      const vhi = viewHiRef.current
      const st = stripScale()
      drawScaleStrip(octx, {
        w: W,
        top: wfH,
        h: AXIS_H,
        marks: scaleTicks(vlo, vhi, W, SCALE_MIN_GAP_PX * st).map((f) => ({ x: freqToX(f, W, vlo, vhi), label: `${f}` })),
        ground: ink.ground,
        ink: ink.scale,
        fontPx: 10 * st,
        gfx: 1,
        text: st,
      })

      // (No per-decode callsign labels on the waterfall — WSJT-X keeps the
      // spectrum clean; callsigns live in the Band Activity list. Only the
      // Rx/Tx markers are drawn.)

      // Paused: a chip + a right-edge time tape so scrollback has a scale. The tape maps
      // viewport rows → their stored timestamps (device rows ÷ scaleY = CSS rows).
      if (pausedRef.current) {
        const [chip, ...tape] = pausedLabels(wfH)
        octx.font = `600 ${10 * textScale}px system-ui, sans-serif`
        octx.fillStyle = 'rgba(255,200,80,0.95)'
        octx.fillText(chip, 6 * textScale, 20 * textScale)
        // Time tape: 4 evenly spaced age labels down the right edge (see `pausedLabels`).
        octx.globalAlpha = 0.7
        octx.fillStyle = ink.scale
        octx.font = `${9 * textScale}px system-ui, sans-serif`
        tape.forEach((label, i) => {
          if (label) octx.fillText(label, W - 34 * textScale, (wfH * (i + 1)) / 5)
        })
        octx.globalAlpha = 1
      }

      // The radio's filter edges, FIRST of everything drawn on the picture so every mark, band and
      // tag lands over them: one pixel, half strength, never a fill (`passbandHz`). An edge outside
      // the view (the 0 Hz end of a USB passband, always) is not drawn — never clamped to the edge.
      const pb = passbandRef.current
      if (pb) {
        octx.globalAlpha = PASSBAND_ALPHA
        octx.fillStyle = ink.scale
        for (const hz of [pb.loHz, pb.hiHz]) {
          if (hz > vlo && hz < vhi) octx.fillRect(Math.round(freqToX(hz, W, vlo, vhi)), 0, 1, wfH)
        }
        octx.globalAlpha = 1
      }

      // The tone band, under the cursors so its edges never hide them. Clipped to the view; a
      // band wholly outside a zoom window draws nothing.
      const band = toneBandRef.current
      if (band) {
        const a = Math.max(vlo, Math.min(band.loHz, band.hiHz))
        const b = Math.min(vhi, Math.max(band.loHz, band.hiHz))
        if (b > a) {
          octx.globalAlpha = keyedRef.current ? 0.3 : 0.16
          octx.fillStyle = keyedRef.current ? ink.tx : ink.rx
          const x0 = freqToX(a, W, vlo, vhi)
          octx.fillRect(x0, 0, freqToX(b, W, vlo, vhi) - x0, wfH)
          octx.globalAlpha = 1
        }
      }

      // Named cursors (e.g. RTTY mark/space) REPLACE the RX/TX markers when
      // supplied; the FT8 path (cursors undefined) keeps the existing draw.
      const cursors = cursorsRef.current
      if (cursors) {
        octx.font = `600 ${10 * textScale}px system-ui, sans-serif`
        for (const c of cursors) {
          if (c.hz < vlo || c.hz > vhi) continue // scrolled outside a zoom window
          const cx = freqToX(c.hz, W, vlo, vhi)
          octx.fillStyle = ink.color(c.color)
          octx.fillRect(cx - 1, 0, 2, wfH)
          octx.fillText(c.label, Math.min(W - 14 * textScale, cx + 3), 9 * textScale)
        }
      } else {
        // --- TX marker (red) then RX marker (green), drawn last so they're on top ---
        // Markers map through the same view; skip one that's scrolled outside a zoom
        // window, and never draw a line whose own frequency is outside it (else freqToX
        // would clamp it misleadingly to the edge).
        // `--tx` / `--rx`, so the scope agrees with the ON AIR sign; the line is dimmer than its
        // label, and the TX line brightens while we transmit — by alpha, never by hue.
        //
        // With a width (`markerWidthHz`) a marker is WSJT-X's bracket: its line stays exactly
        // where the single line was, a second line stands on the signal's top tone, and a bar
        // closes the pair — TX's along the top edge, RX's along the bottom, as WSJT-X stacks its
        // red bracket over its green one. The bar fills only the gap between the two lines, so
        // no pixel is painted twice under the alpha; where a line is out of view it runs to the
        // edge. A 1 px keyline of the well's ground on the bar's inner edge keeps it legible where
        // it crosses a signal (WSJT-X's brackets sit on a plain scale; these sit on the picture).
        // The label follows the top-tone line. Width 0 draws exactly the single line.
        const width = markerWidthRef.current
        const bw = width != null && width > 0 ? width : 0
        /** Draw one marker; returns the x its label follows, with `color` left as the fill. */
        const drawMarker = (hz: number, color: string, barY: number, keyY: number): number => {
          const x0 = freqToX(hz, W, vlo, vhi)
          const x1 = freqToX(hz + bw, W, vlo, vhi)
          const lowIn = hz >= vlo
          const topIn = hz + bw <= vhi
          octx.fillStyle = color
          if (lowIn) octx.fillRect(x0 - 1, 0, 2, wfH)
          if (bw > 0) {
            if (topIn) octx.fillRect(x1 - 1, 0, 2, wfH)
            const a = lowIn ? x0 + 1 : x0
            const b = topIn ? x1 - 1 : x1
            if (b > a) {
              octx.fillRect(a, barY, b - a, 2)
              octx.fillStyle = ink.ground
              octx.fillRect(a, keyY, b - a, 1)
              octx.fillStyle = color
            }
          }
          return x1
        }

        const txOff = txOffRef.current
        if (txOff + bw >= vlo && txOff <= vhi) {
          octx.globalAlpha = txRef.current ? 0.95 : 0.7
          const txx = drawMarker(txOff, ink.tx, 0, 2)
          octx.globalAlpha = 1
          octx.font = `600 ${10 * textScale}px system-ui, sans-serif`
          octx.fillText('TX', Math.min(W - 18 * textScale, txx + 3), 9 * textScale)
        }

        const rxOff = rxOffRef.current
        if (rxOff + bw >= vlo && rxOff <= vhi) {
          octx.globalAlpha = 0.9
          const rxx = drawMarker(rxOff, ink.rx, wfH - 2, wfH - 3)
          octx.globalAlpha = 1
          octx.font = `600 ${10 * textScale}px system-ui, sans-serif`
          octx.fillText('RX', Math.min(W - 18 * textScale, rxx + 3), wfH - 6 * textScale)
        }
      }

      // JS8's decode filter, last and over everything, as JS8Call paints it: each side outside it
      // darkened top to bottom, and a yellow line at an edge that is in view. A side outside the
      // view has nothing to darken; a filter wholly to one side of it darkens the whole view
      // (freqToX clamps to the window's edges).
      const filter = shadeRef.current
      if (filter) {
        const lx = freqToX(filter.loHz, W, vlo, vhi)
        const hx = freqToX(filter.hiHz, W, vlo, vhi)
        octx.globalAlpha = SHADE_ALPHA
        octx.fillStyle = '#000000'
        if (filter.loHz > vlo) octx.fillRect(0, 0, lx, H)
        if (filter.hiHz < vhi) octx.fillRect(hx, 0, W - hx, H)
        octx.globalAlpha = 1
        octx.fillStyle = SHADE_EDGE
        if (filter.loHz > vlo && filter.loHz < vhi) octx.fillRect(lx, 0, 1, H)
        if (filter.hiHz > vlo && filter.hiHz < vhi) octx.fillRect(hx, 0, 1, H)
      }
    }

    /** Everything the overlay draws from, as one string: it is drawn again only when this moves
     *  (or its inks were dropped). Paused, the chip and the time tape print ages, which move with
     *  the clock — so the words they print are in the key (`pausedLabels`): an age ticking over,
     *  a scrollback step or a flow flip redraws at once; a row committed while paused does not, as
     *  the offset moves with it and every printed word holds still. Live, nothing paused is drawn,
     *  so leaving pause moves the key too and the chip and tape are cleared. */
    const overlayKeyOf = () => {
      const c = cursorsRef.current
      const named = c ? c.map((k) => `${k.hz}/${k.color}/${k.label}`).join(',') : '-'
      const band = toneBandRef.current
      const shade = band ? `${band.loHz}/${band.hiHz}/${keyedRef.current}` : '-'
      const filter = shadeRef.current
      const pb = passbandRef.current
      const held = pausedRef.current ? pausedLabels(cssH - axisHFor(cssH)).join('\n') : '-'
      return `${cssW}|${cssH}|${scaleX}|${scaleY}|${textScale}|${scaleDigitsRef.current}|${viewLoRef.current}|${viewHiRef.current}|${txOffRef.current}|${rxOffRef.current}|${markerWidthRef.current}|${txRef.current}|${named}|${shade}|${filter ? `${filter.loHz}-${filter.hiHz}` : '-'}|${pb ? `${pb.loHz}-${pb.hiHz}` : '-'}|${held}`
    }

    const loop = (now: number) => {
      if (!running) return
      // Stopped while the cockpit is navigated away (kept mounted but hidden): no spectrum
      // fetch, scroll or overlay, and no next frame asked for — a loop that re-armed itself to
      // do nothing kept the browser's frame pipeline awake at the display rate, once per mounted
      // waterfall. `wake` restarts it when `active` flips back, with `last` current and `acc` at
      // 0 so the scroll resumes cleanly (no time-debt burst), and the picture is drawn once
      // then, whatever the canvas kept while it was away.
      if (!activeRef.current) {
        dirty = true
        rafRef.current = null
        return
      }
      acc += now - last
      last = now
      const rowMs = reducedMotion() ? ROW_MS_REDUCED : rowMsRef.current
      // A fetch that never settles must not latch the waterfall dead — give it up and let the
      // next tick poll again. BEFORE the claim below, so the freed latch is usable this
      // same tick.
      latch.abandonIfStuck(now)
      // single-flight: `begin` refuses while a fetch is in flight, so a slow row simply skips
      // its tick (history stays exactly 1:1 with data) and `acc` keeps accumulating.
      if (acc >= rowMs) {
        const myGen = latch.begin(now)
        if (myGen !== null) {
          // With `keepRowRemainder`, keep it: zeroing it made every row late by the part of a
          // frame it overshot, so at 50 ms rows on a 60 Hz display a row took 3 frames or 4
          // (measured 53 ms on average, ±6.4). Modulo, not a subtraction, so a fetch that held the
          // latch for several periods does not come back as a burst of rows. Without it, zero.
          acc = keepRemainderRef.current ? acc % rowMs : 0
          drawRow(myGen)
            .catch(() => {})
            .finally(() => latch.end(myGen))
        }
      }
      // The picture, at most once a frame and only when something moved: a committed row, a
      // resize or a cold change. A frame with no new row draws nothing at all.
      if (dirty) drawPicture()
      // Overlay is decoupled from the data fetch: checked every frame, so the markers,
      // click-to-tune feedback, and decode chips stay live and never freeze — even if a
      // fetch rejects or the cadence is slow (reduced motion). It is DRAWN only when what it
      // shows moved: clearing and redrawing a full-window overlay 60 times a second was most
      // of the waterfall's cost on a large screen.
      const key = overlayKeyOf()
      if (key !== overlayKey || !inksRef.current) {
        overlayKey = key
        drawOverlay()
      }
      rafRef.current = requestAnimationFrame(loop)
    }
    rafRef.current = requestAnimationFrame(loop)
    wakeRef.current = () => {
      if (!running || rafRef.current !== null) return
      last = performance.now()
      acc = 0
      rafRef.current = requestAnimationFrame(loop)
    }

    return () => {
      running = false
      wakeRef.current = null
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current)
      rafRef.current = null
      ro.disconnect()
      rowTimeAtRef.current = null
      release()
    }
    // intentionally run once; live props read via refs
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Shown again: restart the loop that stopped while hidden (after the canvas effect, so on the
  // mount it finds the loop already running and does nothing).
  useEffect(() => {
    if (active) wakeRef.current?.()
  }, [active])

  // Wide-graph gestures. LEFT = RX (green) is stock WSJT-X and JTDX alike, so it is the one
  // gesture that must never move — an operator's muscle memory for it is universal. On top of
  // that:
  //   Shift+left = TX (red)   — stock WSJT-X
  //   RIGHT      = TX (red)   — JTDX (operator preference, 2026-07-26)
  //   Ctrl / ⌘   = both       — ⌘ because Qt maps WSJT-X's Ctrl to Cmd on macOS, and mac
  //                             WebKit delivers Ctrl+left as a BUTTON-2 press (the OS
  //                             right-click) — tuneTarget owns both wrinkles.
  // Right-click is ADDITIVE: stock WSJT-X has no right-button action, so adopting JTDX's here
  // takes nothing away from a WSJT-X operator and both conventions work side by side.
  // ⚠️ Nexus once mapped left=TX/right=RX, which moved the WRONG marker for anyone arriving
  // from WSJT-X. Do not "restore" that — left is RX in every mainstream client.
  const handleMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!onTune) return
    const target = tuneTarget(e.button, e.ctrlKey, e.shiftKey, e.metaKey)
    if (!target) return // middle / back / forward must never retune the radio
    const rect = canvasRef.current!.getBoundingClientRect()
    const hz = Math.round(xToFreq(e.clientX - rect.left, rect.width, view.lo, view.hi))
    e.preventDefault()
    onTune(hz, target)
  }

  return (
    <div className="waterfall-wrap" ref={stripRef} data-form={tools ? 'compact' : undefined}>
      <div
        className={tools ? (tools.open ? 'panel-header panel-sheet sheet-face wf-tools' : 'panel-header panel-sheet panel-sheet-closed') : 'panel-header'}
        {...(tools ? { id: tools.id, role: 'dialog', 'aria-label': tools.label, hidden: !tools.open, 'data-frame-sheet': 'scope' } : {})}
      >
        {/* The title: RTTY's head lets it ellipsise beside the tuning scope (styles.css), so it names itself. */}
        <h2 title={t('waterfall.title')}>{t('waterfall.title')}</h2>
        {/* MOD_LABEL: advertising "Ctrl" on a Mac names the OS right-click gesture — ⌘ there. */}
        <span className="wf-hint">{hint ?? t('waterfall.hint', { mod: MOD_LABEL })}</span>
        {headerExtra}
        <PalettePicker scope={paletteScope} />
        {/* Withdrawn under a fixed window (#101): a picker whose every choice does nothing is
            worse than none. The persisted span is untouched and returns with the picker. */}
        {!fixedWindow && spanChoices && (
          <div className="wf-seg" role="group" aria-label={t('waterfall.span.aria')}>
            {spanChoices.map((c) => (
              <button
                key={c.value}
                type="button"
                className={zoomSpan === c.value ? 'on' : undefined}
                aria-pressed={zoomSpan === c.value}
                title={t('waterfall.span.title', { hz: c.widthHz })}
                onClick={() => {
                  // The same two writes as the select below: the span is state, the window follows.
                  setZoomSpan(c.value)
                  surfaceSet(zoomKey, String(c.value))
                }}
              >
                {c.label}
              </button>
            ))}
          </div>
        )}
        {!fixedWindow && !spanChoices && (
          <select
            className="wf-palette wf-zoom"
            value={zoomSpan}
            aria-label={t('waterfall.zoom.aria')}
            title={t('waterfall.zoom.title')}
            onChange={(e) => {
              // The SPAN is the only thing the operator picks; the window follows from it and
              // the RX marker (see the `view` memo). The repaint is the rebuild layout-effect's
              // job — this handler deliberately touches neither the view refs nor the canvas.
              const span = Number(e.target.value)
              setZoomSpan(span)
              surfaceSet(zoomKey, String(span))
            }}
          >
            {WATERFALL_ZOOMS.map((z) => (
              <option key={z.value} value={z.value}>
                {z.label}
              </option>
            ))}
          </select>
        )}
        <label className="wf-knob" title={t('waterfall.gain.title')}>
          <span>G</span>
          <input
            type="range"
            min={-1}
            max={1}
            step={0.05}
            value={gain}
            aria-label={t('waterfall.gain.aria')}
            onChange={(e) => {
              const v = Number(e.target.value)
              setGain(v)
              try {
                localStorage.setItem(GAIN_KEY, String(v))
              } catch {
                /* storage blocked — still applies this session */
              }
            }}
            onDoubleClick={() => {
              setGain(0)
              try {
                localStorage.setItem(GAIN_KEY, '0')
              } catch {
                /* */
              }
            }}
          />
        </label>
        {/* WSJT-X's plotZero, and its authority too: an absolute ±WF_ZERO_TRIM_DB trim of the
            black point, NOT a fraction of the display window. Center is NOT "off" — it is the
            parked default (noise median + WF_PARK_DB); left brings the noise floor back up into
            the palette, right pushes it further under. This value is persisted app-wide, so
            whatever it can do it does on every waterfall at once — see WF_ZERO_TRIM_DB for what
            the un-bounded form did to an ordinary station. */}
        <label
          className="wf-knob"
          title={t('waterfall.zero.title')}
        >
          <span>Z</span>
          <input
            type="range"
            min={-1}
            max={1}
            step={0.05}
            value={zero}
            aria-label={t('waterfall.zero.aria')}
            onChange={(e) => {
              const v = Number(e.target.value)
              setZero(v)
              try {
                localStorage.setItem(ZERO_KEY, String(v))
              } catch {
                /* storage blocked — still applies this session */
              }
            }}
            onDoubleClick={() => {
              setZero(0)
              try {
                localStorage.setItem(ZERO_KEY, '0')
              } catch {
                /* */
              }
            }}
          />
        </label>
        {/* Scroll direction. The operator's own wording (2026-08-14) names the CURRENT
            state; those two words alone do not say where a new row lands, so the tooltip
            spells out both halves — which end is newest and which way history travels. */}
        <button
          type="button"
          className={`wf-popout wf-flow${newestAtTop ? ' on' : ''}`}
          aria-pressed={newestAtTop}
          onClick={() => {
            const next = !newestAtTop
            setNewestAtTop(next)
            newestAtTopRef.current = next
            surfaceSet(FLOW_KEY, next ? 'down' : 'up')
            // Repaint the ACCUMULATED history the new way at once. Without this the operator
            // watches the old image scroll the new direction until something else triggers a
            // rebuild — a half-flipped waterfall.
            rebuildRef.current?.()
          }}
          // Four WHOLE tooltips, never a stem plus an appended sentence: what the 3D view does
          // with the direction is part of the statement, not a tail glued to it.
          title={
            newestAtTop
              ? dss
                ? t('waterfall.flow.down.title.dss')
                : t('waterfall.flow.down.title')
              : dss
                ? t('waterfall.flow.up.title.dss')
                : t('waterfall.flow.up.title')
          }
        >
          {newestAtTop ? t('waterfall.flow.down.label') : t('waterfall.flow.up.label')}
        </button>
        <button
          type="button"
          className={`wf-popout wf-dss${dss ? ' on' : ''}`}
          aria-pressed={dss}
          onClick={() => {
            const next = !dss
            setDss(next)
            dssRef.current = next
            surfaceSet(THREED_KEY, next ? '1' : '0')
            rebuildRef.current?.() // repaint immediately in the new view
          }}
          title={dss ? t('waterfall.dss.on.title') : t('waterfall.dss.off.title')}
        >
          {dss ? '▤' : '◭'}
        </button>
        <button
          type="button"
          className={`wf-popout wf-pause${paused ? ' on' : ''}`}
          aria-pressed={paused}
          onClick={() => {
            const next = !paused
            setPaused(next)
            pausedRef.current = next
            if (!next) {
              // Resume: snap back to the live tail and re-render (history kept accumulating).
              offsetRef.current = 0
            }
            rebuildRef.current?.()
          }}
          title={paused ? t('waterfall.pause.resume.title') : t('waterfall.pause.title')}
        >
          {paused ? '▶' : '⏸'}
        </button>
        {onPopOut && (
          <button
            type="button"
            className="wf-popout"
            onClick={onPopOut}
            title={t('waterfall.popOut.title')}
          >
            ⧉
          </button>
        )}
        {/* Last in the header row, after ⧉, exactly as a pane frame orders its two head
            buttons — the ✕ is in the same place on every removable pane in the app. */}
        <PaneCloseButton title={paneTitle ?? ''} onRemove={onRemove} hideNote={hideNote} />
      </div>
      {/* A display well (styles.css DISPLAY WELLS): the floor is the palette's and dark already;
          the well is what the axis strip, the markers, the legend and the held badge are
          painted in, so they read the same on it in either theme. */}
      {/* The picture a board head keeps 40 px of under the header (BoardCanvas `useHeadFloor`). */}
      <div className="wf-stage well" data-board-picture="">
        {tools?.button}
        <canvas
          ref={canvasRef}
          className="waterfall-canvas"
          onMouseDown={handleMouseDown}
          onDoubleClick={
            onRowDoubleClick
              ? (e) => {
                  if (e.button !== 0 || e.ctrlKey || e.metaKey) return
                  const rect = canvasRef.current!.getBoundingClientRect()
                  const at = rowTimeAtRef.current?.(e.clientY - rect.top)
                  if (at != null) onRowDoubleClick(at)
                }
              : undefined
          }
          onContextMenu={(e) => e.preventDefault()}
          onWheel={(e) => {
            // Paused = scrollback mode. The wheel FOLLOWS THE FLOW: older rows lie the way
            // history travels, so going back in time is wheel-UP in the default direction
            // (history climbs, old rows leave over the top) and wheel-DOWN once the operator
            // has flipped it. Keeping the sign fixed would send the wheel the wrong way
            // against half the operators' own displays.
            if (!pausedRef.current) return
            const back = newestAtTopRef.current ? e.deltaY > 0 : e.deltaY < 0
            const step = back ? 3 : -3
            // Back at most to the oldest row still held, so the newest row on screen is always a
            // real one.
            const cur = offsetRef.current
            const held = rendererRef.current?.rows ?? 0
            const next = Math.max(0, Math.min(Math.max(0, held - 1), cur + step))
            if (next !== cur) {
              offsetRef.current = next
              rebuildRef.current?.()
            }
          }}
          title={t('waterfall.canvas.title', { mod: MOD_LABEL })}
        />
        {/* The picture: the spectrum renderer's layer, over the gesture canvas and taking no
            pointer events (see `renderHostRef`). */}
        <div ref={renderHostRef} className="waterfall-render" aria-hidden="true" />
        {/* Axis + Rx/Tx markers layer — transparent, cleared when redrawn, never scrolled. */}
        <canvas ref={overlayRef} className="waterfall-overlay" aria-hidden="true" />
        {/* #230: the held picture says it is held. Only where no dark band is painted — an FT
            surface already reads as "that was us transmitting". A live region, so a screen
            reader hears it when the over starts rather than only on inspection. */}
        {tags && tags.length > 0 && (
          <div className="wf-tags" ref={tagsRef}>
            {tags.map((tag) => {
              if (tag.hz < view.lo || tag.hz > view.hi) return null
              const lane = tagLayout ? tagLayout.lane.get(tag.key) : 0
              if (lane == null) return null
              return (
                <button
                  key={tag.key}
                  type="button"
                  className={`wf-tag${tag.dim ? ' dim' : ''}${tag.selected ? ' selected' : ''}`}
                  style={{
                    left: `${((tag.hz - view.lo) / (view.hi - view.lo)) * 100}%`,
                    opacity: tag.opacity,
                    ...(lane > 0 ? { top: `calc(2px + ${lane} * (1.4em + 3px))` } : {}),
                  }}
                  disabled={!onTag || keyed}
                  title={tag.title}
                  onClick={() => onTag?.(tag.hz)}
                >
                  {tag.label}
                </button>
              )
            })}
            {tagLayout && tagLayout.hidden > 0 && (
              <span className="wf-tag-more" title={t('waterfall.tags.hidden.title', { count: tagLayout.hidden })}>
                +{tagLayout.hidden}
              </span>
            )}
          </div>
        )}
        {keyed && !txBlanks && (
          <div className="wf-tx-held" role="status">
            {t('waterfall.tx.held')}
          </div>
        )}
        <div
          className="wf-legend"
          aria-hidden="true"
          title={t('waterfall.legend.title')}
          // Held off the scale as styles.css holds it (6 px inset, the 18 px strip, 6 px gap), with the
          // strip as tall as the scale digits' size makes it (#586). At 100 % the sheet's own cap stands.
          style={scaleDigits !== 1 ? { maxHeight: `calc(100% - ${12 + Math.round(18 * scaleDigits)}px)` } : undefined}
        >
          <span className="wf-legend-tick">0</span>
          <div ref={legendBarRef} className="wf-legend-bar" style={{ background: legendGradient }} />
          <span className="wf-legend-tick">
            <span ref={dbLabelRef}>−40</span>
          </span>
          <span className="wf-legend-cap">{DBR}</span>
        </div>
      </div>
    </div>
  )
}
