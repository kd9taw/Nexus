// THE COMPASS DIAL — the one face for every place Nexus shows a rotation direction (the operator's
// reference: a compass rose, a needle, the beam wedge, the target marker and the heading in the centre).
//
// TWO FORMS, ONE ROSE
//   · LIVE ROTATOR (`azDeg` a number): the needle and the beam wedge on the rotator's heading, the
//     target marker where the selected station lies with its call and bearing printed beside it, the
//     heading in the centre with the turn still to go (Δ, the short way) on its own line under it, and
//     AZ / TARGET / Δ / BEAM below. The hub's small lines stay inside the hub (HUB_LINES).
//   · NO ROTATOR (`azDeg` null): the short-path line to the station and the dashed long-path line
//     opposite it, each with its mark and bearing printed on it, the bearing in the centre, and SP / LP /
//     DISTANCE / GRID below.
//
// ONE FACE AT EVERY SIZE. `size="compact"` draws the same rose (north up, the beam wedge, the needle)
// at a strip's size: no words, in its host's text colour, `aria-hidden` because the host prints the
// azimuth beside it in words. It is the inline dial a rotator strip draws, so a strip and a board show
// one compass. It holds no state and calls no hook: a host that can stop or point the antenna keeps its
// own controls (the ■ stop among them) and their handlers beside it.
//
// WHAT IT GUARANTEES
//   · NORTH UP, CLOCKWISE, true bearings as the caller hands them.
//   · A DISPLAY. It draws no control and sends nothing to a rotator; a host that can point the antenna
//     keeps its own existing control beside it.
//   · COLOUR ONLY WHERE IT MEANS SOMETHING: the live heading and its wedge in the readout colour (as the
//     dial's caret), the target in amber (pending: where the antenna is going); the rose, the letters,
//     the paths and the readouts are neutral ink.
//   · Its words are its accessible name.
import { useLayoutEffect, useRef } from 'react'
import { t } from '../../../i18n'
import { fmtDistanceKm, useUnits } from '../../../units'
import './radio.css'

const CX = 150
const CY = 150
const R_FACE = 140
const R_HUB = 66
/** The default beam width, degrees: a typical HF Yagi's half-power width. */
export const DEFAULT_BEAM_DEG = 60
/** The path marks, as operators write them. */
const SP = 'SP'
const LP = 'LP'
const DELTA = 'Δ'
const AZ = 'AZ'

/** A compass bearing at a radius, as a point on the face (north up, clockwise). */
export function compassPoint(deg: number, r: number): [number, number] {
  const a = (deg * Math.PI) / 180
  return [CX + r * Math.sin(a), CY - r * Math.cos(a)]
}

/** The turn from `from` to `to` the short way, signed, in (-180, 180]. */
export function signedDelta(from: number, to: number): number {
  const d = (((to - from) % 360) + 540) % 360 - 180
  return d === -180 ? 180 : d
}

const norm = (d: number) => ((d % 360) + 360) % 360
const p = ([x, y]: [number, number]) => `${x.toFixed(2)} ${y.toFixed(2)}`

/** The annular sector from `from` to `to` (clockwise), between the hub and the face. */
function sector(from: number, to: number, r0: number, r1: number): string {
  const large = norm(to - from) > 180 ? 1 : 0
  return `M${p(compassPoint(from, r0))} L${p(compassPoint(from, r1))} A${r1} ${r1} 0 ${large} 1 ${p(compassPoint(to, r1))} L${p(compassPoint(to, r0))} A${r0} ${r0} 0 ${large} 0 ${p(compassPoint(from, r0))} Z`
}

