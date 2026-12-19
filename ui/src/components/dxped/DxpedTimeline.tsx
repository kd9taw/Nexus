// COMING UP — the announced DXpeditions as a time line: one row and one bar per operation, the
// weeks ahead across the top, a line at now. It replaces the month grid: a month is mostly empty
// cells, and "what is on, what starts when, what overlaps" is read here without scrolling a calendar.
//
// What it guarantees:
//   · THE OPERATIONS ON THE AIR ARE ON IT TOO BY DEFAULT (#683), with the week before today so each
//     shows how long it has been on: a chaser reads the whole run of every operation in one place.
//     "On the air too" takes them off, and then the track starts today at what is coming. The choice
//     is remembered for every window of the station; until one is made, the default holds.
//   · EVERY ANNOUNCED OPERATION STILL TO START HAS A ROW, whatever the weeks shown: one that starts
//     after the last week has no bar and says in how many days it starts.
//   · A ROW'S NAME IS THE BUTTON THAT SELECTS IT for the detail panel (its dates, bands, alarm, page).
//     The bar is a picture of the same dates and takes no press of its own.
//   · THE BAR'S COLOUR IS WHAT THE OPERATION IS FOR THE OPERATOR (the need colours, with the legend
//     naming each); an operation the station did not judge is neutral. A chased one carries its star.
//   · THE FILTER NEVER EMPTIES THE PANEL SILENTLY: a filter that matches nothing says so.
import { useState, type CSSProperties } from 'react'
import type { CalendarEntry, NeedKind } from '../../types'
import { passesFilter, timeline, type TimelineFilter } from '../../features/dxpedBoard'
import { t } from '../../i18n'
import { needChip, runDates, utcDate } from './dxpedWords'

/** Where the announcements come from: the two calendars' own names. */
const SOURCES = 'NG3K · DX-World'

/** The filters, in the order drawn; each one's word is read when it is drawn. */
function filters(): { id: TimelineFilter; label: string }[] {
  return [
    { id: 'all', label: t('dxped.coming.filter.all') },
    { id: 'needed', label: t('dxped.coming.filter.needed') },
    { id: 'soon', label: t('dxped.coming.filter.soon') },
  ]
}
/** The legend, strongest need first. */
const LEGEND: readonly NeedKind[] = ['Atno', 'NewBand', 'NewMode', 'Confirm', 'Satisfied']

const pct = (f: number) => `${(f * 100).toFixed(3)}%`

/** The operator's "On the air too" choice. The version is the default's: a later change of the default
 *  takes a new key, so a choice made against the old default never stands in for one against the new. */
const WITH_ON_AIR_KEY = 'nexus.dxped.withOnAir.v1'

/** The remembered choice; on (the default) when none was made or storage is blocked. */
function loadWithOnAir(): boolean {
  try {
    return localStorage.getItem(WITH_ON_AIR_KEY) !== '0'
  } catch {
    return true
  }
}

function saveWithOnAir(on: boolean): void {
  try {
    localStorage.setItem(WITH_ON_AIR_KEY, on ? '1' : '0')
  } catch {
    // Storage blocked: the choice holds for this visit only.
  }
}

export function DxpedTimeline({
  entries,
  nowUnix,
  weeks,
  selected,
  onSelect,
  chasing,
}: {
  /** Every operation on the air or announced. */
  entries: CalendarEntry[]
  nowUnix: number
  /** How many weeks ahead the track shows. */
  weeks: number
  selected: string | null
  onSelect: (call: string) => void
  chasing?: Set<string>
}) {
  const [filter, setFilter] = useState<TimelineFilter>('all')
  const [withOnAir, setWithOnAir] = useState(loadWithOnAir)
  const line = timeline(
    entries.filter((e) => passesFilter(e, filter, nowUnix)),
    nowUnix,
    weeks,
    withOnAir,
  )
  const judged = entries.some((e) => e.need != null)
  return (
    <section className="pane-frame dxped-coming" aria-label={t('dxped.coming.head')}>
      <div className="pane-head">
        <h2 className="pane-title">
          {t('dxped.coming.head')}
          <span className="dxped-sub">{t('dxped.coming.sub', { weeks })}</span>
        </h2>
        <span className="dxped-count">{SOURCES}</span>
      </div>
      <div className="dxt-bar">
        <div className="dxt-filters" role="group" aria-label={t('dxped.coming.filter.aria')}>
          {filters().map((f) => (
            <button key={f.id} type="button" className={`dxt-filter${filter === f.id ? ' on' : ''}`} aria-pressed={filter === f.id} onClick={() => setFilter(f.id)}>
              {f.label}
            </button>
          ))}
          <button type="button" className={`dxt-filter${withOnAir ? ' on' : ''}`} aria-pressed={withOnAir} onClick={() => {
              saveWithOnAir(!withOnAir)
              setWithOnAir(!withOnAir)
            }}>
            {t('dxped.coming.withOnAir')}
          </button>
        </div>
        {judged && (
          <ul className="dxt-legend">
            {LEGEND.map((n) => {
              const chip = needChip(n)!
              return (
                <li key={n}>
                  <span className="dxt-swatch" style={{ background: `var(${chip.cssVar})` }} aria-hidden="true" />
                  {chip.label}
                </li>
              )
            })}
          </ul>
        )}
      </div>
      <div className="pane-body dxt-body">
        {line.rows.length === 0 ? (
          <p className="dx-none">{filter === 'all' ? t('dxped.calendar.empty') : t('dxped.coming.none')}</p>
        ) : (
          <div className="dxt" style={{ '--dxt-now-f': line.now.toFixed(5) } as CSSProperties}>
            <div className="dxt-axis" aria-hidden="true">
              <span />
              <span className="dxt-ticks">
                {line.ticks.map((k) => (
                  <span key={k.unix} className="dxt-tick" style={{ left: pct(k.at) }}>
                    {utcDate(k.unix)}
                  </span>
                ))}
              </span>
            </div>
            <ul className="dxt-rows">
              {line.rows.map((r) => {
                const e = r.entry
                const key = e.call.toUpperCase()
                const isSel = selected === key
                const chip = needChip(e.need)
                const dates = runDates(e.startUnix, e.endUnix)
                const when = r.startsInDays == null ? t('dxped.calendar.onAir') : t('dxped.coming.in', { days: r.startsInDays })
                return (
                  <li key={`${key}-${e.startUnix}`} className={`dxt-row${isSel ? ' selected' : ''}`}>
                    <button
                      type="button"
                      className="dxt-name"
                      aria-pressed={isSel}
                      title={t('dxped.coming.row.title', { call: e.call, entity: e.entity, dates })}
                      onClick={() => onSelect(e.call)}
                    >
                      {chasing?.has(key) && <span aria-hidden="true">★ </span>}
                      <b className="dxt-call">{e.call}</b>
                      <span className="dxt-entity">{e.entity}</span>
                      <span className="dxt-when">{when}</span>
                    </button>
                    <span className="dxt-track" title={`${dates}${chip ? ` · ${chip.label}` : ''}`}>
                      {r.bar && (
                        <span
                          className={`dxt-span${r.bar.cutLeft ? ' cut-left' : ''}${r.bar.cutRight ? ' cut-right' : ''}${chip ? '' : ' unjudged'}`}
                          style={{ left: pct(r.bar.left), width: pct(r.bar.width), ...(chip ? { background: `var(${chip.cssVar})` } : {}) }}
                        />
                      )}
                    </span>
                  </li>
                )
              })}
            </ul>
            <span className="dxt-now" aria-hidden="true" />
          </div>
        )}
      </div>
    </section>
  )
}
