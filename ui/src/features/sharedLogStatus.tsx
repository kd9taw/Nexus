// The shared station log's state where the operator looks while logging: a pill among the NOW
// chips in the top bar, and a line in the Logbook's summary. Both read the same overview
// (`sharedLogOverview`), asked every few seconds, and say nothing on a computer with its own log.
//
// ⛔ Nothing above the transmit strip changes on the air: while this station transmits, the pill
// keeps the words it had when the over began (`useSharedLog(frozen)`), and catches up after.
import { useEffect, useRef, useState } from 'react'
import { Share2 } from 'lucide-react'
import { sharedLogOverview } from '../api'
import { fmtUtc } from './logQuery'
import { t } from '../i18n'
import type { SharedLogOverview } from '../types'

/** How often the overview is asked. */
const EVERY_MS = 5000

/** The shared log's overview, asked every few seconds; `null` until the first answer, and while
 *  the session cannot ask (a browser, an older shack). `frozen`: keep what was shown. */
export function useSharedLog(frozen = false): SharedLogOverview | null {
  const [seen, setSeen] = useState<SharedLogOverview | null>(null)
  const held = useRef(frozen)
  held.current = frozen
  useEffect(() => {
    let alive = true
    const ask = () => {
      if (held.current) return
      // An api without the command (a stand-in that never offers it) throws before it answers: the
      // same as no answer, so the pill and the line stay away and nothing else on the bar is touched.
      try {
        sharedLogOverview()
          .then((o) => {
            if (alive && !held.current && o && typeof o.role === 'string') setSeen(o)
          })
          .catch(() => {})
      } catch {
        // no answer
      }
    }
    ask()
    const timer = setInterval(ask, EVERY_MS)
    return () => {
      alive = false
      clearInterval(timer)
    }
  }, [])
  return seen
}

/** How a Client's lane stands, in words: the Settings section's lines and the Logbook's. */
export function laneLines(o: SharedLogOverview): string[] {
  if (!o.lane) return []
  if (o.refusedBy === 'notLogging') return [t('settings.sharedLog.state.notLogging')]
  if (o.refusedBy === 'version') return [t('settings.sharedLog.state.version')]
  if (o.refusedBy === 'notHome') return [t('settings.sharedLog.state.notHome')]
  const lines: string[] = []
  if (o.copying) {
    lines.push(t('settings.sharedLog.state.copying', { done: String(o.copying[0]), of: String(o.copying[1]) }))
  } else if (o.connected) {
    lines.push(t('settings.sharedLog.state.connected'))
  } else {
    lines.push(t('settings.sharedLog.state.away'))
    if (o.fedUnix) lines.push(t('settings.sharedLog.state.asOf', { time: fmtUtc(o.fedUnix) }))
  }
  if (o.sentBack) lines.push(t('settings.sharedLog.state.sentBack', { count: o.sentBack }))
  return lines
}

/** The NOW chips' pill: Home, or a Client's lane. Nothing on a computer with its own log. */
export function SharedLogPill({ onAir }: { onAir: boolean }) {
  const o = useSharedLog(onAir)
  if (!o || o.role === 'own' || o.unavailable) return null
  if (o.role === 'home') {
    return (
      <span className="nb-chip nb-feed nb-sharedlog good" title={t('nowbar.sharedLog.home.title')}>
        <Share2 size={12} aria-hidden="true" />
        <span className="nb-v">{t('nowbar.sharedLog.home')}</span>
      </span>
    )
  }
  const ok = !!o.connected || !!o.copying
  return (
    <span className={`nb-chip nb-feed nb-sharedlog ${ok ? 'good' : 'weak'}`} title={laneLines(o).join(' ') || t('nowbar.sharedLog.client.title')}>
      <Share2 size={12} aria-hidden="true" />
      <span className="nb-v">
        {o.waiting > 0 ? t('nowbar.sharedLog.client.waiting', { count: o.waiting }) : t('nowbar.sharedLog.client')}
      </span>
    </span>
  )
}

/** The Logbook summary's line: the part this computer plays, and on a Client how its lane stands. */
export function SharedLogSummary() {
  const o = useSharedLog()
  if (!o || o.role === 'own' || o.unavailable) return null
  const words =
    o.role === 'home'
      ? [t('settings.sharedLog.home')]
      : [t('settings.sharedLog.client'), ...laneLines(o), ...(o.waiting > 0 ? [t('settings.sharedLog.waiting', { count: o.waiting })] : [])]
  return <span className="log-summary-item" role="status">{words.join(' ')}</span>
}
