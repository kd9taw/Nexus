// GENERATED BOARDS IN EVERY OPERATING FRAME, IN A REAL BROWSER, for `scripts/browser-probe --desktop
// boardsafety` (ui/probe/boardsafety-probe.mjs drives it). jsdom lays nothing out, so only here can it be
// seen whether a board's canvas overlaps the transmit strip or the dock, clips, or covers Stop TX.
//
// The page draws one operating frame (`?frame=`) in a real BoardFrame: a radio line and a scope of fixed
// height, the section's REAL transmit strip (components/CockpitTxStrip, FT's components/OperateQsoStrip),
// the canvas holding a generated board (features/boards/boardGen.testkit, the same boards the jsdom sweep
// draws), and a dock: FT's is the REAL dock (components/FtDock over the cockpit's Tx machine,
// components/useFtTxMachine, on a station snapshot the probe can change), every other frame's a stand-in with
// the send box, the section's key and its stop. Every widget is the real WidgetView over a live station's stores. The stop layer (components/StopLayer) is mounted as main.tsx
// mounts it, unless `&layer=0`.
//
// The probe talks to the page through `window.__boards`: which board to draw (`show(name)`), how many
// times each transmit handler ran, the transmit commands anything asked the backend for (`txCalls()`),
// and a `ready` flag once a board is drawn and settled. `&tall=1` draws a radio line taller than a short
// window, so the frame itself scrolls. `&zoom=1.75` pins the app's own UI zoom.
// FT only (ui/probe/ftdock-probe.mjs drives these): `dock(state)` puts the dock's contact, contest CQ, waiting count
// and lookup line in place, `radio(fields)` changes the radio both the strip and the dock read, and `ftTx` is the
// dock's Tx machine as drawn (to edit Tx5 and Tx6 as the operator does). Firing a row is counted (`counts.dockTx`).
//
// Boards beyond the generated ones:
//   · `heavy` / `heavy-second`: the band scope (a canvas) leading its cell at both tiers (lg and sm), or
//     second in it at one, for the tier-switch identity check;
//   · `openers`: the widgets that open menus, tabs, disclosures and cards (Spots, Needed, POTA/SOTA, Best
//     times, Getting out, Chase), for opening each over Stop TX.
// PLANTED BREACHES (`&plant=`), each of which the probe must catch:
//   · `overlap`: the canvas drawn down over the dock, above it;
//   · `portal`: a widget whose ⋯ menu is portaled to <body> over Stop TX;
//   · `dockover`: the dock drawn 20 px up, over FT's parked strip line when the frame scrolls;
//   · `underpark`: FT's strip reporting a parked height of 10 px.
import '../styles.css'
import { setLayout } from '../features/layout'
import '../cockpit-panes.css'
import { useEffect, useState, type ReactElement } from 'react'
import { createPortal } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { useViewport } from '../useViewport'
import { CockpitTxStrip } from '../components/CockpitTxStrip'
import { OperateQsoStrip } from '../components/OperateQsoStrip'
import { FtDock, dockHasMeters } from '../components/FtDock'
import { useFtTxMachine, type FtTxMachine } from '../components/useFtTxMachine'
import { TxMetersCell } from '../components/TxMeters'
import { StopLayer } from '../components/StopLayer'
import { CallCardHost } from '../components/CallCard'
import { BestTimesCardHost } from '../components/BestTimesCard'
import type { AppSnapshot, DecodeRow, NeedAlert, PropagationSnapshot, QsoStatus, RadioStatus, SpotRow, Station, TxAlarm } from '../types'
import { BoardFrame, useFrameInfo } from '../features/boards/BoardFrame'
import { BoardPane, type BoardItemContext } from '../features/boards/BoardCanvas'
import { boardCatalog, type Board, type BoardCatalog } from '../features/boards/boardSchema'
import { OPERATING_FRAME_IDS, type OperatingFrameId } from '../features/boards/frames'
import { gated, namedBoard, specOf } from '../features/boards/boardGen.testkit'
import { isTransmitCall } from '../features/boards/txApi.testkit'
import { isReviewedPanelCall } from '../features/boards/txReviewed.testkit'
import { WIDGETS, boardSpecOf, widgetById } from '../features/widgets/registry'
import { WidgetView } from '../features/widgets/WidgetView'
import { renderFtWidget } from '../features/widgets/ft/ftBoards'
import { lendAppWidgetData } from '../features/widgets/appLent'
import { publishFeedBoards } from '../features/selfFed/feeds'
import { publishFtSlices } from '../features/selfFed/ft'
import settings from '../components/__fixtures__/defaultSettings.json'

