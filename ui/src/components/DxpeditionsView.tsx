// DXpeditions — the expedition board: who's ON THE AIR now (work-now cards with
// live-spot confirmation + one-click Work), the forward calendar (countdowns +
// band×hour likelihood heatmaps for planning), and a hand-off to the Connect map
// ("show on map" → select the call there). The old standalone Propagation section
// merged into Connect; the expedition pieces graduated to this dedicated section.
// "Your Window": the get_dxped_windows sweep (configured engine — P.533 when
// selected) feeds each card's Best-shot line + expandable 24h×band grid, and the
// ★ chase toggle arms the window-open alert (features/dxpedChase).
import { useCallMenu } from './useCallMenu'
import { useEffect, useMemo, useState } from 'react'
import type { CalendarEntry, DxpedWindow, PropagationSnapshot, WorkableCard } from '../types'
import { StateBlock } from './StateBlock'
import { WorkNowCard } from './prop/WorkNowCard'
import { DxpedCalendar } from './prop/DxpedCalendar'
import { modeClassOf } from '../features/needs'
import { getDxpedWindows } from '../api'
import { chasingSet, toggleChasing } from '../features/dxpedChase'
import { alarmMap, setAlarmLead, toggleAlarm } from '../features/dxpedAlarm'
import { t } from '../i18n'
import { SectionToolbar } from './SectionToolbar'

interface Props {
  snap: Pick<PropagationSnapshot, 'dxpeditions' | 'source' | 'asOf'> | null
  /** Passive station data. Native polling, station actions and local alarms are
   * omitted; the hosted adapter owns freshness and user-gesture website links. */
  observation?: { windows: DxpedWindow[] | null; openPage: (entry: CalendarEntry) => void }
  /** One-click Work — the app's atomic path (rig → band+mode+freq, cockpit opens). */
  onWorkSpot?: (t: { call: string; band: string; mode: string | null; freqMhz: number | null }) => void
  /** "Show on map" — navigate to Connect with this call selected. */
  onShowOnMap?: (call: string) => void
  /** Open DXpeditions in its own window (omit when already standalone). */
  onPopOut?: () => void
}

/** Announced modes → the work-routing mode (mirrors MapView/ConnectView's rule). */
function dxpedWorkMode(modes?: string[]): string | null {
  if (!modes || modes.length === 0) return null
  const classes = new Set(modes.map((m) => modeClassOf(m)))
  if (classes.size === 1) {
    if (classes.has('CW')) return 'CW'
    if (classes.has('Phone')) return 'SSB'
  }
  return null
}

function provenance(source: PropagationSnapshot['source'], asOf: number): { label: string; cls: string } {
  if (source === 'live') return { label: t('dxped.prov.live'), cls: 'live' }
  if (source === 'partial') return { label: t('dxped.prov.partial'), cls: 'partial' }
  if (source === 'cached') {
    const m = Math.max(0, Math.round((Date.now() / 1000 - asOf) / 60))
    return { label: t('dxped.prov.cached', { mins: m }), cls: 'cached' }
  }
  return { label: t('dxped.prov.none'), cls: 'offline' }
}

