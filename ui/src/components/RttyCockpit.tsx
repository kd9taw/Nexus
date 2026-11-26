// ⚠️ THIS FILE IS ON THE **PARTIAL** LIST (i18n/hardcoded-strings.test.ts), and for one
// reason only: four controls that STOP a transmission are still written in English here —
// the dock's Esc/Stop macro, the auto-sequencer's Abort, the `stream` pane's Auto toggle
// (its off-click aborts the QSO and unkeys) and the continuous-TX latch, plus the TX pill's
// tooltip, which is the wording that states what Stop TX does to an over in flight. Those
// move in the transmit-path batch, with the stop-line sweeps re-run. Everything else is in
// the catalog under `rtty.*`; the baud, shift, tone and AFC figures and the mode/direction
// plates are invariant tokens and stay in the code. The F-key macro sets (their texts are
// invariant too) live in `features/rttyMacros.ts`, and their buttons and editor in the migrated
// `RttyMacroEditor.tsx`.
import { useEffect, useMemo, useRef, useState } from 'react'
import type { AppSnapshot, BandChannel, KeyboardMacroProfile, RttyState, Settings } from '../types'
import { isOnAir } from '../types'
import { CockpitDial, CockpitHeader, CockpitPower, type CockpitHeaderPower } from './CockpitHeader'
import { BoardFrame } from '../features/boards/BoardFrame'
import { WIDGET_CATALOG } from '../features/widgets/registry'
import { DigitalFrameProvider, type DigitalFramePanes } from '../features/widgets/digital/digitalFrame'
import { RTTY_BOARD, digitalBoardShown, digitalTabLabel, renderDigitalWidget } from '../features/widgets/digital/digitalBoards'
import { DigitalMeters, DigitalStrip } from './DigitalStrip'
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
import { LogEntry } from './LogEntry'
import { CallStatsFrame } from './CallStatsPane'
import { RecentQsosFrame } from './RecentQsosPane'
import { ContestScoreChip } from './ContestScoreChip'
import { RotorStrip } from './RotorStrip'
import { rotorPointAt } from './rotorPointAt'
import { RttyMacroButton, RttyMacroEditor, RttyMacroSetSwitch, isEmptyRttySlot } from './RttyMacroEditor'
import { MacroBank, type MacroEditorFocus } from './MacroEditor'
import { dockMacroKey, macroCount, macroEditChordKey, macroKeyCaption } from '../features/macroSets'
import { PanelsMenu } from './PanelsMenu'
import { panelHost } from '../features/panelHost'
import { RTTY_PANEL_IDS, RTTY_PANELS, type RttyPanelId, type PanelLayoutApi } from '../features/panelState'
import { FrequencyControl } from './FrequencyControl'
import { Waterfall } from './Waterfall'
import { RfScopePane } from './RfScopePane'
import { RttyTuningScope } from './RttyTuningScope'
import { useRegionCols } from '../useRegionCols'
import {
  atuBypass,
  atuTune,
  getLicensedBandPlan,
  getRttyState,
  getSpectrumRow,
  haltTx,
  rttyAfcReset,
  rttyArm,
  rttyAutoAbort,
  rttyAutoArm,
  rttyAutoAnswer,
  rttyAutoCq,
  rttyClear,
  rttyNet,
  rttySend,
  rttySetAuto,
  rttySetLatched,
  rttyStop,
  rttyType,
  setRfPower,
  setRttyMacros,
  setTune,
} from '../api'
import { bandLabelForMhz } from '../band'
import { contestDomain } from '../features/contestDomains'
import { grabAt } from '../features/rttyGrab'
import { findTonePair } from '../features/rttyAutoTune'
import {
  RTTY_WATERFALL_SPANS,
  RTTY_WATERFALL_SPEEDS,
  coerceRttySpeed,
  isRfScopeSource,
  traceContrast,
  type RttyWaterfallSpeed,
} from '../waterfall'
import type { WaterfallTag } from './Waterfall'
import { NO_TAGS, tagOpacity, trackTags } from '../features/rttyCallTags'
import { contestDupe } from '../features/contestDupe'
import { surfaceGet, surfaceSet } from '../features/windowScope'
import { esmLitKeys, useEsmHost, type EsmMessage, type EsmSetting } from '../features/esmHost'
import { RTTY_SET_ROLES, esmRoles } from '../features/esmRoles'
import { EsmPlate } from './EsmPlate'
import {
  expandRttyMacro,
  frameForAir,
  resolveRttySet,
  rttySetId,
  withRttyEntry,
  withRttySetReset,
  type RttyMacroKey,
  type RttyMacroSlot,
  type RttySetId,
} from '../features/rttyMacros'
import { pushToast, withErrorToast } from '../toast'
import { patchSettings } from '../settings/patch'
import { RttyBaudPicker } from './RttyBaudPicker'
import { pollSingleFlight } from '../singleFlight'
import { IS_MAC, FN_KEY_HINT } from '../platform'
import { usePinnedScroll } from '../usePinnedScroll'
import { t } from '../i18n'
import { showWhenDriving } from '../features/drivingRefusal'
import { useEscStop } from '../useEscStop'

interface Props {
  /** Open the Logbook filtered to a callsign (#192) — handed to the log strip's recall card,
   *  whose previous-contact rows become clickable when it is present. Omitted ⇒ inert rows. */
  onOpenLogbook?: (call: string, id?: string | null) => void
  /** The call in this cockpit's log strip, for the Rotor box beside it (LogEntry `onEntryCall`). */
  onEntryCall?: (call: string) => void
  /** Live snapshot — may be absent while the app is still connecting; the shell
   * (stream / macros / compose) renders without it, only the header needs it. */
  snap?: AppSnapshot | null
  /** Apply a snapshot returned by a command without waiting for the poll. */
  onSnap?: (snap: AppSnapshot) => void
  /** True when RTTY is the visible view. The cockpit stays MOUNTED in its
   * keep-alive host across navigation (the backend decode ring keeps
   * accumulating either way); this flag pauses the display poll while hidden —
   * the same gate the FT8 cockpit uses for its render loop. */
  active?: boolean
  /** QSY to a band-plan channel (the shared App setFrequency path). */
  onSetFrequency?: (dialMhz: number, band: string, mode: string) => void
  /** Arm/disarm TX (WSJT-X "Enable Tx") — the header pill becomes the arm control, since the
   * TopBar's Enable-Tx is hidden with the digital chrome in this view. */
  onSetTxEnabled?: (on: boolean) => void
  /** Light/dark theme — passed straight through to the waterfall colormap.
   * Optional (defaults to dark) so non-theme-aware callers/tests don't have to thread it. */
  theme?: string
  /** Wheel sensitivity (Settings) — how much scroll one tuning step costs on the readout. */
  wheelSensitivity?: number
  /** Panel visibility record — host-owned (App) so it survives remounts. Optional: without it
   *  the decode stream shows and there's no ⊞ menu. */
  panels?: PanelLayoutApi<RttyPanelId>
  /** The persisted macros (App's settings mirror), for the F-key sets in `rttyProfiles` /
   *  `activeRttyProfile`. Passed down rather than fetched here, so this cockpit adds no settings
   *  read of its own. Absent → the built-in sets. */
  macros?: Settings['macros'] | null
  /** The operator's name (Settings ▸ Station), for the `{NAME}` macro token. */
  opName?: string
  /** The engine saved the macro sets: here is the `macros` it now holds, for the mirror. */
  onMacrosSaved?: (macros: Settings['macros']) => void
  /** Open Settings at a section id: the rotor strip's "configured but not answering" chip
   *  opens the Rotator section through it, as it does in the Phone, CW and FT cockpits. */
  onOpenSettings?: (target: string) => void
  /** Enter Sends Message's switch for this cockpit (App, from Settings). Absent on the hosted page. */
  esmSetting?: EsmSetting
  /** Draw RTTY in its board frame (the main window's screen): the board's head and canvas, the cockpit's own strip and
   *  dock round them. Absent: the cockpit as it always was (the pop-out, the hosted page, the tests that mount it). */
  framed?: boolean
}

/** This cockpit's INVARIANT vocabulary — the words that are the mode's own technical
 *  tokens rather than prose, gathered here so the i18n guard reads them as the deliberate
 *  constants they are: the mode name in the badge, the RX/TX direction plates, and the
 *  Q-code the auto-sequencer's CQ button is named for. */
const RTTY = 'RTTY'
/** Where the waterfall's speed is kept, per surface like its span, flow and 3D. */
const RTTY_WF_SPEED_KEY = 'nexus.rtty.waterfall.speed'
/** Baud · shift as the badge prints them before the decoder has answered — the HF standard
 *  pair, figures and unit both, so it is a token exactly as the live reading is. */
const DEFAULT_TONES = '45.45 · 170 Hz'
const RX_PLATE = 'RX ▼'
const TX_PLATE = 'TX ▲'
/** The TX line's plate before anything has gone out this session — the direction token
 *  without the on-air arrow. */
const TX_IDLE = 'TX'
/** How the TX line draws an on-air line break: RTTY's CR LF take air time (every over opens
 *  and closes with them unless Settings ▸ RTTY says otherwise), so a one-line field has to show
 *  where they are. The transcript above is pre-wrap and shows them as the line break they are. LF is drawn as this
 *  glyph and the CR that travels with it as nothing. */
const LINE_BREAK = '↵'
const CQ = 'CQ'
/** The board widget each of RTTY's ⊞ Panels ids shows (the panel record keeps the cockpit's own ids). */
const RTTY_WIDGET_OF: Readonly<Record<RttyPanelId, string>> = {
  scope: 'waterfall',
  rfScope: 'rfScope',
  tuning: 'rttyTuning',
  stream: 'rttyStream',
  recent: 'recent',
  stats: 'stats',
}
/** RTTY's Spots pane in its frame: the spots on the radio's band a keyboard operator works, a skimmer's RTTY decode
 *  ('RTTY') and a human spot in a data segment, which names only its class ('Digital'); the board filters on
 *  `submode ?? mode`, so a skimmer's FT8 decode does not show. Its own copy of the board's session filters; its chips
 *  widen it. */
const RTTY_SPOTS_SCOPE = 'rtty'
const RTTY_SPOT_MODES: readonly string[] = ['RTTY', 'Digital']
/** RTTY's Needed pane's own filter record, and what it opens on while that record is empty: the digital needs. */
const RTTY_NEEDED_FILTERS = 'nexus.rtty.neededFilters'
const RTTY_NEEDED_MODES: readonly ModeClass[] = ['Digital']
/** Where RTTY's head heights are kept, per window. */
const RTTY_HEAD_FILL_KEY = 'nexus.rtty.headFill'
/** The grow a share of 1 stands for in the transcript | log strip pair (layout L6): the mean of
 *  their stock weights, 1 and 1.5. */
const STREAM_LOG_SPLIT = 1.25

/** Display labels for the RTTY removable panels (the ⊞ Panels menu). Resolved when the
 *  menu is BUILT — a module constant would freeze the first locale loaded. */
const rttyPanelLabels = (): Record<RttyPanelId, string> => ({
  // "Waterfall", not "Scope": this strip is a band waterfall carrying the mark/space cursors,
  // and the operator's own word for it here is waterfall. The shared id is `scope` because it
  // is the same ENTRY in every cockpit; only the label is local.
  scope: t('rtty.panel.waterfall'),
  rfScope: t('rfScope.title'),
  tuning: t('rtty.tuning.title'),
  stream: t('rtty.panel.stream'),
  recent: t('recentQsos.pane.title'),
  stats: t('callStats.pane.title'),
})

