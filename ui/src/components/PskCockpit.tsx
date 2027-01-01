// ⚠️ THIS FILE IS ON THE **PARTIAL** LIST (i18n/hardcoded-strings.test.ts), and for one
// reason only: the dock's Esc/Stop macro (PSK's stop-line census) and the continuous-TX
// latch beside it are still written in English here, as is the TX pill's tooltip, which is
// the wording that states what Stop TX does to an over in flight. Those move in the
// transmit-path batch, with the stop-line sweeps re-run. Everything else is in the catalog
// under `psk.*`; the sub-mode names and their hints live in `pskModes.ts` and move with that
// module, and the baud, AFC and cursor figures are invariant tokens that stay in the code.
import { useEffect, useMemo, useRef, useState } from 'react'
import type { AppSnapshot, BandChannel, KeyboardMacroProfile, PskState, Settings } from '../types'
import { isOnAir } from '../types'
import { CockpitDial, CockpitHeader, CockpitPower, type CockpitHeaderPower } from './CockpitHeader'
import { BoardFrame } from '../features/boards/BoardFrame'
import { WIDGET_CATALOG } from '../features/widgets/registry'
import { DigitalFrameProvider, type DigitalFramePanes } from '../features/widgets/digital/digitalFrame'
import { PSK_BOARD, digitalBoardShown, digitalTabLabel, renderDigitalWidget } from '../features/widgets/digital/digitalBoards'
import { DigitalMeters, DigitalStrip } from './DigitalStrip'
import { KeyboardTxLine } from './KeyboardTxLine'
import { DockLog, KeyboardDock } from './KeyboardDock'
import { DigitalBoardTools, DigitalLine, useDigitalBoardInUse } from './digitalScreen'
import { useHeadFill, withHeadFill } from './ftScreen'
import { SpotsPanel } from './SpotsPanel'
import { NeededPanel } from './NeededPanel'
import { useNeededBoard, useSpotsFeed } from '../features/selfFed/feeds'
import type { ModeClass } from '../neededFilters'
import { CockpitTxStrip, keepInSight, revealAfterPress } from './CockpitTxStrip'
import { TxAlarmBanner } from './TxAlarmBanner'
import { TxMeters } from './TxMeters'
import { useCompactChrome } from '../features/compactChrome'
import { CockpitPaneFrame } from './panes/CockpitPaneFrame'
import { PaneSeam } from './PaneSeam'
import { WATERFALL_SPLIT_MAX, WATERFALL_SPLIT_MIN } from '../features/paneSeam'
import { PanelsMenu } from './PanelsMenu'
import { panelHost } from '../features/panelHost'
import { PSK_PANEL_IDS, PSK_PANELS, type PskPanelId, type PanelLayoutApi } from '../features/panelState'
import { FrequencyControl } from './FrequencyControl'
import { LogEntry } from './LogEntry'
import { CallStatsFrame } from './CallStatsPane'
import { RecentQsosFrame } from './RecentQsosPane'
import { ContestScoreChip } from './ContestScoreChip'
import { RotorStrip } from './RotorStrip'
import { rotorPointAt } from './rotorPointAt'
import { Waterfall } from './Waterfall'
import { RfScopePane } from './RfScopePane'
import {
  atuBypass,
  atuTune,
  getLicensedBandPlan,
  getPskState,
  haltTx,
  pskAfcReset,
  pskArm,
  pskAutoArm,
  pskClear,
  pskNet,
  pskSend,
  pskSetLatched,
  pskSetMode,
  pskStop,
  pskType,
  setPskMacros,
  setRfPower,
  setTune,
} from '../api'
import { bandLabelForMhz } from '../band'
import { pushToast, withErrorToast } from '../toast'
import { pollSingleFlight } from '../singleFlight'
import { IS_MAC, FN_KEY_HINT } from '../platform'
import { usePinnedScroll } from '../usePinnedScroll'
import { useRegionCols } from '../useRegionCols'
import { confidenceRuns } from '../transcript'
import { PSK_MODES, PSK_MODE_BY_SLUG } from '../pskModes'
import { t } from '../i18n'
import { showWhenDriving } from '../features/drivingRefusal'
import { useEscStop } from '../useEscStop'
import { PskMacroButton, PskMacroEditor, PskMacroSetSwitch, isEmptyPskSlot } from './PskMacroEditor'
import { MacroBank, type MacroEditorFocus } from './MacroEditor'
import { dockMacroKey, macroCount, macroEditChordKey, macroKeyCaption } from '../features/macroSets'
import {
  expandPskMacro,
  pskSetId,
  resolvePskSet,
  withPskEntry,
  withPskSetReset,
  type PskMacroKey,
  type PskMacroSlot,
  type PskSetId,
} from '../features/pskMacros'
import { upperTyped } from '../typedInput'
import { pushLockToast, txOtherDialWords } from '../features/txOtherDial'

interface Props {
  /** Open the Logbook filtered to a callsign (#192) — handed to the log strip's recall card,
   *  whose previous-contact rows become clickable when it is present. Omitted ⇒ inert rows. */
  onOpenLogbook?: (call: string, id?: string | null) => void
  /** The call in this cockpit's log strip, for the Rotor box beside it (LogEntry `onEntryCall`). */
  onEntryCall?: (call: string) => void
  /** Live snapshot — may be absent while the app is still connecting; the stream
   * pane renders without it, only the header needs it. */
  snap?: AppSnapshot | null
  /** Apply a snapshot returned by a command without waiting for the poll. */
  onSnap?: (snap: AppSnapshot) => void
  /** True when PSK is the visible view. The cockpit stays MOUNTED in its
   * keep-alive host across navigation (the backend decode ring keeps
   * accumulating either way); this flag pauses the display poll while hidden
   * and drives the view-entry auto-arm (rising edge). */
  active?: boolean
  /** QSY to a band-plan channel / a typed dial (the shared App setFrequency
   * path) — a QSY, never TX. Omit ⇒ the readout is display-only. */
  onSetFrequency?: (dialMhz: number, band: string, mode: string) => void
  /** Arm/disarm TX (WSJT-X "Enable Tx") — the header pill becomes the arm control, since the
   * TopBar's Enable-Tx is hidden with the digital chrome in this view. */
  onSetTxEnabled?: (on: boolean) => void
  /** Light/dark theme — passed straight through to the waterfall colormap. */
  theme?: string
  /** Wheel sensitivity (Settings) — how much scroll one tuning step costs on the readout. */
  wheelSensitivity?: number
  /** Panel visibility record — host-owned (App) so it survives remounts. Optional: without it
   *  the decode stream shows and there's no ⊞ menu. */
  panels?: PanelLayoutApi<PskPanelId>
  /** The persisted macros (App's settings mirror), for the F-key sets in `pskProfiles` /
   *  `activePskProfile`. Passed down rather than fetched here, so this cockpit adds no settings
   *  read of its own — RTTY's shape. Absent ⇒ every key is its built-in. */
  macros?: Settings['macros'] | null
  /** The operator's name (Settings ▸ Station), for the `{NAME}` macro token. */
  opName?: string
  /** The engine saved the macro sets: here is the `macros` it now holds, for the mirror. */
  onMacrosSaved?: (macros: Settings['macros']) => void
  /** Open Settings at a section id: the rotor strip's "configured but not answering" chip
   *  opens the Rotator section through it, as it does in the Phone, CW and FT cockpits. */
  onOpenSettings?: (target: string) => void
  /** Draw PSK in its board frame (the main window's screen): the board's head and canvas, the cockpit's own strip and
   *  dock round them. Absent: the cockpit as it always was (the pop-out, the hosted page, the tests that mount it). */
  framed?: boolean
}

/** The board widget each of PSK's ⊞ Panels ids shows (the panel record keeps the cockpit's own ids). */
const PSK_WIDGET_OF: Readonly<Record<PskPanelId, string>> = {
  scope: 'waterfall',
  rfScope: 'rfScope',
  stream: 'pskStream',
  recent: 'recent',
  stats: 'stats',
}
/** Where PSK's head heights are kept, per window. */
const PSK_HEAD_FILL_KEY = 'nexus.psk.headFill'
/** PSK's Spots pane in its frame: a skimmer's PSK decode and a human spot in a data segment (which names only its
 *  class); its own copy of the board's session filters, its chips widen it. */
const PSK_SPOTS_SCOPE = 'psk'
const PSK_SPOT_MODES: readonly string[] = ['PSK', 'Digital']
/** PSK's Needed pane's own filter record, and what it opens on while that record is empty: the digital needs. */
const PSK_NEEDED_FILTERS = 'nexus.psk.neededFilters'
const PSK_NEEDED_MODES: readonly ModeClass[] = ['Digital']

/** This cockpit's INVARIANT vocabulary — the mode's own technical tokens, gathered as
 *  constants so the i18n guard reads them as the deliberate tokens they are: the baud
 *  symbol beside the sub-mode name, the RX/TX direction plates and the polarity control's
 *  own name. (The F-key captions moved with the sets to `features/pskMacros.ts`, which is
 *  on the migrated list and states which of them are invariant tokens.) */
const BAUD_SYMBOL = 'Bd'
const RX_PLATE = 'RX ▼'
const TX_PLATE = 'TX ▲'
/** The grow a share of 1 stands for in the transcript | log strip pair (layout L6): the mean of
 *  their stock weights, 1 and 1.5. */
