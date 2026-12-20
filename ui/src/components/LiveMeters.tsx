// Live meter widgets — the display-liveliness fix for the needles (2026-08-01).
//
// WHY. The RX level and the CAT S-meter used to reach the UI only through the 300 ms snapshot
// poll, and the backend's level copy rode the CAT-blocking radio loop — so a needle lagged the
// audio by ~0.4–0.8 s and froze outright during a CAT stall ("even the S meter … feels
// accurate, but slow", operator report 2026-07-30). `get_meters` reads a lock-free meter bus
// (see src-tauri `get_meters` / tempo_app::engine::MeterFeed).
//
// ONE SHARED POLL. A single module-level interval, 33 ms while an S-meter is on screen and 100 ms
// otherwise, feeds every subscriber (the
// `subscribeSnapshot` idiom: one interval, many subscribers) — TopBar + a cockpit + Settings
// no longer stack 3-4 concurrent IPC pollers. The interval runs only while at least one
// ACTIVE subscriber is mounted and the document is visible; a widget in a kept-alive [hidden]
// host passes `active={false}` and costs nothing (the kept-alive host rule).
//
// COST CONTROL. Subscribers select ONE value (`rxLevel` or `smeterDb`), so a host re-renders
// only when the value it displays changes: the cockpits' smeterDb-only subscription never
// re-renders on RX-level churn. Level changes below 0.5 dB (under the bar's pixel resolution)
// don't notify at all. Quantized DEDUPE is not smoothing — every rendered value is a real
// reading; identical-looking readings just don't churn React.
//
// HONESTY. Values start at rest ({0, null}) and RETURN to rest if `get_meters` stops
// succeeding for METER_STALE_MS — a needle may never freeze at a reading nobody is measuring.
//
// THE NEEDLES AND BARS READ IT TOO (2026-12-17: an operator found the analog needles slow beside
// other software's). The S-meter and the transmit meters (Po, ALC, SWR, COMP) used to reach every
// needle and bar but the scope's through the 300 ms snapshot, on top of the radio's own read
// interval. `useLiveRadio` lays the bus's readings over the snapshot's radio INSIDE the meter
// component, so a new reading draws that meter and nothing around it. Where the bus is not
// answering (a page with no meter command, a station too old to send the transmit meters, a host
// told `active={false}`) the meter reads the snapshot exactly as before: the bus is a faster road to
// the same readings, never a second opinion. Display only: nothing that acts on a reading (the
// high-SWR cutoff, the no-RF watch) is anywhere near this file.
//
// ⚠️ THIS FILE IS ON THE **MIGRATED** LIST (i18n/hardcoded-strings.test.ts). The only word in
// it is the meter's default name, which comes from the catalog; `dB` is a unit symbol and stays
// in the code, and the reading beside it is a measurement this module formats invariantly.
import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { getMeters } from '../api'
import type { MeterReadout, MeterStats, RadioStatus, SmeterPath, TxMeterReadout } from '../types'
import { LevelMeter, rxLevelDb } from './LevelMeter'
import { t } from '../i18n'

/** The unit symbol on the text readout — a unit, not a word. */
const DB = 'dB'

/** Meter poll cadence (ms): fine for the level bar that stands on every screen. */
const METER_POLL_MS = 100

/** …and while an S-meter is on screen. On a link that has a reader of its own (tempo-audio
 * `smeter_reader`) the S-meter is read every 50 ms: polled at 100 the screen drew every second
 * reading, late. */
const SMETER_POLL_MS = 33

/** How long a failing `get_meters` may show its last reading before the meter falls to rest
 * (ms). Transient IPC hiccups survive; a dead backend reads as silence
 * within ~0.7 s, never as a frozen needle. */
const METER_STALE_MS = 600

/** What the bus holds: the last readout, and whether `get_meters` is answering (`live`). At rest
 *  it is not, and a meter with a snapshot to read reads that instead. */
type BusReading = MeterReadout & { live: boolean }

const REST: BusReading = { rxLevel: 0, smeterDb: null, cwToneHz: null, live: false }

