// ⚠️ THIS FILE IS ON THE MIGRATED LIST (i18n/hardcoded-strings.test.ts). Every operator-visible
// string comes from the catalog; a hardcoded one fails CI. What does NOT come from it: the band
// names, mode names, years, DXCC entity names, US state codes, continents and CQ zone numbers
// these cards slice (data), and the three names in SERVICE_LABELS below — LoTW and eQSL are the
// services' own names and DX is ham shorthand, all invariant tokens (see `i18n/index.ts`).

import { useEffect, useState, type ReactNode } from 'react'
import { getLogStats } from '../api'
import { t } from '../i18n'
import type { GeoLogStats } from '../types'
import { type LogStats, type Tally } from '../features/logStats'
import { logSource } from '../features/logSource'
import { askAgainWhileSaving } from '../features/notAnswered'
import { StatsTimeline } from './StatsTimeline'
import { SectionToolbar } from './SectionToolbar'

/** Service names and ham shorthand — the same letters in every language. */
const SERVICE_LABELS = { lotw: 'LoTW', eqsl: 'eQSL', dx: 'DX' }

/** One breakdown's pane: its name in the pane head, its bars in the body, which scrolls (components/sections.css). */
function Card({ title, className, children }: { title: string; className?: string; children: ReactNode }) {
  return (
    <section className={className ? `pane-frame stats-card ${className}` : 'pane-frame stats-card'} aria-label={title}>
      <div className="pane-head">
        <h3 className="pane-title">{title}</h3>
      </div>
      <div className="pane-body">{children}</div>
    </section>
  )
}

/** A horizontal-bar breakdown (CSS width-% bars — the house viz idiom, no chart lib). */
function BarList({ title, items, max }: { title: string; items: Tally[]; max?: number }) {
  const shown = max ? items.slice(0, max) : items
  const top = shown.reduce((m, i) => Math.max(m, i.count), 1)
  return (
    <Card title={title}>
      {shown.length === 0 ? (
        <p className="stats-empty">—</p>
      ) : (
        <div className="stats-bars">
          {shown.map((i) => (
            <div className="stats-bar-row" key={i.label}>
              <span className="stats-bar-label" title={i.label}>
                {i.label}
              </span>
              <div className="stats-bar-track">
                <div className="stats-bar-fill" style={{ width: `${(i.count / top) * 100}%` }} />
              </div>
              <span className="stats-bar-count mono">{i.count}</span>
            </div>
          ))}
        </div>
      )}
    </Card>
  )
}

/**
 * Logbook statistics — a descriptive "my ham life" dashboard (QSOs by band/mode/year/hour, top
 * DXCC entities, WAS states, confirmations). Deliberately distinct from Journey (gamified goals)
 * and Awards (official credit): this is just the operator's log, sliced. Continent /
 * CQ-zone / POTA breakdowns need the cty.dat resolver on the Rust side (a later get_log_stats add).
 */