export function DxpeditionsView({ snap, observation, onWorkSpot, onShowOnMap, onPopOut }: Props) {
  // The call menu (Best times first, then watch and hide), on a right-click or the menu key on a row.
  const callMenu = useCallMenu()
  // "Your Window" data: server-cached climatology — a 10-min poll is generous.
  const [nativeWindows, setWindows] = useState<Map<string, DxpedWindow>>(new Map())
  const observedWindows = observation?.windows
  const windows = useMemo(() => observation ? new Map((observedWindows ?? []).map(w => [w.call.toUpperCase(), w])) : nativeWindows,
    [observation, observedWindows, nativeWindows])
  useEffect(() => {
    if (observation) return
    let live = true
    let retry = 0
    const load = () =>
      getDxpedWindows(7) // 7-day week planner — feeds the calendar's best-days strip
        .then((list) => {
          if (!live) return
          setWindows(new Map(list.map((w) => [w.call.toUpperCase(), w])))
          // Cold start: the command answers [] until the first prop snapshot
          // exists — retry once shortly instead of leaving the board bare for
          // a whole poll cycle.
          if (list.length === 0) retry = window.setTimeout(load, 45_000)
        })
        .catch(() => {})
    load()
    const id = window.setInterval(load, 600_000)
    return () => {
      live = false
      window.clearInterval(id)
      window.clearTimeout(retry)
    }
  }, [observation])
  // Chase set — re-read after each toggle (localStorage is the source of truth
  // so the flag survives restarts and is shared with the App-level alerter).
  const [chased, setChased] = useState<Set<string>>(() => observation ? new Set() : chasingSet())
  const onToggleChase = (call: string) => {
    toggleChasing(call)
    setChased(chasingSet())
  }
  // Wake-me alarms — localStorage is the source of truth (shared with the
  // App-level scheduler); mirror it into state after each edit, like `chased`.
  const [alarms, setAlarms] = useState(() => observation ? {} : alarmMap())
  const onToggleAlarm = (call: string) => {
    toggleAlarm(call)
    setAlarms(alarmMap())
  }
  const onAlarmLead = (call: string, leadMin: number) => {
    setAlarmLead(call, leadMin)
    setAlarms(alarmMap())
  }

  if (!snap) {
    return (
      <div className="prop">
        <StateBlock
          kind="loading"
          title={t('dxped.loading.title')}
          detail={t('dxped.loading.detail')}
        />
      </div>
    )
  }
  const { dxpeditions, source, asOf } = snap
  const prov = provenance(source, asOf)
  const activeCount = dxpeditions.active.length
  // "Work now" means workable NOW — NotOpen slots (no modelled path at this hour)
  // stay off the marquee list so the section never advertises a dead band.
  const workable = dxpeditions.workableNow.filter((c) => c.status !== 'NotOpen')

  return (
    // THE PAGE (the sections' restyle, components/sections.css): the headline is the toolbar; Work now is a pane whose
    // cards flow across the width, the calendar a pane that fills under it (beside it on the widest windows).
    <div className="prop dxped-view section-page dxped-page">
      <section className="panel section-bar">
      <SectionToolbar
        className="section-toolbar"
        title={
        <>
        <h2 className="section-name">{t('features.dxped.label')}</h2>
        <span className="section-hint">
          {activeCount > 0
            ? t('dxped.hero.onAir', {
                count: activeCount,
                announced: dxpeditions.upcoming.length,
              })
            : dxpeditions.upcoming.length > 0
              ? t('dxped.hero.noneOnAir', { announced: dxpeditions.upcoming.length })
              : t('dxped.hero.none')}
        </span>
        <span className={`prop-prov prov-${prov.cls}`} title={t('dxped.prov.title')}>
          {prov.label}
        </span>
        </>
        }
        find={null}
        work={!observation && onPopOut && (
          <button
            type="button"
            className="dxped-popout"
            onClick={onPopOut}
            title={t('dxped.popOut.title')}
          >
            {t('dxped.popOut.label')}
          </button>
        )}
      />
      </section>

      <section className="pane-frame dx-section" aria-label={t('dxped.workNow.aria')}>
        <div className="pane-head">
          <h2 className="pane-title">{t('dxped.workNow.head')}</h2>
        </div>
        <div className="pane-body">
        {workable.length === 0 ? (
          <p className="dx-none">{t('dxped.workNow.none')}</p>
        ) : (
          <div className="dx-cards">
            {workable.map((c: WorkableCard, i) => (
              <div className="dx-card-wrap" key={`${c.call}-${c.band}-${i}`} {...callMenu.on(`${c.call}-${c.band}-${i}`, c.call, { band: c.band })}>
                {callMenu.at(`${c.call}-${c.band}-${i}`)}
                <WorkNowCard
                  card={c}
                  window={windows.get(c.call.toUpperCase())}
                  chasing={!observation && chased.has(c.call.toUpperCase())}
                  onToggleChase={observation ? undefined : onToggleChase}
                  onWork={
                    onWorkSpot
                      ? (card) =>
                          onWorkSpot({
                            call: card.call,
                            band: card.band,
                            mode: dxpedWorkMode(card.modes),
                            freqMhz: null,
                          })
                      : undefined
                  }
                />
                {!observation && onShowOnMap && <button
                  type="button"
                  className="dx-map-link"
                  onClick={() => onShowOnMap(c.call)}
                  title={t('dxped.showOnMap.title')}
                >
                  {t('dxped.showOnMap.label')}
                </button>}
              </div>
            ))}
          </div>
        )}
        </div>
      </section>

      <DxpedCalendar
        entries={dxpeditions.upcoming}
        windows={windows}
        chasing={observation ? undefined : chased}
        onToggleChase={observation ? undefined : onToggleChase}
        alarms={observation ? undefined : alarms}
        onToggleAlarm={observation ? undefined : onToggleAlarm}
        onAlarmLead={observation ? undefined : onAlarmLead}
        openPage={observation?.openPage}
      />
      {dxpeditions.upcoming.length === 0 && (
        <p className="dx-none">{t('dxped.calendar.empty')}</p>
      )}
    </div>
  )
}
