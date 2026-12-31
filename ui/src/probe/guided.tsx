// FT'S GUIDED BOARD IN A REAL BROWSER, for `scripts/browser-probe --desktop guided` (ui/probe/guided-probe.mjs drives
// it). jsdom lays nothing out, so only here can it be seen whether the contact card and Calling you hold their height
// through every state, whether a Call button is reachable and really takes the click, and whether Stop TX stays whole
// and topmost, at the comfort floor, at 1920×1080 and at a phone-sized window.
//
// The page draws FT's REAL board frame (features/boards/BoardFrame) with the REAL Guided factory board
// (features/widgets/ft/ftBoards `FT_GUIDED_BOARD`) drawn as the FT screen draws its widgets (`renderFtWidget`), FT's
// REAL strip (components/OperateQsoStrip, Stop TX in its first line) and FT's REAL dock (components/FtDock over the
// cockpit's Tx machine, with the six rows behind one key as on Guided). The widgets read FT's self-fed slices, which the
// page publishes for each named state (`window.__guided.set(name)`); every handler the FT frame hands its widgets is
// counted, never sent (`window.__guided.counts`). `window.__guided.drop(calls)` takes stations off the band in the state
// shown, so a row leaves a list under a real pointer.
import '../styles.css'
import { setLayout } from '../features/layout'
import '../cockpit-panes.css'
import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { useViewport } from '../useViewport'
import { FtTuckedControls, OperateQsoStrip } from '../components/OperateQsoStrip'
import { FtDock, dockHasMeters } from '../components/FtDock'
import { useFtTxMachine } from '../components/useFtTxMachine'
import { TxMetersCell } from '../components/TxMeters'
import type { AppSnapshot, DecodeRow, QsoStatus, RadioStatus, Station } from '../types'
import { BoardFrame, useFrameInfo } from '../features/boards/BoardFrame'
import { WIDGET_CATALOG } from '../features/widgets/registry'
import { FT_GUIDED_BOARD, ftTabLabel, renderFtWidget } from '../features/widgets/ft/ftBoards'
import { FtFrameProvider, type FtFrameActions } from '../features/widgets/ft/ftFrame'
import { publishFtHeardYou, publishFtSlices, type FtSlices } from '../features/selfFed/ft'
import settings from '../components/__fixtures__/defaultSettings.json'

const params = new URLSearchParams(location.search)
const theme = params.get('theme') === 'light' ? 'light' : 'dark'
document.documentElement.setAttribute('data-theme', theme)
localStorage.clear()
sessionStorage.clear()
setLayout('full')
localStorage.removeItem('nexus-layout')

// The backend: settings answer; everything else is refused, as the other desktop probes refuse it.
const refused = new Set<string>()
window.__TAURI_INTERNALS__ = {
  invoke: <T,>(cmd: string): Promise<T> => {
    if (cmd === 'get_settings') return Promise.resolve(settings as T)
    refused.add(cmd)
    return Promise.reject(new Error(`${cmd} is not answered in the guided probe`))
  },
}

const noop = () => {}
const counts = { call: 0, resend: 0, clear: 0, stopTx: 0, atu: 0, hold: 0, sandp: 0, free: 0 }
const last: { call: unknown[] | null } = { call: null }

const radio = {
  dialMhz: 14.074, band: '20m', catOk: true, sideband: 'USB', transmitting: false, txEnabled: true, tuning: false, txAllowed: true,
  atu: true, holdTxFreq: false, txBusyReason: null, rigKeyed: false, txEven: true, txCycleAuto: true, slot: 100,
} as unknown as RadioStatus

const st = (call: string, country: string, snr: number, o: Partial<Station> = {}): Station =>
  ({ call, grid: 'JO62', snr, lastHeardSlot: 100, heardCount: 3, presence: 'active', worked: false, country, calling: null, cqDir: null, freqHz: 1200 + snr * 10, ...o }) as Station