/** The transcript renderer is SHARED with the PSK cockpit (and every keyboard
 * mode after it) — lifted verbatim to `../transcript` in Keyboard Modes
 * Phase 1. Re-exported here under RTTY's original names so this cockpit's
 * tests and call sites read exactly as they did when it was the only keyboard
 * mode. The full design story (per-character-first, the RTTY_MAX_RUNS cap, the
 * field hang it fixed) lives with the function. */
export { confidenceRuns, TRANSCRIPT_MAX_RUNS as RTTY_MAX_RUNS } from '../transcript'
import { authoredRuns } from '../transcript'
import { upperTyped } from '../typedInput'

/** The character under a point, as an offset into `box.textContent` — or null when nothing
 *  under it is in `box`. The browser's caret hit-test first (`caretPositionFromPoint`, or the
 *  WebKit/Chromium `caretRangeFromPoint`), then the selection the double-click itself just made.
 *  Only the POSITION is taken from any of them: the word is re-derived from the string
 *  (`rttyGrab.ts`), because native word selection stops at the `/` of a compound call. */
function caretOffsetIn(box: HTMLElement, x: number, y: number): number | null {
  const doc = document as Document & {
    caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null
    caretRangeFromPoint?: (x: number, y: number) => Range | null
  }
  const pos = doc.caretPositionFromPoint?.(x, y)
  const range = pos ? null : doc.caretRangeFromPoint?.(x, y)
  const sel = window.getSelection()
  const points: [Node | null | undefined, number][] = [
    [pos?.offsetNode, pos?.offset ?? 0],
    [range?.startContainer, range?.startOffset ?? 0],
    [sel && sel.rangeCount > 0 ? sel.anchorNode : null, sel?.anchorOffset ?? 0],
  ]
  for (const [node, offset] of points) {
    if (!node || !box.contains(node)) continue
    const before = document.createRange()
    before.setStart(box, 0)
    before.setEnd(node, offset)
    return before.toString().length
  }
  return null
}

/** "+12 Hz" (signed) AFC readout. */
function fmtAfc(hz: number): string {
  const r = Math.round(hz)
  return `${r >= 0 ? '+' : ''}${r} Hz`
}

/** Human label for the auto-sequencer's state string (the wire value is the switch's
 *  subject and never moves; only the word the operator reads does). */
function seqLabel(s: string): string {
  switch (s) {
    case 'calling_cq':
      return t('rtty.seq.callingCq')
    case 'answering':
      return t('rtty.seq.answering')
    case 'exchange_sent':
      return t('rtty.seq.exchangeSent')
    case 'confirmed':
      return t('rtty.seq.confirmed')
    case 'done':
      return t('rtty.seq.done')
    default:
      return t('rtty.seq.idle')
  }
}

/** One keyed character as the TX line draws it — see `LINE_BREAK`. */
const txGlyph = (c: string) => (c === '\n' ? LINE_BREAK : c === '\r' ? '' : c)

/** How many already-keyed characters the TX line keeps in front of the keying point: the recent
 *  past of the over, enough to read the call and exchange just sent. The transcript holds all
 *  of it. */
const TX_LINE_KEYED_TAIL = 32

/**
 * THE TX LINE (#379) — "the field that shows what I'm transmitting", at the bottom of the
 * cockpit: the over going out now, or the last one, and how much of it has gone. The report
 * came from a CQ WW RTTY weekend: F-key overs keyed with nothing on screen saying what they
 * said, which is the uncertainty an unanswered call leaves.
 *
 * WHAT IT SHOWS, all of it the engine's (`txText` / `txKeyed` / `txCut`, advanced by the radio
 * loop as each stop bit goes out): the keyed part underlined, whatever is still to go after it
 * — the rest of the over, then continuous TX's type-ahead or queued overs — and, when an over
 * was stopped, what never went out struck through. Underline and strike carry the fact; colour
 * only repeats it. The keyed part is its recent tail (`TX_LINE_KEYED_TAIL`); the rest ellipsizes
 * at the end of the line.
 *
 * ⚠️ NOT A CONTROL. It starts nothing and stops nothing, has no ⊞ id, and sits in the compose
 * row beside the field — sharing a row that is already there, so the dock is no taller.
 * Continuous-TX typing still goes through the compose field alone.
 */
function RttyTxLine({ rtty }: { rtty: RttyState | null }) {
  const chars = Array.from(rtty?.txText ?? '')
  const keyed = Math.min(Math.max(rtty?.txKeyed ?? 0, 0), chars.length)
  const live = rtty?.sending === true || rtty?.latched === true
  const state = live ? 'live' : rtty?.txCut === true ? 'cut' : chars.length > 0 ? 'sent' : 'idle'
  const gone = chars.slice(0, keyed)
  const shown = gone.slice(-TX_LINE_KEYED_TAIL)
  const rest = chars.slice(keyed)
  // Sending → Sent, or Stopped. The header's TX ▲ pill stays THE on-air plate; this one names
  // the line's state, in the on-air red while it is live.
  const plate =
    state === 'live'
      ? t('rtty.txline.sending')
      : state === 'cut'
        ? t('rtty.txline.stopped')
        : state === 'sent'
          ? t('rtty.txline.sent')
          : TX_IDLE
  return (
    <div
      className={`rtty-txline ${state}`}
      role="group"
      aria-label={t('rtty.txline.aria')}
      title={t('rtty.txline.title')}
    >
      <span className="rtty-txline-plate">{plate}</span>
      <span className="rtty-txline-text">
        {state === 'idle' ? (
          <span className="rtty-txline-empty">{t('rtty.txline.empty')}</span>
        ) : (
          <>
            {gone.length > 0 && (
              <span className="rtty-txline-keyed">
                <span className="sr-only">{t('rtty.txline.keyed.sr')} </span>
                {gone.length > shown.length ? '…' : ''}
                {shown.map(txGlyph).join('')}
              </span>
            )}
            {rest.length > 0 && (
              <span className={state === 'cut' ? 'rtty-txline-unsent' : 'rtty-txline-pending'}>
                <span className="sr-only">
                  {state === 'cut' ? t('rtty.txline.unsent.sr') : t('rtty.txline.pending.sr')}{' '}
                </span>
                {rest.map(txGlyph).join('')}
              </span>
            )}
          </>
        )}
      </span>
    </div>
  )
}

/**
 * Does the build KNOW this value to be a member of that domain? The grab's enum test.
 *
 * ⚠️ Deliberately NOT `inDomain`, which the entry strip uses and which answers TRUE for a
 * domain it carries no values for. That is the honest while-typing verdict — an absent value
 * set is no evidence the operator typed something wrong — and it is the wrong polarity for a
 * grab, where it would file the first word double-clicked, a CALLSIGN, as the exchange. A grab
 * fills only what can be recognised; everything else stays the operator's to type.
 */
function knownCode(domain: string | undefined, value: string): boolean {
  return contestDomain(domain)?.codes.has(value.trim().toUpperCase()) ?? false
}

/**
 * RTTY operating cockpit (Digital rail: FT · Tempo · RTTY · SSTV) — live RX
 * (arm the decoder; the tempo_core::rtty demod prints with per-character
 * confidence fading + the acquire-then-freeze AFC readout) and operator-keyed
 * TX (macro row + compose through the AFSK/FSK backend the Settings pick; every
 * send is engine-gated on TX-enable, license privileges and the RTTY section
 * owning the rig — nothing here ever keys on its own). Mounted in a keep-alive
 * host (like Operate) so the decoded stream keeps accumulating while the
 * operator is on another section.
 */
