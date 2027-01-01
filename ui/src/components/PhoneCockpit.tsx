// ⚠️ THIS FILE IS ON THE **PARTIAL** LIST (i18n/hardcoded-strings.test.ts), and for one
// reason only: THE PTT ROW, the pinned dock row this cockpit's stop line rests on, is still
// written in English here — the button's five labels (which ARE the accessible name
// components/stop-line.test.tsx matches; the keyed one is "ON AIR — press again to stop" with Lock
// on; "Armed — talk to transmit" shows while a streamed press waits for the voice, under the keyed
// name), its three-armed tooltip, the Lock toggle that
// decides whether the Space bar is a stop at all, and the Field Day exchange chip that
// shares the row. It moves in the transmit-path batch, with the stop-line sweeps re-run.
// Everything else is in the catalog under `phone.*` — the refusal TOASTS that row raises
// included, a toast being neither a control nor anything a sweep can see. Every dial
// reading, split offset, filter and scope width, reference level, percentage, band and mode
// name and the rig's own group plates (DSP, NR, AGC, BW, REC, SPLIT) are invariant tokens
// and stay in the code.
import { localizeRefusal } from '../radioRefusal'
import { Fragment, useEffect, useMemo, useState, useRef, type CSSProperties, type ReactNode } from 'react'
import { dismissTuneNote, useTuneNote } from '../features/yaesuTuneNote'
import { BOX_IDS, PHONE_PANEL_IDS, PHONE_PANELS, boxEntries, isBoxId, type BoxId, type PhonePanelId, type PanelLayoutApi, type PanelState } from '../features/panelState'
import { isStockPlacement, regionGroups, type PaneDrop } from '../features/panelPlace'
import { panelHost } from '../features/panelHost'
import { composingText } from '../features/contestExchange'
import type { AppSnapshot, FieldDayStatus, NeedTag, Settings, SpotRow } from '../types'
import { isOnAir } from '../types'
import { PhoneScope } from './PhoneScope'
import { hasTxBw, TxBwButton, TxMeters, TxMetersPane, TX_METERS_PANE_WEIGHT, TX_METERS_WHEN } from './TxMeters'
import { BandStrip } from './BandStrip'
import { PanelsMenu } from './PanelsMenu'
import { ArrangePanes } from './panes/ArrangePanes'
import { PaneDropLayer, gridTargets, usePaneDrag, type DropArea } from './panes/PaneDrag'
import { SpotDialog } from './SpotDialog'
import { TuningStrip } from './TuningStrip'
import { CockpitDial, CockpitHeader, CockpitPower, type CockpitHeaderPower } from './CockpitHeader'
import { PanelTools } from './FrameSheet'
import { boardHas } from '../features/boards/boardEdit'
import { boardFormOf } from '../features/widgets/formOption'
import { PHONE_SIMPLE_BOARD } from '../features/widgets/radio/radioBoards'
import { AmpStrip } from './AmpStrip'
import { CockpitTxStrip } from './CockpitTxStrip'
import { TxAlarmBanner, useTxAlarmUp } from './TxAlarmBanner'
import { CockpitPaneFrame } from './panes/CockpitPaneFrame'
import { FreedvPane } from './FreedvPane'
import { FreedvNativePane, refusalWords } from './FreedvNativePane'
import { bandMenuChannels } from '../features/radev2Channels'
import { FREEDV_BAND, RADEV2, freedvStatus, useFreedvPaneClosed, type FreedvActions } from '../features/freedvNative'
import { RegionColumnSeams } from './panes/RegionColumnSeams'
import { LeftSide } from './panes/LeftSide'
import { CockpitBox, boxLabels, foldedRailBoxes, pickForBox, useBoxSelection, type BoxSource } from './panes/CockpitBox'
import { PaneCloseButton } from './panes/PaneCloseButton'
import { PaneSeam } from './PaneSeam'
import { SCOPE_SPLIT_MAX, SCOPE_SPLIT_MIN } from '../features/paneSeam'
import { LEFT_SIDE_MIN_VW, regionColsStyle } from '../features/paneColumns'
import { useEffectiveHeightAtLeast, useEffectiveWidthAtLeast, useViewportClass } from '../useViewport'
import { useCompactChrome } from '../features/compactChrome'
import { HeaderOverflow } from './HeaderOverflow'
import { SpotsPanel } from './SpotsPanel'
import { NeededPanel } from './NeededPanel'
import type { ModeClass } from '../neededFilters'
import { PalettePicker } from './PalettePicker'
import { BandPicker } from './BandPicker'
import { VoiceKeyer, type VoiceKeyerForEnter } from './VoiceKeyer'
import { drivesAnotherStation } from '../features/durableStore'
import { showWhenDriving } from '../features/drivingRefusal'
import { STREAM_PTT_REASSERT_MS } from '../remote-web/stream-protocol'
import { EsmPlate } from './EsmPlate'
import { esmLitKeys, useEsmHost, type EsmMessage, type EsmSetting } from '../features/esmHost'
import { VOICE_SLOT_ROLES, esmRoles, esmVoiceSlots } from '../features/esmRoles'
import { esmInertText } from '../features/esmWords'
import { useEscStop } from '../useEscStop'
import { LiveLevelMeter } from './LiveMeters'
import { formatDialMhz } from './FrequencyReadout'
import { VfoBPanel } from './VfoBPanel'
// ⊘ — the shared unavailable mark. Its own module so `CockpitHeader` can print the same
// one without an import cycle through this file; see the note there.
import { Unavailable } from './UnavailableMark'
import {
  RIG_CONTROLS,
  causeFor,
  rendersRow,
  absentPlates,
  deadControlProps,
  guard,
  stepsFor,
  type ControlState,
  type RigCapsDto,
  type RigControl,
} from '../features/rigControls'
import { SMeter, SMeterRow } from './SMeter'
import { SubReceiverStrip, MainReceiverPlate, subScopeMarker } from './SubReceiverStrip'
import { FilterWidthEntry } from './FilterWidthEntry'
import { HzEntry } from './HzEntry'
import { WheelRange } from './WheelRange'
import { LogEntry } from './LogEntry'
import { CallStatsFrame, useStatsRoom, withStatsRoom } from './CallStatsPane'
import { RecentQsosFrame } from './RecentQsosPane'
import { ContestScoreChip } from './ContestScoreChip'
import {
  setPtt,
  holdPttLock,
  armStreamMic,
  releaseStreamMic,
  setRfPower,
  setScopeSpan,
  setYaesuScopeMode,
  setScopeRef,
  setFlexPanSpan,
  setFlexPanRef,
  startQsoRecording,
  stopQsoRecording,
  setTune,
  atuBypass,
  atuTune,
  haltTx,
  setTxEnabled,
  setAttDb,
  setPreampDb,
  setMonitorGain,
  setMicGain,
  setNrLevel,
  setCompLevel,
  setNotchFreq,
  setNotchPos,
  setAfGain,
  setRfGain,
  setSquelch,
  setFilterWidth,
  setIfShift,
  setContour,
  setContourFreq,
  setContourLevel,
  setRigFunc,
  setTxBw,
  setAgc,
  setSidebandOverride,
} from '../api'
import { pushToast } from '../toast'
import { sayVoxKeysNothing } from '../voxNotice'
import { isStreamInput } from '../remote-native/stream-input'
import { RotorStrip } from './RotorStrip'
import { rotorPointAt } from './rotorPointAt'
import { MemoryStrip } from './MemoryStrip'
import { BoardFrame } from '../features/boards/BoardFrame'
import { WIDGET_CATALOG } from '../features/widgets/registry'
import { RadioFrameProvider, isFramePane, type RadioFramePaneId, type RadioFramePanes } from '../features/widgets/radio/radioFrame'
import { PHONE_BOARD, CONSOLE_MIN_HEIGHT_PX, effectiveArrangement, phoneBoardFreedv, radioBoardArranged, radioBoardShown, radioTabLabel, renderRadioWidget, type RadioArrangement } from '../features/widgets/radio/radioBoards'
import { FrameNarrow, FrameWide, KEYER_FOLD_ITEM, RadioArranged, RadioBandGrid, RadioBoardTools, RadioDock, RadioDockLog, RadioHeadLine, RadioVfo, VoiceKeyerFold, readoutOf, useKeyerFold, useRadioArrangement, useRadioBoardInUse, useRadioReadouts } from './radioScreen'
import { BoardControl } from './BoardControl'
import { refuseLocked } from './boardActions'
import { showBoard } from '../features/widgets/boardHost'
import { FilterShape } from '../features/widgets/radio/FilterShape'
import { VfoBandActivity } from './VfoBandActivity'
import { useHeadFill, withHeadFill } from './ftScreen'
import type { Memory } from '../features/memories'
import { surfaceGet, surfaceSet } from '../features/windowScope'
import { setFrequency, openPanelWindow, getSettings } from '../api'
import { bandLabelForMhz, sidebandForMhz, sidebandForQsy } from '../band'
import { isRfScopeSource, NO_NATIVE_SCOPE_REASON, WF_F_MAX } from '../waterfall'
import { useWheelTune } from '../useWheelTune'
import { wheelDialOf, wheelTuneOpen } from '../wheelTuningPolicy'
import { useFilterWidth } from '../useFilterWidth'
import { useScopePassband, useScopeTune } from '../useScopeTune'
import { PASSBAND_LIMITS } from '../spectrum/markers'
import { scopeSpots } from '../spectrum/scopeSpots'
import { useWatchMatch } from '../watchlist'
import {
  bandWindow,
  isRadioScopeSource,
  loadRfSpan,
  loadScopeView,
  onlyPart,
  PHONE_SCOPE_VIEWS,
  saveRfSpan,
  saveScopeView,
  scopeViewPicked,
  sweepFor,
  useSpanAsk,
  type ScopeView,
  type TaggedSweep,
} from '../spectrum/rfSpan'
import { scopeIsSlow } from '../spectrum/sweepRate'
import { ScopeViewChips } from './ScopeViewChips'
import { useRegionCols } from '../useRegionCols'
import { useSpaceIsPtt } from '../useRovingList'
import { t } from '../i18n'
import { T } from '../i18n/T'
import { icomScopeCure } from '../rigFormChecks'
import { catDetailText } from '../features/catDetail'
import { SplitControl } from './SplitControl'
import type { MessageKey } from '../i18n'
import { useNeededBoard, useSpotsFeed } from '../features/selfFed/feeds'
import { TX_LOCK_TOAST_MS, txOtherDialWords } from '../features/txOtherDial'

/** This cockpit's INVARIANT vocabulary — the words that are technical tokens rather than
 *  prose, gathered here so the i18n guard reads them as the deliberate constants they are:
 *  the rig's own control-group names, the units the readouts print, and the two plates. */
// `DSP` itself is gone with the pane that was named after it: the toggles now live under
// Receiver and Transmitter, which say what they are FOR rather than what they are made of.
const NR = 'NR'
const AGC = 'AGC'
// The rig's own names for the two controls #95 completed. COMP is the speech processor
// (PROC on a Yaesu front panel); NOTCH is the MANUAL notch, not the automatic one.
const COMP = 'COMP'
const NOTCH = 'NOTCH'
// The three analog levels, under the rig's own front-panel names.
const AF = 'AF'
const RF = 'RF'
const SQL = 'SQL'
const HZ = 'Hz'
const BW = 'BW'
/** The IF shift's plate: SHIFT on a Yaesu front panel, named IF here so it is never read as the repeater shift. */
const SHIFT = 'IF SHIFT'
/** The contour's plate, as a Yaesu front panel prints it. */
const CONTOUR = 'CONTOUR'
/** The contour frequency's − and + step. The radio declares 1 Hz, which would take three thousand presses to cross its
 *  range; ten moves it audibly, and any other number can be typed. */
const CONTOUR_FREQ_STEP_HZ = 10
/** The transmit monitor's own plate, as it is printed on a front panel. */
const MON = 'MON'
/** The transmit bandwidth's plate, set apart from the receive filter's BW. */
const TX_BW = 'TX BW'
const DB = 'dB'
const DBM = 'dBm'
const REC = 'REC'
/** The transmit contract's own plates. `TX`, `SPLIT` and `XIT` are the rig's words and
 *  `simplex` is the mode term the DTO itself uses — all four are technical vocabulary rather
 *  than prose, so they are printed from here in every locale. */
const TX = 'TX'
/** The receive state's plate and the two dials' names: the rig's own vocabulary, the same in every language. */
const RX = 'RX'
const VFO_A = 'VFO A'
const SPLIT = 'SPLIT'
const XIT = 'XIT'
const SIMPLEX = 'simplex'
/** The keying-source plate — the rig's own word, and a warning by its presence alone. */
const VOX_ON = 'VOX'
/** The mode picker's AUTO face — the word and the sideband it resolved to, both tokens. */
const autoPlate = (sideband: string) => `AUTO·${sideband}`

/** The ADIF **Mode** a phone mode word names, or `null` when it names no phone mode at all
 *  (CW, RTTY, a PKT/data submode, a rig that reported nothing).
 *
 *  USB and LSB deliberately answer SSB. They are ADIF SUBMODEs, not Modes — `<MODE:3>USB` gets
 *  the whole record rejected by TQSL on the closed Mode enumeration, the same trap
 *  `logbook::adif_submode` documents for a bare `<MODE:9>TempoFast`, and `LOG_MODES` in the log
 *  strip omits them for that reason. AM and FM are Modes in their own right and ride through:
 *  AM is the first row of the ADIF 3.1.7 Mode enumeration (adif.org/317, read 2026-09-10), with
 *  no submodes and no import-only marking. */
function phoneAdifMode(mode: string): 'SSB' | 'FM' | 'AM' | null {
  switch (mode.trim().toUpperCase()) {
    case 'USB':
    case 'LSB':
      return 'SSB'
    case 'FM':
      return 'FM'
    case 'AM':
      return 'AM'
    default:
      return null
  }
}
/** The nudges the two steppers take, as their tooltips print them — figures, so they are
 *  supplied to the message rather than written in it. */
const FILTER_STEP_HZ = PASSBAND_LIMITS.phone.stepHz
/** The manual notch's range, the engine's own. */
const NOTCH_HZ = { min: 300, max: 3400 }
/** The last of a notch knob's positions, 0 to 255 (Icom's `14 0D`). */
const NOTCH_STEPS = 255
/** A typed notch frequency stands this long; then the number is the radio's own report again. */
const NOTCH_SETTLE_MS = 10_000

/** The AGC chips, in the order `Engine::AGC_SPEEDS` lists them: AUTO left of the three time
 *  constants, OFF right of them — most-automatic through to no AGC at all. The `id` is the
 *  token that goes on the wire and the label is a KEY, not a word: `t()` runs when the row
 *  RENDERS, so a locale switch relabels the chips and the chip is still compared on its id
 *  (the same split RF_SPANS makes, and for the same reason). */
const AGC_CHIPS = [
  { id: 'auto', labelKey: 'phone.rxDsp.agc.auto' },
  { id: 'fast', labelKey: 'phone.rxDsp.agc.fast' },
  { id: 'mid', labelKey: 'phone.rxDsp.agc.mid' },
  { id: 'slow', labelKey: 'phone.rxDsp.agc.slow' },
  { id: 'off', labelKey: 'phone.rxDsp.agc.off' },
] as const satisfies readonly { id: string; labelKey: MessageKey }[]

interface Props {
  /** Pause display subscriptions while a remote contact draft is kept hidden. */
  active?: boolean
  /** Which panels this cockpit shows or hides (⊞ Panels). Owned by the HOST (App), never
   * here — the cockpit remounts on nav and would drop the record. Absent ⇒ every panel shows
   * and the menu hides, so nothing here can hide a transmit control. */
  panels?: PanelLayoutApi<PhonePanelId>
  snap: AppSnapshot
  theme: string
  /** Click-to-work handoff from the Needed board: the callsign to prefill the log with.
   * `ts` changes on each click so re-working the same call refires the prefill. */
  pendingWork?: { call: string; ts: number } | null
  /** The host offers the FreeDV pane (receive only, `FreedvPane`): the desktop, where the station's
   *  FreeDV listeners run. Absent, the pane never renders, whatever the ⊞ record says. */
  freedvPane?: boolean
  /** What the screen asks of the station for FreeDV inside Nexus (features/freedvNative). Absent, or with no
   *  `freedvNative` in the snapshot, the screen has no FreeDV mode at all: no button, no mark, no pane of it. */
  freedvActions?: FreedvActions
  /** Called once the prefill has been applied, so the parent can clear it. */
  onConsumeWork?: () => void
  /** Apply a fresh snapshot returned by a command (so the REC toggle updates instantly
   * instead of waiting for the next poll). */
  onSnap?: (snap: AppSnapshot) => void
  /** Field Day status — when non-null the log strip switches to FD mode. */
  fieldDay?: FieldDayStatus | null
  /** Phone sub-mode from Settings ('ssb' | 'fm') — drives the mode badge, mirroring
   * the rig-mode policy's Phone arm (FM, else sideband by band). */
  phoneMode?: string
  /** Wheel-tune sensitivity (from Settings) — applied to the scope + readout wheel-tune. */
  wheelSensitivity?: number
  /** Live cluster spots (all bands/modes); the band-strip filters to SSB on the current band. */
  spots?: SpotRow[]
  /** The spots programs on Nexus's TCI server sent, for the band strip with their source. */
  tciSpots?: SpotRow[]
  /** ⛔ A click on a program's spot in the band strip: it only tunes, never `onWorkSpot`. */
  onTciSpot?: (s: SpotRow) => void
  /** Top need tag per heard call (UPPERCASE) — colours band-strip ticks by need tier. */
  needByCall?: Map<string, NeedTag>
  /** Activity type per heard call (UPPERCASE) — POTA/SOTA/DXped badges on the band strip. */
  typeByCall?: Map<string, 'Pota' | 'Sota' | 'Dxped'>
  /** Work a spotted station from the band-strip (QSY to its freq + prefill the log). */
  onWorkSpot?: (s: SpotRow) => void
  /** Recall a saved memory (App applies settings + retune + cockpit switch).
   * Absent when the Memories feature is disabled — the MEM strip then hides. */
  onRecallMemory?: (m: Memory) => void
  /** Open the Memories section (manage/groups/import). */
  onOpenMemories?: () => void
  /** Open Settings at a section id (see settings/registry.ts). Absent ⇒ the surfaces that
   * point at Settings stay plain text. */
  onOpenSettings?: (target: string) => void
  /** Open the Logbook filtered to a callsign (#192) — handed to the log strip's recall card,
   *  whose previous-contact rows become clickable when it is present. Omitted ⇒ inert rows. */
  onOpenLogbook?: (call: string, id?: string | null) => void
  /** Open the Satellites screen on a bird by NORAD id — the band picker's QO-100 row. Omitted ⇒
   *  the picker lists no QO-100 row. */
  onOpenSatellite?: (norad: number) => void
  /** The call in this cockpit's log strip, for the Rotor box beside it (LogEntry `onEntryCall`). */
  onEntryCall?: (call: string) => void
  /** What the window lends this cockpit's BOXES (2026-10-07: any pane in any area) — exactly what it
   *  lends the dashboard rail. Absent ⇒ no box is drawn or offered, whatever the record says: the hosted
   *  Remote page keeps its own panes. */
  boxes?: BoxSource
  /** Draw the screen in its board frame (features/boards): the main window's Phone. Absent: the cockpit as before
   *  (a pop-out, the hosted page, every test that renders the cockpit on its own). */
  framed?: boolean
  /** Enter Sends Message's switch for this cockpit and the voice keyer's step mapping (App, from
   *  Settings). Absent on the hosted page. */
  esmSetting?: EsmSetting
  /** The active radio is a Flex on SmartSDR CAT or Hamlib (App, from Settings): the voice keyer
   *  notes once that SSB goes out only with DAX on for voice. Absent on the hosted page. */
  flexDaxNote?: boolean
  /** The active radio is a Yaesu on Hamlib's newcat backend (App, from Settings; #441): a line beside
   *  Tune says its tone goes over USB audio, so the radio's SSB modulation source must be REAR (USB).
   *  Text only. Absent on the hosted page. */
  yaesuTuneNote?: boolean
  /** Contest mode is on but this station is out of the contest (App's: the switch on, the session not):
   *  the log line says so, with Resume, which re-enters the contest in S&P. Absent otherwise. */
  onResumeContest?: () => void
}

/** The ⊞ menu's entries: the cockpit's own panes. A box comes and goes through ⊞ Arrange's "+ Add a
 *  box" and its own ✕, never a tick. */
const PHONE_MENU = PHONE_PANEL_IDS.filter((id) => !isBoxId(id))

/** Where the board frame's head heights are kept, per window (components/radioScreen). */
const PHONE_HEAD_FILL_KEY = 'nexus.phone.headFill'
/** The ⊞ Panels ticks that keep each of the frame's panes on the board: off the board once every one of them is
 *  unticked (the panel record keeps the cockpit's own ids; Levels holds the Receiver's and the Transmitter's levels,
 *  each group under its own tick). A frame pane not listed has no tick. Read where the board is made, and only there:
 *  the cockpit hands the board every pane it can build, ticked or not. */
/** The ⊞ Panels entries that are ONE pane of the board each, and that pane's widget: on a board of the operator's own
 *  such an entry reads and writes the board (components/radioScreen `useRadioBoardInUse`). An entry that is a group
 *  inside a pane, the meters in the dock and the boxes are not here: they stay this window's record. */
const PHONE_PANE_OF_TICK: Readonly<Partial<Record<PhonePanelId, RadioFramePaneId>>> = { scope: 'radioScope', spots: 'spots', needed: 'needed', rigscope: 'rigscope', freedv: 'freedv', recent: 'lastContacts', stats: 'stats', txMetersPane: 'txMetersPane' }
/** The ⊞ entries of the record that change what head widgets draw: Band activity's markers stand on the two VFOs'
 *  band displays (components/radioScreen `useRadioBoardInUse`, refused on the air while a VFO stands in the head). */
const BAND_ACTIVITY_IN_HEAD: Readonly<Partial<Record<PhonePanelId, readonly RadioFramePaneId[]>>> = { bandActivity: ['vfoA', 'vfoB'] }
const PHONE_FRAME_TICKS: Readonly<Partial<Record<RadioFramePaneId, readonly PhonePanelId[]>>> = {
  radioScope: ['scope'],
  filterDsp: ['receiver'],
  levels: ['receiver', 'transmitter'],
  spots: ['spots'],
  needed: ['needed'],
  rigscope: ['rigscope'],
  freedv: ['freedv'],
  lastContacts: ['recent'],
  stats: ['stats'],
  txMetersPane: ['txMetersPane'],
}
/** The panes that ship shown in the frame though the cockpit ships them hidden (see `withFrameStock`). */
const FRAME_STOCK_ON: readonly PhonePanelId[] = ['spots', 'recent']

/**
 * Phone (voice) operating cockpit — casual/ragchew. The voice is the signal, so the
 * app does rig control + PTT + logging (you talk into the rig's mic; the live-mic
 * audio bridge + voice keyer land in P3-b/c). Entering forces USB/LSB by band (the
 * rig-mode keystone, wired in App).
 */
/** ⊞ Panels menu labels. The vocabulary itself lives in panelState — note what is NOT in it:
 *  the CockpitHeader (Tune / Stop TX), the PTT row and the log strip are pinned by
 *  construction, so Phone's three stop controls render outside every ⊞-removable pane and no
 *  menu entry can put the operator out of reach of one. Not "no entry hides a stop control":
 *  unticking Voice Keyer hides its ■ Stop, which is allowed — a pane's own stop is a
 *  convenience, and PTT / Stop TX / Tune are what hold the guarantee up. THE STOP LINE lives
 *  in features/panelState.ts. */
/** Resolved when the menu is BUILT — a module constant would freeze the first locale loaded. */
const phonePanelLabels = (): Record<Exclude<PhonePanelId, BoxId>, string> => ({
  // The strip itself, in this cockpit's own word for it. NOT "Waterfall": what Phone shows
  // there is a trace + waterfall of the passband (or the rig's RF panadapter when one is
  // streaming), and the header above it already calls the thing a scope. `rigscope` below is
  // a different entry — the controls that command the RADIO's scope — so the two labels have
  // to read as different things at a glance, which is why one says Controls and this does not.
  scope: t('phone.panel.scope'),
  rigscope: t('phone.panel.rigscope'),
  txmeters: t('phone.panel.txmeters'),
  txMetersPane: t('meters.tx.pane.title'),
  receiver: t('phone.panel.receiver'),
  transmitter: t('phone.panel.transmitter'),
  bandActivity: t('phone.panel.bandActivity'),
  spots: t('phone.panel.spots'),
  needed: t('phone.panel.needed'),
  recent: t('recentQsos.pane.title'),
  stats: t('callStats.pane.title'),
  freedv: t('phone.panel.freedv'),
})

/** THE SPOTS PANE'S OWN VIEW OF THE BOARD (#345, the operator's pick: "Phone spots, this band —
 *  SSB/AM/FM spots on the band you're on, like a phone operator's band map").
 *
 *  ⭐ `Phone` IS WHAT A VOICE SPOT CARRIES, read off the data rather than guessed. A spot's `mode`
 *  is the backend's frequency-derived CLASS (`propagation::classify_spot_mode`: CW | Phone |
 *  Digital, from the band plan's segments), and `submode` is only ever the token an RBN SKIMMER
 *  put on the wire (`cluster.rs::skimmer_mode`: CW, RTTY, FT8, FT4, PSK…) — no spot carries SSB,
 *  AM or FM, because no skimmer decodes a voice. The board filters on `submode ?? mode`, so this
 *  keeps a spot in a phone segment AND drops a skimmer's CW decode sitting in one (a CW signal
 *  is not a voice station, whatever segment it is in). Known edge, the backend's own: VHF/UHF FM
 *  (146.52 simplex, repeaters) classes as Digital by design (`vhf_segment`), so it is not here
 *  until its chip is ticked.
 *
 *  `scope` names this pane's copy of the board's session filters (`nexus.spots.<key>.phone`). */
const PHONE_SPOTS_SCOPE = 'phone'
/** The one-line radio head's mode menu (a Simple board's): the mode buttons' own choices, in their order; AUTO is
 *  the no-override choice, as on the buttons. Tokens, as the buttons' faces are. */
const HEAD_MODE_AUTO = 'AUTO'
const HEAD_MODES = ['USB', 'LSB', 'FM', 'AM'] as const
/** The board's tabs while RADEV2 is the mode: its pane's tab carries the mode's name. */
const radev2TabLabel: typeof radioTabLabel = (item) => (item.widget === 'freedv' ? RADEV2 : radioTabLabel(item))
const PHONE_SPOT_MODES: readonly string[] = ['Phone']
/** The Needed pane's filter record — per surface, like the board's own `neededFilters`, and
 *  never that one: a chip here and a chip on the Needed view must not move each other. */
const PHONE_NEEDED_FILTERS = 'nexus.phone.neededFilters'
/** PER-SURFACE: the audio scope's span chip, by its `id`. Absent or unknown ⇒ Auto (the rig's
 *  filter width), the default; a torn-off copy may run a different chip from the docked one. */
const PHONE_SCOPE_SPAN_KEY = 'nexus.phone.scope.span'
/** …and what it opens on while that record is empty: the Phone needs (operator, 2026-09-27:
 *  "Phone needs only — matches the Spots pane (phone spots, this band). Its chips still widen
 *  it."). `Phone` is the board's own mode class for a voice need. */
const PHONE_NEEDED_MODES: readonly ModeClass[] = ['Phone']

/** The one ⊞ entry whose tick has consequences beyond the pane going away, so the entry
 *  carries them BEFORE the tick rather than apologising after. Hiding the keyer unmounts
 *  it, and its cleanup does two things: stopVoice, which ends a message on the air, and
 *  cancelVoiceRecording, which throws away a capture in progress. The second one is
 *  destructive and is not implied by "hide a pane", so it is named here in the same breath.
 *
 *  NEITHER IS WHAT ADMITS THIS PANE TO THE VOCABULARY — nothing had to admit it. Under THE
 *  STOP LINE (features/panelState.ts) a pane is hideable unless it holds up the guarantee,
 *  and this one does not: Stop TX, Tune and PTT render outside every ⊞-removable pane. A
 *  falsified wording claimed the cleanup bought the entry; it bound every hideable pane in
 *  the app and forbade 23 of the 24. What the cleanup buys is THIS NOTE, and only it.
 *
 *  Both also announce themselves when they happen (VoiceKeyer's cleanup), for the operator
 *  who walked off the Phone screen and never opened a menu. PanelsMenu hangs this off
 *  aria-describedby, so it reaches a screen reader.
 *
 *  ⚠️ NOT MIGRATED, with the one below it. These two are ⊞ MENU NOTES, and the other four on
 *  this cockpit's menu live in `features/panelHost.ts` (the two DSP reasons), `waterfall.ts`
 *  (the native-scope reason) and `TxMeters.tsx` — none of which this batch owns. Moving the
 *  two that happen to sit in this file would leave one menu speaking two languages, so the
 *  five move together when the notes do. The announcements VoiceKeyer makes AFTER the fact
 *  did move; they are toasts, not menu prose.
 */
export const VOICE_KEYER_STOPS_ON_HIDE =
  'hiding this stops a voice message that is playing and throws away a recording in ' +
  'progress — the F-keys go with it'

/** ⊞ UNDO AND ⊞ RESET DO NOT REACH THE KEYER'S TEARDOWN. Both act on the panel record, and the keyer's fold
 *  is not in it (features/keyerFold: the dock's own key). Undo once was a second hide path, because the
 *  record held the keyer: untick, tick back, start a recording, press Undo, and the take was binned. With
 *  the fold out of the record that path is gone, so Undo carries no warning about it. Reset opens the
 *  keyer (PhoneCockpit's `onReset`): the one direction it ever moved it. The two doors that DO fold it, the
 *  dock's fold button and the ⊞ entry, both say what folding ends before the press
 *  (PhoneCockpit.keyerHide.test.tsx drives both and asks the wire). */

/** Expert DSP-function toggles. `key` matches the RadioStatus field + the set_rig_func name; the
 * cockpit only renders those the rig reports as supported (field non-null), so no dead buttons.
 *
 * ⭐ THE TWO NOTCH LABELS ARE NOT THE RIG'S VOCABULARY, and that is deliberate — everything else
 * here is. NB/NR/COMP/VOX are printed on the radio's own panel and mean the same thing on every
 * one; "Notch" is not. A Yaesu calls the AUTOMATIC notch DNF and the MANUAL one NOTCH, so
 * Hamlib's names (ANF → "Notch", MN → "MN") read to a Yaesu operator as exactly INVERTED: they
 * pressed Notch for the one you park on a heterodyne and got the hunter. Reported twice — #95
 * (FT-991A, closed) and an open FTDX-10 report — against correctly wired buttons.
 *
 * OPERATOR RULING, 2026-09-20: plain function names, the SAME on every rig. Rejected: a
 * per-vendor label table (this project has been bitten by per-model tables — five rotator models
 * sat dead at the wrong baud) and keeping Hamlib's words (the report stands, twice).
 *
 * ⚠️ WHY THEY ARE STILL LITERALS and not catalog keys, now that they are plain English rather
 * than rig tokens: the ruling says the same name in all five locales, and a catalog entry is the
 * one thing that cannot promise that — five files, five translators, and the pair's whole job is
 * that AUTO and MANUAL are told apart at a glance. The tooltips beside them ARE translated and
 * carry the explanation; these two words are the invariant token the sentence refers to.
 * `PhoneCockpit.notch.test.tsx` pins the pair by pressing each and reading the rig function back,
 * so a future re-inversion is a red test rather than a third report. */
/** ⚠️ SPLIT BY THE QUESTION THEY ANSWER, not by what Hamlib calls them (2026-09-20). These
 *  six were one list because they are one Hamlib concept — a rig FUNCTION, a boolean at an
 *  index — and that is an implementation fact about the wire, not about operating. Four of
 *  them shape what the operator HEARS and two shape what GOES OUT when they key, so they sit
 *  in different panes now and the list is two lists.
 *
 *  `chain` is the control's anchor in its pane: the ⊘ mark hangs off it, so it must be ONE
 *  control per anchor. The notch pair is the reason that matters — `notch` (ANF) and
 *  `manualNotch` (MN) are separately reported, and a shared anchor would make a rig with the
 *  automatic one look exactly like a rig with neither. */
const RX_FUNCS = [
  { key: 'nb', label: 'NB', chain: 'NB', titleKey: 'phone.dsp.nb.title' },
  { key: 'nr', label: 'NR', chain: 'NR', titleKey: 'phone.dsp.nr.title' },
  { key: 'notch', label: 'Auto notch', chain: 'ANF', titleKey: 'phone.dsp.notch.title' },
  // #95. TWO notches, and they are different controls: `notch` above is the AUTOMATIC
  // notch (Hamlib ANF), which hunts a carrier on its own; this is the MANUAL one you
  // park on a heterodyne, and it is what most operators mean by "notch".
  { key: 'manualNotch', label: 'Manual notch', chain: 'MN', titleKey: 'phone.dsp.manualNotch.title' },
] as const satisfies readonly PhoneFunc[]

/** The two that key the transmitter's audio rather than filtering the receiver's. COMP is the
 *  speech processor (PROC on a Yaesu front panel); VOX is hands-free keying — a KEYING-SOURCE
 *  control, and deliberately NOT a stop: switching VOX off changes what keys the rig, it does
 *  not end an over in flight (THE STOP LINE, features/panelState.ts). */