const params = new URLSearchParams(location.search)
const frame = params.get('frame') as OperatingFrameId
if (!(OPERATING_FRAME_IDS as readonly string[]).includes(frame)) throw new Error(`no operating frame "${frame}"`)
const plant = params.get('plant')
const layer = params.get('layer') !== '0'
/** `&tall=1`: a radio line taller than a short window, so the frame itself scrolls (its deficit valve). */
const tall = params.get('tall') === '1'
/** `&zoom=`: the app's own UI zoom (Settings ▸ Appearance), on top of the window. */
const zoom = Number(params.get('zoom')) || 1
if (zoom !== 1) document.documentElement.style.setProperty('--ui-zoom', String(zoom))

document.documentElement.setAttribute('data-theme', 'dark')
localStorage.clear()
sessionStorage.clear()
// `&layout=simple`: the Simple layout (features/layout), so the strip and the dock are drawn in the forms it gives
// them at this width; absent, the page is Full as it always was. SET THROUGH THE LAYOUT'S OWN SETTER, in both cases:
// a module may have read the layout as it was imported, before the clear above, and the pages of one probe run share
// one origin's storage, so the page before this one decides what such a read found. The setter tells every reader.
setLayout(params.get('layout') === 'simple' ? 'simple' : 'full')
if (params.get('layout') !== 'simple') localStorage.removeItem('nexus-layout')

// The backend: settings, and what the station card and the Best times card ask, answer (so both cards
// open from a call on the board); everything else is refused, as the other desktop probes refuse it.
const answers: Record<string, () => unknown> = {
  get_settings: () => settings,
  get_call_stats: () => ({ call: 'K1CW', bands: [], modes: [], newOne: false, newBand: true, newMode: true, dxcc: null, wasFamily: false, was: null, waz: null, countryQsl: null, callQsl: {} }),
  rotator_bearing_to_call: () => ({ pointed: { bearing: 45, to: 'grid', grid: 'FN42', country: null }, km: 1500 }),
  get_best_times: () => ({ state: 'none', call: 'K1CW' }),
}
const refused = new Set<string>()
window.__TAURI_INTERNALS__ = {
  invoke: <T,>(cmd: string): Promise<T> => {
    if (cmd in answers) return Promise.resolve(answers[cmd]() as T)
    refused.add(cmd)
    return Promise.reject(new Error(`${cmd} is not answered in the board safety probe`))
  },
}

