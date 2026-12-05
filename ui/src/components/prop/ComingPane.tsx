// COMING UP — what the band model expects to open and to close over the next twelve hours: the next change
// in a sentence, then each band's next change with its hour, in UTC and local.
//
// What it guarantees:
//   · THE 24h BAND×HOUR BOX'S FORECAST (features/conditions/coming), for the bands the board is about
//     (paneFormat `bandsOfIntent`: a chase is not on 60 m, a contest is on the contest bands).
//   · IT SAYS IT IS A FORECAST: the answer says "forecast", the box is marked modelled, and the note names
//     the model. Nothing on it was heard.
//   · A band's name focuses that band on the board, as a band tile does. It tunes nothing.
//   · With no forecast from the station yet the registry draws the box's one line.
//
// ⚠️ THIS FILE IS ON THE MIGRATED LIST (i18n/hardcoded-strings.test.ts). Band names and UTC hours are data.
import type { PaneContext } from '../connect/paneContext'
import { bandsOfIntent } from '../connect/paneFormat'
import { COMING_HOURS, comingChanges, type Coming } from '../../features/conditions/coming'
import { nowUtcHour } from '../../propViz'
import { utcHourUnix, zonePair } from '../../features/zoneTime'
import { t } from '../../i18n'

/** A change's UTC hour as an instant: its next occurrence from the current hour on. */
function changeAt(hour: number): string {
  const now = Math.floor(Date.now() / 1000)
  const at = utcHourUnix(hour, now)
  return zonePair(hour < nowUtcHour() ? at + 86_400 : at)
}

/** The board's bands' next changes, or null with no forecast. */
function comingOf(c: Pick<PaneContext, 'bandOutlook' | 'intent'>): Coming[] | null {
  const bands = c.bandOutlook?.bands
  if (!bands || bands.length === 0) return null
  const mine = bandsOfIntent(c.intent)
  return comingChanges(bands.filter((b) => mine(b.band)), nowUtcHour())
}

/** The box's answer: the next change. Null with no forecast. */
export function comingAnswer(c: Pick<PaneContext, 'bandOutlook' | 'intent'>): string | null {
  const list = comingOf(c)
  if (!list) return null
  const first = list[0]
  if (!first) return t('connect.coming.answer.none', { hours: COMING_HOURS })
  return first.change === 'opens'
    ? t('connect.coming.answer.opens', { band: first.band, time: changeAt(first.hour) })
    : t('connect.coming.answer.closes', { band: first.band, time: changeAt(first.hour) })
}

export function ComingPane({ ctx }: { ctx: PaneContext }) {
  const list = comingOf(ctx) ?? []
  return (
    <div className="coming">
      {list.length > 0 && (
        <ul className="coming-rows">
          {list.map((c) => (
            <li className="coming-row" key={c.band} data-change={c.change}>
              <span className="coming-time">{changeAt(c.hour)}</span>
              <button type="button" className="coming-band" aria-pressed={ctx.focusBand === c.band} onClick={() => ctx.toggleFocusBand(c.band)}>
                {c.band}
              </button>
              <span className="coming-what">{c.change === 'opens' ? t('connect.coming.opens') : t('connect.coming.closes')}</span>
              <span className="coming-in">{t('connect.coming.in', { hours: c.inHours })}</span>
            </li>
          ))}
        </ul>
      )}
      <p className="coming-note">{t('connect.coming.note')}</p>
    </div>
  )
}