/** True when two transmit-meter readouts are the same readings (exact: each is the radio's own
 *  figure, and they change at most a few times a second). */
function sameTx(a: TxMeterReadout | undefined, b: TxMeterReadout | undefined): boolean {
  if (a === b) return true
  if (!a || !b) return false
  return a.swr === b.swr && a.alc === b.alc && a.alcZone === b.alcZone && a.poW === b.poW && a.poDerived === b.poDerived && a.compDb === b.compDb
}

/** Two windows of the meter stats with the same figures. One is there only while the diagnostic
 *  switch is on, and a new one comes every ten seconds. */
function sameStats(a: MeterStats | undefined, b: MeterStats | undefined): boolean {
  return a === b || JSON.stringify(a) === JSON.stringify(b)
}

/** True when two readouts would RENDER identically (0.5 dB level quantum; exact S-meter;
 * the zero-beat tone to the nearest Hz, which is finer than any rig's tuning step and far
 * finer than the needle can draw; the transmit meters exactly). */
function sameReading(a: BusReading, b: BusReading): boolean {
  return (
    a.live === b.live &&
    Math.round(rxLevelDb(a.rxLevel) * 2) === Math.round(rxLevelDb(b.rxLevel) * 2) &&
    a.smeterDb === b.smeterDb &&
    quantizedTone(a.cwToneHz) === quantizedTone(b.cwToneHz) &&
    sameTx(a.tx, b.tx) &&
    sameStats(a.stats, b.stats)
  )
}

/** The zero-beat tone as it would be RENDERED — whole Hz, or null. */
function quantizedTone(hz: number | null): number | null {
  return hz === null ? null : Math.round(hz)
}

// ---- the shared poller: ONE interval, many subscribers ----

let current: BusReading = REST
let lastOkAt = 0
const subscribers = new Set<() => void>()
/** Those of them that draw the S-meter. */
const smeters = new Set<() => void>()
let timer: number | null = null
let timerMs = 0

function publish(next: BusReading) {
  if (sameReading(current, next)) return
  // The same transmit readings keep the same object, so a meter that selects them re-renders only
  // when one of them moves, never on the RX level's churn.
  if (sameTx(current.tx, next.tx)) next = { ...next, tx: current.tx }
  if (sameStats(current.stats, next.stats)) next = { ...next, stats: current.stats }
  current = next
  subscribers.forEach((notify) => notify())
}

function tick() {
  try {
    getMeters()
      .then((m) => {
        lastOkAt = Date.now()
        publish({ ...m, live: true })
      })
      .catch(() => {
        // The command stopped answering. Bounded staleness: past the window the meters
        // fall to rest — an honest empty meter, never a frozen last reading.
        if (Date.now() - lastOkAt >= METER_STALE_MS) publish(REST)
      })
  } catch {
    /* api unavailable (piecemeal test mocks) — the widgets stay at rest */
  }
}

/** Start/stop the single interval from the current demand: ≥1 subscriber AND a visible
 * document. Called on every subscribe/unsubscribe and visibility flip. */
function reconcilePolling() {
  const wanted = subscribers.size > 0 && document.visibilityState !== 'hidden'
  const ms = smeters.size > 0 ? SMETER_POLL_MS : METER_POLL_MS
  if (timer !== null && (!wanted || ms !== timerMs)) {
    window.clearInterval(timer)
    timer = null
  }
  if (wanted && timer === null) {
    timer = window.setInterval(tick, ms)
    timerMs = ms
  }
  if (!wanted) {
    // Nobody is measuring now: the next meter to mount must not adopt these readings as live.
    current = REST
  }
}
;(globalThis as { __nexusTestResets?: Set<() => void> }).__nexusTestResets?.add(() => {
  current = REST
  lastOkAt = 0
})

if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', reconcilePolling)
}

/** Subscribe to ONE selected meter value. Re-renders the caller only when that value
 * changes; `active=false` (a hidden kept-alive host) unsubscribes entirely and reads
 * at-rest. `smeter`: what it draws is the S-meter, which is polled faster. */