export function StatsView({ observation }: { observation?: { statistics: LogStats; geography: GeoLogStats } } = {}) {
  // The roll-up, asked of the log ONCE per mount (it is read once and kept, as before) — the
  // same `computeLogStats` over the same log, done where the log is.
  const [nativeStats, setStats] = useState<LogStats | null>(null)
  const [failed, setFailed] = useState(false)
  // Geographic stats (continent/zone/DX) come from the backend (needs the cty.dat resolver). If
  // that call fails we simply omit those cards — the frontend-computed stats below still render.
  const [nativeGeo, setGeo] = useState<GeoLogStats | null>(null)
  const geo = observation?.geography ?? nativeGeo
  useEffect(() => {
    if (observation) return
    let live = true
    // Both asked again while a contact logged just before is still being saved: the log source
    // does it for its questions, and the geographic cards ask so here (features/notAnswered).
    void logSource()
      .ask({ kind: 'statistics' })
      .then(value => { if (live) setStats(value) })
      .catch(() => { if (live) setFailed(true) })
    void askAgainWhileSaving(getLogStats, () => live)
      .then(value => { if (live) setGeo(value) })
      .catch(() => { if (live) setGeo(null) })
    return () => { live = false }
  }, [observation])
  if (!observation && failed) {
    return (
      <main className="layout single stats-view">
        <h2>{t('stats.title')}</h2>
        <p className="stats-empty">{t('stats.failed')}</p>
      </main>
    )
  }
  if (!observation && !nativeStats) {
    return (
      <main className="layout single stats-view">
        <p className="stats-empty">{t('stats.loading')}</p>
      </main>
    )
  }
  const s = observation?.statistics ?? nativeStats!
  if (s.total === 0) {
    return (
      <main className="layout single stats-view">
        <h2>{t('stats.title')}</h2>
        <p className="stats-empty">{t('stats.empty')}</p>
      </main>
    )
  }

  const hourMax = s.hourUtc.reduce((m, c) => Math.max(m, c), 1)
  const confRate = Math.round((s.confirmed / s.total) * 100)

  // THE PAGE (the sections' restyle, components/sections.css): the four totals are the toolbar's tiles; the timeline
  // is a pane across the width that grows with the window; the breakdowns and the hours stand on a grid of panes whose
  // last row reaches the foot.
  return (
    <main className="section-page stats-page">
      <section className="pane-frame section-bar">
        <SectionToolbar
          className="section-toolbar"
          title={<h2 className="section-name">{t('stats.title')}</h2>}
          find={
      <div className="stats-summary">
        <div className="stats-stat">
          <span className="stats-num mono">{s.total}</span>
          <span className="stats-lbl">{t('stats.qsos')}</span>
        </div>
        <div className="stats-stat">
          <span className="stats-num mono">{s.uniqueCalls}</span>
          <span className="stats-lbl">{t('stats.uniqueCalls')}</span>
        </div>
        <div className="stats-stat">
          <span className="stats-num mono">{s.dxccEntities}</span>
          <span className="stats-lbl">{t('stats.dxccEntities')}</span>
        </div>
        <div className="stats-stat">
          <span className="stats-num mono">{confRate}%</span>
          <span className="stats-lbl">{t('stats.confirmed')}</span>
        </div>
      </div>
          }
          work={null}
        />
      </section>

      <div className="stats-grid">
        {/* The timeline asks the engine itself; a Remote summary carries none. */}
        {!observation && <StatsTimeline />}
        <BarList title={t('stats.byBand.head')} items={s.byBand} />
        <BarList title={t('stats.byMode.head')} items={s.byMode} />
        <BarList title={t('stats.byYear.head')} items={s.byYear} />
        <BarList title={t('stats.topEntities.head')} items={s.topEntities} />
        <BarList title={t('stats.byState.head')} items={s.byState} max={12} />

        <Card title={t('stats.byHour.head')} className="stats-hours-card">
          <div className="stats-hours">
            {s.hourUtc.map((c, h) => (
              <div
                className="stats-hour"
                key={h}
                title={t('stats.hour.title', { hour: String(h).padStart(2, '0'), count: c })}
              >
                <div className="stats-hour-fill" style={{ height: `${(c / hourMax) * 100}%` }} />
                <span className="stats-hour-lbl">{h % 6 === 0 ? h : ''}</span>
              </div>
            ))}
          </div>
          {s.hourUnknown > 0 && (
            <p className="stats-hour-note">
              {t('stats.hoursMissing', {
                count: s.hourUnknown,
                formatted: s.hourUnknown.toLocaleString(),
              })}
            </p>
          )}
        </Card>

        <Card title={t('stats.confirmations.head')}>
          <div className="stats-bars">
            {(
              [
                { label: t('stats.confirmations.awardGrade'), count: s.awardConfirmed },
                { label: SERVICE_LABELS.lotw, count: s.qsl.lotw },
                { label: SERVICE_LABELS.eqsl, count: s.qsl.eqsl },
                { label: t('stats.confirmations.paperCard'), count: s.qsl.card },
              ] as Tally[]
            ).map((i) => (
              <div className="stats-bar-row" key={i.label}>
                <span className="stats-bar-label">{i.label}</span>
                <div className="stats-bar-track">
                  <div className="stats-bar-fill" style={{ width: `${(i.count / s.total) * 100}%` }} />
                </div>
                <span className="stats-bar-count mono">{i.count}</span>
              </div>
            ))}
          </div>
        </Card>

        {geo && geo.resolved > 0 && <GeoCards geo={geo} />}
      </div>
    </main>
  )
}

/**
 * The geographic cards (from the backend `get_log_stats`): continent (with distinct-entity span),
 * CQ zone, and the DX-vs-domestic split — all keyed on the resolved callsign. Rendered only when
 * at least one QSO placed; the unplaceable remainder is surfaced honestly as a caption.
 */
function GeoCards({ geo }: { geo: GeoLogStats }) {
  const contMax = Math.max(1, ...geo.byContinent.map((c) => c.qsos))
  const zones = [...geo.byZone].sort((a, b) => b.qsos - a.qsos).slice(0, 15)
  return (
    <>
      <Card title={t('stats.byContinent.head')}>
        {geo.byContinent.length === 0 ? (
          <p className="stats-empty">—</p>
        ) : (
          <div className="stats-bars">
            {geo.byContinent.map((c) => (
              <div className="stats-bar-row" key={c.continent}>
                <span className="stats-bar-label">{c.continent}</span>
                <div className="stats-bar-track">
                  <div className="stats-bar-fill" style={{ width: `${(c.qsos / contMax) * 100}%` }} />
                </div>
                <span className="stats-bar-count mono">
                  {c.qsos}{' '}
                  <span className="stats-bar-sub">
                    {t('stats.continent.entities', { count: c.entities })}
                  </span>
                </span>
              </div>
            ))}
          </div>
        )}
      </Card>

      <BarList
        title={t('stats.byZone.head')}
        items={zones.map((z) => ({ label: t('stats.zone.label', { zone: z.zone }), count: z.qsos }))}
      />

      <Card title={t('stats.dxSplit.head')}>
        <div className="stats-bars">
          {(
            [
              { label: SERVICE_LABELS.dx, count: geo.dx },
              { label: t('stats.dxSplit.domestic'), count: geo.domestic },
            ] as Tally[]
          ).map((i) => (
            <div className="stats-bar-row" key={i.label}>
              <span className="stats-bar-label">{i.label}</span>
              <div className="stats-bar-track">
                <div
                  className="stats-bar-fill"
                  style={{ width: `${(i.count / geo.resolved) * 100}%` }}
                />
              </div>
              <span className="stats-bar-count mono">{i.count}</span>
            </div>
          ))}
        </div>
        {geo.resolved < geo.total && (
          <p className="stats-cap">
            {t('stats.unplaced', {
              unplaced: (geo.total - geo.resolved).toLocaleString(),
              total: geo.total.toLocaleString(),
            })}
          </p>
        )}
      </Card>
    </>
  )
}
