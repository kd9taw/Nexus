// THE NEEDLE FACE — the analogue S / PO meter of the Phone and CW boards: an S scale and a PO scale on one
// sweep, each a continuous arc from green through yellow to red, one needle, and a peak mark.
//
// WHAT IT GUARANTEES
//   · THE ARCS ARE THE ZONES (meterZones), drawn as one continuous gradient each: S green to S9, turning
//     yellow to S9+40 and the classic red above; PO green to the power the operator set plus 10 % (the
//     bar's PO zone), then yellow to red at the radio's rated output. A PO with no set power to judge against draws a neutral arc: a
//     zone is drawn only where the scale is known.
//   · RECEIVE READS S, TRANSMIT READS PO. The needle and the readout follow the meter that has a
//     reading; on the air with no power reading yet the needle rests at zero, never on a stale S.
//   · THE PEAK MARK is the S-meter's and the TX needles' own: it holds the highest reading, then falls.
//     It belongs to the scale it was read on: going on or off the air drops it.
//   · THE NEEDLE MOVES AS A METER'S DOES (needleBallistics.ts): up to a reading fast, back down slowly,
//     drawn once a display frame. Only the hand: the readout, the name and the peak mark are the reading.
//     Going on or off the air changes the scale, so the hand stands on the new scale at once, no glide.
//   · ACCESSIBLE THROUGH THE BARS. A needle cannot be read by a screen reader, so the face is one image
//     with its reading as its name; the bar stack beside it carries every value.
//   · A READOUT, NOT A CONTROL. It sizes to the width it is given (its viewBox), never to the window.
import { useId, useRef } from 'react'
import { t } from '../../../i18n'
import { useNeedleBallistics } from '../../../needleBallistics'
import { poBar } from '../../../components/TxMeters'
import { peakAt, peakStep, type Peak } from '../../../components/TxNeedles'
import { PO_TOLERANCE, S9_AT, S_MARKS, sFraction, sLabel, ZONE_TOKEN } from './meterZones'
import './radio.css'

/** The scales' printed names, as a meter face prints them. */
const S = 'S'
const PO = 'PO'
const W = 'W'

// The face's geometry, in its own units: a shallow arc of a large circle below the face.
const VB_W = 330
const VB_H = 132
const CX = VB_W / 2
const CY = 296
const R = 250
const R_PO = R - 26
const A0 = -33
const A1 = 33

const at = (f: number) => A0 + (A1 - A0) * Math.max(0, Math.min(1, f))
function pt(deg: number, rad: number): [number, number] {
  const r = ((deg - 90) * Math.PI) / 180
  return [CX + rad * Math.cos(r), CY + rad * Math.sin(r)]
}
function arc(rad: number): string {
  const [x0, y0] = pt(A0, rad)
  const [x1, y1] = pt(A1, rad)
  return `M${x0.toFixed(1)} ${y0.toFixed(1)} A${rad} ${rad} 0 0 1 ${x1.toFixed(1)} ${y1.toFixed(1)}`
}
/** A scale fraction as a gradient offset: the gradient runs along x, the arc along an angle. */
function offset(f: number): number {
  const s = (d: number) => Math.sin((d * Math.PI) / 180)
  return (s(at(f)) - s(A0)) / (s(A1) - s(A0))
}

/** A gradient's stops, as [scale fraction, colour]. */
export type Stops = readonly (readonly [number, string])[]

/** The S arc: green to S9, yellow by S9+20, holding to S9+40, red above. */
export const S_STOPS: Stops = [
  [0, ZONE_TOKEN.ok],
  [S9_AT, ZONE_TOKEN.ok],
  [S_MARKS[5][1], ZONE_TOKEN.warn],
  [S_MARKS[6][1], ZONE_TOKEN.warn],
  [(S_MARKS[6][1] + 1) / 2, ZONE_TOKEN.hot],
  [1, ZONE_TOKEN.hot],
]

/** The PO arc against the set power (a fraction of the rated output), or null for no zone: green to the
 *  set power plus PO_TOLERANCE, where the bar's PO turns amber. */
export function poStops(setFrac: number | null): Stops | null {
  if (setFrac == null || !(setFrac > 0)) return null
  const set = Math.min(1, setFrac * (1 + PO_TOLERANCE))
  if (set >= 1) return [[0, ZONE_TOKEN.ok], [1, ZONE_TOKEN.ok]]
  return [
    [0, ZONE_TOKEN.ok],
    [set, ZONE_TOKEN.ok],
    [set + (1 - set) / 2, ZONE_TOKEN.warn],
    [1, ZONE_TOKEN.hot],
  ]
}

/** The held peak, the TX needles' and the S-meter's own (TxNeedles `peakStep` / `peakAt`: jump to any
 *  reading above the mark, hold it, then fall). A ref: holding a peak never itself causes a render;
 *  dropped while there is no reading, so a burst from before an over is not still marked after it, and
 *  dropped when `onAir` flips, so a peak read on one scale is never marked on the other. */
function usePeak(frac: number | null, value: string, onAir: boolean): Peak | null {
  const held = useRef<{ onAir: boolean; peak: Peak | null }>({ onAir, peak: null })
  const prev = held.current.onAir === onAir ? held.current.peak : null
  held.current = { onAir, peak: frac == null ? null : peakStep(prev, frac, value, Date.now()) }
  return held.current.peak
}

