// THE TOP BAR WITH A STATUS-LANE MESSAGE, IN A REAL BROWSER, for `scripts/browser-probe --desktop topbar`
// (ui/probe/topbar-probe.mjs drives it). jsdom never lays out, so nothing else can see the bar wrap.
// This is the real TopBar on the app's stylesheets, given the props App gives it on the FT screen
// (`?view=operate`) and on CW (`?view=cw`), inside the real `.app` with the real useViewport, so the size
// class and the zoom are the app's own.
//
// From md to lg the bar carries the now-bar as App gives it there (features/compactChrome), with a busy
// station's chips. `&lane=on` raises the slot-unkey-failed lane (the longest critical message the bar carries) through
// the real status store, exactly as App does when the station reports it. `&zoom=<n>` sets the UI scale.
import '../styles.css'
import '../cockpit-panes.css'
import { createRoot } from 'react-dom/client'
import { ChromeBars as TopBar } from '../shell/chrome.testkit'
import { setStatus } from '../status'
import { slotUnkeyFailedLane } from '../features/slotUnkeyFailed'
import { useViewport, useViewportClass } from '../useViewport'
import { foldedChrome } from '../features/compactChrome'
import type { LinkState, RadioStatus } from '../types'

const params = new URLSearchParams(location.search)
const view = params.get('view') ?? 'operate'
const ft = view === 'operate'
// `logbook`: a screen with no cockpit and so no transmitter alarm cell (Logbook, Field Day, Settings…): the
// bar's fullest shape, the whole digital chrome and the TX cluster, with Field Day's operator chip.
const cockpit = view !== 'logbook'

document.documentElement.setAttribute('data-theme', 'dark')
if (params.get('zoom')) document.documentElement.style.setProperty('--ui-zoom', params.get('zoom')!)
localStorage.clear()
// No station here: every command is refused, and nothing in the bar needs one to lay out.
window.__TAURI_INTERNALS__ = { invoke: (cmd: string) => Promise.reject(new Error(`${cmd} is not answered in the top bar probe`)) }

const RADIO = {
  dialMhz: 14.074, band: '20m', sideband: 'USB', rigMode: 'USB', rigConfirmed: true,
  nextSlotMs: 11200, txCycleAuto: true, txEven: false, txEnabled: false, txAllowed: true,
  transmitting: false, tuning: false, qsoRecording: false, catOk: true, dtSec: 0, clockOffsetMs: 0,
} as unknown as RadioStatus
const LINK = { tier: 'FT8', dtSec: 0.1 } as unknown as LinkState

if (params.get('lane') === 'on') {
  setStatus('slotUnkeyFailed', slotUnkeyFailedLane({ at: 1761570000, why: 'the radio did not answer the unkey' }))
}

/** The now-bar App rides in the bar at md and lg (the 1080p pass): its frame and chips at the width a busy
 *  station's bar has, so a message that re-wrapped it (a now-bar sharing the lane's room) shows here. */
const NOW_BAR = (
  <div className="now-bar now-bar-inbar" role="status">
    <span className="nb-label">NOW</span>
    {['Band 20m open', 'Out 14 spots', 'Need nothing workable now', 'PROP LIVE', 'Cluster live 12s', 'Dashboard'].map((c) => (
      <span key={c} className="nb-chip">{c}</span>
    ))}
  </div>
)

function Probe() {
  useViewport(Number(params.get('zoom') ?? 1))
  const vc = useViewportClass()
  const noop = () => {}
  return (
    <div className="app">
      <TopBar
        mycall="KD9TAW" mygrid="EN52xa" radio={RADIO} link={LINK} bandPlan={[]}
        onSetFrequency={noop} onSetTxEnabled={noop} onSetTune={noop} onHaltTx={noop}
        onSetTxEven={noop} onSetTxCycleAuto={noop} onSetHoldTxFreq={noop} onStopRecording={noop}
        hideTxControls={ft}
        // The Logbook and Field Day show the frequency readout; its `margin-left: auto` holds the bar's free room.
        hideFrequencyControl={cockpit}
        hideDigitalChrome={cockpit && !ft}
        ftScreen={ft}
        alarmCell={cockpit}
        fdActive={!cockpit}
        operator={cockpit ? undefined : 'W1AW/0'}
        tier="FT8" onTierChange={noop}
        onOpenGuide={noop} field={false} onFieldChange={noop}
        nowBar={foldedChrome(vc) ? NOW_BAR : undefined}
      />
      <main className="probe-below" style={{ flex: 1 }} />
    </div>
  )
}

createRoot(document.getElementById('root')!).render(<Probe />)
