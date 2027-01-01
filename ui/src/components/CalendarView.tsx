// EVENTS ▸ CALENDAR — which contests are on now and which come next, and the way into one.
//
// WHAT IT GUARANTEES
//   · EVERY DATE IS WORKED OUT AT THE STATION from the sponsor's own rule (features/calendar): no outside
//     calendar is read and the screen works without internet. Each contest says where its date comes from.
//   · NOTHING STARTS BY ITSELF. Picking a contest shows it. "Set up…" asks the window for the contest setup
//     on it (components/ContestSoon `askContestSetup`), which enters nothing before its own Start.
//   · WHAT NEXUS LOGS IS TOLD APART BY SHAPE AND WORD, a filled tick against a hollow ring, never by color alone.
//   · UTC FIRST, this computer's time beside it (features/zoneTime).
//   · THE SHORT TESTS STAY OUT of the list and the month until "Short tests" is switched on; that choice and
//     List or Month are remembered in this window's storage. The other filters start open at every visit, so a
//     contest is never missing because of a press last month.
//
// The contests' names, and the exchange and the sponsor's sentence of those Nexus does not log, are data in
// English and are not translated. Layout: components/sections.css, "CALENDAR".
import { useEffect, useMemo, useState, useSyncExternalStore, type CSSProperties } from 'react'
import { contestCalendarBetween, type CalendarContest, type CalendarRun } from '../api'
import {
  ALL_CONTESTS,
  DAY,
  buildFrom,
  calendarList,
  calendarMonth,
  dayWords,
  monthSpan,
  monthStart,
  onStars,
  readLongAgo,
  spanWords,
  starContest,
  starredContests,
  utcDay,
  type CalendarFilter,
  type CalendarModes,
} from '../features/calendar'
import { useContestEntries } from '../features/contestTable'
import { zonePair, zonePairs } from '../features/zoneTime'
import { t } from '../i18n'
import { askContestBuild, askContestSetup } from './ContestSoon'
import { SectionToolbar } from './SectionToolbar'

/** A contest and the run of it that is meant. */
export interface CalendarPick {
  contest: CalendarContest
  run: CalendarRun
}

/** The list's first reach, and what "Show more" adds. */
const REACH = 60 * DAY
/** The modes as an operator's log writes them: tokens, the same in every language. */
const MODE: Record<string, string> = { CW: 'CW', PH: 'SSB', RTTY: 'RTTY', DIG: 'DIGI' }
const modeWords = (modes: readonly string[]) => modes.map((m) => MODE[m] ?? m)
/** The time standard's token, the same in every language. */
const UTC = 'UTC'
const nowUnix = () => Math.floor(Date.now() / 1000)

const VIEW_KEY = 'nexus.calendar.view'
/** `month`, `short`, both or neither, as words of one string. */
function kept(): { month: boolean; short: boolean } {
  try {
    const words = (localStorage.getItem(VIEW_KEY) ?? '').split(' ')
    return { month: words.includes('month'), short: words.includes('short') }
  } catch {
    return { month: false, short: false }
  }
}
function keep(month: boolean, short: boolean): void {
  try {
    localStorage.setItem(VIEW_KEY, [month && 'month', short && 'short'].filter(Boolean).join(' '))
  } catch {
    // Storage blocked: the choice holds for this visit only.
  }
}

/** "160–10 m": the first and the last of the bands, or nothing where the rules name none. */
function bandWords(bands: readonly string[]): string {
  const [first, last] = [bands[0], bands[bands.length - 1]]
  return bands.length < 2 ? (first ?? '') : `${first} – ${last}`
}

function Mark({ logged }: { logged: boolean }) {
  return (
    <span className={`evcal-mark${logged ? ' logged' : ''}`} aria-hidden="true">
      {logged ? '✓' : ''}
    </span>
  )
}

