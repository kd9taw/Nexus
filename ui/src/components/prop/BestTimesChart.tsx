// Best times, the chart side (the pane only): band by UTC hour (this computer's hours in a row under
// them), highest band on top, in the path strip's grid and colour ramp (PathDayStrip's `.pd-*`
// classes). Each cell is the hour's WORD for the asked mode, coloured by its place on the ramp — never
// a figure, and its hover says only the word and the route. Above it a switch (RouteSwitch): Best is
// the better path hour by hour, with an L on the hours the long path takes; Short path and Long path
// show each hour's own word for that one path, from the same prediction. A band the licence keeps the
// operator off in this mode is dimmed. Under the bands: the grey-line row and the Kp ribbon, as the
// strip draws them.
//
// The switch moves the chart alone. The answer beside it says when the station can be worked at all,
// which is by the better path whichever one is being looked at, and the legend says so.
//
// Display only: nothing here transmits, tunes or turns anything.
import { useState } from 'react'
import type { BestTimes, Workability } from '../../types'
import { t } from '../../i18n'
import { heatColor, heatInk } from '../../propViz'
import { kpCell, type DayMode } from '../../features/pathDay'
import { cellTitle } from '../../features/bestTimes'
import { chartPathNow, noteChartPath } from '../../features/bestTimesAsk'
import { localClock, utcHourUnix } from '../../features/zoneTime'
import { RouteKeys, RouteSwitch } from './RouteSwitch'

const HOURS = Array.from({ length: 24 }, (_, h) => h)
const MAJOR = [0, 6, 12, 18]
const GREY_GLYPH = '◐'
const KP_LABEL = 'Kp'

/** Where on the ramp each word sits: a colour position, not a figure (none is shown). */
const RAMP: Record<Workability, number> = { Closed: 0.04, Marginal: 0.22, Fair: 0.45, Good: 0.68, Excellent: 0.92 }

type ChartCell = BestTimes['chart'][number]['cells'][number]

/** The word and the route a cell shows; null where that path has no word. */
function shownCell(c: ChartCell, path: DayMode): { word: Workability; route?: 'short' | 'long' } | null {
  if (path === 'best') return c
  const word = c[path]
  return word ? { word, route: path } : null
}

export function BestTimesChart({ answer }: { answer: BestTimes }) {
  const [picked, setPicked] = useState<DayMode>(chartPathNow)
  const all = answer.chart.flatMap((b) => b.cells)
  // An older shack sends the better path's words alone: the chart as it was, and no switch.
  const perPath = all.some((c) => c.short)
  const hasLong = all.some((c) => c.long)
  const path: DayMode = !perPath || (picked === 'long' && !hasLong) ? 'best' : picked
  const longMarks = path === 'best' && all.some((c) => c.route === 'long')
  const now = answer.nowHour
  const col = (h: number) => (h === now ? ' now' : '')
  // The instant each column stands for: the hour's own (its next occurrence), or today's.
  const nowUnix = Math.floor(Date.now() / 1000)
  const at = (h: number) => answer.hours[h]?.unix ?? utcHourUnix(h, nowUnix)
  return (
    <div className="bt-chart">
      {perPath && (
        <div className="pd-head">
          <RouteSwitch
            path={path}
            onPath={(p) => {
              setPicked(p)
              noteChartPath(p)
            }}
            hasLong={hasLong}
            label={t('bestTimes.chart.path')}
          />
        </div>
      )}
      <div className="pd-grid" role="group" aria-label={t('bestTimes.chart.aria')}>
        <span className="pd-corner pd-axis-label">{t('zoneTime.axis.utc')}</span>
        {HOURS.map((h) => (
          <span key={h} className={`pd-hour${MAJOR.includes(h) ? ' major' : ''}${col(h)}`}>
            {MAJOR.includes(h) ? h : ''}
          </span>
        ))}
        <span className="pd-corner pd-axis-label">{t('zoneTime.axis.local')}</span>
        {HOURS.map((h) => (
          <span key={h} className={`pd-localhour${MAJOR.includes(h) ? ' major' : ''}`}>
            {MAJOR.includes(h) ? localClock(at(h), 'hour') : ''}
          </span>
        ))}
        {answer.chart.map((b) => (
          <div key={b.band} className={`pd-row${b.licensed ? '' : ' bt-unlicensed'}`}>
            <span className="pd-label">{b.band}</span>
            {b.cells.map((cell, h) => {
              const c = shownCell(cell, path)
              if (!c) return <span key={h} className={`pd-cell none${col(h)}`} />
              const heat = RAMP[c.word]
              return (
                <span
                  key={h}
                  className={`pd-cell${col(h)}${path === 'best' && c.route === 'long' ? ' lp' : ''}`}
                  style={{ background: heatColor(heat), color: heatInk(heat) }}
                  title={cellTitle(b.band, at(h), c.word, c.route, b.licensed)}
                />
              )
            })}
          </div>
        ))}
        {answer.hours.length === 24 && (
          <>
            <div className="pd-row pd-grey">
              <span className="pd-label">{GREY_GLYPH}</span>
              {answer.hours.map((x, h) => (
                <span key={h} className={`pd-greycell${col(h)}`}>
                  {x.greyMe || x.greyDx ? GREY_GLYPH : ''}
                </span>
              ))}
            </div>
            <div className="pd-row pd-kp">
              <span className="pd-label">{KP_LABEL}</span>
              {answer.hours.map((x, h) => {
                const k = kpCell(x)
                return <span key={h} className={`pd-kpcell ${k.fill}${k.tone ? ` ${k.tone}` : ''}${col(h)}`} />
              })}
            </div>
          </>
        )}
      </div>
      <div className="pd-legend">
        {path === 'best' && (hasLong || longMarks) && <RouteKeys />}
        <span>{t('pathDay.legend.kp')}</span>
        <span className="pd-modelled">{t('bestTimes.chart.legend')}</span>
        {path !== 'best' && <span>{t('bestTimes.chart.onePath')}</span>}
        {/* The answer carries this label itself when it rests on the long path. */}
        {!answer.longUsed && (path === 'long' || longMarks) && <span className="route-lp-badge">{t('pathRoute.lpBadge')}</span>}
      </div>
    </div>
  )
}