export interface CompassDialProps {
  /** The full face (default) or the compact strip glyph. */
  size?: 'full' | 'compact'
  /** The rotator's live heading, or null where no rotator answers (the bearing-only form). The compact
   *  face draws its needle only on a heading. */
  azDeg: number | null
  /** The selected station's short-path bearing, or null. */
  targetDeg?: number | null
  /** The selected station's call, for the target's label. */
  targetCall?: string | null
  /** The distance to the station, km. */
  km?: number | null
  /** The station's grid, when its bearing was taken to its grid. */
  targetGrid?: string | null
  /** The antenna's beam width, degrees. */
  beamDeg?: number
  /** The compact face's size, CSS px (the strip glyph's own 22 by default). */
  px?: number
  /** A rotator is configured, so the full face is the live form even while no heading is read (no needle and a
   *  "—" in the centre then): a rotator that does not report is still a rotator. */
  configured?: boolean
  /** The heading is the last one read, not a live one: the needle, its wedge and the centre are drawn dimmed. */
  stale?: boolean
  /** Where the rotator was last commanded to and is still on its way to: a second, dashed needle. */
  commandedDeg?: number | null
  /** In the live form, the station's bearing also as a dotted line from the hub to the rim, under the needles. */
  stationLine?: boolean
}

/** The compass face. No hook here: the full face is its own component, the compact one a plain drawing. */
export function CompassDial(props: CompassDialProps) {
  return props.size === 'compact' ? <CompactCompass {...props} /> : <FullCompass {...props} />
}

/** The compact glyph's default size: the rotator strip's. */
const COMPACT_PX = 22

/** The compact face: the rose's twelve ticks (the four cardinals longer, north the brightest), the beam
 *  wedge and the needle, drawn in its host's text colour. Hook-free. */
function CompactCompass({ azDeg, beamDeg = DEFAULT_BEAM_DEG, px = COMPACT_PX }: CompassDialProps) {
  const ticks = Array.from({ length: 12 }, (_, i) => i * 30)
  return (
    <svg className="rw-compass-compact" width={px} height={px} viewBox="0 0 300 300" aria-hidden="true">
      <circle className="rw-compass-face" cx={CX} cy={CY} r={R_FACE} />
      {azDeg != null && (
        <path
          className="rw-compass-beam"
          data-from={azDeg - beamDeg / 2}
          data-to={azDeg + beamDeg / 2}
          d={`M${p([CX, CY])} L${p(compassPoint(azDeg - beamDeg / 2, R_FACE - 10))} A${R_FACE - 10} ${R_FACE - 10} 0 0 1 ${p(compassPoint(azDeg + beamDeg / 2, R_FACE - 10))} Z`}
        />
      )}
      {ticks.map((d) => {
        const [x1, y1] = compassPoint(d, R_FACE * (d % 90 === 0 ? 0.6 : 0.8))
        const [x2, y2] = compassPoint(d, R_FACE)
        return <line key={d} className="rw-compass-tick" data-major={d % 90 === 0 ? '' : undefined} data-north={d === 0 ? '' : undefined} x1={x1} y1={y1} x2={x2} y2={y2} />
      })}
      {azDeg != null && <line className="rw-compass-needle" x1={CX} y1={CY} x2={compassPoint(azDeg, R_FACE - 15)[0]} y2={compassPoint(azDeg, R_FACE - 15)[1]} />}
      <circle className="rw-compass-hub" cx={CX} cy={CY} r={18} />
    </svg>
  )
}

/** The hub's two small lines under the heading: where each sits below the centre and the widest it may
 *  draw while every part of it stays inside the hub circle (`r`). */
export const HUB_LINES = Object.assign(
  [
    { dy: 26, maxWidth: 104 },
    { dy: 41, maxWidth: 88 },
  ] as const,
  { r: R_HUB },
)

/** A hub line, fitted: where the font draws it wider than the hub allows (a long translation, a wide
 *  fallback face), it is pressed to the hub's width rather than run over the face. Measured after layout;
 *  a line that fits is left alone. */
function HubLine({ line, text }: { line: 0 | 1; text: string }) {
  const ref = useRef<SVGTextElement>(null)
  const { dy, maxWidth } = HUB_LINES[line]
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    el.removeAttribute('textLength')
    el.removeAttribute('lengthAdjust')
    if (typeof el.getComputedTextLength !== 'function' || el.getComputedTextLength() <= maxWidth) return
    el.setAttribute('textLength', String(maxWidth))
    el.setAttribute('lengthAdjust', 'spacingAndGlyphs')
  }, [text, maxWidth])
  return (
    <text ref={ref} className="rw-compass-sub" x={CX} y={CY + dy} textAnchor="middle">
      {text}
    </text>
  )
}

/** Where a label sits on the face: just outside the hub, clear of the numbers' ring, along its bearing. */
const R_LABEL = R_HUB + 19