const STREAM_LOG_SPLIT = 1.25

/** Display labels for the PSK removable panels (the ⊞ Panels menu). Resolved when the menu
 *  is BUILT — a module constant would freeze the first locale loaded. */
const pskPanelLabels = (): Record<PskPanelId, string> => ({
  // Same id, cockpit-local label — the RTTY/SSTV convention (see SCOPE_PANEL_ID).
  scope: t('psk.panel.waterfall'),
  rfScope: t('rfScope.title'),
  stream: t('psk.panel.stream'),
  recent: t('recentQsos.pane.title'),
  stats: t('callStats.pane.title'),
})

/** "+12 Hz" (signed) AFC readout. */
function fmtAfc(hz: number): string {
  const r = Math.round(hz)
  return `${r >= 0 ? '+' : ''}${r} Hz`
}

/**
 * PSK operating cockpit (Digital rail: FT · Tempo · RTTY · PSK · SSTV · APRS) —
 * Keyboard Modes Phase 2: live RX (auto-armed decoder, click a trace to net it,
 * per-character confidence fading + the slew-limited AFC readout) and
 * operator-keyed TX following RTTY's surface exactly — macro row + compose
 * through the soundcard BPSK modulator, plus the continuous-TX latch (stay
 * keyed, idle on reversals, type into the live transmission). Every send is
 * engine-gated on TX-enable, license privileges and the Keyboard section
 * owning the rig — nothing here ever keys on its own.
 *
 * THE STOP LINE census here (all outside every ⊞-removable pane, mirrored in
 * stop-line.test.tsx's PSK case): Stop TX (header, never disabled), the dock's
 * Esc/Stop macro (`disabled={!(sending || latched)}` — live from the instant
 * the latch goes up), the TX-enable latch (header arm; `set_tx_enabled(false)`
 * arms `psk_abort` in the engine, so it is a real stop here exactly as in
 * RTTY/SSTV), and Esc (keyboard-only, census-only — bound while this is the
 * visible view). The continuous-TX ("TX") button is a SENDER, not a stop, and
 * must never be added to the sweep's stopControls — RTTY's ruling, verbatim.
 *
 * Mounted in a keep-alive host (like RTTY/SSTV) so the decoded stream keeps
 * accumulating while the operator is on another section.
 */