/** The sponsor's page, in the operator's browser. */
function RulesLink({ url, host = false }: { url: string; host?: boolean }) {
  return (
    <a className={host ? 'evcal-rules host' : 'evcal-rules'} href={url} target="_blank" rel="noreferrer">
      {t('calendar.rules')}
      {host && <small>{new URL(url).hostname.replace(/^www\./, '')}</small>}
    </a>
  )
}

function SetUp({ contest }: { contest: CalendarContest }) {
  if (contest.needsBuild) return <span className="evcal-dim">{t('contestPick.needsBuild', { version: contest.needsBuild })}</span>
  return (
    <button type="button" className="export-btn evcal-setup" aria-label={t('calendar.setUp.aria', { contest: contest.name })} onClick={() => askContestSetup(contest.id)}>
      {t('calendar.setUp')}
    </button>
  )
}

/** When a row's runs are: until when, for one on the air; else each start, and the end of a single run. */
function When({ runs, now }: { runs: readonly CalendarRun[]; now: number }) {
  const [run] = runs
  if (run.startUnix <= now) {
    const done = (now - run.startUnix) / (run.endUnix - run.startUnix)
    return (
      <span className="evcal-when">
        {t('calendar.until', { when: `${dayWords(run.endUnix)} ${zonePair(run.endUnix)}` })}
        <span className="evcal-gone" aria-hidden="true" style={{ '--gone': done.toFixed(3) } as CSSProperties} />
      </span>
    )
  }
  const soon = run.startUnix - now <= DAY
  return (
    <span className="evcal-when">
      {zonePairs(runs.map((r) => r.startUnix))}
      {(soon || runs.length === 1) && (
        <small>
          {[
            soon && `${dayWords(run.startUnix)}, ${t('calendar.startsIn', { time: spanWords(run.startUnix - now) })}`,
            runs.length === 1 && t('calendar.until', { when: `${dayWords(run.endUnix)} ${zonePair(run.endUnix)}` }),
          ]
            .filter(Boolean)
            .join(' · ')}
        </small>
      )}
    </span>
  )
}

function Detail({ pick: { contest: c, run }, now, starred }: { pick: CalendarPick; now: number; starred: boolean }) {
  const on = run.startUnix <= now && now < run.endUnix
  const stamp = (unix: number) => `${dayWords(unix)} ${zonePair(unix)}`
  return (
    <>
      <div className="evcal-head">
        <h2>{c.name}</h2>
        <span className={`evcal-badge${c.logged ? ' logged' : ''}`}>
          <Mark logged={c.logged} /> {c.logged ? t('calendar.mark.logged') : t('calendar.mark.none')}
        </span>
      </div>
      <p className="evcal-dim">{[c.sponsor, modeWords(c.modes).join(', '), bandWords(c.bands)].filter(Boolean).join(' · ')}</p>
      <p className={on ? 'evcal-state on' : 'evcal-state'}>
        {on
          ? t('calendar.onNow', { ago: spanWords(now - run.startUnix), left: spanWords(run.endUnix - now) })
          : now < run.startUnix
            ? t('calendar.starts.in', { time: spanWords(run.startUnix - now) })
            : t('calendar.over')}
      </p>
      <dl className="evcal-facts">
        <dt>{t('calendar.starts')}</dt>
        <dd>{stamp(run.startUnix)}</dd>
        <dt>{t('calendar.ends')}</dt>
        <dd>{stamp(run.endUnix)}</dd>
        {c.exchange && (
          <>
            <dt>{t('calendar.exchange')}</dt>
            <dd lang="en">{c.exchange}</dd>
          </>
        )}
        <dt>{t('calendar.inNexus')}</dt>
        <dd>{c.logged ? t('calendar.inNexus.logged') : t('calendar.inNexus.none')}</dd>
      </dl>
      <div className="evcal-ways">
        {c.logged ? (
          <SetUp contest={c} />
        ) : (
          run.endUnix > now && (
            <button type="button" className="export-btn" onClick={() => askContestBuild(buildFrom(c, run))}>
              {t('calendar.build')}
            </button>
          )
        )}
        {c.url && <RulesLink url={c.url} host />}
      </div>
      <p className="evcal-dim">{c.logged ? t('calendar.setUp.hint') : t('calendar.build.hint')}</p>
      <label className="evcal-remind">
        <input type="checkbox" checked={starred} onChange={(e) => starContest(c.id, e.target.checked)} />
        <span>
          <span aria-hidden="true">★ </span>
          {t('calendar.remind')}
          <small>{t('calendar.remind.hint')}</small>
        </span>
      </label>
      <div className="evcal-from">
        <b>{t('calendar.from')}</b>{' '}
        {c.quote ? (
          <>
            {run.published ? t('calendar.from.published') : t('calendar.from.rule')} <q lang="en">{c.quote}</q>{' '}
            {t('calendar.from.read', { date: dayWords(Date.parse(`${c.read}T00:00Z`) / 1000, { dateStyle: 'medium' }) })}{' '}
            {readLongAgo(c.read, now) && <strong>{t('calendar.from.old')} </strong>}
          </>
        ) : (
          <>{t('calendar.from.logged')} </>
        )}
        {t('calendar.from.offline')}
      </div>
    </>
  )
}

