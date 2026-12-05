// THE PASS TIME LINE — every pass of the next eight hours as a bar on one line of time: where a bar stands
// is when the bird is up, its length is the pass's length, and it is drawn stronger the higher the bird
// gets. Planning at a glance: which passes overlap, where the gaps are, which one is worth waiting for.
//
// What it guarantees:
//   · THE SAME PASSES AS THE BOARD'S OTHER SATELLITE BOXES (features/conditions/satPlan, one shared read):
//     the ★ birds while the ★ filter is on, as the Satellite Passes box, the map and the globe show.
//   · THE NEXT PASS IS SAID FIRST, in the Satellite Passes box's own sentence.
//   · GEOMETRY ONLY. A bar says the bird is above the horizon, not that its transponder is on; what the bird
//     is worked with comes from the catalogue and is left out where the catalogue never said.
//   · IT HOLDS NO CONTROL. A pass is armed and tracked in the Satellites section; this box plans.
//   · With no orbital elements, or no pass inside the eight hours, it draws the box's one line.
//
// ⚠️ THIS FILE IS ON THE MIGRATED LIST (i18n/hardcoded-strings.test.ts). Bird names, UTC times and
// elevations are data.
import { t } from '../../i18n'
import { localClock, utcClock, zonePair } from '../../features/zoneTime'
import { useSatPlan } from '../../features/conditions/useSatPlan'
import { PLAN_HOURS, barOf, type PlannedPass } from '../../features/conditions/satPlan'
import { satPassesLine } from './SatPassesPane'

/** Between a row's readings. A separator, not prose. */
const SEP = ' · '

/** The line's hour marks: every two hours from now. */
const TICK_HOURS = [0, 2, 4, 6]

/** What a bird is worked with, in the Satellites section's words; a beacon-only bird says so. */
function classWords(classes: string[] | null): string[] {
  if (!classes) return []
  const out: string[] = []
  if (classes.includes('linear')) out.push(t('sat.kind.linear'))
  if (classes.includes('fm')) out.push(t('sat.kind.fmRepeater'))
  if (classes.includes('digital')) out.push(t('connect.satline.digital'))
  if (out.length === 0 && classes.includes('beacon')) out.push(t('sat.kind.beacon'))
  return out
}

const what = (p: PlannedPass) => [`${Math.round(p.maxElDeg)}°`, ...classWords(p.classes)].join(SEP)

export function SatTimelinePane() {
  const { sats, passes, now } = useSatPlan()
  if (!sats || passes.length === 0) return <p className="pane-basic">{t('connect.pane.satTimeline.basic')}</p>
  return (
    <div className="satline">
      <p className="satline-next">{satPassesLine({ ...sats, passes })}</p>
      <div className="satline-axis" aria-hidden="true">
        <span />
        <span className="satline-ticks">
          {TICK_HOURS.map((h) => (
            <span className="satline-tick" key={h} style={{ left: `${(h / PLAN_HOURS) * 100}%` }}>
              <span>{utcClock(now + h * 3600)}</span>
              <span className="satline-tick-local">{localClock(now + h * 3600)}</span>
            </span>
          ))}
        </span>
        <span />
      </div>
      <ul className="satline-rows">
        {passes.map((p) => {
          const b = barOf(p, now)
          return (
            <li className="satline-row" key={`${p.name}-${p.aosUnix}`} title={t('connect.satline.row.title', { name: p.name, aos: zonePair(p.aosUnix), los: zonePair(p.losUnix), maxEl: Math.round(p.maxElDeg) })}>
              <span className="satline-name">{p.name}</span>
              <span className="satline-track">
                <span className="satline-bar" style={{ left: `${(b.left * 100).toFixed(2)}%`, width: `${(b.width * 100).toFixed(2)}%`, opacity: b.strength.toFixed(2) }} />
              </span>
              <span className="satline-what">{what(p)}</span>
            </li>
          )
        })}
      </ul>
      <p className="satline-note">{t('connect.satline.note')}</p>
    </div>
  )
}