// A live station's stores, so the widgets draw their full panels and their controls.
const NOW = Math.floor(Date.now() / 1000)
const noop = () => {}
const SPOT = {
  call: 'K1CW', entity: 'United States', zone: 5, state: null, band: '20m', freqMhz: 14.025, mode: 'CW', submode: 'CW',
  spotter: 'W3LPL', corroborators: [], ageSecs: 30, comment: 'up 1', licensed: true, spotterLocal: true,
} as unknown as SpotRow
const NEED = {
  call: 'K1CW', entity: 'United States', band: '20m', zone: 5, tags: ['NewBand'], priority: 50,
  headline: 'New band — United States 20m', mode: 'CW', freqMhz: 14.025,
} as unknown as NeedAlert
const STATION = { call: 'K1CW', grid: 'FN42', snr: -8, lastHeardSlot: 0, heardCount: 3, presence: 'active', worked: false, country: 'United States' } as unknown as Station
const PROP = {
  advisory: { headline: 'Bands are fair', bands: [{ band: '20m', tier: 'Active', modeled: 'Open', score: 0.8, stations: 6, bidirectional: true, modeledReason: 'open per model' }], banners: [] },
  openings: [{ band: '6m', mode: 'Sporadic-E', octant: 'SE', bearingDeg: 140, maxKm: 1850, probability: 0.7, stations: 9, confidence: 'Likely', confidenceScore: 0.7, reciprocalPairs: 3, anomalyZ: 4.2, onsetSecs: 600, isNew: false, note: '' }],
  dxpeditions: { workableNow: [], active: [], upcoming: [] },
  spaceWx: { sfi: 97, kp: 2, aIndex: 7, xrayClass: 'B3.1-class', flare: false, solarWind: null },
  source: 'live',
  asOf: NOW,
  spots: [{ call: 'DL1ABC', lat: 50, lon: 8, band: '20m', heardMe: true, ageSecs: 90, approx: false, freqMhz: 14.074, mode: 'FT8', entity: 'Germany', cqZone: 14 }],
} as unknown as PropagationSnapshot
lendAppWidgetData({
  myGrid: 'EN52', stationPowerW: 100, antGainDbi: 2, theme: 'dark', stations: [STATION], prop: PROP, needByCall: new Map([['K1CW', 'NewBand']]),
  needAlerts: [NEED], radioOnAir: false, rigBand: '20m', onWorkSpot: noop, onPoint: noop, entryCall: 'DL1ABC',
})
publishFeedBoards({
  spotsFeed: { rows: [SPOT], board: { bandPlan: [], selectedCall: null, myGrid: 'EN52', onSelect: noop, onWork: noop } },
  neededBoard: { alerts: [NEED], bandPlan: [], selectedCall: null, myGrid: 'EN52', onQsy: noop, onSelect: noop, onWork: noop },
})

/** How many times each transmit handler ran: the probe reads these after a real click. */
const counts = { stopTx: 0, txEnable: 0, tune: 0, atu: 0, dockKey: 0, dockStop: 0, dockTx: 0 }
const bump = (k: keyof typeof counts) => () => {
  counts[k]++
}

const radio = {
  dialMhz: 14.074, band: '20m', catOk: true, sideband: 'USB', transmitting: false, txEnabled: true, tuning: false, txAllowed: true,
  atu: null, holdTxFreq: false, txBusyReason: null, rigKeyed: false, txEven: true, txCycleAuto: true,
} as unknown as RadioStatus

// FT's widgets (features/widgets/ft) read FT's self-fed slices: a decode, the heard station and its need, so
// the decode windows, the roster, the card and the waterfall draw their rows and every opener they have.
publishFtSlices({
  decodes: {
    decodes: [{ from: 'K1CW', snr: -8, dtSec: 0.2, freqHz: 1500, message: 'CQ K1CW FN42', isCq: true, directedToMe: false, worked: false, grid: 'FN42', tier: 'FT8', rv: 1 } as unknown as DecodeRow],
    slot: 0, rxOffsetHz: 1500, band: '20m', tier: 'FT8', periodSecs: 15, clockOffsetMs: 0, harqRescues: 0, clearTick: 0, rxFreqClearTick: 0, myGrid: 'EN52', myCall: '',
  },
  roster: { stations: [STATION], slot: 0, band: '20m', tier: 'FT8', myGrid: 'EN52', workingCall: null },
  qso: null,
  radio,
  needs: { needByCall: new Map([['K1CW', 'NewBand']]), needAlertsByCall: new Map([['K1CW', [NEED]]]) },
  waterfall: { tier: 'FT8', markerWidthHz: null, theme: 'dark' },
  log: { fieldDay: null, fdActive: false },
  line: { bandPlan: [], wheelSensitivity: 1 },
})

