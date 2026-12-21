// AVAILABLE NOW — the contester's look at what the spots are worth: per band, the stations not yet worked
// and the multipliers they would add, the richest band marked, and the stations that would add a multiplier.
//
// What it guarantees:
//   · THE CONTEST'S OWN VERDICTS. A dupe is the strip's dupe check and a multiplier is the scorer's, read off
//     each spot (features/contestSpotMarks); the counting is features/conditions/availableNow. The Spots
//     board's DUPE and MULT tags come from the same marks, so the two cannot disagree.
//   · A PREDICTION IS SAID APART. A multiplier only the call history predicts is tagged MULT?, as on the
//     Spots board, and is not in the multiplier row.
//   · THE CONTEST BANDS ONLY: a spot on a WARC band or on 60 m is not counted and not listed.
//   · A CONTEST WITH NO MULTIPLIERS (both Field Days) shows the stations row alone.
//   · THE LIST IS SHORT: the eight freshest stations that would add a multiplier. The counts above it are of
//     every spot, and every spot is in the spot table.
//   · IT TUNES AND SENDS NOTHING. A band's name focuses that band on the board, as a band tile does; a
//     station is worked from the Spots board, which has the board's own Work.
//   · With no contest running, or in a window with no spot list to lend, the registry draws its one line.
//
// ⚠️ THIS FILE IS ON THE MIGRATED LIST (i18n/hardcoded-strings.test.ts). Calls, bands, frequencies and the
// multipliers' rule ids and values are data.
import { useMemo } from 'react'
import type { PaneContext } from '../connect/paneContext'
import { bandsOfIntent } from '../connect/paneFormat'
import { contestSpotMarker } from '../../features/contestSpotMarks'
import { availableNow, type Available } from '../../features/conditions/availableNow'
import { t } from '../../i18n'

/** Between one station's multipliers. A separator, not prose. */
const SEP = ' · '

/** How many stations the list names: the freshest that would add a multiplier. The box is its own height, and
 *  every spot is in the spot table. */
export const MAX_LISTED = 8

/** The bands a contest is run on: no WARC band and no 60 m (paneFormat `bandsOfIntent`, the rule the Contest
 *  board's band boxes use). A spot elsewhere is no contest contact, whatever marks it carries. */
const CONTEST_BAND = bandsOfIntent('contest')

/** What the spots would add, or null with no contest or no spot list. */
function availableOf(c: Pick<PaneContext, 'fieldDay' | 'spotsFeed'>): Available | null {
  const marker = contestSpotMarker(c.fieldDay)
  if (!marker || !c.spotsFeed) return null
  return availableNow(c.spotsFeed.rows.filter((s) => CONTEST_BAND(s.band)), marker)
}

/** Whether the running contest counts multipliers at all (absent on both Field Days). */
const countsMults = (c: Pick<PaneContext, 'fieldDay'>) => typeof c.fieldDay?.multCount === 'number'

/** The box's answer: the richest band. Null with no contest or no spot list. */
export function availableAnswer(c: Pick<PaneContext, 'fieldDay' | 'spotsFeed'>): string | null {
  const a = availableOf(c)
  if (!a) return null
  const top = a.bands.find((b) => b.band === a.richest)
  if (!top) return t('connect.avail.none')
  // With no multipliers the richest band is the one with the most stations.
  if (!countsMults(c)) {
    const most = a.bands.reduce((x, y) => (y.stations > x.stations ? y : x))
    return t('connect.avail.answer.stations', { band: most.band, stations: most.stations })
  }
  return t('connect.avail.answer.mults', { band: top.band, stations: top.stations, mults: top.mults })
}

export function AvailablePane({ ctx }: { ctx: PaneContext }) {
  const a = useMemo(() => availableOf(ctx), [ctx.fieldDay, ctx.spotsFeed])
  if (!a) return <p className="pane-basic">{t('connect.avail.none')}</p>
  // `avail` with a contest running, spots or none: the window reads the spots as they change while the box shows
  // (features/spotFeed), so the first station spotted is in it as soon as any list's would be.
  if (a.bands.length === 0) return <p className="pane-basic avail">{t('connect.avail.none')}</p>
  const mults = countsMults(ctx)
  const richest = mults ? a.richest : a.bands.reduce((x, y) => (y.stations > x.stations ? y : x)).band
  const mark = (band: string) => (band === richest ? { 'data-richest': '', 'data-band': band } : { 'data-band': band })
  const predicted = a.bands.filter((b) => b.predicted > 0)
  return (
    <div className="avail">
      <table className="avail-table">
        <thead>
          <tr>
            <th scope="col" className="avail-corner" />
            {a.bands.map((b) => (
              <th scope="col" key={b.band} {...mark(b.band)}>
                <button type="button" className="avail-band" aria-pressed={ctx.focusBand === b.band} onClick={() => ctx.toggleFocusBand(b.band)}>
                  {b.band}
                </button>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {mults && (
            <tr className="avail-mults">
              <th scope="row">{t('connect.avail.row.mults')}</th>
              {a.bands.map((b) => (
                <td key={b.band} {...mark(b.band)}>
                  {b.mults}
                </td>
              ))}
            </tr>
          )}
          <tr className="avail-stations">
            <th scope="row">{t('connect.avail.row.stations')}</th>
            {a.bands.map((b) => (
              <td key={b.band} {...mark(b.band)}>
                {b.stations}
              </td>
            ))}
          </tr>
        </tbody>
      </table>
      {mults && predicted.length > 0 && (
        <p className="avail-predicted">{t('connect.avail.predicted', { list: predicted.map((b) => `${b.band} ${b.predicted}`).join(SEP) })}</p>
      )}
      {mults && a.list.length > 0 && (
        <ul className="avail-list">
          {a.list.slice(0, MAX_LISTED).map((s) => (
            <li key={`${s.call} ${s.band}`}>
              <span className="avail-call">{s.call}</span>
              <span className="avail-chip">{s.band}</span>
              <span className="avail-freq">{s.freqMhz.toFixed(3)}</span>
              <span className="avail-what">{s.mults.map((m) => `${m.id} ${m.value}`).join(SEP)}</span>
              {s.predicted && (
                <span className="avail-tag" title={t('connect.avail.predicted.title')}>
                  {t('contestSpot.tag.predicted')}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
