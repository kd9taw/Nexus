// RECEIVER MARKERS, FILTER EDGES AND THE NOTCH — the pure half of what the Phone/CW scope draws
// over its picture and lets the operator grab. No React and no canvas state: PhoneScope asks these
// where a mark sits on the axis it is drawing and what a gesture or a key means, and the overlay
// draws through `drawPassband` / `drawNotch`.
//
// ⚠️ A WIDTH IS ALL THE RADIO TAKES. Hamlib's `M <mode> <passband>` and an Icom's `1A 03` set the
// filter's WIDTH, never where it sits, so an SSB passband keeps its near edge on the carrier and
// only the FAR edge moves (`draggableEdges`); CW, AM and FM sit centred, and both edges move
// together, mirrored. The passband's shape is `tuneSnap.boxEdges`' — the drag box's — so the box
// a drag shows and the marker it leaves agree to the hertz. Neither knows the rig's low cut or IF
// shift, so on SSB both sit up to a few hundred hertz below the skirt the scope shows; that is a
// fact of the protocols above, not a rounding here.
//
// ⚠️ THE LIMITS ARE THE COCKPIT'S ± STEPPER'S. The edge, the keys and the stepper read ONE table
// (`PASSBAND_LIMITS`), so no gesture can command a width the stepper could not; the radio then
// takes the nearest filter it has (the native Icom path clamps to its own table in the backend).
import { boxEdges } from '../tuneSnap'
import { isSymmetricMode, sidebandSign } from '../waterfall'

/** The widths a cockpit commands and the step a key moves by. */
export interface PassbandLimits {
  minHz: number
  maxHz: number
  stepHz: number
}

/** Phone 300–4000 Hz in 100s, CW 50–2000 Hz in 50s: the ± steppers' own range and step. */
export const PASSBAND_LIMITS: Record<'phone' | 'cw', PassbandLimits> = {
  phone: { minHz: 300, maxHz: 4000, stepHz: 100 },
  cw: { minHz: 50, maxHz: 2000, stepHz: 50 },
}

/** A width made legal: rounded to the step, inside the range. A width that is not a number is the
 *  range's floor rather than NaN on the wire. */
export function clampPassband(hz: number, l: PassbandLimits): number {
  if (!Number.isFinite(hz)) return l.minHz
  const stepped = Math.round(hz / l.stepHz) * l.stepHz
  return Math.min(l.maxHz, Math.max(l.minHz, stepped))
}

/** One step narrower (`dir` −1) or wider (+1) from `widthHz`, legal. Never the wrong way: at a rail
 *  "wider" cannot narrow (a width above the range, say from another mode, stays where it is). */
export function stepPassband(widthHz: number, dir: 1 | -1, l: PassbandLimits): number {
  const next = clampPassband(widthHz + dir * l.stepHz, l)
  return (dir > 0 && next <= widthHz) || (dir < 0 && next >= widthHz) ? widthHz : next
}

export type Edge = 'lo' | 'hi'

const symmetric = (sideband: string) => {
  const m = sideband.trim().toUpperCase()
  return m.startsWith('CW') || isSymmetricMode(m)
}

/** The edges a drag may move. SSB: only the far one (USB's top, LSB's bottom) — the near edge is
 *  the carrier. CW, AM, FM: both. */
export function draggableEdges(sideband: string): Edge[] {
  if (symmetric(sideband)) return ['lo', 'hi']
  return sidebandSign(sideband) > 0 ? ['hi'] : ['lo']
}

/** What the scope is drawing, as far as a mark's place on it goes. */
export interface AxisKind {
  /** A native RF row (Flex, CI-V, FT-710): the axis is absolute RF Hz. */
  rf: boolean
  /** Phone's audio axis: RF offset from the dial, the dial at 0. Otherwise an audio row is in
   *  plain audio Hz (CW's window around the pitch). */
  carrierCentered: boolean
  sideband: string
  /** The live dial (absolute Hz); needed on an RF row. */
  dialHz: number | null
  /** CW sidetone pitch (Hz). */
  pitchHz: number
  /** CW: the dial reads the signal (true CW). False = the soundcard keyer's SSB carrier. */
  cwPitchRefDial: boolean
}

/** A passband on the drawn axis: its edges and its anchor, the point a width is measured from
 *  (the carrier on SSB, the centre otherwise). */
export interface AxisPassband {
  lo: number
  hi: number
  anchor: number
}