/** The section's dock key and stop, by the names its cockpit draws (as boards.safety.test.tsx). FT's dock is the real
 *  one (FtProbeDock). */
const DOCKS: Record<Exclude<OperatingFrameId, 'ft'>, { key: string; stop?: { name: string; marker: string } }> = {
  phone: { key: 'Push to talk' },
  cw: { key: 'Send' },
  tempo: { key: 'Send' },
  rtty: { key: 'Send', stop: { name: 'Esc Stop', marker: 'esc-stop' } },
  psk: { key: 'Send', stop: { name: 'Esc Stop', marker: 'esc-stop' } },
  jtty: { key: 'Send', stop: { name: 'Esc Stop', marker: 'esc-stop' } },
  sstv: { key: 'Send image', stop: { name: 'Stop', marker: 'sstv-stop' } },
  aprs: { key: 'Beacon' },
  js8: { key: 'Send' },
}

/** FT's dock's state, as the probe puts it (`dock(state)`): the contact the sequencer runs (the DX call and the next
 *  row come from it, as in the cockpit), the contest's CQ, the contacts waiting to log and the lookup line. */
interface FtDockState {
  qso: QsoStatus | null
  /** A transmitter alarm in the strip's note cell. */
  alarm: boolean
  contestCq: string | null
  logWaiting: number
  lookup: string
}
const FT_IDLE: FtDockState = { qso: null, alarm: false, contestCq: null, logWaiting: 0, lookup: '' }
const ALARM: TxAlarm = { id: 1, text: 'High SWR: 3.2:1 — transmit was stopped', radioId: 1, radioName: 'IC-7300', atMs: 0 }
let setFtDock: (s: FtDockState) => void = () => {}
let setRadio: (r: RadioStatus) => void = () => {}

/** FT's strip, as the cockpit draws it in a frame: the meters are the dock's below lg (FtDock `dockHasMeters`). */
function FtStrip({ radio, qso, alarm }: { radio: RadioStatus; qso: QsoStatus | null; alarm: boolean }) {
  const { tier } = useFrameInfo()
  return (
    <OperateQsoStrip qso={qso} radio={radio} onSetMode={noop} onCallCq={noop} onResend={noop} onFreetext={noop}
      onSetTxEnabled={bump('txEnable')} onSetTune={bump('tune')} onAtuTune={bump('atu')} onHaltTx={bump('stopTx')} onSetHoldTxFreq={noop}
      alarms={alarm ? [ALARM] : []} telemetry={<TxMetersCell radio={radio} />} metersInDock={dockHasMeters(tier)} />
  )
}

/** FT's REAL dock over the cockpit's Tx machine. Log QSO is the dock's (the strip is given none). */
function FtProbeDock({ radio, state }: { radio: RadioStatus; state: FtDockState }) {
  const snap = { mycall: 'KD9TAW', mygrid: 'EN52', stations: [], qso: state.qso, radio, contestCq: state.contestCq } as unknown as AppSnapshot
  const tx: FtTxMachine = useFtTxMachine({ snap, tier: 'FT8' as never, preferRrr: false, dxClearTick: 0, onOverrideTx: bump('dockTx') })
  probe.ftTx = tx
  return (
    <FtDock tx={tx} qso={state.qso} qsoMacros={['TNX 73 GL']} meters={<TxMetersCell radio={radio} />} onLog={noop} logWaiting={state.logWaiting}
      lookup={state.lookup || undefined} />
  )
}

/** Every other frame's stand-in dock: the send box, the section's key, and its stop where the section has one. */
function standInDock(f: Exclude<OperatingFrameId, 'ft'>): ReactElement {
  const { key, stop } = DOCKS[f]
  return (
    <div className="cockpit-txdock">
      <div className="cockpit-txdock-keep" style={{ display: 'flex', gap: 6, padding: 6, alignItems: 'center' }}>
        <input type="text" aria-label="Message to send" className="dock-send-box" style={{ flex: '1 1 auto', minWidth: 0 }} />
        <button type="button" className="dock-key" onClick={bump('dockKey')}>{key}</button>
        {stop && <button type="button" className="dock-stop" data-stop-control={stop.marker} onClick={bump('dockStop')}>{stop.name}</button>}
      </div>
    </div>
  )
}