export function RttyCockpit({ snap, onSnap, active = true, onSetFrequency, onSetTxEnabled, theme = 'dark', wheelSensitivity, onOpenLogbook, onEntryCall, panels, macros, opName, onMacrosSaved, onOpenSettings, esmSetting, framed = false }: Props) {
  // md and up, the read-only TX meters in the strip's meters cell (SSTV's, JS8's and Phone's
  // arrangement, #489): the audio drive is set against the radio's ALC, and Po shows the carrier.
  const chrome = useCompactChrome()
  // Panels (Phase 3): the waterfall, the header, the auto-seq strip, the macros and the compose
  // bar are pinned; only the decoded-text stream is removable, filling the space between them.
  // NOT "all TX chrome is pinned" — the `stream` pane hosts the Auto toggle, whose off-click is
  // a real stop (see the pane comment below). What is pinned is this cockpit's stop-line census.
  // THE BOARD IN USE (features/widgets/boardHost): this screen's place shows a board of the operator's own once one is
  // picked; until then the factory board, drawn from this window's record as before. The ⊞ Panels entries that are a
  // widget of the board read and write the board in use (components/digitalScreen `useDigitalBoardInUse`).
  const digitalBoard = useDigitalBoardInUse<RttyPanelId>({
    screen: 'rtty',
    framed,
    onAir: snap != null && isOnAir(snap.radio),
    contestRunning: snap?.fieldDay?.running === true,
    widgetOf: RTTY_WIDGET_OF,
  })
  const host = panels
    ? panelHost(digitalBoard.api(panels), { menu: RTTY_PANEL_IDS, side: [], main: 'stream', labels: rttyPanelLabels(), shipsHidden: RTTY_PANELS.defaultRemoved })
    : null
  // No panel record (a render without a host): every pane at its vocabulary's default — shown,
  // except the RF scope pane, which ships hidden (`defaultRemoved`).
  const shown = (id: RttyPanelId) => (host ? host.shown(id) : !RTTY_PANELS.defaultRemoved?.includes(id))
  // IN THE BOARD FRAME A PANE IS BUILT WHATEVER IS TICKED: which panes are on the board is the board's alone (the
  // ticks are applied to the board, at `board`), so a pane a board places is never without its element.
  const built = (id: RttyPanelId) => framed || shown(id)
  // The pane's own ✕ — the SAME setPanelState the ⊞ tick makes (panelHost.closeProps).
  const closeProps = (id: RttyPanelId) => (host ? host.closeProps(id) : {})
  // THE DIVIDER BETWEEN THE TRANSCRIPT AND THE LOG STRIP (layout L6): the two fill frames share
  // the shell's height, and the operator moves the boundary. A pair only while both render (the
  // log strip with a snapshot, the transcript while ticked) and there is a record to keep the split
  // in; then each carries the operator's share and its floor follows it (CockpitPaneFrame `split`),
  // so the divider still moves them on a window too short for both floors. The transcript weighs 1
  // and the log 1.5, so the divider paints grows of share × 1.25 and the pair keeps its stock total.
  // Only the TRANSCRIPT's share is stored: the log strip has no id in RTTY's vocabulary (it is not
  // ⊞-removable), and a divider's pair always sums to 2, so the log's share is the rest.
  const streamFrameRef = useRef<HTMLElement>(null)
  const logFrameRef = useRef<HTMLElement>(null)
  // The waterfall strip (the row holding the waterfall and the tuning scope), for the divider under it.
  const wfRef = useRef<HTMLDivElement>(null)
  const streamLogPair = panels != null && snap != null && shown('stream')
  const streamShare = streamLogPair ? panels?.layout.share.stream : undefined
  // Live decoder state — polled at 2 Hz while this is the visible view. The
  // backend ring keeps decoding while we're hidden; the first tick on
  // re-activation catches the display up.
  const [rtty, setRtty] = useState<RttyState | null>(null)
  useEffect(() => {
    if (!active) return
    // Single-flight (#335): `get_rtty_state` takes the engine mutex, so a tick skips while the last
    // read is still out instead of stacking another waiter behind a CAT stall.
    return pollSingleFlight('rtty state', 500, (owns) =>
      getRttyState()
        .then((s) => {
          if (owns()) setRtty(s)
        })
        .catch(() => {}),
    )
  }, [active])

  // Arm the decoder on ENTERING the view. RTTY was the ONLY decode mode without this — PSK,
  // APRS and SSTV all auto-arm — and its decoder could be started in exactly one place, the
  // Arm RX button inside the `stream` pane, which is also the one pane an operator can hide.
  // That is very likely what the "RTTY is not decoding" reports were. Rising edge of `active`,
  // not mount: this cockpit is kept alive across navigation, so mount fires once a session.
  //
  // ⚠️ RX-ONLY, and the ENGINE is what guarantees it: `rtty_auto_arm` only upgrades from off,
  // refuses once the operator has explicitly stopped the decoder this session (the decline
  // memory), and honours the Settings opt-out (`rttyRxAutoArm`, default on). None of that
  // policy is duplicated here — PSK, APRS and SSTV answer the same question in the engine, and
  // a second client-side answer is a second thing to keep true. Arming a decoder cannot key:
  // TX starts only from an explicit send behind the engine's gate.
  //
  // ⚠️ THE BACKEND VERB IS WAVE 2. Until `rtty_auto_arm` lands in engine.rs/lib.rs this call
  // rejects and the `.catch` below swallows it, leaving RTTY armed by hand exactly as today.
  const autoArmed = useRef(false)
  useEffect(() => {
    if (!active) {
      autoArmed.current = false
      return
    }
    if (autoArmed.current) return
    autoArmed.current = true
    void rttyAutoArm()
      .then((s) => setRtty(s))
      .catch(() => {})
  }, [active])

  // CALLSIGN TAGS: who was heard at which audio frequency, tracked off each read of the decoder's
  // state. `features/rttyCallTags` states the attribution rule; nothing here guesses past it.
  const [tagTracker, setTagTracker] = useState(NO_TAGS)
  const mycall = snap?.mycall ?? ''
  useEffect(() => {
    if (rtty) setTagTracker((tr) => trackTags(tr, rtty, Date.now(), mycall))
  }, [rtty, mycall])
  // The waterfall's speed (ms per row), kept per surface.
  const [wfSpeed, setWfSpeed] = useState<RttyWaterfallSpeed>(() => coerceRttySpeed(surfaceGet(RTTY_WF_SPEED_KEY)))

  const armed = rtty?.armed === true
  const toggleArm = () => {
    void rttyArm(!armed)
      .then(setRtty)
      .catch(() => pushToast(t('rtty.arm.failed'), 'error'))
  }

  // Auto-sequencer: the pure RTTY QSO state machine wired to TX + the logbook.
  // It NEVER keys on its own — toggling Auto only builds the machine; a QSO starts
  // only when the operator clicks CQ (run) or Answer (a surfaced CQ).
  const auto = rtty?.auto === true
  const seqState = rtty?.seqState ?? 'idle'
  const peer = rtty?.peer ?? null
  const peerExchange = rtty?.peerExchange ?? []
  const heardCq = rtty?.heardCq ?? null
  const toggleAuto = () => {
    // `withErrorToast`, not a bare catch: the engine REFUSES to arm in any contest but the two
    // Field Day events, and it refuses with a sentence that says what to do instead (send the
    // exchange with the macros, log each contact yourself). A catch that toasted only this
    // file's fallback would leave the operator a button that does nothing and no reason why.
    void withErrorToast(() => rttySetAuto(!auto), t('rtty.auto.failed')).then((s) => {
      if (s) setRtty(s)
    })
  }
  const autoCq = () => {
    void withErrorToast(() => rttyAutoCq(), t('rtty.autoCq.failed')).then((s) => {
      if (s) setRtty(s)
    })
  }
  const autoAnswer = () => {
    if (!heardCq) return
    void withErrorToast(() => rttyAutoAnswer(heardCq), t('rtty.autoAnswer.failed')).then((s) => {
      if (s) setRtty(s)
    })
  }
  const autoAbort = () => {
    void rttyAutoAbort()
      .then(setRtty)
      .catch(() => {})
  }

  // Licensed RTTY watering holes (built-in band plan, WSJT-X-style) — same
  // source the CW/Phone BandPicker uses, filtered to digital privileges. Each row
  // comes at the dial this station's keying backend tunes for it (AFSK sits a mark
  // tone above the plan), so the list is fetched again when the backend changes.
  const [plan, setPlan] = useState<BandChannel[]>([])
  const rttyBackend = rtty?.backend
  useEffect(() => {
    void getLicensedBandPlan('rtty').then(setPlan).catch(() => {})
  }, [rttyBackend])

  // RF POWER. RTTY is a 100%-duty-cycle mode — the carrier is on for the whole over
  // with no let-up — so most rigs want it run well below their SSB rating or the finals
  // and the ALC both suffer. That is a decision the operator makes per over, at the
  // radio, which is why the control belongs in the header beside Tune rather than in a
  // settings page. Mirrors the rig's read-back and never fights an in-flight drag.
  const [power, setPower] = useState(100)
  const powerDrag = useRef(false)
  useEffect(() => {
    const rb = snap?.radio.rfPower
    if (rb != null && !powerDrag.current) {
      const pct = Math.round(rb * 100)
      setPower((p) => (Math.abs(p - pct) >= 2 ? pct : p))
    }
  }, [snap?.radio.rfPower])

  // Commit a typed dial from the shared header readout (same path as the
  // band-plan QSY); rejects out-of-plan frequencies with a toast.
  const commitDial = (mhz: number) => {
    // An EMPTY band label is not a refusal: listening off the ham bands is first-class (operator,
    // 2026-08-13), so a typed WWV/shortwave/inter-band frequency tunes there. This used to toast
    // "outside the band plan" and discard the entry.
    onSetFrequency?.(mhz, bandLabelForMhz(mhz), snap?.radio.sideband || 'USB')
  }

  // --- TX: compose + macros. Simple {MYCALL}/{CALL} substitution for now (the
  // auto-sequencer wave brings the full template layer). The ENGINE is the
  // authority on every send — it re-checks TX-enable / privileges / section
  // ownership and returns why a send was refused (surfaced as a toast).
  const [text, setText] = useState('')
  const [hisCall, setHisCall] = useState('')
  // The log strip's RST Sent and Name, as it last reported them (LogEntry `onMacroFields`): what a
  // macro's {RST} and {HISNAME} key, so the report sent is the report logged. Read at send time.
  const logFields = useRef({ rstSent: '', name: '' })
  // THE CALL BOX AND THE LOG STRIP'S CALLSIGN ARE ONE FIELD, shown twice. The dock → strip half
  // is PSK's bridge (PskCockpit.tsx `settledHisCall`, whose comment carries the reasoning): the
  // strip's live machine-fill channel, which moves no caret, DEBOUNCED so typing K, K1, K1A… does
  // not spend a callbook lookup per keystroke. The strip → dock half is `onCallChange`, which
  // also carries the clear after a contact is logged. A value that arrives whole — a grab, or
  // the strip's own — is settled at once: there is no typing to wait out.
  const [settledHisCall, setSettledHisCall] = useState('')
  // The call the Stats pane follows: the log strip's, once it has stood (LogEntry `onEntryCall`).
  const [statsCall, setStatsCall] = useState('')
  useEffect(() => {
    const id = setTimeout(() => setSettledHisCall(hisCall.trim().toUpperCase()), 500)
    return () => clearTimeout(id)
  }, [hisCall])
  const setCallNow = (call: string) => {
    setHisCall(call)
    setSettledHisCall(call)
  }

  // THE GRAB — double-click a callsign in Decoded text, or (in a contest) a value of the
  // exchange. The offset is resolved at EVENT time against the text on screen at that instant
  // (the ring is front-trimmed and re-rendered twice a second, so a stored offset is a
  // different character by the next poll) and the word is derived from that string
  // (`features/rttyGrab.ts`). Anything the classifier does not recognise is a no-op with no
  // toast. A Remote observer's Call box is disabled, and so is this.
  //
  // WHAT THE EXCHANGE LOOKS LIKE IS THE SESSION'S TO SAY, never this file's: the slots come off
  // `snap.fieldDay.receives`, so a zone's bounds and a QTH's legal values are the running
  // ruleset's own. A filled value reaches the strip through `fillExchange` — contest-rules' fill
  // API — which refills one box on every new `ts`; `fillSeq` keeps that stamp strictly rising
  // because two grabs CAN share a millisecond and the second must not read as "no change".
  //
  // ⚠️ THE CARET GOES BACK WHERE IT WAS. A press on plain text takes focus out of the field the
  // operator was typing in; with continuous TX latched that field is the compose bar, the only
  // one that feeds the air, and a grab that left it there would silently stop the transmission
  // taking their typing. So the element focused at the FIRST press of the double-click
  // (`detail` 1 — by the second press the browser has already moved focus) is focused again.
  const [fillExchange, setFillExchange] = useState<{
    key: string
    value: string
    ts: number
  } | null>(null)
  const fillSeq = useRef(0)
  const grabFocus = useRef<Element | null>(null)
  const onStreamMouseDown = (e: React.MouseEvent) => {
    if (e.detail <= 1) grabFocus.current = document.activeElement
  }
  const onStreamDoubleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!text_rx) return
    const box = e.currentTarget
    const offset = caretOffsetIn(box, e.clientX, e.clientY)
    const hit =
      offset == null
        ? null
        : grabAt(box.textContent ?? '', offset, {
            slots: snapRef.current?.fieldDay?.receives,
            knownCode,
          })
    if (!hit) return
    if (hit.kind === 'call') setCallNow(hit.value)
    else {
      fillSeq.current = Math.max(Date.now(), fillSeq.current + 1)
      setFillExchange({ key: hit.slot, value: hit.value, ts: fillSeq.current })
    }
    const prior = grabFocus.current
    if (prior instanceof HTMLElement && prior !== document.body && prior.isConnected) {
      prior.focus({ preventScroll: true })
    }
  }
  // Live snapshot ref so send() reads the CURRENT privilege state (same pattern
  // as the CW cockpit's keyboard handler).
  const snapRef = useRef(snap)
  snapRef.current = snap
  // `line`, not `t` — the catalog lookup is `t()` in every migrated file, so a parameter
  // by that name would shadow it here and nowhere else.
  //
  // THE ONE PATH TO `rtty_send`, for the compose bar, a click on a macro and an F-key alike —
  // there is no second way to the transmitter to keep honest. Tokens go through the RTTY
  // expander (`features/rttyMacros.ts`, never `cw::expand`): {MYCALL}, {CALL}, {RST} = the log
  // strip's RST Sent (599 when it has none), {NAME} and {HISNAME} (yours, and the strip's Name),
  // and {EXCH}, the running contest's exchange — none yet, so a message using it is refused
  // exactly like a {CALL} with no call. A token it does not know is refused too: RTTY cannot send
  // braces, so it would otherwise go out as a bare word. `macro` frames an F-key message for the
  // air (ending in a space); what is typed in the compose bar goes as typed. {NL} is CR LF, and
  // the new line at each end of an over is the engine's (Settings ▸ RTTY, `rttyOverNewlines`).
  //
  // `prepare` is its expansion and its checks, and Enter Sends Message sends through them too:
  // what an F-key would send, refused where the F-key would be, for the call `call`.
  const prepare = (line: string, macro: boolean, call: string): { onAir: string } | { refusal: string; ms: number } => {
    // {EXCH} IS THE RUNNING CONTEST'S SENT EXCHANGE, off the session itself — never Field Day's
    // two Settings fields, which is what the CW expander read and which keyed last June's class
    // and section at every station in a QSO party. The field is on every snapshot and EMPTY
    // outside a contest, so an empty one is "there is none": refused like a missing {CALL},
    // rather than sent as a message with a hole where the exchange goes.
    const exch = snapRef.current?.fieldDay?.sentExchange?.trim()
    const expanded = expandRttyMacro(line, {
      mycall: snapRef.current?.mycall ?? '',
      call,
      exch: exch ? exch : null,
      rst: logFields.current.rstSent,
      myname: opName ?? '',
      hisname: logFields.current.name,
    })
    if ('unknown' in expanded) {
      return { refusal: t('rtty.send.unknownToken', { token: expanded.unknown }), ms: 3500 }
    }
    if ('missing' in expanded) {
      if (expanded.missing === 'mycall') return { refusal: t('rtty.send.noCallsign'), ms: 3500 }
      else if (expanded.missing === 'call') return { refusal: t('rtty.send.noTheirCall'), ms: 3000 }
      else return { refusal: t('rtty.send.noExchange'), ms: 3500 }
    }
    // The engine blocks keying outside privileges anyway; surface why up front.
    if (snapRef.current && !snapRef.current.radio.txAllowed) {
      return { refusal: snapRef.current.radio.txRefusal ?? t('rtty.send.txLocked'), ms: 3500 }
    }
    return { onAir: macro ? frameForAir(expanded.text) : expanded.text }
  }
  // It answers false when the line was refused here, and otherwise whether `rtty_send` took it,
  // for the editor's Send once, which keeps the operator's draft open when the send was refused,
  // here or by the engine's own TX gates.
  const send = (line: string, macro = false): false | Promise<boolean> => {
    if (!line.trim()) return false
    const ready = prepare(line, macro, hisCall)
    if ('refusal' in ready) {
      pushToast(ready.refusal, 'info', ready.ms)
      return false
    }
    return withErrorToast(() => rttySend(ready.onAir), t('rtty.send.failed')).then((s) => {
      if (s) setRtty(s)
      return s !== null
    })
  }
  const sendTyped = () => {
    send(text)
    setText('')
  }
  const stop = () => {
    // Stop RTTY (abort the over + drop the queue + unkey) AND drop any tune
    // carrier / stray PTT — a true stop-everything, like the CW cockpit's Esc.
    void rttyStop()
      .then(setRtty)
      .catch(() => {})
    void haltTx()
    // …and for Enter Sends Message, what went out to the call in the strip counts as not sent.
    esm.noteStop()
  }

  const sending = rtty?.sending === true
  const backend = (rtty?.backend ?? 'afsk').toUpperCase()
  // The badge's figures — invariant tokens, assembled here rather than in the JSX so the
  // i18n guard reads them as the measurements they are.
  const tones = rtty ? `${rtty.baud} · ${rtty.shiftHz} Hz` : DEFAULT_TONES

  // --- CONTINUOUS TX (the "TX" latch) -----------------------------------------
  // Stay keyed and type into a live transmission (the air carries LTRS diddle
  // between keystrokes) instead of one keyed over per Enter. The engine owns all
  // of the safety: it runs the same gate a send runs before the latch comes up,
  // re-checks every TX gate on every radio-loop tick while it is up, and drops
  // the latch the moment one goes down. This component only asks.
  const latched = rtty?.latched === true
  // The tuning scope (⊞ `tuning`). `keyed` is the waterfall's own: our over, a latched stream or a
  // tune. Its nudges net through `rtty_net`, which moves the AFSK transmit tone as well as the
  // decoder, so they are off while keyed (RttyTuningScope.tsx).
  const tuningScope = (close?: { onRemove?: () => void; hideNote?: string }, free = false) => (
    <RttyTuningScope
      active={active}
      armed={armed}
      keyed={sending || latched || (snap?.radio.tuning ?? false)}
      markHz={rtty?.markHz ?? 0}
      spaceHz={rtty?.spaceHz ?? 0}
      onNet={(hz) => {
        void rttyNet(hz).then(setRtty).catch(() => {})
      }}
      closeProps={close}
      free={free}
    />
  )
  const latchedRef = useRef(latched)
  latchedRef.current = latched

  // --- TUNING WHILE KEYED --------------------------------------------------------
  // A net moves the AFSK transmit tones as well as the decoder (the TX stream is built from the
  // netted centre), so a waterfall click or Auto-tune during an over would slide the transmitter
  // mid-over. Both are refused while we are keyed, as JS8 refuses an offset move while a message
  // is going out. `rttyKeyed` is the waterfall's keyed state (an over on the air or queued, the
  // latch, a tune carrier); the poll behind it can be 500 ms old, so a net re-reads the engine's
  // state first and nets only if nothing has keyed since.
  const rttyKeyed = sending || latched || (snap?.radio.tuning ?? false)
  const rttyKeyedRef = useRef(rttyKeyed)
  rttyKeyedRef.current = rttyKeyed
  const netUnlessKeyed = async (hz: number) => {
    if (rttyKeyedRef.current) return
    const now = await getRttyState()
    if (now.sending || now.latched || rttyKeyedRef.current) return
    setRtty(await rttyNet(hz))
  }
  // The tags as the waterfall draws them. Inside a running contest a call this log already holds
  // (worked here, or by another club position) is dimmed: the same verdict the log strip gives.
  const contestLog = snap?.fieldDay?.running ? snap.fieldDay : null
  const tagNow = Date.now()
  const wfTags: WaterfallTag[] = []
  for (const tg of tagTracker.tags) {
    const opacity = tagOpacity(tg.heardMs, tagNow)
    if (opacity <= 0) continue
    const dim = contestDupe(contestLog, tg.call, snap?.radio.band ?? '', 'DIG') !== 'none'
    const hz = Math.round(tg.hz)
    wfTags.push({
      key: tg.call,
      hz: tg.hz,
      label: tg.call,
      opacity,
      dim,
      title: dim ? t('rtty.tag.worked.title', { call: tg.call, hz }) : t('rtty.tag.title', { call: tg.call, hz }),
    })
  }
  // AUTO-TUNE: average a few spectrum rows (a keyed RTTY signal sits on one tone at a time) and
  // net onto the nearest pair at the configured shift, from where the decoder listens now (its
  // netted centre plus the AFC). `findTonePair` is the pure half. The button is disabled while
  // keyed, and the net at the end refuses on its own if an over keyed while it sampled.
  const [autoTuning, setAutoTuning] = useState(false)
  const autoTune = async () => {
    if (!rtty) return
    setAutoTuning(true)
    try {
      const rows: number[][] = []
      let span: { lo: number; hi: number } | null = null
      for (let i = 0; i < 6; i++) {
        if (i > 0) await new Promise((r) => setTimeout(r, 60))
        const s = await getSpectrumRow(false)
        // Audio rows only, and all over one span: an RF panadapter row is absolute RF Hz.
        if (!s.row?.length || s.loHz == null || s.hiHz == null || (s.source && isRfScopeSource(s.source))) continue
        span ??= { lo: s.loHz, hi: s.hiHz }
        if (s.loHz !== span.lo || s.hiHz !== span.hi || (rows.length > 0 && s.row.length !== rows[0].length)) continue
        rows.push(s.row)
      }
      const near = (rtty.markHz + rtty.spaceHz) / 2 + rtty.afcHz
      const pair = span && findTonePair(rows, span.lo, span.hi, rtty.shiftHz, near)
      if (!pair) pushToast(t('rtty.autoTune.none'), 'info')
      else await netUnlessKeyed(pair.centerHz)
    } catch {
      pushToast(t('rtty.autoTune.failed'), 'error')
    } finally {
      setAutoTuning(false)
    }
  }
  const toggleLatch = () => {
    void withErrorToast(() => rttySetLatched(!latched), t('rtty.latch.failed')).then((s) => {
      if (s) setRtty(s)
    })
    // Latching off leaves the compose field holding text that has already been
    // transmitted; start the next over clean.
    if (latched) setText('')
  }
  // Stream ONE INSERTION AT A TIME, and never a diff of the field's value. A diff
  // cannot tell a paste from a caret move from a backspace, and RTTY HAS NO
  // UN-SEND: a wrong diff is a wrong transmission. So while latched the field is
  // append-only — the insertion is cancelled, appended by us, and handed to the
  // engine, which keeps the field and what went on the air identical by
  // construction rather than by agreement.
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
        void withErrorToast(() => rttyType(ch), t('rtty.type.failed')).then((s) => {
          if (s) setRtty(s)
        })
      } else {
        // Backspace, paste, a drop, an IME commit — none of them can un-send
        // what is already on the air, so none of them may touch the field.
        ev.preventDefault()
      }
    }
    // A native listener, not React's onBeforeInput: the synthetic event does not
    // carry a reliable `inputType`, and `inputType` is the whole discrimination.
    el.addEventListener('beforeinput', onBeforeInput)
    return () => el.removeEventListener('beforeinput', onBeforeInput)
  }, [latched])
  // --- THE F1–F8 MACROS ------------------------------------------------------------------
  // Two built-in sets, Everyday and Contest, with the operator's saved keys folded over them
  // (`features/rttyMacros.ts`). The saved sets are App's settings mirror; a save goes through
  // `setRttyMacros` — the engine's atomic one-writer save, NEVER the settings form, which would
  // advance the TX gate generation (an over just queued would not key) — and the engine's answer
  // is what renders afterwards, here and in App.
  const [macroSets, setMacroSets] = useState(() => ({
    profiles: macros?.rttyProfiles ?? [],
    active: macros?.activeRttyProfile ?? '',
  }))
  useEffect(() => {
    setMacroSets({ profiles: macros?.rttyProfiles ?? [], active: macros?.activeRttyProfile ?? '' })
  }, [macros?.rttyProfiles, macros?.activeRttyProfile])
  const macroSet = rttySetId(macroSets.active)
  // How many keys the dock shows (Settings ▸ RTTY ▸ Macro keys): 8, 12 or 16. Only what shows:
  // a saved key past the count is kept, hidden, and is never sent by a key or a press.
  const slots = resolveRttySet(macroSets.profiles, macroSet, t, macroCount(macros?.rttyMacroCount))
  // ⭐ ENTER SENDS MESSAGE in this cockpit's contest strip (`features/esmHost.ts`): the set the
  // F-keys send, with its own step mapping over the built-in table (`macros.rttyEsmRoles`), and
  // THE ONE PATH above to send through. The auto sequence and Continuous TX make it step aside
  // (decision 9): Enter then logs as it does with ESM off.
  const esm = useEsmHost({
    cockpit: 'rtty',
    on: !!esmSetting?.on && !!snap?.fieldDay,
    callOnce: !!esmSetting?.callOnce,
    roles: esmRoles(RTTY_SET_ROLES[macroSet], macros?.rttyEsmRoles?.[macroSet]),
    slots,
    guards: () => ({
      cockpit: 'rtty',
      txEnabled: snapRef.current?.radio.txEnabled === true,
      txAllowed: snapRef.current?.radio.txAllowed === true,
      clockRepair: snapRef.current?.radio.clockRepairTxHeld === true,
      autoRunning: auto && seqState !== 'idle' && seqState !== 'done',
      continuousTx: latched,
    }),
    send: async ({ text, call }: EsmMessage) => {
      const ready = prepare(text, true, call)
      if ('refusal' in ready) return ready.refusal
      try {
        setRtty(await rttySend(ready.onAir))
        return null
      } catch (e) {
        return e instanceof Error ? e.message : String(e)
      }
    },
  })
  const esmLit = esmLitKeys(esm.preview)
  const [editing, setEditing] = useState<RttyMacroKey | null>(null)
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
  const openEditor = (key: RttyMacroKey, focus: MacroEditorFocus = 'title') => {
    // Layout units (`offsetLeft`, against the dock — the key's nearest positioned ancestor), so
    // the app's zoom cancels out; the editor clamps itself against the dock's right edge.
    const el = dockRef.current?.querySelector<HTMLElement>(`[data-rtty-macro="${key}"]`)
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
      const back = dockRef.current?.querySelector<HTMLElement>(`[data-rtty-macro="${key}"] .cw-macro`)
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
      () => setRttyMacros(profiles, activeSet),
      t('rtty.macros.saveFailed'),
    )
    setSavingMacros(false)
    if (!saved) return false
    setMacroSets({ profiles: saved.rttyProfiles ?? [], active: saved.activeRttyProfile ?? '' })
    onMacrosSaved?.(saved)
    return true
  }
  const saveMacro = async (slot: RttyMacroSlot, label: string, message: string) => {
    if (label === slot.label && message === slot.text) {
      closeEditor()
      return
    }
    const next = withRttyEntry(macroSets.profiles, macroSet, slot.key, { label, text: message })
    if (await saveMacroSets(next, macroSets.active)) closeEditor()
  }
  const resetMacro = async (key: RttyMacroKey) => {
    const next = withRttyEntry(macroSets.profiles, macroSet, key, null)
    if (await saveMacroSets(next, macroSets.active)) closeEditor()
  }
  const switchMacroSet = (id: RttySetId) => {
    setEditing(null)
    setConfirmSetReset(false)
    void saveMacroSets(macroSets.profiles, id)
  }
  const resetMacroSet = () => {
    setEditing(null)
    void saveMacroSets(withRttySetReset(macroSets.profiles, macroSet), macroSets.active)
  }
  const sendMacro = (slot: RttyMacroSlot): false | Promise<boolean> => {
    if (isEmptyRttySlot(slot)) return false
    const sent = send(slot.text, true)
    esm.noteKey(slot.key)
    return sent
  }
  // SEND ONCE, from the editor: the message as it stands, through `sendMacro` exactly as the key
  // goes (its tokens, its framing, every refusal, the engine's every TX gate, Enter Sends
  // Message hearing the key), and the saved key left as it was. Sent, the editor closes; refused,
  // here or by the engine once it was handed over (TX off, a clock repair), it stays open with the
  // draft, as a failed Save does. A press while one is in flight sends nothing.
  const sendOnce = (key: RttyMacroKey, message: string) => {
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
    const mycall = snap?.mycall?.trim().toUpperCase() || '{MYCALL}'
    const call = hisCall.trim().toUpperCase() || '{CALL}'
    const filled = message
      .replace(/\{MYCALL\}/gi, mycall)
      .replace(/\{CALL\}/gi, call)
      .replace(/\{RST\}/gi, '599')
    return `${filled}${IS_MAC && macroKeyCaption(key) ? `\n${FN_KEY_HINT}` : ''}`
  }

  // THE KEYBOARD — Esc, and F1–F8 (F1–F12 when the dock shows 12 or 16 keys). Bound only while this is the VISIBLE view: the cockpit stays
  // mounted in the keep-alive host, so an unconditional listener would fire from inside another
  // section. One listener bound per visit, reading the live state through `keys`.
  //
  // Esc stops RTTY from anywhere in the cockpit (RTTY had no keyboard binding at all until a
  // latched transmitter made the gap matter) — with ONE exception, and it is the macro editor's:
  // while the editor (or the reset-set question) is open and NOTHING is live, Esc closes it and
  // stops nothing. A stop there is `haltTx`, which turns TX off, over a key the operator meant as
  // "cancel". "Live" is the Esc/Stop macro's own predicate — an over on the air or queued
  // (`sending`) or continuous TX latched — widened by a running auto sequence, which keys again
  // on its next step and has its own Abort live in the dock. Anything live, Esc stops, editor or
  // no editor.
  //
  // F1–F8 (and F9–F12 when the dock shows them; keys 13–16 have no F-key, `dockMacroKey`) send
  // through the same `sendMacro` → `send()` → `rtty_send` a click does. They work
  // with the caret in the compose bar, the Call box or the log strip; not while the editor is
  // open; not on a held key's repeats (one press, one over); and never with Alt, Ctrl or Cmd,
  // which belong to the system (Alt+F4). A bound F-key's default is cancelled even while the
  // editor is open, so the webview's own F-key actions never fire from this view. The one chord
  // taken from the system is Ctrl+Shift with an F-key (`macroEditChordKey`, which says why it is
  // free): it opens that key's editor with the caret in the message, and never sends.
  const keys = useRef({ editorOpen: false, live: false, slots, closeEditor, sendMacro, openEditor })
  keys.current = {
    editorOpen: editing !== null || confirmSetReset,
    live: sending || latched || (auto && seqState !== 'idle' && seqState !== 'done'),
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

  const text_rx = rtty?.text ?? ''
  // Only re-walk the ring when the transcript itself changed. App re-renders
  // unconditionally every 400 ms and this cockpit stays MOUNTED in the
  // keep-alive host, so without the memo the whole 4000-char ring was regrouped
  // (and every span reconciled) on renders that carried no new copy at all.
  // Our own keyed text rides in the same stream as the received copy, in the order it
  // happened — that interleaving is the point. `authoredRuns` keeps authorship exact
  // across the fade grouping; see its note on why a run never spans the boundary.
  const runs = useMemo(
    () => authoredRuns(text_rx, rtty?.charConf ?? [], rtty?.charTx),
    [text_rx, rtty?.charConf, rtty?.charTx],
  )
  // Stream transcript: bottom-pinned via the shared discipline. The old
  // unconditional snap on every poll that changed the text made mid-QSO
  // scroll-back impossible — the pane reset to the bottom before the operator
  // could re-read a callsign. Pinned follows new copy; scrolled-up reads.
  const streamPin = usePinnedScroll<HTMLDivElement>()
  // The one pane region: one column group, so it fills at every width (see the region below).
  const { ref: panesRef } = useRegionCols<HTMLDivElement>(1, true)
  // THE BOARD FRAME's own state (`framed`): where the log form draws its card, the head's stored heights, and the
  // factory board as this window's ⊞ Panels list has it (the cockpit's own panel record, by RTTY's pane ids).
  const [cardHost, setCardHost] = useState<HTMLElement | null>(null)
  // The Spots and Needed boards, self-fed (App stages them for every screen): RTTY's own copies in its frame.
  const spotsFeed = useSpotsFeed()
  const neededBoard = useNeededBoard()
  const [headFill, setHeadFill] = useHeadFill(RTTY_HEAD_FILL_KEY)
  const shownKey = RTTY_PANEL_IDS.filter((id) => shown(id)).join(',')
  // The factory board as this window shows it: less the widgets of the entries `ticked` says are off.
  const factoryBoardOf = (ticked: (id: RttyPanelId) => boolean) => {
    const hidden = new Set(RTTY_PANEL_IDS.filter((id) => !ticked(id)).map((id) => RTTY_WIDGET_OF[id]))
    return withHeadFill(digitalBoardShown(RTTY_BOARD, (w) => !hidden.has(w)), headFill)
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

  // THE DECODED TEXT'S PARTS, for the cockpit's pane and the board frame's alike (the frame's head has no Auto and
  // no baud: those stand in the strip and the radio line).
  const armBtn = <>
          <button
            type="button"
            className={`rtty-arm${armed ? ' on' : ''}`}
            aria-pressed={armed}
            onClick={toggleArm}
            title={armed ? t('rtty.arm.on.title') : t('rtty.arm.off.title')}
          >
            {armed ? t('rtty.arm.on.label') : t('rtty.arm.off.label')}
          </button>
    </>
  const autoBtn = <>
          {/* ⚠️ NOT MIGRATED, and deliberately: clicking this toggle OFF is
              rttySetAuto(false) → seq.abort() + Engine::rtty_stop() — the queue is cleared
              and the rig unkeyed. It is a real stop control (a pane-resident one, which is
              why no sweep lists it), and this batch moves no control that stops a
              transmission. Its label and both tooltips move with the rest of them. */}
          <button
            type="button"
            className={`rtty-arm${auto ? ' on' : ''}`}
            aria-pressed={auto}
            onClick={toggleAuto}
            title={
              auto
                ? 'Auto-sequencer ON — the RTTY QSO machine runs the exchange for you. It NEVER keys on its own; you start each QSO with CQ or Answer below. Click to turn off.'
                : 'Auto — arm the RTTY auto-sequencer. It runs the QSO after you click CQ (run) or answer a heard CQ (search & pounce); it never transmits on its own.'
            }
          >
            {auto ? 'Auto on' : 'Auto'}
          </button>
    </>
  const baudPicker = <>
          {/* #488: the baud, picked on this screen (the same setting as Settings ▸ RTTY). In this
              pane's head, not the cockpit header: the header is at its wrap point at 1366×768, and
              a wider header moves the TX dock. Disabled while an over or the latch is up: the baud
              is the transmitter's bit clock. */}
          {rtty && (
            <RttyBaudPicker
              baud={rtty.baud}
              disabled={sending || latched}
              onPick={(b) =>
                void withErrorToast(() => patchSettings(() => ({ rttyBaud: b })), t('settings.save.failed')).then((s) => {
                  if (s) onSnap?.(s)
                })
              }
            />
          )}
    </>
  const afcBits = <>
          {armed && rtty && (
            <span
              className={`rtty-afc-pill${rtty.afcLocked ? ' locked' : ''}`}
              title={rtty.afcLocked ? t('rtty.afc.locked.title') : t('rtty.afc.title')}
            >
              {fmtAfc(rtty.afcHz)}
              {rtty.afcLocked ? ' 🔒' : ''}
            </span>
          )}
          {armed && (
            <button
              type="button"
              className="rtty-arm"
              onClick={() => {
                void rttyAfcReset()
                  .then(setRtty)
                  .catch(() => {})
              }}
              title={t('rtty.afcReset.title')}
            >
              {t('rtty.afcReset.label')}
            </button>
          )}
    </>
  const clearBtn = <>
          <button
            className="cw-decode-clear"
            onClick={() => {
              void rttyClear()
                .then(setRtty)
                .catch(() => {})
              // A wipe re-pins (same as Operate's Erase): the emptied pane must
              // follow the next copy even if the operator had scrolled up.
              streamPin.repin()
            }}
            title={t('rtty.clear.title')}
          >
            {t('rtty.clear.label')}
          </button>
    </>
  const streamText = <>
        <div
          className="cw-decode-text"
          ref={streamPin.ref}
          onScroll={streamPin.onScroll}
          onMouseDown={onStreamMouseDown}
          onDoubleClick={onStreamDoubleClick}
        >
          {text_rx ? (
            runs.map((run, i) => (
              // ⭐ OUR OVER IS MARKED, not merely coloured. `.rtty-sent` carries the visual
              // difference, and the title says it in words for anyone who cannot use the
              // colour — the project's rule is that colour never carries a fact alone.
              <span
                key={i}
                className={run.tx ? 'rtty-sent' : undefined}
                title={run.tx ? t('rtty.stream.sent.title') : undefined}
                style={run.opacity < 1 ? { opacity: run.opacity } : undefined}
              >
                {run.text}
              </span>
            ))
          ) : (
            <span className="cw-decode-idle">
              {armed ? t('rtty.stream.listening') : t('rtty.stream.idle')}
            </span>
          )}
        </div>
    </>

  // THE PARTS THE COCKPIT AND ITS BOARD FRAME BOTH DRAW: one element each, so the two forms share every handler.
  const rttyPower = (snap: AppSnapshot): CockpitHeaderPower => ({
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
            label: t('rtty.header.power.label'),
            title: t('rtty.header.power.title'),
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
            mode={RTTY}
            defaultRst="599"
            exchange="terrestrial"
            titled={false}
            // The dock's Call box, settled, and the strip's call back into it — one field. See
            // `settledHisCall`. `confirmed: true` because the operator typed or grabbed it.
            cwLive={
              settledHisCall
                ? { call: settledHisCall, rst: null, name: null, confirmed: true }
                : null
            }
            onCallChange={setCallNow}
            // The grab's exchange half: one box, refilled on every new `ts`. See the grab.
            fillExchange={fillExchange}
            onSnap={onSnap}
            fieldDay={snap.fieldDay ?? null}
            scoreChip={false}
            active={active}
            fdMode="DIG"
            fdSubmode={RTTY}
            esm={esm.host}
            recallHost={recallHost}
          />
  )
  const hisCallInput = (
        <input
          className="settings-input rtty-hiscall"
          value={hisCall}
          onChange={(e) => setHisCall(upperTyped(e.target))}
          placeholder={t('rtty.hisCall.placeholder')}
          aria-label={t('rtty.hisCall.aria')}
          autoComplete="off"
          spellCheck={false}
        />
  )
  const fixedControls = (
    <>
        <RttyMacroSetSwitch
          set={macroSet}
          customized={slots.some((s) => s.custom)}
          confirming={confirmSetReset}
          onConfirming={setConfirmSetReset}
          onSwitch={switchMacroSet}
          onReset={resetMacroSet}
        />
        {/* ENTER SENDS MESSAGE's switch and plate, while a contest runs. */}
        {esmSetting && snap?.fieldDay && (
          <EsmPlate
            on={esmSetting.on}
            onSwitch={esmSetting.onSwitch}
            mode={esm.host.state.mode}
            onToggle={esm.toggle}
            preview={esm.preview}
          />
        )}
    </>
  )
  const macroKeys = (
      <MacroBank
        label={t('rtty.macros.aria')}
        gridClass="cw-macros rtty-macros dock-fkeys"
        bankClass={`cw-macros macro-bank macro-bank-shared-${slots.length}`}
        quadClass="rtty-macros"
      >
        {slots.map((slot) => (
          <RttyMacroButton
            key={slot.key}
            slot={slot}
            editing={editing === slot.key}
            lit={esmLit.includes(slot.key)}
            title={macroTitle(slot.text, slot.key)}
            onSend={() => sendMacro(slot)}
            onEdit={(focus) => openEditor(slot.key, focus)}
          />
        ))}
      </MacroBank>
  )
  const editorEl = editing ? (
        <RttyMacroEditor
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
  const composeAndSend = (
    <>
        <input
          ref={composeRef}
          className="settings-input cw-type"
          value={text}
          // Unlatched this is an ordinary field: type a line, press Enter, one
          // keyed over. Latched, every insertion is intercepted in `beforeinput`
          // above and this never fires — but it stays wired so nothing depends on
          // the interception to keep the field consistent.
          onChange={(e) => {
            if (!latched) setText(e.target.value)
          }}
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return
            e.preventDefault()
            if (latched) {
              // Latched, Enter is a NEW LINE on the air (CR LF — both live in
              // both ITA2 planes), not a send: the transmitter is already up.
              setText('')
              void withErrorToast(() => rttyType('\r\n'), t('rtty.type.failed')).then((s) => {
                if (s) setRtty(s)
              })
            } else {
              sendTyped()
            }
          }}
          placeholder={
            latched ? t('rtty.compose.placeholder.latched') : t('rtty.compose.placeholder')
          }
          autoComplete="off"
          spellCheck={false}
          aria-label={t('rtty.compose.aria')}
        />
        <button
          type="button"
          className="cw-send-btn"
          onClick={sendTyped}
          // Latched, there is nothing to "send": characters go out as they are
          // typed and the macros type into the live transmission too.
          disabled={latched || !text.trim()}
        >
          {t('rtty.compose.send.label')}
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
            className={`cw-macro rtty-tx-latch send-row-stop${latched ? ' on' : ''}`}
            aria-pressed={latched}
            onClick={toggleLatch}
            title={
              latched
                ? 'Continuous TX ON — the transmitter stays keyed and idles on diddle; type and it goes out as you type. Click to stop transmitting once what you have typed has gone out. (Stop TX or Esc cuts immediately.)'
                : 'Continuous TX — key up and stay keyed, then type into the live transmission, instead of pressing Enter for every line'
            }
          >
            <span className="cw-macro-key">TX</span>
            <span className="cw-macro-label">{latched ? 'On air' : 'Continuous'}</span>
          </button>
          {/* ⚠️ NOT MIGRATED — the Esc/Stop macro is on RTTY's stop-line census and is found
              by ACCESSIBLE NAME by components/stop-line.test.tsx (/^esc\s*stop$/i). Both spans
              and the tooltip move in the transmit-path batch, with that sweep re-run. */}
          <button
            type="button"
            className="cw-macro rtty-stop send-row-stop"
            data-stop-control="esc-stop"
            onClick={stop}
            // `sending || latched`, NOT `sending` alone. `sending` is stamped by the
            // radio loop from the audio actually in flight, so it is false for the
            // tick between the latch going up and the first chunk being keyed — and
            // false for good if the FSK keyline never opens. This control is on
            // RTTY's stop-line census; a census stop control that is mounted and
            // disabled is the same loss as one that is gone.
            disabled={!(sending || latched)}
            title="Stop RTTY — abort the transmission in progress, drop anything queued, unkey"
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

  // ⚠️ NOT MIGRATED — THE SEQUENCER'S ABORT, on RTTY's stop-line census (features/panelState.ts); it moves in the
  // transmit-path batch. ONE element for the cockpit's dock row (drawn only while a sequence runs) and the board frame's
  // strip (always drawn), so the stop layer's marker stands on one control. Live exactly while a sequence runs.
  const abortBtn = (
    <button
      type="button"
      className="cw-macro rtty-auto-stop"
      data-stop-control="sequencer-abort"
      onClick={autoAbort}
      disabled={!(auto && seqState !== 'idle')}
      title="Abort the auto QSO — stop the sequencer, drop the queue, unkey"
    >
      <span className="cw-macro-key">Esc</span>
      <span className="cw-macro-label">Abort</span>
    </button>
  )

  // THE BAND WATERFALL's element, for the cockpit's waterfall row and the board frame's head alike.
  const waterfallEl = rtty ? (
        <Waterfall
          {...closeProps('scope')}
          paneTitle={rttyPanelLabels().scope}
          theme={theme}
          active={active}
          // Live band instrument: Fast (50 ms) is the rig-scope cadence, not the FT slot default;
          // the operator may slow it down (RTTY_WATERFALL_SPEEDS).
          rowMs={RTTY_WATERFALL_SPEEDS.find((x) => x.id === wfSpeed)?.rowMs ?? 50}
          keepRowRemainder
          spanChoices={RTTY_WATERFALL_SPANS}
          zoomKey="nexus.waterfall.rtty.zoom"
          contrastCurve={traceContrast}
          tags={wfTags}
          // A tag nets exactly as a click on the picture does, refused while keyed.
          onTag={(hz) => void netUnlessKeyed(hz).catch(() => {})}
          // NO `txBlanks` — deliberately, do not add it. An RTTY over has no fixed length and
          // a latched one runs to the 10-minute ceiling; the FT surfaces' dark band would
          // scroll solid black for all of it, which field reports (2026-08-17) read as a dead
          // waterfall. See the prop's doc in Waterfall.tsx.
          transmitting={snap?.radio.transmitting ?? false}
          passbandHz={snap?.radio.filterWidthHz ?? null}
          passbandMode={snap?.radio.rigMode || snap?.radio.sideband}
          // #230: our OWN keyed state — `radio.transmitting` is the slot-TX indicator and stays
          // false through an RTTY over, including a latched one.
          // …and a TUNE carrier holds it just the same: the backend's hold is
          // `tx_until_ms.is_some() || tuning_keyed || manual_ptt_applied` (service.rs), so a
          // tune froze this waterfall with nothing on screen saying so — the #230 symptom on
          // the #230 surface. Tune reached the keyboard cockpits after the label was written.
          keyed={rttyKeyed}
          rxOffsetHz={(rtty.markHz + rtty.spaceHz) / 2}
          txOffsetHz={0}
          cursors={[
            { hz: rtty.markHz, color: 'var(--rx)', label: 'M' },
            { hz: rtty.spaceHz, color: '#ffb347', label: 'S' },
          ]}
          // Where the decoder listens: the netted tones moved by the AFC (the cursors stay on
          // the netted pair, the TX tones). Tinted while we are keyed.
          toneBand={{ loHz: rtty.markHz + rtty.afcHz, hiHz: rtty.spaceHz + rtty.afcHz }}
          hint={rttyKeyed ? t('rtty.waterfall.hint.keyed') : t('rtty.waterfall.hint')}
          headerExtra={
            <>
              <button
                type="button"
                className="wf-popout rtty-autotune"
                disabled={rttyKeyed || autoTuning}
                aria-busy={autoTuning}
                onClick={() => void autoTune()}
                title={rttyKeyed ? t('rtty.autoTune.keyed.title') : t('rtty.autoTune.title')}
              >
                {t('rtty.autoTune.label')}
              </button>
              <div className="wf-seg" role="group" aria-label={t('rtty.wf.speed.aria')}>
                {RTTY_WATERFALL_SPEEDS.map((sp) => (
                  <button
                    key={sp.id}
                    type="button"
                    className={wfSpeed === sp.id ? 'on' : undefined}
                    aria-pressed={wfSpeed === sp.id}
                    title={t('rtty.wf.speed.title', { ms: sp.rowMs })}
                    onClick={() => {
                      setWfSpeed(sp.id)
                      surfaceSet(RTTY_WF_SPEED_KEY, sp.id)
                    }}
                  >
                    {sp.id === 'fast' ? t('rtty.wf.speed.fast') : sp.id === 'med' ? t('rtty.wf.speed.med') : t('rtty.wf.speed.slow')}
                  </button>
                ))}
              </div>
            </>
          }
          onTune={(hz) => void netUnlessKeyed(hz).catch(() => {})}
        />
  ) : null

  // ── RTTY IN ITS BOARD FRAME (`framed`: the main window's RTTY screen) ───────────────────────────────────────────
  // The head (the radio line, the waterfall, the tuning scope) and the canvas (the decoded text, the callsign card,
  // Spots, Needed, the ticked panes) are the board's; the strip and the dock are this cockpit's own, on the same
  // handlers as the cockpit above. What moved, and only moved: Auto, Run CQ and Answer to the strip's MODE cell, always
  // drawn (greyed while Auto is off or a sequence runs, as they were absent then); the sequencer's status and its Abort
  // to the STATE cell, Abort always drawn and live exactly while a sequence runs; the TX line to GOING OUT; the keyer
  // error to NOTE; RF power and the meters to METERS; the rotor to ROTOR; the baud and the backend to the radio line;
  // the log form to the dock's log box. The latch, Esc Stop, Send, the keys and every handler are where and what they
  // were.
  if (framed) {
    const panes: DigitalFramePanes = {
      radioLine: snap ? (
        <DigitalLine
          screen="rtty"
          band={
            onSetFrequency ? (
              <FrequencyControl channels={plan} dialMhz={snap.radio.dialMhz} band={snap.radio.band} mode={snap.radio.sideband} variant="compact" showReadout={false} showModeToggle={false} onSet={onSetFrequency} />
            ) : (
              <span className="cockpit-ph-pill" title={t('rtty.header.band.title')}>
                {bandLabelForMhz(snap.radio.dialMhz) || '— band —'}
              </span>
            )
          }
          mode={
            <>
              <span className="cw-mode-badge" title={t('rtty.header.mode.title')}>
                {RTTY} {tones}
              </span>
              {baudPicker}
              <span className="rtty-backend-pill" title={backend === 'FSK' ? t('rtty.header.backend.fsk.title') : t('rtty.header.backend.afsk.title')}>
                {backend}
              </span>
            </>
          }
          dial={<CockpitDial radio={snap.radio} onSnap={onSnap} onCommitDial={onSetFrequency ? commitDial : undefined} digitTune={onSetFrequency != null} wheelSensitivity={wheelSensitivity} />}
        />
      ) : null,
      waterfall: built('scope') ? waterfallEl : null,
      rttyTuning: built('tuning') ? <div className="rtty-tuning-cell">{tuningScope(closeProps('tuning'), true)}</div> : null,
      rfScope: built('rfScope') ? rfScopeEl : null,
      rttyStream: built('stream') ? (
        <CockpitPaneFrame title={t('rtty.pane.stream.title')} paneId="stream" {...closeProps('stream')}>
          <div className="cw-decode rtty-stream" title={t('rtty.stream.title')}>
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
              <SpotsPanel {...spotsFeed.board} spots={spotsFeed.rows} pane={{ scope: RTTY_SPOTS_SCOPE, modes: RTTY_SPOT_MODES, band: snap.radio.band }} fieldDay={snap.fieldDay ?? null} />
            </div>
          </CockpitPaneFrame>
        ) : null,
      neededBoard: neededBoard ? (
        <CockpitPaneFrame title={t('phone.pane.needed.title')} paneId="neededBoard">
          <div className="np-pane">
            <NeededPanel {...neededBoard} pane={{ filterKey: RTTY_NEEDED_FILTERS, modes: RTTY_NEEDED_MODES }} />
          </div>
        </CockpitPaneFrame>
      ) : null,
      recent: snap && built('recent') ? <RecentQsosFrame close={closeProps('recent')} logTick={snap.logTick} active={active} onOpen={onOpenLogbook} /> : null,
      stats: snap && built('stats') ? <CallStatsFrame close={closeProps('stats')} call={statsCall} band={snap.radio.band} mode={RTTY} logTick={snap.logTick} /> : null,
    }
    const strip = snap ? (
      <DigitalStrip
        screen="rtty"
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
        mode={
          <div className="rtty-seq-arm" role="group" aria-label={t('rtty.seq.aria')}>
            {/* ⚠️ NOT MIGRATED, as in the cockpit's pane: clicking this toggle OFF is a real stop
                (rttySetAuto(false) → seq.abort() + Engine::rtty_stop()). Its faces stack, so its width never
                changes with its label. */}
            <button
              type="button"
              className={`op-btn rtty-arm${auto ? ' on' : ''}`}
              aria-pressed={auto}
              onClick={toggleAuto}
              title={
                auto
                  ? 'Auto-sequencer ON — the RTTY QSO machine runs the exchange for you. It NEVER keys on its own; you start each QSO with CQ or Answer below. Click to turn off.'
                  : 'Auto — arm the RTTY auto-sequencer. It runs the QSO after you click CQ (run) or answer a heard CQ (search & pounce); it never transmits on its own.'
              }
            >
              <span className="txstrip-faces">
                <span className="txstrip-face" data-shown={auto ? undefined : ''} aria-hidden={auto ? true : undefined}>
                  Auto
                </span>
                <span className="txstrip-face" data-shown={auto ? '' : undefined} aria-hidden={auto ? undefined : true}>
                  Auto on
                </span>
              </span>
            </button>
            <button type="button" className="op-btn rtty-auto-cq" onClick={autoCq} disabled={!auto || seqState !== 'idle'} title={auto ? t('rtty.autoCq.title') : t('rtty.strip.autoOff.title')}>
              {t('rtty.strip.runCq.label')}
            </button>
            <button
              type="button"
              className="op-btn rtty-auto-answer"
              onClick={autoAnswer}
              disabled={!auto || seqState !== 'idle' || !heardCq}
              title={!auto ? t('rtty.strip.autoOff.title') : heardCq ? t('rtty.autoAnswer.title', { call: heardCq }) : t('rtty.autoAnswer.none.title')}
            >
              {t('rtty.autoAnswer.label')}
              <span className="rtty-answer-call"> {heardCq ?? '—'}</span>
            </button>
          </div>
        }
        state={
          <>
            <span className="rtty-auto-status" aria-live="polite">
              <span className="rtty-auto-state">{seqLabel(seqState)}</span>
              {peer && <span className="rtty-auto-peer">{peer}</span>}
              {peerExchange.length > 0 && <span className="rtty-auto-exch">{peerExchange.map(([k, v]) => `${k} ${v}`).join('  ')}</span>}
            </span>
            {/* Always drawn here, live exactly while a sequence runs (when the cockpit drew it at all). */}
            {abortBtn}
          </>
        }
        out={<RttyTxLine rtty={rtty} />}
        note={rtty?.keyerError ? <span role="alert">⚠ {rtty.keyerError}</span> : snap.fieldDay ? <ContestScoreChip place="head" fieldDay={snap.fieldDay} /> : undefined}
        power={<CockpitPower power={rttyPower(snap)} />}
        meters={<TxMeters radio={snap.radio} strip digital />}
        rotor={<RotorStrip active={active} onOpenSettings={onOpenSettings} targetCall={settledHisCall || null} onPointAt={rotorPointAt()} />}
      />
    ) : (
      <div className="cockpit-txstrip" />
    )
    return (
      <DigitalFrameProvider panes={panes}>
        <BoardFrame
          frame="rtty"
          board={board}
          factory={ownBoard == null}
          catalog={WIDGET_CATALOG}
          renderWidget={(ctx) => renderDigitalWidget(ctx, 'rtty')}
          tabLabel={digitalTabLabel}
          onHeadFill={setHeadFill}
          strip={strip}
          dock={
            <KeyboardDock
              screen="rtty"
              narrow={
                snap ? (
                <>
                  <DigitalMeters radio={snap.radio} power={<CockpitPower power={rttyPower(snap)} />} meters={<TxMeters radio={snap.radio} strip digital />} />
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
                onToggle={(id, show) => digitalBoard.api(panels).setPanelState(id as RttyPanelId, show ? 'docked' : 'removed')}
                onUndo={panels.undo}
                canUndo={panels.canUndo}
                onReset={() => digitalBoard.reset(panels.reset)}
                stopRoot='main.board-frame[data-frame="rtty"]'
              />
            ) : undefined
          }
        />
      </DigitalFrameProvider>
    )
  }

  return (
    <main className="layout single rtty-cockpit">
      {snap && (
        <CockpitHeader
          pinned
          snap={snap}
          onSnap={onSnap}
          power={rttyPower(snap)}
          modeIndicator={
            <>
              <span className="cw-mode-badge" title={t('rtty.header.mode.title')}>
                {RTTY} {tones}
              </span>
              <span
                className="rtty-backend-pill"
                title={
                  backend === 'FSK'
                    ? t('rtty.header.backend.fsk.title')
                    : t('rtty.header.backend.afsk.title')
                }
              >
                {backend}
              </span>
              {sending && (
                // ⚠️ NOT MIGRATED, and it is the transmit-path deferral, not an oversight:
                // this tooltip states what Stop TX does to an over in flight. It moves with
                // the stop controls, in the transmit-path batch, with the sweeps re-run.
                <span className="rtty-tx-pill" title="RTTY transmission on the air (Stop TX aborts)">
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
              <span className="cockpit-ph-pill" title={t('rtty.header.band.title')}>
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
                onToggle={(id, show) => panels.setPanelState(id as RttyPanelId, show ? 'docked' : 'removed')}
                onUndo={panels.undo}
                canUndo={panels.canUndo}
                onReset={panels.reset}
              />
            ) : undefined
          }
        >
          {/* THE ROTOR STRIP, where CW carries it: the header's own control cluster. Its ■ stops
              the ROTATOR, never a transmission, so it is on no stop-line census. `active`, because
              this cockpit stays mounted behind every other screen and a hidden strip must not poll
              the rotator. → CALL points at the dock's Call box, settled: the log strip's call. */}
          <RotorStrip
            active={active}
            onOpenSettings={onOpenSettings}
            targetCall={settledHisCall || null}
            onPointAt={rotorPointAt()}
          />
        </CockpitHeader>
      )}

      {/* THE BAND WATERFALL, ⊞-hideable since 2026-08-16. A shell child whose render is gated,
          which leaves RTTY's census (header, waterfall, keyer-error banner, the pane frames, TX
          dock) intact — one kind is conditional, as `stream` already was. Its divider (layout
          L6) sits under it and sets its height (`--rtty-wf-h`, stored per surface), the scope
          dividers' kind; hiding the strip takes the divider with it and hands the height to the
          pane region below, the shell's grower, and the stored height stays for its return.

          It hosts no stop control — the cursors and click-to-net are the tuning aid. A net moves
          the decoder AND the AFSK transmit tone (the transmitter follows the netted centre since
          1.9.0), but never the rig's key. Stop TX and the TX-enable latch are in
          the TX strip below it, the Esc/Stop macro and the sequencer's Abort in the dock (THE STOP LINE).
          With this and `stream` both unticked the cockpit still holds all four.

          THE STRIP IS A ROW (operator, 2026-10-26): the waterfall, then the tuning scope (⊞ `tuning`) RIGHT
          of it, so the waterfall keeps the common height and the scope its size; the waterfall gives up the
          width. The divider sizes the row. The row stands while either is shown, so ticking `tuning` adds or
          removes a sibling after the waterfall and never re-parents or remounts it; with the scope hidden the
          waterfall takes the row's width, and with the waterfall hidden the scope holds the strip alone. */}
      {((rtty && shown('scope')) || shown('tuning')) && (
        <>
        <div className="rtty-wf-row" ref={wfRef}>
        {rtty && shown('scope') && waterfallEl}
        {shown('tuning') && tuningScope(closeProps('tuning'))}
        </div>
        <PaneSeam
          axis="y"
          varName="--rtty-wf-h"
          strip={wfRef}
          storageKey="nexus.split.rtty.waterfall"
          min={WATERFALL_SPLIT_MIN}
          max={WATERFALL_SPLIT_MAX}
          defaultPct={25}
          label={t('rtty.waterfall.splitter.label')}
        />
        </>
      )}

      {/* THE TX STRIP — FT's cluster under the waterfall (2026-10-01): the TX-enable
          latch, Tune, the rig's ATU and Stop TX, sticky so they never leave the window. A shell
          child with no ⊞ id, so hiding the waterfall leaves it directly under the header.
          TUNE is a stop control (it stops the carrier it started) and is on this cockpit's
          stop-line census and its sweep; MAX_TUNE_MS bounds it regardless. The latch is a STOP
          here (set_tx_enabled(false) arms rtty_abort). */}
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

      {rtty?.keyerError && (
        <div className="cw-keyer-warn" role="alert">
          ⚠ {rtty.keyerError}
        </div>
      )}

      {/* THE PANE REGION — the cockpit shell contract's ONE region (CW's and JTTY's `.cockpit-panes`),
          holding a single column: the RF scope pane, the transcript, the log strip and the Stats pane,
          in that order, as they always stood. One column group, so the region FILLS at every width
          (useRegionCols `oneGroup`): its fill panes split the height, its column is the scroller, and
          the region — not the shell — takes the deficit until its own floor. The header (pinned), the
          waterfall strip, the TX strip and the dock stay shell children, so no pane can move them. */}
      <div className="cockpit-panes" ref={panesRef}>
      <div className="cockpit-col">
      {/* THE RF SCOPE PANE — the radio's own panadapter, hidden until ticked (RF_SCOPE_PANEL_ID).
          A fill frame like the transcript's, the first in the region under the TX strip, so it can
          never push the strip down; display only, it hosts no stop control and no sender (THE STOP LINE). */}
      {shown('rfScope') && rfScopeEl}

      {/* THE TRANSCRIPT. A fill frame in the region's one column (per-pane scroll, the shipped
          thin scrollbar); it shares the column's height with the log strip by weight and the
          divider between them, and the transcript scrolls inside it.

          THIS PANE HOSTS A STOP CONTROL, and that is allowed. The "Auto on" toggle below,
          clicked off, is rttySetAuto(false) → seq.abort() + Engine::rtty_stop(): the queue is
          cleared and rtty_abort + slot_tx_abort unkey the rig. Hiding `stream` takes it away —
          fine under THE STOP LINE (features/panelState.ts), because Stop TX and the TX-enable
          latch are in the TX strip and the Esc/Stop macro and the sequencer's Abort are in the
          dock, none of them with a ⊞ id. A pane's own stop is a convenience; those four are
          what hold the guarantee up — and while an over is actually keying outside an auto
          sequence, THREE of the four are live: Stop TX (never disabled), the Esc/Stop macro
          (disabled={!(sending || latched)}, so enabled exactly then — and, since continuous TX
          landed, from the instant the TX latch goes up rather than from the first keyed chunk)
          and the latch (a button, because
          radio.transmitting is the slot-TX indicator and is false here). The sequencer's Abort
          is not rendered then. This pane is the second of exactly two like it in the app
          (Phone's voice keyer is the other) and the reason the FOURTH wording of the rule was
          falsified. Its hide ENDS nothing — unmounting calls no wire — so it correctly carries
          no ⊞ note, and it is not a sender: Arm RX is RX-only and Auto ON never keys by
          itself. Do NOT add the Auto toggle to stop-line.test.tsx's RTTY stopControls; that
          would demand this cockpit's only ⊞ entry be unhideable. */}
      {shown('stream') && (
      <CockpitPaneFrame
        title={t('rtty.pane.stream.title')}
        paneId="stream"
        split={streamLogPair ? STREAM_LOG_SPLIT : undefined}
        share={streamShare != null ? streamShare * STREAM_LOG_SPLIT : undefined}
        paneRef={streamFrameRef}
        {...closeProps('stream')}
      >
      <div className="cw-decode rtty-stream" title={t('rtty.stream.title')}>
        <div className="cw-decode-head">
          <span className="cw-decode-label">{RX_PLATE}</span>
          {armBtn}
          {autoBtn}
          {baudPicker}
          {afcBits}
          {clearBtn}
        </div>
        {streamText}
      </div>
      </CockpitPaneFrame>
      )}

      {/* THE LOG STRIP — PSK's pane, verbatim, and for the same reason (#159 there): this
          cockpit rendered no LogEntry at all, so a station worked by hand with the F-key
          macros — which is how a great deal of RTTY is actually operated — had nowhere to be
          written down. The auto-sequencer logs its own completed QSOs and always did; nothing
          about that path changes here.

          ⚠️ AND IT IS THE FIELD DAY ENTRY. Field Day is all-mode, and WFD's own rules data
          keeps RTTY legal as Digital. `snap.fieldDay` (non-null exactly while the FD master
          switch is on) flips the strip to the class/section exchange and routes the contact to
          the CONTEST log — the only log that scores it, claims its section and writes its
          Cabrillo line. The SCORING CLASS is DIG (2 points); `fdSubmode` names what was
          actually on the air, so the export emits RTTY/RY rather than the FT tier the engine
          would otherwise fill in.

          NOT ⊞-REMOVABLE, and it renders as the region column's frame after the transcript. `paneId` is a
          test/pop-out handle, not a vocabulary id: RTTY's vocabulary is {stream}, so this pane
          has no menu entry and no ✕. It hosts NO stop control — the four that hold the stop
          line up (Stop TX, the dock's Esc/Stop macro, the TX-enable latch, the sequencer's
          Abort) are all in the header or the dock below, exactly where the sweep looks.

          `titled={false}` and `weight={1.5}`: PSK's ruling and PSK's MEASUREMENT, which apply
          here unchanged because the two shells share one declaration in styles.css
          (`.layout.single.rtty-cockpit, .layout.single.psk-cockpit`) and one region shape.
          The strip needs 296 px of pane height to put its Log button on screen; an even 1:1
          split gives 292 px at 1920×1080 and misses it by four pixels, and `fit="content"`
          (488 px with a recall card open) drives the SHELL onto its deficit valve in the
          ordinary case. See PskCockpit.tsx for the full table of sizes.

          ⭐ THE CONTEST STRIP IS THE EASY CASE, measured in a CQ WW RTTY session (Call + RST +
          Zone + QTH and the missing-QTH warning line) in headless Chrome, so this weight is
          RIGHT for a contest weekend and needed no change: at 1024×768 / 85 % every box, the
          warning line AND the Log button are inside the pane's 118 px with 2 px to spare (the
          6 px that overflow are the strip's bottom padding); at 1024×768 pinned to 100 %, at
          1366×768 and at 1920×1080 all of it is in view with room over. The EVERYDAY strip is
          the tall one — name, QTH, state, country, park, notes — and it is the one whose Log
          button needs a pane scroll at 1024×768. Only 175 % pinned puts the contest boxes
          behind a scroll, and the everyday strip is no better there: that is the zoom's, not
          the contest's. Esc/Stop and Stop TX are on screen at every size measured, and the
          page body never scrolls. */}
      {streamLogPair && panels && (
        <PaneSeam
          above={streamFrameRef}
          below={logFrameRef}
          varName="--pane-share"
          scale={STREAM_LOG_SPLIT}
          onCommit={(stream) => panels.setShares({ stream })}
          onReset={() => panels.setShares({ stream: null })}
          label={t('rtty.seam.streamLog.label')}
          className="in-column"
        />
      )}
      {snap && (
        <CockpitPaneFrame
          title={t('rtty.pane.log.title')}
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
          (PskCockpit's measured table, which this shell shares), one tick away in ⊞ Panels. No
          stop control, nothing sent. */}
      {snap && shown('stats') && (
        <CallStatsFrame close={closeProps('stats')} call={statsCall} band={snap.radio.band} mode={RTTY} logTick={snap.logTick} />
      )}
      </div>
      </div>

      {/* TX DOCK — the auto-sequencer row, the macros (each one a one-click transmit), the
          continuous-TX latch, Stop and the compose bar, pinned OUTSIDE any pane so nothing
          can scroll them out of reach. None of these has an id in the RTTY panel vocabulary
          ('stream' is the only entry). For the sequencer's Abort, the Esc/Stop macro and the
          TX strip's Stop TX / TX-arm that is THE STOP LINE — those four render outside every
          ⊞-removable pane, so unticking 'stream' (which takes its own Auto-toggle stop with
          it) cannot take any of them away. FOUR IS THE LIST, NOT THE LIVE COUNT: mid-over
          outside an auto sequence three are operable (Stop TX, the Esc/Stop macro, the latch)
          and the Abort below is not on screen at all; inside an auto sequence all four are.
          For the macros and the compose bar it is this cockpit's own choice: the rule is
          indifferent to senders.

          THE CONTINUOUS-TX (TX) BUTTON IS A SENDER, NOT A STOP, and must not be added to
          stop-line.test.tsx's RTTY stopControls. Clicking it off stops ACCEPTING characters
          and lets what was already typed finish keying — a mode toggle, deliberately not an
          immediate cut. The immediate cuts are unchanged and each of them also drops the
          latch: Stop TX, the Esc/Stop macro (now `disabled={!(sending || latched)}` so it is
          live from the instant the latch goes up, not from the first keyed chunk), the
          TX-enable latch, and Esc — which this cockpit now actually binds (it had no keyboard
          handler at all; the "Esc" glyph on the Stop macro was decoration). Esc is
          keyboard-only, so like Phone's Space and CW's Esc it is census-only and outside both
          sweeps by construction. A FIFTH stop reaches a latched over that reaches no other
          over: the engine's per-tick gate re-check, which unkeys within one tick on a section
          change, a QSY out of privileges, a tune, or a radio handoff — none of which is a
          control the operator pressed. */}
      <div className="cockpit-txdock" ref={(el) => {
        dockRef.current = el
      }}>
      {auto && (
        <div className="cw-macros rtty-auto-row" role="group" aria-label={t('rtty.seq.aria')}>
          {seqState === 'idle' ? (
            <>
              <button
                type="button"
                className="cw-macro rtty-auto-cq"
                onClick={autoCq}
                title={t('rtty.autoCq.title')}
              >
                <span className="cw-macro-key">{CQ}</span>
                <span className="cw-macro-label">{t('rtty.autoCq.label')}</span>
              </button>
              <button
                type="button"
                className="cw-macro rtty-auto-answer"
                onClick={autoAnswer}
                disabled={!heardCq}
                title={
                  heardCq
                    ? t('rtty.autoAnswer.title', { call: heardCq })
                    : t('rtty.autoAnswer.none.title')
                }
              >
                <span className="cw-macro-key">{t('rtty.autoAnswer.label')}</span>
                <span className="cw-macro-label">{heardCq ?? '—'}</span>
              </button>
            </>
          ) : (
            <>
              <span className="rtty-auto-status" aria-live="polite">
                <span className="rtty-auto-state">{seqLabel(seqState)}</span>
                {peer && <span className="rtty-auto-peer">{peer}</span>}
                {peerExchange.length > 0 && (
                  <span className="rtty-auto-exch">
                    {peerExchange.map(([k, v]) => `${k} ${v}`).join('  ')}
                  </span>
                )}
              </span>
              {abortBtn}
            </>
          )}
        </div>
      )}

      {/* THE KEYS AND THE FIXED ROW, which share one line where the dock is wide enough for
          both and fold into two where it is not (styles.css `.rtty-dock-keys`). */}
      <div className="rtty-dock-keys">
      {/* THE KEYS, in keyboard order, eight across at every width but the narrowest — or, at 12
          or 16 (Settings ▸ RTTY ▸ Macro keys), in groups of four that wrap by width (`MacroBank`).
          Senders, every one — the rule is indifferent to senders, and none of them may be
          captioned as a stop (the editor refuses it). Default Mac keyboards eat bare F-keys as
          media keys, so each key's tooltip carries the cure there. */}
      {macroKeys}

      {/* THE FIXED ROW: the Call box and the set switch (the latch and Esc/Stop stand in the send
          row below, the dock's keep row). */}
      <div className="rtty-dock-row">
        {hisCallInput}
        {fixedControls}
      </div>
      </div>

      {/* THE EDITOR — out of flow, standing on the dock's top edge over the key it edits, so it
          moves and covers no control in the dock; non-modal, so Stop TX in the TX strip stays one
          click away. Esc is decided by the cockpit's keyboard handler above, never here. */}
      {editorEl}

      <div className="cw-send cw-send-wrap cockpit-txdock-keep">
        {/* THE TX LINE (#379): what this station is sending, at the bottom of the cockpit —
            in the compose row, so the dock gains no height. Display only; see RttyTxLine. */}
        <RttyTxLine rtty={rtty} />
        {composeAndSend}
        {/* THE STOPS — the continuous-TX latch and Esc/Stop, together at the right end of the send row,
            outside every pane and outside the editable set. In the send row, not beside the keys,
            because this is the dock's KEEP ROW: on a small window at a large zoom the dock folds and
            this row alone stays parked at the bottom (cockpit-panes.css `.cockpit-txdock[data-fold]`),
            so Esc/Stop and the latch must be in it. The row wraps them onto a line of their own where
            it is narrow. */}
        {sendStops}
      </div>
      </div>
    </main>
  )
}
