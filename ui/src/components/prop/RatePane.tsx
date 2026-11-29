// THE RATE BOX — the contester's trigger for a change, on a Conditions board: is the rate holding, and what
// has it done over the last two hours. It reads the running contest's own log (the window's snapshot); it is
// not the logger and counts nothing itself.
//
// What it guarantees:
//   · THE CONTEST SCREEN'S NUMBERS. The line under the sentence is the contest strip's score chip, word for
//     word (ContestScoreChip `scoreChipText`), and the tiles are the scoreboard's three readings from the same
//     arithmetic (features/contestRate): the rate over the last ten contacts, over the last hundred when the
//     log has more than ten, and the count of the rolling last 60 minutes. A tile names the contacts it was
//     really read over, as the scoreboard's does.
//   · THE SENTENCE COMPARES TWO OF THOSE READINGS and nothing else: the last ten against the last hour. Well
//     under it is "falling", well over is "climbing", between is "steady". It names no target: Nexus holds
//     no rate target to compare with.
//   · IT DECAYS. Every reading is measured to now on a five-second clock, so the box moves while nothing is
//     logged.
//   · PLAIN FIGURES AND BARS. No dial, no needle: a board is shared by the digital cockpits, which stay plain.
//   · With no contest running the registry draws the box's one line (connect/panes returns no panel).
//
// ⚠️ THIS FILE IS ON THE MIGRATED LIST (i18n/hardcoded-strings.test.ts). Counts and rates are data.
import { useEffect, useMemo, useState } from 'react'
import type { FieldDayQso, FieldDayStatus } from '../../types'
import type { PaneContext } from '../connect/paneContext'
import { contestRate, RATE_WINDOWS } from '../../features/contestRate'
import { scoreChipText } from '../ContestScoreChip'
import { t } from '../../i18n'

/** No rate yet: the scoreboard tile's own symbol. One contact is not a rate, and a zero would claim one. */
const RATE_NONE = '—'

/** The chart: twelve ten-minute buckets, the last two hours. */
const BUCKET_SECS = 600
const BUCKETS = 12

/** How far the last ten may run from the hour's count before the sentence calls it a change. */
const FALLING = 0.7
const CLIMBING = 1.3

/** Contacts logged in each ten minutes of the two hours ending at `nowUnix`, oldest first. A row with no
 *  time, one before the two hours and one stamped after now are in no bucket. */
export function rateBuckets(log: readonly Pick<FieldDayQso, 'whenUnix'>[], nowUnix: number): number[] {
  const out = new Array<number>(BUCKETS).fill(0)
  for (const q of log) {
    const w = q.whenUnix
    if (typeof w !== 'number' || !Number.isFinite(w) || w <= 0 || w > nowUnix) continue
    const back = Math.floor((nowUnix - w) / BUCKET_SECS)
    if (back < BUCKETS) out[BUCKETS - 1 - back]++
  }
  return out
}

/** The box's answer. Null with no contest: the box then shows its one line. */
export function rateAnswer(c: Pick<PaneContext, 'fieldDay'>, nowUnix = Math.floor(Date.now() / 1000)): string | null {
  const fd = c.fieldDay
  if (!fd) return null
  const log = fd.log ?? []
  if (log.length === 0) return t('connect.rate.answer.none')
  const { windows, lastHour } = contestRate(log, nowUnix)
  if (lastHour === 0) return t('connect.rate.answer.idle')
  const ten = windows[0]
  if (ten.perHour !== null) {
    const short = Math.round(ten.perHour)
    if (ten.perHour < lastHour * FALLING) return t('connect.rate.answer.falling', { short, n: ten.sample, hour: lastHour })
    if (ten.perHour > lastHour * CLIMBING) return t('connect.rate.answer.climbing', { short, n: ten.sample, hour: lastHour })
  }
  return t('connect.rate.answer.steady', { hour: lastHour })
}

/** The scoreboard's cadence: every window is measured to now, so the reading moves while nothing is logged. */
function useNowUnix(): number {
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000))
  useEffect(() => {
    const id = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 5000)
    return () => clearInterval(id)
  }, [])
  return now
}

export function RatePane({ fieldDay }: { fieldDay: FieldDayStatus }) {
  const now = useNowUnix()
  const log = fieldDay.log ?? []
  const { windows, lastHour } = useMemo(() => contestRate(log, now), [log, now])
  const buckets = useMemo(() => rateBuckets(log, now), [log, now])
  const peak = Math.max(1, ...buckets)
  // Two windows over the same contacts are one reading: the hundred is drawn only past ten contacts.
  const shown = windows.map((w, i) => ({ w, size: RATE_WINDOWS[i] })).filter((e, i, all) => i === 0 || e.w.sample > all[i - 1].w.sample)
  return (
    <div className="rate">
      <p className="rate-reading">{scoreChipText(fieldDay, now)}</p>
      <div className="rate-tiles">
        {shown.map(({ w, size }) => (
          <div className="rate-tile" key={size} role="group" title={t('fieldDay.rate.window.title', { n: w.sample })} aria-label={t('fieldDay.rate.window.aria', { n: w.sample })}>
            <span className="rate-val">{w.perHour === null ? RATE_NONE : Math.round(w.perHour)}</span>
            <span className="rate-label">{t('fieldDay.rate.lastN', { n: w.sample })}</span>
          </div>
        ))}
        <div className="rate-tile" role="group" title={t('fieldDay.rate.hour.title')} aria-label={t('fieldDay.rate.hour.aria')}>
          <span className="rate-val">{lastHour}</span>
          <span className="rate-label">{t('fieldDay.rate.hour')}</span>
        </div>
      </div>
      <div className="rate-chart" role="img" aria-label={t('connect.rate.chart.aria')}>
        {buckets.map((n, i) => (
          <span className="rate-col" key={i} title={String(n)}>
            <span className="rate-bar" style={{ height: `${Math.round((n / peak) * 100)}%` }} />
          </span>
        ))}
      </div>
      <p className="rate-note">{t('connect.rate.chart.note')}</p>
    </div>
  )
}