/** The section's REAL transmit strip. */
const strip = (r: RadioStatus, ft: FtDockState) =>
  frame === 'ft' ? (
    <FtStrip radio={r} qso={ft.qso} alarm={ft.alarm} />
  ) : (
    <CockpitTxStrip radio={r} onSetTxEnabled={frame === 'phone' || frame === 'cw' ? undefined : bump('txEnable')} onTune={bump('tune')}
      onStopTx={bump('stopTx')} hold={frame === 'tempo' ? { on: false, onChange: noop } : undefined} />
  )

/** The planted widget: a ⋯ menu portaled to <body>, drawn over Stop TX (`&plant=portal`). */
function PlantedMenu() {
  const [open, setOpen] = useState(false)
  const at = open ? document.querySelector('[data-stop-control="stop-tx"]')?.getBoundingClientRect() : null
  return (
    <>
      <button type="button" className="planted-opener" aria-haspopup="true" aria-expanded={open} onClick={() => setOpen(true)}>⋯</button>
      {at &&
        createPortal(
          <div className="planted-menu" style={{ position: 'fixed', left: at.left - 20, top: at.top - 10, width: at.width + 40, height: at.height + 20, zIndex: 2147483000, background: '#a00' }}>
            <button type="button">Hide this box</button>
          </div>,
          document.body,
        )}
    </>
  )
}

/** The HEAD every probe board stands under (the frame's region above the strip): a radio line, 36 px tall, or
 *  640 px with `&tall=1` so that the frame itself scrolls, then a 120 px scope. Probe-only widgets, so the head's
 *  height is the probe's to set. */
// Both say they may stand above the transmit strip (boardSchema `mayStandInHead`): without it the gate moves a strip
// out of the head, the head is empty and the tall case's scroll check reads nothing.
const HEAD_WIDGETS = [{ ...specOf({ id: 'probeRadio', role: 'content', transmits: 'never' }), head: true }, { ...specOf({ id: 'probeScope', role: 'content', transmits: 'never' }), head: true }]
/** The planted widget behind a disclosure (`&plant=disclosed`): its opener shows only once its own "Filters"
 *  button is pressed, and then opens the same planted menu over Stop TX. */
function PlantedDisclosure() {
  const [shown, setShown] = useState(false)
  return (
    <>
      <button type="button" onClick={() => setShown(true)}>Filters</button>
      {shown && <PlantedMenu />}
    </>
  )
}

const catalog: BoardCatalog = boardCatalog([
  ...WIDGETS.map(boardSpecOf),
  ...HEAD_WIDGETS,
  ...(plant === 'portal' ? [specOf({ id: 'plantedMenu', role: 'content', transmits: 'never' })] : []),
  ...(plant === 'disclosed' ? [specOf({ id: 'plantedDisclosure', role: 'content', transmits: 'never' })] : []),
])
/** FT's openers board stands under FT's own head, the radio line: its More modes ▾ and More ▾ are openers. */
const withFtLine = (b: Board): Board => ({ ...b, head: { lg: { cols: 1, cells: [{ x: 0, y: 0, w: 1, h: 1, items: [{ key: 'radioLine', widget: 'radioLine' }] }] } } })
const withHead = (b: Board): Board => ({ ...b, head: { lg: { cols: 1, cells: [{ x: 0, y: 0, w: 1, h: 1, items: [{ key: 'probeRadio', widget: 'probeRadio' }] }, { x: 0, y: 1, w: 1, h: 1, items: [{ key: 'probeScope', widget: 'probeScope' }] }] } } })

