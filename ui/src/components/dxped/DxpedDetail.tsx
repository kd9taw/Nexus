// THE SELECTED DXPEDITION — the answer in a sentence, then everything the announcement and the model
// say about it, then what the operator can do. One panel for an operation on the air and for one
// that is coming, so a row of the table and a bar of the time line open the same thing.
//
// What it guarantees:
//   · THE SENTENCE COMES FIRST: what it is for the operator, and the next window (or when it starts).
//     It is built from whole catalogue sentences, one per fact, never from fragments glued in English.
//   · NOTHING THE OLD CARDS AND LIST SAID IS LOST: how to call, the SuperFox warning before any Work
//     button, the storm note, the engine that modelled it, the week's best days, the band-by-hour
//     chart, Work for each band still needed, the chase star, the wake-me alarm and its lead time,
//     Show on map and the operation's page.
//   · WORK, CHASE AND THE ALARM ARE THE SAME HANDLERS the cards and the list had. None keys anything.
//   · A PART WITH NO DATA IS LEFT OUT, never drawn empty or guessed.
//   · ITS RECENT SPOTS STAND UNDER THE BAND-BY-HOUR CHART (#683): the model says when the path should
//     open, the spots say whether anyone is hearing the operation now. The newest few, of its call and
//     of its portable forms; none in the window says so. Where there is no spot feed at all (the hosted
//     observation page, or a station whose feed is off: features/dxpedBoard `hasSpotFeed`) the part is
//     left out, by the rule above.
import { useMemo } from 'react'
import type { CalendarEntry, DxpedDayBest } from '../../types'
import type { OnAirRow, WorkTarget } from '../../features/dxpedBoard'
import { announcedOutlook, nextWindow, recentSpotsOf } from '../../features/dxpedBoard'
import { workabilityVar } from '../../propViz'
import { azimuthLabel, azimuthTitle, backendAzimuth } from '../../grid'
import { fmtDistanceKm, useUnits } from '../../units'
import { LikelihoodHeatmap } from '../prop/LikelihoodHeatmap'
import { ModelBasis } from '../prop/ModelBasis'
import { dxpedLink, dxpedLinkTitle } from '../prop/dxpedLink'
import { t } from '../../i18n'
import type { DxpedWindow, NeedKind, SpotRow } from '../../types'
import { ageLabel } from '../SpotsPanel'
import { needChip, runDates, utcDate } from './dxpedWords'
import { zonePair } from '../../features/zoneTime'

/** The ITU recommendation's number — a citation, not a word. */
const ENGINE_P533 = 'P.533'
/** Lead-time choices for the wake-me alarm (minutes before the window opens). */
const LEADS = [5, 15, 30, 60]
// Weekday names are DATE FORMATTING, not catalogue prose.
const WEEKDAY = ['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa']
/** How far back the station's spot feed reaches, in minutes: the window the station reads its spots
 *  over (`SPOTS_WINDOW` in the app's backend, 20 minutes). The empty state says it. */
const SPOTS_WINDOW_MIN = 20

/** What an operation is for the operator, as a sentence. A new mode is named when the station
 *  said which ("A new mode for you: FT4."), so the FT8 calling hint below it never reads as the new one. */
function needSays(need: NeedKind, newModes: readonly string[]): string {
  switch (need) {
    case 'Atno':
      return t('dxped.say.need.atno')
    case 'NewBand':
      return t('dxped.say.need.newBand')
    case 'NewMode':
      return newModes.length > 0 ? t('dxped.say.need.newModeNamed', { modes: newModes.join('/') }) : t('dxped.say.need.newMode')
    case 'Confirm':
      return t('dxped.say.need.confirm')
    default:
      return t('dxped.say.need.worked')
  }
}

/** What the panel shows: an operation on the air (its row) or an announced one (its entry). */
export interface DxpedPick {
  call: string
  entry: CalendarEntry | null
  /** Its row of On the air now, when it is on the air. */
  row: OnAirRow | null
  window: DxpedWindow | undefined
}