/** Where a passband of `widthHz` sits on the drawn axis — or null where the axis has no honest
 *  place for one: a demodulated AM/FM baseband (no RF mapping, the click's own rule), an RF row
 *  with the dial unknown, or no width. */
export function passbandOnAxis(a: AxisKind, widthHz: number): AxisPassband | null {
  if (!(widthHz > 0)) return null
  const m = a.sideband.trim().toUpperCase()
  const cw = m.startsWith('CW')
  let anchor: number
  if (a.rf) {
    if (a.dialHz == null || !(a.dialHz > 0)) return null
    // The soundcard keyer rides SSB: its tone is heard at the pitch from a dial sign×pitch away.
    anchor = a.dialHz + (cw && !a.cwPitchRefDial ? sidebandSign(a.sideband) * a.pitchHz : 0)
  } else if (isSymmetricMode(m)) {
    return null
  } else if (!a.carrierCentered && !cw) {
    // A plain audio axis: SSB audio runs up from 0 on either sideband.
    return { lo: 0, hi: widthHz, anchor: 0 }
  } else {
    // The carrier-centred axis puts the dial at 0; CW's audio window centres on the pitch.
    anchor = a.carrierCentered ? 0 : a.pitchHz
  }
  const e = boxEdges(anchor, a.sideband, widthHz)
  return { lo: e.loHz, hi: e.hiHz, anchor }
}

/** The sideband modes a reported width can be placed on (`audioRowPassband`), as the backends name
 *  them: plain USB/LSB, Hamlib's PKTUSB/PKTLSB, Flex's DIGU/DIGL, Icom's USB-D/USB-D1…3 (and LSB),
 *  and DATA-U/DATA-L. AN ALLOW-LIST, deliberately: a mode name nobody listed here (FSK, PSK, SAL,
 *  DV, FAX, a new backend's word) draws nothing rather than an edge in a place nobody checked. */
const SIDEBAND_MODE = /^(USB|LSB|PKTUSB|PKTLSB|DIGU|DIGL|DATA-U|DATA-L|(USB|LSB)-?D[1-3]?)$/

/** The narrowest reported width drawn on an audio row, Hz. Below it the filter is a narrow DATA
 *  filter, and several radios centre those on a data shift (Yaesu's DATA SHIFT, default 1500 Hz;
 *  Kenwood's data filter shift) instead of running them up from the carrier, so 0..width would
 *  put the edge in the wrong place. At SSB widths a carrier-anchored filter is the norm. */
export const AUDIO_ROW_PASSBAND_MIN_HZ = 1800

/**
 * Where the radio's reported filter sits on a plain AUDIO row (a digital-mode waterfall: 0 Hz at the
 * left, the demodulated audio running up), or null where a width alone cannot place it.
 *
 * ⚠️ THE RADIO REPORTS ONLY A WIDTH (see the module header), so the placement is the protocol's, not
 * a measurement, and it is stated per mode:
 *  - USB, LSB and their data modes (`SIDEBAND_MODE`), at a width of at least
 *    `AUDIO_ROW_PASSBAND_MIN_HZ`: demodulated audio runs up from 0 Hz on either sideband, so the
 *    passband is 0..width — `passbandOnAxis`'s plain-audio case, the same `boxEdges` placement the
 *    Phone scope draws. The radio's low cut (typically 100–300 Hz) is never reported, so the TRUE
 *    upper edge sits that much above the drawn one; the drawn edge errs low.
 *  - A narrower filter in those modes: it may sit on a data shift rather than on the carrier.
 *  - Every other mode: AM/FM/DSB (baseband, no edge a width places), CW (centred on a pitch the
 *    waterfall is not told), FSK RTTY (centred on the radio's tone pair), and any name not listed.
 * Those draw nothing rather than an edge in the wrong place.
 */
export function audioRowPassband(
  widthHz: number | null | undefined,
  mode: string | null | undefined,
): { loHz: number; hiHz: number } | null {
  if (widthHz == null || !(widthHz >= AUDIO_ROW_PASSBAND_MIN_HZ) || !mode) return null
  const m = mode.trim().toUpperCase()
  if (!SIDEBAND_MODE.test(m)) return null
  const p = passbandOnAxis(
    { rf: false, carrierCentered: false, sideband: m, dialHz: null, pitchHz: 0, cwPitchRefDial: true },
    widthHz,
  )
  return p ? { loHz: p.lo, hiHz: p.hi } : null
}