function useMeterValue<T>(select: (m: BusReading) => T, active: boolean, smeter = false): T {
  const [value, setValue] = useState<T>(() => select(active ? current : REST))
  const selectRef = useRef(select)
  selectRef.current = select
  useEffect(() => {
    if (!active) {
      setValue(selectRef.current(REST))
      return
    }
    const notify = () =>
      setValue((prev) => {
        const next = selectRef.current(current)
        return Object.is(prev, next) ? prev : next
      })
    subscribers.add(notify)
    if (smeter) smeters.add(notify)
    reconcilePolling()
    notify() // adopt what the bus already holds (mounted after another subscriber's poll)
    return () => {
      subscribers.delete(notify)
      smeters.delete(notify)
      reconcilePolling()
    }
  }, [active, smeter])
  return value
}

/** The live CAT S-meter reading (dB rel S9; null = "—"), for the cockpit hosts. An
 * smeterDb-only subscription: the host re-renders only when the S-meter value itself
 * changes, never on RX-level churn. */
export function useSmeterDb(active = true): number | null {
  return useMeterValue((m) => m.smeterDb, active, true)
}

/** Whether the meters under it are on screen: false inside a kept-alive cockpit's hidden host
 *  (App), so a hidden meter takes no bus readings and renders for none of them; it reads the
 *  snapshot, which a hidden cockpit already sits out (keepAliveProps). On screen by default. */
export const LiveMetersActive = createContext(true)

/** Whether a feed pane is to hold its rows: not while the kept-alive screen it stands in is hidden (#670;
 *  features/selfFed/feeds). True everywhere else.
 *
 *  ⚠️ THE ROWS GO ONE COMMIT AFTER THE SCREEN. React empties a list before it hides the host around it, and taking
 *  out the row that has the keyboard makes the browser lay the page out there and then: every list just emptied,
 *  still on screen, went back to its top. So this stays true through the commit that hides the host and turns
 *  false before the next paint. A list emptied inside a hidden host keeps its scroll. Back on screen it is true in
 *  the same render, so the rows are there before the host is shown. */
export function useScreenShown(): boolean {
  const shown = useContext(LiveMetersActive)
  const [left, setLeft] = useState(!shown)
  useLayoutEffect(() => setLeft(!shown), [shown])
  return shown || !left
}

/** The snapshot's radio with the bus's newer readings laid over it — the S-meter and the transmit
 *  meters, exactly the fields the bus mirrors — for a meter COMPONENT to call on the radio it was
 *  handed: a new reading then renders that component and nothing around it. Where the bus is not
 *  answering, or carries no transmit meters (an older station, a mock), those fields are the
 *  snapshot's, unchanged. The same object back when nothing is laid over, so a memo keyed on the
 *  radio holds. Display only. */
export function useLiveRadio<R extends RadioStatus | undefined>(radio: R, active = true): R {
  return useOverlay(radio, active, true)
}

/** [`useLiveRadio`] for a meter that draws the transmit meters and NOT the S-meter (the TX meters
 *  panel): only the transmit block is laid over, and only it is subscribed to, so the S-meter moving
 *  while receiving never renders it. `smeterDb` stays the snapshot's. */
export function useLiveTxRadio<R extends RadioStatus | undefined>(radio: R): R {
  return useOverlay(radio, true, false)
}

function useOverlay<R extends RadioStatus | undefined>(radio: R, active: boolean, withSmeter: boolean): R {
  const on = useContext(LiveMetersActive) && active && radio != null
  // undefined = the bus is not answering (or the S-meter is not wanted): read the snapshot.
  const sDb = useMeterValue((m) => (m.live ? m.smeterDb : undefined), on && withSmeter, true)
  const tx = useMeterValue((m) => (m.live ? m.tx : undefined), on)
  return useMemo(() => {
    if (radio == null || (sDb === undefined && tx === undefined)) return radio
    const out: RadioStatus = { ...radio }
    if (sDb !== undefined) out.smeterDb = sDb
    if (tx !== undefined) {
      out.txSwr = tx.swr
      out.txAlc = tx.alc
      out.txAlcZone = tx.alcZone
      out.txPoW = tx.poW
      out.txPoDerived = tx.poDerived
      out.txCompDb = tx.compDb
    }
    return out as R
  }, [radio, sDb, tx])
}

