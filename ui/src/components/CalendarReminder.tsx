// THE REMINDER FOR A STARRED CONTEST — one line in the top bar, in the hour before it starts and for its first
// 15 minutes (features/calendar `dueReminder`): how long until it starts, then its name.
//
//   · NO WINDOW, NO SOUND, AND NOTHING MOVES. It stands in the operator chip's reserved cell while that is free
//     (ShellBars `OperatorChip`), which has room on every screen, else in the status lane. Both are the same width to
//     the bar's line breaker with it and without, so no Stop TX moves when it comes or goes.
//   · In the operator chip's cell the time is whole and the name ends in an ellipsis. The status lane can be too
//     narrow for the time as well (an operator named, 1366 px wide). The tooltip and the press work all the same.
//   · Starred contests that start together are one line with all their names, and are put away together.
//   · A press on it opens the calendar on that contest, the first of several; × puts it away. Put away before the
//     start, it comes once more at the start.
//   · A screen reader hears each of the two once, with the start's time, not a countdown every minute.
//   · With nothing starred it asks the station nothing.
import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react'
import { Star, X } from 'lucide-react'
import { contestCalendarBetween } from '../api'
import { HOUR, dueReminder, onStars, spanWords, starredContests } from '../features/calendar'
import { zonePair } from '../features/zoneTime'
import { t } from '../i18n'
import type { CalendarPick } from './CalendarView'

/** What was put away, for as long as Nexus runs: the line may change its place in the bar. */
let away: ReadonlySet<string> = new Set()

export function CalendarReminder({ box, empty = null, onOpen }: { /** The class of the box it is in the bar. */ box: string; /** Drawn while there is nothing to say. */ empty?: ReactNode; onOpen: (at: CalendarPick) => void }) {
  const starKey = useSyncExternalStore(onStars, () => [...starredContests()].join(' '))
  const [now, setNow] = useState(() => Date.now() / 1000)
  const [, redraw] = useState(away)
  const [answer, setAnswer] = useState<Awaited<ReturnType<typeof contestCalendarBetween>> | null>(null)

  useEffect(() => {
    if (!starKey) return
    let live = true
    let asked = 0
    const load = () => {
      const at = (asked = Math.floor(Date.now() / 1000))
      // From the runs already begun to those of the next three hours; asked again each hour.
      contestCalendarBetween(at, at + 3 * HOUR)
        .then((a) => live && setAnswer(a))
        .catch(() => (asked = 0))
    }
    // The hour by the clock, not by a timer of its own: that one stands still while the computer sleeps.
    const tick = () => {
      if (Math.abs(Date.now() / 1000 - asked) >= HOUR) load()
      setNow(Date.now() / 1000)
    }
    tick()
    const id = window.setInterval(tick, 15_000)
    return () => {
      live = false
      window.clearInterval(id)
    }
  }, [starKey])

  const due = answer ? dueReminder(answer.contests, answer.runs, now, new Set(starKey.split(' ')), away) : []
  if (due.length === 0) return <>{empty}</>
  const [{ contest, run, on }] = due
  const names = due.map((r) => r.contest.name).join(' · ')
  const say = on
    ? t('calendar.reminder.sayOn', { contest: names })
    : t('calendar.reminder.say', { contest: names, time: zonePair(run.startUnix) })
  return (
    <span className={`${box} evcal-chip`} data-fit-floor="">
      <button type="button" className="evcal-chip-open" title={`${say}\n${t('calendar.reminder.open')}`} onClick={() => onOpen({ contest, run })}>
        <Star size={13} strokeWidth={2} aria-hidden="true" />
        <span className="sr-only" role="status">
          {say}
        </span>
        <b aria-hidden="true">{on ? t('calendar.reminder.on') : spanWords(run.startUnix - now)}</b>
        <span className="evcal-chip-name" aria-hidden="true">
          {names}
        </span>
      </button>
      <button
        type="button"
        className="evcal-chip-away"
        aria-label={t('calendar.reminder.away')}
        title={t('calendar.reminder.away')}
        onClick={() => {
          away = new Set([...away, ...due.map((r) => r.key)])
          redraw(away)
        }}
      >
        <X size={13} strokeWidth={2} aria-hidden="true" />
      </button>
    </span>
  )
}

/** Tests: nothing put away. */
export function __resetCalendarReminderForTests(): void {
  away = new Set()
}
