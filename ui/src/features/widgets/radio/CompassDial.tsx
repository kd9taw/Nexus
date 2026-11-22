// THE COMPASS DIAL — the one face for every place Nexus shows a rotation direction (the operator's
// reference: a compass rose, a needle, the beam wedge, the target marker and the heading in the centre).
//
// TWO FORMS, ONE ROSE
//   · LIVE ROTATOR (`azDeg` a number): the needle and the beam wedge on the rotator's heading, the
//     target marker where the selected station lies, the heading in the centre with the turn still to
//     go (Δ, the short way), and AZ / TARGET / Δ / BEAM below.
//   · NO ROTATOR (`azDeg` null): the short-path line to the station and the dashed long-path line
//     opposite it, the bearing in the centre, and SP / LP / DISTANCE below.
//
// WHAT IT GUARANTEES
//   · NORTH UP, CLOCKWISE, true bearings as the caller hands them.
//   · A DISPLAY. It draws no control and sends nothing to a rotator; a host that can point the antenna
//     keeps its own existing control beside it.
//   · COLOUR ONLY WHERE IT MEANS SOMETHING: the live heading and its wedge in the readout colour (as the
//     dial's caret), the target in amber (pending: where the antenna is going); the rose, the letters,
//     the paths and the readouts are neutral ink.
//   · Its words are its accessible name.
import { t } from '../../../i18n'
import { fmtDistanceKm, useUnits } from '../../../units'
import './radio.css'

const CX = 150
const CY = 150
const R_FACE = 140
const R_HUB = 52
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
  /** The rotator's live heading, or null where no rotator answers (the bearing-only form). */
  azDeg: number | null
  /** The selected station's short-path bearing, or null. */
  targetDeg?: number | null
  /** The selected station's call, for the target's label. */
  targetCall?: string | null
  /** The distance to the station, km. */
  km?: number | null
  /** The antenna's beam width, degrees. */
  beamDeg?: number
}

export function CompassDial({ azDeg, targetDeg = null, targetCall = null, km = null, beamDeg = DEFAULT_BEAM_DEG }: CompassDialProps) {
  const units = useUnits()
  const live = azDeg != null
  const ticks = Array.from({ length: 72 }, (_, i) => i * 5)
  const cards: [number, string][] = [
    [0, t('radioWidgets.compass.n')],
    [90, t('radioWidgets.compass.e')],
    [180, t('radioWidgets.compass.s')],
    [270, t('radioWidgets.compass.w')],
  ]
  const lp = targetDeg == null ? null : norm(targetDeg + 180)
  const delta = live && targetDeg != null ? signedDelta(azDeg, targetDeg) : null
  const name = live
    ? targetDeg != null
      ? t('radioWidgets.compass.aria.target', { az: Math.round(azDeg), target: Math.round(targetDeg) })
      : t('radioWidgets.compass.aria.live', { az: Math.round(azDeg) })
    : targetDeg != null
      ? t('radioWidgets.compass.aria.bearing', { sp: Math.round(targetDeg), lp: Math.round(lp!) })
      : t('radioWidgets.compass.none')
  const readouts: { key: string; dt: string; dd: string; target?: boolean }[] = live
    ? [
        { key: 'az', dt: AZ, dd: `${azDeg.toFixed(1)}°` },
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
        ]
      : []
  return (
    <div className="rw-compass" data-variant={live ? 'live' : 'bearing'}>
      <div className="rw-compass-caption">{live ? t('radioWidgets.compass.live') : t('radioWidgets.compass.bearingOnly')}</div>
      <svg viewBox="0 0 300 300" role="img" aria-label={name}>
        <circle className="rw-compass-face" cx={CX} cy={CY} r={R_FACE} />
        {live && (
          <path
            className="rw-compass-beam"
            data-from={azDeg - beamDeg / 2}
            data-to={azDeg + beamDeg / 2}
            d={sector(azDeg - beamDeg / 2, azDeg + beamDeg / 2, R_HUB, R_FACE - 6)}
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
        {live && (
          <line className="rw-compass-needle" x1={compassPoint(azDeg, R_HUB + 3)[0]} y1={compassPoint(azDeg, R_HUB + 3)[1]} x2={compassPoint(azDeg, R_FACE - 8)[0]} y2={compassPoint(azDeg, R_FACE - 8)[1]} />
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
          {live ? `${azDeg.toFixed(1)}°` : targetDeg != null ? `${Math.round(targetDeg)}° ${SP}` : '—'}
        </text>
        <text className="rw-compass-sub" x={CX} y={CY + 26} textAnchor="middle">
          {live
            ? delta != null
              ? `${t('radioWidgets.compass.currentAz').toUpperCase()} · ${DELTA} ${Math.abs(delta).toFixed(1)}°`
              : t('radioWidgets.compass.currentAz').toUpperCase()
            : t('radioWidgets.compass.noRotator').toUpperCase()}
        </text>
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