const TX_FUNCS = [
  { key: 'comp', label: 'COMP', chain: 'COMP', titleKey: 'phone.dsp.comp.title' },
  { key: 'vox', label: 'VOX', chain: 'VOX', titleKey: 'phone.dsp.vox.title' },
] as const satisfies readonly PhoneFunc[]

interface PhoneFunc {
  key: 'nb' | 'nr' | 'notch' | 'manualNotch' | 'comp' | 'vox'
  label: string
  chain: string
  titleKey: MessageKey
}

/** What a stepped row needs said about it. The two WORDINGS arrive already resolved, from
 *  literal `t('phone.chain.att.*')` calls at the row's own JSX — deliberately, because a
 *  `t(table[id].aria)` lookup is invisible to `hardcoded-strings.test.ts` and its four keys
 *  read to that guard as entries nothing references (it caught exactly that here).
 *
 *  `unit` is the one behavioural difference and it is not cosmetic: an attenuator's steps
 *  are decibels, a preamp's are whatever THIS radio calls each position (`1`/`2` on an
 *  Icom), so only one of the two may ever carry dB. */
interface StepRowText {
  aria: string
  title: string
  unit: boolean
}

/** ✓rig · ⌁cmd · ⊘ — HOW WELL THIS NUMBER IS KNOWN, which on a transmit readout is half the
 *  number's meaning.
 *
 *  `rig` is a genuine read-back. `cmd` is Nexus's own command with no way to confirm it: RIT,
 *  XIT and VFO A/B are write-only and optimistic (engine.rs:5558, :18262), so an offset the
 *  operator dialled on the radio's own clarifier knob is invisible to this app entirely. `off`
 *  is "there is no value here", with the reason in the tooltip.
 *
 *  ⚠️ A COMMANDED VALUE IS NEVER RENDERED AS THOUGH IT WERE READ. That is the whole rule, and
 *  it is why the emission's mark falls to `cmd` the moment XIT is non-zero — the figure is
 *  still the engine's, but part of it is now something nobody read back.
 *
 *  ⚠️ TEXT, NEVER COLOUR ALONE. The glyph is aria-hidden decoration; the WORD beside it is
 *  what a screen reader speaks and what a monochrome display shows. */
function TruthMark({ kind, title, word }: { kind: 'rig' | 'cmd' | 'off'; title: string; word?: string }) {
  const glyph = kind === 'rig' ? '✓' : kind === 'cmd' ? '⌁' : '⊘'
  // Each key written out as a literal `t()` call rather than one call over a computed key:
  // the catalog guard extracts keys by reading the source, so a computed one is invisible to
  // it and the entry it names reads as an orphan nobody references.
  const text =
    word ?? (kind === 'off' ? t('phone.unavail.mark') : kind === 'rig' ? t('phone.truth.rig.mark') : t('phone.truth.cmd.mark'))
  return (
    <span className={`ph-truth ph-truth--${kind}`} title={title}>
      <span aria-hidden="true">{glyph}</span>
      {kind === 'off' ? ' ' : ''}
      {text}
    </span>
  )
}

/** The Phone audio scope's Full width, Hz: the whole audio row (`WF_F_MAX`, 0–5000 Hz). */
const PHONE_FULL_HZ = WF_F_MAX

/** Bandscope span presets — the width of OCCUPIED SIDEBAND to show, because the scope's axis
 *  is the rig's: RF offset from the dial, dial at the 1/9 mark and the sideband filling the
 *  rest (PhoneScope's `carrierCentered`). The engine is asked for exactly 0..width — receiver
 *  audio is one-sided — so the preset is both what is captured and 3/4 of what is shown; the
 *  remaining quarter is scopeView's guard band, which has no data by construction.
 *
 *  These were briefly labelled ±4k/±2.7k/±1.5k/±800, from the fortnight the axis was
 *  symmetric. The Hz never changed meaning; the ± did, and the labels came off with it.
 *
 *  FROM THE OLD SLICES: 'Full' (0–4000, now 0–5000 with the wider audio row) and 'Voice'
 *  (300–2700) are unchanged in meaning.
 *
 *  ⭐ FULL IS THE DEFAULT (operator decision, 2026-11-03; Auto was the default before). Every audio
 *  view opens on the mode's useful audio range, never on the radio's filter: the filter is drawn
 *  as its passband box on that range, the note under the chips names it when it is what limits the
 *  picture, and the Auto chip stays for framing exactly the filter. A stored chip is kept: it is
 *  written only when the operator presses one, so a stored 'auto' is a choice, honoured like any
 *  other. Only a window that never pressed a chip opens at Full.
 *  'Low' (200–1500) is now the plain 1.5k zoom. 'High' (1500–2900) has no carrier-referenced
 *  equivalent — a window that excludes the dial cannot be drawn from it — so its slot became
 *  the tighter 800 Hz zoom.
 *
 *  The chips whose face is a WIDTH ('1.5k', '800') print it from here; 'Auto', 'Full' and
 *  'Voice' are words, and every title's figure is supplied to the sentence rather than
 *  written in it. Both resolve when the row RENDERS (a module constant would freeze the
 *  first locale loaded), so a chip is keyed and compared on `id` — the preset itself rather
 *  than the word printed on it. */
const SPANS = [
  // ⭐ 'Auto' tracks the rig's reported filter width (operator, 2026-08-16: a fixed span
  // wider than the filter shows a dead stopband — on the audio feed those pixels can never
  // light). widthHz 0 is the sentinel; the render resolves it from filterWidthHz, clamped
  // 800..PHONE_FULL_HZ, falling back to Full when the rig doesn't report one.
  {
    id: 'auto',
    widthHz: 0,
    label: () => t('phone.span.auto.label'),
    title: () => t('phone.span.auto.title'),
  },
  {
    id: 'full',
    widthHz: PHONE_FULL_HZ,
    label: () => t('phone.span.full.label'),
    title: () => t('phone.span.full.title', { khz: PHONE_FULL_HZ / 1000 }),
  },
  {
    id: 'voice',
    widthHz: 2700,
    label: () => t('phone.span.voice.label'),
    title: () => t('phone.span.voice.title', { khz: 2.7 }),
  },
  {
    id: '1.5k',
    widthHz: 1500,
    label: () => '1.5k',
    title: () => t('phone.span.zoom.title', { khz: 1.5 }),
  },
  {
    id: '800',
    widthHz: 800,
    label: () => '800',
    title: () => t('phone.span.tight.title', { hz: 800 }),
  },
] as const

/** The span a window that never pressed a chip opens on: Full (see `SPANS`). */
const PHONE_DEFAULT_SPAN = SPANS.find((sp) => sp.id === 'full') ?? SPANS[0]

/** RF panadapter zoom presets (used only when a native RF scope is streaming). 'Band' is the band
 *  the dial is in, edge to edge with a small margin (`spectrum/rfSpan.ts` `bandWindow`), drawn as an
 *  absolute window; it is the default, and a stored choice wins over it. The rest are symmetric ±Hz
 *  windows centered on the dial — scopeView maps these to absolute RF and clamps to the swept
 *  span, so "Full" (a huge window) shows the rig's WHOLE sweep rather than a passband-width sliver.
 *  Every window but Full is ASKED of the source (`useSpanAsk`, and the scope's poll for an SDR), so
 *  it is drawn at the source's own resolution rather than cropped out of a wider sweep.
 *
 *  The ± faces are measurements and stay written here; 'Full' and 'Band' are words. Keyed and
 *  compared on `id` for the same reason SPANS is.
 *
 *  THESE CHIPS ARE THE ONE CONTROL THAT SETS THE RADIO'S SPAN (CW's RF_SPANS says why): the Rig
 *  scope pane's own span row, which could leave the radio on a span no chip named, is gone, and every
 *  span it offered is here (±2.5k to ±250k; a Flex pan's 1M and 2M as ±500k and ±1M, `only: 'flex'`). */
const RF_SPANS = [
  {
    id: 'band',
    lo: -1e9,
    hi: 1e9,
    label: () => t('phone.rfZoom.band.label'),
    title: () => t('phone.rfZoom.band.title'),
  },
  {
    id: 'full',
    lo: -1e9,
    hi: 1e9,
    label: () => t('phone.rfZoom.full.label'),
    title: () => t('phone.rfZoom.full.title'),
  },
  {
    id: '±1M',
    lo: -1_000_000,
    hi: 1_000_000,
    label: () => '±1M',
    title: () => t('phone.rfZoom.span.title', { khz: 1000 }),
    only: 'flex',
  },
  {
    id: '±500k',
    lo: -500_000,
    hi: 500_000,
    label: () => '±500k',
    title: () => t('phone.rfZoom.span.title', { khz: 500 }),
    only: 'flex',
  },
  {
    id: '±250k',
    lo: -250_000,
    hi: 250_000,
    label: () => '±250k',
    title: () => t('phone.rfZoom.span.title', { khz: 250 }),
  },
  {
    id: '±100k',
    lo: -100_000,
    hi: 100_000,
    label: () => '±100k',
    title: () => t('phone.rfZoom.span.title', { khz: 100 }),
  },
  {
    id: '±50k',
    lo: -50_000,
    hi: 50_000,
    label: () => '±50k',
    title: () => t('phone.rfZoom.span.title', { khz: 50 }),
  },
  {
    id: '±25k',
    lo: -25_000,
    hi: 25_000,
    label: () => '±25k',
    title: () => t('phone.rfZoom.span.title', { khz: 25 }),
  },
  {
    id: '±10k',
    lo: -10_000,
    hi: 10_000,
    label: () => '±10k',
    title: () => t('phone.rfZoom.span.title', { khz: 10 }),
  },
  {
    id: '±5k',
    lo: -5_000,
    hi: 5_000,
    label: () => '±5k',
    title: () => t('phone.rfZoom.span.title', { khz: 5 }),
  },
  {
    id: '±2.5k',
    lo: -2_500,
    hi: 2_500,
    label: () => '±2.5k',
    title: () => t('phone.rfZoom.span.title', { khz: 2.5 }),
  },
] as const

/** The FT-710's OWN span ladder (CAT reference, `SS` P2=5) — these command the RADIO, not a crop.
 *
 *  The operator's expectation, and it is the right one: the app's panadapter should reflect the
 *  radio's, its settings and its width. Cropping the row client-side shows a narrower window of the
 *  SAME sweep — ±5 kHz out of 200 kHz is ~42 of 850 bins stretched across the panel, which is why
 *  it looked coarse. Asking the RADIO for a 10 kHz sweep puts all 850 bins across it: 12 Hz per bin
 *  instead of 235.
 *
 *  `label` is the radio's own name for the rung (the FT-710 menu says "200 kHz", never "±100k").
 *  `halfHz` is what goes on the wire, because `setScopeSpan` was written for Icom CI-V 27 15 and its
 *  argument is ± half the sweep; the backend doubles it back. Every rung the rig has is offered —
 *  a span it cannot sweep is refused rather than rounded, so the two ladders cannot drift apart. */
const YAESU_SPANS = [
  { label: '1k', halfHz: 500 },
  { label: '2k', halfHz: 1_000 },
  { label: '5k', halfHz: 2_500 },
  { label: '10k', halfHz: 5_000 },
  { label: '20k', halfHz: 10_000 },
  { label: '50k', halfHz: 25_000 },
  { label: '100k', halfHz: 50_000 },
  { label: '200k', halfHz: 100_000 },
  { label: '500k', halfHz: 250_000 },
  { label: '1M', halfHz: 500_000 },
] as const

/** #384: how far one wheel notch moves a Phone slider (`WheelRange`). 2 % on a 0–100 % level:
 *  fifty notches end to end, about two turns of an ordinary wheel, fine enough to ride AF gain and
 *  quick enough to cross the range. RF power moves 1 %, its own step and the finest it has: an
 *  amplifier's drive is set to within a few watts, and a flick is bounded to four notches. The
 *  notch, the scope references and the scope's G and Z move one of their own steps. */
const LEVEL_WHEEL_STEP = 2

/** The controls that keep Space for themselves on Phone: there it presses them and does not talk.
 *  · The ⊞ Panels popover: it is buttons (Undo, Reset), and as a talk key Space keyed the rig there AND swallowed
 *    the press (operator ruling, 2026-09-29).
 *  · The dial, which Space opens for typing (FrequencyReadout), and a past contact's comment arrow (RecallPanel).
 *  · The right-click menus of a call and of a band, while one is open: their anchor keeps every key from the
 *    screen under them (CallRowMenu, BandHideMenu), and their submenus stand elsewhere in the page.
 *  Text fields and tick boxes keep it too (`isField`). Everywhere else Space talks and Enter presses. */
const keepsSpace = (t: EventTarget | null) =>
  t instanceof Element &&
  (t.closest('.panels-menu-pop, .readout.editable, .recall-log-cmt-toggle') != null ||
    (t.closest('[role="menu"]') != null && document.querySelector('.call-row-menu-anchor') != null))

/** From a press of Space until the next one, its repeats reach nothing in the window, wherever the keyboard has gone
 *  meanwhile. Kept outside the screen's own listeners: Lock ticked, or Phone left, with Space still down must not
 *  hand the rest of the hold to whatever has the keyboard then. The key-up is left alone: it is what unkeys. */
function muteSpaceRepeats() {
  const down = (e: KeyboardEvent) => {
    if (e.code !== 'Space') return
    if (!e.repeat) return window.removeEventListener('keydown', down, true)
    e.preventDefault()
    e.stopPropagation()
  }
  window.addEventListener('keydown', down, true)
}