export function CalendarView({
  at,
  onPopOut,
}: {
  /** Open on this contest: what the reminder was for. */
  at?: CalendarPick | null
  onPopOut?: () => void
}) {
  const [now, setNow] = useState(nowUnix)
  const [view, setView] = useState(kept)
  const [filter, setFilter] = useState(ALL_CONTESTS)
  const [reach, setReach] = useState(REACH)
  const [month, setMonth] = useState(() => monthStart(nowUnix()))
  const [answer, setAnswer] = useState<{ contests: CalendarContest[]; runs: CalendarRun[] } | null>(null)
  const [failed, setFailed] = useState(false)
  const [picked, setPicked] = useState<CalendarPick | null>(at ?? null)
  const starKey = useSyncExternalStore(onStars, () => [...starredContests()].join(' '))
  const stars = useMemo(() => new Set(starKey.split(' ')), [starKey])
  // A rules file put in use while Nexus runs may move a contest: the table's change asks again.
  const rules = useContestEntries()

  useEffect(() => {
    if (at) setPicked(at)
  }, [at])
  useEffect(() => {
    const id = window.setInterval(() => setNow(nowUnix()), 30_000)
    return () => window.clearInterval(id)
  }, [])
  // Asked again each UTC day, so a window left open for weeks keeps its reach.
  const today = utcDay(now)
  useEffect(() => {
    let live = true
    const span = view.month ? monthSpan(month) : { from: today, to: today + reach }
    contestCalendarBetween(span.from, span.to)
      .then((a) => {
        if (!live) return
        setAnswer(a)
        setFailed(false)
      })
      .catch(() => live && setFailed(true))
    return () => {
      live = false
    }
  }, [view.month, month, today, reach, rules])

  const change = (next: { month: boolean; short: boolean }) => {
    keep(next.month, next.short)
    setView(next)
  }
  const shown: CalendarFilter = { ...filter, short: view.short }
  const contests = answer?.contests ?? []
  const runs = answer?.runs ?? []
  const groups = calendarList(contests, runs, now, shown, stars)
  const weeks = view.month ? calendarMonth(contests, runs, month, shown, stars) : []
  const empty = view.month ? weeks.every((w) => w.bars.length === 0) : groups.length === 0
  const first = groups[0]?.rows[0]
  const pick = picked ?? (first ? { contest: first.contest, run: first.runs[0] } : null)
  const isPicked = (id: string, r: CalendarRun) => pick?.contest.id === id && pick.run.startUnix === r.startUnix
  // Everything on the air, whatever the filters hide: the bands are as busy either way.
  const onNow = runs.filter((r) => r.startUnix <= now && now < r.endUnix)
  const busy = modeWords([...new Set(onNow.flatMap((r) => contests.find((c) => c.id === r.id)?.modes ?? []))])

  const chip = (on: boolean, label: string, press: () => void, title?: string) => (
    <button type="button" className={`dxt-filter${on ? ' on' : ''}`} aria-pressed={on} title={title} onClick={press}>
      {label}
    </button>
  )
  const flip = (k: CalendarModes | 'vhf' | 'logged' | 'starred') => setFilter((f) => ({ ...f, [k]: !f[k] }))
  const open = (Object.keys(ALL_CONTESTS) as (keyof typeof ALL_CONTESTS)[]).every((k) => filter[k] === ALL_CONTESTS[k])

  return (
    <div className="section-page evcal-page">
      <section className="panel section-bar">
        <SectionToolbar
          className="section-toolbar"
          title={
            <>
              <h2 className="section-name">{t('calendar.title')}</h2>
              {answer && !view.month && <span className="section-hint">{t('calendar.sub', { day: dayWords(now), count: onNow.length })}</span>}
            </>
          }
          find={null}
          work={
            <>
              <span className="evcal-views" role="group" aria-label={t('calendar.view.aria')}>
                {chip(!view.month, t('calendar.view.list'), () => change({ ...view, month: false }))}
                {chip(view.month, t('calendar.view.month'), () => change({ ...view, month: true }))}
              </span>
              {onPopOut && (
                <button type="button" className="export-btn" onClick={onPopOut} title={t('calendar.popOut.title')}>
                  {t('calendar.popOut.label')}
                </button>
              )}
            </>
          }
        />
      </section>

      <section className="pane-frame evcal-main" aria-label={t('calendar.title')}>
        <div className="dxt-bar">
          <div className="dxt-filters" role="group" aria-label={t('calendar.filter.aria')}>
            {chip(open, t('calendar.filter.all'), () => setFilter(ALL_CONTESTS))}
            {chip(filter.logged, t('calendar.mark.logged'), () => flip('logged'))}
            {chip(filter.starred, t('calendar.filter.starred'), () => flip('starred'))}
            <span className="evcal-gap" aria-hidden="true" />
            {chip(filter.cw, MODE.CW, () => flip('cw'))}
            {chip(filter.phone, t('calendar.filter.phone'), () => flip('phone'))}
            {chip(filter.digital, t('calendar.filter.digital'), () => flip('digital'))}
            {chip(filter.vhf, t('calendar.filter.vhf'), () => flip('vhf'))}
            <span className="evcal-gap" aria-hidden="true" />
            {chip(view.short, t('calendar.filter.short'), () => change({ ...view, short: !view.short }), t('calendar.filter.short.title'))}
          </div>
          {view.month && (
            <div className="evcal-turn">
              <button type="button" className="export-btn" aria-label={t('calendar.month.prev')} onClick={() => setMonth(monthStart(month, -1))}>
                ‹
              </button>
              <b aria-live="polite">{dayWords(month, { month: 'long', year: 'numeric' })} {UTC}</b>
              <button type="button" className="export-btn" aria-label={t('calendar.month.next')} onClick={() => setMonth(monthStart(month, 1))}>
                ›
              </button>
              <button type="button" className="export-btn" onClick={() => setMonth(monthStart(now))}>
                {t('calendar.month.today')}
              </button>
            </div>
          )}
        </div>
        <div className="pane-body evcal-body">
          {failed && <p className="dx-none">{t('calendar.failed')}</p>}
          {!failed && answer && empty && <p className="dx-none">{t('calendar.empty')}</p>}
          {!view.month &&
            groups.map((g) => (
              <div key={`${g.kind}-${g.day}`} className={`evcal-group ${g.kind}`}>
                <h3>
                  {g.kind === 'now' ? t('contests.group.now') : g.kind === 'next' ? t('calendar.group.next') : dayWords(g.day)}
                  {g.kind === 'now' && <small>{t('calendar.busy', { modes: busy.join(', ') })}</small>}
                </h3>
                <ul>
                  {g.rows.map(({ contest: c, runs: of }) => {
                    const sel = of.some((r) => isPicked(c.id, r))
                    const choose = () => setPicked({ contest: c, run: of[0] })
                    return (
                      <li key={`${c.id}-${of[0].startUnix}`} className={sel ? 'evcal-row selected' : 'evcal-row'} onClick={choose}>
                        <Mark logged={c.logged} />
                        {/* The row's click is the button's: it bubbles there. */}
                        <button type="button" className="evcal-name" aria-pressed={sel}>
                          <b>
                            {stars.has(c.id) && <span aria-hidden="true">★ </span>}
                            {c.name}
                          </b>
                          <span className="sr-only">{c.logged ? t('calendar.mark.logged') : t('calendar.mark.none')}</span>
                          <small>{[c.sponsor, bandWords(c.bands)].filter(Boolean).join(' · ')}</small>
                        </button>
                        <span className="evcal-modes">
                          {modeWords(c.modes).map((m) => (
                            <span key={m}>{m}</span>
                          ))}
                        </span>
                        <When runs={of} now={now} />
                        <span className="evcal-act">{c.logged ? <SetUp contest={c} /> : <RulesLink url={c.url} />}</span>
                      </li>
                    )
                  })}
                </ul>
              </div>
            ))}
          {!view.month && answer && reach < 6 * REACH && (
            <button type="button" className="export-btn evcal-more" onClick={() => setReach(reach + REACH)}>
              {t('calendar.more')}
            </button>
          )}
          {view.month && (
            <div className="evcal-month">
              <div className="evcal-week names" aria-hidden="true">
                {weeks.length > 0 && [0, 1, 2, 3, 4, 5, 6].map((d) => <span key={d}>{dayWords(weeks[0].monday + d * DAY, { weekday: 'short' })}</span>)}
              </div>
              {weeks.map((w) => (
                <div key={w.monday} className="evcal-week">
                  {[0, 1, 2, 3, 4, 5, 6].map((d) => {
                    const day = w.monday + d * DAY
                    const out = monthStart(day) !== month
                    return (
                      <span key={d} className={`evcal-day${day === today ? ' today' : ''}${out ? ' out' : ''}`} style={{ gridColumn: d + 1 }}>
                        {new Date(day * 1000).getUTCDate()}
                        {day === today && <small>{t('calendar.month.today')}</small>}
                      </span>
                    )
                  })}
                  <div className="evcal-bars">
                    {w.bars.map((b) => (
                      <button
                        key={`${b.contest.id}-${b.run.startUnix}`}
                        type="button"
                        className={`evcal-bar${b.contest.logged ? ' logged' : ''}${b.short ? ' short' : ''}`}
                        style={{ gridColumn: `${b.from + 1} / ${b.to + 2}` }}
                        aria-pressed={isPicked(b.contest.id, b.run)}
                        title={`${b.contest.name}\n${dayWords(b.run.startUnix)} ${zonePair(b.run.startUnix)}`}
                        onClick={() => setPicked({ contest: b.contest, run: b.run })}
                      >
                        {stars.has(b.contest.id) && '★ '}
                        {b.contest.logged && '✓ '}
                        {b.short ? b.contest.short : b.contest.name}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      <section className="pane-frame evcal-detail" aria-label={t('calendar.detail.aria')}>
        {/* Keyed by the pick: the next contest starts at the top. */}
        <div className="pane-body evcal-body" key={pick ? `${pick.contest.id}-${pick.run.startUnix}` : ''}>
          {pick ? <Detail pick={pick} now={now} starred={stars.has(pick.contest.id)} /> : <p className="dx-none">{t('calendar.pick')}</p>}
        </div>
      </section>
    </div>
  )
}
