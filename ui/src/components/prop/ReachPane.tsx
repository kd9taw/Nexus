// REACH BY BAND — one bar per band: where a signal from the operator's grid lands on its first hop right
// now, the nearest and the farthest, with the skip zone as the gap before the bar. The panel behind the
// map's "Reach from here" rings (features/conditions/reach has the model and what it leaves out).
//
// What it guarantees:
//   · THE SAME RINGS AS THE MAP: both read features/conditions/reach from the same sounders and the same
//     grid, so a bar and a ring can never disagree.
//   · A BAND THE BAND MODEL CALLS CLOSED IS SAID CLOSED, whatever the geometry gives: the rings know
//     nothing of absorption, and the band advice does (the low bands by day).
//   · EVERY BAR IS ON ONE SCALE (to 4000 km), so the bands compare by eye, and distances are in the
//     operator's units.
//   · IT SAYS WHAT IT IS: the note under the bars names what the model leaves out.
//   · IT GIVES NO FAR EDGE IN WORDS: where one hop ends depends on the layer's height, not the band, so the
//     far end is the same on every band and is not where the band stops (a second hop goes on). A row says
//     where the band's first hop comes down (its skip zone); the note says where every bar ends and why.
import type { PaneContext } from '../connect/paneContext'
import { gridToLatLon } from '../../grid'
import { fmtDistanceKm } from '../../units'
import { closedByModel, reachFrom, type ReachBand } from '../../features/conditions/reach'
import { bandColor } from '../../bandColors'
import { t } from '../../i18n'

/** The bars' common scale, km: a little past the longest first hop. */
const SCALE_KM = 4000

/** The bands the band advice calls closed (features/conditions/reach `closedByModel`): the map's rule too. */
export function closedBands(c: PaneContext): Set<string> {
  return closedByModel(c.prop)
}

/** The rings round the operator's grid, or null with no grid. */
export function reachOf(c: PaneContext): ReachBand[] | null {
  const me = c.myGrid ? gridToLatLon(c.myGrid) : null
  return me ? reachFrom(c.muf ?? [], me.lat, me.lon) : null
}

/** The box's answer: the close-in band and where the next band's skip zone ends. Null with no rings. */
export function reachAnswer(c: PaneContext): string | null {
  const rings = reachOf(c)
  if (!rings || rings.length === 0) return null
  const closed = closedBands(c)
  const live = rings.filter((r) => r.open > 0 && !closed.has(r.band))
  if (live.length === 0) return null
  // The highest band with no skip zone is the close-in band; the next band up has the first hole.
  const noSkip = [...live].reverse().find((r) => r.skipKm === 0)
  const firstHole = live.find((r) => (r.skipKm ?? 0) > 0)
  if (noSkip && firstHole) return t('connect.reach.answer.skip', { near: noSkip.band, far: firstHole.band, dist: fmtDistanceKm(firstHole.skipKm!, c.units) })
  if (noSkip) return t('connect.reach.answer.noSkip', { band: noSkip.band })
  return t('connect.reach.answer.allSkip', { band: firstHole!.band, dist: fmtDistanceKm(firstHole!.skipKm!, c.units) })
}

export function ReachPane({ ctx }: { ctx: PaneContext }) {
  if (!ctx.myGrid || !gridToLatLon(ctx.myGrid)) return <p className="pane-basic">{t('connect.reach.noGrid')}</p>
  const rings = reachOf(ctx) ?? []
  if (rings.length === 0) return <p className="pane-basic">{t('connect.reach.noData')}</p>
  const closed = closedBands(ctx)
  const pct = (km: number) => `${Math.min(100, (km / SCALE_KM) * 100).toFixed(2)}%`
  return (
    <div className="reach">
      <ul className="reach-rows">
        {rings.map((r) => {
          const isClosed = closed.has(r.band)
          const has = !isClosed && r.open > 0 && r.skipKm != null && r.outerKm != null
          const words = isClosed
            ? t('connect.reach.row.closed')
            : !has
              ? t('connect.reach.row.none')
              : r.skipKm === 0
                ? t('connect.reach.row.noSkip')
                : t('connect.reach.row.ring', { skip: fmtDistanceKm(r.skipKm!, ctx.units) })
          return (
            <li key={r.band} className={`reach-row${has ? '' : ' off'}${ctx.focusBand === r.band ? ' focused' : ''}`}>
              <button type="button" className="reach-band" aria-pressed={ctx.focusBand === r.band} onClick={() => ctx.toggleFocusBand(r.band)}>
                {r.band}
              </button>
              <span className="reach-track" aria-hidden="true">
                {has && <span className="reach-bar" data-band={r.band} style={{ left: pct(r.skipKm!), width: `calc(${pct(r.outerKm!)} - ${pct(r.skipKm!)})`, background: bandColor(r.band) }} />}
              </span>
              <span className="reach-words">{words}</span>
            </li>
          )
        })}
      </ul>
      <p className="reach-note">{t('connect.reach.note')}</p>
    </div>
  )
}