export function PhoneCockpit({ esmSetting, flexDaxNote, yaesuTuneNote, onResumeContest, active = true, snap, theme, pendingWork, freedvPane, freedvActions, onConsumeWork, onSnap, fieldDay, phoneMode, wheelSensitivity, spots, tciSpots, onTciSpot, needByCall, typeByCall, onWorkSpot, onRecallMemory, onOpenMemories, onOpenSettings, onOpenLogbook, onOpenSatellite, onEntryCall, panels, boxes, framed = false }: Props) {
  // The Spots board exactly as App wires the Spots VIEW (#345) — its handlers, not a copy of them — so
  // working a row from the Spots pane is the view's own act, and the Needed board as App wires the Needed
  // VIEW: self-fed (features/selfFed/feeds). `spots` is the feed. Absent ⇒ no Spots (Needed) pane to
  // show, ticked or not.
  const spotsBoard = useSpotsFeed()?.board
  const neededBoard = useNeededBoard()
  // The compact chrome (features/compactChrome): md and up, the meters stand in the TX strip and the
  // dock is one row.
  const chrome = useCompactChrome()
  const laptopWide = useViewportClass() === 'md'
  const alarmUp = useTxAlarmUp(snap.txAlarms)
  // The frame's Contact pane: where the log form draws its station card (LogEntry `recallHost`).
  const [contactHost, setContactHost] = useState<HTMLDivElement | null>(null)
  // The frame's scope: where its toolbar is drawn (the scope's title row).
  const [scopeTools, setScopeTools] = useState<HTMLDivElement | null>(null)
  // A compact Spots pane's head goes in its frame's title line.
  const [spotsHead, setSpotsHead] = useState<HTMLDivElement | null>(null)
  const [pickedArrangement, setArrangement] = useRadioArrangement('phone')
  // On Auto, the Console only where the window is tall enough for it (radioBoards `effectiveArrangement`).
  const arrangement = effectiveArrangement(pickedArrangement, useEffectiveHeightAtLeast(CONSOLE_MIN_HEIGHT_PX))
  const readouts = useRadioReadouts('phone')
  // A call picked in the FreeDV pane, for the log strip — the Needed board's hand-off shape, held
  // here because it never leaves this cockpit.
  const [freedvWork, setFreedvWork] = useState<{ call: string; ts: number } | null>(null)
  // RADEV2 INSIDE NEXUS: a sixth mode button and what follows from it, only where the station reports it and the
  // window can ask for it. `freedvOn`: it is the mode now.
  const freedvNative = freedvPane === true && freedvActions ? (snap.freedvNative ?? null) : null
  const freedvOn = freedvNative?.selected === true
  // Keyed by something that is not Nexus: what goes out is not RADEV2.
  const radioKeyed = snap.radio.rigKeyed === true && !snap.radio.txBusyReason && !snap.radio.transmitting
  const [freedvClosed, setFreedvClosed] = useFreedvPaneClosed()
  // The live S-meter (shared 100 ms poll, lock-free backend) is read by the scope itself (`liveSmeter`): held
  // here, every reading drew this whole screen again to change one strip of the scope's (#611).
  const [power, setPower] = useState(100) // % — only pushed to the rig once touched
  // Mirror the RIG's real level (CAT read-back / last commanded) so the slider
  // never lies at a guessed 100% — but never fight an in-flight drag.
  const dragging = useRef(false)
  useEffect(() => {
    const rb = snap.radio.rfPower
    if (rb != null && !dragging.current) {
      const pct = Math.round(rb * 100)
      setPower((p) => (Math.abs(p - pct) >= 2 ? pct : p))
    }
  }, [snap.radio.rfPower])
  const [mic, setMic] = useState(50) // % mic gain — pushed to the rig once touched
  const micDragging = useRef(false)
  useEffect(() => {
    const rb = snap.radio.micGain
    if (rb != null && !micDragging.current) {
      const pct = Math.round(rb * 100)
      setMic((m) => (Math.abs(m - pct) >= 2 ? pct : m))
    }
  }, [snap.radio.micGain])
  const shownMic = mic
  const changeMic = (pct: number) => {
    setMic(pct)
    void setMicGain(pct / 100).catch(error => pushToast(String(error), 'error'))
  }
  // ── THE TX MONITOR'S LEVEL (2026-09-22) ──────────────────────────────────────────────
  // Same optimistic shape as MIC above, and deliberately NOT through `useRadioLevels`:
  // `MONITOR_GAIN` is not one of the remote protocol's `RadioLevel`s, and inventing an entry
  // for it would widen the station-operation surface a browser observer may command — a
  // trust decision, not a cockpit one. So it is LOCAL ONLY.
  const [mon, setMon] = useState(0) // % TX-monitor level — pushed to the rig once touched
  const monDragging = useRef(false)
  useEffect(() => {
    const rb = snap.radio.monitorGain
    if (rb != null && !monDragging.current) {
      const pct = Math.round(rb * 100)
      setMon((m) => (Math.abs(m - pct) >= 2 ? pct : m))
    }
  }, [snap.radio.monitorGain])
  const changeMon = (pct: number) => {
    setMon(pct)
    void setMonitorGain(pct / 100)
      .then((s) => s && onSnap?.(s))
      .catch(() => pushToast(t('phone.monitor.failed'), 'error'))
  }
  /**
   * ⛔ A PAD IS PICKED, NOT SET, so this sends the operator's chip and nothing else.
   *
   * `set_att_db` / `set_preamp_db` REJECT any value that is not in the radio's own step
   * list — deliberately, because a rig NAKs an unheld pad or silently substitutes its
   * neighbour, and either way the front end moves by an amount nobody chose. The chips are
   * rendered FROM that list, so a refusal here means the list changed under a press (a
   * radio handoff mid-click); it is said rather than swallowed.
   */
  const pickStep = (which: 'ATT' | 'PRE', db: number) => {
    void (which === 'ATT' ? setAttDb(db) : setPreampDb(db))
      .then((s) => s && onSnap?.(s))
      .catch(() => pushToast(t('phone.chain.failed', { plate: which }), 'error'))
  }
  const [nr, setNr] = useState(30) // % noise-reduction level — pushed once touched
  const nrDragging = useRef(false)
  useEffect(() => {
    const rb = snap.radio.nrLevel
    if (rb != null && !nrDragging.current) {
      const pct = Math.round(rb * 100)
      setNr((n) => (Math.abs(n - pct) >= 2 ? pct : n))
    }
  }, [snap.radio.nrLevel])
  // #95's two additions, both the same shape as NR above: mirror the rig's own value so the
  // slider shows where the knob really is, and never fight an in-flight drag.
  const [comp, setComp] = useState(50)
  const compDragging = useRef(false)
  useEffect(() => {
    const rb = snap.radio.compLevel
    if (rb != null && !compDragging.current) {
      const pct = Math.round(rb * 100)
      setComp((c) => (Math.abs(c - pct) >= 2 ? pct : c))
    }
  }, [snap.radio.compLevel])
  const shownComp = comp
  const changeComp = (pct: number) => {
    setComp(pct)
    void setCompLevel(pct / 100).catch(error => pushToast(String(error), 'error'))
  }
  // HZ, not a percentage — the notch sits at an audio frequency and the operator is placing it
  // on a heterodyne by ear. A 10 Hz step is fine enough to null a tone and coarse enough to
  // sweep the passband without a hundred CAT writes.
  const [notchHz, setNotchHz] = useState(1000)
  const notchDragging = useRef(false)
  useEffect(() => {
    const rb = snap.radio.notchFreqHz
    if (rb != null && !notchDragging.current) {
      // To the hertz: a typed frequency is not on the slider's 10 Hz grid, nor is the radio's answer.
      setNotchHz(Math.round(rb))
    }
  }, [snap.radio.notchFreqHz])
  const shownNotch = notchHz
  const notchSettle = useRef<number | undefined>(undefined)
  useEffect(() => () => window.clearTimeout(notchSettle.current), [])
  const notchRead = useRef(snap.radio.notchFreqHz)
  notchRead.current = snap.radio.notchFreqHz
  // A typed frequency the radio rounds back to the one it had changes nothing it reports, so the
  // effect above never runs: look once, after the radio has been read again.
  const typeNotch = (hz: number) => {
    changeNotch(hz)
    notchSettle.current = window.setTimeout(() => {
      if (notchRead.current != null) setNotchHz(Math.round(notchRead.current))
    }, NOTCH_SETTLE_MS)
  }
  const changeNotch = (hz: number) => {
    window.clearTimeout(notchSettle.current)
    setNotchHz(hz)
    void setNotchFreq(hz).catch(error => pushToast(String(error), 'error'))
  }
  // …OR ITS POSITION, on a radio that reports no frequency for it (every Icom, #768). In the radio's own 256 steps,
  // and mirrored to the step: a whole percent would skip over a whistle.
  const [notchStep, setNotchStep] = useState(128)
  const readNotchStep = snap.radio.notchPos == null ? null : Math.round(snap.radio.notchPos * NOTCH_STEPS)
  const notchStepRead = useRef(readNotchStep)
  notchStepRead.current = readNotchStep
  useEffect(() => {
    if (readNotchStep != null && !notchDragging.current) setNotchStep(readNotchStep)
  }, [readNotchStep])
  const changeNotchStep = (step: number) => {
    setNotchStep(step)
    void setNotchPos(step / NOTCH_STEPS)
      .then((s) => s && onSnap?.(s))
      .catch((error) => {
        if (notchStepRead.current != null) setNotchStep(notchStepRead.current)
        pushToast(String(error), 'error')
      })
  }
  // The three analog levels, each the same shape as NR/COMP above: mirror the rig's own
  // value so the slider shows where the knob really is, and never fight an in-flight drag.
  const [af, setAf] = useState(50)
  const afDragging = useRef(false)
  useEffect(() => {
    const rb = snap.radio.afGain
    if (rb != null && !afDragging.current) {
      const pct = Math.round(rb * 100)
      setAf((a) => (Math.abs(a - pct) >= 2 ? pct : a))
    }
  }, [snap.radio.afGain])
  const shownAf = af
  const changeAf = (pct: number) => {
    setAf(pct)
    void setAfGain(pct / 100).catch(error => pushToast(String(error), 'error'))
  }
  const [rfg, setRfg] = useState(100)
  const rfgDragging = useRef(false)
  useEffect(() => {
    const rb = snap.radio.rfGain
    if (rb != null && !rfgDragging.current) {
      const pct = Math.round(rb * 100)
      setRfg((r) => (Math.abs(r - pct) >= 2 ? pct : r))
    }
  }, [snap.radio.rfGain])
  const shownRfg = rfg
  const changeRfg = (pct: number) => {
    setRfg(pct)
    void setRfGain(pct / 100).catch(error => pushToast(String(error), 'error'))
  }
  const [sql, setSql] = useState(0)
  const sqlDragging = useRef(false)
  useEffect(() => {
    const rb = snap.radio.squelch
    if (rb != null && !sqlDragging.current) {
      const pct = Math.round(rb * 100)
      setSql((q) => (Math.abs(q - pct) >= 2 ? pct : q))
    }
  }, [snap.radio.squelch])
  const shownSql = sql
  const changeSql = (pct: number) => {
    setSql(pct)
    void setSquelch(pct / 100).catch(error => pushToast(String(error), 'error'))
  }
  const shownNr = nr
  const changeNr = (pct: number) => {
    setNr(pct)
    void setNrLevel(pct / 100).catch(error => pushToast(String(error), 'error'))
  }
  // AGC speed — the chip lights on the click, then the rig gets the last word. Reading
  // snap.radio.agc directly lagged ~0.75–1.5 s: setAgc's snapshot returns the OLD rig read-back
  // (rig_agc.or(agc)) until the next RX poll, so the clicked chip wouldn't light up. DERIVED
  // rather than a remembered mirror, because a mirror synced only "when the snapshot changes"
  // is blind to a REFUSAL — a rig whose Hamlib backend lacks that AGC step answers RPRT -1, the
  // read-back never moves, and the chip claimed a speed the radio never took.
  const [agcPick, setAgcPick] = useState<string | null>(null)
  const agc =
    agcPick != null && agcPick !== snap.radio.refusedAgc ? agcPick : (snap.radio.agc ?? null)
  const changeAgc = (sp: 'auto' | 'fast' | 'mid' | 'slow' | 'off') => {
    setAgcPick(sp)
    void setAgc(sp)
      .then((s) => s && onSnap?.(s))
      .catch(showWhenDriving)
  }
  // Native Icom scope reference level, in tenths of a dB (−200..+200 = −20.0..+20.0 dB).
  const [scopeRefTenths, setScopeRefTenths] = useState(0)
  const changeScopeRef = (tenths: number) => {
    setScopeRefTenths(tenths)
    void setScopeRef(tenths).catch(showWhenDriving)
  }
  const [keyed, setKeyed] = useState(false)
  /** Mirrors `keyed` for the window key handlers, which capture their closure once per
   *  effect run — the release must act on what is TRUE when it fires, not on what was true
   *  when it was bound. See the space-release comment below. */
  const keyedRef = useRef(false)
  useEffect(() => {
    keyedRef.current = keyed
  }, [keyed])
  // Bandscope span (audio-window zoom within the captured passband — this is
  // soundcard audio, not RF IQ, so "span" means which slice of the passband
  // fills the scope).
  const [span, setSpan] = useState<(typeof SPANS)[number]>(
    () => SPANS.find((sp) => sp.id === surfaceGet(PHONE_SCOPE_SPAN_KEY)) ?? PHONE_DEFAULT_SPAN,
  )
  const [rfSpanPick, setRfSpanState] = useState<(typeof RF_SPANS)[number]>(() => {
    const id = loadRfSpan('phone', RF_SPANS.map((sp) => sp.id), 'band')
    return RF_SPANS.find((sp) => sp.id === id) ?? RF_SPANS[0]
  })
  const setRfSpan = (sp: (typeof RF_SPANS)[number]) => {
    setRfSpanState(sp)
    saveRfSpan('phone', sp.id)
  }
  // The row's own span as the source sweeps it (PhoneScope `onSweep`), for `useSpanAsk`, tagged with
  // the radio and source it was reported under (`sweepFor`: after a swap it is the old radio's).
  const [scopeSweep, setScopeSweep] = useState<TaggedSweep | null>(null)
  // Live scope feed (reported by PhoneScope) — keeps the "RX audio" label honest when a
  // native RF panadapter is driving the scope (show the real RF span instead).
  const [scopeFeed, setScopeFeed] = useState<{ source: string; loHz: number; hiHz: number } | null>(
    null,
  )
  // True while a native RF panadapter (Flex/Icom CI-V) is actually streaming the scope. Drives
  // the whole panel's identity: when the rig's real RF spectrum is live we drop the audio-passband
  // framing (the "RX audio" label and the audio-Hz span chips) so the operator sees ONE unambiguous
  // display — the panadapter — instead of RF spectrum wrapped in audio-passband chrome.
  const nativeRf = scopeFeed != null && isRfScopeSource(scopeFeed.source)
  // THE RADIO'S OWN SCOPE, ONCE SEEN, for this radio (CW's twin says why): only then does the view
  // chip show, RF (the default) or Audio, kept per window and validated on load (`loadScopeView`).
  const [rigScopeOf, setRigScopeOf] = useState<{ radio: number | undefined } | null>(null)
  const rigScope = rigScopeOf != null && rigScopeOf.radio === snap.activeRadioId
  const [scopeView, setScopeViewState] = useState<ScopeView>(() => loadScopeView('phone'))
  // Whether the operator picked the view (here or in an earlier open of this window), not the default.
  const [viewPicked, setViewPicked] = useState(() => scopeViewPicked('phone'))
  // How fast the radio's scope is sweeping, as measured where it is drawn (PhoneScope `onSweepRate`).
  const [sweepRate, setSweepRate] = useState<number | null>(null)
  const setScopeView = (v: ScopeView) => {
    setScopeViewState(v)
    setViewPicked(true)
    saveScopeView('phone', v)
    setScopeFeed(null)
    setSweepRate(null)
  }
  // AUDIO: the sound-card view alone, which never gives way to the radio's scope (`feed='audio'`).
  const audioOnlyView = rigScope && scopeView === 'audio'
  // RF the operator PICKED: the radio's scope only (`feed='rf'`), never the audio FFT in a gap
  // between its sweeps (CW's twin `singleFeed` says why). RF by DEFAULT stays the rig scope read,
  // which gives way to the audio view when the radio's scope stops, so an operator who never chose
  // RF is not left on an empty scope. Before a radio scope is seen, the rig scope read finds it.
  const singleFeed = audioOnlyView ? 'audio' : rigScope && scopeView === 'rf' && viewPicked ? 'rf' : 'scope'
  const noteFeed = (source: string, loHz: number, hiHz: number) => {
    setScopeFeed({ source, loHz, hiHz })
    if (isRadioScopeSource(source) && !rigScope) setRigScopeOf({ radio: snap.activeRadioId })
  }
  // The RF window the chosen span draws, absolute Hz: the band's for Band (null off every band, which
  // then draws as Full), the dial's ± for the ± chips, none for Full.
  const dialHzNow = snap.radio.dialMhz > 0 ? Math.round(snap.radio.dialMhz * 1e6) : null
  // The spans this source offers: every rung the old rig-span buttons had, and for a Flex pan its 1M and 2M
  // too. A stored pick the source does not offer (±1M kept from a Flex, then an Icom) is drawn as the
  // default, and stays stored for the radio that offers it.
  const rfOffered = RF_SPANS.filter((sp) => !('only' in sp) || sp.only === scopeFeed?.source)
  const rfSpan =
    rfOffered.find((sp) => sp.id === rfSpanPick.id) ?? rfOffered.find((sp) => sp.id === 'band') ?? rfOffered[0]
  const bandFit = rfSpan.id === 'band' ? bandWindow(dialHzNow) : null
  const rfWant =
    rfSpan.id === 'band'
      ? bandFit
      : rfSpan.id === 'full' || dialHzNow == null
        ? null
        : { loHz: dialHzNow + rfSpan.lo, hiHz: dialHzNow + rfSpan.hi }
  // Ask the radio for the sweep that holds it (Icom CI-V, the Flex pan); never while on the air.
  useSpanAsk({
    radio: snap.activeRadioId,
    source: nativeRf && scopeFeed ? scopeFeed.source : null,
    dialHz: dialHzNow,
    want: rfWant,
    choice: rfSpan.id,
    sweep: sweepFor(scopeSweep, snap.activeRadioId, nativeRf && scopeFeed ? scopeFeed.source : null),
    transmitting: snap.radio.transmitting || keyed,
    send: (a) =>
      void (a.kind === 'civ' ? setScopeSpan(a.halfHz) : setFlexPanSpan(a.hz))
        .then((s) => onSnap?.(s))
        .catch(showWhenDriving),
  })
  // The scope's spot tags: Band Activity's set (SSB spots on this band), each with its mark.
  // A watched spot's tag takes its watch entry's colour, as the band map's does (#634).
  const watchOf = useWatchMatch()
  const scopeTags = useMemo(
    () =>
      scopeSpots(spots ?? [], 'Phone', snap.radio.band, needByCall, typeByCall, (s) =>
        watchOf({ call: s.call, entity: s.entity, grid: s.grid })?.color,
      ),
    [spots, snap.radio.band, needByCall, typeByCall, watchOf],
  )
  // The FT-710 is the one native scope whose SPAN this app can command over plain CAT, so its
  // control row is the rig's own ladder. Icom/Flex take the RF span chips, which ask the radio for
  // the sweep that holds the chosen window (`useSpanAsk`).
  // TWO DIFFERENT QUESTIONS, and conflating them cost the operator the only way out of FIX.
  //
  // `yaesuScope` — does this radio have a scope Nexus is talking to? True as soon as the mode code
  // has been read over CAT, which happens whether or not the sweep can be PLACED. The controls hang
  // off this.
  // `yaesuRf` — are RF rows arriving right now? The view bounds hang off this, because when the feed
  // falls back to sound-card audio the axis really is audio.
  //
  // Gating the controls on the feed made them vanish exactly when they were needed: in FIX with no
  // start stated no rows flow, so the panadapter block unmounted — and the position select went
  // with it, leaving no way to get back to Center and no way to see why the panel had emptied.
  //
  // The original wording here justified that by a "FIX starts here" button being taken away with
  // the block. There is no such button: the chip-row input that would have driven one was removed
  // once the band-edge derivation proved right on the air (see `RadioProfile::yaesu_fix_starts`),
  // and `Engine::set_yaesu_fix_start` still has no caller. The reason to keep the controls mounted
  // survives that — it is the position select, not a start button, that must not disappear.
  const yaesuScope = snap.radio.scopeModeCode != null
  const yaesuRf = scopeFeed?.source === 'yaesu'
  // What the radio reports, so the two selects show the rig's state rather than a local guess.
  // `scopeModeCode` is the `SS` P3 byte widened for JSON; an unknown code shows as Center, which is
  // the only position this app can place anyway.
  const yaesuPosition: 'center' | 'cursor' | 'fix' = (() => {
    switch (snap.radio.scopeModeCode ?? 0x34) {
      case 0x31: case 0x36: case 0x37: return 'cursor'
      case 0x32: case 0x39: case 0x41: return 'fix'
      default: return 'center'
    }
  })()
  // The span the radio is sweeping, matched back onto the ladder for the <select>'s value.
  const yaesuSpanLabel =
    YAESU_SPANS.find((sp) => scopeFeed != null && Math.abs((scopeFeed.hiHz - scopeFeed.loHz) - sp.halfHz * 2) < sp.halfHz * 0.1)?.label ??
    YAESU_SPANS[7].label

  // True only when the rig's own Icom scope is streaming (span/ref are Icom CI-V commands; the
  // Flex panadapter has a different control path, so gate on 'civ' specifically, not any RF feed).
  const civScope = scopeFeed?.source === 'civ'
  // FlexRadio SmartSDR panadapter — its own span/ref command path (display pan set …).
  const flexScope = scopeFeed?.source === 'flex'
  // A quiet hint while the radio's scope is slow: its SPEED read back where the station reports it,
  // else the rate measured here (`scopeIsSlow`, the one rule). SPEED is never sent to the radio.
  const slowScope = scopeIsSlow(snap.radio.scopeRate, scopeFeed?.source, sweepRate)
  const [flexRefDbm, setFlexRefDbm] = useState(-80)
  const changeFlexRef = (dbm: number) => {
    setFlexRefDbm(dbm)
    void setFlexPanRef(dbm)
      .then((s) => onSnap?.(s))
      .catch(showWhenDriving)
  }
  const [lock, setLock] = useState(false) // hands-free PTT (toggle instead of hold)
  const [recBusy, setRecBusy] = useState(false) // in-flight guard for the record toggle
  const [spotOpen, setSpotOpen] = useState(false) // spot-to-cluster popup
  const [spotCall, setSpotCall] = useState('') // seed: '' from the toolbar, the typed call from LogEntry
  // The call the operator is working RIGHT NOW, reported up by the log strip on every change.
  // ⭐ Not `spotCall`, which is only captured when Spot is pressed and is stale or empty the rest
  // of the time — a Beam button reading it would point at the last station spotted.
  //
  // ⚠️ REPORT DIRECTION ONLY: `onCallChange` without `cwLive`. RttyCockpit passes BOTH halves
  // because a decoder fills its box and the strip has to take that fill; nothing fills Phone's
  // call but the operator's own typing, so the fill half has no source here. Passing `cwLive`
  // anyway would ACTIVATE LogEntry's clear-on-empty branch (`logCall` is set to '' when the
  // host's box goes empty) against a host that has no box — see the test below.
  const [workedCall, setWorkedCall] = useState('')
  // The call the Stats pane follows: the strip's call once it has stood (LogEntry `onEntryCall`),
  // so a call typed a key at a time is asked about once, not per keystroke.
  const [statsCall, setStatsCall] = useState('')
  // Wheel-to-tune over the bandscope, sharing the tuning strip's step selector.
  // Tuning step, persisted per cockpit ('nexus.phone.tuneStep'): the cockpit unmounts on every
  // mode switch, so plain state reset the step to 100 Hz on each round-trip (FTDX10
  // report 2026-07-21 — the third remount-state-loss bug today). localStorage so a
  // CW operator's 10 Hz survives restarts too, like nexus.cw.sensitivity.
  const [tuneStep, setTuneStep] = useState(() => {
    try {
      const v = Number(localStorage.getItem('nexus.phone.tuneStep'))
      return Number.isFinite(v) && v > 0 ? v : 100
    } catch {
      return 100
    }
  })
  useEffect(() => {
    try {
      localStorage.setItem('nexus.phone.tuneStep', String(tuneStep))
    } catch {
      /* ignore */
    }
  }, [tuneStep])
  // The last output power the rig actually measured — see the transmit contract below.
  const lastPoW = useRef<number | null>(null)
  const scopeRef = useRef<HTMLDivElement>(null)
  // The scope strip its height divider sizes: the divider sets its CSS var on the strip's
  // parent (the shell) and measures the range the layout honours (on a short window the pane
  // region's floor stops the strip below its own max-height).
  const scopePanelRef = useRef<HTMLElement>(null)
  useWheelTune(scopeRef, {
    dialMhz: snap.radio.dialMhz,
    dialOf: wheelDialOf(snap.radio),
    sideband: snap.radio.sideband || 'USB',
    enabled: wheelTuneOpen(snap.radio),
    stepHz: tuneStep,
    sensitivity: wheelSensitivity,
    onSnap,
  })

  // AUTO sideband from the rig-mode policy — FM when the FM sub-mode is selected, else sideband
  // by band (LSB <10 MHz except 60 m, USB above). The operator can override this transiently (below).
  // FM as well while the engine holds the rig on an FM channel (`fmChannel`): Phone entered from
  // the SSTV screen on 144.500 goes on commanding FM there, which this copy of the policy cannot see.
  const sidebandAuto =
    snap.radio.fmChannel || phoneMode?.toLowerCase() === 'fm' ? 'FM' : sidebandForMhz(snap.radio.dialMhz)
  // Transient operator override ("USB"/"LSB"/"FM") or null = AUTO. The COMMANDED mode (canonical
  // for TX/logging + what the rig is set to) is the override when set, else the band-auto sideband.
  const modeOverride = snap.radio.sidebandOverride ?? null
  // FreeDV is upper sideband on every band.
  const commandedMode = freedvOn ? 'USB' : (modeOverride ?? sidebandAuto)
  const pickMode = (m: 'USB' | 'LSB' | 'FM' | 'AM' | null) => {
    // It ends FreeDV as well, at the station.
    void setSidebandOverride(m)
      .then((s) => s && onSnap?.(s))
      .catch(() => pushToast(t('phone.mode.failed'), 'error'))
  }
  /** One request of the FreeDV mode's: its snapshot applied, a refusal said in the station's own words. */
  const askFreedv = (request: (a: FreedvActions) => Promise<AppSnapshot | void>) => {
    if (!freedvActions) return
    void request(freedvActions)
      .then((s) => s && onSnap?.(s))
      .catch((e) => pushToast(String(e), 'error'))
  }
  // Whether the app can actually control the rig. Without CAT (VOX/serial PTT) the dial +
  // mode can't be set or read back — surface that so it's clear, not silently broken.
  const catOk = snap.radio.catOk === true

  // Click/drag tuning from the bandscope (Flex-style): clicks command immediately, a
  // drag coalesces to one CAT write per ~120 ms. PhoneScope does the signal-snap math
  // and reports the final dial; this hook just commands it.
  const onScopeTune = useScopeTune({
    sideband: commandedMode,
    enabled: catOk && !snap.radio.txBusyReason && !snap.radio.transmitting,
    onSnap,
  })

  // The settings the scope's Icom hint reads (`icomScopeCure`): the ACTIVE radio's model,
  // connection, baud and CI-V switch, so it is read again on a radio switch. Display only.
  const [scopeSettings, setScopeSettings] = useState<Settings | null>(null)
  useEffect(() => {
    if (!active) return
    let alive = true
    void getSettings()
      .then((s) => {
        if (alive && s) setScopeSettings(s)
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [active, snap.activeRadioId])

  // RX filter / passband width — the rig's read-back (null = unknown/default). The ± stepper
  // nudges it 100 Hz within a sane SSB/CW span, seeded from the current value or a 2.4 kHz default.
  const filterHz = snap.radio.filterWidthHz ?? null
  // The audio scope's width: the chip's own, or Auto's — the filter, clamped 800..Full, and Full
  // when the radio reports none.
  const phoneAudioWidth = span.widthHz || Math.min(PHONE_FULL_HZ, Math.max(800, filterHz ?? PHONE_FULL_HZ))
  // The audio is what came through the RADIO's filter, so where the window is wider than that
  // filter the rest of it is the stopband and can never show a signal. Say so (the CW scope's note),
  // or a 2.4 kHz filter in Full reads as a scope cut short. Never in Auto, which frames the filter.
  const filterLimits =
    !nativeRf && span.id !== 'auto' && filterHz != null && filterHz > 0 && filterHz < phoneAudioWidth
  // An Icom whose own wide scope is one setting away (`icomScopeCure`, the CW scope's hint): the
  // audio view is all an operator on Hamlib ever sees, with nothing saying the radio's panadapter
  // can be drawn here.
  const scopeCure = !nativeRf && scopeSettings ? icomScopeCure(scopeSettings) : null
  const settingsLink = (where: string) =>
    onOpenSettings ? (
      <button type="button" className="settings-linkbtn" onClick={() => onOpenSettings(where)} />
    ) : (
      <strong />
    )
  // What a width or a notch is for: one being typed is dropped when this changes under it.
  const filterOf = `${snap.activeRadioId}|${snap.radio.rigMode}|${snap.radio.band}`
  const filterWidth = useFilterWidth({
    hz: filterHz,
    defaultHz: 2400,
    limits: PASSBAND_LIMITS.phone,
    of: filterOf,
    onSnap,
    onError: () => pushToast(t('phone.filter.failed'), 'error'),
  })

  // Rig's actual mode read back over CAT. `commandedMode` stays canonical for TX; this is what
  // flags when the rig's mode disagrees, so the badge never silently lies — and, since the
  // 2026-09-10 AM report below, it is also what the LOG believes.
  const rigMode = (snap.radio.rigMode ?? '').toUpperCase()
  // Collapse ONLY the FM variants (FMN/WFM → FM). Deliberately do NOT strip PKT/data suffixes:
  // in Phone a rig stuck in PKTUSB / DATA-U (rear-jack audio → dead mic) vs a commanded USB is a
  // REAL operational mismatch worth flagging, not a cosmetic naming variant.
  const rigFamily = /^W?FM/.test(rigMode) ? 'FM' : rigMode
  // In FreeDV the DATA side of upper sideband IS what was asked for, so there alone the prefix is no mismatch.
  const modeMismatch = catOk && rigMode !== '' && (freedvOn ? rigFamily.replace(/^PKT/, '') : rigFamily) !== commandedMode ? rigMode : null

  // ⭐ WHAT THE RIG IS ACTUALLY ON — and the mode the QSO is LOGGED as.
  //
  // The operator held an AM contact on 14.286 (the 20 m AM calling frequency) and Nexus wrote it
  // to the logbook as SSB. The log strip was handed `commandedMode === 'FM' ? 'FM' : 'SSB'`, a
  // binary choice in which everything that is not FM is SSB — so it could not say AM even when
  // the operator had PICKED AM, and it never asked the rig at all. The screenshot showed both
  // halves at once: `rig: AM` in the header, "Logs to the shared logbook as SSB" below it. Nexus
  // knew the answer and logged something else.
  //
  // THE RIG WINS OVER THE COMMAND, and that direction is the point: the emission that went out is
  // the rig's, not the one Nexus asked for. It fixes the reported case (the rig put into AM at the
  // radio, which is the only way to work AM on 20 m — the picker does not offer it there), and it
  // is also the safe direction for the opposite error, because a pick the rig did not take logs as
  // what the rig DID transmit. Mislabelling an SSB contact AM is exactly as bad as the report.
  //
  // A read-back is believed only on the same terms the mismatch chip above is shown on, so the
  // badge the operator SEES and the mode Nexus WRITES can never disagree: `catOk`, and a non-empty
  // `rigMode`. That is not a loose gate — the engine sets `rig_mode` only from a successful
  // `read_mode_passband()`, and CLEARS it both when the app commands a new dial/mode (so a cached
  // Hamlib `m` cannot answer for the command in flight) and when the link drops. A stale read
  // cannot outlive either event; the only residual window is a mode knob turned at the radio
  // within the last few polls, which is a race with the QSO itself and not a systematic lie.
  //
  // A rig outside the phone family (CW, RTTY, PKTUSB…) names no mode this strip can log FROM, so
  // it keeps the commanded mode — unchanged behaviour for a state the chip is already shouting
  // about, and the log strip's own manual override is there for a genuine cross-mode contact.
  // The read-back, once it has passed both gates and names a phone mode — `null` when it does
  // not, which is the single "the rig did not tell us" answer both lines below read.
  const rigReadPhoneMode = catOk && phoneAdifMode(rigFamily) !== null ? rigFamily : null
  const observedMode = rigReadPhoneMode ?? commandedMode

  // ⭐ AND THE SIDEBAND IS PART OF THE CONTACT (operator report, 2026-09-15).
  //
  // The paragraph above fixed WHICH phone mode gets logged. It still could not say which
  // SIDEBAND, because it logged the ADIF *Mode* and USB/LSB are ADIF SUBMODEs of SSB — so
  // every phone QSO was written as plain SSB and NOTHING Nexus wrote recorded upper or lower:
  // not the Logbook, not the export, not the QRZ/LoTW/ClubLog/eQSL push. What a given site
  // then DISPLAYS for a submode-less SSB record is its own business and is not asserted here
  // (the operator sees "USB" on QRZ for all of them); the defect on this side is that the
  // sideband was never recorded at all, while HRD and the loggers he compares against track
  // U/L.
  //
  // The record's mode label is now the sideband itself, and `logbook::adif_submode` turns it
  // into the correct ADIF `<MODE:3>SSB<SUBMODE:3>LSB` on the way out — the MODE field does NOT
  // change, so the closed Mode enumeration that keeps USB/LSB out of `LOG_MODES` is untouched.
  //
  // ⛔ THE SIDEBAND COMES FROM THE RIG OR NOT AT ALL, and that is the whole gate. The fallback
  // this line does NOT use is `commandedMode`, whose AUTO face is `sidebandForMhz(dialMhz)` —
  // a BAND DEFAULT. Writing that into a permanent record would be inventing the operator's
  // sideband from the band, which is exactly the claim nobody can check later: the rig may have
  // been on the other one all along. Without CAT, or with the rig sitting in CW/PKTUSB where
  // the read-back names no phone mode, there IS no evidence of a sideband and the contact logs
  // as plain SSB — unchanged from before, and no worse than the report. AM and FM are modes in
  // their own right, not sidebands, and ride through this line as themselves.
  // In FreeDV the emission is FreeDV whatever the sideband, and it logs as that.
  const logMode = freedvOn ? 'FREEDV' : rigReadPhoneMode ?? phoneAdifMode(commandedMode) ?? 'SSB'

  // ⚠️ THE MIC IS DEAD AND ONLY THIS SCREEN CAN SAY SO (2026-08-17 Flex audit, critic gap #6).
  // Native Flex DAX audio sends `transmit set dax=1`, which is a RADIO-WIDE setting: while it
  // stands, the Flex's modulator takes its audio from DAX and ignores the physical microphone —
  // on every slice, in every program, SmartSDR's own MOX included. So the operator who switched
  // native audio on for FT8 and then picks up the mic to work someone on SSB transmits silence,
  // and until now nothing anywhere told them. The digital screens don't care (they feed the
  // modulator over DAX, which is the point); Phone is where the harm lands, so Phone is where it
  // is said. Same chip vocabulary as the mode-mismatch pill beside it — no new pane, no
  // structural size of its own (cockpit-panes.css owns those).
  const micOffForDax = snap.radio.flexDaxTx === true

  // Live snapshot ref so the spacebar PTT handler (bound on `lock` changes, not every render)
  // reads the CURRENT TX-allowed privilege state through key() — not whatever existed when bound.
  const snapRef = useRef(snap)
  snapRef.current = snap
  // A PRESS THROUGH THE REMOTE STREAM ARMS THE STREAMED OPERATOR'S MICROPHONE, never `set_ptt`
  // (the operator's ruling "Arms your mic", 2026-09-27). `set_ptt` keys the rig on its own
  // modulation source, which on SSB is the SHACK's microphone: the voice of an empty room, for
  // the one operator who is not in it. The press is told apart by the stream dispatcher's mark
  // (`isStreamInput`), true only while it is dispatching; the over it arms is keyed by their
  // audio alone (the audio design's M1), and the page says so when their microphone is off.
  // `micArmed` is whether THIS cockpit armed one; its release follows the arm in order (`micCall`),
  // because the two are separate commands and a release that overtook its arm would leave an over
  // armed with nobody holding it.
  const micArmed = useRef(false)
  const micChain = useRef<Promise<unknown>>(Promise.resolve())
  const micCall = (call: () => Promise<unknown>) => {
    micChain.current = micChain.current.then(call).catch(() => {})
  }
  const releaseMic = () => {
    if (!micArmed.current) return
    micArmed.current = false
    micCall(releaseStreamMic)
  }
  // A COMPUTER DRIVING A STATION (client mode) HOLDS ITS PTT BY RE-ASSERTING IT. Each `set_ptt` on
  // is one hold of a held press on the station's Stop road (`src-tauri/src/client_mode.rs`), sent
  // from this screen's own timer every STREAM_PTT_REASSERT_MS while the PTT is down, as the stream
  // page's is; the station ends the press 200 ms after the last one, so a screen that hangs cannot
  // leave its over on the air. The press arms the station's microphone over for this computer's
  // headset, and its voice keys it. A press the station refused, or that ended other than by the
  // release (a Stop, the station, the link), reads Ended until the PTT is let go.
  //
  // LOCK FROM THERE IS THE SAME HELD PRESS, re-asserted by this timer with no finger on PTT
  // (`hold_ptt_lock`), so every rule of a held press holds at the station: its 200 ms gaps, presence
  // and Stop on either road. Client mode ends it at its cap (`tempo_client::phone_lock`) unless the
  // operator answers "Still talking?", asked here shortly before; the answer rides the next hold.
  const driving = drivesAnotherStation()
  const holding = useRef<ReturnType<typeof setInterval> | null>(null)
  const [pressEnded, setPressEnded] = useState(false)
  const [stillAsk, setStillAsk] = useState<number | null>(null)
  const answered = useRef(false)
  const stopHolding = () => {
    if (holding.current !== null) clearInterval(holding.current)
    holding.current = null
    answered.current = false
    setStillAsk(null)
  }
  const pressEndedBy = (why: unknown) => {
    if (holding.current === null) return
    stopHolding()
    setPressEnded(true)
    pushToast(String(why), 'info', 4000)
  }
  const holdAgain = () => {
    void setPtt(true).catch(pressEndedBy)
  }
  const lockAgain = () => {
    const still = answered.current
    answered.current = false
    void holdPttLock(still)
      .then((said) => {
        if (holding.current !== null) setStillAsk(said.ask ? (said.leftMs ?? 0) : null)
      })
      .catch(pressEndedBy)
  }
  const keepTalking = () => {
    answered.current = true
    setStillAsk(null)
  }
  const key = (on: boolean) => {
    // Don't key (or show ON-AIR) outside license privileges — the engine blocks it anyway.
    if (on && !snapRef.current.radio.txAllowed) {
      const radio = snapRef.current.radio
      pushToast(
        radio.txRefusal ??
          txOtherDialWords(radio) ??
          (radio.phoneModeRefused ? t('phone.tx.usbOnly') : t('phone.tx.locked')),
        'info',
        TX_LOCK_TOAST_MS,
      )
      return
    }
    // …nor while a clock repair holds transmit (`Engine::hold_tx_for_clock_repair`): the engine
    // refuses the key until the repair ends, and turning TX back on (below) is refused too. Say
    // why, and draw no ON AIR over a transmitter nobody keyed.
    if (on && snapRef.current.radio.clockRepairTxHeld) {
      pushToast(t('phone.tx.clockRepair'), 'info', 4000)
      return
    }
    // …nor in RADEV2 while the station says it cannot send it: the press ends here, with the reason, and
    // switches nothing on. A release is never asked. TX off has its own answer, below.
    const freedv = snapRef.current.freedvNative
    if (on && freedv?.selected && freedv.refusal && freedv.refusal !== 'txOff') {
      pushToast(refusalWords(freedv.refusal), 'info', 4000)
      return
    }
    // TX SWITCHED OFF IS A SECOND, SEPARATE REFUSAL, and until #81 it was a SILENT one.
    // `Engine::set_ptt` is `on && tx_enabled && tx_allowed()` — two conditions — and this
    // cockpit only ever showed the second. With TX off the click went to the wire, the wire
    // discarded it, and `setKeyed(true)` below had ALREADY run: the button lit up red and read
    // "ON AIR — release to stop" over a transmitter that was not keyed. From the operator's
    // chair that is indistinguishable from a dead PTT line, which is how #81 was reported
    // (FTdx10 over USB, nothing wrong with the rig). Stop TX, the TX watchdog and a UDP HaltTx
    // all leave exactly this state.
    //
    // So: say which switch is down, and PUT IT BACK UP. Phone has no other Enable-Tx
    // affordance on screen — App hides the TopBar's TX cluster in this view, and the header's
    // TX pill is display-only here (CockpitHeader arms only when it is passed onSetTxEnabled,
    // which Phone deliberately does not: doing so would replace the ▲ TX on-air pill with an
    // arm button mid-over, since `transmitting` is the FT slot flag alone) — so a message that
    // named a switch would name one that is not there, and the operator would stay stuck:
    // after a stop, leaving Phone and coming back leaves TX off too (`set_operating_mode` arms
    // the manual modes only where nothing stopped TX). Arming keys NOTHING by itself, and this
    // press is the operator's own act that a stop waits for; the rig keys on the NEXT press,
    // through the ordinary path below.
    //
    // ⚠️ THE ENGINE'S GATE IS UNTOUCHED. This is what the operator is TOLD, not what he is
    // allowed: set_ptt still refuses while tx_enabled is false, and TX is still only ever
    // armed by an explicit operator action.
    if (on && !snapRef.current.radio.txEnabled) {
      pushToast(t('phone.tx.turnedBackOn'), 'info', 4000)
      void setTxEnabled(true)
        .then((s) => onSnap?.(s))
        // From a computer driving a station, the station may refuse the arm: say why.
        .catch((why) => {
          if (driving) pushToast(String(why), 'info', 4000)
        })
      return
    }
    if (on && driving) {
      // Held, or Locked: the same press, re-asserted from here until it is let go.
      const again = lock ? lockAgain : holdAgain
      setKeyed(true)
      setPressEnded(false)
      stopHolding()
      holding.current = setInterval(again, STREAM_PTT_REASSERT_MS)
      again()
      return
    }
    if (!on) {
      stopHolding()
      setPressEnded(false)
    }
    if (on && isStreamInput()) {
      // Lock refuses it: no hands-free microphone over from Remote (the audio design's M5). The
      // Lock box itself stays operable, so a Lock left on at the shack can be unticked from here.
      if (lock) {
        pushToast(t('phone.tx.remoteLock'), 'info', 4000)
        return
      }
      setKeyed(true)
      micArmed.current = true
      micCall(() =>
        armStreamMic().then((armed) => {
          // Refused at the station (another transmitter owner, presence gone): nothing is held.
          if (!armed && micArmed.current) {
            micArmed.current = false
            setKeyed(false)
          }
        }),
      )
      return
    }
    // PTT Method VOX: the key below sends the radio nothing, so the press says so (once, on the
    // press). Not above, where the over is a microphone Nexus plays, which is what VOX keys on.
    if (on) sayVoxKeysNothing(snapRef.current.radio)
    setKeyed(on)
    void setPtt(on)
    // A release from either side lets go of both: the shack's key and the streamed over.
    if (!on) releaseMic()
  }
  // ⛔ A STOP OR TX OFF ENDS THE PRESS UNDER THE HAND. The engine drops it (`Engine::ptt_dropped`), and
  // TX On does not bring it back, so the button must not stay drawn as pressed over nothing on the
  // air. Held by hand, it reads Ended until it is let go. In Lock nobody's hand is on it, so the
  // cockpit lets go itself: left keyed, the next click only let go of nothing. A press through the
  // stream is no engine press, so its end is seen with TX and kept here until the release. Driving a
  // station, the station's own refusal of the next hold says all this (`pressEndedBy`).
  const pressDropped = !driving && (snap.radio.pttDropped === true || snap.radio.txEnabled === false)
  useEffect(() => {
    if (!pressDropped || !keyedRef.current) return
    if (lock) key(false)
    else if (micArmed.current) setPressEnded(true)
    // Asked as the press is dropped, never as one is made: a snapshot from before a new press says
    // nothing about it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pressDropped])
  const ended = pressEnded || (keyed && pressDropped)
  const onPttDown = () => {
    if (lock) {
      key(!keyed) // hands-free: toggle
    } else {
      key(true)
    }
  }
  const onPttUp = () => {
    if (!lock) key(false)
  }
  // THE ARMED LABEL (the operator's pick "Show Armed until keyed", 2026-09-28). DISPLAY ONLY: the
  // text changes and nothing else does. The accessible name stays the one the stop-line sweep finds,
  // the colours stay the held ones, and a release still lets go of the over. A press made through
  // the stream arms the over and the voice keys it, so it reads "Armed — talk to transmit" until the
  // station reports the voice keyed (`streamMic`, on a snapshot up to 300 ms away). `micReported`
  // tells "not reported yet" from "reported, then gone": an over that ended while the press is still
  // held reads as it always did. `micArmed` can be read here because every change to it comes with
  // a setKeyed in the same handler, so the render that follows sees it.
  const streamMic = snap.radio.streamMic ?? null
  const [micReported, setMicReported] = useState(false)
  useEffect(() => {
    if (!keyed) setMicReported(false)
    else if ((micArmed.current || driving) && streamMic !== null) setMicReported(true)
  }, [keyed, streamMic, driving])
  const pttArmed =
    keyed && snap.radio.txAllowed && snap.radio.txEnabled && (micArmed.current || driving) &&
    !ended && (streamMic === 'armed' || (streamMic === null && !micReported))
  // A refused level goes back to what the rig reports: the read-back above moves the slider only
  // when the rig's value changes, and a refusal changes nothing.
  const changePower = (pct: number) => {
    setPower(pct)
    void setRfPower(pct / 100).catch((e) => {
      const rb = snap.radio.rfPower
      if (rb != null) setPower(Math.round(rb * 100))
      showWhenDriving(e)
    })
  }
  // Commit a typed dial from the shared header readout — same CAT path as the
  // TuningStrip nudge/wheel (keeps the current sideband so an in-band entry
  // never flips the mode); rejects out-of-plan frequencies with a toast.
  const commitDial = (mhz: number) => {
    // An EMPTY band label is not a refusal: listening off the ham bands is first-class (operator,
    // 2026-08-13), so a typed WWV/shortwave/inter-band frequency tunes there. This used to toast
    // "outside the band plan" and discard the entry.
    // In-band keeps the current sideband; crossing 10 MHz follows the band convention (#45).
    void setFrequency(mhz, bandLabelForMhz(mhz), sidebandForQsy(mhz, snap.radio.dialMhz, snap.radio.sideband))
      .then((s) => s && onSnap?.(s))
      .catch(showWhenDriving)
  }

  // FreeDV's band on the scope, and where the middle of the signal in sync stands against it.
  const freedvMark = useMemo(() => {
    if (!freedvOn || !freedvNative) return null
    const status = freedvStatus(freedvNative, Date.now() / 1000, radioKeyed)
    const heard = (status === 'receiving' || status === 'squelched') && freedvNative.offsetHz != null
    return { ...FREEDV_BAND, signalHz: heard ? FREEDV_BAND.centreHz + (freedvNative.offsetHz ?? 0) : null }
  }, [freedvOn, freedvNative, radioKeyed])
  // A FreeDV channel or a centring: the dial, on upper sideband on every band.
  const tuneFreedv = (mhz: number) => {
    void setFrequency(mhz, bandLabelForMhz(mhz), 'USB')
      .then((s) => s && onSnap?.(s))
      .catch(showWhenDriving)
  }
  const canTuneFreedv = catOk && !snap.radio.txBusyReason && !snap.radio.transmitting
  // They stand in the band menu too, under their bands, while RADEV2 is the mode.
  const menuChannels = freedvOn && freedvNative
    ? (band: string) => bandMenuChannels(freedvNative, band, snap.radio.dialMhz, canTuneFreedv, tuneFreedv)
    : undefined

  // QSO recording (audio bridge): a session-level toggle driven by the snapshot (so the REC
  // badge survives nav + multi-window). Apply the returned snapshot immediately (no ~300 ms
  // poll lag) and guard re-entry so a rapid double-click can't double-fire.
  const recording = snap.radio.qsoRecording
  const toggleRecord = () => {
    if (recBusy) return
    setRecBusy(true)
    const fn = recording ? stopQsoRecording : startQsoRecording
    fn()
      .then((s) => onSnap?.(s))
      .catch(() =>
        pushToast(recording ? t('phone.record.stopFailed') : t('phone.record.startFailed'), 'error'),
      )
      .finally(() => setRecBusy(false))
  }

  // "Still talking?": K answers it, unless typing in a field. Never Space or Enter, which a focused
  // PTT takes as its unkey in Lock: an answer must never swallow a stop.
  useEffect(() => {
    if (stillAsk === null) return
    const down = (e: KeyboardEvent) => {
      const field = e.target instanceof HTMLElement && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')
      if (e.code === 'KeyK' && !e.repeat && !field) {
        e.preventDefault()
        keepTalking()
      }
    }
    window.addEventListener('keydown', down)
    return () => window.removeEventListener('keydown', down)
  }, [stillAsk])

  // …and nothing else: no list in the window works its focused row with it.
  useSpaceIsPtt()
  // Spacebar = push-to-talk (hold), unless typing in a field or on a control that keeps Space (`keepsSpace`).
  useEffect(() => {
    const isField = (t: EventTarget | null) =>
      t instanceof HTMLElement && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')
    // ONE PRESS DOES ONE THING: it talks, or it presses the focused control. So it is taken on its way DOWN
    // (capture), before the control hears it: a menu button acts on the key-down itself, and Help opened as the
    // rig keyed. Where it talks nothing else hears it, and Enter presses the control.
    const down = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || isField(e.target)) return
      if (!e.repeat) muteSpaceRepeats()
      if (lock || keepsSpace(e.target)) return
      // A held key's repeats as well: one left to the browser presses the focused button on release.
      e.preventDefault()
      e.stopPropagation()
      if (e.repeat) return
      key(true)
      // Held over the Remote stream, its release comes over the stream, whatever this window's focus.
      if (!isStreamInput()) spaceHeld = true
    }
    // ⚠️ THE RELEASE ASKS ONLY WHETHER WE ARE KEYED. It used to carry the same
    // `!isField` guard as the press, on the reasoning that nothing here moves focus by
    // itself — but the OPERATOR does: hold the space bar to talk, click into the log strip
    // while still holding, release, and the keyup now targets an INPUT. The old guard
    // returned, `key(false)` never fired, and the rig stayed keyed with the button still
    // reading "release to stop", which is exactly what had just been done. An unkey a guard
    // can swallow is a stuck transmitter. The PRESS keeps its guard — a space typed into a
    // field must never start a transmission — and the asymmetry is the whole point.
    // Heard on its way down (capture) too, so no control can keep it from here.
    const up = (e: KeyboardEvent) => {
      if (e.code === 'Space') spaceHeld = false
      if (e.code === 'Space' && keyedRef.current && !lock) {
        e.preventDefault()
        key(false)
      }
    }
    // ⚠️ THE WINDOW LOSING FOCUS IS A RELEASE: the key-up goes to whatever took it (Alt-Tab, or another
    // Nexus window). Only of what Space holds: in Lock it holds nothing, and PTT
    // held with the mouse has its own release.
    let spaceHeld = false
    const blurred = () => {
      if (spaceHeld && keyedRef.current) key(false)
      spaceHeld = false
    }
    // ⚠️ SO IS THE PAGE OPENING WHAT THE SYSTEM DRAWS: a dropdown's list, a right-click menu, a drag, a file
    // dialog. It takes the keys with no blur, so a key-up inside it is never heard, and until it closes nothing
    // here can tell whether Space is still down. So it ends the over as it opens, not as Space comes up.
    const taken = (e: Event) => {
      const at = e.target instanceof Element ? e.target : null
      if (e instanceof KeyboardEvent) {
        const opens = e.key === 'Enter' || e.key === 'F4' || (e.altKey && (e.key === 'ArrowDown' || e.key === 'ArrowUp'))
        if (!opens || !at?.matches('select')) return
      } else if (e.type === 'mousedown') {
        if ((e as MouseEvent).button !== 0 || !at?.closest('select:enabled')) return
      } else if (e.type === 'click' && !at?.matches('input[type="file"]')) return
      // A press over the Remote stream opens none of them in this window.
      if (!spaceHeld || isStreamInput()) return
      // Asked once every handler has had it: one that cancels it opened nothing, or a menu of Nexus's own.
      setTimeout(() => {
        if (!e.defaultPrevented) blurred()
      })
    }
    const takes = ['mousedown', 'keydown', 'contextmenu', 'dragstart', 'click']
    for (const type of takes) window.addEventListener(type, taken, true)
    window.addEventListener('keydown', down, true)
    window.addEventListener('keyup', up, true)
    window.addEventListener('blur', blurred)
    return () => {
      window.removeEventListener('keydown', down, true)
      window.removeEventListener('keyup', up, true)
      window.removeEventListener('blur', blurred)
      for (const type of takes) window.removeEventListener(type, taken, true)
      stopHolding()
      void setPtt(false) // safety: never leave the rig keyed on unmount
      releaseMic()
      // Lock changing lets go of the press too, so the button must say so. Left keyed, an untick
      // read "release PTT" over a press nobody held, and the next press re-keyed the rig instead
      // of starting a fresh one. Idle here; the next press is an ordinary press.
      setKeyed(false)
      setPressEnded(false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lock])

  // Field Day exchange the operator reads aloud (and the string to record into a voice-keyer
  // slot) — what the SESSION is composing, which is what the next contact will hear. Empty
  // until FD setup fills it in. As a PHONE contact sends it: the report at two digits (59), as
  // the engine stamps a phone row, never the session's 599; a station that sends no phone form
  // reads as it always did.
  const fdExchange =
    fieldDay?.composingTextPhone || fieldDay?.composingText || composingText(fieldDay?.composing)

  // ── THE PANE REGION (2026-07-30 layout assessment, design3 §3) ─────────────────────
  // Every operator-content block under the scope renders through a CockpitPaneFrame in
  // ONE .cockpit-panes grid; the ⊞ Panels 'removed' gating is unchanged (shown()).
  //
  // "TX CHROME NEVER ENTERS THE REGION" USED TO BE WRITTEN HERE AND WAS FALSE while the voice keyer
  // was a pane: it transmits (F1–F6 key the rig) and hosts a ■ Stop of its own, and it rendered inside
  // .cockpit-panes with a ⊞ id. It has no id now: in the frame it is the dock's, and in the cockpit as it
  // stood before the frame it is a fixed frame of the leading column. What is true is THE STOP LINE (features/panelState.ts): the
  // controls this cockpit's census rests on stay out of the region — the PTT row lives in the
  // pinned .cockpit-txdock, Stop TX and Tune in the TX strip — and none of them has an id in the
  // pane vocabulary, so moving or hiding one is unrepresentable. Whether a pane transmits has
  // no bearing on whether it may be hidden.
  //
  // DSP funcs: only those the rig actually reports (non-null) render — capability-gated,
  // no dead buttons. STICKY ONCE SEEN: `null` means BOTH "this rig lacks the func" and
  // "we don't know right now", and the radio loop clears every reading to null on a CAT
  // re-confirmation — which a QSY triggers. Gating purely on the live value therefore
  // made the whole DSP group vanish the moment you clicked a spot, the region reflow,
  // and Band Activity jump (operator report 2026-07-25). Once a rig has reported a func
  // we keep showing it; a rig that never reports one still shows nothing.
  // Learned only while the pane is SHOWN — the ⊞-hidden state must not keep learning
  // (that is the pre-rebuild behaviour: re-showing a hidden pane renders what it knew
  // when it was hidden, and nothing else silently widens the column budget meanwhile).
  // ⚠️ THE DECODE-AUDIO HAZARD — the one way these two controls can break something the
  // operator is not looking at.
  //
  // WHAT IS TRUE. On a station whose soundcard is fed from the rig's SPEAKER or HEADPHONE
  // jack — a SignaLink, a Rigblaster, a bare 3.5 mm lead, which is how most radios older
  // than a built-in USB codec are wired — the audio the decoder hears passes through the AF
  // gain control. Drop AF to silence the room and FT8/RTTY/PSK stop decoding, with nothing
  // on screen saying why. A rig's own USB codec and a fixed-level ACC/DATA jack are tapped
  // ahead of AF and are NOT affected. Squelch is the worse of the two: on most rigs a closed
  // squelch mutes the AF path including the USB/data tap, which is why every digital-mode
  // guide says to open it fully on SSB.
  //
  // WHY THE WARNING IS NOT CONDITIONAL ON THE AUDIO PATH. Nexus cannot tell those wirings
  // apart. `audio_in` is a capture-device NAME, and a SignaLink enumerates as "USB Audio
  // CODEC" exactly like a rig's internal one — sniffing the name would be a proxy for the
  // thing, and a wrong one. So the control carries the warning and the operator, who can see
  // their own cabling, decides.
  //
  // IT NOTIFIES AND NEVER ACTS: nothing here clamps, refuses or restores a level. A zero AF
  // is a legitimate thing to want (headphones out, listening through the computer), and an
  // operator who means it must be able to have it.
  const DECODE_MUTE_PCT = 5
  const afMutesDecode = snap.radio.afGain != null && Math.round(snap.radio.afGain * 100) <= DECODE_MUTE_PCT
  // ON FM A RAISED SQUELCH IS CORRECT OPERATING and warning about it would be noise, so the
  // FM case is excluded rather than merely ranked lower.
  //
  // ⛔ **THE RIG WINS OVER THE COMMAND HERE TOO** (operator review of 1.15.0, finding T1).
  // This read `commandedMode`, so on the ONE station where the warning matters — a rig
  // sitting on a mode Nexus did not command — it stayed silent over a squelch that had
  // muted the decoder. The header is already showing the `rig: USB` mismatch chip at that
  // moment. It cuts both ways: a rig moved to FM at the knob raised a spurious DECODE? over
  // a squelch that was correct for the mode it was actually on. `observedMode` is the
  // rig-first answer built for exactly this rule under this file's "THE RIG WINS OVER THE
  // COMMAND" note, and it falls back to the command when there is no read-back.
  const squelchMutesDecode = snap.radio.squelch != null &&
    Math.round(snap.radio.squelch * 100) >= DECODE_MUTE_PCT && observedMode !== 'FM'
  // ⭐ DOES THIS RIG DRIVE THIS CONTROL — and it is STICKY, which is the half that is easy
  // to drop and expensive to lose.
  //
  // `null` means BOTH "this rig lacks it" and "we don't know right now": the radio loop
  // clears every reading to null on a CAT re-confirmation, which a QSY triggers. Reading the
  // live value alone used to make the whole DSP group VANISH the moment you clicked a spot
  // (operator report, 2026-07-25). Since the 2026-09-20 ruling nothing vanishes any more —
  // but without the sticky the controls would go dead-and-⊘ under the operator's hand for a
  // poll or two on every QSY, which is the same lie in a new costume. So: once a rig has
  // reported a field this session, it keeps the control.
  //
  // ⚠️ IT LEARNS UNCONDITIONALLY NOW. The old pair of refs learned only while their pane was
  // SHOWN, and the reason was the column budget — a hidden pane must not silently widen it.
  // Nothing here feeds a column budget any longer (both chain panes always render), and a
  // ⊞-hidden pane that forgot what the rig could do would come back dead.
  //
  // ⚠️ AND IT COVERS EVERY FIELD, closing the gap #95 left: `compLevel` and `notchFreqHz` had
  // no sticky at all, so the two controls that report went away on a QSY while NB/NR stayed.
  const seenFields = useRef(new Set<string>())
  // ⚠️ …BUT ONE RIG CANNOT VOUCH FOR ANOTHER. A handoff to a second radio is not a momentary
  // null, and this cockpit does NOT remount on one — so without this the new radio would
  // inherit the old one's capabilities and wear live-looking controls it has nothing behind,
  // which is the exact failure the ⊘ exists to prevent, arriving through the back door. The
  // two refs this replaces had the same hole; widening the memory to every field is what
  // makes it worth closing.
  const seenRadio = useRef(snap.activeRadioId)
  if (seenRadio.current !== snap.activeRadioId) {
    seenFields.current = new Set()
    seenRadio.current = snap.activeRadioId
  }
  /** Reported now, or reported at some point on THIS radio. Mutating during render matches
   *  what the two refs this replaces already did, and for the same reason: the answer has to
   *  be available to the very render that asks. */
  const reports = (field: string): boolean => {
    if ((snap.radio as unknown as Record<string, unknown>)[field] != null) seenFields.current.add(field)
    return seenFields.current.has(field)
  }
  // ⊞ Panels. `main`/`side` are unused here (Phone has no two-column pane grid), so the
  // host is only supplying `shown` + the menu items.
  //
  // Three notes, of two different kinds — see panelHost's `notes` doc, which is why they
  // share one field.
  //
  // TWO ARE "nothing on screen behind this box" — the dead-checkbox the operator hit on
  // 2026-08-03. The rig-scope pane needs the RADIO's own panadapter streaming; TX Meters
  // mounts fine and reads only while keyed.
  //
  // ⭐ THE TWO DSP NOTES ARE GONE WITH THE PANES THEY DESCRIBED. `receiver` and
  // `transmitter` always have something on screen — that is the whole point of the 2026-09-20
  // ruling — so an availability note on either would be false. What used to be one note for a
  // whole empty pane is now one ⊘ mark per control that cannot be driven, which says the same
  // thing about strictly more of the radio.
  //
  // THE FIFTH IS A CONSEQUENCE. Unticking Voice Keyer ends a message and discards a
  // recording. Not the price of its being hideable — nothing had to buy that (THE STOP LINE:
  // neither being a sender nor hosting a ■ Stop of its own has any bearing on it) — but a
  // stop the operator did not ask for reads as a dropout, so it is said before the tick.
  // That note is required, not decorative:
  // PhoneCockpit.keyerHide.test.tsx hides every id here, asks the wire which hides stopped
  // something, and requires exactly those entries to carry one. The keyer's entry is the dock's
  // (its fold, features/keyerFold), not a pane's: the menu's Undo and Reset act on the panel
  // record and cannot fold it.
  //
  // The notes explain; every box stays the operator's.
  //
  // THE BOXES (2026-10-07): what each box on screen shows (features/panelState `boxEntries`) — none at
  // all where the window lends them nothing (the hosted Remote page). They are named for what they show.
  // Once per screen across the cockpit and the dashboard rail beside it: a box gives way to the rail (App).
  const entries = panels && boxes ? boxEntries(PHONE_PANELS, panels.layout, panels.stateOf, boxes.rail?.shows) : {}
  const labels = { ...phonePanelLabels(), ...boxLabels(entries), ...(freedvOn ? { freedv: RADEV2 } : {}) }
  // The Stats pane where the record says nothing: on where there is room (CallStatsPane `withStatsRoom`).
  // IN THE FRAME THE SPOTS FEED AND THE LAST CONTACTS SHIP SHOWN (the Console's row under the strip: who, what is
  // on the band, what is logged), where the record says nothing: a tick or an untick the operator made is the
  // record's and wins, and ⊞ Reset comes back to this. Nothing is written (CallStatsPane `withStatsRoom`'s way).
  const withFrameStock = <A extends Pick<PanelLayoutApi<PhonePanelId>, 'stateOf' | 'setPanelState' | 'layout'>>(api: A): A =>
    framed
      ? { ...api, stateOf: (id: PhonePanelId) => (api.layout.state[id] == null && FRAME_STOCK_ON.includes(id) ? 'docked' : api.stateOf(id)) }
      : api
  const statsRoom = useStatsRoom()
  // THE BOARD IN USE (features/widgets/boardHost): this screen's place shows a board of the operator's own once one is
  // picked; until then the factory board, drawn from this window's record as before. The entries of ⊞ Panels that are
  // a pane of the board read and write the board in use (see `useRadioBoardInUse`).
  const radioBoard = useRadioBoardInUse<PhonePanelId>({
    screen: 'phone',
    framed,
    onAir: isOnAir(snap.radio),
    contestRunning: fieldDay?.running === true,
    paneOfTick: PHONE_PANE_OF_TICK,
    headOfTick: BAND_ACTIVITY_IN_HEAD,
    from: t('boards.factory.name'),
  })
  // THE BOARD AS STORED: one of the operator's own, or the screen's Simple board (drawn as it is). What it stores for
  // a placement (its form, features/widgets/formOption) is read here, for the panes this cockpit builds itself: the
  // one-line radio head only where the board holds it, the scope and the Spots pane compact where the board says so.
  // On the stock factory board there is none of the three, and the cockpit builds exactly what it always built.
  const fixedBoard = radioBoard.fixed
  const storedBoard = radioBoard.own ?? fixedBoard
  const headLineOn = framed && storedBoard != null && boardHas(storedBoard, 'radioHeadLine')
  const scopeCompact = framed && boardFormOf(storedBoard, 'radioScope') === 'compact'
  const spotsCompact = framed && boardFormOf(storedBoard, 'spots') === 'compact'
  // WHILE RADEV2 IS THE MODE ITS PANE IS SHOWN, until the operator closes it there (a record of its own,
  // `useFreedvPaneClosed`): the ⊞ Panels record is neither read nor written for it, so leaving FreeDV leaves the
  // screen as it was. A board of the operator's own, or the Simple one, is drawn as it is stored, this pane included.
  const freedvByMode = freedvOn && storedBoard == null
  const withFreedvMode = <A extends Pick<PanelLayoutApi<PhonePanelId>, 'stateOf' | 'setPanelState'>>(api: A): A =>
    freedvByMode
      ? {
          ...api,
          stateOf: (id: PhonePanelId) => (id === 'freedv' ? (freedvClosed ? 'removed' : 'docked') : api.stateOf(id)),
          setPanelState: (id: PhonePanelId, s: PanelState) => (id === 'freedv' ? setFreedvClosed(s === 'removed') : api.setPanelState(id, s)),
        }
      : api
  const host = panels
    ? panelHost(withFreedvMode(radioBoard.api(withFrameStock(withStatsRoom(panels, statsRoom)))), {
        menu: PHONE_MENU,
        side: [],
        main: 'bandActivity',
        labels,
        notes: {
          rigscope: civScope || flexScope ? undefined : NO_NATIVE_SCOPE_REASON,
          txmeters: TX_METERS_WHEN,
        },
        // Spots and Needed ship unticked: the stock ⊞ button must not read "2 hidden" (#345).
        shipsHidden: framed ? (PHONE_PANELS.defaultRemoved ?? []).filter((id) => !FRAME_STOCK_ON.includes(id)) : PHONE_PANELS.defaultRemoved,
      })
    : null
  const shown = (id: PhonePanelId) => (host ? host.shown(id) : true)
  // The pane's own ✕ — the SAME setPanelState the ⊞ tick makes. `{}` with no panel record
  // (the remote observer), so the button simply is not there rather than being dead.
  const closeProps = (id: PhonePanelId) => (host ? host.closeProps(id) : {})

  // Which panes CAN render right now — the exact conditions that gate them in the JSX,
  // hoisted because the region's column budget (maxCols) depends on them.
  //
  // ⚠️ THE TWO CHAIN PANES HAVE NO CAPABILITY GATE, and that is the ruling rather than an
  // omission: `shown(id)` is the operator's tick and nothing else may take a pane away.
  // IN THE BOARD FRAME A PANE IS BUILT WHENEVER THE COCKPIT CAN BUILD IT, whatever is ticked: which panes are on
  // the board is the board's alone (the ticks are applied to the board, below at `board`), so a pane a board places
  // is never without its element. `inFrame(tick, can)`: in the frame what the station allows, else the tick's own rule.
  const inFrame = (ticked: boolean, can = true) => (framed ? can : ticked)
  const hasBandPane = onWorkSpot != null && shown('bandActivity')
  // THE VOICE KEYER'S FOLD: the dock's own key (features/keyerFold), never the panel record. The keyer has
  // no id in the pane vocabulary, so no tick of a pane, no ⊞ Undo, no ⊞ Reset and no arrangement reaches it.
  // With no panel record at all (the hosted Remote observer) it is simply open, as it always was there.
  const [keyerOpen, setKeyerOpen] = useKeyerFold()
  const hasKeyerPane = panels ? keyerOpen : true
  // The ⊞ Panels entry for it: a second door to the dock's fold button, with the same note. It stands where
  // the keyer's entry always stood in the list, after Band Activity.
  const keyerItem = { id: KEYER_FOLD_ITEM, label: t('phone.panel.voiceKeyer'), state: hasKeyerPane ? ('docked' as const) : ('removed' as const), note: VOICE_KEYER_STOPS_ON_HIDE }
  const withKeyerItem = <T extends { id: string }>(items: T[]): Array<T | typeof keyerItem> => {
    const at = items.findIndex((i) => i.id === 'bandActivity')
    return [...items.slice(0, at + 1), keyerItem, ...items.slice(at + 1)]
  }
  // ⭐ ENTER SENDS MESSAGE in this cockpit's contest strip (`features/esmHost.ts`). The voice keyer
  // is the only player of the recordings: it lends the strip its slots and a player that runs
  // its own checks, and while it is hidden ESM steps aside (rule 4). When running, "his call and
  // your exchange" plays nothing: the operator says them (decision 10).
  const [keyerForEnter, setKeyerForEnter] = useState<VoiceKeyerForEnter | null>(null)
  const esm = useEsmHost({
    cockpit: 'phone',
    on: !!esmSetting?.on && !!fieldDay,
    callOnce: !!esmSetting?.callOnce,
    roles: esmRoles(VOICE_SLOT_ROLES, esmSetting?.voiceRoles),
    slots: esmVoiceSlots(keyerForEnter?.messages ?? []),
    guards: () => ({
      cockpit: 'phone',
      txEnabled: snapRef.current.radio.txEnabled,
      txAllowed: snapRef.current.radio.txAllowed,
      lockWords: txOtherDialWords(snapRef.current.radio),
      clockRepair: snapRef.current.radio.clockRepairTxHeld === true,
      keyerShown: hasKeyerPane && keyerForEnter !== null,
      pttHeld: keyedRef.current,
      recording: keyerForEnter?.recording ?? false,
    }),
    send: ({ keys }: EsmMessage) =>
      keyerForEnter ? keyerForEnter.play(Number(keys[0].slice(1))) : Promise.resolve(esmInertText('noKeyer')),
  })
  // Phone's Esc is App's halt; it is a stop for ESM as well (decision 3).
  useEscStop(esm.host.on && active, esm.noteStop)
  const hasRigScopePane = shown('rigscope') && (civScope || flexScope)
  const hasReceiverPane = shown('receiver')
  const hasTransmitterPane = shown('transmitter')
  const auxPresent = hasRigScopePane || hasReceiverPane || hasTransmitterPane
  // THE TWO FEEDS (#345): the Spots and Needed boards. Each needs its board's wiring from the
  // host as well as the tick — Band Activity's `onWorkSpot` rule — and ships unticked
  // (PHONE_PANELS.defaultRemoved), so a stock Phone screen is exactly what it was.
  const hasSpotsPane = spotsBoard != null && shown('spots')
  const hasNeededPane = neededBoard != null && shown('needed')
  // THE STATS PANE under the log form, in the station's own window (CallStatsPane). It ships hidden, so
  // with no panel record at all (no ⊞, nothing ticked) it stays hidden, as its vocabulary says.
  const hasStatsPane = host != null && shown('stats')
  // THE LARGE TX METERS PANE: ships hidden, so with no panel record it stays hidden (the Stats pane's rule).
  const hasMetersPane = host != null && shown('txMetersPane')
  // THE RECENT CONTACTS PANE, the same way (RecentQsosPane): inside the log pane, under the form.
  const hasRecentPane = host != null && shown('recent')
  // FreeDV's pane: shown while FreeDV is the mode (`withFreedvMode`); otherwise hidden until added, like the two feeds, and like them offered only
  // where the host wires it (`freedvPane`: the desktop, whose station runs the FreeDV listeners).
  const hasFreedvPane = freedvPane === true && shown('freedv')
  // RADEV2 IS THE MODE AND ITS PANE IS NOT ON THE BOARD (a board of the operator's own or the Simple one without it, or
  // closed): one line beside ⊞ Panels says so (`freedvHiddenLine`), and only its press changes the board, as the tick does.
  // It asks what the tick asks, so a pane that is a tab behind another is on the board.
  const freedvHidden = freedvOn && !shown('freedv')
  // Everything the LEADING column can hold below the 3-col tier. The keyer used to make
  // this unconditionally true; now that it has a ⊞ entry, a rig with no DSP and no native
  // scope can have the operator untick its way to an empty leading track — a `minmax(0,1fr)`
  // column holding nothing beside the log, which is the "band of empty black" this region
  // was rebuilt to kill. So the column is not rendered when it is empty, and maxCols
  // collapses with it — a bounded tier (2/3, `overflow:hidden`) never gets a track with
  // nothing in it. Below the 3-col tier both feeds live in this column, so they count.
  // (Computed below from the panes IN THE REGION: one on the left side is not in it.)
  // Three columns are band | keyer+rig/dsp | log, so the tier is only offered when the
  // leading column (Band Activity) AND at least one aux pane exist — otherwise a track
  // would sit empty, the operator's "band of empty black" rebuilt. This is the same
  // collapse panelHost ships as dataCols 'one'|'two' for Operate; it feeds maxCols and
  // is NEVER stamped on the region (useRegionCols owns data-cols='1|2|3'). At that tier
  // Spots holds the leading track as Band Activity does and Needed the middle one as a
  // strip does (see the feeds below), so each counts for its own track.
  // WHERE EACH PANE STANDS (layout L3, ⊞ Panels ▸ Arrange): the record's placement, or the stock
  // grouping (features/panelPlace). `paneShown` is the gate each pane renders under, above.
  const place = panels?.layout.place
  const arranged = !isStockPlacement(PHONE_PANELS.arrange!, place)
  const paneShown = (id: PhonePanelId): boolean =>
    isBoxId(id)
      ? entries[id] != null
      : (({
          bandActivity: hasBandPane,
          spots: hasSpotsPane,
          needed: hasNeededPane,
          freedv: hasFreedvPane,
          rigscope: hasRigScopePane,
          receiver: hasReceiverPane,
          transmitter: hasTransmitterPane,
          stats: hasStatsPane,
          txMetersPane: hasMetersPane,
        })[id as string] ?? false)
  // ── THE LEFT SIDE (operator's pick, 2026-10-03: ⊞ Arrange's "Left side") ───────────────────────
  // A column beside the region, under the full-width scope and TX strip (2026-10-26), above the
  // dock, for the panes the operator put there (the record's `leftSide`: Band Activity, Spots, Needed —
  // PHONE_PANELS.arrange.leftSide, so never the keyer or the log form). It has ROOM on a window at least
  // about 1280 effective px wide, read from the published `--vw-eff` (never a size @media), and never in
  // the hosted Quick presentation, which has its own one-column order. Without room its panes stand in
  // their usual columns, and the stored choice is kept exactly as it was: nothing here writes it.
  const sideWide = useEffectiveWidthAtLeast(LEFT_SIDE_MIN_VW)
  const sideRoom = sideWide && panels != null
  const sideIds = sideRoom ? (panels?.layout.leftSide ?? []) : []
  // What the side renders, top to bottom. With nothing on it shown it is not drawn at all — an empty
  // column beside the region is the "band of empty black" by another name.
  const sideGroup = sideIds.filter(paneShown)
  const sideShows = sideGroup.length > 0
  // The panes IN THE REGION: shown, and not on the left side.
  const inRegion = (id: PhonePanelId) => paneShown(id) && !sideIds.includes(id)
  const placed3 = regionGroups(PHONE_PANELS.arrange!, place, 3, inRegion)
  // A BOX counts for the column it stands in, as a feed does there: one in column 1 as Band Activity
  // does, one in column 2 as a rig strip does. Where they stand never makes the grouping "arranged"
  // (features/panelPlace), so with no box on screen this is exactly the rule it was. The DASHBOARD RAIL'S
  // boxes, on a window too small for the rail (the operator's "They move into the columns"), stand at the
  // foot of column 1, where Phone's own boxes stand until placed, and count as boxes there.
  const folded = boxes?.rail?.folded?.boxes ?? []
  const boxInA = placed3[0].ids.some(isBoxId) || folded.length > 0
  const boxInB = placed3[1].ids.some(isBoxId)
  const leadPresent = inRegion('txMetersPane') || inRegion('bandActivity') || hasKeyerPane || auxPresent || inRegion('spots') || inRegion('needed') || inRegion('freedv') || boxInA || boxInB
  // An arranged region offers a track per column that holds something; the stock one keeps its own
  // rule above (a keyer alone does not earn the leading track its own column).
  // The voice keyer stands in the leading column whatever is arranged (it is no pane of the arrangement), so
  // it counts there as one thing the column holds.
  const leadFixed = folded.length + (hasKeyerPane ? 1 : 0)
  const { ref: panesRef, cols, flow } = useRegionCols<HTMLDivElement>(
    arranged
      ? placed3[0].ids.length + leadFixed > 0 && placed3[1].ids.length > 0
        ? 3
        : placed3[0].ids.length + leadFixed + placed3[1].ids.length > 0
          ? 2
          : 1
      : (auxPresent || inRegion('txMetersPane') || inRegion('needed') || boxInB) && (inRegion('bandActivity') || inRegion('spots') || inRegion('freedv') || boxInA)
        ? 3
        : leadPresent
          ? 2
          : 1,
  )
  // The boxes' selection: the cockpit's own, shared by its boxes and never the window's (CockpitBox).
  const boxSel = useBoxSelection()
  const groups = regionGroups(PHONE_PANELS.arrange!, place, cols, inRegion)
  // The divider between the two feeds measures and repaints their frames (PaneSeam).
  const spotsFrameRef = useRef<HTMLElement>(null)
  const neededFrameRef = useRef<HTMLElement>(null)
  // The columns, for the dividers between them to measure (panes/RegionColumnSeams).
  const mainColRef = useRef<HTMLDivElement>(null)
  const auxColRef = useRef<HTMLDivElement>(null)
  const logColRef = useRef<HTMLDivElement>(null)
  // ⊞ ARRANGE BY DRAG (2026-10-08, the operator's "drag with the mouse"): a pane is picked up by its title and
  // dropped onto a column, the left side or between two panes, here and in ⊞ Arrange's list; the drop is the
  // arrows' moves with the arrows' own arguments, so it stores the record they would (panes/PaneDrag). The
  // places are the columns as this tier draws them, the left side while the window has room for it. PTT, the
  // dock and the TX strip hold no grip and are no place: a release over them cancels.
  const sideColRef = useRef<HTMLDivElement>(null)
  const cockpitRef = useRef<HTMLElement>(null)
  const dropPane =
    panels?.dropPane != null ? (id: PhonePanelId, drop: PaneDrop<PhonePanelId>) => panels.dropPane?.(id, drop, paneShown, sideRoom) : undefined
  const holds = (area: DropArea) => (area === 'side' ? sideGroup.length > 0 : placed3.some((g) => g.col === area && g.ids.length > 0))
  const paneDrag = usePaneDrag<PhonePanelId>({
    root: cockpitRef,
    region: panesRef,
    enabled: dropPane != null,
    spec: PHONE_PANELS.arrange!,
    arrangement: { place, leftSide: panels?.layout.leftSide },
    shown: paneShown,
    sideShows: sideRoom,
    stacked: flow === 'stack',
    targets: () =>
      gridTargets(
        [
          ...(sideRoom ? [{ el: sideShows ? sideColRef.current : null, areas: ['side'] as const }] : []),
          ...(cols === 3
            ? [
                { el: mainColRef.current, areas: ['a'] as const },
                { el: auxColRef.current, areas: ['b'] as const },
              ]
            : [{ el: mainColRef.current, areas: ['a', 'b'] as const }]),
          { el: logColRef.current, areas: ['log'] as const },
        ],
        holds,
      ),
    labels,
    names: { a: t('panels.arrange.column.a'), b: t('panels.arrange.column.b'), log: t('panels.arrange.column.log'), side: t('panels.arrange.side') },
    onDrop: (id, drop) => dropPane?.(id, drop),
  })

  // ── WHAT THIS RIG DRIVES, one boolean per control ────────────────────────────────────
  // Read through `reports`, so each one is "reporting now, or reported at some point this
  // session" and a QSY's momentary null cannot kill a live control. These are CAPABILITY
  // only.
  // ── THE REGISTRY ANSWERS FOR EVERY CONTROL ────────────────────────────────────────
  // One table decides whether a control may be driven, which of several causes is the one
  // to NAME, and whether it gets a row at all (features/rigControls.ts). Thirteen inline
  // ternaries used to do this, each free to drift.
  const caps: RigCapsDto = {
    attDb: snap.radio.attStepsDb ?? undefined,
    preampDb: snap.radio.preampStepsDb ?? undefined,
  }
  const chainState: ControlState = {
    catOk,
    // The STICKY answer, never the raw `!= null` — a QSY blanks every reading, and the
    // registry must never read that flicker as a radio losing a feature.
    // A notch POSITION counts only beside a notch switch: by Xiegu's table a G90 has no notch and still answers 0 for one (#768).
    reported: (c: RigControl) =>
      (c.field ? reports(c.field) : false) || (c.altField ? reports(c.altField) && (reports('notch') || reports('manualNotch')) : false),
    mode: commandedMode,
    // ⭐ THE FIRST CAPS THE REGISTRY HAS EVER BEEN GIVEN (2026-09-22), and only the half the
    // backend actually ships: `attStepsDb` / `preampStepsDb`, the pads and preamps this
    // radio DECLARED in its own `\dump_state` (`Engine::observe_rig_db_steps`, read once per
    // CAT confirmation). The func/level masks are still a backend job that has not landed,
    // so they stay absent and every OTHER control falls through to the sticky above exactly
    // as before — this widens nothing but ATT and PRE.
    //
    // ⚠️ `?? undefined` IS LOAD-BEARING. The DTO's `null` and its absence both mean "the
    // radio never told us", and `capStateFor` reads `undefined` as UNKNOWN — passing `null`
    // through would hit the `!steps` branch as well but by accident of falsiness, and the
    // three states are too close together to leave one resting on that.
    caps,
  }
  const control_ = (id: string) => RIG_CONTROLS.find((c) => c.id === id)!
  /** Can this control be driven right now? CAPABILITY only. */
  const dead = (id: string) => causeFor(control_(id), chainState) !== null
  const show = (id: string) => rendersRow(control_(id), chainState)
  // THE SCOPE'S FILTER EDGE: the ± stepper's own write and range, grabbable only where it is
  // honest — the rig REPORTS its width (the edge starts from the radio's number, never the 2.4 kHz
  // fallback), BW is drivable now (CAT up, never FM), the rig is not in a DATA mode (that filter is
  // FT8's), and this window is the station's own (the Remote page's scope is click-only). Held, like
  // tuning, while anything transmits — the rig's own PTT included.
  // The TX meters' COMP row sets what the chain's COMP controls set, through the same verbs and
  // under the same capability verdicts: a control dead or hidden in the chain is not offered on
  // the meter either. The transmit-bandwidth step is one button in both (TxMeters `TxBwButton`), there
  // only once the radio has read one back.
  const txMeterControls = {
    onCompLevel: show('COMPLVL') && !dead('COMPLVL') ? (frac: number) => changeComp(Math.round(frac * 100)) : undefined,
    onProc:
      show('COMP') && !dead('COMP')
        ? (on: boolean) =>
            void setRigFunc('comp', on)
              .then((s) => s && onSnap?.(s))
              .catch(() => pushToast(t('phone.dsp.toggleFailed', { func: COMP }), 'error'))
        : undefined,
    onTxBw: (step: string) =>
      void setTxBw(step)
        .then((s) => s && onSnap?.(s))
        .catch((error) => pushToast(String(error), 'error')),
  }
  // …AND BW'S − AND + AND THE TYPED NUMBER BETWEEN THEM UNDER THE SAME CONDITION: Nexus sets no
  // width while the radio reports a DATA mode, so there they are drawn dead and say why. The
  // number's dead state also stops its wheel and closes an open box.
  const bwInData = rigMode.startsWith('PKT')
  const passbandEditable =
    !dead('BW') && (filterHz ?? 0) > 0 && !bwInData
  const onScopePassband = useScopePassband({
    enabled: passbandEditable && !snap.radio.txBusyReason && !snap.radio.transmitting && snap.radio.rigKeyed !== true,
    limits: PASSBAND_LIMITS.phone,
    send: (hz) => {
      filterWidth.forget()
      return setFilterWidth(hz)
    },
    onSnap,
    onError: () => pushToast(t('phone.filter.failed'), 'error'),
  })
  // THE IF SHIFT (#674, #659). Range and step are the radio's own, from its capability list; a step or a typed number
  // is held to that range here and again by the station, and the number drawn is the one the radio reports. Dead
  // while the radio is in a DATA mode, where the station sends no shift: that filter is FT8's.
  const shiftRange = snap.radio.ifShiftRange ?? null
  const shiftHz = snap.radio.ifShiftHz ?? null
  const shiftDead = dead('SHIFT') || shiftRange == null || bwInData
  const sendShift = (hz: number) => {
    if (shiftRange == null) return
    void setIfShift(Math.min(shiftRange.maxHz, Math.max(shiftRange.minHz, Math.round(hz))))
      .then((s) => s && onSnap?.(s))
      .catch(() => pushToast(t('phone.shift.failed'), 'error'))
  }
  const stepShift = (dir: 1 | -1) => {
    if (shiftRange != null) sendShift((shiftHz ?? 0) + dir * shiftRange.stepHz)
  }
  const shiftText = shiftDead || shiftHz == null ? '—' : `${shiftHz > 0 ? '+' : shiftHz < 0 ? '−' : ''}${Math.abs(shiftHz)} ${HZ}`
  // THE CONTOUR (#696). Only on a radio that declared one among its Hamlib extra levels; its frequency and its level only
  // where the radio gave each a range, held to that range here and again by the station. Every number drawn is the one
  // the radio reports, and − and + wait for that reading: they step from the radio's number, never from a guess. Dead
  // in a DATA mode by the IF shift's rule, where the station sends no contour: that filter is FT8's.
  const contour = snap.radio.contour ?? null
  const contourDead = dead('CONTOUR') || contour == null || bwInData
  const contourOn = !contourDead && contour?.on === true
  const contourFreqRange = contour?.freqRange ?? null
  const contourLevelRange = contour?.levelRange ?? null
  const contourFreqHz = contourDead ? null : (contour?.freqHz ?? null)
  const contourLevelDb = contourDead ? null : (contour?.levelDb ?? null)
  const sendContour = (sent: Promise<AppSnapshot>) =>
    void sent.then((s) => s && onSnap?.(s)).catch(() => pushToast(t('phone.contour.failed'), 'error'))
  const sendContourFreq = (hz: number) => {
    if (contourFreqRange) sendContour(setContourFreq(Math.min(contourFreqRange.max, Math.max(contourFreqRange.min, Math.round(hz)))))
  }
  const sendContourLevel = (db: number) => {
    if (contourLevelRange) sendContour(setContourLevel(Math.min(contourLevelRange.max, Math.max(contourLevelRange.min, Math.round(db)))))
  }
  const contourFreqStep = Math.max(contourFreqRange?.step ?? 1, CONTOUR_FREQ_STEP_HZ)
  const contourLevelStep = contourLevelRange?.step ?? 1
  const contourFreqText = contourFreqHz == null ? '—' : `${contourFreqHz} ${HZ}`
  const contourLevelText =
    contourLevelDb == null ? '—' : `${contourLevelDb > 0 ? '+' : contourLevelDb < 0 ? '−' : ''}${Math.abs(contourLevelDb)} ${DB}`
  /** One id per pane, so a row can point `aria-describedby` at the banner that explains it
   *  rather than repeating one sentence thirteen times. */
  const NOCAT = { rx: 'ph-nocat-rx', tx: 'ph-nocat-tx' } as const
  const describedBy = (chain: 'rx' | 'tx') => (catOk ? undefined : NOCAT[chain])
  /** The pane-level banner: ONE sentence for a fact true of every control in the pane at
   *  once. It is also why no row carries a ⊘ for a dead link. */
  const noCatBanner = (chain: 'rx' | 'tx') =>
    catOk ? null : (
      <p className="ph-chain-banner" id={NOCAT[chain]} role="note">
        {t('phone.chain.noCat')}
      </p>
    )
  /** ⛔ THE COLLAPSE. Controls this radio does not have do not each get a grey row — their
   *  plates go in ONE line at the pane's foot, so nothing vanishes silently, the operator
   *  sees that Nexus knows the control exists, and an IC-7300 does not open to four dead
   *  rows. A control Nexus has built no path for appears in neither place. */
  const absentLine = (chain: 'rx' | 'tx') => {
    const plates = absentPlates(chain, chainState)
    return plates.length === 0 ? null : (
      <p className="ph-chain-absent" role="note">
        {t('phone.chain.absent', { plates: plates.join(' · ') })}
      </p>
    )
  }
  // ⛔ THE FM REPEATER SHIFT — the one thing `tx_emission_mhz` does NOT fold in, verified
  // rather than assumed: `Engine::tx_emission_mhz` (engine.rs:17677) is `verdict base +
  // xit_offset` and there is no `rptr` in it at all. The shift lives in
  // `settings.rptr_shift` / `rptr_offset_hz()` and is applied on the rig-CONFIGURATION path
  // (:7720, :15339), so on FM through a repeater the engine's figure is the dial the
  // operator is LISTENING on while the transmitter is a whole shift away.
  //
  // Settings is the only surface that carries it, and reading it here is the pattern CW and
  // APRS already use. `null` = not read yet, or a station whose settings carry no shift —
  // and that resolves to UNKNOWN, never to simplex: resolving an absent value to "no shift"
  // is the one default that puts the confident wrong number back.
  const [rptrShift, setRptrShift] = useState<string | null>(null)
  const emittedOffDialHz = Math.round(((snap.radio.txEmissionMhz ?? 0) - snap.radio.dialMhz) * 1e6)
  useEffect(() => {
    let alive = true
    void getSettings()
      .then((s) => {
        if (!alive) return
        setRptrShift(typeof s?.rptrShift === 'string' ? s.rptrShift : null)
      })
      .catch(() => {})
    return () => {
      alive = false
    }
    // Re-read on the events that change it: the operator switching to FM, a memory recall (which
    // lands as a band change and rewrites the shift in the same patch), and another receiver used on
    // the same band, where the engine's figure moves with the shift.
  }, [commandedMode, snap.radio.band, emittedOffDialHz])

  // ── THE TRANSMIT CONTRACT — read, never computed ───────────────────────────────────
  // `txEmissionMhz` is `Engine::tx_emission_mhz()`, which resolves `tx_freq_verdict()` — THE
  // one decision about which frequency the next over is emitted on — and folds XIT in. It is
  // printed verbatim. Adding a dial to an offset here would be a SECOND answer to that
  // question, free to disagree with the one the licence gate actually judges.
  const txEmission = snap.radio.txEmissionMhz ?? null
  const xitHz = snap.radio.xitHz ?? 0
  // ⚠️ XIT DEMOTES THE WHOLE FIGURE. It rides INTO the emission and its path is write-only
  // and optimistic, so with a clarifier offset in play the number contains a component
  // nothing read back — and calling that a read-back is exactly the lie the marks exist to
  // stop. No CAT link demotes it for the plainer reason.
  const emissionRead = catOk && xitHz === 0
  // ⛔ AND ON FM THE FIGURE MAY NOT BE THE EMISSION AT ALL. Anything but a shift we have
  // READ and found to be simplex disqualifies it — including not having read one yet.
  //
  // ⚠️ IT IS NOT FIXED BY ADDING THE SHIFT ON HERE. `rptr_offset_hz()` is an override or a
  // BAND-CONVENTION TABLE in Rust (settings.rs:360); re-deriving that in the UI would be a
  // second copy of engine arithmetic, free to drift — the same defect as the wrong number,
  // arriving later. The fix belongs in `tx_emission_mhz`; until it lands, the strip says
  // nothing here rather than something wrong.
  const repeaterUnknown = observedMode === 'FM' && rptrShift !== 'simplex'
  const splitTxMhz = snap.radio.splitTxMhz ?? null
  // Formatting two reported numbers, not deciding anything: the engine already put the split
  // into the emission above. This cell only says WHY that figure differs from the dial.
  const splitOffsetKhz = splitTxMhz == null ? null : (splitTxMhz - snap.radio.dialMhz) * 1000
  // The watts the rig last actually measured. `txPoW` is present only while transmitting, so
  // between overs this is a memory and the word "last" is what says so. A ref, not state:
  // the poll re-renders anyway and retention must never itself cause a render (TxMeters).
  if (snap.radio.txPoW != null) lastPoW.current = snap.radio.txPoW
  const powerPct = snap.radio.rfPower == null ? null : Math.round(snap.radio.rfPower * 100)
  /** BW on FM is the ONE per-row mark left in the panes: mode-inapplicability is not a
   *  fault in the radio and not a feature it lacks, so it keeps its slot rather than
   *  collapsing into the foot line. The visible mark is the MODE — an invariant token — and
   *  the sentence is the tooltip. */
  const bwNotOnMode = causeFor(control_('BW'), chainState) === 'notOnMode'
  /**
   * ONE STEPPED PAD — the attenuator or the preamp, drawn FROM THE LIST THE RADIO PUBLISHED.
   *
   * ⛔ THE LIST IS THE CONTROL. An attenuator is not a slider: it is the handful of pads this
   * particular rig has, an IC-7300's one 20 dB against an IC-7610's 6/12/18, and `set_att_db`
   * rejects anything that is not on it. So the chips ARE `attStepsDb` and there is no path
   * here that can invent a step — which is why the registry answers `noSteps` rather than
   * `absent` when the radio published nothing, and why that row is dead instead of missing.
   *
   * ⚠️ `0` IS NOT IN THE PUBLISHED LIST AND IS ALWAYS OFFERED. Every rig can switch the stage
   * out, and the DTO omits the implicit off deliberately (types.ts) — so the Off chip is
   * prepended here rather than expected from the radio.
   *
   * ⚠️ AND NO UNIT ON THE PREAMP. ATT is decibels; PRE is whatever THIS radio calls each
   * position, and on an Icom those are `1` and `2` (P.AMP1/P.AMP2) — names, not gains.
   * Printing "1 dB" beside a 1 that means "first preamp" is a wrong number, not a cosmetic.
   */
  const stepRow = (id: 'ATT' | 'PRE', spec: StepRowText) => {
    if (!show(id)) return null
    const c = control_(id)
    const isDead = dead(id)
    const now = snap.radio[c.field!] as number | null | undefined
    return (
      <span className="ph-chain-item" data-chain={id} key={id}>
        <div className="ph-steps" role="group" aria-label={spec.aria} title={spec.title}>
          <span className="ph-dsplev-lbl">{c.plate}</span>
          {[0, ...(stepsFor(c, caps) ?? [])].map((db) => (
            <button
              {...(isDead
                ? deadControlProps('button', describedBy('rx'))
                : {})}
              key={db}
              type="button"
              className={`theme-chip${now === db ? ' active' : ''}${isDead ? ' dead' : ''}`}
              // UNKNOWN IS NOT "OFF". A rig that has never reported which pad is in has no
              // selection to announce, and `aria-pressed="false"` on every chip announces
              // one — the same lie the AGC chips are careful about two rows down.
              aria-pressed={isDead || now == null ? undefined : now === db}
              onClick={guard(isDead, () => pickStep(id, db))}
            >
              {db === 0 ? t('phone.chain.off') : spec.unit ? `${db} ${DB}` : `${db}`}
            </button>
          ))}
        </div>
        {/* The radio published no list. It keeps its row and says WHICH unknown this is —
            "not on this radio" would blame a rig that may well have the pad. */}
        {causeFor(c, chainState) === 'noSteps' && (
          <Unavailable
            mark={t('phone.unavail.mark')}
            title={t('phone.unavail.noSteps', { plate: c.plate })}
          />
        )}
      </span>
    )
  }
  /** One rig-FUNCTION toggle. Both chain panes draw theirs through this, so the receive four
   *  and the transmit two cannot drift apart in behaviour the way they just did in place. */
  const funcToggle = (f: PhoneFunc) => {
    if (!show(f.chain)) return null
    const isDead = dead(f.chain)
    // A dead control is never drawn lit. #403: the FTX-1 reports its notch switches ON in FM,
    // where they do nothing — a lit button over a dead control reads as a working one.
    const on = !isDead && snap.radio[f.key] === true
    const control = control_(f.chain)
    const chain = control.chain
    const notOnMode = causeFor(control, chainState) === 'notOnMode'
    const press = () =>
      void setRigFunc(f.key, !on)
        .then((s) => s && onSnap?.(s))
        .catch(() => pushToast(t('phone.dsp.toggleFailed', { func: f.label }), 'error'))
    return (
      <span className="ph-chain-item" data-chain={f.chain} key={f.key}>
        {/* A BUTTON stays focusable when it is dead — `disabled` takes it out of the tab
            order, so a screen-reader operator would never reach the reason. `guard` is the
            other half: aria-disabled does not prevent activation by itself. */}
        <button
          {...(isDead
            ? deadControlProps('button', describedBy(chain))
            : {})}
          type="button"
          className={`ph-dsp-btn${on ? ' on' : ''}${isDead ? ' dead' : ''}`}
          // UNKNOWN IS NOT "OFF". A rig that has never reported this function has no state
          // to announce, and `aria-pressed="false"` announces one — to a screen reader that
          // is the same lie the missing button used to tell an eye.
          aria-pressed={isDead ? undefined : on}
          title={t(f.titleKey)}
          onClick={guard(isDead, press)}
        >
          {f.label}
        </button>
        {/* Not on this mode (the notches on FM): the mark names the MODE, as BW's does. */}
        {notOnMode && (
          <Unavailable mark={commandedMode} title={t('phone.unavail.notOnMode', { plate: f.label, mode: commandedMode })} />
        )}
      </span>
    )
  }

  const bandPane =
    inFrame(hasBandPane) && onWorkSpot ? (
      <CockpitPaneFrame title={t('phone.pane.bandActivity.title')} paneId="bandActivity" fit="content" {...closeProps('bandActivity')}>
        <BandStrip
          band={snap.radio.band}
          dialMhz={snap.radio.dialMhz}
          txAllowed={snap.radio.txAllowed}
          lockWords={txOtherDialWords(snap.radio)}
          phoneSegLo={snap.radio.phoneSegLo}
          phoneSegHi={snap.radio.phoneSegHi}
          spots={spots ?? []}
          tciSpots={tciSpots}
          onTciSpot={onTciSpot}
          fieldDay={fieldDay}
          needByCall={needByCall}
          typeByCall={typeByCall}
          onWorkSpot={onWorkSpot}
          onPopOut={() => void openPanelWindow('bandmapPhone')}
          // Wheel-tune from the strip (#96): same step + sensitivity + gate as the scope above.
          sideband={snap.radio.sideband || 'USB'}
          tuneEnabled={wheelTuneOpen(snap.radio)}
          dialOf={wheelDialOf(snap.radio)}
          stepHz={tuneStep}
          wheelSensitivity={wheelSensitivity}
          onSnap={onSnap}
        />
      </CockpitPaneFrame>
    ) : null

  // The voice keyer TRANSMITS, but it is a pane, not dock chrome (design3 §2/§6: F1–F6
  // visible, record controls may sit behind the pane scroll): its F-key sends are
  // guarded inside the component (txEnabled/keyed/licence via the engine).
  //
  // It IS in the panel vocabulary, and THE STOP LINE (features/panelState.ts) is why nothing
  // stood in the way: the operator must never be unable to stop a transmission, so PTT, Tune
  // and Stop TX render OUTSIDE every ⊞-removable pane with no id at all — and nothing else
  // about a pane bears on whether it may be hidden. That it can START one does not (six panes
  // can). That it hosts a ■ Stop of its own does not either: that button goes away with the
  // pane, a convenience built on the guarantee rather than what holds it up. Two wordings
  // turned on that button, from opposite sides — the first forbade this pane for having one,
  // the fourth forbade the entry for hiding one — and both were wrong the same way.
  // Separately, and as courtesy rather than safety: unmounting the keyer calls stopVoice, so
  // the tick really does end an over. That is why the ⊞ entry carries
  // VOICE_KEYER_STOPS_ON_HIDE — the stopped message AND the discarded recording — before the
  // tick rather than after, as the dock's fold button does in its own words.
  //
  // Because it transmits, this pane must NEVER remount for any reason but its OWN entry:
  // the same cleanup that makes hiding it safe is data loss when the region merely
  // reflows (an in-flight message aborted, an in-progress recording discarded). So the
  // keyer lives in the LEADING column at every tier (see the region JSX): a pane whose
  // column assignment changes with the tier changes DOM parents, and React cannot carry a
  // fiber across that. Guarded by PhoneCockpit.structure.test.tsx (tier flips, ⊞ toggles
  // of other panels, and the restore back to stock).
  // In the cockpit as it stood before the frame it is a FIXED part of the leading column: a frame with a title
  // and no ✕ and no grip (it is handed no close handler), like the log form. Its `data-pane` is a mark on the
  // box for the sheet, not an id of the pane vocabulary.
  const keyerPane = hasKeyerPane ? (
    <CockpitPaneFrame title={t('phone.pane.voiceKeyer.title')} paneId="voiceKeyer" fit="content">
      <VoiceKeyer
        txEnabled={snap.radio.txEnabled}
        lockWords={txOtherDialWords(snap.radio)}
        keyed={keyed}
        voicePlaying={snap.radio.voicePlaying}
        fdExchange={fdExchange}
        flexDaxNote={flexDaxNote}
        esm={{
          lit: esmLitKeys(esm.preview),
          report: setKeyerForEnter,
          onStop: esm.noteStop,
          onPlay: (slot) => esm.noteKey(`F${slot}`),
        }}
      />
    </CockpitPaneFrame>
  ) : null

  // ── THE SPOTS AND NEEDED FEEDS (#345) ─────────────────────────────────────────────────
  // The tester's report was empty real estate on the Phone screen, and the ask was the two
  // boards beside the rig. Each is the REAL board (SpotsPanel / NeededPanel, the views' own
  // component) with the handlers App gives its view, hosted as a FILL pane — a list stretches
  // to what it is given, which is the role question's "yes" (a strip's is "no").
  //
  // Where they sit — each goes where the surplus is, below content-height strips, and the
  // placement was chosen by MEASURING it (headless Chrome, the full app, #345's report):
  //   · tiers 1 and 2: both at the foot of the LEADING column, the widest one the region has
  //     (1fr beside a log capped at 40%) and the only one besides the log. The divider between
  //     them is at tier 2.
  //   · tier 3: Spots stays at the foot of the leading column (1.6fr — the nine-column table's
  //     width), and Needed goes to the foot of the MIDDLE one, under the rig strips. With both in
  //     the leading column, 1920×1080 left Needed entirely below that column's fold (it
  //     scrolled 187 px) while the middle column stood 133 px empty; 2560×1440 gave each feed
  //     207 px beside 529 px of empty middle column, which is the tester's report exactly.
  // The log and the keyer keep their columns and their positions in them, so the keyed-column
  // rule below is untouched, and Spots holds a FIXED slot after the strips' (see the region), so
  // a 2↔3 flip does not remount it either. Needed changes column on that flip and remounts, the
  // aux strips' accepted residual: its filters are stored, so what it loses is its sort order
  // and its scroll.
  //
  // Hiding either ends nothing, so neither ⊞ entry carries a note; neither sends (a row QSYs
  // through the view's own handler), and THE STOP LINE is not near them.
  //
  // On Remote the page shows what it already carries — the station's `spots` and `needs`
  // collections, the same reads the two views make — and where one is not there, the existing
  // status says so (Band Activity's pattern). No command, topic or permission is added.
  //
  // The wrapper that sizes a board inside its pane (styles.css, beside `.cw-decode`'s). At the
  // bounded tiers it fills the pane body exactly and the board's rows scroll; in the stacking
  // flow the body is content height, so it takes a readable floor there instead. With a feed
  // shown the leading column is never empty, so `cols === 1` IS the stacking flow — and a floor
  // at the bounded tiers would overflow a pane squeezed to its fill floor into a second scroller.
  // On the left side a feed is in a bounded column that scrolls (cockpit-panes.css `.cockpit-left-col`),
  // never in the stacking flow.
  const feedWrap = (id: PhonePanelId) => `np-pane${cols === 1 && !sideGroup.includes(id) ? ' np-pane--stacked' : ''}`
  // The two feeds are a PAIR only while the divider between them is on screen (tier 2, both
  // shown — see feedPanes below): then each carries the operator's share, and its floor follows
  // that share (CockpitPaneFrame `split`), so the divider moves them even in a column too short
  // for both floors. Anywhere else each is the only feed in its column and keeps the stock floor.
  // Stock, that is tier 2; arranged, wherever Needed sits directly under Spots in a column the region
  // bounds (tier 2 or 3).
  // On the LEFT SIDE too (2026-10-03): its column is always bounded, so the pair splits there at any tier.
  const spotsOverNeeded = (ids: readonly PhonePanelId[]) => {
    const i = ids.indexOf('spots')
    return i >= 0 && ids[i + 1] === 'needed'
  }
  const feedsAdjacent = cols >= 2 && groups.some((g) => spotsOverNeeded(g.ids))
  const feedsSplit = hasSpotsPane && hasNeededPane && (feedsAdjacent || spotsOverNeeded(sideGroup)) && panels != null
  // The large TX meters pane shares a divider with a feed directly under it, as the feeds do with each other.
  // Each pane stands in one pair at most, so a feed already in the feeds' pair is not its partner.
  const metersGroup = cols >= 2 && hasMetersPane && panels != null ? groups.find((g) => g.ids.includes('txMetersPane'))?.ids : undefined
  const underMeters = metersGroup?.[metersGroup.indexOf('txMetersPane') + 1]
  const timesSplit = (share: number | undefined, split: number) => (share != null ? share * split : undefined)
  const metersWith = !feedsSplit && (underMeters === 'spots' || underMeters === 'needed') ? underMeters : null
  // The pair's split is the mean of its two stock weights (the meters' TX_METERS_PANE_WEIGHT and the feed's 1), as
  // FT's pairs have it (OperateCockpit `fillPairs`), so a drag keeps the pair's stock total.
  const metersSplit = (TX_METERS_PANE_WEIGHT.phone + 1) / 2
  const metersFrameRef = useRef<HTMLElement>(null)
  const spotsPane =
    inFrame(hasSpotsPane) && spotsBoard ? (
      <CockpitPaneFrame
        title={t('phone.pane.spots.title')}
        paneId="spots"
        split={feedsSplit ? 1 : metersWith === 'spots' ? metersSplit : undefined}
        share={feedsSplit ? panels?.layout.share.spots : metersWith === 'spots' ? timesSplit(panels?.layout.share.spots, metersSplit) : undefined}
        paneRef={spotsFrameRef}
        actions={spotsCompact ? <div className="pane-head-host" ref={setSpotsHead} /> : undefined}
        {...closeProps('spots')}
      >
        <div className={feedWrap('spots')}>
          <SpotsPanel
            {...spotsBoard}
            spots={spots ?? []}
            pane={{ scope: PHONE_SPOTS_SCOPE, modes: PHONE_SPOT_MODES, band: snap.radio.band, compact: spotsCompact, headHost: spotsHead }}
            fieldDay={fieldDay}
          />
        </div>
      </CockpitPaneFrame>
    ) : null
  const neededPane =
    inFrame(hasNeededPane) && neededBoard ? (
      <CockpitPaneFrame
        title={t('phone.pane.needed.title')}
        paneId="needed"
        split={feedsSplit ? 1 : metersWith === 'needed' ? metersSplit : undefined}
        share={feedsSplit ? panels?.layout.share.needed : metersWith === 'needed' ? timesSplit(panels?.layout.share.needed, metersSplit) : undefined}
        paneRef={neededFrameRef}
        {...closeProps('needed')}
      >
        <div className={feedWrap('needed')}>
          <NeededPanel {...neededBoard} pane={{ filterKey: PHONE_NEEDED_FILTERS, modes: PHONE_NEEDED_MODES }} />
        </div>
      </CockpitPaneFrame>
    ) : null
  // The divider between the two feeds, rendered between them wherever they are a pair (`feedsSplit`):
  // the operator's split, painted live and committed to the Phone record on release (the Operate side
  // rail's seam). Stock, that is tier 2, where they share a column in the bounded flow — at tier 3
  // they are in different columns, and with a feed shown `cols` is 1 only when the region measured
  // narrow, where every pane is content height and a drag would rewrite a share nothing reads.
  const feedSeam =
    feedsSplit && panels ? (
      <PaneSeam
        above={spotsFrameRef}
        below={neededFrameRef}
        varName="--pane-share"
        onCommit={(av, bv) => panels.setShares({ spots: av, needed: bv })}
        onReset={() => panels.setShares({ spots: null, needed: null })}
        label={t('phone.seam.spotsNeeded.label')}
        className="in-column"
      />
    ) : null

  // FreeDV's pane: a fill pane like the feeds. While FreeDV is the mode it is FreeDV inside Nexus
  // (FreedvNativePane); otherwise FreeDV's own program beside Nexus, receive only. In both a click on a
  // heard call fills the log strip's call field through the same hand-off the Needed board's click uses,
  // and neither keys or stops anything.
  // It renders only where the host offers it (`freedvPane`, the station's own window), which may
  // change the station's settings, so its one settings action is always offered there.
  const freedvPaneEl = inFrame(hasFreedvPane, freedvPane === true) ? (
    <CockpitPaneFrame title={freedvOn ? RADEV2 : t('phone.pane.freedv.title')} titleMore={freedvOn ? t('phone.freedvNative.title.more') : undefined} paneId="freedv" {...closeProps('freedv')}>
      <div className={feedWrap('freedv')}>
        {freedvNative && (freedvOn || freedvNative.helper === 'absent') ? (
          <FreedvNativePane
            native={freedvNative}
            mycall={snap.mycall}
            dialMhz={snap.radio.dialMhz}
            canTune={canTuneFreedv}
            radioKeyed={radioKeyed}
            lockWords={txOtherDialWords(snap.radio)}
            onTune={tuneFreedv}
            onPickCall={(call) => setFreedvWork({ call, ts: Date.now() })}
            onSquelch={(db) => askFreedv((a) => a.setSquelch(db))}
            onHearBand={(on) => askFreedv((a) => a.setHearBand(on))}
            onSpeakerOn={() => askFreedv((a) => a.turnSpeakerOn())}
            onStartAgain={() => askFreedv((a) => a.startAgain())}
            onChooseMicrophone={onOpenSettings ? () => onOpenSettings('computer-microphone') : undefined}
            listener={snap.freedv}
          />
        ) : (
          <FreedvPane freedv={snap.freedv} control onPickCall={(call) => setFreedvWork({ call, ts: Date.now() })} />
        )}
      </div>
    </CockpitPaneFrame>
  ) : null

  /* Aux panes — rig-scope / DSP / RX-DSP-levels control strips. In the 3-column tier
     they share the middle column with the voice keyer; below that they append to the
     main column. civScope and flexScope are mutually exclusive (one scope feed), so at
     most one "rigscope" frame renders. */
  // One element per strip (layout L3): ⊞ Arrange places each where the operator put it.
  const rigscopePane = (
    <>
      {/* Rig scope controls (native Icom CI-V only) — drive the RADIO's real panadapter: ref sets
          weak-signal visibility. The radio's span is the scope's own span chips (RF_SPANS), the one
          control that sets it, so it is not offered a second time here. */}
      {inFrame(hasRigScopePane) && civScope && (
        <CockpitPaneFrame title={t('phone.pane.rigscope.title')} paneId="rigscope" fit="content" {...closeProps('rigscope')}>
          <div className="ph-rigscope" role="group" aria-label={t('phone.rigScope.aria')}>
            <span className="ph-rigscope-lbl" title={t('phone.rigScope.title')}>
              {t('phone.rigScope.label')}
            </span>
            <label className="ph-rigscope-ref" title={t('phone.rigScope.ref.title')}>
              <span>{t('phone.scope.ref.label')}</span>
              <WheelRange wheelStep={5}
                type="range"
                min={-200}
                max={200}
                step={5}
                value={scopeRefTenths}
                onChange={(e) => changeScopeRef(Number(e.target.value))}
                aria-label={t('phone.rigScope.ref.aria')}
              />
              <span className="ph-power-val">{(scopeRefTenths / 10).toFixed(1)} {DB}</span>
            </label>
          </div>
        </CockpitPaneFrame>
      )}

      {/* FlexRadio SmartSDR panadapter controls — the Flex pan's reference level. Its bandwidth is
          the scope's own span chips, as for an Icom. */}
      {inFrame(hasRigScopePane) && flexScope && (
        <CockpitPaneFrame title={t('phone.pane.rigscope.title')} paneId="rigscope" fit="content" {...closeProps('rigscope')}>
          <div className="ph-rigscope" role="group" aria-label={t('phone.flexPan.aria')}>
            <span className="ph-rigscope-lbl" title={t('phone.flexPan.title')}>
              {t('phone.flexPan.label')}
            </span>
            <label className="ph-rigscope-ref" title={t('phone.flexPan.ref.title')}>
              <span>{t('phone.scope.ref.label')}</span>
              <WheelRange wheelStep={5}
                type="range"
                min={-140}
                max={-20}
                step={5}
                value={flexRefDbm}
                onChange={(e) => changeFlexRef(Number(e.target.value))}
                aria-label={t('phone.flexPan.ref.aria')}
              />
              <span className="ph-power-val">{flexRefDbm} {DBM}</span>
            </label>
          </div>
        </CockpitPaneFrame>
      )}
    </>
  )
  // THE TWO CHAINS' CONTROLS, IN GROUPS — each group is built once and drawn once: in the cockpit's Receiver and
  // Transmitter panes in the chain's own order, and in the frame in the Filter and DSP pane and the Levels pane
  // (below). The same elements and handlers either way; only where a group stands differs.
  // The passband.
  const rxBw = (
    <>
            {/* ── IF: the passband ──────────────────────────────────────────────────
                MOVED OUT OF THE HEADER (operator ruling, 2026-09-20). BW is an IF control
                and it belongs with the rest of the receive chain; the header it came from
                already wraps at 1024, and a filter width sitting between a band picker and a
                power slider answers neither of this cockpit's two questions.

                ⚠️ ITS GATE IS NOT ITS READ-BACK. `filterWidthHz` null means "unknown or the
                rig's default" — the stepper still commands the rig perfectly well from its
                2.4 kHz base and only the READOUT is blank, so marking it unavailable would
                take away a control that works. What stops it is a dead CAT link; what makes
                it meaningless is FM, whose passband is fixed. */}
            {show('BW') && (
            <div className="ph-chain-item" data-chain="BW">
              <div className="ph-filter" title={t('phone.filter.title')}>
                <span className="ph-filter-lbl">{BW}</span>
                <button disabled={dead('BW') || bwInData}
                  aria-describedby={describedBy('rx')}
                  type="button"
                  className="ph-filter-step"
                  onClick={() => filterWidth.step(-1)}
                  title={bwInData ? t('phone.filter.data.title') : t('phone.filter.narrower.title', { step: FILTER_STEP_HZ })}
                >
                  −
                </button>
                <FilterWidthEntry
                  key={filterOf}
                  hz={filterHz}
                  // Two decimals where one would hide part of the width: 1950 is 1.95k.
                  text={filterHz ? `${(filterHz / 1000).toFixed(filterHz % 100 === 0 ? 1 : 2)}k` : '—'}
                  drawnInKhz
                  limits={PASSBAND_LIMITS.phone}
                  width={filterWidth}
                  disabled={dead('BW') || bwInData}
                  deadTitle={bwInData ? t('phone.filter.data.title') : undefined}
                  describedBy={describedBy('rx')}
                />
                <button disabled={dead('BW') || bwInData}
                  aria-describedby={describedBy('rx')}
                  type="button"
                  className="ph-filter-step"
                  onClick={() => filterWidth.step(1)}
                  title={bwInData ? t('phone.filter.data.title') : t('phone.filter.wider.title', { step: FILTER_STEP_HZ })}
                >
                  +
                </button>
              </div>
              {/* The visible mark is the MODE — a token, the same in every locale — and the
                  sentence is its tooltip. */}
              {bwNotOnMode && (
                <Unavailable
                  mark={commandedMode}
                  title={t('phone.unavail.notOnMode', { plate: BW, mode: commandedMode })}
                />
              )}
            </div>
            )}
            {/* ── IF SHIFT: the passband moved without moving the dial (#674, #659). Drawn only for a
                radio that declared one; − and + step by the radio's own step, and the number can be
                typed, by the width's rules (Enter or Tab sends, nothing while typing). */}
            {show('SHIFT') && (
            <div className="ph-chain-item" data-chain="SHIFT">
              <div className="ph-filter" title={t('phone.shift.title')}>
                <span className="ph-filter-lbl">{SHIFT}</span>
                <button disabled={shiftDead}
                  aria-describedby={describedBy('rx')}
                  type="button"
                  className="ph-filter-step"
                  aria-label={t('phone.shift.down.aria')}
                  onClick={() => stepShift(-1)}
                  title={bwInData ? t('phone.shift.data.title') : t('phone.shift.down.title', { step: shiftRange?.stepHz ?? 0 })}
                >
                  −
                </button>
                {/* The width's cell, so the box and the number's click target stand on this cell alone. */}
                <span className="ph-filter-val mono">
                  <HzEntry
                    key={filterOf}
                    hz={shiftHz}
                    text={shiftText}
                    minHz={shiftRange?.minHz ?? 0}
                    maxHz={shiftRange?.maxHz ?? 0}
                    signed
                    onCommit={sendShift}
                    disabled={shiftDead}
                    label={t('phone.shift.aria')}
                    openLabel={t('phone.shift.entry.open', { value: shiftText })}
                    title={bwInData ? t('phone.shift.data.title') : t('phone.shift.entry.title')}
                    describedBy={describedBy('rx')}
                  />
                </span>
                <button disabled={shiftDead}
                  aria-describedby={describedBy('rx')}
                  type="button"
                  className="ph-filter-step"
                  aria-label={t('phone.shift.up.aria')}
                  onClick={() => stepShift(1)}
                  title={bwInData ? t('phone.shift.data.title') : t('phone.shift.up.title', { step: shiftRange?.stepHz ?? 0 })}
                >
                  +
                </button>
              </div>
              {causeFor(control_('SHIFT'), chainState) === 'notOnMode' && (
                <Unavailable mark={commandedMode} title={t('phone.unavail.notOnMode', { plate: SHIFT, mode: commandedMode })} />
              )}
            </div>
            )}
    </>
  )
  // The stepped front end: the attenuator and the preamp.
  const rxSteps = (
    <>
            {/* ── FRONT END ────────────────────────────────────────────────────────
                The two STEPPED stages come first because they are first in the signal: the
                pad and the preamp act on the antenna before anything else in this pane
                does, and an operator fighting a strong neighbour reaches for ATT before he
                touches RF gain. Registry order (`RIG_CONTROLS`) puts them here for that
                reason and this is what renders it. */}
            {stepRow('ATT', {
              aria: t('phone.chain.att.aria'),
              title: t('phone.chain.att.title'),
              unit: true,
            })}
            {stepRow('PRE', {
              // ⛔ NO UNIT. On an Icom the preamp labels are `1`/`2` (P.AMP1/P.AMP2) — the
              // names of two positions, not two gains — and Nexus cannot tell those from a
              // rig whose positions really are decibels. So neither gets a dB.
              aria: t('phone.chain.pre.aria'),
              title: t('phone.chain.pre.title'),
              unit: false,
            })}
    </>
  )
  // RF gain.
  const rxRf = (
    <>
            {/* RF GAIN — receive front-end gain. Not the header's RF power slider, which is
                transmit power; they are `RF` and `RFPOWER` to Hamlib for that reason. */}
            {show('RF') && (
            <div className="ph-chain-item" data-chain="RF">
              <label className="ph-dsplev" title={t('phone.analog.rf.title')}>
                <span>{RF}</span>
                <WheelRange wheelStep={LEVEL_WHEEL_STEP} disabled={dead('RF')}
                  aria-describedby={describedBy('rx')}
                  type="range"
                  min={0}
                  max={100}
                  value={shownRfg}
                  onChange={(e) => changeRfg(Number(e.target.value))}
                  onPointerDown={() => {
                    rfgDragging.current = true
                  }}
                  onPointerUp={() => {
                    rfgDragging.current = false
                  }}
                  aria-label={t('phone.analog.rf.aria')}
                />
                <span className="ph-power-val">{dead('RF') ? '—' : `${shownRfg}%`}</span>
              </label>
            </div>
            )}
    </>
  )
  const notchPosText = dead('NOTCHF') || readNotchStep == null ? '—' : `${Math.round((notchStep / NOTCH_STEPS) * 100)}%`
  // The DSP: the blanker, noise reduction and its level, the notches and the notch frequency, AGC.
  const rxDsp = (
    <>
            {/* ── DSP: the four that shape what you HEAR ───────────────────────────
                The two that shape what goes OUT (COMP, VOX) are in the transmitter pane;
                they were in this row only because Hamlib calls all six a "function". */}
            {funcToggle(RX_FUNCS[0])}
            {funcToggle(RX_FUNCS[1])}
            {show('NRLVL') && (
            <div className="ph-chain-item" data-chain="NRLVL">
              <label className="ph-dsplev" title={t('phone.rxDsp.nr.title')}>
                <span>{NR}</span>
                <WheelRange wheelStep={LEVEL_WHEEL_STEP} disabled={dead('NRLVL')}
                  aria-describedby={describedBy('rx')}
                  type="range"
                  min={0}
                  max={100}
                  value={shownNr}
                  onChange={(e) => changeNr(Number(e.target.value))}
                  onPointerDown={() => {
                    nrDragging.current = true
                  }}
                  onPointerUp={() => {
                    nrDragging.current = false
                  }}
                  aria-label={t('phone.rxDsp.nr.aria')}
                />
                <span className="ph-power-val">{dead('NRLVL') ? '—' : `${shownNr}%`}</span>
              </label>
            </div>
            )}
            {funcToggle(RX_FUNCS[2])}
            {funcToggle(RX_FUNCS[3])}

            {/* #95: WHERE the manual notch sits. Hz, not a percentage — you are placing it on
                a tone you can hear.

                ⭐ OR AS A POSITION (#768). No Icom gives a figure in Hz for its notch, over Hamlib or
                over Nexus's own CI-V; it gives where the knob stands. So the row is the knob, and
                claims no frequency. */}
            {show('NOTCHF') && (
            <div className="ph-chain-item" data-chain="NOTCHF">
              {reports('notchPos') ? (
              <label className="ph-dsplev" title={t('phone.rxDsp.notchPos.title')}>
                <span>{NOTCH}</span>
                <WheelRange wheelStep={1} disabled={dead('NOTCHF')}
                  aria-describedby={describedBy('rx')}
                  type="range"
                  min={0}
                  max={NOTCH_STEPS}
                  step={1}
                  value={notchStep}
                  onChange={(e) => changeNotchStep(Number(e.target.value))}
                  onPointerDown={() => {
                    notchDragging.current = true
                  }}
                  onPointerUp={() => {
                    notchDragging.current = false
                  }}
                  aria-label={t('phone.rxDsp.notchPos.aria')}
                  aria-valuetext={notchPosText}
                />
                <span className="ph-power-val">{notchPosText}</span>
              </label>
              ) : (
              <label className="ph-dsplev" title={t('phone.rxDsp.notchFreq.title')}>
                <span>{NOTCH}</span>
                <WheelRange wheelStep={10} disabled={dead('NOTCHF')}
                  aria-describedby={describedBy('rx')}
                  type="range"
                  min={NOTCH_HZ.min}
                  max={NOTCH_HZ.max}
                  step={10}
                  value={shownNotch}
                  onChange={(e) => changeNotch(Number(e.target.value))}
                  onPointerDown={() => {
                    notchDragging.current = true
                  }}
                  onPointerUp={() => {
                    notchDragging.current = false
                  }}
                  aria-label={t('phone.rxDsp.notchFreq.aria')}
                />
                <span className="ph-power-val">
                  <HzEntry
                    key={filterOf}
                    hz={shownNotch}
                    text={dead('NOTCHF') ? '—' : `${shownNotch} ${HZ}`}
                    minHz={NOTCH_HZ.min}
                    maxHz={NOTCH_HZ.max}
                    onCommit={typeNotch}
                    disabled={dead('NOTCHF')}
                    label={t('phone.rxDsp.notchFreq.aria')}
                    openLabel={t('phone.rxDsp.notchFreq.entry.open', { value: `${shownNotch} ${HZ}` })}
                    title={t('phone.rxDsp.notchFreq.entry.title')}
                    describedBy={describedBy('rx')}
                  />
                </span>
              </label>
              )}
              {causeFor(control_('NOTCHF'), chainState) === 'notOnMode' && (
                <Unavailable mark={commandedMode} title={t('phone.unavail.notOnMode', { plate: NOTCH, mode: commandedMode })} />
              )}
            </div>
            )}

            {/* ── CONTOUR (#696): a gentle dip or lift in the receive audio, to dig a voice out. Drawn only for a
                radio that declared one; its on/off, then its frequency and its level where the radio gave each a
                range, stepped or typed by the IF shift's rules. */}
            {show('CONTOUR') && (
            <div className="ph-chain-item" data-chain="CONTOUR">
              <button
                {...(contourDead ? deadControlProps('button', describedBy('rx')) : {})}
                type="button"
                className={`ph-dsp-btn${contourOn ? ' on' : ''}${contourDead ? ' dead' : ''}`}
                // UNKNOWN IS NOT "OFF", as for the DSP switches: no reading, nothing announced.
                aria-pressed={contourDead || contour?.on == null ? undefined : contourOn}
                title={bwInData ? t('phone.contour.data.title') : t('phone.contour.title')}
                onClick={guard(contourDead, () => sendContour(setContour(!contourOn)))}
              >
                {CONTOUR}
              </button>
              {contourFreqRange && (
                <div className="ph-filter" title={t('phone.contour.freq.title')}>
                  <span className="ph-filter-lbl">{t('phone.contour.freq.label')}</span>
                  <button disabled={contourFreqHz == null}
                    aria-describedby={describedBy('rx')}
                    type="button"
                    className="ph-filter-step"
                    aria-label={t('phone.contour.freq.down.aria')}
                    onClick={() => contourFreqHz != null && sendContourFreq(contourFreqHz - contourFreqStep)}
                    title={bwInData ? t('phone.contour.data.title') : t('phone.contour.freq.down.title', { step: contourFreqStep })}
                  >
                    −
                  </button>
                  <span className="ph-filter-val mono">
                    <HzEntry
                      key={filterOf}
                      hz={contourFreqHz}
                      text={contourFreqText}
                      minHz={contourFreqRange.min}
                      maxHz={contourFreqRange.max}
                      onCommit={sendContourFreq}
                      disabled={contourDead}
                      label={t('phone.contour.freq.aria')}
                      openLabel={t('phone.contour.freq.entry.open', { value: contourFreqText })}
                      title={bwInData ? t('phone.contour.data.title') : t('phone.contour.freq.entry.title')}
                      describedBy={describedBy('rx')}
                    />
                  </span>
                  <button disabled={contourFreqHz == null}
                    aria-describedby={describedBy('rx')}
                    type="button"
                    className="ph-filter-step"
                    aria-label={t('phone.contour.freq.up.aria')}
                    onClick={() => contourFreqHz != null && sendContourFreq(contourFreqHz + contourFreqStep)}
                    title={bwInData ? t('phone.contour.data.title') : t('phone.contour.freq.up.title', { step: contourFreqStep })}
                  >
                    +
                  </button>
                </div>
              )}
              {contourLevelRange && (
                <div className="ph-filter" title={t('phone.contour.level.title')}>
                  <span className="ph-filter-lbl">{t('phone.contour.level.label')}</span>
                  <button disabled={contourLevelDb == null}
                    aria-describedby={describedBy('rx')}
                    type="button"
                    className="ph-filter-step"
                    aria-label={t('phone.contour.level.down.aria')}
                    onClick={() => contourLevelDb != null && sendContourLevel(contourLevelDb - contourLevelStep)}
                    title={bwInData ? t('phone.contour.data.title') : t('phone.contour.level.down.title', { step: contourLevelStep })}
                  >
                    −
                  </button>
                  <span className="ph-filter-val mono">
                    <HzEntry
                      key={filterOf}
                      hz={contourLevelDb}
                      text={contourLevelText}
                      minHz={contourLevelRange.min}
                      maxHz={contourLevelRange.max}
                      signed
                      onCommit={sendContourLevel}
                      disabled={contourDead}
                      label={t('phone.contour.level.aria')}
                      openLabel={t('phone.contour.level.entry.open', { value: contourLevelText })}
                      title={bwInData ? t('phone.contour.data.title') : t('phone.contour.level.entry.title')}
                      describedBy={describedBy('rx')}
                    />
                  </span>
                  <button disabled={contourLevelDb == null}
                    aria-describedby={describedBy('rx')}
                    type="button"
                    className="ph-filter-step"
                    aria-label={t('phone.contour.level.up.aria')}
                    onClick={() => contourLevelDb != null && sendContourLevel(contourLevelDb + contourLevelStep)}
                    title={bwInData ? t('phone.contour.data.title') : t('phone.contour.level.up.title', { step: contourLevelStep })}
                  >
                    +
                  </button>
                </div>
              )}
            </div>
            )}

            {show('AGC') && (
            <div className="ph-chain-item" data-chain="AGC">
              <div className="ph-agc" role="group" aria-label={t('phone.rxDsp.agc.aria')} title={t('phone.rxDsp.agc.title')}>
                <span className="ph-dsplev-lbl">{AGC}</span>
                {AGC_CHIPS.map(({ id, labelKey }) => (
                  <button disabled={dead('AGC')}
                    aria-describedby={describedBy('rx')}
                    key={id}
                    type="button"
                    className={`theme-chip${agc === id ? ' active' : ''}`}
                    // UNKNOWN is not "not this speed": a rig that reports no AGC has no
                    // selection to announce, and `aria-pressed="false"` on five chips
                    // announces one.
                    aria-pressed={dead('AGC') ? undefined : agc === id}
                    onClick={() => changeAgc(id)}
                  >
                    {t(labelKey)}
                  </button>
                ))}
              </div>
            </div>
            )}
    </>
  )
  // The audio end: AF gain and squelch.
  const rxAudio = (
    <>
            {/* ── AUDIO: the end of the chain, and the two that go quietly wrong ───
                Both carry the decode-audio warning. See the note where `afMutesDecode` and
                `squelchMutesDecode` are computed: it NOTIFIES AND NEVER ACTS. */}
            {show('AF') && (
            <div className="ph-chain-item" data-chain="AF">
              <label className="ph-dsplev" title={t('phone.analog.af.title')}>
                <span>{AF}</span>
                <WheelRange wheelStep={LEVEL_WHEEL_STEP} disabled={dead('AF')}
                  aria-describedby={describedBy('rx')}
                  type="range"
                  min={0}
                  max={100}
                  value={shownAf}
                  onChange={(e) => changeAf(Number(e.target.value))}
                  onPointerDown={() => {
                    afDragging.current = true
                  }}
                  onPointerUp={() => {
                    afDragging.current = false
                  }}
                  aria-label={t('phone.analog.af.aria')}
                />
                <span className="ph-power-val">{dead('AF') ? '—' : `${shownAf}%`}</span>
                {afMutesDecode && (
                  <span className="ph-lvl-warn" role="status" title={t('phone.analog.af.mutesDecode.title')}>
                    {t('phone.analog.af.mutesDecode.label')}
                  </span>
                )}
              </label>
            </div>
            )}
            {show('SQL') && (
            <div className="ph-chain-item" data-chain="SQL">
              <label className="ph-dsplev" title={t('phone.analog.sql.title')}>
                <span>{SQL}</span>
                <WheelRange wheelStep={LEVEL_WHEEL_STEP} disabled={dead('SQL')}
                  aria-describedby={describedBy('rx')}
                  type="range"
                  min={0}
                  max={100}
                  value={shownSql}
                  onChange={(e) => changeSql(Number(e.target.value))}
                  onPointerDown={() => {
                    sqlDragging.current = true
                  }}
                  onPointerUp={() => {
                    sqlDragging.current = false
                  }}
                  aria-label={t('phone.analog.sql.aria')}
                />
                <span className="ph-power-val">{dead('SQL') ? '—' : `${shownSql}%`}</span>
                {squelchMutesDecode && (
                  <span className="ph-lvl-warn" role="status" title={t('phone.analog.sql.mutesDecode.title')}>
                    {t('phone.analog.sql.mutesDecode.label')}
                  </span>
                )}
              </label>
            </div>
            )}
    </>
  )
  const subReceiver = (
    <>
          {/* ⭐ THE SUB RECEIVER — a dual-receiver radio's second receiver, below Main's chain.
              Draws NOTHING unless the snapshot offers a Sub Nexus can command, so every other
              radio's pane is exactly what it was. On the Remote page too: its sliders go through
              the station's `radio.subLevel` intent. A component of its own, not a widened shared
              one — see its header. */}
          <SubReceiverStrip radio={snap.radio} catOk={catOk} describedBy={describedBy('rx')} onSnap={onSnap} wheelStep={LEVEL_WHEEL_STEP} />
    </>
  )
  const receiverPane = hasReceiverPane && !framed ? (
        <CockpitPaneFrame title={t('phone.pane.receiver.title')} paneId="receiver" fit="content" {...closeProps('receiver')}>
          {/* ⭐ THE S-METER, AT THE HEAD OF THE RECEIVE CHAIN. It was an arc floating alone in
              the scope region first, and it read as an ornament — a meter belongs WITH what it
              measures, and everything below this line is the same receiver. Placing it here
              also gives the waterfall back the ~150 px the face was spending. */}
          <SMeter radio={snap.radio} />
          <div className="ph-chain" role="group" aria-label={t('phone.chain.receiver.aria')}>
            {/* MAIN — drawn exactly while the SUB row below is, so a radio with one receiver
                (or a Sub Nexus cannot command) draws nothing here and is unchanged. */}
            <MainReceiverPlate radio={snap.radio} catOk={catOk} />
            {noCatBanner('rx')}
            {rxBw}
            {rxSteps}
            {rxRf}
            {rxDsp}
            {rxAudio}
            {absentLine('rx')}
          </div>
          {subReceiver}
        </CockpitPaneFrame>
  ) : null
  // Mic gain.
  const txMic = (
    <>
            {/* MIC gain came out of the header for a sharper reason than BW did: it sat
                DIRECTLY BESIDE the AF slider there — a transmit level and a receive level,
                adjacent, with nothing on screen saying which was which. */}
            {show('MIC') && (
            <div className="ph-chain-item" data-chain="MIC">
              <label className="ph-dsplev" title={t('phone.mic.title')}>
                <span>{t('phone.mic.label')}</span>
                <WheelRange wheelStep={LEVEL_WHEEL_STEP} disabled={dead('MIC')}
                  aria-describedby={describedBy('tx')}
                  type="range"
                  min={0}
                  max={100}
                  value={shownMic}
                  onChange={(e) => changeMic(Number(e.target.value))}
                  onPointerDown={() => {
                    micDragging.current = true
                  }}
                  onPointerUp={() => {
                    micDragging.current = false
                  }}
                  aria-label={t('phone.mic.aria')}
                />
                <span className="ph-power-val">{dead('MIC') ? '—' : `${shownMic}%`}</span>
              </label>
            </div>
            )}
    </>
  )
  // The speech processor and its depth.
  const txComp = (
    <>
            {/* #95: the speech processor's toggle and its DEPTH, which are separately
                reported and so are separately marked — the report was precisely that the
                toggle arrived without the level. */}
            {funcToggle(TX_FUNCS[0])}
            {show('COMPLVL') && (
            <div className="ph-chain-item" data-chain="COMPLVL">
              <label className="ph-dsplev" title={t('phone.rxDsp.comp.title')}>
                <span>{COMP}</span>
                <WheelRange wheelStep={LEVEL_WHEEL_STEP} disabled={dead('COMPLVL')}
                  aria-describedby={describedBy('tx')}
                  type="range"
                  min={0}
                  max={100}
                  value={shownComp}
                  onChange={(e) => changeComp(Number(e.target.value))}
                  onPointerDown={() => {
                    compDragging.current = true
                  }}
                  onPointerUp={() => {
                    compDragging.current = false
                  }}
                  aria-label={t('phone.rxDsp.comp.aria')}
                />
                <span className="ph-power-val">{dead('COMPLVL') ? '—' : `${shownComp}%`}</span>
              </label>
            </div>
            )}
            {/* The transmit bandwidth's second home: the strip's meters drop COMP and its buttons where the line is short. */}
            {hasTxBw(snap.radio) && (
            <div className="ph-chain-item">
              <span className="ph-dsplev">
                <span>{TX_BW}</span>
                <TxBwButton radio={snap.radio} onPick={txMeterControls.onTxBw} className="ph-dsp-btn" />
              </span>
            </div>
            )}
    </>
  )
  // The monitor level.
  const txMon = (
    <>
            {/* ── THE MONITOR — the last thing in the transmit chain, and the only one of
                these you hear rather than send. It is the rig playing YOUR OWN audio back
                while you talk, which is how an operator catches his own splatter, a stuck
                VOX or a processor wound too far.

                ⚠️ IT IS NOT AF GAIN AND THE TOOLTIP SAYS SO. This one is heard only while
                TRANSMITTING, so turning it to zero can never silence the audio a decoder is
                listening to — which is exactly the trap the AF slider in the receive pane
                carries a warning about. Two controls, opposite hazards, so neither wording
                may be reused for the other. */}
            {show('MON') && (
            <div className="ph-chain-item" data-chain="MON">
              <label className="ph-dsplev" title={t('phone.chain.mon.title')}>
                <span>{MON}</span>
                <WheelRange wheelStep={LEVEL_WHEEL_STEP} disabled={dead('MON')}
                  aria-describedby={describedBy('tx')}
                  type="range"
                  min={0}
                  max={100}
                  value={mon}
                  onChange={(e) => changeMon(Number(e.target.value))}
                  onPointerDown={() => { monDragging.current = true }}
                  onPointerUp={() => { monDragging.current = false }}
                  aria-label={t('phone.chain.mon.aria')}
                />
                <span className="ph-power-val">{dead('MON') ? '—' : `${mon}%`}</span>
              </label>
            </div>
            )}
    </>
  )
  const transmitterPane = hasTransmitterPane && !framed ? (
        <CockpitPaneFrame title={t('phone.pane.transmitter.title')} paneId="transmitter" fit="content" {...closeProps('transmitter')}>
          <div className="ph-chain" role="group" aria-label={t('phone.chain.transmitter.aria')}>
            {noCatBanner('tx')}
            {txMic}
            {txComp}
            {funcToggle(TX_FUNCS[1])}
            {txMon}
            {absentLine('tx')}
          </div>
        </CockpitPaneFrame>
  ) : null

  // The call the Stats pane follows: the one the log strip reports to the Rotor box, settled.
  const statsPane = (
    <CallStatsFrame close={closeProps('stats')} call={statsCall} band={snap.radio.band} mode={logMode} logTick={snap.logTick} newModeByClass={snap.newModeByClass} />
  )

  // The last few contacts, a row a click into the Logbook's editor (App's handoff).
  const recentPane = <RecentQsosFrame close={closeProps('recent')} stretch={framed} logTick={snap.logTick} active={active} onOpen={onOpenLogbook} />

  const logPane = (
    <CockpitPaneFrame
      title={t('phone.pane.log.title')}
      paneId="log"
      // The contest score chip rides in this head: the strip below has no room left for it.
      actions={fieldDay ? <ContestScoreChip place="head" fieldDay={fieldDay} /> : undefined}
    >
      {/* compactRecall died here (2026-07-31). It existed because the pre-overhaul cockpit had
          no interposed scroller: the full recall card's height crushed the operating panes
          directly. This pane is now a FILL pane whose .pane-body scrolls internally, so a tall
          card scrolls inside the log column and can never squeeze the cockpit — the operator
          gets the QRZ photo / bearing / history back while operating. */}
      <LogEntry
        clearCallOnBandChange
        onOpenLogbook={onOpenLogbook}
        onEntryCall={(c) => {
          setStatsCall(c)
          onEntryCall?.(c)
        }}
        snap={snap}
        mode={logMode}
        defaultRst="59"
        exchange="terrestrial"
        // The frame head above already reads LOG and is this pane's accessible name.
        titled={false}
        onSpot={(call) => {
          setSpotCall(call)
          setSpotOpen(true)
        }}
        onCallChange={setWorkedCall}
        pendingWork={freedvWork ?? pendingWork}
        onConsumeWork={freedvWork ? () => setFreedvWork(null) : onConsumeWork}
        onSnap={onSnap}
        fieldDay={fieldDay}
        scoreChip={false}
        active={active}
        fdMode="PH"
        esm={esm.host}
        // App unmounts this cockpit on a page switch; the contact in its strip waits for it.
        draft="phone"
        // #438: a long contact whose call went in early restarts its start time here.
        startButton
        onResumeContest={onResumeContest}
        recallHost={framed ? contactHost : undefined}
      />
      {/* Inside the log pane, under the form: it takes only the room the form leaves (RecentQsosPane). */}
      {/* In the frame the recent contacts are a board widget of their own, and the log form stands in the dock. */}
      {hasRecentPane && !framed && recentPane}
    </CockpitPaneFrame>
  )

  // Each placed pane by its id, KEYED by it (layout L3): a pane that moves up or down in its column
  // is moved by React, not remounted, and only a change of column remounts one — which the voice
  // keyer (pinned) and the log form (no id) never make. The feeds' divider rides with Spots.
  const metersSeam =
    metersWith && panels ? (
      <PaneSeam
        above={metersFrameRef}
        below={metersWith === 'spots' ? spotsFrameRef : neededFrameRef}
        varName="--pane-share"
        scale={metersSplit}
        onCommit={(av, bv) => panels.setShares({ txMetersPane: av, [metersWith]: bv })}
        onReset={() => panels.setShares({ txMetersPane: null, [metersWith]: null })}
        label={t('operate.seam.pair.label', { above: labels.txMetersPane, below: labels[metersWith] })}
        className="in-column"
      />
    ) : null
  const paneEls: Partial<Record<PhonePanelId, React.ReactNode>> = {
    txMetersPane: inFrame(hasMetersPane, host != null) ? (
      <TxMetersPane
        radio={snap.radio}
        paneRef={metersFrameRef}
        // In the frame the pane fills its own row of the board (radioBoards METER_ROWS); in the cockpit it takes its share of a column.
        weight={framed ? 1 : TX_METERS_PANE_WEIGHT.phone}
        split={metersWith ? metersSplit : undefined}
        share={metersWith ? timesSplit(panels?.layout.share.txMetersPane, metersSplit) : undefined}
        close={closeProps('txMetersPane')}
      />
    ) : null,
    bandActivity: bandPane,
    spots: spotsPane,
    needed: neededPane,
    freedv: freedvPaneEl,
    rigscope: rigscopePane,
    receiver: receiverPane,
    transmitter: transmitterPane,
    stats: statsPane,
  }
  // THE BOXES (2026-10-07): each one on screen, in the cockpit's frame with its entry's role. What is on
  // screen elsewhere is marked in each picker: the other boxes' entries, and the boards this cockpit
  // shows as its own panes (PHONE_PANELS `sharedAs`).
  const onScreen = new Set<string>([
    ...Object.values(entries),
    ...(Object.entries(PHONE_PANELS.sharedAs ?? {}) as [PhonePanelId, string][]).filter(([own]) => shown(own)).map(([, e]) => e),
    // …and what the dashboard rail beside it shows.
    ...(boxes?.rail?.shows ?? []),
  ])
  for (const b of BOX_IDS) {
    const entry = entries[b]
    if (entry == null || !boxes || !panels) continue
    paneEls[b] = (
      <CockpitBox
        box={b}
        cockpit="phone"
        entry={entry}
        source={boxes}
        selection={boxSel}
        onScreen={(e) => onScreen.has(e)}
        onPick={(e) => pickForBox(panels.setBox, boxes, b, e, entry)}
        onRemove={() => panels.setPanelState(b, 'removed')}
        stacked={flow === 'stack' && !sideGroup.includes(b)}
      />
    )
  }
  const placedPane = (id: PhonePanelId) => (
    <Fragment key={id}>
      {paneEls[id]}
      {id === 'spots' && feedSeam}
      {id === 'txMetersPane' && metersSeam}
    </Fragment>
  )

  // THE TX STRIP — FT's cluster (2026-10-01): the TX-enable latch READ-ONLY at the station (Phone
  // arms TX itself — the mode change arms it and the PTT offers to), Tune, the rig's ATU and Stop TX
  // (→ halt_tx), sticky so they never leave the window. ON A COMPUTER DRIVING A STATION the latch is
  // a button: entering Phone from afar arms nothing, so it reads TX Off, and one click is one
  // `set_tx_enabled` under every guard the station applies to a start from afar; a refusal is shown.
  // A refused Tune or ATU is shown too, wherever this screen runs. A shell child with no ⊞ id: under the
  // scope, or after the contact in the hosted Quick presentation (below). Space as PTT is a WINDOW
  // listener and stays one: with focus on a strip button, Space still goes to the PTT handler,
  // which calls preventDefault, so the focused button does not click.
  // #441: on a Yaesu whose own USB audio carries Tune's tone, the note comes up once a Tune reads about no
  // power (features/yaesuTuneNote.ts), or an ⓘ holds it where the radio reports no power. Text only.
  const tuneNote = useTuneNote(!!yaesuTuneNote, snap.radio)
  const [tuneNoteOpen, setTuneNoteOpen] = useState(false)
  const renderTxStrip = (extras?: ReactNode, more?: { readout?: ReactNode; tail?: ReactNode }) => (
    <CockpitTxStrip
      extras={extras}
      readout={more?.readout}
      tail={more?.tail}
      alarm={<TxAlarmBanner alarms={snap.txAlarms} onSnap={onSnap} />}
      alarmUp={alarmUp}
      radio={snap.radio}
      onSetTxEnabled={
        driving
          ? (on) =>
              void setTxEnabled(on)
                .then((s) => onSnap?.(s))
                .catch((e) => pushToast(String(e), 'error'))
          : undefined
      }
      onTune={(on) =>
        void setTune(on)
          .then((s) => onSnap?.(s))
          .catch((e) => pushToast(String(e), 'error'))
      }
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
      onStopTx={() => {
        void haltTx()
        esm.noteStop()
      }}
      // THE COMPACT DOCK (md and up): the read-only meters stand in the strip's empty right side, as
      // in Operate's QSO strip, and the dock loses their row. They keep their ⊞ id — a readout.
      meters={chrome.wide && shown('txmeters') ? <TxMeters radio={snap.radio} strip controls={txMeterControls} /> : undefined}
      needleMeters
      // The same entry as its tick in ⊞ Panels: on the frame it goes to the board in use (`useRadioBoardInUse`).
      metersPane={panels?.setPanelState ? { shown: hasMetersPane, onToggle: () => radioBoard.api(panels).setPanelState('txMetersPane', hasMetersPane ? 'removed' : 'docked') } : undefined}
      // #441: Phone keys plain USB/LSB, so these Yaesus take their audio from the SSB MOD SOURCE menu;
      // on MIC, Tune's USB-audio tone keys the radio with no RF. Nexus changes no menu.
      tuneHint={
        tuneNote === 'icon' ? (
          <button
            type="button"
            className="tune-note-info"
            aria-expanded={tuneNoteOpen}
            aria-label={t('phone.tune.usbAudioNote.aria')}
            title={t('phone.tune.usbAudioNote')}
            onClick={() => setTuneNoteOpen((o) => !o)}
          >
            ⓘ
          </button>
        ) : undefined
      }
      tuneNote={
        tuneNote === 'line' || (tuneNote === 'icon' && tuneNoteOpen) ? (
          <span className="radio-tune-note" role="note">
            {t('phone.tune.usbAudioNote')}
            <button type="button" className="settings-linkbtn" onClick={dismissTuneNote}>
              {t('common.dismiss')}
            </button>
          </span>
        ) : undefined
      }
    />
  )
  const txStrip = renderTxStrip()
  // The header's occasional controls, each drawn once: inline, or behind its ⋯ (see the header).
  const splitEl = (
    <>
      {/* ⭐ SPLIT IS NO LONGER GATED ON `catOk` (2026-09-20 ruling). It used to vanish with
          the link, which told the operator nothing about whether this cockpit HAS a split
          control — and split is the one thing a DX chaser looks for first. It stays and
          says why it is dead; the reason rides INTO the control rather than sitting beside
          it, so its three buttons are disabled by the same fact that prints the mark. */}
      <SplitControl
        snap={snap}
        onSnap={onSnap}
        onError={(m) => pushToast(m, 'error')}
        unavailable={
          catOk
            ? undefined
            : { mark: t('phone.unavail.mark'), title: t('phone.unavail.noCat', { plate: SPLIT }) }
        }
      />
    </>
  )
  const memoryEl = (
    <>
      {onRecallMemory && (
        // The ★-favorites quick-recall strip (bounded + wrapping — the old
        // MemoryBank list grew the header unbounded). Recall is App-owned
        // (recallMemory): settings patch + retune + cockpit auto-switch.
        <MemoryStrip
          dialMhz={snap.radio.dialMhz}
          mode={commandedMode}
          screen="phone"
          onRecall={onRecallMemory}
          onManage={onOpenMemories}
        />
      )}
    </>
  )
  const rotorEl = (
    <>
      {/* ⭐ THE BEAM BUTTON WAS NEVER MISSING FROM THE STRIP — it was missing from THIS HOST.
          `RotorStrip` has rendered a one-click "→ CALL" slew since it was written, and CwCockpit
          and OperateCockpit both pass `targetCall`/`onPointAt`. Phone did not, so the control
          rendered as nothing (`{targetCall && onPointAt && …}`) and two testers reported the
          feature as absent — one of them naming this tab specifically. Phone was the only
          cockpit with no live worked-call to pass; `workedCall` above is that source. */}
      <RotorStrip
        onOpenSettings={onOpenSettings}
        targetCall={workedCall || null}
        onPointAt={rotorPointAt()}
      />
    </>
  )
  const recEl = (
    <>
      {/* Glyph only (density pass 2026-08-04, the same move the FT cockpit's header made):
          '● Record QSO' spent ~95px of a header region that WRAPS, and the word said what
          the glyph and the tooltip already say. The accessible name is explicit here rather
          than left to the glyph — a screen reader must not be handed a bare bullet. */}
      <button
        type="button"
        className={`ph-rec${recording ? ' on' : ''}`}
        onClick={toggleRecord}
        disabled={recBusy}
        aria-label={recording ? t('phone.record.stop.aria') : t('phone.record.start.aria')}
        title={recording ? t('phone.record.on.title') : t('phone.record.off.title')}
      >
        <span className="ph-rec-dot" aria-hidden="true">
          {recording ? '■' : '●'}
        </span>
        {REC}
      </button>
    </>
  )
  // VOX on the transmit contract — see the cell's own note where it stands. One element, drawn first in
  // the PTT row (md and up) and in its old place, after power, on the contract's own line below md.
  const voxCell = (
    <>
      {snap.radio.vox === true && (
        <span className="ph-txc-cell ph-txc-warn" data-txc="vox" title={t('phone.tx.voxWarn')}>
          {VOX_ON}
        </span>
      )}
    </>
  )
  // ⭐ THE TRANSMIT CONTRACT — "what goes out when I key?", in one line that is always there and
  // never moves (operator, 2026-09-20). Drawn in one of two places, decided by the window's size
  // class (features/compactChrome): its own line at the top of the dock below md, and inside the
  // PTT row, after PTT and Lock, from md up (the one-row dock). See the dock below for why it is
  // never BELOW the PTT row.
  const txContract = (
    <div className={`ph-txcontract${chrome.wide ? ' dock-status-inrow' : ''}`} role="group" aria-label={t('phone.txContract.aria')}>
      {/* IN THE PTT ROW (md and up) VOX COMES FIRST. The row's contract takes only the room left and clips
          at its end (`.dock-status-inrow`), so whatever is last is what a narrow window or a long busy
          reason cuts first — and VOX is a safety line, not a status one (below). First, it is the one cell
          that is never cut; the busy cell, the elastic one, shrinks before anything is clipped. */}
      {chrome.wide && voxCell}
      <span className="ph-txc-cell" data-txc="freq" title={t('phone.txContract.freq.title')}>
        <span className="ph-txc-lbl">{TX}<span aria-hidden="true">▸</span></span>
        {/* THE RADIO DOES NOT HOLD THE REPEATER SHOWN: where it does transmit, and the words, seen without a
            hover. Said ahead of the plain repeater's "no figure" below, which is about one it does hold. */}
        {snap.radio.repeaterNotTaken ? (
          <>
            <span className="ph-txc-val mono">
              {snap.radio.repeaterNotTaken === 'holds' && txEmission != null ? formatDialMhz(txEmission) : '—'}
            </span>
            <TruthMark
              kind="off"
              word={t('phone.tx.notTakenMark')}
              title={snap.radio.repeaterNotTaken === 'holds' ? t('phone.txContract.notTaken.title') : t('phone.txContract.notTakenUnknown.title')}
            />
          </>
        ) : txEmission == null || repeaterUnknown ? (
          <>
            <span className="ph-txc-val mono">—</span>
            <TruthMark
              kind="off"
              word={repeaterUnknown ? t('phone.tx.repeaterMark') : undefined}
              title={repeaterUnknown ? t('phone.txContract.repeaterShift.title') : t('phone.txContract.noEmission.title')}
            />
          </>
        ) : (
          <>
            {/* The header's OWN formatter, so the dock and the readout can never print one
                frequency two different ways. */}
            <span className="ph-txc-val mono">{formatDialMhz(txEmission)}</span>
            <TruthMark
              kind={emissionRead ? 'rig' : 'cmd'}
              title={emissionRead ? t('phone.prov.rig') : t('phone.txContract.freq.commanded.title')}
            />
          </>
        )}
      </span>
      <span className="ph-txc-cell" data-txc="mode" title={t('phone.txContract.mode.title')}>
        <span className="ph-txc-val">{observedMode}</span>
        {/* The SAME read-back gate the log writes through (`rigReadPhoneMode`): catOk, a
            non-empty rig mode, and a mode this cockpit can name. What the operator is told
            here and what Nexus writes into the record cannot disagree. */}
        <TruthMark
          kind={rigReadPhoneMode != null ? 'rig' : 'cmd'}
          title={rigReadPhoneMode != null ? t('phone.prov.rig') : t('phone.prov.cmd', { plate: observedMode })}
        />
      </span>
      <span className="ph-txc-cell" data-txc="split" title={t('phone.txContract.split.title')}>
        <span className="ph-txc-lbl">{SPLIT}</span>
        {splitOffsetKhz == null ? (
          <span className="ph-txc-val">{SIMPLEX}</span>
        ) : (
          <>
            <span className="ph-txc-val mono">
              {splitOffsetKhz >= 0 ? `+${splitOffsetKhz.toFixed(1)}` : splitOffsetKhz.toFixed(1)}
            </span>
            {/* ⚠️ ALWAYS `cmd`, AND THAT IS A GAP IN THE DTO rather than a judgement about
                the radio. `Engine::tx_freq_verdict` DOES distinguish a split we commanded
                and the rig acknowledged from one the rig merely reported, and refuses
                outright when it cannot say where — but none of that reaches the snapshot:
                `txEmissionMhz` collapses SplitUnverified onto the dial and the verdict
                itself is not a field. Until it is, "Nexus commanded this" is the most this
                strip may claim, and claiming more is the one thing it must never do. */}
            <TruthMark kind="cmd" title={t('phone.txContract.split.commanded.title')} />
          </>
        )}
      </span>
      {/* No cell on a radio with no XIT (the IC-9700): its "+0 ⌁cmd" would stand for an
          offset dialled on an XIT knob the radio does not have. */}
      {!snap.radio.xitUnsupported && (
        <span className="ph-txc-cell" data-txc="xit" title={t('phone.txContract.xit.title')}>
          <span className="ph-txc-lbl">{XIT}</span>
          <span className="ph-txc-val mono">{xitHz >= 0 ? `+${xitHz}` : String(xitHz)}</span>
          {/* `cmd` EVEN AT ZERO. Write-only means Nexus cannot see an offset dialled at the
              radio, so "+0" states what Nexus commanded and not where the transmitter is. */}
          <TruthMark kind="cmd" title={t('phone.txContract.xit.commanded.title')} />
        </span>
      )}
      <span className="ph-txc-cell" data-txc="power" title={t('phone.txContract.power.title')}>
        <span className="ph-txc-val mono">{powerPct == null ? '—' : `${powerPct}%`}</span>
        {/* NO MARK ON POWER, deliberately: `rfPower` is documented as the rig read-back
            WHEN CAT REPORTS ONE and the last commanded value otherwise, and the snapshot
            does not say which it is — so neither mark would be supportable. The measured
            watts beside it are evidence of their own and need none. */}
        {(lastPoW.current != null || framed) && (
          // The digits short of a kilowatt's four, and before the first over the whole of it unseen: the strip keeps its room
          // (radioScreen.css), so neither a reading nor the first key moves anything.
          <span className="ph-txc-sub" style={{ '--digits-short': Math.max(0, 4 - String(Math.round(lastPoW.current ?? 0)).length), visibility: lastPoW.current == null ? 'hidden' : undefined } as CSSProperties}>
            {t('phone.tx.lastOver', { watts: Math.round(lastPoW.current ?? 0) })}
          </span>
        )}
      </span>
      {/* ⚠️ VOX IS A SAFETY LINE, not a status one, and it belongs on the contract because
          it changes the answer to "what happens when I key": with VOX on the operator does
          not key at all — the radio does, from the microphone. Stop TX halts what NEXUS is
          doing and cannot unkey a transmitter the operator's own voice is holding up.
          A KEYING-SOURCE fact, never a stop control: it is a readout here and the VOX
          toggle itself lives in the transmit chain (THE STOP LINE, features/panelState.ts). */}
      {!chrome.wide && voxCell}
      {/* WHO HOLDS THE TRANSMITTER, in the arbiter's own words — `tx_owner()` covers all
          seven owners, and a second wording here could disagree with the one that really
          holds the rig. Absent when nobody does: an idle transmitter is not news. */}
      {snap.radio.txBusyReason && (
        <span className="ph-txc-cell ph-txc-busy" data-txc="busy" data-fit-floor="" title={snap.radio.txBusyReason}>
          {/* Who holds it, then what to do about it: each is drawn whole or not at all (radioScreen.css). */}
          {snap.radio.txBusyReason.split(/(?= — )/).map((words) => <span key={words} className="ph-txc-busy-words">{words}</span>)}
        </span>
      )}
    </div>
  )

  // THE MODE BUTTONS, one element: the header's mode group in the cockpit, the Mode pane in the frame.
  const modePickEl = (
          <div className={`ph-mode-pick${freedvNative ? ' ph-mode-six' : ''}`} role="group" aria-label={t('phone.mode.aria')}>
            {(['AUTO', 'USB', 'LSB', 'FM', 'AM'] as const)
              // AM IS OFFERED ON EVERY BAND, like USB/LSB/FM — none of which is band-filtered
              // either. This used to hide AM below 10 MHz and at 28 MHz and up, on the reasoning
              // that "20/17/15/12 m are not AM territory". That was wrong on the one frequency it
              // most needed to be right about: 14.286 is the 20 m AM calling frequency, and an
              // operator working it there found the button missing, set AM at the radio instead,
              // and Nexus logged his contact as SSB (2026-09-10 field report).
              //
              // The deeper problem is that a band plan hardcoded in a UI file goes stale silently
              // and differs by region, while the RIG already knows what it supports and refuses
              // what it does not. Nexus does not get to have an opinion about where AM belongs;
              // that is the operator's business and his licence.
              //
              // The licence's one word on it is the engine's, not a band plan here: on 60 m a US
              // class may talk upper sideband only (`phoneUsbOnly`), so LSB, AM and FM are greyed
              // there with that reason rather than offered and then refused with TX LOCKED.
              .map((m) => {
              const active = !freedvOn && (m === 'AUTO' ? modeOverride === null : modeOverride === m)
              const usbOnly = snap.radio.phoneUsbOnly === true && (m === 'LSB' || m === 'FM' || m === 'AM')
              return (
                <button
                  key={m}
                  type="button"
                  className={`ph-mode-btn${active ? ' active' : ''}`}
                  aria-pressed={active}
                  disabled={!catOk || usbOnly}
                  title={
                    usbOnly
                      ? t('phone.mode.usbOnly')
                      : m === 'AUTO'
                        ? t('phone.mode.auto.title', { sideband: sidebandAuto })
                        : t('phone.mode.force.title', { mode: m })
                  }
                  onClick={() => pickMode(m === 'AUTO' ? null : m)}
                >
                  {m === 'AUTO' ? autoPlate(sidebandAuto) : m}
                </button>
              )
            })}
            {freedvNative && (
              <button
                type="button"
                className={`ph-mode-btn${freedvOn ? ' active' : ''}`}
                aria-pressed={freedvOn}
                disabled={!catOk || freedvNative.helper === 'absent'}
                title={freedvNative.helper === 'absent' ? t('phone.freedvNative.absent') : t('phone.freedvNative.mode.title')}
                onClick={() => askFreedv((a) => a.select(true))}
              >
                {RADEV2}
              </button>
            )}
          </div>
  )

  // THE HEADER'S SMALL PARTS, each one element: in the cockpit's header, and in the frame's VFO and tuning panes.
  const spotBtn = (
        <button
          type="button"
          className="cockpit-popout icon"
          onClick={() => {
            setSpotCall(workedCall)
            setSpotOpen(true)
          }}
          aria-label={t('operate.header.spot.aria')}
          title={t('operate.header.spot.title')}
        >
          📢
        </button>
  )
  const rxMeterEl = (
        <label className="ph-rxmeter" title={t('phone.rxMeter.label')}>
          <LiveLevelMeter active={active} label={t('phone.rxMeter.label')} variant="compact" />
        </label>
  )
  const stateCell = (
        <span className="ch-statecell">
          {micOffForDax && (
            <span className="ph-mode-mismatch ch-stateword" title={t('phone.micDax.title')}>
              {t('phone.micDax.label')}
            </span>
          )}
          {modeMismatch && (
            <span
              className="ph-mode-mismatch ch-stateword"
              title={t('phone.rigMismatch.title', {
                rigMode: modeMismatch,
                mode: commandedMode,
              })}
            >
              {t('phone.rigMismatch.chip', { mode: modeMismatch })}
            </span>
          )}
          {!catOk && (
            <span
              className="ph-nocat ch-stateword"
              title={(snap.radio.catDetail && catDetailText(localizeRefusal(snap.radio.catDetail))) || t('phone.noCat.title')}
            >
              {t('phone.noCat.label')}
            </span>
          )}
        </span>
  )

  // RF POWER's slider, one spec: the header's in the cockpit, the Levels pane's in the frame.
  const powerSpec: CockpitHeaderPower = {
    value: power,
    unit: '%',
    onChange: changePower,
    wheelStep: 1,
    label: t('phone.header.power.label'),
    title: t('phone.header.power.title'),
    onPointerDown: () => {
      dragging.current = true
    },
    onPointerUp: () => {
      dragging.current = false
    },
  }

  // THE HEADER, the cockpit's own. The frame draws no header: its parts are panes of the board's head (below).
  const headerEl = framed ? null : (
      <CockpitHeader
        snap={snap}
        onSnap={onSnap}
        modeIndicator={modePickEl}
        bandControl={<BandPicker snap={snap} mode="phone" onSnap={onSnap} onOpenSatellite={onOpenSatellite} channels={menuChannels} />}
        onCommitDial={commitDial}
        actions={
          host && panels ? (
            <PanelsMenu
              items={withKeyerItem(host.menuItems)}
              onToggle={(id, show) => {
                if (id === KEYER_FOLD_ITEM) setKeyerOpen(show)
                else withFreedvMode(panels).setPanelState(id as PhonePanelId, show ? 'docked' : 'removed')
              }}
              onUndo={panels.undo}
              canUndo={panels.canUndo}
              // Undo acts on the panel record, which does not hold the keyer: it cannot fold it. Reset opens it
              // (it can only ever MOUNT the keyer, as it always could), with the panes back at their stock.
              onReset={() => {
                panels.reset()
                if (freedvByMode) setFreedvClosed(false)
                setKeyerOpen(true)
              }}
              // ⊞ Arrange (layout L3): where each region pane stands. Undo and Reset above cover it.
              lead={
                panels.movePane ? (
                  <ArrangePanes
                    spec={PHONE_PANELS.arrange!}
                    layout={panels.layout}
                    shown={paneShown}
                    labels={labels}
                    sideRoom={sideRoom}
                    onMove={(id, move) => panels.movePane!(id, move, paneShown, sideRoom)}
                    onDrop={dropPane}
                    // "+ Add a box" only where the window lends them (never the hosted Remote page).
                    onAddBox={boxes && panels.addBox ? (area) => panels.addBox?.(area, undefined, boxes.rail?.shows) : undefined}
                    boxesFull={BOX_IDS.every((b) => shown(b))}
                  />
                ) : undefined
              }
            />
          ) : undefined
        }
        wheelTune
        digitTune
        wheelStepHz={tuneStep}
        wheelSensitivity={wheelSensitivity}
        frequencyExtras={
          <TuningStrip
            snap={snap}
            onSnap={onSnap}
            step={tuneStep}
            onStep={setTuneStep}
            sensitivity={wheelSensitivity}
            showReadout={false}
          />
        }
        power={powerSpec}
      >
        {!chrome.fold && splitEl}
        {!chrome.fold && memoryEl}
        {!chrome.fold && rotorEl}
        {/* The Spot button, as Operate's header has had it (OperateCockpit 📢): one click opens
            the reviewable cluster-spot popup (SpotDialog), seeded with the call being logged —
            empty when none is typed, exactly as Operate seeds from its worked/selected call.
            The popup's Send posts publicly from the station's own cluster login, so the review
            step stays. Shares Operate's catalog keys: the text is mode-neutral ("Spot a callsign
            on the DX cluster"). The dialog itself is already mounted at the shell foot. */}
        {spotBtn}
        {!chrome.fold && recEl}
        {/* THE OCCASIONAL CONTROLS — split, memories, the rotator and REC: inline at xl and below md,
            behind the header's ⋯ at md and lg (components/HeaderOverflow, features/compactChrome),
            so the header is one row on a 1080p window. None of them keys or stops a transmission;
            PTT and Lock are in the dock, Stop TX and Tune in the TX strip. */}
        {chrome.fold && (
          <HeaderOverflow
            label={t('cockpit.header.more.label')}
            title={t('cockpit.header.more.title')}
            badges={
              <>
                {/* Both plates are always drawn, each hidden while it has nothing to say: the ⋯ button is
                    one width in every state. A plate that came and went with a recording widened the
                    button, and where the header's last group stood within that width of its line's end
                    the group took a second line and moved the cockpit, Stop TX with it. */}
                <span className={`ch-overflow-badge${snap.radio.splitTxMhz != null ? '' : ' ch-overflow-badge-off'}`}>{SPLIT}</span>
                <span className={`ch-overflow-badge${recording ? '' : ' ch-overflow-badge-off'}`}>● {REC}</span>
              </>
            }
          >
            {splitEl}
            {memoryEl}
            {rotorEl}
            {recEl}
          </HeaderOverflow>
        )}
        {/* No visible 'RX': the meter is a role="meter" already named "RX audio level", and
            the label element keeps the same string as its tooltip. */}
        {rxMeterEl}
        {/* THE STATE WORDS: the mic held off for DAX, the rig on a mode it was not told, and no rig
            control. They come and go with the radio, and this header stands above Stop TX: as
            items of the row with their own width, each one that appeared on a full line re-wrapped
            the header and moved Stop TX 32 px (1920x1080, measured). In `.ch-statecell` they take
            only the room left on the row's last line and shorten to an ellipsis, with the whole
            words on hover; the cell is always drawn and adds nothing to the row's line breaking
            (cockpit-panes.css). Last, before power and the CAT pill, which says CAT ✗ in full. */}
        {stateCell}
      </CockpitHeader>
  )

  // ── THE FRAME'S HEAD PANES ──────────────────────────────────────────────────────────────────────────────────────
  // In the frame the header's parts are panes of the board's head, so the board can stand them as the Console (two
  // side columns round the meters, the dials and the scope) or as the Strip (one row across the top). Each is the
  // header's own element or the chain panes' own groups, on the same handlers: nothing here is a second control.
  // None keys or stops anything: PTT, Lock and the voice keyer are the dock's, Tune, Stop TX, VOX and Split the strip's.
  const onAir = isOnAir(snap.radio)
  // Built only for the frame: the cockpit draws none of them.
  const bandGridPane = framed && (
    <CockpitPaneFrame title={t('radioWidgets.bands.title')} paneId="bandGrid" fit="content">
      <RadioBandGrid mode="phone" snap={snap} onSnap={onSnap} arrangement={arrangement} />
    </CockpitPaneFrame>
  )
  const modeGridPane = framed && (
    <CockpitPaneFrame title={t('radio.pane.mode.title')} paneId="modeGrid" fit="content">
      <RadioArranged arrangement={arrangement}>{modePickEl}</RadioArranged>
    </CockpitPaneFrame>
  )
  // VFO A: the dial the header draws, the band menu first (band, then mode, at the head's top left on a window
  // with no band grid), and the band-plan bar under the digits, the band's spotted stations marked on it. The state words keep their zero-wide cell.
  const vfoAPane = framed && (
    <RadioVfo
      name={VFO_A}
      tags={
        <>
          <span className={`radio-vfo-state${onAir ? ' tx' : ''}`}>{onAir ? TX : RX}</span>
          <BandPicker snap={snap} mode="phone" onSnap={onSnap} onOpenSatellite={onOpenSatellite} channels={menuChannels} />
          <span className="radio-vfo-tag">{freedvOn ? RADEV2 : observedMode}</span>
          {stateCell}
        </>
      }
    >
      <CockpitDial radio={snap.radio} onSnap={onSnap} onCommitDial={commitDial} wheelTune digitTune wheelStepHz={tuneStep} wheelSensitivity={wheelSensitivity} well={false} />
      <VfoBandActivity
        radio={snap.radio}
        markers={hasBandPane}
        spots={spots ?? []}
        tciSpots={tciSpots}
        onTciSpot={onTciSpot}
        fieldDay={fieldDay}
        needByCall={needByCall}
        typeByCall={typeByCall}
        onWorkSpot={onWorkSpot}
        onPopOut={() => void openPanelWindow('bandmapPhone')}
        // Wheel tuning over the band display: the same step, sensitivity and gate as the scope.
        tuneEnabled={wheelTuneOpen(snap.radio)}
        stepHz={tuneStep}
        wheelSensitivity={wheelSensitivity}
        onSnap={onSnap}
      />
    </RadioVfo>
  )
  // VFO B: where the rig transmits in split, or the radio's own VFO B with split off (VfoBPanel).
  const vfoBPane = framed && (
    <VfoBPanel radio={snap.radio} splitMode={observedMode} splitTitle={t('phone.txContract.split.title')} onSnap={onSnap} wheelSensitivity={wheelSensitivity}>
      <VfoBandActivity radio={snap.radio} sub markers={hasBandPane} spots={spots ?? []} tciSpots={tciSpots} onTciSpot={onTciSpot} fieldDay={fieldDay} needByCall={needByCall} typeByCall={typeByCall} onWorkSpot={onWorkSpot} />
    </VfoBPanel>
  )
  // THE TUNING ROW: the header's tuning strip (the nudges, the step, A/B, RIT, XIT), then its occasional controls
  // (the amplifier, the memories, Spot, Rec), one group that follows the strip. RF power stands with the levels;
  // here only where the operator has hidden that pane, so it is never without a home. No receive meter of its own:
  // the window's top bar shows the receive level, named, on this screen too, and an unnamed bar beside the
  // amplifier's Operate chip read as the amplifier's state.
  const tuningPane = framed && (
    <div className="radio-tune panel">
      <TuningStrip snap={snap} onSnap={onSnap} step={tuneStep} onStep={setTuneStep} sensitivity={wheelSensitivity} showReadout={false} />
      <div className="radio-tune-end">
        {!hasTransmitterPane && <CockpitPower power={powerSpec} />}
        <AmpStrip amp={snap.radio.amp ?? null} radioTransmitting={onAir} caption />
        {memoryEl}
        <FrameNarrow>{rotorEl}</FrameNarrow>
        {spotBtn}
        {recEl}
      </div>
    </div>
  )
  // FILTER AND DSP: the receive chain's passband and DSP groups under the filter's shape. The Receiver tick's (its
  // ✕ is the one here); the chain's front end and audio groups stand in Levels.
  const filterDspPane = framed ? (
    <CockpitPaneFrame
      title={t('radio.pane.filterDsp.title')}
      paneId="filterDsp"
      actions={<PaneCloseButton title={t('phone.pane.receiver.title')} {...closeProps('receiver')} />}
    >
      <div className="radio-col">
        <FilterShape
          mode={snap.radio.rigMode ?? snap.radio.sideband}
          widthHz={filterHz}
          shiftHz={snap.radio.ifShiftHz ?? null}
          notchHz={snap.radio.manualNotch ? (snap.radio.notchFreqHz ?? null) : null}
        />
        <div className="ph-chain" role="group" aria-label={t('phone.chain.receiver.aria')}>
          <MainReceiverPlate radio={snap.radio} catOk={catOk} />
          {noCatBanner('rx')}
          {rxBw}
          {rxDsp}
          {absentLine('rx')}
        </div>
        {subReceiver}
      </div>
    </CockpitPaneFrame>
  ) : null
  // LEVELS: every continuous level in one column, the receiver's and the transmitter's each under its own word, so
  // a transmit level is never beside a receive level with nothing saying which is which. Each group is its chain
  // pane's (the Receiver tick, the Transmitter tick and its ✕).
  const levelsPane =
    framed ? (
      <CockpitPaneFrame title={t('radio.pane.levels.title')} paneId="levels">
        <div className="radio-col">
          {hasReceiverPane && (
            <div className="ph-chain" role="group" aria-label={t('radio.levels.receive.aria')}>
              <span className="radio-col-cap">{t('radio.levels.receive')}</span>
              {rxAudio}
              {rxRf}
              {rxSteps}
            </div>
          )}
          {hasTransmitterPane && (
            <div className="ph-chain" role="group" aria-label={t('phone.chain.transmitter.aria')}>
              <span className="radio-col-cap">
                {t('radio.levels.transmit')}
                <PaneCloseButton title={t('phone.pane.transmitter.title')} {...closeProps('transmitter')} />
              </span>
              {noCatBanner('tx')}
              <div className="ph-chain-item" data-chain="RFPOWER">
                <CockpitPower power={powerSpec} />
              </div>
              {txMic}
              {txComp}
              {txMon}
              {absentLine('tx')}
            </div>
          )}
        </div>
      </CockpitPaneFrame>
    ) : null
  // CONTACT: the log form's own station card, drawn here (LogEntry `recallHost`), with one line while no call is
  // in the form.
  const contactPane = framed && (
    <CockpitPaneFrame title={t('radio.pane.contact.title')} paneId="contact">
      <div className="radio-contact" ref={setContactHost} />
      <p className="radio-contact-empty">{t('radio.contact.empty')}</p>
    </CockpitPaneFrame>
  )

  // THE SCOPE'S SPAN CONTROLS, one element: over the picture in the cockpit, in the scope's title row in the frame.
  const scopeSpanEl = yaesuScope ? (
            // The FT-710 sweeps its own span and owns where the sweep sits, so these command the RADIO
            // and the app draws what comes back. Two compact <select>s rather than thirteen chips: the
            // rig has ten span rungs and three positions, and a chip row that long crowds the scope it
            // is supposed to serve.
            <div className="ph-span" role="group" aria-label={t('phone.scope.yaesu.aria')}>
              <select
                className="theme-chip"
                aria-label={t('phone.scope.yaesu.span.aria')}
                title={t('phone.scope.yaesu.span.title')}
                value={yaesuSpanLabel}
                onChange={(e) => {
                  const sp = YAESU_SPANS.find((x) => x.label === e.target.value)
                  if (sp) void setScopeSpan(sp.halfHz).then((s) => onSnap?.(s)).catch((e) => pushToast(String(e), 'error'))
                }}
              >
                {YAESU_SPANS.map((sp) => (
                  <option key={sp.label} value={sp.label}>
                    {sp.label}Hz
                  </option>
                ))}
              </select>
              <select
                className="theme-chip"
                aria-label={t('phone.scope.yaesu.pos.aria')}
                title={t('phone.scope.yaesu.pos.title')}
                value={yaesuPosition}
                onChange={(e) => {
                  const pos = e.target.value as 'center' | 'cursor' | 'fix'
                  void setYaesuScopeMode(pos).then((s) => onSnap?.(s)).catch((e) => pushToast(String(e), 'error'))
                }}
              >
                <option value="center">{t('phone.scope.yaesu.pos.center')}</option>
                <option value="cursor">{t('phone.scope.yaesu.pos.cursor')}</option>
                <option value="fix">{t('phone.scope.yaesu.pos.fix')}</option>
              </select>
            </div>
          ) : nativeRf ? (

            // Native RF panadapter: RF-width zoom around the dial (not audio-passband slices).
            <div className="ph-span" role="group" aria-label={t('phone.rfZoom.aria')}>
              {rfOffered.map((sp) => (
                <button
                  key={sp.id}
                  type="button"
                  className={`theme-chip${rfSpan.id === sp.id ? ' active' : ''}`}
                  aria-pressed={rfSpan.id === sp.id}
                  title={sp.title()}
                  onClick={() => setRfSpan(sp)}
                >
                  {sp.label()}
                </button>
              ))}
              {/* Said, not pretended: the source sweeps less than the band (an IC-9700's ±500 kHz on
                  2 m, a 48 kHz TCI stream), so what is drawn is the part it covers. */}
              {bandFit && onlyPart(scopeFeed, bandFit) && (
                <span className="ph-scope-sub" role="status" title={t('phone.rfZoom.band.partial')}>
                  {t('phone.rfZoom.band.partial')}
                </span>
              )}
              {slowScope && (
                <span className="ph-scope-sub" role="status" title={t('scope.slow.hint')}>
                  {t('scope.slow.hint')}
                </span>
              )}
            </div>
          ) : (
            <div className="ph-span" role="group" aria-label={t('phone.scope.span.aria')}>
              {SPANS.map((sp) => (
                <button
                  key={sp.id}
                  type="button"
                  className={`theme-chip${span.id === sp.id ? ' active' : ''}`}
                  aria-pressed={span.id === sp.id}
                  title={sp.title()}
                  onClick={() => {
                    setSpan(sp)
                    surfaceSet(PHONE_SCOPE_SPAN_KEY, sp.id)
                  }}
                >
                  {sp.label()}
                </button>
              ))}
              {filterLimits && (
                <span className="ph-scope-sub" role="status">
                  {t('phone.scope.filterLimit', { hz: filterHz })}
                </span>
              )}
              {scopeCure && (
                <span className="ph-scope-sub">
                  {scopeCure === 'native-off' ? (
                    <T k="phone.scope.nativeHint.civOff" tags={{ link: settingsLink('rig-advanced') }} />
                  ) : (
                    <T k="phone.scope.nativeHint.baud" tags={{ link: settingsLink('rig-control') }} />
                  )}
                </span>
              )}
            </div>
          )

  // THE SCOPE, one element for both forms: the shell child below, or the head's scope widget in the frame (where its
  // cell, not a splitter, gives it its height: `.radio-scope-cell`).
  // `inFrame && scopeCompact` (the placement's form): the picture only, its head row (the title, the span controls,
  // the scope's own toolbar, the view chips, the palette and the ✕) behind the ⚙ at its corner (components/FrameSheet
  // `PanelTools`); every control is the same.
  // ONE ROW OVER THE RADIO'S SCOPE on a laptop-wide window (md, under 1600 px): its nine span buttons and the full
  // toolbar took two, from a picture 70 px high. The set-once controls stand behind the scope's ⚙ there (PhoneScope
  // `oneRow`). The audio view, whose span buttons are few, is one row with everything in it at every width.
  const scopeOneRow = laptopWide && nativeRf && !scopeCompact
  const scopeSectionEl = (inFrame: boolean) => (
      <section className={`ph-scope-panel${inFrame ? ' radio-scope-cell' : ''}`} ref={scopePanelRef} data-form={inFrame && scopeCompact ? 'compact' : undefined}>
        <PanelTools compact={inFrame && scopeCompact} label={t('simple.tools.aria')} title={t('simple.tools.title')}>
        <div className="ph-scope-head" data-one-row={inFrame && scopeOneRow ? '' : undefined}>
          {(() => {
            // Honest per feed: soundcard FFT = the demodulated RX audio; a native
            // panadapter = the real RF spectrum, so name it a panadapter and show its span.
            const rf = nativeRf ? scopeFeed : null
            // The fed span is a MEASUREMENT and is assembled here; only the audio view's
            // word is a catalog entry.
            const scopeSub = rf
              ? `· ${(rf.loHz / 1e6).toFixed(4)}–${(rf.hiHz / 1e6).toFixed(4)} MHz`
              : `· ${t('phone.scope.audio.sub')}`
            return (
              <span
                className="ph-scope-title"
                // The range too: the row cuts it first where it is short of room.
                title={rf ? `${t('phone.scope.nativeRf.title')}\n${scopeSub.slice(2)}` : t('phone.scope.audio.title')}
              >
                {rf ? t('phone.scope.nativeRf.label') : t('phone.scope.audio.label')}{' '}
                <span className="ph-scope-sub">{scopeSub}</span>
              </span>
            )
          })()}
          {/* THE VIEW CHIP: the radio's scope or the audio view, on a radio whose own scope has been
              seen here. A display choice; it sends the radio nothing. */}
          {/* In the frame, from 1100 px, the span controls and the scope's own toolbar stand in this row (one row of
              chrome over the picture, not three): the toolbar is the scope's, drawn here through its own host. Below
              it the row has no room for them, and they stand over the picture as in the cockpit. */}
          {inFrame && chrome.wide && scopeSpanEl}
          {inFrame && chrome.wide && <div className="radio-scope-tools" ref={setScopeTools} />}
          {rigScope && <ScopeViewChips views={PHONE_SCOPE_VIEWS} value={scopeView} onChange={setScopeView} />}
          {/* No 'Colors' label: PalettePicker is a <select> that already carries
              aria-label="Waterfall color palette (applies to all modes)" and the matching
              tooltip, so the word was the third statement of the same thing on one row. */}
          <PalettePicker />
          {/* THE STRIP'S OWN ✕ (⊞ `scope`), last in the head — the title carries
              `margin-right: auto`, so this row's tail is its right edge, where every other
              pane in the app keeps its close button. Nothing on this strip stops a
              transmission (THE STOP LINE), so its hide ends nothing and it warns of nothing. */}
          <PaneCloseButton title={phonePanelLabels().scope} {...closeProps('scope')} />
        </div>
        </PanelTools>
        <div className="ph-scope-wrap" ref={scopeRef} title={t('phone.scope.tuneHint')}>
          {!(inFrame && chrome.wide) && scopeSpanEl}
          <PhoneScope
            // The Audio view reads the audio only and the RF view the radio's scope only, so neither
            // gives way to the other; the feed is fixed for a scope's life, so the key remounts it
            // when the view changes.
            key={singleFeed}
            feed={singleFeed}
            toolbarHost={inFrame && chrome.wide ? scopeTools : undefined}
            oneRow={inFrame && scopeOneRow}
            hideSmeter
            wheelSliders
            active={active}
            transmitting={snap.radio.transmitting}
            theme={theme}
            liveSmeter
            viewLoHz={yaesuRf ? -1e9 : nativeRf ? rfSpan.lo : 0}
            viewHiHz={yaesuRf ? 1e9 : nativeRf ? rfSpan.hi : phoneAudioWidth}
            carrierCentered={!nativeRf}
            sideband={commandedMode}
            dialHz={snap.radio.dialMhz > 0 ? Math.round(snap.radio.dialMhz * 1e6) : null}
            onFeed={noteFeed}
            rfViewHz={nativeRf && !yaesuRf ? bandFit : null}
            onSweep={(source, loHz, hiHz) => setScopeSweep({ loHz, hiHz, radio: snap.activeRadioId, source })}
            onSweepRate={audioOnlyView ? undefined : setSweepRate}
            onTune={onScopeTune}
            filterWidthHz={filterHz ?? 2400}
            passbandHz={filterHz}
            onPassband={passbandEditable ? onScopePassband : undefined}
            notchHz={snap.radio.manualNotch === true ? (snap.radio.notchFreqHz ?? null) : null}
            freedv={freedvMark}
            subReceiver={subScopeMarker(snap.radio, catOk)}
            interactive={catOk && !snap.radio.txBusyReason && !snap.radio.transmitting && snap.radio.dialMhz > 0}
            spots={scopeTags}
            // A tag's click is Band Activity's own: QSY to the spot and prefill the log.
            onSpot={onWorkSpot}
            privilegeMode={snap.radio.operatingMode}
          />
        </div>
      </section>
  )

  // ENTER SENDS MESSAGE's plate (the switch, Run or S&P, what the next Enter does), while a contest runs.
  const esmPlate = esmSetting && fieldDay && (
    <EsmPlate
      on={esmSetting.on}
      onSwitch={esmSetting.onSwitch}
      mode={esm.host.state.mode}
      onToggle={esm.toggle}
      preview={esm.preview}
    />
  )

  // HOW THIS OVER STOPS, said on the keyed button. With Lock on a release does nothing and a second press
  // unkeys, so "release to stop" there named the one thing that does not stop it. Display only.
  const onAirLabel = lock ? 'ON AIR — press again to stop' : 'ON AIR — release to stop'
  // The same for an over the station ended: with Lock on a release does nothing, the next press unkeys.
  const overEndedLabel = lock ? 'Over ended — press PTT to unkey' : 'Over ended — release PTT'
  // RADEV2 has no way to the voice but this computer's microphone.
  const yourMic = freedvOn ? 'You talk on the computer microphone.' : "You talk on the rig's mic."

  // THE PTT ROW, one element for both forms: the dock's keep row, in the cockpit and in the frame.
  const pttRow = (
      <div className={`ph-ptt-row cockpit-txdock-keep${framed ? ' radio-dock-keys' : ''}`}>
        {/* Not in the board frame's dock: its keys cell is PTT's and Lock's, and the exchange there either pushed Lock
            out of the cell or narrowed the voice keyer until CQ and 73 were cut. The keyer's contest hint says the
            exchange in the frame (operator, 2026-11-28). */}
        {fdExchange && !framed && (
          <span
            className="ph-fd-give"
            title="Field Day exchange — read this to the station you're working (your class + section)."
          >
            <span className="ph-fd-give-lbl">Give</span>
            <span className="ph-fd-give-exch mono">{fdExchange}</span>
          </span>
        )}
        {/* THE BUTTON ANSWERS THREE STATES, NOT TWO (#81). The engine drops a key on either of
            `tx_enabled` / `tx_allowed` and they are different facts with different remedies:
            the lock is a licence question (change band or licence class), TX-off is a switch
            the operator himself, the watchdog or a UDP HaltTx put down. One label covering both
            is what made #81 unreportable — "PUSH TO TALK" over a rig that could not be keyed,
            with the operator left to guess between his cable and his software. */}
        <button
          type="button"
          className={`ph-ptt${keyed && !ended ? ' keyed' : ''}${
            snap.radio.txAllowed && (!snap.radio.txEnabled || ended) ? ' txoff' : ''
          }`}
          aria-pressed={lock ? keyed && !ended : undefined}
          // Armed reads differently and is still named what the keyed button always was.
          aria-label={pttArmed ? onAirLabel : undefined}
          onPointerDown={onPttDown}
          onPointerUp={onPttUp}
          onPointerLeave={onPttUp}
          // Keyboard: in Lock (hands-free) mode a focused Enter/Space toggles TX.
          // preventDefault suppresses the synthetic click so it can't double-fire
          // against the pointer handlers on a real mouse click. In hold mode the
          // window-level Space handler owns push-to-talk (a keypress can't hold).
          // A held key's repeats are the same press, so they toggle nothing.
          onKeyDown={(e) => {
            if (lock && (e.key === 'Enter' || e.key === ' ')) {
              e.preventDefault()
              if (!e.repeat) key(!keyed)
            }
          }}
          disabled={!snap.radio.txAllowed}
          // The last clause was a `.ph-ptt-hint` span below this row until 2026-08-04.
          // `flex-basis: 100%` made it a whole line of the PINNED dock, so it cost its ~19px
          // at every window size and no scroller could take it back — and its first half
          // ("Hold the button or the Space bar") repeated this very tooltip. The row went;
          // the sentence did not, because "you talk on the rig's mic" is what stops an
          // operator keying up believing Nexus carries his audio. Pinned in
          // PhoneCockpit.structure.test.tsx.
          title={
            !snap.radio.txAllowed
              ? snap.radio.txRefusal ??
                txOtherDialWords(snap.radio) ??
                (snap.radio.phoneModeRefused
                  ? 'TX locked — 60 m allows only USB phone (pick USB or AUTO)'
                  : 'TX locked — outside your license privileges (pick a band, or change your license in Settings)')
              : !snap.radio.txEnabled
                ? "Transmit is switched OFF, so keying is discarded — Stop TX, the TX watchdog or a logger's Halt Tx turns it off. Click to enable transmit, then hold to talk. " + yourMic
                : "Hold to talk (or Space). Toggle 'Lock' for hands-free (then Enter keys/unkeys). " + yourMic
          }
        >
          {!snap.radio.txAllowed
            ? '🔒 TX LOCKED'
            : !snap.radio.txEnabled
              ? '■ TX OFF — CLICK TO ENABLE'
              : keyed
                ? ended
                  ? overEndedLabel
                  : pttArmed
                    ? 'Armed — talk to transmit'
                    : onAirLabel
                : 'PUSH TO TALK'}
        </button>
        <label className="ph-lock" title="Hands-free: click PTT once to key, again to unkey">
          <input type="checkbox" checked={lock} onChange={(e) => setLock(e.target.checked)} />
          <span>Lock</span>
        </label>
        {/* THE ONE-ROW DOCK (md and up): the transmit contract rides here, AFTER PTT and Lock, with a
            zero basis (`.dock-status-inrow`), so it takes only the room left and can never wrap the
            row or move PTT under a held pointer when the busy cell arrives on key-down. */}
        {chrome.wide && !framed && txContract}
        {/* "STILL TALKING?" for a Lock from afar, after PTT and Lock so it never moves them under a
            pointer. Unanswered, the Lock ends at its cap. */}
        {driving && lock && keyed && !pressEnded && stillAsk !== null && (
          <span className="ph-still-talking" role="alert">
            <span>{t('phone.lock.stillTalking', { seconds: Math.ceil(stillAsk / 1000) })}</span>
            <button type="button" onClick={keepTalking}>
              {t('phone.lock.keepTalking')}
            </button>
          </span>
        )}
        {/* ENTER SENDS MESSAGE's switch and plate, while a contest runs: AFTER PTT and Lock, and
            taking only the room left, so nothing it says can move PTT under a held pointer. In the
            board frame's one-row dock this cell is PTT's and Lock's alone and the plate stands in the
            log's cell instead (below; radioScreen.css shows one of the two by the dock's form). */}
        {esmPlate}
      </div>
  )

  // ── THE PHONE SCREEN IN ITS BOARD FRAME ─────────────────────────────────────────────────────────────────────────
  // The head (the radio's controls, the readouts, the scope) and the panes are the board's widgets; the strip and the
  // dock are this cockpit's own, on the same handlers as the cockpit below. Each frame pane is the element built above
  // for the pane region (radioFrame): the same JSX and the same handlers, placed by the board instead of the region.
  // In the frame VOX and Split stand in the strip, and the voice keyer and the log form in the dock, because each of
  // them keys the rig or decides where it transmits (the log form's Enter sends a message while a contest runs).
  // THE ONE-LINE RADIO HEAD (the `radioHeadLine` panel; built only while the board on screen holds it): the band menu,
  // the mode as one menu of the mode buttons' own choices on their own handler (`pickMode`, with their disabled
  // rules), VFO A's own dial with its handlers, the S meter as one bar, and ⋯ Radio. Its drawer holds the head panes
  // the board does not hold, each this cockpit's own element for that pane, so none is ever drawn twice. Nothing here
  // keys or stops anything: PTT, Lock and the voice keyer are the dock's.
  const inDrawer = (id: string, pane: ReactNode): readonly [string, ReactNode] => [id, storedBoard != null && boardHas(storedBoard, id) ? null : pane]
  const radioHeadPane = headLineOn && (
    <RadioHeadLine
      band={<BandPicker snap={snap} mode="phone" onSnap={onSnap} onOpenSatellite={onOpenSatellite} channels={menuChannels} />}
      mode={
        <select
          className="theme-chip radio-head-modepick"
          aria-label={t('phone.mode.aria')}
          value={freedvOn ? RADEV2 : (modeOverride ?? HEAD_MODE_AUTO)}
          disabled={!catOk}
          onChange={(e) => (e.target.value === RADEV2 ? askFreedv((a) => a.select(true)) : pickMode(e.target.value === HEAD_MODE_AUTO ? null : (e.target.value as (typeof HEAD_MODES)[number])))}
        >
          <option value={HEAD_MODE_AUTO} title={t('phone.mode.auto.title', { sideband: sidebandAuto })}>
            {autoPlate(sidebandAuto)}
          </option>
          {HEAD_MODES.map((m) => (
            <option key={m} value={m} disabled={snap.radio.phoneUsbOnly === true && m !== 'USB'} title={snap.radio.phoneUsbOnly === true && m !== 'USB' ? t('phone.mode.usbOnly') : t('phone.mode.force.title', { mode: m })}>
              {m}
            </option>
          ))}
          {freedvNative && (
            <option value={RADEV2} disabled={freedvNative.helper === 'absent'} title={freedvNative.helper === 'absent' ? t('phone.freedvNative.absent') : t('phone.freedvNative.mode.title')}>
              {RADEV2}
            </option>
          )}
        </select>
      }
      dial={<CockpitDial radio={snap.radio} onSnap={onSnap} onCommitDial={commitDial} wheelTune digitTune wheelStepHz={tuneStep} wheelSensitivity={wheelSensitivity} />}
      meter={<SMeterRow radio={snap.radio} />}
      drawer={[inDrawer('tuning', tuningPane), inDrawer('bandGrid', bandGridPane), inDrawer('modeGrid', modeGridPane), inDrawer('vfoB', vfoBPane), inDrawer('filterDsp', filterDspPane), inDrawer('levels', levelsPane)]}
    />
  )
  const framePanes: RadioFramePanes = {
    // Only while the board holds it: on every other board the keys of this record are what they always were.
    ...(headLineOn ? { radioHeadLine: radioHeadPane } : {}),
    bandGrid: bandGridPane,
    modeGrid: modeGridPane,
    vfoA: vfoAPane,
    vfoB: vfoBPane,
    tuning: tuningPane,
    filterDsp: filterDspPane,
    levels: levelsPane,
    contact: contactPane,
    radioScope: scopeSectionEl(true),
    // Band activity is no pane of the frame: its stations stand on the two VFOs' band displays (VfoBandActivity),
    // under the same ⊞ Panels tick, which stays this window's record.
    spots: spotsPane,
    needed: neededPane,
    rigscope: civScope || flexScope ? rigscopePane : null,
    freedv: freedvPaneEl,
    lastContacts: host != null ? recentPane : null,
    stats: statsPane,
    txMetersPane: paneEls.txMetersPane ?? null,
    // The boxes on screen, then the dashboard rail's boxes on a window too small for the rail: the same elements the
    // pane region draws (each box's picker, ✕ and body unchanged).
    cockpitBoxes: (() => {
      const els = [...BOX_IDS.filter((b) => paneEls[b] != null).map((b) => <Fragment key={b}>{paneEls[b]}</Fragment>), ...foldedRailBoxes(boxes, boxSel, (e) => onScreen.has(e), false)]
      return els.length > 0 ? <div className="radio-frame-boxes">{els}</div> : null
    })(),
  }
  const [headFill] = useHeadFill(PHONE_HEAD_FILL_KEY)
  // WHAT IS ON THE BOARD: the factory board, less the panes the cockpit cannot build now and the ones the operator
  // ticked off in ⊞ Panels (`PHONE_FRAME_TICKS`). The ticks are read HERE and nowhere in what the cockpit hands over.
  const hiddenReadouts = readouts.hidden
  // The factory board as this window shows it: its arrangement, less the panes the cockpit cannot build now, the ones
  // `tick` says are off and the readouts hidden. (The head's factory height is taller once a radio scope is seen; a
  // height the operator dragged is the window's record and wins either way.)
  const factoryBoardOf = (tick: (id: PhonePanelId) => boolean, hidden: readonly string[]) => {
    const on = new Set<string>((Object.keys(framePanes) as (keyof RadioFramePanes)[]).filter((id) => framePanes[id] != null && (PHONE_FRAME_TICKS[id]?.some(tick) ?? true)))
    return withHeadFill(radioBoardShown(freedvByMode ? phoneBoardFreedv(arrangement) : radioBoardArranged(PHONE_BOARD, arrangement), (w) => !hidden.includes(w) && (!isFramePane(w) || on.has(w))), headFill)
  }
  const shownKey = (Object.keys(framePanes) as (keyof RadioFramePanes)[]).filter((id) => framePanes[id] != null && (PHONE_FRAME_TICKS[id]?.some(shown) ?? true)).join(',')
  const ownBoard = radioBoard.own
  // The panes the cockpit can build now: one it cannot (a scope this radio has none of) is on the board and draws no
  // empty box, on a board of the operator's own as on the factory board.
  const builtKey = (Object.keys(framePanes) as (keyof RadioFramePanes)[]).filter((id) => framePanes[id] != null).join(',')
  const board = useMemo(
    // A board of the operator's own is drawn as it is stored: nothing in this window's record takes a pane off it.
    () => {
      // The Simple board is drawn as it is too, less a pane this radio cannot build, under its OWN head height: this
      // window's stored one was dragged for the stock board.
      if (fixedBoard) {
        const built = new Set(builtKey.split(','))
        return { ...radioBoardShown(fixedBoard, (w) => !isFramePane(w) || built.has(w)), name: t('layout.simple') }
      }
      if (!ownBoard) return factoryBoardOf(shown, hiddenReadouts)
      const built = new Set(builtKey.split(','))
      return withHeadFill(radioBoardShown(ownBoard, (w) => !isFramePane(w) || built.has(w)), headFill)
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [shownKey, headFill, arrangement, hiddenReadouts, ownBoard, fixedBoard, builtKey, freedvByMode],
  )
  // The first change to the factory board (`useRadioBoardInUse`): the factory board on screen with one entry flipped,
  // or null where that changes nothing on it (a pane this radio cannot build stays the record's tick).
  radioBoard.drawn.current = board
  radioBoard.factoryWith.current = (flip, on) => {
    const changed = factoryBoardOf(
      (id) => ('tick' in flip && id === flip.tick ? on : shown(id)),
      'readout' in flip ? (on ? hiddenReadouts.filter((h) => h !== flip.readout) : [...hiddenReadouts.filter((h) => h !== flip.readout), flip.readout]) : hiddenReadouts,
    )
    return JSON.stringify([changed.layouts, changed.head]) === JSON.stringify([board.layouts, board.head]) ? null : changed
  }
  // ⊞ PANELS ON THE FRAME: an entry that is a pane of the board, or a readout, goes to the board in use (the copy of
  // the factory board on its first change); any other entry is this window's record, as ever.
  const tickEntry = (id: string, show: boolean) => {
    const readout = readoutOf(id)
    if (readout) {
      if (!radioBoard.change({ readout }, show)) readouts.toggle(id, show)
    } else if (freedvByMode && id === 'freedv') setFreedvClosed(!show)
    else if (!radioBoard.change({ tick: id as PhonePanelId }, show)) panels?.setPanelState(id as PhonePanelId, show ? 'docked' : 'removed')
  }
  // In the shell's second row, which folds what it holds rather than take a second line: the strip, the dock and the
  // scope stand where they stood, on any board. (Below 1366 px wide the row may take that line.)
  const freedvHiddenLine = freedvHidden && (
    <span className="freedv-hidden-line" role="status">
      <span>{t('phone.freedvNative.hidden')}</span>
      <button type="button" className="np-chip" onClick={() => tickEntry('freedv', true)}>
        {t('phone.freedvNative.hidden.show')}
      </button>
    </span>
  )
  // Reset is the stock layout: the window's record and readouts back to stock and, from a board of the operator's own,
  // the factory board on screen again (the board itself is kept). Not on the air, as any switch of boards.
  const resetBoard = (): boolean => {
    // Reset may bring a head widget back (the scope, a readout): never on the air. From an own board it is a switch too.
    if (radioBoard.lock === 'air' || (ownBoard && radioBoard.lock)) {
      refuseLocked(radioBoard.lock)
      return false
    }
    // The Simple board is drawn as it is: nothing of this window's record is on it, so there is nothing to put back.
    if (fixedBoard) return false
    panels?.reset()
    readouts.reset()
    if (freedvByMode) setFreedvClosed(false)
    if (ownBoard) showBoard('phone', 'factory:phone')
    return true
  }
  // An arrangement is the factory board's: picking one from a board of the operator's own shows the factory board.
  const pickArrangement = (a: RadioArrangement) => {
    // An arrangement is another head (the Console's side columns, the Strip's one row): never on the air.
    if (radioBoard.lock === 'air') return refuseLocked('air')
    if (ownBoard || fixedBoard) {
      if (radioBoard.lock) return refuseLocked(radioBoard.lock)
      showBoard('phone', 'factory:phone')
    }
    setArrangement(a)
  }
  const boardControl = (
    <BoardControl
      place="phone"
      home="phone"
      factory={[
        { id: 'factory:phone', label: t('boards.factory.name') },
        // The Simple layout's board (features/layout): a default entry of the library, in both layouts.
        { id: PHONE_SIMPLE_BOARD.id, label: t('layout.simple'), title: t('layout.board.simple.phone.title'), fixed: true },
      ]}
      factorySegments={false}
      copyName={t('boards.name.blank')}
      // What Duplicate copies: the board as it is stored (a pane this radio cannot build is still on it).
      current={ownBoard ?? board}
      locked={radioBoard.lock}
      onUnlock={radioBoard.unlock}
    />
  )
  if (framed) {
    return (
      <RadioFrameProvider panes={framePanes} call={statsCall}>
        <BoardFrame
          frame="phone"
          // The arrangement is the window's: the Dashboard opening beside the frame narrows it and moves nothing.
          windowTier
          board={board}
          factory={ownBoard == null}
          catalog={WIDGET_CATALOG}
          renderWidget={(ctx) => renderRadioWidget(ctx, 'phone')}
          tabLabel={freedvOn ? radev2TabLabel : radioTabLabel}
          headDivider
          strip={renderTxStrip(
            <>
              {splitEl}
              {funcToggle(TX_FUNCS[1])}
            </>,
            // What goes out when the rig is keyed, and where the antenna points: readouts beside the controls
            // that decide them. The rotator's own controls turn the antenna; none keys or stops a transmission.
            // On a frame under 1100 px the contract heads the dock and the rotator stands in the tuning row.
            { readout: <FrameWide>{txContract}</FrameWide>, tail: <FrameWide>{rotorEl}</FrameWide> },
          )}
          dock={
            // THE DOCK, ONE ROW OF ONE HEIGHT (cockpit-panes.css `.radio-dock`): the keys on the left (PTT and Lock,
            // the keep row), the voice keyer beside them, the log line on the right. Its height is a number of the
            // sheet, never the radio's, the contact's or the keyer's fold, so the frame's fold is judged on it, the
            // strip parks above it and nothing in it moves PTT under a held pointer. The log's whole form opens
            // upward over the canvas (RadioDockLog), out of the dock's flow.
            <RadioDock>
              {/* Below md the meters are the dock's (the strip has no room): above the keep row, in a row of their own. */}
              <div className="radio-dock-meters">
                <FrameNarrow>{txContract}</FrameNarrow>
                {!chrome.wide && shown('txmeters') && <TxMeters radio={snap.radio} pinned controls={txMeterControls} />}
              </div>
                {pttRow}
              {/* The keyer and the log: the dock's cells in its row; on a narrow frame one box of one height that
                  scrolls (cockpit-panes.css `.radio-dock-body`). */}
              <div className="radio-dock-body">
                <VoiceKeyerFold open={hasKeyerPane} onToggle={panels ? () => setKeyerOpen(!hasKeyerPane) : undefined}>
                  <VoiceKeyer
                    txEnabled={snap.radio.txEnabled}
                    lockWords={txOtherDialWords(snap.radio)}
                    keyed={keyed}
                    voicePlaying={snap.radio.voicePlaying}
                    fdExchange={fdExchange}
                    flexDaxNote={flexDaxNote}
                    esm={{
                      lit: esmLitKeys(esm.preview),
                      report: setKeyerForEnter,
                      onStop: esm.noteStop,
                      onPlay: (slot) => esm.noteKey(`F${slot}`),
                    }}
                  />
                </VoiceKeyerFold>
                {/* ESM's plate in the log's cell, where the dock is one row: there the keys cell (PTT and Lock)
                    left it no room at all, so a contest operator could neither see that Enter plays a message
                    nor switch it off. Stacked or folded it stays in the keys row, which is parked in view. */}
                <RadioDockLog screen="phone" pinned={!!fieldDay} aside={esmPlate || undefined}>
                  {logPane}
                </RadioDockLog>
              </div>
            </RadioDock>
          }
        />
        <RadioBoardTools
          active={active}
          arrangement={pickedArrangement}
          arranged={ownBoard == null && fixedBoard == null}
          onArrangement={pickArrangement}
          control={boardControl}
          panels={
            host && panels ? (
              <>
              {freedvHiddenLine}
              <PanelsMenu
                // The Voice Keyer tick stays: it folds and unfolds the keyer in the dock, as the dock's own fold
                // button does (one state, the dock's own key, never the panel record), and carries the same note.
                // After the panes, the board's readouts (the needle, the bars, VFO B, the Contact pane): display only,
                // kept per window beside the arrangement; Reset brings them back with the panes.
                items={[...withKeyerItem(host.menuItems), ...radioBoard.readoutItems(readouts.items)]}
                onToggle={(id, show) => {
                  if (id === KEYER_FOLD_ITEM) setKeyerOpen(show)
                  else tickEntry(id, show)
                }}
                // Undo of Band activity's entry is refused on the air, as the entry is (`useRadioBoardInUse`).
                onUndo={() => radioBoard.undo(panels.undoFlips, panels.undo)}
                canUndo={panels.canUndo}
                // Undo acts on the panel record, which does not hold the keyer's fold: it cannot fold it. Reset
                // opens it (it can only ever MOUNT the keyer), with the panes and the readouts back.
                onReset={() => {
                  if (!resetBoard()) return
                  setKeyerOpen(true)
                }}
                stopRoot='main.board-frame[data-frame="phone"]'
              />
              </>
            ) : undefined
          }
        />
        <SpotDialog
          open={spotOpen}
          onClose={() => setSpotOpen(false)}
          initialCall={spotCall}
          freqMhz={snap.radio.dialMhz}
          defaultComment={freedvOn ? RADEV2 : observedMode}
        />
      </RadioFrameProvider>
    )
  }

  return (
    <main className="layout single phone-cockpit" ref={cockpitRef} data-pane-drag={dropPane ? '' : undefined}>
      {headerEl}

      {/* THE SCOPE STRIP, ⊞-hideable since 2026-08-16. The shell's four-child census is
          unchanged — header, scope, ONE pane region, TX dock — one of the four is simply
          conditional now, exactly as Operate's waterfall has been since 0.15.0. The gate is
          HERE, at the shell child, and not inside the section: a scope that rendered an empty
          `.ph-scope-panel` would keep its `flex: 0 1 25%` basis and its 8em floor and hand the
          operator back a bordered empty box instead of the height he asked to reclaim.
          `.cockpit-panes` is `flex: 1 1 0` (cockpit-panes.css) — the region IS the sink, so
          the freed height goes to the panes with no rule change.

          The Splitter goes with it. It drags `--ph-scope-h`, the strip's flex basis, so on its
          own it is a grab handle for something that is not there — and it is a shell child of
          its own, which would leave a stranded 8px seam between the header and the region.
          The var it wrote is untouched and still stored, so re-ticking restores the height he
          dragged to rather than the 25% default.

          Nothing on this strip stops a transmission (THE STOP LINE, features/panelState.ts):
          it is a display plus click-to-tune, and Stop TX / Tune are in the TX strip below it, PTT in
          the dock below, none of them reachable from the ⊞ menu. */}
      {shown('scope') && (
        <>
      {scopeSectionEl(false)}
      <PaneSeam
        axis="y"
        varName="--ph-scope-h"
        strip={scopePanelRef}
        storageKey="nexus.split.phone.scope"
        min={SCOPE_SPLIT_MIN}
        max={SCOPE_SPLIT_MAX}
        // 25 % of the shell, every cockpit's waterfall default (2026-10-26); a dragged height is kept.
        defaultPct={25}
        label={t('phone.scope.splitter.label')}
      />
        </>
      )}

      {/* THE TX STRIP (`txStrip` above), under the scope. */}
      {txStrip}

      {/* THE LEFT SIDE'S ROW AND THE STAGE (2026-10-03, cockpit-panes.css "THE LEFT SIDE"). The pane
          region ALWAYS renders inside these two wrappers, so the side showing or going (a window crossing
          about 1280 px, a pane moved in ⊞ Arrange) never moves the voice keyer or the log form to a new
          parent — React would remount both, stopping an over and losing a half-typed contact. Until the
          side shows both are `cockpit-flat`, with no box at all: the region is then the shell's flex item
          exactly as before. With the side shown the row lays it beside the stage. The scope, its divider
          and the TX strip stand ABOVE the row as shell children in both states (2026-10-26: "width and
          height to be consistent"), so the scope keeps the shell's full width and its parent never
          changes, and the side starts under the TX strip. The header above and the TX dock below never
          enter the row either, so PTT and the dock never move. */}
      <div className={sideShows ? 'cockpit-leftrow' : 'cockpit-flat'}>
      {sideShows && panels && (
        <LeftSide
          stored={panels.layout.cols?.leftSide}
          setCols={panels.setCols}
          label={t('pane.left.label')}
          widthLabel={t('pane.seam.leftWidth.label')}
          colRef={sideColRef}
        >
          {sideGroup.map(placedPane)}
          <PaneDropLayer drag={paneDrag} host={sideColRef} />
        </LeftSide>
      )}
      <div className={sideShows ? 'cockpit-stage' : 'cockpit-flat'}>

      {/* THE PANE REGION — one CockpitPaneFrame grid for every operator-content block.
          useRegionCols OWNS data-cols (measured from the region itself, stamped
          imperatively — never rendered here); the JSX renders exactly as many
          .cockpit-col groups as the tier: at 1 the two-column grouping simply stacks and
          the region is the scroller; at 2 it is band+keyer+aux | log; at 3 the aux
          strips take their own middle column. Columns are implicit-row grids, so a pane
          hidden from ⊞ Panels leaves no empty cell behind — and when the ⊞ menu empties
          the LEADING column outright (possible only since the keyer gained an entry), the
          column itself is not rendered and maxCols collapses to 1 with it, so a bounded
          tier never holds a track with nothing in it.

          The columns are KEYED, and the log + keyer keep the same key at every tier: a
          tier flip that moved a pane to a different column div would UNMOUNT it (React
          cannot carry a fiber across a parent change — keys on the pane don't help,
          only a stable parent does). For LogEntry that wiped every in-progress QSO
          field mid-flip; for VoiceKeyer it aborted an in-flight voice TX. So the keyer
          stays in the leading column at 3-col too — a deliberate deviation from
          design3 §2's "keyer in col 2" grouping, because fiber stability for a
          TX-capable pane outranks the grouping aesthetic (fix-round D1, 2026-07-31;
          guarded by PhoneCockpit.structure.test.tsx). Aux strips still change columns
          on a 2↔3 flip and do remount — they hold no local state (their sliders bind
          to cockpit state), so that residual is harmless and accepted.

          The Spots and Needed feeds (#345) close the leading column below tier 3. At tier 3
          Spots stays there and Needed closes the middle column (the placement note above the
          feeds says why). Spots is NOT that residual: the strips' slot stays in the leading
          column as a `null`, so it keeps its position among the children and React carries its
          fiber (and the board's scroll and focus) across the flip. Needed IS: it changes column,
          like the strips, and its filters are stored.

          THE COLUMN DIVIDERS (layout L2) ride the region after its columns, absolutely positioned
          over the gaps, and move only the boundaries: every pane keeps its column and its key, so
          nothing remounts. The widths they set are the tokens on the region's style, read by the
          two- and three-track templates only. Not in the Remote contact presentation, whose one
          track has no boundary to move. */}
      <div
        className="cockpit-panes"
        ref={panesRef}
        style={regionColsStyle(panels?.layout.cols)}
      >
        {groups.map((g) =>
          g.col === 'log' ? (
            <div className="cockpit-col" key="log" ref={logColRef}>
              {/* THE LOG FORM HEADS ITS COLUMN (2026-10-14): a pane placed in the log column — the Stats
                  pane, a box — stands under it, so nothing placed there can push the call field down. */}
              <Fragment key="log-form">{logPane}</Fragment>
              {g.ids.map(placedPane)}
            </div>
          ) : // Below three tracks the leading column is not rendered when it holds nothing.
          cols < 3 && g.ids.length === 0 && !(g.col === 'a' && leadFixed > 0) ? null : (
            <div
              className="cockpit-col"
              key={g.col === 'a' ? 'main' : 'aux'}
              ref={g.col === 'a' ? mainColRef : auxColRef}
            >
              {/* THE VOICE KEYER, A FIXED PART OF THE LEADING COLUMN: under Band Activity where that stands here,
                  else at the column's head. Always this column and always this key, so no tier flip, no tick and
                  no arrangement moves it to another parent (which would remount it and stop its over). */}
              {g.col === 'a'
                ? [
                    ...g.ids.slice(0, g.ids.indexOf('bandActivity') + 1).map(placedPane),
                    <Fragment key="voice-keyer">{keyerPane}</Fragment>,
                    ...g.ids.slice(g.ids.indexOf('bandActivity') + 1).map(placedPane),
                  ]
                : g.ids.map(placedPane)}
              {g.col === 'a' && foldedRailBoxes(boxes, boxSel, (e) => onScreen.has(e), flow === 'stack')}
            </div>
          ),
        )}
        {panels?.setCols && (
          <RegionColumnSeams
            region={panesRef}
            cols={cols}
            tracks={cols === 3 ? [mainColRef, auxColRef, logColRef] : [mainColRef, logColRef]}
            stored={panels.layout.cols}
            setCols={panels.setCols}
            splitLabel={t('phone.seam.columns.label')}
            widthLabel={t('pane.seam.logWidth.label')}
          />
        )}
        {/* A drag in flight, drawn inside the region (panes/PaneDrag); nothing at all otherwise. */}
        <PaneDropLayer drag={paneDrag} host={panesRef} />
      </div>
      {/* the stage */}</div>
      {/* the left side's row */}</div>

      {/* TX DOCK — the transmit chrome, pinned OUTSIDE the pane region so no pane
          layout, stored or hand-edited, can move, hide or scroll it away. PTT and Lock
          have no id in the panel vocabulary (unrepresentable beats guarded); the TX
          meters DO keep their ⊞ id — a readout, not a control — but render here, beside
          the button that keys the rig. */}
      <div className="cockpit-txdock">
      {/* Transmit meters (SWR/ALC/Po/COMP), `pinned`: the readings STAY after the key is
          released, dimmed, and before the first over the panel holds a one-line hint saying
          when it reads. They used to render only while keyed, and that is the wrong half of
          the QSO — this is the meter a voice operator learns their drive from, and a reading
          that exists only while the mic key is held is one they can never study. Same prop,
          same reasons, as the Operate strip (the anti-bounce ruling in TxMeters.tsx).

          At the TOP of the dock, exactly as in CW: the dock is bottom-anchored (sticky
          bottom), so a child GROWING below the PTT row pushes the dock upward and shifts the
          button out from under the operator's held pointer mid-over — onPointerLeave would
          then unkey the rig. Pinning removes the mount/unmount but not the growth: the hint
          is one line and the readings are up to four rows, so the panel still changes height
          on key-down. Above the row, that growth leaves the row's screen position fixed. */}
      {/* ⭐ THE TRANSMIT CONTRACT — "what goes out when I key?", in one line that is always
          there and never moves (operator, 2026-09-20).
 
          The answer used to be scattered across four places and none of them was the
          emission: the dial is in the header, the split offset is a chip beside it, XIT is in
          the tuning strip, and under split the RX dial is not a conservative stand-in for the
          TX frequency — it is an unrelated number. XIT moves the transmitter without moving
          anything on screen at all.
 
          ⚠️ ABOVE THE METERS, so it is above the PTT row. The dock is bottom-anchored and a
          child that GROWS below the row pushes the button out from under a held pointer,
          which fires onPointerLeave and drops the transmission mid-over. This strip is one
          fixed line either way; its position is the belt to that brace.
 
          ⚠️ NO ⊞ ID AND NO CONTROLS. It is a readout, so it is not in the vocabulary (nothing
          can hide it) and it holds nothing that could be mistaken for a way to stop or start
          a transmission — THE STOP LINE is untouched by it in both directions. */}
      {!chrome.wide && txContract}

      {!chrome.wide && shown('txmeters') && <TxMeters radio={snap.radio} pinned controls={txMeterControls} />}

      {/* ⚠️ NOTHING IN THIS ROW IS MIGRATED, and that is the whole of why this file is on the
          i18n PARTIAL list. PTT is Phone's stop-line census (features/panelState.ts) and
          components/stop-line.test.tsx finds it by ACCESSIBLE NAME, matching all four of the
          labels below; its tooltip IS that control's description, naming the switch that is
          down and the mic the operator talks on. The Lock toggle beside it decides whether
          the window's Space keyup is a PTT release at all — the census's fourth holder — and
          the Field Day chip shares the row. All of it moves in the transmit-path batch, with
          the stop-line sweeps re-run. The TOASTS this row's handler raises did move (see
          `key` above): a toast is not a control, and no sweep can see one. */}
      {pttRow}
      </div>

      <SpotDialog
        open={spotOpen}
        onClose={() => setSpotOpen(false)}
        initialCall={spotCall}
        freqMhz={snap.radio.dialMhz}
        // The rig's own mode, not the command — a spot posted from an AM QSO said "USB" for
        // the same reason the log did. The picker's vocabulary, not the ADIF one: a DX-cluster
        // comment wants the sideband word an operator would type ("USB"), not "SSB".
        defaultComment={freedvOn ? RADEV2 : observedMode}
      />
    </main>
  )
}
