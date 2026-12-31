// The Contests pane — upcoming HF/VHF contests from the WA7BNM calendar
// (get_contests → parse_contest_rss). Self-fetching like SatPassesPane, but the
// concrete loader is injected so this file stays decoupled from api.ts (which is
// wired separately). Rows are grouped now / soon / this week / later; already-
// ended contests drop out. Honesty: null data → the box's one line (its Basic hint),
// never a fabricated empty schedule. It is drawn here: the frame is handed this
// component and never sees a null from it.
import { useEffect, useState } from 'react'
import { t, type MessageKey } from '../i18n'
import { zonePair } from '../features/zoneTime'
import { ContestSoonLine } from './ContestSoon'

/** One upcoming contest (mirrors the Rust `ContestEvent`, camelCase over the wire). */
export interface ContestEvent {
  name: string
  startUnix: number
  endUnix: number
  url?: string | null
}

export type ContestBucket = 'now' | 'soon' | 'week' | 'later'

const HOUR = 3600
const DAY = 86_400
// Month abbreviations are date formatting, not catalog prose — they stay here with the rest
// of the stamp/range handling, as they do in the DXpedition calendar.
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** Which "when" group a contest falls in, relative to `now` (unix seconds):
 *  now = currently running; soon = starts within 24 h; week = within 7 days; later = beyond. */
export function contestBucket(ev: ContestEvent, now: number): ContestBucket {
  if (ev.startUnix <= now && now < ev.endUnix) return 'now'
  const until = ev.startUnix - now
  if (until <= HOUR * 24) return 'soon'
  if (until <= DAY * 7) return 'week'
  return 'later'
}

/** Upcoming = not yet ended, soonest first. */
export function upcomingContests(list: ContestEvent[], now: number): ContestEvent[] {
  return list.filter((e) => e.endUnix > now).sort((a, b) => a.startUnix - b.startUnix)
}

/** A contest time's UTC date (a token) and its time in UTC and local. */
function stamp(unix: number): { date: string; time: string } {
  const d = new Date(unix * 1000)
  return {
    date: `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}`,
    time: zonePair(unix),
  }
}

/** "Jul 11 12:00 UTC · 07:00 local → Jul 12 12:00 UTC · 07:00 local", collapsing the end date
 *  when it shares the start's UTC day. */
export function formatRange(ev: ContestEvent): string {
  const s = stamp(ev.startUnix)
  const e = stamp(ev.endUnix)
  return s.date === e.date
    ? `${s.date} ${s.time} → ${e.time}`
    : `${s.date} ${s.time} → ${e.date} ${e.time}`
}

/**
 * One plain sentence summarizing the schedule (exported for reuse + tests).
 *
 * The "in 8 h" / "in 3 d" part used to be a fragment glued into the middle of the "Next:"
 * sentence; it is a whole sentence per case now, because a language that leads with the time
 * has nowhere to put a fragment.
 */
export function contestsLine(list: ContestEvent[] | null, now: number): string {
  if (!list) return t('contests.line.offline')
  const up = upcomingContests(list, now)
  if (up.length === 0) return t('contests.line.none')
  const live = up.find((e) => contestBucket(e, now) === 'now')
  if (live) return t('contests.line.onNow', { name: live.name, until: stamp(live.endUnix).time })
  const next = up[0]
  const date = stamp(next.startUnix).date
  const until = next.startUnix - now
  if (until <= 0) return t('contests.line.next.now', { name: next.name, date })
  const h = Math.round(until / HOUR)
  return h < 24
    ? t('contests.line.next.hours', { name: next.name, count: h, date })
    : t('contests.line.next.days', { name: next.name, count: Math.round(until / DAY), date })
}

/** The calendar's own name, as its keeper asks a display to be labeled: a name, the same in every language. */
const SOURCE_NAME = 'WA7BNM Contest Calendar'
const SOURCE_URL = 'https://www.contestcalendar.com/'

const GROUPS: { bucket: ContestBucket; labelKey: MessageKey }[] = [
  { bucket: 'now', labelKey: 'contests.group.now' },
  { bucket: 'soon', labelKey: 'contests.group.soon' },
  { bucket: 'week', labelKey: 'contests.group.week' },
  { bucket: 'later', labelKey: 'contests.group.later' },
]

export function ContestCalendarPane({
  load,
}: {
  /** Injected fetcher (registry passes the wired `getContests`). Null = no data yet. */
  load: () => Promise<ContestEvent[] | null>
}) {
  const [contests, setContests] = useState<ContestEvent[] | null>(null)
  useEffect(() => {
    let live = true
    const run = () =>
      load()
        .then((c) => live && setContests(c))
        .catch(() => {})
    run()
    // Asks Nexus, not the calendar: the station keeps the list and asks the calendar at most once a
    // day (contest_calendar.rs), so this only picks up a list that is new since the last look.
    const id = window.setInterval(run, 15 * 60_000)
    return () => {
      live = false
      window.clearInterval(id)
    }
  }, [load])

  // ⭐ The quiet line first, from Nexus's own rules data rather than the calendar: a supported contest
  // that starts within a week, with "Set up…" (ContestSoon.tsx: the button asks the window for the setup). No pop-up.
  const basic = (
    <>
      <ContestSoonLine />
      <p className="pane-basic">{t('connect.pane.contests.basic')}</p>
    </>
  )
  if (!contests) return basic
  const now = Date.now() / 1000
  const up = upcomingContests(contests, now)
  if (up.length === 0) return basic

  const shown = up.slice(0, 20)
  const byBucket = new Map<ContestBucket, ContestEvent[]>()
  for (const ev of shown) {
    const b = contestBucket(ev, now)
    const arr = byBucket.get(b) ?? []
    arr.push(ev)
    byBucket.set(b, arr)
  }

  return (
    <section className="contest-pane panel">
      <ContestSoonLine />
      {GROUPS.map(({ bucket, labelKey }) => {
        const rows = byBucket.get(bucket)
        if (!rows || rows.length === 0) return null
        return (
          <div key={bucket} className={`cc-group cc-${bucket}`}>
            <h4 className="cc-group-label">{t(labelKey)}</h4>
            <ul className="cc-list">
              {rows.map((ev) => (
                <li key={`${ev.name}-${ev.startUnix}`} className="cc-row">
                  <span className="cc-name">
                    {ev.url ? (
                      <a href={ev.url} target="_blank" rel="noreferrer" title={t('contests.rules.title')}>
                        {ev.name}
                      </a>
                    ) : (
                      ev.name
                    )}
                  </span>
                  <span className="cc-when">{formatRange(ev)}</span>
                </li>
              ))}
            </ul>
          </div>
        )
      })}
      <p className="cc-source">
        <a href={SOURCE_URL} target="_blank" rel="noreferrer">
          {SOURCE_NAME}
        </a>
      </p>
    </section>
  )
}