/**
 * The ROW-Hz span an audio scope measures its noise floor over: the radio's passband where it is in
 * the drawn window, else the window itself.
 *
 * ⚠️ WHY NOT JUST THE WINDOW. The floor is the window's MEDIAN, which is a noise statistic only while
 * most of the window is passband. Audio is post-filter, so wherever the window is wider than the
 * radio's filter the rest is its stopband, ~40 dB down: a 500 Hz CW filter in the 200–3000 Hz Std
 * view is 82 % stopband, a 2.4 kHz SSB filter in the 0–5000 Hz Full view 52 %. The median then
 * lands IN the stopband, the floor sits 40 dB under the receiver's noise, and the whole passband
 * renders as the bright slab the median was chosen to prevent. Inside the passband the median is the
 * receiver's noise again, whatever the window. `p` is `passbandOnAxis`'s answer on the drawn axis;
 * a mirrored (LSB) axis runs the row backwards, so its edges are negated and swapped. Under 8 bins'
 * worth of overlap (`minHz`) the window is kept, as the window's own rule keeps the whole row.
 */
export function noiseFloorWindowHz(
  win: { lo: number; hi: number },
  p: AxisPassband | null,
  mirrored: boolean,
  minHz: number,
): { lo: number; hi: number } {
  if (!p) return win
  const lo = Math.max(win.lo, mirrored ? -p.hi : p.lo)
  const hi = Math.min(win.hi, mirrored ? -p.lo : p.hi)
  return hi - lo >= minHz ? { lo, hi } : win
}

/** The width that puts `edge` at `axisHz` — the inverse of `passbandOnAxis` for one edge. On a
 *  plain audio axis an SSB passband grows upward whatever the sideband. Unclamped. */
export function widthForEdge(a: AxisKind, p: AxisPassband, edge: Edge, axisHz: number): number {
  if (symmetric(a.sideband)) return 2 * (edge === 'hi' ? axisHz - p.anchor : p.anchor - axisHz)
  if (!a.rf && !a.carrierCentered) return axisHz - p.anchor
  return edge === 'hi' ? axisHz - p.anchor : p.anchor - axisHz
}

/** The edges a drag may move on this axis: `draggableEdges`, except that a plain audio axis
 *  draws every SSB passband growing upward. */
export function edgesOnAxis(a: AxisKind): Edge[] {
  if (!a.rf && !a.carrierCentered && !symmetric(a.sideband)) return ['hi']
  return draggableEdges(a.sideband)
}

/** The grabbable edge within `tolPx` of `x` (all CSS px), nearest first; null when none is. */
export function edgeNear(x: number, loPx: number, hiPx: number, edges: Edge[], tolPx: number): Edge | null {
  let best: Edge | null = null
  let bestD = Infinity
  for (const e of edges) {
    const d = Math.abs(x - (e === 'lo' ? loPx : hiPx))
    if (d <= tolPx && d < bestD) {
      best = e
      bestD = d
    }
  }
  return best
}

/** Where a MANUAL notch at `audioHz` (the rig's audio frequency) sits on the drawn axis — null for
 *  AM/FM, whose audio maps to both sides of the carrier, and for an RF row with no dial. */
export function notchOnAxis(a: AxisKind, audioHz: number): number | null {
  if (!Number.isFinite(audioHz) || audioHz <= 0) return null
  const m = a.sideband.trim().toUpperCase()
  if (isSymmetricMode(m)) return null
  const s = sidebandSign(a.sideband)
  if (a.rf) {
    if (a.dialHz == null || !(a.dialHz > 0)) return null
    // True CW: a tone at the pitch is a signal ON the dial.
    const off = m.startsWith('CW') && a.cwPitchRefDial ? audioHz - a.pitchHz : audioHz
    return a.dialHz + s * off
  }
  return a.carrierCentered ? s * audioHz : audioHz
}

/** A key's tuning step for a view `spanHz` wide: about a hundredth of it, on a 1-2-5 ladder, so a
 *  press moves the passband a visible but small distance on every scope from CW's 800 Hz window to
 *  a ±250 kHz panadapter. */
export function keyStepHz(spanHz: number): number {
  const raw = Math.abs(spanHz) / 100
  if (!(raw >= 1)) return 1
  const p = Math.pow(10, Math.floor(Math.log10(raw)))
  const n = raw / p
  return (n < 1.5 ? 1 : n < 3.5 ? 2 : n < 7.5 ? 5 : 10) * p
}

