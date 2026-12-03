// REPORT A PROBLEM IN A REAL BROWSER, for `scripts/browser-probe --desktop reportdialog` (ui/probe/reportdialog-
// probe.mjs drives it). jsdom neither lays out, stacks nor hit-tests, so this is where two of the feature's promises
// are proved: Stop TX stays clickable over the dialog and Esc still stops (and then closes it), and every control of
// the dialog can be reached, with no label cut and the action row whole, at small windows in long languages.
//
// The shell's real bars as the Logbook has them (Stop TX in the row, transmitting), inside the real `.app` with the
// real useViewport, on the app's stylesheets, with the real StopLayer and the app's Esc stop (useEscStop), and the real
// ReportProblemDialog over it, as App opens it. The report commands are answered here with a report shaped like
// Rust's (long log lines, a section that could not be read); every other command is refused. `&lang=` the page's
// language, `&zoom=` the UI scale (`--ui-zoom`). `window.__probeHalts()` counts the stops (Stop TX's clicks and Esc).
import '../styles.css'
import '../cockpit-panes.css'
import '../shell/shell.css'
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { ChromeBars as TopBar } from '../shell/chrome.testkit'
import { StopLayer } from '../components/StopLayer'
import { ReportProblemDialog } from '../components/ReportProblemDialog'
import { installCatalog, setLocale } from '../i18n'
import { DE } from '../i18n/de'
import { RU } from '../i18n/ru'
import { useViewport } from '../useViewport'
import { useEscStop } from '../useEscStop'
import type { LinkState, RadioStatus } from '../types'
import type { ProblemReport, ReportOptions, ReportSection } from '../api'

const params = new URLSearchParams(location.search)
const CATALOGS = { de: DE, ru: RU }
const lang = params.get('lang')
if (lang && lang in CATALOGS) {
  installCatalog(lang, CATALOGS[lang as keyof typeof CATALOGS])
  setLocale(lang)
}
const zoom = Number(params.get('zoom') ?? 1)
document.documentElement.setAttribute('data-theme', 'dark')
document.documentElement.style.setProperty('--ui-zoom', String(zoom))
localStorage.clear()

const LOG = Array.from(
  { length: 120 },
  (_, i) =>
    `2026-12-02 21:${String(10 + (i % 50)).padStart(2, '0')}:03Z  INFO   cat: <CALL-${i % 9}> answered on the serial port after a retry, frame ${i}: FE FE 94 E0 03 FD (a long line that has to wrap inside the view)`,
).join('\n')
const TEXT: Record<string, string> = {
  summary: '==== SUMMARY ====\nmade-utc: 2026-12-02 21:40Z\nnexus-version: 1.26.0-beta.3\nplatform: windows x86_64\nos: Windows 11 (build 26100)\nradio-1: Icom IC-7300 (hamlib 3073)\ntransmitting: yes\n',
  logRecent: `==== LOG (recent: this session and the one before) ====\n${LOG}\n`,
  logFull: `==== LOG (whole: both files) ====\n${LOG}\n${LOG}\n`,
  settings: '==== SETTINGS (summary) ====\ndebug-log: no\nsplit-mode: rig\n',
  audioDevices: '==== AUDIO DEVICES ====\naudio-in: Line In (USB Audio CODEC)\n',
}
function report(o: ReportOptions): ProblemReport {
  const ids = ['summary', 'crash', 'logRecent', 'logFull', 'settings', 'audioDevices'] as const
  const sections: ReportSection[] = ids.map((id) => {
    if (id === 'crash') return { id, included: false, lines: null, bytes: 0, text: null, error: 'None found: this computer keeps no crash file, and the log has no panic line.' }
    const on = id === 'logRecent' ? o.logRecent && !o.logFull : o[id]
    return { id, included: on, lines: TEXT[id].split('\n').length - 1, bytes: TEXT[id].length * 40, text: on ? TEXT[id] : null, error: null }
  })
  return {
    id: 1,
    fileName: 'nexus-report-2026-12-02-2140Z.txt',
    text: `==== NEXUS PROBLEM REPORT ====\nreport-format: 1\n\n${sections.map((s) => s.text ?? '').join('\n')}==== END ====\n`,
    sections,
    removed: { myCallsign: 6, otherCallsigns: 14, userPaths: 3, gridShortened: 2, coordinates: 0, credentials: 0, emailAddresses: 0, networkAddresses: 1, hardwareAddresses: 0, messages: 0 },
    form: { version: '1.26.0-beta.3', platform: 'windows x86_64', osVersion: 'Windows 11 (build 26100)', package: 'installer', radio: 'Icom IC-7300' },
    lastRun: { kind: 'clean', crashed: false, marker: null },
    options: { ...o },
  }
}
window.__TAURI_INTERNALS__ = {
  invoke: <T,>(cmd: string, args?: Record<string, unknown>): Promise<T> => {
    if (cmd === 'problem_report_build' || cmd === 'problem_report_render') return Promise.resolve(report(args!.options as ReportOptions) as T)
    if (cmd === 'problem_report_save')
      return Promise.resolve({ path: 'C:\\Users\\~\\Downloads\\nexus-report-2026-12-02-2140Z.txt', fileName: 'nexus-report-2026-12-02-2140Z.txt' } as T)
    return Promise.reject(new Error(`${cmd} is not answered in the report probe`))
  },
}

let halts = 0
const w = window as unknown as { __probeHalts: () => number; __probeOpen: () => boolean }
w.__probeHalts = () => halts
let open = true
w.__probeOpen = () => open

const RADIO = {
  dialMhz: 14.074, band: '20m', sideband: 'USB', rigMode: 'USB', rigConfirmed: true, nextSlotMs: 11200, txCycleAuto: true,
  txEven: false, txEnabled: true, txAllowed: true, transmitting: true, tuning: false, qsoRecording: false, catOk: true,
  dtSec: 0, clockOffsetMs: 0,
} as unknown as RadioStatus
const LINK = { tier: 'FT8', dtSec: 0.1 } as unknown as LinkState

function Probe() {
  useViewport(zoom)
  const [shown, setShown] = useState(true)
  open = shown
  // The app's Esc: a stop through any overlay (App binds the same hook).
  useEscStop(true, () => (halts += 1))
  const noop = () => {}
  return (
    <>
      <div className="app">
        <TopBar
          mycall="KD9TAW" mygrid="EN52xa" radio={RADIO} link={LINK} bandPlan={[]}
          onSetFrequency={noop} onSetTxEnabled={noop} onSetTune={noop} onHaltTx={() => (halts += 1)}
          onSetTxEven={noop} onSetTxCycleAuto={noop} onSetHoldTxFreq={noop} onStopRecording={noop}
          tier="FT8" onTierChange={noop} onOpenGuide={noop} field={false} onFieldChange={noop}
        />
        <main className="probe-below" style={{ flex: 1 }} />
      </div>
      {shown && <ReportProblemDialog screen="Operate / FT8" onClose={() => setShown(false)} />}
      <StopLayer />
    </>
  )
}

createRoot(document.getElementById('root')!).render(<Probe />)