/** The band as the mockups have it: free stations, busy ones, one worked on this band, DL1XYZ (the contact). */
const BAND: Station[] = [
  st('ZS6XYZ', 'South Africa', -17), st('JA1XYZ', 'Japan', -12), st('VK2XYZ', 'Australia', -19, { cqDir: 'DX' }), st('K7TST', 'United States', -3, { cqDir: 'POTA' }),
  st('EA3XYZ', 'Spain', -10, { calling: 'G4ABC', lastKind: 'signoff' }), st('PY2XYZ', 'Brazil', -14), st('VE3XYZ', 'Canada', -5), st('F5XYZ', 'France', -11, { workedBand: true, worked: true }),
  st('I2XYZ', 'Italy', -8), st('SM5XYZ', 'Sweden', -16),
  st('9A1XYZ', 'Croatia', -9, { calling: 'K1ABC', lastKind: 'report' }), st('ZL1XYZ', 'New Zealand', -21, { calling: 'W7TST', lastKind: 'call' }), st('HB9XYZ', 'Switzerland', -13, { cqDir: 'EU' }),
  st('UN7XYZ', 'Kazakhstan', -18, { calling: 'DL2ABC' }), st('OE1XYZ', 'Austria', -7, { lastHeardSlot: 92 }), st('CT1XYZ', 'Portugal', -15, { calling: 'N4TST', lastKind: 'roger' }),
  st('DL1XYZ', 'Germany', -12),
]
const CALLERS = [st('K1ABC', 'United States', -11, { calling: 'KD9TAW' }), st('K2ABC', 'United States', -6, { calling: 'KD9TAW' }), st('K3ABC', 'United States', -2, { calling: 'KD9TAW' })]
const NEEDS = new Map([['ZS6XYZ', 'NewEntity'], ['JA1XYZ', 'NewBand'], ['VK2XYZ', 'NewBand'], ['K7TST', 'NewState'], ['9A1XYZ', 'NewEntity'], ['ZL1XYZ', 'NewBand']] as const)

const contact = (state: string, o: Partial<QsoStatus> = {}): QsoStatus => ({ state, dxcall: 'DL1XYZ', dxgrid: 'JO62', rxReport: -12, running: true, cqRunning: false, txCount: 0, txNow: 'DL1XYZ KD9TAW EN52', ...o })
/** Every state the card and Calling you must hold their height through: [contact, callers, TX on]. */
const STATES: Record<string, [QsoStatus | null, number, boolean]> = {
  empty: [null, 0, true],
  idle: [null, 0, true],
  cq: [{ state: 'CallingCq', dxcall: null, rxReport: null, running: true, cqRunning: true, txCount: 3 }, 0, true],
  step1: [contact('AwaitReport', { txCount: 3 }), 0, true],
  step2: [contact('AwaitRr73', { txCount: 0 }), 0, true],
  step3: [contact('AwaitRr73', { txCount: 2 }), 0, true],
  step4: [contact('Done', { txCount: 0, txNow: 'DL1XYZ KD9TAW 73' }), 0, true],
  step5: [contact('Done', { txCount: 1, txNow: null }), 0, true],
  answering: [contact('AwaitRoger', { txCount: 1 }), 0, true],
  confirming: [contact('Confirming', { txCount: 1 }), 0, true],
  watchdog: [contact('AwaitReport', { txCount: 20, watchdogStopped: true }), 0, false],
  stalled: [contact('AwaitRr73', { txCount: 8, stalled: true }), 0, true],
  txoff: [contact('AwaitReport', { txCount: 2 }), 0, false],
  calling1: [null, 1, true],
  calling3: [contact('AwaitReport', { txCount: 1 }), 3, true],
  everything: [contact('AwaitRr73', { txCount: 8, stalled: true }), 3, true],
  onair: [contact('AwaitReport', { txCount: 1 }), 0, true],
}
/** The states drawn with the station on the air (the TX meters show only then, on the Guided board). */
const ON_AIR = new Set(['onair'])

/** Stations taken off the band (`window.__guided.drop`): a station leaving a list, for the rows-moving check. */
let dropped: string[] = []

function slicesFor(name: string): FtSlices {
  const [qso, callers, txOn] = STATES[name] ?? STATES.idle
  const stations = name === 'empty' ? [] : [...BAND.filter((s) => (qso?.dxcall || s.call !== 'DL1XYZ') && !dropped.includes(s.call)), ...CALLERS.slice(0, callers)]
  const r = { ...radio, txEnabled: txOn, transmitting: ON_AIR.has(name) } as RadioStatus
  const decodes: DecodeRow[] = []
  return {
    decodes: { decodes, slot: 100, rxOffsetHz: 1500, band: '20m', tier: 'FT8', periodSecs: 15, clockOffsetMs: 0, harqRescues: 0, clearTick: 0, rxFreqClearTick: 0, myGrid: 'EN52', myCall: 'KD9TAW' },
    roster: { stations, slot: 100, band: '20m', tier: 'FT8', myGrid: 'EN52', myCall: 'KD9TAW', workingCall: qso?.dxcall ?? null },
    qso,
    radio: r,
    needs: { needByCall: new Map(NEEDS) as never, needAlertsByCall: new Map() },
    waterfall: { tier: 'FT8', markerWidthHz: null, theme },
    log: { logTick: 1, fieldDay: null, fdActive: false },
    line: { bandPlan: [], wheelSensitivity: 1 },
  }
}