/** Colours, by receiver. Main is the dial line's own white; the Sub is cyan, so two passbands on
 *  one panadapter can never be read as each other's. */
export const MARK_RGB = { main: '255, 255, 255', sub: '64, 200, 255' } as const

/** Draw a passband: a light fill between its edges, and the edges themselves — heavier, with a
 *  grab tab at the top, where they can be dragged. `x` maps axis Hz to device px. */
export function drawPassband(
  ctx: CanvasRenderingContext2D,
  x: (axisHz: number) => number,
  heightPx: number,
  p: AxisPassband,
  rgb: string,
  grabbable: Edge[],
  scale: number,
): void {
  const l = x(p.lo)
  const r = x(p.hi)
  ctx.fillStyle = `rgba(${rgb}, 0.09)`
  ctx.fillRect(Math.min(l, r), 0, Math.max(1, Math.abs(r - l)), heightPx)
  for (const e of ['lo', 'hi'] as const) {
    const ex = Math.round(e === 'lo' ? l : r)
    const grab = grabbable.includes(e)
    ctx.strokeStyle = `rgba(${rgb}, ${grab ? 0.85 : 0.4})`
    ctx.lineWidth = Math.max(1, (grab ? 2 : 1) * scale)
    ctx.beginPath()
    ctx.moveTo(ex, 0)
    ctx.lineTo(ex, heightPx)
    ctx.stroke()
    if (grab) {
      ctx.fillStyle = `rgba(${rgb}, 0.85)`
      const w = 3 * scale
      ctx.fillRect(ex - w, 0, 2 * w, 6 * scale)
    }
  }
}

/** FreeDV's band on the scope: its edges and its middle, in axis Hz, and in sync the middle of the signal heard. */
export interface FreedvMark {
  lo: number
  centre: number
  hi: number
  signal: number | null
}
const FREEDV_PLATE = 'RADEV2'

/** Draw FreeDV's band: a light fill between dashed edges, a line at its middle, its name, and a pointer at the top
 *  where the signal heard has its own middle. `text` is the plates' unit, `scale` the graphics'. */
export function drawFreedv(ctx: CanvasRenderingContext2D, x: (axisHz: number) => number, heightPx: number, m: FreedvMark, scale: number, text: number): void {
  const rgb = '125, 211, 252'
  const l = Math.round(Math.min(x(m.lo), x(m.hi)))
  const r = Math.round(Math.max(x(m.lo), x(m.hi)))
  ctx.fillStyle = `rgba(${rgb}, 0.07)`
  ctx.fillRect(l, 0, Math.max(1, r - l), heightPx)
  const line = (at: number, alpha: number) => {
    ctx.strokeStyle = `rgba(${rgb}, ${alpha})`
    ctx.beginPath()
    ctx.moveTo(at, 0)
    ctx.lineTo(at, heightPx)
    ctx.stroke()
  }
  ctx.lineWidth = Math.max(1, scale)
  ctx.setLineDash([3 * scale, 3 * scale])
  line(l, 1)
  line(r, 1)
  ctx.setLineDash([])
  line(Math.round(x(m.centre)), 0.7)
  ctx.fillStyle = `rgba(${rgb}, 1)`
  ctx.font = `700 ${Math.max(8, Math.round(10 * text))}px system-ui, sans-serif`
  ctx.textAlign = 'left'
  ctx.textBaseline = 'top'
  ctx.fillText(FREEDV_PLATE, l + 4 * text, 2 * text)
  if (m.signal == null) return
  const at = x(m.signal)
  ctx.fillStyle = 'rgb(250, 204, 21)'
  ctx.beginPath()
  ctx.moveTo(at - 5 * scale, 0)
  ctx.lineTo(at + 5 * scale, 0)
  ctx.lineTo(at, 8 * scale)
  ctx.fill()
}

/** Draw the manual notch as a narrow band through the whole picture, trace and waterfall. */
export function drawNotch(ctx: CanvasRenderingContext2D, xPx: number, heightPx: number, scale: number): void {
  const w = Math.max(2, 3 * scale)
  ctx.fillStyle = 'rgba(255, 96, 96, 0.45)'
  ctx.fillRect(Math.round(xPx - w / 2), 0, w, heightPx)
}