/** The sentences at the head of the panel, one fact each. */
export function pickSentences(p: DxpedPick, nowUnix: number): string[] {
  const out: string[] = []
  const need = p.row ? p.row.need : (p.entry?.need ?? null)
  if (need) out.push(needSays(need, p.entry?.newModes ?? []))
  const outlook = p.row?.outlook ?? announcedOutlook(p.window?.outlook?.length ? p.window.outlook : (p.entry?.outlook ?? []), p.entry?.bands ?? [])
  if (p.row) {
    const n = p.row.next
    if (n.kind === 'open') out.push(n.untilUnix == null ? t('dxped.say.openAllDay', { band: n.band }) : t('dxped.say.open', { band: n.band, time: zonePair(n.untilUnix) }))
    else if (n.kind === 'opens') out.push(t('dxped.say.opens', { band: n.band, time: zonePair(n.atUnix) }))
    else if (n.kind === 'none') out.push(t('dxped.say.none'))
    else if (n.kind === 'card' && n.open) out.push(t('dxped.say.openAllDay', { band: n.band }))
  } else if (p.entry) {
    const days = Math.max(1, Math.ceil((p.entry.startUnix - nowUnix) / 86_400))
    out.push(t('dxped.say.starts', { days, date: utcDate(p.entry.startUnix) }))
    const best = p.window?.best || p.entry.best
    // The model's day for an operation not yet on the air: its best band, when there is one.
    if (best && nextWindow(outlook, nowUnix).kind !== 'unknown') out.push(t('dxped.say.best', { best }))
  }
  return out
}

/** The week planner: one chip per modelled day, dimmed when the operation is not on the air that day. */
function WeekStrip({ days, entry }: { days: DxpedDayBest[]; entry: CalendarEntry | null }) {
  return (
    <div className="cal-week" title={t('dxped.calendar.week.title')}>
      {days.map((d) => {
        const onAir = !entry || (d.dayUnix < entry.endUnix && d.dayUnix + 86_400 > entry.startUnix)
        const cls = !onAir ? 'off' : d.score >= 0.55 ? 'good' : d.score >= 0.3 ? 'fair' : 'poor'
        const wd = WEEKDAY[new Date(d.dayUnix * 1000).getUTCDay()]
        return (
          <span
            key={d.dayUnix}
            className={`cal-day ${cls}`}
            title={onAir ? t('dxped.calendar.day.title', { day: wd, best: d.best || t('dxped.calendar.day.noPath') }) : t('dxped.calendar.day.offAir', { day: wd })}
          >
            {wd}
          </span>
        )
      })}
    </div>
  )
}