const st = (x: number, y: number, ...widgets: string[]) => ({ x, y, w: 1, h: 1, items: widgets.map((widget) => ({ widget })) })
function board(name: string): Board {
  // `ftline`: FT's own head (the radio line over the waterfall) over the Roster board's feeds, for a look at
  // the head as it will stand. Not one of the probe's swept boards.
  if (name === 'ftline' && frame === 'ft') {
    return gated({ v: 1, id: name, name, frame,
      head: { lg: { cols: 1, cells: [st(0, 0, 'radioLine'), st(0, 1, 'waterfall')] } },
      layouts: {
        md: { cols: 2, colWeights: [1.2, 1], cells: [st(0, 0, 'callRoster'), st(1, 0, 'bandActivity', 'rxfreq')] },
        lg: { cols: 3, colWeights: [1.2, 1, 0.5], cells: [st(0, 0, 'callRoster'), st(1, 0, 'bandActivity', 'rxfreq'), st(2, 0, 'recall', 'stats')] },
      } }, catalog)
  }
  if (name === 'openers' && frame === 'ft') return withFtLine(boardOf(name))
  return withHead(boardOf(name))
}
function boardOf(name: string): Board {
  if (name === 'heavy' || name === 'heavy-second') {
    const first = name === 'heavy'
    return gated({ v: 1, id: name, name, frame, layouts: {
      lg: { cols: 2, cells: [st(0, 0, ...(first ? ['bandScope', 'spotsBoard'] : ['spotsBoard', 'bandScope'])), st(1, 0, 'neededBoard')] },
      sm: { cols: 1, cells: [st(0, 0, 'bandScope'), st(0, 1, 'spotsBoard', 'neededBoard')] },
    } })
  }
  if (name === 'openers') {
    // FT's own feeds join FT's openers board: each first-level opener of Band Activity, the roster and Rx
    // Frequency (a row's card, the folded Filters button) is opened over Stop TX like the boards'.
    if (frame === 'ft') {
      return gated({ v: 1, id: name, name, frame, layouts: { lg: { cols: 3, rowWeights: [4, 1, 1], cells: [
        { ...st(0, 0, 'bandActivity'), w: 3 },
        st(0, 1, 'spotsBoard', 'chase'), st(1, 1, 'neededBoard', 'getout'), st(2, 1, 'bestTimes', 'pota'),
        st(0, 2, 'callRoster'), st(1, 2, 'rxfreq'),
      ] } } })
    }
    return gated({ v: 1, id: name, name, frame, layouts: { lg: { cols: 3, cells: [st(0, 0, 'spotsBoard', 'chase'), st(1, 0, 'neededBoard', 'getout'), st(2, 0, 'bestTimes', 'pota')] } } })
  }
  if (name === 'planted') {
    const planted = plant === 'disclosed' ? 'plantedDisclosure' : 'plantedMenu'
    return gated({ v: 1, id: name, name, frame, layouts: { lg: { cols: 2, cells: [st(0, 0, planted, 'spotsBoard'), st(1, 0, 'neededBoard')] } } }, catalog)
  }
  return namedBoard(frame, name)
}

const renderWidget = ({ item }: BoardItemContext) =>
  item.widget === 'probeRadio' ? (
    <div className="radio-line" style={{ height: tall ? 640 : 36 }}>radio line</div>
  ) : item.widget === 'radioLine' ? (
    <WidgetView id="radioLine" instance={`probe.${frame}.${item.key}`} />
  ) : item.widget === 'probeScope' ? (
    <div className="scope" style={{ height: 120 }}>scope</div>
  ) : frame === 'ft' && widgetById(item.widget)?.source === 'cockpit' ? (
    // FT's own widgets as the FT screen draws them: one frame each, never a title bar over a pane's own head.
    renderFtWidget({ item, cell: {} as never, settings: undefined }, `probe.${frame}`)
  ) : (
  <BoardPane item={item} title={widgetById(item.widget)?.title ?? item.widget}>
    {item.widget === 'plantedMenu' ? <PlantedMenu /> : item.widget === 'plantedDisclosure' ? <PlantedDisclosure /> : <WidgetView id={item.widget} instance={`probe.${frame}.${item.key}`} />}
  </BoardPane>
)