/** The S-meter alone, [`useLiveRadio`]'s way: the bus's reading while it answers, else `snapshotDb`,
 *  the snapshot's. For a meter that draws S and nothing else, so a transmit reading never renders it. */
export function useLiveSmeterDb(snapshotDb: number | null | undefined, active = true): number | null | undefined {
  const sDb = useMeterValue((m) => (m.live ? m.smeterDb : undefined), useContext(LiveMetersActive) && active, true)
  return sDb === undefined ? snapshotDb : sDb
}

/** The measured received CW tone (Hz; null = nothing to tune to), for the CW cockpit's
 * zero-beat indicator. A cwToneHz-only subscription, exactly like [`useSmeterDb`]: the
 * indicator re-renders at the poll cadence and the cockpit around it does not.
 *
 * ⛔ A READING, NOT A CONTROL. Nothing in this path steers the radio, and nothing may. */
export function useCwToneHz(active = true): number | null {
  return useMeterValue((m) => m.cwToneHz, active)
}

/** Drop-in [`LevelMeter`] on the shared live poll. Subscribes to `rxLevel` only, so the
 * live update re-renders THIS tiny component, never the host (TopBar / cockpit /
 * Settings). Pass `active={false}` from a kept-alive hidden host. */
export function LiveLevelMeter({
  label = t('meters.rx.label'),
  variant = 'compact',
  active = true,
}: {
  label?: string
  variant?: 'compact' | 'full'
  active?: boolean
}) {
  const rxLevel = useMeterValue((m) => m.rxLevel, active)
  return <LevelMeter value={rxLevel} label={label} variant={variant} />
}

/** The live "NN dB" text readout beside the Settings RX Level meter — same subscription,
 * same containment reasoning as [`LiveLevelMeter`]. */
export function LiveRxLevelDb({ active = true }: { active?: boolean }) {
  const rxLevel = useMeterValue((m) => m.rxLevel, active)
  return (
    <>
      {Math.round(rxLevelDb(rxLevel))} {DB}
    </>
  )
}

/** Why the S-meter is, or is not, read on a connection of its own. */
function pathWords(path: SmeterPath): string {
  switch (path) {
    case 'on':
      return t('meters.stats.path.on')
    case 'notQuiet':
      return t('meters.stats.path.notQuiet')
    case 'measuring':
      return t('meters.stats.path.measuring')
    case 'tooSlow':
      return t('meters.stats.path.tooSlow')
    case 'slowSerial':
      return t('meters.stats.path.slowSerial')
    case 'virtualPort':
      return t('meters.stats.path.virtualPort')
    case 'otherLink':
      return t('meters.stats.path.otherLink')
    case 'noMeter':
      return t('meters.stats.path.noMeter')
    case 'linkDown':
      return t('meters.stats.path.linkDown')
  }
}

/** THE METER STATS: how often the S-meter really moved over the last ten seconds, what its reads
 *  took and the gaps between them. Under the switch that turns it on (Settings, "Extra detail in the
 *  diagnostic log"); nothing at all while that is off. */
export function SmeterStatsLine() {
  const on = useContext(LiveMetersActive)
  const s = useMeterValue((m) => m.stats, on)
  if (!s) return null
  return (
    <div className="settings-hint" data-testid="smeter-stats">
      {t('meters.stats.line', {
        reads: s.readsPerS.toFixed(1),
        distinct: s.distinctPerS.toFixed(1),
        median: Math.round(s.readMedianMs),
        worst: Math.round(s.readMaxMs),
        gaps: s.gaps,
        longest: Math.round(s.longestGapMs),
      })}{' '}
      {pathWords(s.path)}
    </div>
  )
}
