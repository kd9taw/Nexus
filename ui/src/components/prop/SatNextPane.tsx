// THE NEXT PASS — the one pass the Satellites board's question is about: when it rises, how long it lasts, how
// high it gets, where it rises and sets, and its track across the sky.
//
// What it guarantees:
//   · THE PASS IS THE BOARD'S OWN FIRST ONE (features/conditions/satPlan): the first row of the pass time
//     line, the ★ birds' while the ★ filter is on. While it is in progress the box counts down to its set.
//   · THE SKY TRACK IS THE STATION'S (the bird's own look angles across this pass). When the station's track
//     is for another pass of the bird, or has not arrived, no arc is drawn: the box never invents one from
//     the rise and set bearings.
//   · GEOMETRY ONLY, and it says nothing it does not hold: no sunlit or eclipsed reading, no transponder
//     state.
//   · IT HOLDS NO CONTROL. A pass is armed and tracked in the Satellites section; this box plans.
//
// ⚠️ THIS FILE IS ON THE MIGRATED LIST (i18n/hardcoded-strings.test.ts). Bird names, UTC times, bearings,
// elevations and the compass points are data.
import { t } from '../../i18n'
import type { SatPass } from '../../types'
import { useSatDetail, useSatPlan } from '../../features/conditions/useSatPlan'

/** The plot's box and the horizon's radius in it. */
const BOX = 100
const RIM = 44

/** How far the station's pass may start from the planned one and still be the same pass, seconds. */
const SAME_PASS_SECS = 180

/** A sky position on the plot: north up, east right, the zenith at the centre, the horizon at the rim. */
export function skyPoint(azDeg: number, elDeg: number): [number, number] {
  const r = RIM * (1 - Math.max(0, Math.min(90, elDeg)) / 90)
  const a = (azDeg * Math.PI) / 180
  return [BOX / 2 + r * Math.sin(a), BOX / 2 - r * Math.cos(a)]
}

const COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW']
const octant = (az: number) => COMPASS[Math.round((((az % 360) + 360) % 360) / 45) % 8]
const p2 = (n: number) => String(n).padStart(2, '0')
const hhmmZ = (unix: number) => {
  const d = new Date(unix * 1000)
  return `${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}Z`
}
/** A countdown, minutes and seconds (hours folded into the minutes). */
const mmss = (secs: number) => `${p2(Math.floor(Math.max(0, secs) / 60))}:${p2(Math.max(0, secs) % 60)}`

/** Where the bird is on a sampled track at `unix`, between the two samples round it; null outside the track. */
function trackAt(track: readonly [number, number, number][], unix: number): [number, number] | null {
  for (let i = 1; i < track.length; i++) {
    const [t0, az0, el0] = track[i - 1]
    const [t1, az1, el1] = track[i]
    if (unix < t0 || unix > t1 || t1 === t0) continue
    const f = (unix - t0) / (t1 - t0)
    // The short way round the compass between the two bearings.
    const d = ((az1 - az0 + 540) % 360) - 180
    return [az0 + d * f, el0 + (el1 - el0) * f]
  }
  return null
}

function Sky({ pass, track, now }: { pass: SatPass; track: readonly [number, number, number][] | null; now: number }) {
  const [ax, ay] = skyPoint(pass.aosAzDeg, 0)
  const [lx, ly] = skyPoint(pass.losAzDeg, 0)
  const bird = track && now >= pass.aosUnix && now <= pass.losUnix ? trackAt(track, now) : null
  const birdPt = bird ? skyPoint(bird[0], bird[1]) : null
  return (
    <svg className="satnext-sky" viewBox={`0 0 ${BOX} ${BOX}`} role="img" aria-label={t('connect.satNext.sky.aria')}>
      {[0, 30, 60].map((el) => (
        <circle key={el} className="satnext-ring" cx={BOX / 2} cy={BOX / 2} r={RIM * (1 - el / 90)} />
      ))}
      <line className="satnext-ring" x1={BOX / 2} y1={BOX / 2 - RIM} x2={BOX / 2} y2={BOX / 2 + RIM} />
      <line className="satnext-ring" x1={BOX / 2 - RIM} y1={BOX / 2} x2={BOX / 2 + RIM} y2={BOX / 2} />
      <text className="satnext-compass" x={BOX / 2} y={5} textAnchor="middle">
        {COMPASS[0]}
      </text>
      {track && <polyline className="satnext-track" points={track.map(([, az, el]) => skyPoint(az, el).map((v) => v.toFixed(1)).join(',')).join(' ')} />}
      <circle className="satnext-aos" cx={ax.toFixed(1)} cy={ay.toFixed(1)} r={2.2} />
      <circle className="satnext-los" cx={lx.toFixed(1)} cy={ly.toFixed(1)} r={2.2} />
      {birdPt && <circle className="satnext-bird" cx={birdPt[0].toFixed(1)} cy={birdPt[1].toFixed(1)} r={3} />}
    </svg>
  )
}

export function SatNextPane() {
  const { passes, now } = useSatPlan(1000)
  const next = passes[0] ?? null
  const detail = useSatDetail(next?.name ?? null)
  if (!next) return <p className="pane-basic">{t('connect.pane.satNext.basic')}</p>
  // The station's track for THIS pass, or none.
  const track = detail?.pass && Math.abs(detail.pass.aosUnix - next.aosUnix) <= SAME_PASS_SECS && detail.passTrack.length > 1 ? detail.passTrack : null
  const up = now >= next.aosUnix
  const maxEl = Math.round(next.maxElDeg)
  const peak = track ? track.reduce((a, b) => (b[2] > a[2] ? b : a)) : null
  const figs: [string, string][] = [
    up ? [t('connect.satNext.setsIn'), mmss(next.losUnix - now)] : [t('connect.satNext.risesIn'), mmss(next.aosUnix - now)],
    [t('connect.satNext.highest'), peak ? `${maxEl}° ${t('connect.satNext.at', { time: hhmmZ(peak[0]), az: Math.round(peak[1]) })}` : `${maxEl}°`],
    [t('connect.satNext.rises'), `${hhmmZ(next.aosUnix)}, ${Math.round(next.aosAzDeg)}° ${octant(next.aosAzDeg)}`],
    [t('connect.satNext.sets'), `${hhmmZ(next.losUnix)}, ${Math.round(next.losAzDeg)}° ${octant(next.losAzDeg)}`],
  ]
  return (
    <div className="satnext">
      <p className="satnext-line">
        {up
          ? t('connect.satNext.line.up', { name: next.name, mins: Math.max(1, Math.round((next.losUnix - now) / 60)), maxEl })
          : t('connect.satNext.line.rises', { name: next.name, mins: Math.max(1, Math.round((next.aosUnix - now) / 60)), dur: Math.max(1, Math.round((next.losUnix - next.aosUnix) / 60)), maxEl })}
      </p>
      <div className="satnext-body">
        <Sky pass={next} track={track} now={now} />
        <dl className="satnext-figs">
          {figs.map(([label, val]) => (
            <div className="satnext-fig" key={label}>
              <dt className="satnext-label">{label}</dt>
              <dd className="satnext-val">{val}</dd>
            </div>
          ))}
        </dl>
      </div>
    </div>
  )
}