export interface NeedleProps {
  /** S meter, dB relative to S9 (receive). */
  sDb: number | null
  /** Output watts (transmit). */
  poW: number | null
  /** On the air: the needle reads PO. */
  onAir: boolean
  ratedW: number
  /** The power the operator set, or null when unknown. */
  setW: number | null
}

export function NeedleMeter({ sDb, poW, onAir, ratedW, setW }: NeedleProps) {
  const id = useId().replace(/:/g, '')
  const rated = ratedW > 0 ? ratedW : 100
  const frac = onAir ? (poW == null ? 0 : poBar(poW, rated).frac) : sDb == null ? null : sFraction(sDb)
  const reading = onAir ? (poW == null ? null : `${Math.round(poW)} ${W}`) : sDb == null ? null : sLabel(sDb)
  const peakHeld = usePeak(frac, reading ?? '', onAir)
  const peakFrac = peakHeld == null ? null : peakAt(peakHeld, Date.now())
  const po = poStops(setW == null ? null : setW / rated)
  const poMarks = [0, 0.25, 0.5, 0.75, 1].map((f) => [String(Math.round(rated * f)), f] as const)
  const [gx0] = pt(A0, R)
  const [gx1] = pt(A1, R)
  const grad = (gid: string, stops: Stops) => (
    <linearGradient id={gid} gradientUnits="userSpaceOnUse" x1={gx0} y1={0} x2={gx1} y2={0}>
      {stops.map(([f, c], i) => (
        <stop key={i} offset={offset(f).toFixed(4)} style={{ stopColor: c }} />
      ))}
    </linearGradient>
  )
  const name =
    reading == null ? t('radioWidgets.needle.none') : onAir ? t('radioWidgets.needle.aria.tx', { value: reading }) : t('radioWidgets.needle.aria.rx', { value: reading })
  // The hand, drawn on its way to the reading: this render's position, and each later frame's.
  const hand = (pos: number) => [pt(at(pos), R - 120), pt(at(pos), R + 4)]
  const handRef = useRef<SVGLineElement>(null)
  const handAt = useNeedleBallistics(frac, (pos) => {
    const [[x1, y1], [x2, y2]] = hand(pos)
    const el = handRef.current
    if (!el) return
    el.setAttribute('x1', String(x1))
    el.setAttribute('y1', String(y1))
    el.setAttribute('x2', String(x2))
    el.setAttribute('y2', String(y2))
  }, onAir ? PO : S)
  const needle = handAt == null ? null : hand(handAt)
  // The peak mark is hidden at or below the reading, and below the drawn hand (a falling hand passes
  // it); level with the hand, just after a drop, it is drawn.
  const peak = peakFrac == null || frac == null || peakFrac <= frac || (handAt != null && peakFrac < handAt) ? null : [pt(at(peakFrac), R - 3), pt(at(peakFrac), R + 5)]
  return (
    <div className="rw-needle" data-on-air={onAir ? '' : undefined}>
      <svg viewBox={`0 0 ${VB_W} ${VB_H}`} role="img" aria-label={name}>
        <defs>
          {grad(`${id}s`, S_STOPS)}
          {po && grad(`${id}p`, po)}
        </defs>
        <path className="rw-needle-arc" data-scale="s" d={arc(R)} stroke={`url(#${id}s)`} strokeWidth={5} fill="none" />
        <path className="rw-needle-arc" data-scale="po" data-zoned={po ? '' : undefined} d={arc(R_PO)} stroke={po ? `url(#${id}p)` : undefined} strokeWidth={2.5} fill="none" />
        {S_MARKS.map(([label, f]) => {
          const [x, y] = pt(at(f), R + 12)
          const [a, b] = pt(at(f), R - 6)
          const [c, d] = pt(at(f), R + 3)
          return (
            <g key={label}>
              <line className="rw-needle-tick" x1={a} y1={b} x2={c} y2={d} />
              <text className="rw-needle-s" x={x} y={y + 3} textAnchor="middle">
                {label}
              </text>
            </g>
          )
        })}
        {poMarks.map(([label, f]) => {
          const [x, y] = pt(at(f), R - 38)
          return (
            <text key={label} className="rw-needle-po" x={x} y={y + 3} textAnchor="middle">
              {label}
            </text>
          )
        })}
        <text className="rw-needle-scale" x={pt(A0, R + 12)[0] - 14} y={pt(A0, R + 12)[1] + 3}>
          {S}
        </text>
        <text className="rw-needle-scale" x={pt(A0, R - 38)[0] - 26} y={pt(A0, R - 38)[1] + 3}>
          {PO}
        </text>
        {peak && <line className="rw-needle-peak" x1={peak[0][0]} y1={peak[0][1]} x2={peak[1][0]} y2={peak[1][1]} />}
        {needle && <line ref={handRef} className="rw-needle-hand" x1={needle[0][0]} y1={needle[0][1]} x2={needle[1][0]} y2={needle[1][1]} />}
        <text className="rw-needle-reading" x={8} y={19}>
          {reading ?? '—'}
        </text>
        {peakFrac != null && frac != null && !onAir && sDb != null && (
          <text className="rw-needle-peaktext" x={VB_W - 8} y={17} textAnchor="end">
            {t('radioWidgets.needle.peak', { value: peakHeld!.value })}
          </text>
        )}
      </svg>
    </div>
  )
}