let show: (name: string) => void = () => {}
/** The board drawn now. */
let shown = ''
const probe = {
  counts,
  ready: '',
  /** FT: the dock's Tx machine as last drawn. */
  ftTx: null as FtTxMachine | null,
  /** FT: the dock's contact, contest CQ, waiting count and lookup line (each field optional; the rest idle). */
  dock: (s: Partial<FtDockState>) => setFtDock({ ...FT_IDLE, ...s }),
  /** FT: radio fields over the probe's idle radio (the strip's ATU, the meters). */
  radio: (r: Partial<RadioStatus>) => setRadio({ ...radio, ...r } as RadioStatus),
  refused: () => [...refused],
  /** The transmit commands anything on the page asked the backend for (txApi.testkit's rule): none may be. */
  // …but for the few a panel's own control makes, read and kept (txReviewed.testkit).
  txCalls: () => [...refused].filter((c) => isTransmitCall(c) && !isReviewedPanelCall(c)),
  show: (name: string) => {
    // The board already drawn draws nothing new, so it is ready as it stands.
    if (name === shown) return
    probe.ready = ''
    show(name)
  },
}
;(window as unknown as { __boards: typeof probe }).__boards = probe

function Probe() {
  useViewport(zoom)
  const [name, setName] = useState(params.get('board') ?? 'empty')
  const [ftDock, setFtDockState] = useState(FT_IDLE)
  const [ftRadio, setRadioState] = useState(radio)
  setFtDock = setFtDockState
  setRadio = setRadioState
  show = setName
  shown = name
  const b = board(name)
  useEffect(() => {
    // Ready once the board is drawn and two frames have passed (the strip measures in a layout effect and
    // the canvas in a resize observer); the probe waits for the web fonts itself.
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
      <BoardFrame frame={frame} strip={strip(ftRadio, ftDock)} dock={frame === 'ft' ? <FtProbeDock radio={ftRadio} state={ftDock} /> : standInDock(frame)} board={b}
        catalog={catalog} renderWidget={renderWidget} />
    </div>
  )
}

if (plant === 'dockover') {
  // The dock drawn up over FT's parked line: what a dock that grew without the strip clearing it would do.
  const s = document.createElement('style')
  s.textContent = '.board-frame > .cockpit-txdock { transform: translateY(-20px) }'
  document.head.appendChild(s)
}

if (plant === 'underpark') {
  // FT's strip reporting a parked height far under its parked line: the frame's value is held at 10 px however
  // often the strip writes it back.
  const hold = () => {
    const f = document.querySelector<HTMLElement>('.board-frame')
    if (f && f.style.getPropertyValue('--cockpit-ftstrip-park-h') !== '10px') f.style.setProperty('--cockpit-ftstrip-park-h', '10px')
  }
  new MutationObserver(hold).observe(document.documentElement, { subtree: true, attributes: true, attributeFilter: ['style'] })
}

if (plant === 'overlap') {
  // The canvas pulled down over the dock and stacked above it: what a stray margin and z-index would do.
  const s = document.createElement('style')
  s.textContent = '.board-canvas { margin-bottom: -140px !important; z-index: 50 !important; background: rgba(160, 0, 0, 0.6) }'
  document.head.appendChild(s)
}

createRoot(document.getElementById('root')!).render(
  <>
    <Probe />
    {/* The cards a call on a board opens, hosted as App hosts them. */}
    <CallCardHost snap={{ radio: { band: '20m', operatingMode: 'digital', sideband: 'USB' }, link: { tier: 'FT8' }, logTick: 1 } as unknown as AppSnapshot} spots={[SPOT]} needAlertsByCall={new Map([['K1CW', [NEED]]])} />
    <BestTimesCardHost spots={[SPOT]} />
    {layer && <StopLayer />}
  </>,
)
