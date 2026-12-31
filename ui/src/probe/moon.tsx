// THE MOON PANEL AND THE EME BOARD IN A REAL BROWSER, for `scripts/browser-probe --desktop moonpanel`
// (ui/probe/moon-probe.mjs drives it). jsdom lays nothing out, so only here can it be seen whether the panel keeps its
// height through every mode, band, DX grid and state, and whether the board's three columns stand whole at 1366×768.
//
// The page draws FT's REAL board frame with the REAL EME factory board (features/widgets/ft/ftBoards `FT_EME_BOARD`), FT's
// real strip and dock, over FT's self-fed slices it publishes for each named state (`window.__moon.set(name)`); the
// Moon's figures are the page's own answer to `moon_status`. Every handler is counted or does nothing; nothing is sent.
import '../styles.css'
import { setLayout } from '../features/layout'
import '../cockpit-panes.css'
import { useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { installCatalog, setLocale } from '../i18n'
import { DE } from '../i18n/de'
import { ES } from '../i18n/es'
import { FR } from '../i18n/fr'
import { IT } from '../i18n/it'
import { JA } from '../i18n/ja'
import { RU } from '../i18n/ru'
import { ZH } from '../i18n/zh'
import { ZH_HANT } from '../i18n/zh-hant'
import { useViewport } from '../useViewport'
import { OperateQsoStrip } from '../components/OperateQsoStrip'
import { FtDock, dockHasMeters } from '../components/FtDock'
import { useFtTxMachine } from '../components/useFtTxMachine'
import { TxMetersCell } from '../components/TxMeters'
import type { AppSnapshot, DecodeRow, MoonStatus, RadioStatus, Station } from '../types'
import { BoardFrame, useFrameInfo } from '../features/boards/BoardFrame'
import { WIDGET_CATALOG } from '../features/widgets/registry'
import { FT_EME_BOARD, ftTabLabel, renderFtWidget } from '../features/widgets/ft/ftBoards'
import { FtFrameProvider, type FtFrameActions } from '../features/widgets/ft/ftFrame'
import { DOPPLER_CHOICES_SHOWN } from '../features/widgets/ft/emeDecode'
import { publishFtSlices, type FtSlices } from '../features/selfFed/ft'
import settings from '../components/__fixtures__/defaultSettings.json'

const params = new URLSearchParams(location.search)
const theme = params.get('theme') === 'light' ? 'light' : 'dark'
document.documentElement.setAttribute('data-theme', theme)
localStorage.clear()
sessionStorage.clear()
setLayout('full')
localStorage.removeItem('nexus-layout')
installCatalog('de', DE)
installCatalog('es', ES)
installCatalog('fr', FR)
installCatalog('it', IT)
installCatalog('ja', JA)
installCatalog('ru', RU)
installCatalog('zh', ZH)
installCatalog('zh-hant', ZH_HANT)
setLocale(params.get('lang') ?? 'en')
// Settings ▸ Look ▸ Text size, applied as the app applies it.
document.documentElement.setAttribute('data-text-size', params.get('text') ?? 'normal')

const now = Math.floor(Date.now() / 1000)
const span = (from: number, to: number) => ({ start: now + Math.round(from * 3600), end: now + Math.round(to * 3600), openNow: from < 0 })
const UP: MoonStatus = { track: null, azDeg: 123.4, elDeg: 31.2, window: null, dx: null, pass: span(-2, 14.7), selfDopplerHz: -1424, echoDelayS: 2.519 }
const DX = { azDeg: 251.2, elDeg: 18.1, dopplerHz: -1307 }
const JT65B = { submode: 1, ftolHz: 1000, sync: -1 }
const JT65 = { tier: 'JT65', band: '2m', mhz: 144.12, eme: JT65B }
type State = { tier: string; band: string; mhz: number; eme?: RadioStatus['emeDecode']; moon: MoonStatus | null; dxGrid?: string; period?: number }
/** Every state the panel must hold its height through. */
const STATES: Record<string, State> = {
  ft8: { tier: 'FT8', band: '20m', mhz: 14.074, moon: UP },
  ft8dx: { tier: 'FT8', band: '20m', mhz: 14.074, moon: { ...UP, dx: DX, window: span(-1, 2) }, dxGrid: 'JN02' },
  jt65: { ...JT65, moon: UP },
  // As the engine answers while VHF and submode features are off.
  jt65plain: { ...JT65, eme: undefined, moon: { ...UP, dx: DX, window: span(-1, 2) }, dxGrid: 'JN02' },
  jt65dx: { ...JT65, moon: { ...UP, dx: DX, window: span(-1, 2) }, dxGrid: 'JN02' },
  jt65hf: { ...JT65, band: '20m', mhz: 14.076, moon: UP },
  q65: { tier: 'Q65', band: '23cm', mhz: 1296.12, eme: { submode: 3, ftolHz: 1000 }, moon: { ...UP, dx: DX, window: span(-1, 2) }, dxGrid: 'JN02', period: 120 },
  later: { ...JT65, moon: { ...UP, dx: DX, window: span(20, 24) }, dxGrid: 'JN02' },
  nowindow: { ...JT65, moon: { ...UP, dx: DX, window: null }, dxGrid: 'JN02' },
  down: { ...JT65, moon: { ...UP, elDeg: -12.5, pass: span(5, 12) } },
  downlong: { ...JT65, moon: { ...UP, elDeg: -12.5, pass: null } },
  nogrid: { ...JT65, moon: null },
}
let shown = params.get('state') ?? 'jt65dx'

// The backend: the settings and the Moon answer; everything else is refused, as the other desktop probes refuse it.
const refused = new Set<string>()
window.__TAURI_INTERNALS__ = {
  invoke: <T,>(cmd: string): Promise<T> => {
    if (cmd === 'get_settings') return Promise.resolve(settings as T)
    if (cmd === 'moon_status') return Promise.resolve(STATES[shown].moon as T)
    // A pick this station refuses: the choice stays on None, with the reason in words.
    if (cmd === 'set_moon_doppler') return Promise.reject('license')
    refused.add(cmd)
    return Promise.reject(new Error(`${cmd} is not answered in the moon probe`))
  },
}

const noop = () => {}
const counts = { call: 0, stopTx: 0 }
const row = (i: number): DecodeRow =>
  ({ slot: 100 + (i >> 2), snr: -10 - (i % 14), dtSec: 2.5, freqHz: 900 + i * 37, message: i % 3 ? `CQ W${i % 10}XYZ FN${10 + i}` : `KD9TAW DL${i % 10}XYZ JO62`, from: i % 3 ? `W${i % 10}XYZ` : `DL${i % 10}XYZ`, isCq: i % 3 > 0, directedToMe: i % 3 === 0, worked: false, grid: 'FN31', tier: 'JT65', rv: 0 }) as unknown as DecodeRow
const st = (call: string, country: string, snr: number): Station =>
  ({ call, grid: 'JO62', snr, lastHeardSlot: 100, heardCount: 3, presence: 'active', worked: false, country, calling: null, cqDir: null, freqHz: 1500 }) as unknown as Station

function slicesFor(name: string): FtSlices {
  const s = STATES[name]
  const tier = s.tier as FtSlices['decodes']['tier']
  const radio = {
    dialMhz: s.mhz, band: s.band, catOk: true, sideband: 'USB', transmitting: false, txEnabled: true, tuning: false, txAllowed: true,
    atu: true, holdTxFreq: false, txBusyReason: null, rigKeyed: false, txEven: true, txCycleAuto: true, slot: 106, emeDecode: s.eme,
  } as unknown as RadioStatus
  return {
    decodes: { decodes: Array.from({ length: 24 }, (_, i) => row(i)), slot: 106, rxOffsetHz: 1500, band: s.band, tier, periodSecs: s.period ?? 60, clockOffsetMs: 0, harqRescues: 0, clearTick: 0, rxFreqClearTick: 0, myGrid: 'FN31', myCall: 'KD9TAW' },
    roster: { stations: [st('DL1XYZ', 'Germany', -21), st('G4XYZ', 'England', -24)], slot: 106, band: s.band, tier, myGrid: 'FN31', myCall: 'KD9TAW', workingCall: null },
    qso: null,
    radio,
    needs: { needByCall: new Map(), needAlertsByCall: new Map() },
    waterfall: { tier, markerWidthHz: null, theme },
    log: { logTick: 1, fieldDay: null, fdActive: false },
    line: { bandPlan: [], wheelSensitivity: 1 },
  }
}

let setName: (n: string) => void = noop
const probe = {
  ready: '',
  states: Object.keys(STATES),
  choices: DOPPLER_CHOICES_SHOWN,
  counts,
  refused: () => [...refused],
  set: (name: string) => {
    probe.ready = ''
    shown = name
    publishFtSlices(slicesFor(name))
    setName(`${name}#${Math.random()}`)
  },
}
;(window as unknown as { __moon: typeof probe }).__moon = probe

/** FT's strip as the cockpit draws it in a frame. */
function Strip({ r }: { r: RadioStatus }) {
  const { tier } = useFrameInfo()
  return (
    <OperateQsoStrip qso={null} radio={r} onSetMode={noop} onCallCq={noop} onResend={noop} onFreetext={noop} onSetTxEnabled={noop} onSetTune={noop} onAtuTune={noop}
      onHaltTx={() => counts.stopTx++} onSetHoldTxFreq={noop} alarms={[]} telemetry={<TxMetersCell radio={r} />} metersInDock={dockHasMeters(tier)} />
  )
}

/** FT's REAL dock over the cockpit's Tx machine. */
function Dock({ r, tier }: { r: RadioStatus; tier: string }) {
  const snap = { mycall: 'KD9TAW', mygrid: 'FN31', stations: [], qso: null, radio: r } as unknown as AppSnapshot
  const tx = useFtTxMachine({ snap, tier: tier as never, preferRrr: false, dxClearTick: 0, onOverrideTx: noop })
  return <FtDock tx={tx} qso={null} qsoMacros={[]} meters={<TxMetersCell radio={r} />} onLog={noop} />
}

function Probe() {
  useViewport(1)
  const [key, set] = useState(shown)
  setName = set
  const s = STATES[shown]
  const r = slicesFor(shown).radio
  useEffect(() => {
    // The poll's answer lands in a microtask; a few frames later it is drawn.
    let live = true
    const name = shown
    const wait = (n: number): void => void requestAnimationFrame(() => live && (n > 0 ? wait(n - 1) : void (probe.ready = name)))
    wait(5)
    return () => {
      live = false
    }
  }, [key])
  // A new handler set per state, keyed, so the panel asks afresh.
  const actions: FtFrameActions = { onCall: () => counts.call++, active: true, dxGrid: s.dxGrid ?? '', paneClose: () => ({ onRemove: noop }) }
  return (
    <div className="app" style={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
      <FtFrameProvider key={key} actions={actions}>
        <BoardFrame frame="ft" board={{ ...FT_EME_BOARD, name: 'EME' }} factory catalog={WIDGET_CATALOG} renderWidget={renderFtWidget} tabLabel={ftTabLabel} headDivider strip={<Strip r={r} />} dock={<Dock r={r} tier={s.tier} />} />
      </FtFrameProvider>
    </div>
  )
}

publishFtSlices(slicesFor(shown))
createRoot(document.getElementById('root')!).render(<Probe />)