function FullCompass({ azDeg, targetDeg = null, targetCall = null, km = null, targetGrid = null, beamDeg = DEFAULT_BEAM_DEG, configured = false, stale = false, commandedDeg = null, stationLine = false }: CompassDialProps) {
  const units = useUnits()
  const live = azDeg != null || configured
  const heading = azDeg
  const ticks = Array.from({ length: 72 }, (_, i) => i * 5)
  const cards: [number, string][] = [
    [0, t('radioWidgets.compass.n')],
    [90, t('radioWidgets.compass.e')],
    [180, t('radioWidgets.compass.s')],
    [270, t('radioWidgets.compass.w')],
  ]
  const lp = targetDeg == null ? null : norm(targetDeg + 180)
  const delta = heading != null && targetDeg != null ? signedDelta(heading, targetDeg) : null
  const name = heading != null
    ? targetDeg != null
      ? t('radioWidgets.compass.aria.target', { az: Math.round(heading), target: Math.round(targetDeg) })
      : t('radioWidgets.compass.aria.live', { az: Math.round(heading) })
    : live
      ? t('radioWidgets.compass.none')
    : targetDeg != null
      ? t('radioWidgets.compass.aria.bearing', { sp: Math.round(targetDeg), lp: Math.round(lp!) })
      : t('radioWidgets.compass.none')
  const readouts: { key: string; dt: string; dd: string; target?: boolean }[] = live
    ? [
        { key: 'az', dt: AZ, dd: heading != null ? `${heading.toFixed(1)}°` : '—' },
        ...(targetDeg != null
          ? [
              { key: 'target', dt: t('radioWidgets.compass.target'), dd: `${targetDeg.toFixed(1)}°`, target: true },
              { key: 'delta', dt: DELTA, dd: `${Math.abs(delta!).toFixed(1)}°` },
            ]
          : []),
        { key: 'beam', dt: t('radioWidgets.compass.beam'), dd: `${Math.round(beamDeg)}°` },
      ]
    : targetDeg != null
      ? [
          { key: 'sp', dt: SP, dd: `${Math.round(targetDeg)}°` },
          { key: 'lp', dt: LP, dd: `${Math.round(lp!)}°` },
          ...(km != null ? [{ key: 'km', dt: t('radioWidgets.compass.distance'), dd: fmtDistanceKm(km, units) }] : []),
          ...(targetGrid ? [{ key: 'grid', dt: t('radioWidgets.compass.grid'), dd: targetGrid }] : []),
        ]
      : []
  // A printed label on the face along `deg`, centred on its bearing between the hub and the numbers: its
  // name over its bearing, two short lines that fit between the hub and the numbers on every side.
  const label = (forWhat: string, deg: number, name: string | null) => {
    const [x, y] = compassPoint(deg, R_LABEL)
    const bearing = `${Math.round(deg)}°`
    return (
      <text className="rw-compass-label" data-for={forWhat} x={x} y={name ? y - 2 : y + 4} textAnchor="middle">
        {name ? (
          <>
            <tspan x={x}>{name}</tspan>
            <tspan x={x} dy={13}>
              {bearing}
            </tspan>
          </>
        ) : (
          bearing
        )}
      </text>
    )
  }
  return (
    <div className="rw-compass" data-variant={live ? 'live' : 'bearing'} data-stale={stale ? '' : undefined}>
      <div className="rw-compass-caption">{live ? t('radioWidgets.compass.live') : t('radioWidgets.compass.bearingOnly')}</div>
      <svg viewBox="0 0 300 300" role="img" aria-label={name}>
        <circle className="rw-compass-face" cx={CX} cy={CY} r={R_FACE} />
        {heading != null && (
          <path
            className="rw-compass-beam"
            data-from={heading - beamDeg / 2}
            data-to={heading + beamDeg / 2}
            d={sector(heading - beamDeg / 2, heading + beamDeg / 2, R_HUB, R_FACE - 6)}
          />
        )}
        {ticks.map((d) => {
          const major = d % 30 === 0
          const [x1, y1] = compassPoint(d, R_FACE - (major ? 12 : d % 10 === 0 ? 8 : 5))
          const [x2, y2] = compassPoint(d, R_FACE - 1)
          return <line key={d} className="rw-compass-tick" data-major={major ? '' : undefined} x1={x1} y1={y1} x2={x2} y2={y2} />
        })}
        {ticks
          .filter((d) => d % 30 === 0 && d % 90 !== 0)
          .map((d) => {
            const [x, y] = compassPoint(d, R_FACE - 26)
            return (
              <text key={d} className="rw-compass-num" x={x} y={y + 4} textAnchor="middle">
                {String(d).padStart(3, '0')}
              </text>
            )
          })}
        {cards.map(([d, l]) => {
          const [x, y] = compassPoint(d, R_FACE - 28)
          return (
            <text key={d} className="rw-compass-card" x={x} y={y + 7} textAnchor="middle">
              {l}
            </text>
          )
        })}
        {!live && targetDeg != null && (
          <>
            <line className="rw-compass-path" data-path="sp" x1={compassPoint(targetDeg, R_HUB)[0]} y1={compassPoint(targetDeg, R_HUB)[1]} x2={compassPoint(targetDeg, R_FACE)[0]} y2={compassPoint(targetDeg, R_FACE)[1]} />
            <line className="rw-compass-path" data-path="lp" x1={compassPoint(lp!, R_HUB)[0]} y1={compassPoint(lp!, R_HUB)[1]} x2={compassPoint(lp!, R_FACE)[0]} y2={compassPoint(lp!, R_FACE)[1]} />
          </>
        )}
        {live && stationLine && targetDeg != null && (
          <line className="rw-compass-station" data-deg={targetDeg} x1={CX} y1={CY} x2={compassPoint(targetDeg, R_FACE - 2)[0]} y2={compassPoint(targetDeg, R_FACE - 2)[1]} />
        )}
        {live && commandedDeg != null && (
          <line className="rw-compass-commanded" data-deg={commandedDeg} x1={compassPoint(commandedDeg, R_HUB + 3)[0]} y1={compassPoint(commandedDeg, R_HUB + 3)[1]} x2={compassPoint(commandedDeg, R_FACE - 4)[0]} y2={compassPoint(commandedDeg, R_FACE - 4)[1]} />
        )}
        {heading != null && (
          <line className="rw-compass-needle" data-deg={heading} x1={compassPoint(heading, R_HUB + 3)[0]} y1={compassPoint(heading, R_HUB + 3)[1]} x2={compassPoint(heading, R_FACE - 8)[0]} y2={compassPoint(heading, R_FACE - 8)[1]} />
        )}
        {live && targetDeg != null && (
          <path
            className="rw-compass-target"
            data-deg={targetDeg}
            d={`M${p(compassPoint(targetDeg, R_FACE - 4))} L${p(compassPoint(targetDeg - 4, R_FACE + 8))} L${p(compassPoint(targetDeg + 4, R_FACE + 8))} Z`}
          >
            {targetCall ? <title>{`${targetCall} ${Math.round(targetDeg)}°`}</title> : null}
          </path>
        )}
        <circle className="rw-compass-hub" cx={CX} cy={CY} r={R_HUB} />
        <text className="rw-compass-az" x={CX} y={CY + 8} textAnchor="middle">
          {heading != null ? `${heading.toFixed(1)}°` : live ? '—' : targetDeg != null ? `${Math.round(targetDeg)}° ${SP}` : '—'}
        </text>
        <HubLine line={0} text={live ? t('radioWidgets.compass.currentAz').toUpperCase() : t('radioWidgets.compass.noRotator').toUpperCase()} />
        {delta != null && <HubLine line={1} text={`${DELTA} ${Math.abs(delta).toFixed(1)}°`} />}
        {/* The printed labels last, over the hub's rim, on their halo. */}
        {!live && targetDeg != null && (
          <>
            {label('sp', targetDeg, SP)}
            {label('lp', lp!, LP)}
          </>
        )}
        {live && targetDeg != null && label('target', targetDeg, targetCall)}
      </svg>
      {readouts.length > 0 && (
        <dl className="rw-compass-reads">
          {readouts.map((r) => (
            <div key={r.key} className="rw-compass-read" data-target={r.target ? '' : undefined}>
              <dt>{r.dt}</dt>
              <dd>{r.dd}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  )
}