let setName: (n: string) => void = noop
let shown = ''
const probe = {
  ready: '',
  counts,
  last,
  refused: () => [...refused],
  set: (name: string) => {
    if (name === shown && dropped.length === 0) return
    dropped = []
    probe.ready = ''
    publishFtSlices(slicesFor(name))
    setName(name)
    if (name === shown) requestAnimationFrame(() => requestAnimationFrame(() => (probe.ready = name)))
  },
  /** Take these stations off the band in the state shown (a station leaving Workable); `set` puts them back. */
  drop: (calls: string[]) => {
    dropped = [...calls]
    publishFtSlices(slicesFor(shown))
  },
}
;(window as unknown as { __guided: typeof probe }).__guided = probe

/** FT's strip as the cockpit draws it in a frame. */
function FtStrip({ r, qso }: { r: RadioStatus; qso: QsoStatus | null }) {
  const { tier } = useFrameInfo()
  return (
    <OperateQsoStrip qso={qso} radio={r} onSetMode={noop} onCallCq={noop} onResend={noop} onFreetext={noop} onSetTxEnabled={noop} onSetTune={noop} onAtuTune={noop}
      onHaltTx={() => counts.stopTx++} onSetHoldTxFreq={noop} alarms={[]} telemetry={<TxMetersCell radio={r} onAirOnly />} metersInDock={dockHasMeters(tier)} guided />
  )
}

/** FT's REAL dock over the cockpit's Tx machine, the six rows behind one key as on the Guided board, with the strip's
 *  Hold Tx, S&P and free text behind the same key (each press counted). */
function GuidedDock({ r, qso }: { r: RadioStatus; qso: QsoStatus | null }) {
  const snap = { mycall: 'KD9TAW', mygrid: 'EN52', stations: [], qso, radio: r } as unknown as AppSnapshot
  const tx = useFtTxMachine({ snap, tier: 'FT8' as never, preferRrr: false, dxClearTick: 0, onOverrideTx: noop })
  const [free, setFree] = useState('')
  const tucked = (
    <FtTuckedControls qso={qso} radio={r} onSetMode={() => counts.sandp++} onSetHoldTxFreq={() => counts.hold++} onFreetext={() => counts.free++} free={free} onFree={setFree} />
  )
  return <FtDock tx={tx} qso={qso} qsoMacros={[]} meters={<TxMetersCell radio={r} onAirOnly />} onLog={noop} rowsBehindKey tucked={tucked} />
}

const actions: FtFrameActions = {
  onCall: (...a) => {
    counts.call++
    last.call = a
  },
  onResend: () => counts.resend++,
  onClearContact: () => counts.clear++,
  onSelectStation: noop,
  guided: true,
  onAtuTune: () => counts.atu++,
  onAtuBypass: noop,
}

function Probe() {
  useViewport(1)
  const [name, set] = useState(params.get('state') ?? 'idle')
  setName = set
  shown = name
  const s = slicesFor(name)
  useEffect(() => {
    let a = 0
    let c = 0
    a = requestAnimationFrame(() => {
      c = requestAnimationFrame(() => {
        probe.ready = name
      })
    })
    return () => {
      cancelAnimationFrame(a)
      cancelAnimationFrame(c)
    }
  }, [name])
  return (
    <div className="app" style={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
      <FtFrameProvider actions={actions}>
        <BoardFrame frame="ft" board={{ ...FT_GUIDED_BOARD, name: 'Guided' }} factory catalog={WIDGET_CATALOG} renderWidget={renderFtWidget} tabLabel={ftTabLabel} headDivider
          strip={<FtStrip r={s.radio} qso={s.qso} />} dock={<GuidedDock r={s.radio} qso={s.qso} />} />
      </FtFrameProvider>
    </div>
  )
}

// The stores before the first render, so the first frame is the state asked for; every later state is published by
// `set` before the page draws it.
publishFtSlices(slicesFor(params.get('state') ?? 'idle'))
publishFtHeardYou(['ZS6XYZ', 'JA1XYZ', 'K7TST', 'PY2XYZ', 'VE3XYZ'])
createRoot(document.getElementById('root')!).render(<Probe />)