/** The operation's newest spots, one row each: band, frequency, mode, spotter, age. */
function RecentSpots({ spots }: { spots: SpotRow[] }) {
  return (
    <section className="dxv-block dxv-recent-spots" aria-labelledby="dxv-spots-h">
      <h3 className="dxv-h" id="dxv-spots-h">
        {t('dxped.detail.spots')}
      </h3>
      {spots.length === 0 ? (
        <p className="dx-none">{t('dxped.detail.spots.none', { mins: SPOTS_WINDOW_MIN })}</p>
      ) : (
        <table className="dxv-spots">
          <thead>
            <tr>
              <th scope="col">{t('spots.column.band')}</th>
              <th scope="col">{t('spots.column.freq')}</th>
              <th scope="col">{t('spots.column.mode')}</th>
              <th scope="col">{t('spots.column.spotter')}</th>
              <th scope="col">{t('spots.column.age')}</th>
            </tr>
          </thead>
          <tbody>
            {spots.map((s) => (
              <tr key={`${s.call}|${s.freqMhz}|${s.spotter}|${s.ageSecs}`} title={s.comment || undefined}>
                <td>{s.band || '—'}</td>
                <td className="num">{s.freqMhz.toFixed(3)}</td>
                <td>{s.submode ?? s.mode}</td>
                <td>{s.spotter || '—'}</td>
                <td className="num">{ageLabel(s.ageSecs)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  )
}

export function DxpedDetail({
  pick,
  nowUnix,
  chasing,
  onToggleChase,
  alarm,
  onToggleAlarm,
  onAlarmLead,
  onWork,
  onShowOnMap,
  onOpenPage,
  spots,
}: {
  pick: DxpedPick | null
  nowUnix: number
  chasing?: boolean
  onToggleChase?: (call: string) => void
  alarm?: { leadMin: number }
  onToggleAlarm?: (call: string) => void
  onAlarmLead?: (call: string, leadMin: number) => void
  onWork?: (target: WorkTarget) => void
  onShowOnMap?: (call: string) => void
  onOpenPage?: (entry: Pick<CalendarEntry, 'call'> & { website?: string | null }) => void
  /** The station's spot feed; absent where the page has none (the part is then left out). */
  spots?: readonly SpotRow[]
}) {
  const units = useUnits()
  // The feed is read once per feed and per selected call, not on every redraw: the screen redraws on
  // every 300 ms snapshot, and a contest weekend's feed holds ~30k spots. Above the early return (a
  // hook may not follow one).
  const call = pick?.call
  const recent = useMemo(() => (spots && call ? recentSpotsOf(spots, call) : null), [spots, call])
  if (!pick) {
    return (
      <section className="pane-frame dxped-detail" aria-label={t('dxped.detail.aria')}>
        <div className="pane-head">
          <h2 className="pane-title">{t('dxped.detail.aria')}</h2>
        </div>
        <div className="pane-body">
          <p className="dx-none">{t('dxped.detail.none')}</p>
        </div>
      </section>
    )
  }
  const { entry, row, window: win } = pick
  const first = row?.cards[0]
  const entity = entry?.entity ?? row?.entity ?? ''
  const bearing = entry ? { deg: entry.bearingDeg, km: entry.distanceKm } : first ? { deg: first.bearingDeg, km: first.distanceKm } : null
  const az = bearing ? backendAzimuth(bearing.deg, bearing.km) : null
  const outlook = row?.outlook ?? announcedOutlook(win?.outlook?.length ? win.outlook : (entry?.outlook ?? []), entry?.bands ?? [])
  // Open now on a band no longer needed: it has no line under "Bands you still need", and can still be worked.
  const extraWork = row?.work && !row.cards.some((c) => c.status !== 'NotOpen' && c.band === row.work!.band) ? row.work : null
  const link = dxpedLink({ call: pick.call, website: entry?.website })
  const workable = row?.cards.filter((c) => c.status !== 'NotOpen') ?? []
  const superfox = row?.cards.some((c) => c.ft8Mode === 'SuperFox') ?? false
  const chip = needChip(row ? row.need : entry?.need)
  const rank = entry?.mostWantedRank
  const sentences = pickSentences(pick, nowUnix)
  return (
    <section className="pane-frame dxped-detail" aria-label={t('dxped.detail.aria')} data-dxped-call={pick.call.toUpperCase()}>
      <div className="pane-head">
        <h2 className="pane-title">
          {pick.call}
          {entity && <span className="dxped-sub">{entity}</span>}
        </h2>
        {rank != null && <span className="dxped-count">{t('dxped.detail.mostWanted', { rank })}</span>}
      </div>
      <div className="pane-body">
        {sentences.length > 0 && <p className="dxv-say">{sentences.join(' ')}</p>}
        <dl className="dxv-facts">
          {chip && (
            <>
              <dt>{t('dxped.onAir.col.forYou')}</dt>
              <dd>
                <span className="dxped-need" style={{ color: `var(${chip.cssVar})` }}>
                  <span aria-hidden="true">{chip.glyph}</span> {chip.label}
                </span>
              </dd>
            </>
          )}
          {entry && (
            <>
              <dt>{row ? t('dxped.detail.dates') : t('dxped.detail.datesAnnounced')}</dt>
              <dd>
                {runDates(entry.startUnix, entry.endUnix)}
                {row && ` · ${t('dxped.detail.daysLeft', { days: Math.max(1, Math.ceil((entry.endUnix - nowUnix) / 86_400)) })}`}
              </dd>
            </>
          )}
          {az && bearing && (
            <>
              <dt>{t('dxped.detail.bearing')}</dt>
              <dd title={azimuthTitle(az, entity)}>
                {t('dxped.detail.bearing.value', {
                  short: azimuthLabel(az) ?? '',
                  long: `${(az.deg + 180) % 360}°`,
                  dist: fmtDistanceKm(bearing.km, units),
                })}
              </dd>
            </>
          )}
          {entry && (entry.bands.length > 0 || entry.modes.length > 0) && (
            <>
              <dt>{t('dxped.detail.announced')}</dt>
              <dd>
                {entry.bands.join(' ')}
                {entry.modes.length > 0 && <span className="cal-modes"> · {entry.modes.join('/')}</span>}
              </dd>
            </>
          )}
          {first && (
            <>
              <dt>{t('dxped.detail.howTo')}</dt>
              <dd>{first.howToCall}</dd>
            </>
          )}
        </dl>
        {/* SuperFox, said BEFORE any Work button: this build has no SuperFox decoder, so the Fox never
            appears in the decode list. Read off the structured field, never off the sentence above. */}
        {superfox && (
          <div className="wn-superfox" title={t('dxped.card.superfox.title')}>
            {t('dxped.card.superfox')}
          </div>
        )}
        {workable.length > 0 && (
          <div className="dxv-block">
            <h3 className="dxv-h">{t('dxped.detail.needNow')}</h3>
            <ul className="dxv-bands">
              {workable.map((c) => (
                <li key={c.band}>
                  <span className="wn-band">{c.band}</span>
                  <span className="wn-like" style={{ color: workabilityVar(c.likelihood) }}>
                    {c.likelihood}
                  </span>
                  {c.liveConfirmed && (
                    <span className="wn-live" title={t('dxped.card.live.title')}>
                      {t('dxped.card.live.label')}
                    </span>
                  )}
                  {onWork && (
                    <button type="button" className="wn-work" onClick={() => onWork({ call: c.call, band: c.band, modes: entry?.modes ?? c.modes ?? [] })} title={t('dxped.card.work.title', { band: c.band })}>
                      {t('dxped.card.work.label', { band: c.band })}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}
        {win?.days && win.days.length > 1 && (
          <div className="dxv-block">
            <h3 className="dxv-h">{t('dxped.detail.bestDays')}</h3>
            <WeekStrip days={win.days} entry={entry} />
          </div>
        )}
        {outlook.length > 0 && (
          <div className="dxv-block">
            <h3 className="dxv-h">
              {t('dxped.detail.today')}
              <span className="cp-engine">{win ? (win.engineFallback ? t('prop.engine.fallback') : win.engine === 'p533' ? ENGINE_P533 : t('dxped.engine.modelled')) : t('dxped.engine.modelled')}</span>
            </h3>
            <LikelihoodHeatmap outlook={outlook} muted />
            {win?.storm && <ModelBasis engine={win.engine} storm={win.storm} className="wn-how" />}
          </div>
        )}
        {recent && <RecentSpots spots={recent} />}
        <div className="dxv-acts">
          {onWork && extraWork && (
            <button type="button" className="wn-work" onClick={() => onWork(extraWork)} title={t('dxped.card.work.title', { band: extraWork.band })}>
              {t('dxped.card.work.label', { band: extraWork.band })}
            </button>
          )}
          {onToggleChase && (
            <button
              type="button"
              className={`dxv-act${chasing ? ' active' : ''}`}
              aria-pressed={!!chasing}
              onClick={() => onToggleChase(pick.call)}
              title={chasing ? t('dxped.chase.toggle.on.title') : t('dxped.chase.toggle.off.title')}
            >
              {chasing ? t('dxped.detail.chase.on') : t('dxped.detail.chase.off')}
            </button>
          )}
          {onToggleAlarm && (
            <button
              type="button"
              className={`dxv-act${alarm ? ' active' : ''}`}
              aria-pressed={!!alarm}
              onClick={() => onToggleAlarm(pick.call)}
              title={alarm ? t('dxped.alarm.toggle.on.title', { lead: alarm.leadMin }) : t('dxped.alarm.toggle.off.title')}
            >
              {alarm ? t('dxped.detail.alarm.on', { mins: alarm.leadMin }) : t('dxped.detail.alarm.off')}
            </button>
          )}
          {alarm && onAlarmLead && (
            <select className="cal-lead" value={alarm.leadMin} onChange={(ev) => onAlarmLead(pick.call, Number(ev.target.value))} title={t('dxped.alarm.lead.title')} aria-label={t('dxped.alarm.lead.aria')}>
              {LEADS.map((m) => (
                <option key={m} value={m}>
                  {t('dxped.alarm.lead.option', { mins: m })}
                </option>
              ))}
            </select>
          )}
          {onShowOnMap && (
            <button type="button" className="dxv-act" onClick={() => onShowOnMap(pick.call)} title={t('dxped.showOnMap.title')}>
              {t('dxped.showOnMap.label')}
            </button>
          )}
          {link && onOpenPage && (
            <button type="button" className={`dxv-act cal-site${link.kind === 'qrz' ? ' fallback' : ''}`} onClick={() => onOpenPage({ call: pick.call, website: entry?.website })} title={dxpedLinkTitle(link)}>
              ↗ {link.label}
            </button>
          )}
        </div>
      </div>
    </section>
  )
}
