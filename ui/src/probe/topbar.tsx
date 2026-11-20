// THE SHELL'S BARS WITH A STATUS-LANE MESSAGE, IN A REAL BROWSER, for `scripts/browser-probe --desktop topbar`
// (ui/probe/topbar-probe.mjs drives it). jsdom never lays out, so nothing else can see a bar wrap.
// These are the real global bar and second row on the app's stylesheets, drawn as App draws them on the FT
// screen (`?view=operate`), on CW (`?view=cw`) and on the Logbook (`?view=logbook`, a screen with no
// cockpit: the row carries the four transmit buttons), inside the real `.app` with the real useViewport, so
// the size class and the zoom are the app's own.
//
// The bar carries a busy station's NOW chips (three feed pills up). `&lane=on` raises the slot-unkey-failed
// lane (the longest critical message the bar carries) through the real status store, exactly as App does
// when the station reports it. `&zoom=<n>` sets the UI scale.
import '../styles.css'
import '../cockpit-panes.css'
import '../shell/shell.css'
import { createRoot } from 'react-dom/client'
import { ChromeBars as TopBar } from '../shell/chrome.testkit'
import { setStatus } from '../status'
import { slotUnkeyFailedLane } from '../features/slotUnkeyFailed'
import { useViewport } from '../useViewport'
import type { FeedHealth, LinkState, RadioStatus } from '../types'
import type { View } from '../features/registry'

const params = new URLSearchParams(location.search)
const view = params.get('view') ?? 'operate'
// `logbook`: a screen with no cockpit and so no transmitter alarm cell (Logbook, Field Day, Settings…): the
// frequency control in the bar, the four transmit buttons in the row, and Field Day's operator chip.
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

/** A busy station's feeds, so the NOW chips are as wide as they get (three pills up, one retrying). */
const FEED = (state: string, lastEventSecs: number) => ({ enabled: true, state, lastEventSecs })
const FEEDS = {
  cluster: FEED('live', 12), phoneCluster: FEED('reconnecting', 245), pskr: FEED('live', 3),
  phoneClusterHost: 'dxc.example.net +2', phoneSpotsSeen: 4, clusterViaOtherWindow: false,
} as unknown as FeedHealth

function Probe() {
  useViewport(Number(params.get('zoom') ?? 1))
  const noop = () => {}
  return (
    <div className="app">
      <TopBar
        mycall="KD9TAW" mygrid="EN52xa" radio={RADIO} link={LINK} bandPlan={[]}
        onSetFrequency={noop} onSetTxEnabled={noop} onSetTune={noop} onHaltTx={noop}
        onSetTxEven={noop} onSetTxCycleAuto={noop} onSetHoldTxFreq={noop} onStopRecording={noop}
        view={view as View}
        fdActive={!cockpit}
        operator={cockpit ? undefined : 'W1AW/0'}
        tier="FT8" onTierChange={noop}
        onOpenGuide={noop} field={false} onFieldChange={noop}
        now={{ feedHealth: FEEDS }}
      />
      <main className="probe-below" style={{ flex: 1 }} />
    </div>
  )
}

createRoot(document.getElementById('root')!).render(<Probe />)