export function PskCockpit({ snap, onSnap, active = true, onSetFrequency, onSetTxEnabled, theme = 'dark', wheelSensitivity, onOpenLogbook, onEntryCall, panels, macros, opName, onMacrosSaved, onOpenSettings, framed = false }: Props) {
  // md and up, the read-only TX meters in the strip's meters cell (SSTV's, JS8's and Phone's
  // arrangement, #489): the audio drive is set against the radio's ALC, and Po shows the carrier.
  const chrome = useCompactChrome()
  // THE BOARD IN USE (features/widgets/boardHost): this screen's place shows a board of the operator's own once one is
  // picked; until then the factory board, drawn from this window's record as before. The ⊞ Panels entries that are a
  // widget of the board read and write the board in use (components/digitalScreen `useDigitalBoardInUse`).
  const digitalBoard = useDigitalBoardInUse<PskPanelId>({
    screen: 'psk',
    framed,
    onAir: snap != null && isOnAir(snap.radio),
    contestRunning: snap?.fieldDay?.running === true,
    widgetOf: PSK_WIDGET_OF,
  })
  const host = panels
    ? panelHost(digitalBoard.api(panels), { menu: PSK_PANEL_IDS, side: [], main: 'stream', labels: pskPanelLabels(), shipsHidden: PSK_PANELS.defaultRemoved })
    : null
  // No panel record (a render without a host): every pane at its vocabulary's default — shown,
  // except the RF scope pane, which ships hidden (`defaultRemoved`).
  const shown = (id: PskPanelId) => (host ? host.shown(id) : !PSK_PANELS.defaultRemoved?.includes(id))
  // IN THE BOARD FRAME A PANE IS BUILT WHATEVER IS TICKED: which panes are on the board is the board's alone (the
  // ticks are applied to the board, at `board`), so a pane a board places is never without its element.
  const built = (id: PskPanelId) => framed || shown(id)
  // The pane's own ✕ — the SAME setPanelState the ⊞ tick makes (panelHost.closeProps).
  const closeProps = (id: PskPanelId) => (host ? host.closeProps(id) : {})
  // THE DIVIDER BETWEEN THE TRANSCRIPT AND THE LOG STRIP (layout L6) — RTTY's, for the same shell:
  // a pair only while both render and there is a record to keep the split in; each then carries
  // the operator's share and floors in proportion to it (CockpitPaneFrame `split`), grows of
  // share × 1.25 keep the pair's stock total (weights 1 and 1.5), and only the transcript's share
  // is stored — the log strip has no id in PSK's vocabulary, and the pair always sums to 2.
  const streamFrameRef = useRef<HTMLElement>(null)
  const logFrameRef = useRef<HTMLElement>(null)
  // The waterfall strip, for the divider under it (its height).
  const wfRef = useRef<HTMLDivElement>(null)
  const streamLogPair = panels != null && snap != null && shown('stream')
  const streamShare = streamLogPair ? panels?.layout.share.stream : undefined

  // Live decoder state — polled at 2 Hz while this is the visible view. The
  // backend ring keeps decoding while we're hidden; the first tick on
  // re-activation catches the display up.
  const [psk, setPsk] = useState<PskState | null>(null)
  useEffect(() => {
    if (!active) return
    // Single-flight (#335): `get_psk_state` takes the engine mutex, so a tick skips while the last
    // read is still out instead of stacking another waiter behind a CAT stall.
    return pollSingleFlight('psk state', 500, (owns) =>
      getPskState()
        .then((s) => {
          if (owns()) setPsk(s)
        })
        .catch(() => {}),
    )
  }, [active])

  // Arm the decoder on ENTERING the view (operator ruling 2026-08-17), so PSK
  // does not open on a dead screen the operator has to notice and fix. Rising
  // edge of `active`, not mount — the cockpit is kept alive across navigation.
  //
  // ⚠️ RX-ONLY, and the ENGINE is what guarantees that: `psk_auto_arm` only
  // upgrades from off, refuses once the operator has explicitly stopped the
  // decoder this session (the decline memory), and honours the Settings
  // opt-out. Arming the decoder cannot key — TX starts only from an explicit
  // send behind the engine's gate.
  const autoArmed = useRef(false)
  useEffect(() => {
    if (!active) {
      autoArmed.current = false
      return
    }
    if (autoArmed.current) return
    autoArmed.current = true
    void pskAutoArm()
      .then((s) => setPsk(s))
      .catch(() => {})
  }, [active])

  const armed = psk?.armed === true
  const toggleArm = () => {
    void pskArm(!armed)
      .then(setPsk)
      .catch(() => pushToast(t('psk.arm.failed'), 'error'))
  }

  // Sub-mode selector — COCKPIT STATE held by the ENGINE (the sstvModes
  // pattern for the rows; engine-owned since Phase 3 because the RX thread
  // and both TX paths must run the SAME mode). The engine refuses a switch
  // mid-transmission — surfaced as a toast, the selector snaps back on the
  // next poll. `reverse` is QPSK31's sideband polarity (LSB), same ownership.
  const modeSlug = psk?.mode ?? 'psk31'
  const reverse = psk?.reverse === true
  const mode = PSK_MODE_BY_SLUG[modeSlug] ?? PSK_MODES[0]
  const setMode = (slug: string, rev: boolean) => {
    void withErrorToast(() => pskSetMode(slug, rev), t('psk.mode.failed')).then((s) => {
      if (s) setPsk(s)
    })
  }

  // Licensed PSK watering holes (built-in band plan, WSJT-X-style) — same
  // source the RTTY cockpit uses, filtered to data privileges.
  const [plan, setPlan] = useState<BandChannel[]>([])
  useEffect(() => {
    void getLicensedBandPlan('psk').then(setPlan).catch(() => {})
  }, [])

  // RF POWER, and in PSK31 it is not a convenience control — it is the mode's one
  // operating hazard. A BPSK31 signal is a constant-envelope carrier only while it is
  // idling on reversals; through real text the envelope swings, so an overdriven rig
  // clips it into IMD splatter that reads clean on your own waterfall and dirty on
  // everyone else's. The cure is drive low enough that ALC never moves, and that means
  // the drive control has to be ON THIS SCREEN with the meters, not four clicks away in
  // the rig menu. Mirrors the rig's own read-back (Phone's pattern, same 2% deadband)
  // and never fights an in-flight drag.
  const [power, setPower] = useState(100)
  const powerDrag = useRef(false)
  useEffect(() => {
    const rb = snap?.radio.rfPower
    if (rb != null && !powerDrag.current) {
      const pct = Math.round(rb * 100)
      setPower((p) => (Math.abs(p - pct) >= 2 ? pct : p))
    }
  }, [snap?.radio.rfPower])

  // Commit a typed dial from the shared header readout. An EMPTY band label is
  // not a refusal: listening off the ham bands is first-class (the RTTY rule).
  const commitDial = (mhz: number) => {
    onSetFrequency?.(mhz, bandLabelForMhz(mhz), snap?.radio.sideband || 'USB')
  }

  // --- TX: compose + macros. Simple {MYCALL}/{CALL} substitution (the RTTY
  // shape). The ENGINE is the authority on every send — it re-checks
  // TX-enable / privileges / section ownership and returns why a send was
  // refused (surfaced as a toast).
  const [text, setText] = useState('')
  const [hisCall, setHisCall] = useState('')
  // The log strip's RST Sent and Name, as it last reported them (LogEntry `onMacroFields`): what a
  // macro's {RST} and {HISNAME} key, so the report sent is the report logged. Read at send time.
  const logFields = useRef({ rstSent: '', name: '' })
  const snapRef = useRef(snap)
  snapRef.current = snap
  // `line`, not `t` — the catalog lookup is `t()` in every migrated file, so a parameter by
  // that name would shadow it here and nowhere else (the RTTY cockpit reads the same).
  //
  // It answers false when the line was refused here, and otherwise whether `psk_send` took it, for
  // the editor's Send once, which keeps the operator's draft open when the send was refused, here
  // or by the engine's own TX gates.
  const send = (line: string): false | Promise<boolean> => {
    if (!line.trim()) return false
    const mycall = snapRef.current?.mycall?.trim() ?? ''
    if (line.includes('{MYCALL}') && !mycall) {
      pushToast(t('psk.send.noCallsign'), 'info', 3500)
      return false
    }
    if (line.includes('{CALL}') && !hisCall.trim()) {
      pushToast(t('psk.send.noTheirCall'), 'info', 3000)
      return false
    }
    if (snapRef.current && !snapRef.current.radio.txAllowed) {
      const radio = snapRef.current.radio
      pushLockToast(radio.txRefusal ?? txOtherDialWords(radio) ?? t('psk.send.txLocked'))
      return false
    }
    const expanded = line
      .replace(/\{MYCALL\}/g, mycall)
      .replace(/\{CALL\}/g, hisCall.trim().toUpperCase())
    return withErrorToast(() => pskSend(expanded), t('psk.send.failed')).then((s) => {
      if (s) setPsk(s)
      return s !== null
    })
  }
  const sendTyped = () => {
    send(text)
    setText('')
  }
  const stop = () => {
    // Stop PSK (abort the over + drop the queue + unkey) AND drop any tune
    // carrier / stray PTT — a true stop-everything, like RTTY's.
    void pskStop()
      .then(setPsk)
      .catch(() => {})
    void haltTx()
  }

  // THE DOCK'S "their call" → THE LOG STRIP'S CALLSIGN BOX (#159 follow-on). The operator
  // types the station once, into the field the macros already expand {CALL} from, and the
  // log strip fills itself instead of asking for the same callsign a second time.
  //
  // ⚠️ NO FOCUS STEAL. That is the binding constraint here, not a nicety. The strip's other
  // machine-fill path — `pendingWork`, the Needed-board click — focuses AND SELECTS the RST
  // box on arrival, which is right for a click meaning "work this one now" and wrong for
  // this: this fires while the operator is still typing, in the dock field itself or in the
  // compose bar with an over on the air, and a caret yanked out of the compose bar mid-
  // transmission is a worse bug than the convenience is a feature. `cwLive` is the path that
  // fills and moves nothing, so it is the one used. (Its NAME is CW's — it is the shared
  // strip's live machine-fill channel and its contract is mode-agnostic: fill blanks, never
  // clobber a typed value, never move the caret. Renaming it would reach into CwCockpit.)
  //
  // DEBOUNCED, because `cwLive` treats a confirmed call as FINAL and the strip then spends a
  // callbook lookup on it. Fed every keystroke it would look up K, K9, K9A, K9AB… — the
  // exact quota burn LogEntry's own `settledCallRef` comment describes for the CW decoder.
  // One fill, one lookup, 500 ms after typing stops.
  const [settledHisCall, setSettledHisCall] = useState('')
  // The call the Stats pane follows: the log strip's, once it has stood (LogEntry `onEntryCall`).
  const [statsCall, setStatsCall] = useState('')
  useEffect(() => {
    const id = setTimeout(() => setSettledHisCall(hisCall.trim().toUpperCase()), 500)
    return () => clearTimeout(id)
  }, [hisCall])
  // …AND THE STRIP'S CALLSIGN BACK INTO THE DOCK (#406): one field, shown twice, as RTTY's is.
  // The strip's box is the one captioned "Call", so it is where an operator types the station
  // just decoded, and a call that reached only the strip left every {CALL} key refusing with
  // "Enter their call first". The strip reports each change the fill above did not make
  // (`onCallChange`), the clear after a contact is logged included; a value that arrives whole
  // has no typing to wait out, so it is settled at once.
  const setCallNow = (call: string) => {
    setHisCall(call)
    setSettledHisCall(call)
  }

  const sending = psk?.sending === true

  // --- CONTINUOUS TX (the latch, RTTY's semantics verbatim) -----------------
  // Stay keyed and type into a live transmission (the air carries idle
  // reversals between keystrokes). The engine owns all of the safety: the
  // same gate a send runs before the latch comes up, every TX gate re-checked
  // on every radio-loop tick while it is up. This component only asks.
  const latched = psk?.latched === true
  const latchedRef = useRef(latched)
  latchedRef.current = latched
  const toggleLatch = () => {
    void withErrorToast(() => pskSetLatched(!latched), t('psk.latch.failed')).then((s) => {
      if (s) setPsk(s)
    })
    // Latching off leaves the compose field holding text that has already
    // been transmitted; start the next over clean.
    if (latched) setText('')
  }
  // Stream ONE INSERTION AT A TIME, never a diff of the field's value — PSK
  // has no un-send, so the field is append-only while latched (the RTTY
  // interception, verbatim; see that cockpit for the full rationale).
  const composeRef = useRef<HTMLInputElement | null>(null)
  useEffect(() => {
    const el = composeRef.current
    if (!el || !latched) return
    const onBeforeInput = (e: Event) => {
      const ev = e as InputEvent
      if (!latchedRef.current) return
      if (ev.inputType === 'insertText' && ev.data) {
        ev.preventDefault()
        const ch = ev.data
        setText((prev) => prev + ch)
        void withErrorToast(() => pskType(ch), t('psk.type.failed')).then((s) => {
          if (s) setPsk(s)
        })
      } else {
        // Backspace, paste, a drop, an IME commit — none can un-send what is
        // already on the air, so none may touch the field.
        ev.preventDefault()
      }
    }
    el.addEventListener('beforeinput', onBeforeInput)
    return () => el.removeEventListener('beforeinput', onBeforeInput)
  }, [latched])

  // --- THE F1–F8 MACROS (#316) ------------------------------------------------------------
  // Two built-in sets, Everyday and Contest, with the operator's saved keys folded over them
  // (`features/pskMacros.ts`). The saved sets are App's settings mirror; a save goes through
  // `setPskMacros` — the engine's atomic one-writer save, NEVER the settings form, which would
  // advance the TX gate generation (an over just queued would not key) — and the engine's answer
  // is what renders afterwards, here and in App. RTTY's shape throughout, deliberately: an
  // operator who works both modes must not have to learn this dock twice.
  const [macroSets, setMacroSets] = useState(() => ({
    profiles: macros?.pskProfiles ?? [],
    active: macros?.activePskProfile ?? '',
  }))
  useEffect(() => {
    setMacroSets({ profiles: macros?.pskProfiles ?? [], active: macros?.activePskProfile ?? '' })
  }, [macros?.pskProfiles, macros?.activePskProfile])
  const macroSet = pskSetId(macroSets.active)
  // How many keys the dock shows (Settings ▸ PSK ▸ Macro keys): 8, 12 or 16. Only what shows:
  // a saved key past the count is kept, hidden, and is never sent by a key or a press.
  const slots = resolvePskSet(macroSets.profiles, macroSet, t, macroCount(macros?.pskMacroCount))
  const [editing, setEditing] = useState<PskMacroKey | null>(null)
  const editingRef = useRef(editing)
  editingRef.current = editing
  /** The editor a Send once is in flight from (its `editorSeq`), or null: ONE at a time, since a
   *  second press while the engine answers would key the message twice. */
  const sendingOnce = useRef<number | null>(null)
  /** Counts the editor's openings, so a Send once answered late never closes a later one. */
  const editorSeq = useRef(0)
  const [editorFocus, setEditorFocus] = useState<MacroEditorFocus>('title')
  const [editorLeft, setEditorLeft] = useState(0)
  const [confirmSetReset, setConfirmSetReset] = useState(false)
  const [savingMacros, setSavingMacros] = useState(false)
  const dockRef = useRef<HTMLElement | null>(null)
  const openEditor = (key: PskMacroKey, focus: MacroEditorFocus = 'title') => {
    // Layout units (`offsetLeft`, against the dock — the key's nearest positioned ancestor), so
    // the app's zoom cancels out; the editor clamps itself against the dock's right edge.
    const el = dockRef.current?.querySelector<HTMLElement>(`[data-psk-macro="${key}"]`)
    setEditorLeft(el?.offsetLeft ?? 0)
    setConfirmSetReset(false)
    setEditorFocus(focus)
    editorSeq.current += 1
    setEditing(key)
  }
  const closeEditor = () => {
    const key = editing
    setEditing(null)
    setConfirmSetReset(false)
    // The caret goes back to the key the editor was opened from, not to the top of the page.
    if (key) {
      const back = dockRef.current?.querySelector<HTMLElement>(`[data-psk-macro="${key}"] .cw-macro`)
      back?.focus({ preventScroll: true })
      // While the dock is folded the key scrolls with the panes: it may be off screen or behind the keep row.
      if (back) {
        revealAfterPress(back, () => {
          back.scrollIntoView?.({ block: 'nearest' })
          keepInSight(back)
        })
      }
    }
  }
  const saveMacroSets = async (profiles: KeyboardMacroProfile[], activeSet: string): Promise<boolean> => {
    setSavingMacros(true)
    const saved = await withErrorToast(
      () => setPskMacros(profiles, activeSet),
      t('psk.macros.saveFailed'),
    )
    setSavingMacros(false)
    if (!saved) return false
    setMacroSets({ profiles: saved.pskProfiles ?? [], active: saved.activePskProfile ?? '' })
    onMacrosSaved?.(saved)
    return true
  }
  const saveMacro = async (slot: PskMacroSlot, label: string, message: string) => {
    if (label === slot.label && message === slot.text) {
      closeEditor()
      return
    }
    const next = withPskEntry(macroSets.profiles, macroSet, slot.key, { label, text: message })
    if (await saveMacroSets(next, macroSets.active)) closeEditor()
  }
  const resetMacro = async (key: PskMacroKey) => {
    const next = withPskEntry(macroSets.profiles, macroSet, key, null)
    if (await saveMacroSets(next, macroSets.active)) closeEditor()
  }
  const switchMacroSet = (id: PskSetId) => {
    setEditing(null)
    setConfirmSetReset(false)
    void saveMacroSets(macroSets.profiles, id)
  }
  const resetMacroSet = () => {
    setEditing(null)
    void saveMacroSets(withPskSetReset(macroSets.profiles, macroSet), macroSets.active)
  }
  // A MACRO GOES OUT THROUGH `send()`, THE SAME PATH A TYPED LINE DOES — there is no second way
  // to `psk_send` to keep honest. The tokens are expanded HERE rather than in `send()`, and that
  // is the one deliberate difference from RTTY: PSK31's varicode carries braces, so text typed
  // in the compose bar has always gone on the air exactly as typed, braces and all, and it still
  // does. Only a macro is token-checked, because only a macro's braces were meant as tokens.
  const sendMacro = (slot: PskMacroSlot): false | Promise<boolean> => {
    if (isEmptyPskSlot(slot)) return false
    // {EXCH} IS THE RUNNING CONTEST'S SENT EXCHANGE, off the session itself — never Field Day's
    // two Settings fields. Empty outside a contest, so an empty one is "there is none": refused
    // like a missing {CALL}, rather than sent as a message with a hole where the exchange goes.
    const exch = snapRef.current?.fieldDay?.sentExchange?.trim()
    const expanded = expandPskMacro(slot.text, {
      mycall: snapRef.current?.mycall ?? '',
      call: hisCall,
      exch: exch ? exch : null,
      rst: logFields.current.rstSent,
      myname: opName ?? '',
      hisname: logFields.current.name,
    })
    if ('unknown' in expanded) {
      pushToast(t('psk.send.unknownToken', { token: expanded.unknown }), 'info', 3500)
      return false
    }
    if ('missing' in expanded) {
      if (expanded.missing === 'mycall') pushToast(t('psk.send.noCallsign'), 'info', 3500)
      else if (expanded.missing === 'call') pushToast(t('psk.send.noTheirCall'), 'info', 3000)
      else pushToast(t('psk.send.noExchange'), 'info', 3500)
      return false
    }
    return send(expanded.text)
  }
  // SEND ONCE, from the editor: the message as it stands, through `sendMacro` exactly as the key
  // goes (its tokens, every refusal, `send()`'s guards and the engine's every TX gate), and the
  // saved key left as it was. Sent, the editor closes; refused, here or by the engine once it was
  // handed over (TX off, a clock repair), it stays open with the draft, as a failed Save does. A
  // press while one is in flight sends nothing.
  const sendOnce = (key: PskMacroKey, message: string) => {
    if (sendingOnce.current !== null) return
    const slot = slots.find((s) => s.key === key)
    const sent = slot ? sendMacro({ ...slot, text: message }) : false
    if (!sent) return
    const seq = editorSeq.current
    sendingOnce.current = seq
    void sent.then((ok) => {
      sendingOnce.current = null
      if (ok && editorSeq.current === seq && editingRef.current === key) closeEditor()
    })
  }
  /** A key's hover text: the message with what is known filled in, tokens left where not — and,
   *  on a Mac, how to press its F-key there (keys 13–16 have none). */
  const macroTitle = (message: string, key: string) => {
    const mycall = snap?.mycall?.trim() || '{MYCALL}'
    const call = hisCall.trim().toUpperCase() || '{CALL}'
    const filled = message
      .replace(/\{MYCALL\}/gi, mycall)
      .replace(/\{CALL\}/gi, call)
      .replace(/\{RST\}/gi, '599')
    return `${filled}${IS_MAC && macroKeyCaption(key) ? `\n${FN_KEY_HINT}` : ''}`
  }

  // THE KEYBOARD — Esc, and F1–F8. Bound only while this is the VISIBLE view: the cockpit stays
  // mounted in the keep-alive host, so an unconditional listener would fire from inside another
  // section. One listener bound per visit, reading the live state through `keys`.
  //
  // Esc stops PSK from anywhere in the cockpit — with ONE exception, and it is the macro
  // editor's: while the editor (or the reset-set question) is open and NOTHING is live, Esc
  // closes it and stops nothing. A stop there is `haltTx`, which turns TX off, over a key the
  // operator meant as "cancel". "Live" is the Esc/Stop macro's own predicate — an over on the air
  // or queued (`sending`) or continuous TX latched. Anything live, Esc stops, editor or no editor.
  //
  // ⚠️ F1–F8 ARE BOUND HERE FOR THE FIRST TIME. The dock has drawn "F1"…"F4" on its keys since
  // Phase 2 and carried the Mac Fn-key hint in their tooltips, but no handler ever read them:
  // pressing F2 did nothing, and on Mac it worked the media key. They now send through the same
  // `sendMacro` → `send()` → `psk_send` a click does. They work with the caret in the compose
  // bar, the Call box or the log strip; not while the editor is open; not on a held key's repeats
  // (one press, one over); and never with Alt, Ctrl or Cmd, which belong to the system (Alt+F4).
  // A bound F-key's default is cancelled even while the editor is open, so the webview's own
  // F-key actions never fire from this view. The one chord taken from the system is RTTY's:
  // Ctrl+Shift with an F-key opens that key's editor with the caret in the message, and never
  // sends (`macroEditChordKey` says why it is free).
  const keys = useRef({ editorOpen: false, live: false, slots, closeEditor, sendMacro, openEditor })
  keys.current = {
    editorOpen: editing !== null || confirmSetReset,
    live: sending || latched,
    slots,
    closeEditor,
    sendMacro,
    openEditor,
  }
  // Esc's stop (and the editor's exception) rides the shared capture listener (useEscStop,
  // operator 2026-10-01), so no control on the screen can swallow it; this listener still cancels
  // the key's default, as it always did.
  // A Send once the engine has not answered yet counts as live: the editor is still open, and the
  // over it handed over may be about to key.
  useEscStop(active, () => {
    const k = keys.current
    if (k.editorOpen && !k.live && sendingOnce.current === null) k.closeEditor()
    else stop()
  })
  useEffect(() => {
    if (!active) return
    const onKey = (e: KeyboardEvent) => {
      const k = keys.current
      if (e.key === 'Escape') {
        e.preventDefault()
        return
      }
      // F1–F8, and F9–F12 when the dock shows them (keys 13–16 have no F-key: `dockMacroKey`).
      const shown = k.slots.map((s) => s.key)
      const chord = macroEditChordKey(e, shown)
      if (chord) {
        e.preventDefault()
        if (!e.repeat) k.openEditor(chord, 'message')
        return
      }
      const key = dockMacroKey(e, shown)
      if (!key) return
      e.preventDefault()
      if (e.repeat || k.editorOpen) return
      const slot = k.slots.find((s) => s.key === key)
      if (slot) k.sendMacro(slot)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active])

  const centerHz = psk?.centerHz ?? 1000
  const text_rx = psk?.text ?? ''
  // Only re-walk the ring when the transcript itself changed (the RTTY memo —
  // App re-renders unconditionally and this cockpit stays mounted).
  const runs = useMemo(() => confidenceRuns(text_rx, psk?.charConf ?? []), [text_rx, psk?.charConf])
  const streamPin = usePinnedScroll<HTMLDivElement>()
  // The one pane region: one column group, so it fills at every width (see the region below).
  const { ref: panesRef } = useRegionCols<HTMLDivElement>(1, true)
  // THE BOARD FRAME's own state (`framed`): where the log form draws its card, the Spots and Needed feeds, the head's
  // stored heights, and the factory board as this window's ⊞ Panels list has it (the cockpit's own panel record).
  const [cardHost, setCardHost] = useState<HTMLElement | null>(null)
  const spotsFeed = useSpotsFeed()
  const neededBoard = useNeededBoard()
  const [headFill] = useHeadFill(PSK_HEAD_FILL_KEY)
  const shownKey = PSK_PANEL_IDS.filter((id) => shown(id)).join(',')
  // The factory board as this window shows it: less the widgets of the entries `ticked` says are off.
  const factoryBoardOf = (ticked: (id: PskPanelId) => boolean) => {
    const hidden = new Set(PSK_PANEL_IDS.filter((id) => !ticked(id)).map((id) => PSK_WIDGET_OF[id]))
    return withHeadFill(digitalBoardShown(PSK_BOARD, (w) => !hidden.has(w)), headFill)
  }
  const ownBoard = digitalBoard.own
  const board = useMemo(
    // A board of the operator's own is drawn as it is stored: nothing in this window's record takes a pane off it.
    () => (ownBoard ? withHeadFill(ownBoard, headFill) : factoryBoardOf(shown)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [shownKey, headFill, ownBoard],
  )
  // The first change to the factory board: the board on screen with one entry flipped, or null where that changes
  // nothing on it.
  digitalBoard.drawn.current = board
  digitalBoard.factoryWith.current = (tick, on) => {
    const changed = factoryBoardOf((id) => (id === tick ? on : shown(id)))
    return JSON.stringify([changed.layouts, changed.head]) === JSON.stringify([board.layouts, board.head]) ? null : changed
  }

  // THE PARTS THE COCKPIT AND ITS BOARD FRAME BOTH DRAW: one element each, so the two forms share every handler.
  const armBtn = <>
              <button
                type="button"
                className={`rtty-arm${armed ? ' on' : ''}`}
                aria-pressed={armed}
                onClick={toggleArm}
                title={armed ? t('psk.arm.on.title') : t('psk.arm.off.title')}
              >
                {armed ? t('psk.arm.on.label') : t('psk.arm.off.label')}
              </button>
    </>
  const afcBits = <>
              {armed && psk && (
                <span
                  className={`rtty-afc-pill${psk.signal ? ' locked' : ''}`}
                  title={psk.signal ? t('psk.carrier.on.title') : t('psk.carrier.off.title')}
                >
                  {psk.signal ? '● ' : '○ '}
                  {fmtAfc(psk.afcHz)}
                </span>
              )}
              {armed && (
                <button
                  type="button"
                  className="rtty-arm"
                  onClick={() => {
                    void pskAfcReset()
                      .then(setPsk)
                      .catch(() => {})
                  }}
                  title={t('psk.afcReset.title')}
                >
                  {t('psk.afcReset.label')}
                </button>
              )}
    </>
  const clearBtn = <>
              <button
                className="cw-decode-clear"
                onClick={() => {
                  void pskClear()
                    .then(setPsk)
                    .catch(() => {})
                  // A wipe re-pins (the RTTY/Operate rule): the emptied pane must
                  // follow the next copy even if the operator had scrolled up.
                  streamPin.repin()
                }}
                title={t('psk.clear.title')}
              >
                {t('psk.clear.label')}
              </button>
    </>
  const streamText = <>
            <div className="cw-decode-text" ref={streamPin.ref} onScroll={streamPin.onScroll}>
              {text_rx ? (
                runs.map((run, i) => (
                  <span key={i} style={run.opacity < 1 ? { opacity: run.opacity } : undefined}>
                    {run.text}
                  </span>
                ))
              ) : (
                <span className="cw-decode-idle">
                  {armed ? t('psk.stream.listening') : t('psk.stream.idle')}
                </span>
              )}
            </div>
    </>
  const pskPower = (snap: AppSnapshot): CockpitHeaderPower => ({
            value: power,
            unit: '%',
            onChange: (pct: number) => {
              setPower(pct)
              // A refused level goes back to what the rig reports (Phone's slider says why).
              void setRfPower(pct / 100).catch((e) => {
                const rb = snap.radio.rfPower
                if (rb != null) setPower(Math.round(rb * 100))
                showWhenDriving(e)
              })
            },
            label: t('psk.header.power.label'),
            title: t('psk.header.power.title'),
            // − / + for one-percent steps (#626), live once the rig has reported its output.
            steps: true,
            reported: snap.radio.rfPower != null,
            onPointerDown: () => {
              powerDrag.current = true
            },
            onPointerUp: () => {
              powerDrag.current = false
            },
          })
  const logEntry = (snap: AppSnapshot, recallHost?: HTMLElement | null) => (
          <LogEntry
            clearCallOnBandChange
            onOpenLogbook={onOpenLogbook}
            onEntryCall={(c) => {
              setStatsCall(c)
              onEntryCall?.(c)
            }}
            onMacroFields={(f) => {
              logFields.current = f
            }}
            snap={snap}
            // The sub-mode table's names ARE the ADIF Mode tokens (PSK31 / QPSK31), so the
            // record says which waveform was actually on the air rather than folding QPSK
            // into its BPSK sibling — and a sub-mode added to `pskModes.ts` logs itself.
            mode={mode.name}
            // The dial plus the centre the decoder is netted on, which is where PSK transmits
            // (every sub-mode) and what the engine adds for a contest row, so both logs agree.
            // A station that has not sent its PSK state yet logs the dial.
            logOffsetHz={psk?.centerHz}
            defaultRst="599"
            // A PSK operator hunts parks like any other HF operator — the park/summit row is
            // part of this exchange (the satellite exchange is the only one it is not).
            exchange="terrestrial"
            titled={false}
            // The dock's "their call", settled — see `settledHisCall` above for why this
            // rides the live machine-fill channel and not `pendingWork`. `confirmed: true`
            // because the operator TYPED this call; it is a statement, not a decoder guess,
            // so it is worth one callbook lookup. rst/name stay null: PSK has no decoder
            // reading an exchange off the air the way the CW copilot does.
            cwLive={
              settledHisCall
                ? { call: settledHisCall, rst: null, name: null, confirmed: true }
                : null
            }
            // …and the strip's call back into the dock: one field (`setCallNow`).
            onCallChange={setCallNow}
            callIsSent
            onSnap={onSnap}
            // FIELD DAY IS ALL-MODE, AND PSK IS ITS DIGITAL CLASS. Non-null `snap.fieldDay`
            // (the master switch, gated engine-side on `fd_active`) flips this strip to the
            // class/section exchange and routes the contact to the CONTEST log — the only
            // log that scores it, claims its section and reaches Cabrillo. Phone and CW have
            // passed these since Field Day went all-mode; PSK was rendered without them, so a
            // PSK Field Day contact was worked on the air and scored nothing. The prop rides
            // the snapshot this cockpit already has rather than a new App-level prop.
            fieldDay={snap.fieldDay ?? null}
            scoreChip={false}
            active={active}
            // The SCORING CLASS is DIG (2 points, dupes against the other digital modes);
            // the SUBMODE is the waveform that was actually keyed, so the export says PSK31
            // and not the FT tier the engine would otherwise fill in. Same table as `mode`
            // above — one source for the ADIF token, casual log and contest log alike.
            fdMode="DIG"
            fdSubmode={mode.name}
            recallHost={recallHost}
          />
  )
  const hisCallInput = (
        <input
          className="settings-input rtty-hiscall"
          value={hisCall}
          onChange={(e) => setHisCall(upperTyped(e.target))}
          placeholder={t('psk.hisCall.placeholder')}
          aria-label={t('psk.hisCall.aria')}
          autoComplete="off"
          spellCheck={false}
        />
  )
  const fixedControls = (
        <PskMacroSetSwitch
          set={macroSet}
          customized={slots.some((s) => s.custom)}
          confirming={confirmSetReset}
          onConfirming={setConfirmSetReset}
          onSwitch={switchMacroSet}
          onReset={resetMacroSet}
        />
  )
  const macroKeys = (
      <MacroBank
        label={t('psk.macros.aria')}
        gridClass="cw-macros rtty-macros psk-macros dock-fkeys"
        bankClass={`cw-macros macro-bank macro-bank-shared-${slots.length} psk-macros`}
        quadClass="rtty-macros"
      >
        {slots.map((slot) => (
          <PskMacroButton
            key={slot.key}
            slot={slot}
            editing={editing === slot.key}
            title={macroTitle(slot.text, slot.key)}
            onSend={() => sendMacro(slot)}
            onEdit={(focus) => openEditor(slot.key, focus)}
          />
        ))}
      </MacroBank>
  )
  const editorEl = editing ? (
        <PskMacroEditor
          key={editing}
          slot={slots.find((s) => s.key === editing)!}
          left={editorLeft}
          saving={savingMacros}
          focus={editorFocus}
          onSave={(label, message) =>
            void saveMacro(slots.find((s) => s.key === editing)!, label, message)
          }
          onSendOnce={(message) => sendOnce(editing, message)}
          onCancel={closeEditor}
          onReset={() => void resetMacro(editing)}
        />
  ) : null
  // THE TX LINE — RTTY's, fed PSK's state; display only (it starts and stops nothing).
  const txLine = <KeyboardTxLine tx={psk} title={t('psk.txline.title')} />
  const composeAndSend = (
    <>
        <input
          ref={composeRef}
          className="settings-input cw-type"
          value={text}
          onChange={(e) => {
            if (!latched) setText(e.target.value)
          }}
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return
            e.preventDefault()
            if (latched) {
              // Latched, Enter is a NEW LINE on the air (CR LF — both are in
              // the varicode table), not a send: the transmitter is already up.
              setText('')
              void withErrorToast(() => pskType('\r\n'), t('psk.type.failed')).then((s) => {
                if (s) setPsk(s)
              })
            } else {
              sendTyped()
            }
          }}
          placeholder={
            latched ? t('psk.compose.placeholder.latched') : t('psk.compose.placeholder')
          }
          autoComplete="off"
          spellCheck={false}
          aria-label={t('psk.compose.aria')}
        />
        <button
          type="button"
          className="cw-send-btn"
          onClick={sendTyped}
          disabled={latched || !text.trim()}
        >
          {t('psk.compose.send.label')}
        </button>
    </>
  )
  const sendStops = (
        <span className="rtty-send-stops">
          {/* ⚠️ NOT MIGRATED — the continuous-TX latch is a transmit-path control, and its
              tooltip is the wording that states what clicking it off does NOT do (it lets
              what was typed finish keying). Label and tooltips move with the stop line. */}
          <button
            type="button"
            className={`cw-macro rtty-tx-latch psk-tx-latch send-row-stop${latched ? ' on' : ''}`}
            aria-pressed={latched}
            onClick={toggleLatch}
            title={
              latched
                ? 'Continuous TX ON — the transmitter stays keyed and idles on PSK reversals; type and it goes out as you type. Click to stop transmitting once what you have typed has gone out. (Stop TX or Esc cuts immediately.)'
                : 'Continuous TX — key up and stay keyed, then type into the live transmission (the classic PSK31 ragchew flow), instead of pressing Enter for every line'
            }
          >
            <span className="cw-macro-key">TX</span>
            <span className="cw-macro-label">{latched ? 'On air' : 'Continuous'}</span>
          </button>
          {/* ⚠️ NOT MIGRATED — the Esc/Stop macro is on PSK's stop-line census and is found by
              ACCESSIBLE NAME by components/stop-line.test.tsx (/^esc\s*stop$/i). Both spans and
              the tooltip move in the transmit-path batch, with that sweep re-run. */}
          <button
            type="button"
            className="cw-macro rtty-stop psk-stop send-row-stop"
            data-stop-control="esc-stop"
            onClick={stop}
            // `sending || latched`, NOT `sending` alone — RTTY's rule: this is on
            // the PSK stop-line census, and it must be live from the instant the
            // latch goes up, before the first chunk is keyed.
            disabled={!(sending || latched)}
            title="Stop PSK — abort the transmission in progress, drop anything queued, unkey"
          >
            <span className="cw-macro-key">Esc</span>
            <span className="cw-macro-label">Stop</span>
          </button>
        </span>
  )
  const rfScopeEl = (
        <RfScopePane
          closeProps={closeProps('rfScope')}
          dialMhz={snap?.radio.dialMhz ?? 0}
          keyed={sending || latched || (snap?.radio.tuning ?? false)}
          theme={theme}
          active={active}
          privilegeMode={snap?.radio.operatingMode}
        />
  )
  const waterfallEl = psk ? (
        <Waterfall
          stripRef={wfRef}
          {...closeProps('scope')}
          paneTitle={pskPanelLabels().scope}
          zoomKey="nexus.waterfall.psk.zoom"
          theme={theme}
          active={active}
          rowMs={50} // live band instrument — rig-scope cadence (the RTTY value)
          // NO `txHolds` — RTTY's ruling: a latched over runs to the 10-minute
          // ceiling and a picture that stops would read as a dead waterfall.
          transmitting={snap?.radio.transmitting ?? false}
          passbandHz={snap?.radio.filterWidthHz ?? null}
          passbandMode={snap?.radio.rigMode || snap?.radio.sideband}
          // #230, RTTY's reason: the slot flag never sees a PSK over — and a tune carrier
          // holds the picture exactly as an over does (see RttyCockpit's note).
          keyed={sending || latched || (snap?.radio.tuning ?? false)}
          rxOffsetHz={centerHz}
          txOffsetHz={0}
          cursors={[{ hz: centerHz, color: 'var(--rx)', label: 'RX' }]}
          hint={t('psk.waterfall.hint')}
          onTune={(hz) => void pskNet(hz).then(setPsk).catch(() => {})}
        />
  ) : null

  // ── PSK IN ITS BOARD FRAME (`framed`: the main window's PSK screen) ─────────────────────────────────────────────
  // RTTY's frame without the sequencer and the tuning scope. What moved, and only moved: the sub-mode, its Rev and the
  // badge to the radio line; RF power and the meters to the strip's METERS cell; the rotor to ROTOR; the keyer error
  // and the drive hint to NOTE (an alarm outranks both); the log form to the dock's log box. The keys, Their call,
  // compose, Send, the latch, Esc Stop and every handler are where and what they were.
  if (framed) {
    const panes: DigitalFramePanes = {
      radioLine: snap ? (
        <DigitalLine
          screen="psk"
          band={
            onSetFrequency ? (
              <FrequencyControl channels={plan} dialMhz={snap.radio.dialMhz} band={snap.radio.band} mode={snap.radio.sideband} variant="compact" showReadout={false} showModeToggle={false} onSet={onSetFrequency} />
            ) : (
              <span className="cockpit-ph-pill" title={t('psk.header.band.title')}>
                {bandLabelForMhz(snap.radio.dialMhz) || '— band —'}
              </span>
            )
          }
          mode={
            <>
              <span className="cw-mode-badge" title={`${mode.name} — ${mode.hint}`}>
                {`${mode.name} · ${mode.baud} ${BAUD_SYMBOL}`}
              </span>
              {PSK_MODES.length > 1 ? (
                <select className="settings-input psk-mode-select" value={modeSlug} onChange={(e) => setMode(e.target.value, reverse)} aria-label={t('psk.header.mode.aria')}>
                  {PSK_MODES.map((m) => (
                    <option key={m.slug} value={m.slug} title={m.hint}>
                      {m.name}
                    </option>
                  ))}
                </select>
              ) : null}
              {modeSlug === 'qpsk31' && (
                <button type="button" className={`rtty-arm psk-rev${reverse ? ' on' : ''}`} aria-pressed={reverse} onClick={() => setMode(modeSlug, !reverse)} title={reverse ? t('psk.rev.on.title') : t('psk.rev.off.title')}>
                  {reverse ? t('psk.rev.on.label') : t('psk.rev.off.label')}
                </button>
              )}
            </>
          }
          dial={<CockpitDial radio={snap.radio} onSnap={onSnap} onCommitDial={onSetFrequency ? commitDial : undefined} digitTune={onSetFrequency != null} wheelSensitivity={wheelSensitivity} />}
        />
      ) : null,
      waterfall: built('scope') ? waterfallEl : null,
      rfScope: built('rfScope') ? rfScopeEl : null,
      pskStream: built('stream') ? (
        <CockpitPaneFrame title={t('psk.pane.stream.title')} paneId="stream" {...closeProps('stream')}>
          <div className="cw-decode psk-stream" title={t('psk.stream.title')}>
            <div className="cw-decode-head">
              <span className="cw-decode-label">{RX_PLATE}</span>
              {armBtn}
              {afcBits}
              {clearBtn}
            </div>
            {streamText}
          </div>
        </CockpitPaneFrame>
      ) : null,
      // The log form's own card (LogEntry `recallHost`): the same card from the same state, drawn here.
      recall: (
        <CockpitPaneFrame title={t('operate.panel.recall')} paneId="recall" fit="content">
          <div className="digital-card-host" ref={setCardHost} />
        </CockpitPaneFrame>
      ),
      spotsBoard:
        snap && spotsFeed ? (
          <CockpitPaneFrame title={t('phone.pane.spots.title')} paneId="spotsBoard">
            <div className="np-pane">
              <SpotsPanel {...spotsFeed.board} spots={spotsFeed.rows} pane={{ scope: PSK_SPOTS_SCOPE, modes: PSK_SPOT_MODES, band: snap.radio.band }} fieldDay={snap.fieldDay ?? null} />
            </div>
          </CockpitPaneFrame>
        ) : null,
      neededBoard: neededBoard ? (
        <CockpitPaneFrame title={t('phone.pane.needed.title')} paneId="neededBoard">
          <div className="np-pane">
            <NeededPanel {...neededBoard} pane={{ filterKey: PSK_NEEDED_FILTERS, modes: PSK_NEEDED_MODES }} />
          </div>
        </CockpitPaneFrame>
      ) : null,
      recent: snap && built('recent') ? <RecentQsosFrame close={closeProps('recent')} logTick={snap.logTick} active={active} onOpen={onOpenLogbook} /> : null,
      stats: snap && built('stats') ? <CallStatsFrame close={closeProps('stats')} call={statsCall} band={snap.radio.band} mode={mode.name} logTick={snap.logTick} newModeByClass={snap.newModeByClass} /> : null,
    }
    const strip = snap ? (
      <DigitalStrip
        screen="psk"
        narrowExtras="dock"
        active={active}
        radio={snap.radio}
        onStopTx={stop}
        onSetTxEnabled={onSetTxEnabled}
        onTune={(on) => {
          void setTune(on).then((s) => onSnap?.(s)).catch((e) => pushToast(String(e), 'error'))
        }}
        onAtuTune={() =>
          void atuTune()
            .then((s) => onSnap?.(s))
            .catch((e) => pushToast(String(e), 'error'))
        }
        onAtuBypass={() =>
          void atuBypass()
            .then((s) => onSnap?.(s))
            .catch((e) => pushToast(String(e), 'error'))
        }
        alarm={<TxAlarmBanner alarms={snap.txAlarms} onSnap={onSnap} />}
        out={txLine}
        note={
          psk?.keyerError ? (
            <span role="alert">⚠ {psk.keyerError}</span>
          ) : snap.fieldDay ? (
            <ContestScoreChip place="head" fieldDay={snap.fieldDay} />
          ) : (
            <span className="psk-drive-hint" title={t('psk.drive.title')}>
              {t('psk.drive.text')}
            </span>
          )
        }
        power={<CockpitPower power={pskPower(snap)} />}
        meters={<TxMeters radio={snap.radio} strip digital />}
        rotor={<RotorStrip active={active} onOpenSettings={onOpenSettings} targetCall={settledHisCall || null} onPointAt={rotorPointAt()} />}
      />
    ) : (
      <div className="cockpit-txstrip" />
    )
    return (
      <DigitalFrameProvider panes={panes}>
        <BoardFrame
          frame="psk"
          board={board}
          factory={ownBoard == null}
          catalog={WIDGET_CATALOG}
          renderWidget={(ctx) => renderDigitalWidget(ctx, 'psk')}
          tabLabel={digitalTabLabel}
          headDivider
          strip={strip}
          dock={
            <KeyboardDock
              screen="psk"
              narrow={
                snap ? (
                <>
                  <DigitalMeters radio={snap.radio} power={<CockpitPower power={pskPower(snap)} />} meters={<TxMeters radio={snap.radio} strip digital />} />
                  <RotorStrip active={active} onOpenSettings={onOpenSettings} targetCall={settledHisCall || null} onPointAt={rotorPointAt()} />
                </>
                ) : undefined
              }
              keys={macroKeys}
              keyCount={slots.length}
              fixed={fixedControls}
              send={
                <>
                  {hisCallInput}
                  {composeAndSend}
                  {sendStops}
                </>
              }
              sendClass="cw-send cw-send-wrap"
              log={snap ? <DockLog pinned={snap.fieldDay != null}>{logEntry(snap, cardHost)}</DockLog> : undefined}
              editor={editorEl}
              editing={editing != null}
              dockRef={(el) => {
                dockRef.current = el
              }}
            />
          }
        />
        <DigitalBoardTools
          active={active}
          control={digitalBoard.control(board)}
          panels={
            host && panels ? (
              <PanelsMenu
                items={host.menuItems}
                onToggle={(id, show) => digitalBoard.api(panels).setPanelState(id as PskPanelId, show ? 'docked' : 'removed')}
                onUndo={panels.undo}
                canUndo={panels.canUndo}
                onReset={() => digitalBoard.reset(panels.reset)}
                stopRoot='main.board-frame[data-frame="psk"]'
              />
            ) : undefined
          }
        />
      </DigitalFrameProvider>
    )
  }

  return (
    <main className="layout single psk-cockpit">
      {snap && (
        <CockpitHeader
          pinned
          snap={snap}
          onSnap={onSnap}
          power={pskPower(snap)}
          modeIndicator={
            <>
              {/* The sub-mode NAME and its one-line hint come from `pskModes.ts` and move
                  with that module; here they are values. */}
              <span
                className="cw-mode-badge"
                title={`${mode.name} — ${mode.hint}`}
              >
                {`${mode.name} · ${mode.baud} ${BAUD_SYMBOL}`}
              </span>
              {PSK_MODES.length > 1 ? (
                <select
                  className="settings-input psk-mode-select"
                  value={modeSlug}
                  onChange={(e) => setMode(e.target.value, reverse)}
                  aria-label={t('psk.header.mode.aria')}
                >
                  {PSK_MODES.map((m) => (
                    <option key={m.slug} value={m.slug} title={m.hint}>
                      {m.name}
                    </option>
                  ))}
                </select>
              ) : null}
              {/* QPSK31 is sideband-SENSITIVE (the ±90° rotations mirror on
                  LSB, where BPSK's 0/180 don't care) — the selector-adjacent
                  Rev toggle flips the demod's AND the modulator's rotation
                  sense. Normal = USB, the Keyboard section's convention. */}
              {modeSlug === 'qpsk31' && (
                <button
                  type="button"
                  className={`rtty-arm psk-rev${reverse ? ' on' : ''}`}
                  aria-pressed={reverse}
                  onClick={() => setMode(modeSlug, !reverse)}
                  title={reverse ? t('psk.rev.on.title') : t('psk.rev.off.title')}
                >
                  {reverse ? t('psk.rev.on.label') : t('psk.rev.off.label')}
                </button>
              )}
              {sending && (
                // ⚠️ NOT MIGRATED, and it is the transmit-path deferral, not an oversight:
                // this tooltip states what Stop TX does to an over in flight. It moves with
                // the stop controls, in the transmit-path batch, with the sweeps re-run.
                <span className="rtty-tx-pill" title="PSK transmission on the air (Stop TX aborts)">
                  {TX_PLATE}
                </span>
              )}
            </>
          }
          bandControl={
            onSetFrequency ? (
              <FrequencyControl
                channels={plan}
                dialMhz={snap.radio.dialMhz}
                band={snap.radio.band}
                mode={snap.radio.sideband}
                variant="compact"
                showReadout={false}
                showModeToggle={false}
                onSet={onSetFrequency}
              />
            ) : (
              <span className="cockpit-ph-pill" title={t('psk.header.band.title')}>
                {bandLabelForMhz(snap.radio.dialMhz) || '— band —'}
              </span>
            )
          }
          onCommitDial={onSetFrequency ? commitDial : undefined}
          digitTune={onSetFrequency != null}
          wheelSensitivity={wheelSensitivity}
          actions={
            host && panels ? (
              <PanelsMenu
                items={host.menuItems}
                onToggle={(id, show) => panels.setPanelState(id as PskPanelId, show ? 'docked' : 'removed')}
                onUndo={panels.undo}
                canUndo={panels.canUndo}
                onReset={panels.reset}
              />
            ) : undefined
          }
        >
          {/* THE ROTOR STRIP, RTTY's placement and wiring (see there): the header's own control
              cluster, `active` because this cockpit stays mounted while hidden, and → CALL at the
              dock's Call box, settled. Its ■ stops the rotator, never a transmission. */}
          <RotorStrip
            active={active}
            onOpenSettings={onOpenSettings}
            targetCall={settledHisCall || null}
            onPointAt={rotorPointAt()}
          />
        </CockpitHeader>
      )}

      {/* THE BAND WATERFALL — ⊞-hideable, the RTTY shape (`.psk-cockpit .waterfall-wrap`
          shares its strip CSS). It hosts no stop control and no sender: the single cursor
          marks where the decoder listens AND where TX transmits (the transceive
          convention), and a click NETS THE DECODER (pskNet — engine RX state), never the
          rig. Its divider (layout L6, RTTY's) sits under it and sets its height, stored per
          surface; hiding the strip takes the divider with it and hands the height to the pane
          region below, the shell's grower. */}
      {psk && shown('scope') && (
        <>
        {waterfallEl}
        {/* `--rtty-wf-h`: PSK's strip rides RTTY's rule (styles.css), and the variable is this
            shell's own, so the one name serves both. */}
        <PaneSeam
          axis="y"
          varName="--rtty-wf-h"
          strip={wfRef}
          storageKey="nexus.split.psk.waterfall"
          min={WATERFALL_SPLIT_MIN}
          max={WATERFALL_SPLIT_MAX}
          defaultPct={25}
          label={t('psk.waterfall.splitter.label')}
        />
        </>
      )}

      {/* THE TX STRIP — FT's cluster under the waterfall (2026-10-01): the TX-enable
          latch, Tune, the rig's ATU and Stop TX, sticky so they never leave the window. A shell
          child with no ⊞ id, so hiding the waterfall leaves it directly under the header.
          TUNE — a steady carrier, which in PSK is how you set the drive in the header: key it,
          wind the power up until ALC just starts to move, back off. It is also a stop control
          (it stops the carrier it started), so it is on this cockpit's stop-line census and its
          sweep; the engine's MAX_TUNE_MS ceiling bounds it either way. The rig's ATU renders
          only when the rig reports a tuner, and a refusal comes back as the backend's reason. */}
      {snap && (
        <CockpitTxStrip
          alarm={<TxAlarmBanner alarms={snap.txAlarms} onSnap={onSnap} />}
          radio={snap.radio}
          onStopTx={stop}
          onSetTxEnabled={onSetTxEnabled}
          onTune={(on) => { void setTune(on).then((s) => onSnap?.(s)).catch((e) => pushToast(String(e), 'error')) }}
          onAtuTune={() =>
            void atuTune()
              .then((s) => onSnap?.(s))
              .catch((e) => pushToast(String(e), 'error'))
          }
          onAtuBypass={() =>
            void atuBypass()
              .then((s) => onSnap?.(s))
              .catch((e) => pushToast(String(e), 'error'))
          }
          meters={chrome.wide ? <TxMeters radio={snap.radio} strip digital /> : undefined}
        />
      )}

      {psk?.keyerError && (
        <div className="cw-keyer-warn" role="alert">
          ⚠ {psk.keyerError}
        </div>
      )}

      {/* THE PANE REGION — RTTY's: the shell contract's one `.cockpit-panes` region with a single
          column (the RF scope pane, the stream, the log strip, the Stats pane, in the order they always
          stood). One column group, so it fills at every width (useRegionCols `oneGroup`), and the
          region, not the shell, takes the deficit until its own floor. */}
      <div className="cockpit-panes" ref={panesRef}>
      <div className="cockpit-col">
      {/* THE RF SCOPE PANE — RTTY's placement and reasons: the radio's own panadapter, hidden until
          ticked, a fill frame first in the region under the TX strip, display only (THE STOP LINE). */}
      {shown('rfScope') && rfScopeEl}

      {/* THE DECODED STREAM — a fill frame in the region's column, transcript scrolling inside. Every control in the head is a DECODER control
          (arm / re-acquire / clear) — none touches PTT.
          NO `weight`, deliberately: since #159 there is a second fill frame below it (the log
          strip), and the share that matters is declared THERE, measured. See that frame. */}
      {shown('stream') && (
        <CockpitPaneFrame
          title={t('psk.pane.stream.title')}
          paneId="stream"
          split={streamLogPair ? STREAM_LOG_SPLIT : undefined}
          share={streamShare != null ? streamShare * STREAM_LOG_SPLIT : undefined}
          paneRef={streamFrameRef}
          {...closeProps('stream')}
        >
          <div className="cw-decode psk-stream" title={t('psk.stream.title')}>
            <div className="cw-decode-head">
              <span className="cw-decode-label">{RX_PLATE}</span>
              {armBtn}
              {afcBits}
              {clearBtn}
            </div>
            {streamText}
          </div>
        </CockpitPaneFrame>
      )}

      {/* THE LOG STRIP (#159 — "PSK has no LOG button"). The CW and Phone cockpits have
          carried this exact component since the pane-grid overhaul; PSK shipped without any
          in-cockpit log path at all, so a PSK31 ragchew had to be written down and re-typed
          in the Logbook afterwards. Modelled on CW/Phone, which is the only place this shape
          exists — RTTY looks similar and is NOT the model: it logs through its auto-sequencer
          and has no strip.

          NOT ⊞-REMOVABLE, and it renders as the region column's frame after the stream. `paneId` is a
          test/pop-out handle, not a vocabulary id: PSK's vocabulary is {scope, stream}, so
          this pane has no menu entry and no ✕ (CockpitPaneFrame: "a pane with no id in the
          view's vocabulary stays put"). It hosts no stop control either — every one of those
          is in the header or the dock below, exactly where the stop-line sweep looks for them.

          `titled={false}`: the frame head already says it, and the strip's own <h2> would say
          it twice — the same reasoning as the CW/Phone log panes. The head is `psk.pane.log.title`
          rather than the strip's own `logEntry.title`, so this pane is named with the ONE word
          CW and Phone use for the same pane instead of a second, longer name for it.

          FILL, NOT `fit="content"`, and `weight={1.5}` — BOTH MEASURED in a real layout engine
          (headless Chrome against this sheet; jsdom lays nothing out and cannot answer either
          question). The numbers, at the sweep sizes:
            · The strip needs 296 px of pane height for its commit row — the Log button — to be
              on screen without scrolling the pane. That figure is what picks the share: at an
              even 1:1 the pane is 292 px at 1920×1080 and the button misses the fold by FOUR
              pixels, which on the one ticket that is about a missing Log button is the whole
              defect again. 1.5 gives it 350 px there (visible, ~50 px of margin), 518 px at
              1440p where the pane stops scrolling altogether, and the stream still keeps 234 px
              of transcript under a 238 px waterfall.
            · `fit="content"` was measured and REFUSED: the strip is 488 px with a recall card
              open, which leaves the stream under its 10em `--cockpit-fill-min` floor and pushes
              the SHELL onto its deficit valve in the ordinary case — a valve that is meant for
              genuine deficit, not for every window. Fill keeps the deficit inside the panes.
            · At the 1024×768 supported floor neither can win: 340 px for two panes that want
              296 + 140. Both scroll internally, the shell does NOT, the TX dock stays sticky
              and on screen, and nothing is trapped. Same at 175 % pinned zoom, except there the
              shell valve does engage — by design — and the dock still parks in the scrollport,
              so the stop line holds at magnification. */}
      {streamLogPair && panels && (
        <PaneSeam
          above={streamFrameRef}
          below={logFrameRef}
          varName="--pane-share"
          scale={STREAM_LOG_SPLIT}
          onCommit={(stream) => panels.setShares({ stream })}
          onReset={() => panels.setShares({ stream: null })}
          label={t('psk.seam.streamLog.label')}
          className="in-column"
        />
      )}
      {snap && (
        <CockpitPaneFrame
          title={t('psk.pane.log.title')}
          paneId="log"
          // The contest score chip rides in this head: the strip below has no room left for it.
          actions={snap.fieldDay ? <ContestScoreChip place="head" fieldDay={snap.fieldDay} /> : undefined}
          weight={1.5}
          split={streamLogPair ? STREAM_LOG_SPLIT : undefined}
          share={streamShare != null ? (2 - streamShare) * STREAM_LOG_SPLIT : undefined}
          paneRef={logFrameRef}
        >
          {logEntry(snap)}
          {/* THE RECENT CONTACTS PANE (RecentQsosPane), inside the log strip's frame under the form: the
              last few contacts, a row a click into the Logbook's editor. It takes only the room the form
              leaves. No stop control, nothing sent. */}
          {shown('recent') && (
            <RecentQsosFrame close={closeProps('recent')} logTick={snap.logTick} active={active} onOpen={onOpenLogbook} />
          )}
        </CockpitPaneFrame>
      )}

      {/* THE STATS PANE (CallStatsPane), under the log strip: what the log holds for the call typed
          there. A third frame, content-height, so it takes from the two above only what it shows;
          it ships hidden here, where the two are already short of room at the supported floor
          (the measured table above), one tick away in ⊞ Panels. No stop control, nothing sent. */}
      {snap && shown('stats') && (
        <CallStatsFrame close={closeProps('stats')} call={statsCall} band={snap.radio.band} mode={mode.name} logTick={snap.logTick} newModeByClass={snap.newModeByClass} />
      )}
      </div>
      </div>

      {/* TX DOCK — the macros (each a one-click transmit), the continuous-TX latch, Stop
          and the compose bar, pinned OUTSIDE any pane so nothing can scroll them out of
          reach. None of these has an id in the PSK panel vocabulary — for the Esc/Stop
          macro and the TX strip's Stop TX / TX-arm that is THE STOP LINE (they render
          outside every ⊞-removable pane; the sweep in stop-line.test.tsx drives it); for
          the macros and the compose bar it is this cockpit's own choice.

          THE CONTINUOUS-TX (TX) BUTTON IS A SENDER, NOT A STOP — RTTY's ruling verbatim:
          clicking it off lets what was typed finish keying. The immediate cuts each also
          drop the latch: Stop TX, the Esc/Stop macro (disabled={!(sending || latched)},
          live from the instant the latch goes up), the TX-enable latch, and Esc
          (keyboard-only, census-only). A FIFTH stop reaches a latched over with no
          control pressed: the engine's per-tick gate re-check, which unkeys within one
          tick on a section change, a QSY out of privileges, a tune, or a radio handoff. */}
      <div className="cockpit-txdock" ref={(el) => {
        dockRef.current = el
      }}>
      {/* THE KEYS AND THE FIXED ROW, which share one line where the dock is wide enough for
          both and fold into two where it is not. RTTY's `.rtty-dock-keys` structure and its
          class names verbatim — the eight-key row was measured in a real browser there, and
          jsdom cannot see layout, so PSK inherits the measured result rather than a guess. */}
      <div className="rtty-dock-keys psk-dock-keys">
      {/* THE KEYS, in keyboard order, eight across at every width but the narrowest — or, at 12
          or 16 (Settings ▸ PSK ▸ Macro keys), in groups of four that wrap by width (`MacroBank`,
          RTTY's). Senders, every one — the rule is indifferent to senders, and none of them may
          be captioned as a stop (the editor refuses it). Default Mac keyboards eat bare F-keys as
          media keys, so each key's tooltip carries the cure there. */}
      {macroKeys}

      {/* THE FIXED ROW: the Call box and the set switch (the latch and Esc/Stop stand in the send
          row below, the dock's keep row). */}
      <div className="rtty-dock-row psk-dock-row">
        {hisCallInput}
        {fixedControls}
      </div>
      </div>

      {/* THE EDITOR — out of flow, standing on the dock's top edge over the key it edits, so it
          moves and covers no control in the dock; non-modal, so Stop TX in the TX strip stays one
          click away. Esc is decided by the cockpit's keyboard handler above, never here. */}
      {editorEl}

      <div className="cw-send cw-send-wrap cockpit-txdock-keep">
        {/* THE TX LINE: what this station is sending, in the compose row as RTTY's is — the dock
            gains no height. Display only; see KeyboardTxLine. */}
        {txLine}
        {composeAndSend}
        {/* THE STOPS — the latch and Esc/Stop at the right end of the send row, RTTY's arrangement and
            reason: this is the dock's keep row, the one row still parked while the dock is folded. */}
        {sendStops}
      </div>

      {/* THE DRIVE HINT (the plan's ALC sentence): PSK31's shaped envelope IS the
          signal — a rig's ALC flattening it back to constant amplitude regenerates
          the splatter (IMD) the shaping removed. Nexus already transmits at a modest
          default drive; this line is the operator's half. No auto-ALC, on purpose. */}
      <div className="psk-drive-hint" title={t('psk.drive.title')}>
        {t('psk.drive.text')}
      </div>
      </div>
    </main>
  )
}
