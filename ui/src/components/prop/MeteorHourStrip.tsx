// Best times for meteor scatter, the strip (the pane only): one bar for each UTC hour, this computer's
// hours in a row under them, in the path strip's grid (`.pd-*`). A bar is that hour against the best
// hour of the same day, so it has no scale and no figure; its hover says the hour's word. Under the
// bars, the side of the direct line with more of the trails.
//
// Display only: nothing here transmits, tunes or turns anything.
import type { MeteorHours } from '../../types'
import { t } from '../../i18n'
import { meteorHourTitle } from '../../features/bestTimes'
import { localClock, utcClock } from '../../features/zoneTime'

const MAJOR = [0, 6, 12, 18]

export function MeteorHourStrip({ meteor }: { meteor: MeteorHours }) {
  const now = meteor.hours[0]
  const hourOf = (unix: number) => new Date(unix * 1000).getUTCHours()
  const day = [...meteor.hours].sort((a, b) => hourOf(a.unix) - hourOf(b.unix))
  const sides: { from: number; side: string; hours: number }[] = []
  day.forEach((h, i) => {
    const last = sides[sides.length - 1]
    if (last?.side === h.side) last.hours++
    else sides.push({ from: i, side: h.side, hours: 1 })
  })
  const mark = (unix: number) => `${MAJOR.includes(hourOf(unix)) ? ' major' : ''}${unix === now.unix ? ' now' : ''}`
  return (
    <div className="bt-chart">
      <div className="pd-grid" role="group" aria-label={t('bestTimes.meteor.strip.aria')}>
        <span className="pd-axis-label">{t('zoneTime.axis.utc')}</span>
        {day.map((h) => (
          <span key={h.unix} className={`pd-hour${mark(h.unix)}`}>
            {MAJOR.includes(hourOf(h.unix)) ? Number(utcClock(h.unix, 'hour')) : ''}
          </span>
        ))}
        <span className="pd-axis-label">{t('zoneTime.axis.local')}</span>
        {day.map((h) => (
          <span key={h.unix} className={`pd-localhour${MAJOR.includes(hourOf(h.unix)) ? ' major' : ''}`}>
            {MAJOR.includes(hourOf(h.unix)) ? localClock(h.unix, 'hour') : ''}
          </span>
        ))}
        <span className="pd-label">{meteor.band}</span>
        {day.map((h) => (
          <span key={h.unix} className={`bt-bar ${h.word}${h === now ? ' now' : ''}`} title={meteorHourTitle(h)}>
            <span style={{ height: `${h.score}%` }} />
          </span>
        ))}
        <span className="pd-axis-label">{t('bestTimes.meteor.strip.side')}</span>
        {sides.map((s) => (
          // Two letters need the width of three hours in the narrowest box; a shorter run says it in its bars' hover.
          <span key={s.from} className="bt-side" style={{ gridColumn: `span ${s.hours}` }}>
            {s.hours >= 3 ? s.side : ''}
          </span>
        ))}
      </div>
      <div className="pd-legend">
        <span>{t('bestTimes.meteor.strip.legend')}</span>
      </div>
    </div>
  )
}
