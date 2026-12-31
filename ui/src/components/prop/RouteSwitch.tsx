// Which way round a path chart shows: Best (the better path, hour by hour), Short path or Long path —
// the switch and the legend's marks, shared by the Best times chart and the path strips (PathDayStrip),
// so every one of them says it in the same words and draws the same mark: an L on a long-path hour,
// nothing on a short-path one.
//
// Display only: it changes what a chart shows, and turns nothing.
import { t } from '../../i18n'
import { heatColor, heatInk } from '../../propViz'
import type { DayMode } from '../../features/pathDay'

/** The keys' place on the ramp: an open hour's (Good). */
const KEY_HEAT = 0.68
const PATHS: readonly DayMode[] = ['best', 'short', 'long']

// Literal keys in each switch, so the catalog's checks read every one of them.
function pathWord(p: DayMode): string {
  return p === 'best' ? t('pathDay.mode.best') : p === 'short' ? t('pathDay.mode.short') : t('pathDay.mode.long')
}

function pathTitle(p: DayMode, hasLong: boolean): string {
  if (p === 'best') return t('pathDay.mode.title.best')
  if (p === 'short') return t('pathDay.mode.title.short')
  return hasLong ? t('pathDay.mode.title.long') : t('pathDay.mode.noLong')
}

export function RouteSwitch({
  path,
  onPath,
  hasLong,
  label,
}: {
  path: DayMode
  onPath: (p: DayMode) => void
  /** The engine models a long path; without one that choice is off and its tip says why. */
  hasLong: boolean
  /** The group's accessible name. */
  label: string
}) {
  return (
    <span className="pd-routes" role="group" aria-label={label}>
      {PATHS.map((p) => (
        <button
          key={p}
          type="button"
          className={`pd-route${p === path ? ' on' : ''}`}
          aria-pressed={p === path}
          disabled={p === 'long' && !hasLong}
          title={pathTitle(p, hasLong)}
          onClick={() => onPath(p)}
        >
          {pathWord(p)}
        </button>
      ))}
    </span>
  )
}

/** The legend's two keys for Best: an hour with the mark, drawn as a cell draws it, and one without. */
export function RouteKeys() {
  const style = { background: heatColor(KEY_HEAT), color: heatInk(KEY_HEAT) }
  return (
    <>
      <span>
        <i className="pd-key lp" style={style} /> {t('pathDay.legend.long')}
      </span>
      <span>
        <i className="pd-key" style={style} /> {t('pathDay.legend.unmarked')}
      </span>
    </>
  )
}
