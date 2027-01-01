// DXpeditions — the expedition screen, read at a glance: who is ON THE AIR now (one row each, in the
// order of the operator's next window, with one-click Work), what is COMING UP (a time line of the
// weeks ahead, one bar per operation), and the selected operation's detail beside them (the answer in
// a sentence, its dates and bearings, the week's best days, today's band-by-hour chart, the chase star
// and the wake-me alarm). "Show on map" hands off to the Conditions map with the call selected.
// "Your Window": the get_dxped_windows sweep (configured engine — P.533 when selected) feeds every
// row's next window, its 24 h strip and the detail's chart, and the ★ chase toggle arms the
// window-open alert (features/dxpedChase).
import { useCallMenu } from './useCallMenu'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { CalendarEntry, DxpedWindow, PropagationSnapshot, SpotRow } from '../types'
import { StateBlock } from './StateBlock'
import { DxpedOnAir } from './dxped/DxpedOnAir'
import { DxpedTimeline } from './dxped/DxpedTimeline'
import { DxpedDetail, type DxpedPick } from './dxped/DxpedDetail'
import { onAirRows, type WorkTarget } from '../features/dxpedBoard'
import { dxpedWorkMode } from './connect/paneFormat'
import { getDxpedWindows, openDxpedPage } from '../api'
import { withErrorToast } from '../toast'
import { useViewportClass, viewportAtLeast } from '../useViewport'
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
  /** The station's spot feed, for the selected operation's recent spots. Omitted where there is none
   *  (the hosted observation page, or a station whose feed is off: `hasSpotFeed`), and the detail then
   *  leaves that part out. */
  spots?: readonly SpotRow[]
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

export function DxpeditionsView({ snap, observation, onWorkSpot, onShowOnMap, onPopOut, spots }: Props) {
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
  // Changed in another window: drawn here too, or the next press on a star drawn off would take it away.
  useEffect(() => {
    if (observation) return
    const onStorage = (e: StorageEvent) => {
      if (!e.key?.startsWith('nexus.dxped.')) return
      setChased(chasingSet())
      setAlarms(alarmMap())
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [observation])

  // The clock the rows count from: a minute is fine for "opens in 3 h 29 m".
  const [nowUnix, setNowUnix] = useState(() => Math.floor(Date.now() / 1000))
  useEffect(() => {
    const id = window.setInterval(() => setNowUnix(Math.floor(Date.now() / 1000)), 60_000)
    return () => window.clearInterval(id)
  }, [])
  const vc = useViewportClass()
  // The operation the detail panel shows: the operator's pick while it is still listed, else the
  // first row on the air, else the first one coming, so the panel is never empty at rest.
  const [picked, setPicked] = useState<string | null>(null)
  const detailRef = useRef<HTMLDivElement>(null)
  const dxpeditions = snap?.dxpeditions
  const rows = useMemo(() => (dxpeditions ? onAirRows(dxpeditions, windows, nowUnix) : []), [dxpeditions, windows, nowUnix])
  const listed = useMemo(() => [...rows.flatMap((r) => (r.entry ? [r.entry] : [])), ...(dxpeditions?.upcoming ?? [])], [rows, dxpeditions])

  if (!snap || !dxpeditions) {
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
  const { source, asOf } = snap
  const prov = provenance(source, asOf)
  const activeCount = dxpeditions.active.length

  const pickOf = (call: string): DxpedPick | null => {
    const key = call.toUpperCase()
    const row = rows.find((r) => r.call.toUpperCase() === key)
    if (row) return { call: row.call, entry: row.entry, row, window: row.window }
    const entry = dxpeditions.upcoming.find((e) => e.call.toUpperCase() === key)
    return entry ? { call: entry.call, entry, row: null, window: windows.get(key) } : null
  }
  const first = rows[0]?.call ?? [...dxpeditions.upcoming].sort((a, b) => a.startUnix - b.startUnix)[0]?.call ?? null
  const pick = (picked && pickOf(picked)) || (first ? pickOf(first) : null)
  const selected = pick ? pick.call.toUpperCase() : null
  const onSelect = (call: string) => {
    setPicked(call)
    // Where the panel stands under the lists (a narrow window), the pick brings it into view.
    if (!viewportAtLeast(vc, 'md')) requestAnimationFrame(() => detailRef.current?.scrollIntoView({ block: 'nearest' }))
  }
  const onWork = onWorkSpot
    ? (w: WorkTarget) => onWorkSpot({ call: w.call, band: w.band, mode: dxpedWorkMode(w.modes), freqMhz: null })
    : undefined
  // The hosted page opens a page through its own adapter, which is handed the announcement itself.
  const openPage = (e: Pick<CalendarEntry, 'call'> & { website?: string | null }) => {
    if (!observation) return void withErrorToast(() => openDxpedPage(e.call, e.website), t('dxped.calendar.openFailed', { call: e.call }))
    const entry = listed.find((x) => x.call.toUpperCase() === e.call.toUpperCase())
    if (entry) observation.openPage(entry)
  }

  return (
    // THE PAGE (the sections' restyle, components/sections.css): the headline is the toolbar; On the air now and
    // Coming up are panes in one column, the selected operation's detail a pane beside them (under them on a
    // narrow window).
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

      <DxpedOnAir
        rows={rows}
        nowUnix={nowUnix}
        selected={selected}
        onSelect={onSelect}
        chasing={observation ? undefined : chased}
        onToggleChase={observation ? undefined : onToggleChase}
        alarms={observation ? undefined : alarms}
        onToggleAlarm={observation ? undefined : onToggleAlarm}
        onWork={onWork}
        menu={callMenu}
      />
      <DxpedTimeline
        entries={listed}
        nowUnix={nowUnix}
        weeks={viewportAtLeast(vc, 'lg') ? 8 : 6}
        selected={selected}
        onSelect={onSelect}
        chasing={observation ? undefined : chased}
      />
      <div className="dxped-detail-slot" ref={detailRef}>
        {/* A panel of its own per operation: a new pick starts at the top, with nothing kept from the last one. */}
        <DxpedDetail
          key={selected ?? ''}
          pick={pick}
          nowUnix={nowUnix}
          chasing={!observation && !!selected && chased.has(selected)}
          onToggleChase={observation ? undefined : onToggleChase}
          alarm={observation || !selected ? undefined : alarms[selected]}
          onToggleAlarm={observation ? undefined : onToggleAlarm}
          onAlarmLead={observation ? undefined : onAlarmLead}
          onWork={onWork}
          onShowOnMap={observation ? undefined : onShowOnMap}
          onOpenPage={openPage}
          spots={spots}
        />
      </div>
    </div>
  )
}
