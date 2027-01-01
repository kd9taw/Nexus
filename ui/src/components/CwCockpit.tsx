import { localizeRefusal } from '../radioRefusal'
import { useEscStop } from '../useEscStop'
// ⚠️ THIS FILE IS ON THE **MIGRATED** LIST (i18n/hardcoded-strings.test.ts): every
// operator-visible string in it is in the catalog under `cw.*`. Nothing was deferred —
// CW's stop line is Stop TX (→ stopCw + haltTx) and Tune, both drawn by CockpitHeader, plus
// Esc, a window keydown with no string at all. The F-key macros and the send bar are
// SENDERS and move normally; the keyer back-end, speed and pitch are CONFIGURATION on the
// transmit path and move exactly as PTT Method did. WPM, pitch and filter width in Hz, the
// scope spans and reference levels, the macro TEXTS with their {MYCALL}/{RST}/{NAME}/{EXCH}
// tokens and every <select> value are invariant tokens and stay in the code.
import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { AppSnapshot, CwTurn, FieldDayStatus, NeedTag, Settings, SpotRow } from '../types'
import { PhoneScope } from './PhoneScope'
import { TxMeters, TxMetersPane, TX_METERS_PANE_WEIGHT, TX_METERS_WHEN } from './TxMeters'
import { useCompactChrome } from '../features/compactChrome'
import { HeaderOverflow } from './HeaderOverflow'
import { DraftNumberInput } from './DraftNumberInput'
import { FilterWidthEntry } from './FilterWidthEntry'
import { PalettePicker } from './PalettePicker'
import { BandPicker } from './BandPicker'
import { BandStrip } from './BandStrip'
import { TuningStrip } from './TuningStrip'
import { CockpitDial, CockpitHeader } from './CockpitHeader'
import { PanelTools } from './FrameSheet'
import { SMeterRow } from './SMeter'
import { boardHas } from '../features/boards/boardEdit'
import { boardFormOf } from '../features/widgets/formOption'
import { CW_SIMPLE_BOARD } from '../features/widgets/radio/radioBoards'
import { AmpStrip } from './AmpStrip'
import { CockpitTxStrip, keepInSight, revealAfterPress } from './CockpitTxStrip'
import { TxAlarmBanner } from './TxAlarmBanner'
import { ZeroBeat } from './ZeroBeat'
import { CockpitPaneFrame } from './panes/CockpitPaneFrame'
import { RegionColumnSeams } from './panes/RegionColumnSeams'
import { contestShortName, isFieldDay } from '../fdEvent'
import {
  CW_CONTEST_LAYOUT,
  CW_CONTEST_NO_REPORT_LAYOUT,
  CW_FIELD_DAY_LAYOUT,
  cwBuiltInRoles,
  cwSendsAnswer,
  esmRoles,
  type EsmRoleMap,
} from '../features/esmRoles'
import { esmLitKeys, useEsmHost, type EsmMessage, type EsmSetting } from '../features/esmHost'
import { EsmPlate } from './EsmPlate'
import { CwTurnLamp, CW_TURN_SUGGEST_ID } from './CwTurnLamp'
import { cueKeys, lamp as turnLamp, pace as paceOf } from '../features/cwTurn'
import { announce } from '../announce'
import { turnEarcon } from '../alerts'
import { CwMacroButton, CwMacroEditor } from './CwMacroEditor'
import { MacroBank, type MacroEditorFocus } from './MacroEditor'
import {
  dockMacroKey,
  macroCount,
  macroEditChordKey,
  macroKeyCaption,
  type MacroKey,
  type MacroSlot,
} from '../features/macroSets'
import { macroSlotName } from '../features/macroSlotWords'
import { cwShownProfile, cwStoredBuiltIn, cwVisibleMacros, withCwDockEntry, type CwProfile } from '../features/cwMacros'
import { PaneCloseButton } from './panes/PaneCloseButton'
import { MemoryStrip } from './MemoryStrip'
import { BoardFrame } from '../features/boards/BoardFrame'
import { WIDGET_CATALOG } from '../features/widgets/registry'
import { RadioFrameProvider, isFramePane, type RadioFramePaneId, type RadioFramePanes } from '../features/widgets/radio/radioFrame'
import { CW_BOARD, CW_BOARD_RIG_SCOPE, CONSOLE_MIN_HEIGHT_PX, effectiveArrangement, radioBoardArranged, radioBoardShown, radioTabLabel, renderRadioWidget, type RadioArrangement } from '../features/widgets/radio/radioBoards'
import { FrameNarrow, FrameWide, RadioArranged, RadioBandGrid, RadioBoardTools, RadioDock, RadioDockLog, RadioHeadLine, RadioVfo, readoutOf, useRadioArrangement, useRadioBoardInUse, useRadioReadouts } from './radioScreen'
import { BoardControl } from './BoardControl'
import { refuseLocked } from './boardActions'
import { showBoard } from '../features/widgets/boardHost'
import { FilterShape } from '../features/widgets/radio/FilterShape'
import { VfoBandActivity } from './VfoBandActivity'
import { VfoBPanel } from './VfoBPanel'
import { isOnAir } from '../types'
import { useHeadFill, withHeadFill } from './ftScreen'
import { IS_MAC, FN_KEY_HINT } from '../platform'
import type { Memory } from '../features/memories'
import { PaneSeam } from './PaneSeam'
import { SCOPE_SPLIT_MAX, SCOPE_SPLIT_MIN } from '../features/paneSeam'
import { regionColsStyle } from '../features/paneColumns'
import { PanelsMenu } from './PanelsMenu'
import { ArrangePanes } from './panes/ArrangePanes'
import { PaneDropLayer, gridTargets, usePaneDrag, type DropArea } from './panes/PaneDrag'
import { CockpitBox, boxLabels, foldedRailBoxes, pickForBox, useBoxSelection, type BoxSource } from './panes/CockpitBox'
import {
  panelHost,
  NO_DSP_FUNCS_REASON,
  NO_DSP_LEVELS_REASON,
  NOTHING_SENT_REASON,
} from '../features/panelHost'
import { BOX_IDS, CW_PANEL_IDS, CW_PANELS, boxEntries, isBoxId, type BoxId, type CwPanelId, type PanelLayoutApi } from '../features/panelState'
import { isStockPlacement, regionGroups, type PaneDrop } from '../features/panelPlace'
import { LogEntry } from './LogEntry'
import { CallStatsFrame, useStatsRoom, withStatsRoom } from './CallStatsPane'
import { RecentQsosFrame } from './RecentQsosPane'
import { ContestScoreChip } from './ContestScoreChip'
import { SpotDialog } from './SpotDialog'
import { SpotsPanel } from './SpotsPanel'
import { NeededPanel } from './NeededPanel'
import type { ModeClass } from '../neededFilters'
import {
  getSettings,
  sendCw,
  sendCwArmed,
  setCwKeyer,
  setCwMacros,
  setCwWpm,
  stopCw,
  cwDecode,
  cwClear,
  setAiCw,
  selectPeer,
  previewCw,
  setCwRstSent,
  setScopeSpan,
  setYaesuScopeMode,
  setScopeRef,
  setFlexPanSpan,
  setFlexPanRef,
  setFilterWidth,
  setRigFunc,
  setAgc,
  setNrLevel,
  openPanelWindow,
  setTune,
  setTxEnabled,
  atuBypass,
  atuTune,
  setFrequency,
  haltTx,
  startQsoRecording,
  stopQsoRecording,
  getCatCwUnprovenRigModels,
} from '../api'
import { inSettingsQueue, patchSettings } from '../settings/patch'
import { icomScopeCure } from '../rigFormChecks'
import { bandLabelForMhz, sidebandForQsy } from '../band'
import { pushToast, withErrorToast } from '../toast'
import { pollSingleFlight } from '../singleFlight'
import { SplitControl } from './SplitControl'
import { RotorStrip } from './RotorStrip'
import { rotorPointAt } from './rotorPointAt'
import { SubReceiverStrip, MainReceiverPlate, subScopeMarker } from './SubReceiverStrip'
import { subRowShown } from '../features/rigControls'
import { surfaceGet, surfaceSet } from '../features/windowScope'
import { useWheelTune } from '../useWheelTune'
import { wheelDialOf, wheelTuneOpen } from '../wheelTuningPolicy'
import { useFilterWidth } from '../useFilterWidth'
import { useScopePassband, useScopeTune } from '../useScopeTune'
import { PASSBAND_LIMITS } from '../spectrum/markers'
import { scopeSpots } from '../spectrum/scopeSpots'
import { useWatchMatch } from '../watchlist'
import {
  bandWindow,
  CW_SCOPE_VIEWS,
  isRadioScopeSource,
  loadRfSpan,
  loadScopeView,
  onlyPart,
  saveRfSpan,
  saveScopeView,
  sweepFor,
  useSpanAsk,
  type ScopeView,
  type TaggedSweep,
} from '../spectrum/rfSpan'
import { scopeIsSlow } from '../spectrum/sweepRate'
import { ScopeViewChips } from './ScopeViewChips'
import { useEffectiveHeightAtLeast, useViewportClass } from '../useViewport'
import { useRegionCols } from '../useRegionCols'
import { usePinnedScroll } from '../usePinnedScroll'
import { coerceCwAudioSpan, cwAudioView, cwPitchView, cwScopeSideSign, CW_AUDIO_SPANS, isRfScopeSource, TRACE_HOLD_MS, NO_NATIVE_SCOPE_REASON, WF_F_MAX, WF_F_MIN, WF_STD_HI, type CwAudioSpan } from '../waterfall'
import { t } from '../i18n'
import { catDetailText } from '../features/catDetail'
import { showWhenDriving } from '../features/drivingRefusal'
import { drivesAnotherStation } from '../features/durableStore'
import { T } from '../i18n/T'
import type { MessageKey } from '../i18n'
import { useNeededBoard, useSpotsFeed } from '../features/selfFed/feeds'
import { TX_LOCK_TOAST_MS, txOtherDialWords } from '../features/txOtherDial'

/** This cockpit's INVARIANT vocabulary — the words that are the mode's own technical tokens
 *  rather than prose, gathered here so the i18n guard reads them as the deliberate constants
 *  they are: the mode name in the badge, the units the readouts print, the rig's own control
 *  group names, the two back-end names that are a protocol and a product, and the split and
 *  record plates. */
const CW = 'CW'
/** The transmit and receive plates and the two dials' names: the rig's own vocabulary, the same in every language. */
const TX = 'TX'
const RX = 'RX'
const VFO_A = 'VFO A'
const WPM = 'WPM'
const DB = 'dB'
const DBM = 'dBm'
const DSP = 'DSP'
const NR = 'NR'
const AGC = 'AGC'
const BW = 'BW'
const CAT = 'CAT'
const WINKEYER = 'WinKeyer'
const REC = 'REC'
/** The split plate on the header's ⋯ while split is on — the radio's own word, as Phone's. */
const SPLIT = 'SPLIT'
/** The BW nudge and the AI decoder's audio window, as the tooltips print them — figures, so
 *  they are supplied to the message rather than written in it. */
/** The SI unit symbol. A NAMED CONSTANT rather than inline text because this file is on the
 *  i18n MIGRATED list, where the guard requires every operator-visible literal to come from the
 *  catalog — with a stated exception for technical tokens, which a symbol like this is: `Hz` is
 *  invariant across locales, so translating it would be wrong, and hiding it in the catalog would
 *  invite exactly that. PhoneCockpit writes it inline only because that file is still PARTIAL. */
const HZ = 'Hz'
const FILTER_STEP_HZ = PASSBAND_LIMITS.cw.stepHz
const AI_WINDOW_HZ = '400–1200'

/** The AGC chips, in the order `Engine::AGC_SPEEDS` lists them: AUTO left of the three time
 *  constants, OFF right of them — most-automatic through to no AGC at all. The `id` is the
 *  token that goes on the wire and the label is a KEY, not a word: `t()` runs when the row
 *  RENDERS, so a locale switch relabels the chips and the chip is still compared on its id
 *  (the same split RF_SPANS makes, and for the same reason). */
const AGC_CHIPS = [
  { id: 'auto', labelKey: 'cw.rxDsp.agc.auto' },
  { id: 'fast', labelKey: 'cw.rxDsp.agc.fast' },
  { id: 'mid', labelKey: 'cw.rxDsp.agc.mid' },
  { id: 'slow', labelKey: 'cw.rxDsp.agc.slow' },
  { id: 'off', labelKey: 'cw.rxDsp.agc.off' },
] as const satisfies readonly { id: string; labelKey: MessageKey }[]

/** The effective window height (CSS px) from which CW's Both view stacks its two scopes; below it they
 *  stand side by side. 1366×768 at 100 % is ~690 px; at 175 % it is 439. */
const STACK_MIN_EFF_H = 560

/** How long after the station was last seen on the air the scope strip's default may change (ms):
 *  the tail of a CW over that the snapshot does not see. */
const STRIP_UNKEY_HOLD_MS = 1000

/** RF-zoom presets for a native panadapter (mirror of the Phone cockpit, Band and the asking
 *  included: see its RF_SPANS). The ± labels are measurements and stay written here; `Band` and
 *  `Full` are words. Both and every title resolve when the row RENDERS (a module constant would
 *  freeze the first locale loaded), so the chips are keyed and compared on `id` — the preset itself
 *  rather than the word printed on it.
 *
 *  THESE CHIPS ARE THE ONE CONTROL THAT SETS THE RADIO'S SPAN. A second row of rig-span chips
 *  (±2.5k…±250k for an Icom, 50k…2M for a Flex pan) used to command the radio beside them, and the two
 *  could disagree: a rig-span click stood until the next band or chip change re-asked, with the chip
 *  still lit for a span the radio was no longer on. Every span that row offered lives on here
 *  (±2.5k to ±250k, and a Flex pan's 1M and 2M as ±500k and ±1M, `only: 'flex'`), so none is reachable
 *  only through Band. A CW scope opens on ±25k: CW work is close in, and Band on 2 m
 *  asks an Icom for ±500 kHz, where a CW signal is under one point wide. */
const RF_SPANS = [
  {
    id: 'band',
    lo: -1e9,
    hi: 1e9,
    label: () => t('cw.rfZoom.band.label'),
    title: () => t('cw.rfZoom.band.title'),
  },
  {
    id: 'full',
    lo: -1e9,
    hi: 1e9,
    label: () => t('cw.rfZoom.full.label'),
    title: () => t('cw.rfZoom.full.title'),
  },
  {
    id: '±1M',
    lo: -1_000_000,
    hi: 1_000_000,
    label: () => '±1M',
    title: () => t('cw.rfZoom.span.title', { khz: 1000 }),
    only: 'flex',
  },
  {
    id: '±500k',
    lo: -500_000,
    hi: 500_000,
    label: () => '±500k',
    title: () => t('cw.rfZoom.span.title', { khz: 500 }),
    only: 'flex',
  },
  {
    id: '±250k',
    lo: -250_000,
    hi: 250_000,
    label: () => '±250k',
    title: () => t('cw.rfZoom.span.title', { khz: 250 }),
  },
  {
    id: '±100k',
    lo: -100_000,
    hi: 100_000,
    label: () => '±100k',
    title: () => t('cw.rfZoom.span.title', { khz: 100 }),
  },
  {
    id: '±50k',
    lo: -50_000,
    hi: 50_000,
    label: () => '±50k',
    title: () => t('cw.rfZoom.span.title', { khz: 50 }),
  },
  {
    id: '±25k',
    lo: -25_000,
    hi: 25_000,
    label: () => '±25k',
    title: () => t('cw.rfZoom.span.title', { khz: 25 }),
  },
  {
    id: '±10k',
    lo: -10_000,
    hi: 10_000,
    label: () => '±10k',
    title: () => t('cw.rfZoom.span.title', { khz: 10 }),
  },
  {
    id: '±5k',
    lo: -5_000,
    hi: 5_000,
    label: () => '±5k',
    title: () => t('cw.rfZoom.span.title', { khz: 5 }),
  },
  {
    id: '±2.5k',
    lo: -2_500,
    hi: 2_500,
    label: () => '±2.5k',
    title: () => t('cw.rfZoom.span.title', { khz: 2.5 }),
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

/** What each CW keyer back-end IS, and what it needs to work — verbatim from the four option
 *  buttons the header's keyer <select> replaced (2026-08-04 density pass). This is operating
 *  information, not chrome: the soundcard entry is the one that stops an operator keying a tone
 *  through SSB with nothing routed and the drive over ALC, so it is carried on the select AND
 *  on each option rather than dropped with the buttons. Resolved when the header renders. */
const keyerHelp = (): Record<'cat' | 'soundcard' | 'winkeyer' | 'serial', string> => ({
  cat: t('cw.keyer.cat.title'),
  serial: t('cw.keyer.serial.title'),
  winkeyer: t('cw.keyer.winkeyer.title'),
  soundcard: t('cw.keyer.soundcard.title'),
})

interface Props {
  /** Pause display subscriptions while a remote contact draft is kept hidden. */
  active?: boolean
  snap: AppSnapshot
  theme: string
  /** CW sidetone pitch (Hz) — the scope's zero-beat marker. */
  pitchHz?: number
  /** A pitch the operator set here, for App's copy of the settings — the copy `pitchHz` comes from,
   *  which nothing else refreshes, so without it the cockpit came back on the old pitch after a page
   *  switch while the engine kept the new one. */
  onPitch?: (hz: number) => void
  /** Wheel-tune sensitivity (from Settings) — applied to the scope + readout wheel-tune. */
  wheelSensitivity?: number
  /** Click-to-work handoff from the Needed board: the callsign to prefill the log with.
   * `ts` changes on each click so re-working the same call refires the prefill. */
  pendingWork?: { call: string; ts: number } | null
  /** Called once the prefill has been applied, so the parent can clear it. */
  onConsumeWork?: () => void
  /** Apply a snapshot returned by a command (e.g. a band QSY) without waiting for the poll. */
  onSnap?: (snap: AppSnapshot) => void
  /** Field Day status — when non-null the log strip switches to FD mode. */
  fieldDay?: FieldDayStatus | null
  /** Live cluster spots (all bands/modes); the band-strip filters to CW on the current band. */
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
  /** Panel visibility/resize record — host-owned (App) so it survives this view's remounts.
   *  Optional: without it every pane shows and there's no ⊞ menu. */
  panels?: PanelLayoutApi<CwPanelId>
  /** What the window lends this cockpit's BOXES (2026-10-07) — exactly what it lends the dashboard
   *  rail. Absent ⇒ no box is drawn or offered, whatever the record says: the hosted Remote page keeps
   *  its own panes (Phone's rule). */
  boxes?: BoxSource
  /** Draw the screen in its board frame (features/boards): the main window's CW. Absent: the cockpit as before
   *  (the hosted page, every test that renders the cockpit on its own). */
  framed?: boolean
  /** Enter Sends Message's switch for this cockpit (App, from Settings). Absent on the hosted page. */
  esmSetting?: EsmSetting
  /** CW speed match's switch (App, from Settings): an answer to a station keys at its measured
   *  speed. Shown in the contest strip; absent on the hosted page. */
  speedMatch?: { on: boolean; onSwitch: (on: boolean) => void }
  /** The turn cue's sound (Settings `soundCwTurn`, off by default): a short chirp when it is your
   *  turn. Absent on the hosted page. */
  turnSound?: boolean
  /** How much a screen reader hears (Settings `announceVerbosity`): the turn cue says "your turn"
   *  and "hold" unless it is 'off', and "not sure" and "no reply" only at 'all'. */
  announceVerbosity?: string
  /** Contest mode is on but this station is out of the contest (App's: the switch on, the session not):
   *  the log line says so, with Resume, which re-enters the contest in S&P. Absent otherwise. */
  onResumeContest?: () => void
}

/** The ⊞ menu's entries: the cockpit's own panes. A box comes and goes through ⊞ Arrange's "+ Add a
 *  box" and its own ✕, never a tick (Phone's rule). */
const CW_MENU = CW_PANEL_IDS.filter((id) => !isBoxId(id))

/** Where the board frame's head heights are kept, per window (components/radioScreen). */
const CW_HEAD_FILL_KEY = 'nexus.cw.headFill'
/** The ⊞ Panels ticks that keep each of the frame's panes on the board: off the board once every one of them is
 *  unticked (the panel record keeps the cockpit's own ids). A frame pane not listed has no tick. Read where the board
 *  is made, and only there: the cockpit hands the board every pane it can build, ticked or not. */
/** The ⊞ Panels entries that are ONE pane of the board each, and that pane's widget: on a board of the operator's own
 *  such an entry reads and writes the board (components/radioScreen `useRadioBoardInUse`). An entry that is a group
 *  inside a pane, the meters in the dock and the boxes are not here: they stay this window's record. */
const CW_PANE_OF_TICK: Readonly<Partial<Record<CwPanelId, RadioFramePaneId>>> = { scope: 'radioScope', decode: 'decode', sent: 'sent', copilot: 'copilot', spots: 'spots', needed: 'needed', recent: 'lastContacts', stats: 'stats', txMetersPane: 'txMetersPane' }
/** The ⊞ entries of the record that change what head widgets draw: Band activity's markers stand on the two VFOs'
 *  band displays (components/radioScreen `useRadioBoardInUse`, refused on the air while a VFO stands in the head). */
const BAND_ACTIVITY_IN_HEAD: Readonly<Partial<Record<CwPanelId, readonly RadioFramePaneId[]>>> = { bandActivity: ['vfoA', 'vfoB'] }
const CW_FRAME_TICKS: Readonly<Partial<Record<RadioFramePaneId, readonly CwPanelId[]>>> = {
  radioScope: ['scope'],
  decode: ['decode'],
  sent: ['sent'],
  copilot: ['copilot'],
  spots: ['spots'],
  needed: ['needed'],
  lastContacts: ['recent'],
  stats: ['stats'],
  txMetersPane: ['txMetersPane'],
}
/** The panes that ship shown in the frame though the cockpit ships them hidden (PhoneCockpit's, for the same reason). */
const FRAME_STOCK_ON: readonly CwPanelId[] = ['spots', 'recent']

/** CW's Spots pane: CW spots on the radio's band, Phone's pane with CW for voice (#345).
 *  `mode` is the backend's frequency-derived class and `submode` a skimmer's token (see Phone's
 *  twin), and the board filters on `submode ?? mode`: a human spot in a CW segment ('CW') and a
 *  skimmer's CW decode ('CW') both show; a skimmer's RTTY or FT8 decode in a CW segment does not.
 *  Its chips widen it. `scope` names its copy of the board's session filters. */
const CW_SPOTS_SCOPE = 'cw'
const CW_SPOT_MODES: readonly string[] = ['CW']
/** CW's Needed pane's own filter record (never the board's `neededFilters`, nor Phone's), and what
 *  it opens on while that record is empty: the CW needs. Its chips widen it. */
const CW_NEEDED_FILTERS = 'nexus.cw.neededFilters'
/** PER-SURFACE: the audio scope's span chip (Filter / Std / Full). Absent ⇒ Filter, the
 *  zero-beating window round the pitch; a torn-off copy may run wide beside a narrow docked one. */
const CW_SCOPE_SPAN_KEY = 'nexus.cw.scope.span'
const CW_NEEDED_MODES: readonly ModeClass[] = ['CW']

/** Display labels for the CW removable panels (the ⊞ Panels menu). Resolved when the menu is
 *  BUILT — a module constant would freeze the first locale loaded. */
const cwPanelLabels = (): Record<Exclude<CwPanelId, BoxId>, string> => ({
  // The strip itself — the CW-narrow audio view (or the rig's RF panadapter when one
  // streams). `scopeCtl` right below commands the RADIO's scope and is a separate pane in
  // the region; the two entries sit adjacent in the menu, so the labels have to distinguish
  // the display from the controls for it.
  scope: t('cw.panel.scope'),
  scopeCtl: t('cw.panel.scopeCtl'),
  dsp: t('cw.panel.dsp'),
  txmeters: t('cw.panel.txmeters'),
  txMetersPane: t('meters.tx.pane.title'),
  turnCue: t('cw.panel.turnCue'),
  rxdsp: t('cw.panel.rxdsp'),
  bandActivity: t('cw.panel.bandActivity'),
  copilot: t('cw.panel.copilot'),
  decode: t('cw.panel.decode'),
  sent: t('cw.panel.sent'),
  // The Spots and Needed boards as CW panes, named as the views they come from (Phone's words).
  spots: t('cw.panel.spots'),
  needed: t('cw.panel.needed'),
  recent: t('recentQsos.pane.title'),
  stats: t('callStats.pane.title'),
})

/** One F-key macro row as the dock renders it.
 *
 * A macro from an operator's own named profile carries `label` — his words, never
 * translated. The BUILT-IN sets below carry `label` where the caption is on-air shorthand
 * (CQ, 73, AGN, TU, CQ FD, ?) and `labelKey` where it is a word, resolved when the row
 * renders. ⚠️ Both built-in sets are PARSED OUT OF THIS SOURCE by `docs-match-code.test.ts`
 * and compared with the tables docs/guide/cw.md publishes, so a caption is written here as
 * a plain literal or named by a key — never assembled. */
type CwMacro = { key: string; label?: string; labelKey?: MessageKey; text: string }

/** Default CASUAL/ragchew macro set (no contest serial/exchange). Standard CW QSO flow:
 * F1 CQ → F2 Call (answer a CQ with just your call, so they copy it — no report yet) →
 * F3 Reply (send your report + name, once they've come back to you) → F4 73. Overs end
 * `KN` ("go ahead, you only"). The engine expands the tokens ({MYCALL}/{NAME}/{RST}/! =
 * worked call) with the live QSO context, so we just send the template — every character
 * of `text` goes on the air and is invariant. */
const DEFAULT_MACROS: CwMacro[] = [
  { key: 'F1', label: 'CQ', text: 'CQ CQ DE {MYCALL} {MYCALL} K' },
  { key: 'F2', labelKey: 'cw.macro.call.label', text: '! DE {MYCALL} {MYCALL} K' },
  {
    key: 'F3',
    labelKey: 'cw.macro.reply.label',
    text: '! DE {MYCALL} UR {RST} {RST} NAME {NAME} {NAME} HW? KN',
  },
  { key: 'F4', label: '73', text: '! DE {MYCALL} TU 73 SK' },
  { key: 'F5', labelKey: 'cw.macro.myCall.label', text: '{MYCALL}' },
  { key: 'F6', labelKey: 'cw.macro.hisCall.label', text: '! ' },
  { key: 'F7', label: 'AGN', text: 'AGN AGN' },
  { key: 'F8', label: '?', text: '? ' },
]

/** THE POTA SET — the built-in keys while a park activation runs and no contest does. {MYPARK} is
 *  every park of the activation, space-separated as a two-fer sends them; the report is {RST}, the
 *  log entry's RST Sent (5NN when it has none), sent twice. On-air shorthand; the operator's to
 *  change. */
export const CW_POTA_SET: CwMacro[] = [
  { key: 'F1', label: 'CQ', text: 'CQ POTA DE {MYCALL} {MYCALL} K' },
  { key: 'F2', labelKey: 'cw.macro.reply.label', text: '! UR {RST} {RST} {MYSTATE} {MYPARK} BK' },
  { key: 'F3', label: 'TU', text: 'TU 73 {MYCALL} POTA' },
  { key: 'F4', labelKey: 'cw.macro.myCall.label', text: '{MYCALL}' },
  { key: 'F5', labelKey: 'cw.macro.hisCall.label', text: '! ' },
  { key: 'F6', labelKey: 'cw.macro.myPark.label', text: '{MYPARK} {MYPARK}' },
  { key: 'F7', label: 'AGN', text: 'AGN AGN' },
  { key: 'F8', label: '?', text: '? ' },
]

/** The built-in sets the cockpit's F-keys send in a contest: Field Day's, and the contest sets
 *  with and without a report — the signed contest layout (`features/esmRoles.ts`): F1 CQ · F2 his
 *  call and my exchange · F3 TU · F4 my call · F5 his call · F6 my S&P exchange · F7 QSO B4 · F8
 *  AGN. It is the layout Enter Sends Message sends
 *  from. Field Day's set keeps its own
 *  `CQ FD`, which belongs to Field Day; every other contest calls `CQ TEST`. {EXCH} is the running
 *  contest's exchange WITHOUT the signal report, which {RST} keys, so the set for an exchange with
 *  a report sends {RST} before it, and the set for one without (Sweepstakes would copy a 5NN as
 *  the serial) does not. */
export const CW_CONTEST_SETS: { fieldDay: CwMacro[]; report: CwMacro[]; noReport: CwMacro[] } = {
  fieldDay: CW_FIELD_DAY_LAYOUT,
  report: CW_CONTEST_LAYOUT,
  noReport: CW_CONTEST_NO_REPORT_LAYOUT,
}

const WPM_MIN = 5
const WPM_MAX = 50

/** #286: a typed His Call reduced to callsign characters. The call is keyed verbatim wherever a
 *  macro says `!`, so a stray space, `?` or prosign character must not ride along. */
function callsignChars(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9/]/g, '').slice(0, 15)
}

/**
 * CW operating cockpit — casual/ragchew. Keyboard + F-key macros key the rig via the
 * CAT keyer (the engine's send_cw path); the waterfall is the CW spectrum; a compact
 * strip logs the QSO into the multi-mode logbook (RST 599). Entering the section forces
 * the rig to CW (the rig-mode policy, wired in App). No contest scoring — by design.
 */
/** DSP funcs relevant to CW — NB (impulse noise), NR (broadband hiss), Notch/ANF (carriers).
 * COMP/VOX are voice-only, so they're deliberately absent here. Capability-gated like Phone.
 *
 * ⭐ "Auto notch", not "Notch" — the same operator ruling (2026-09-20) that renamed the pair in
 * Phone, and it reaches here because this is the SAME control: ANF, the one that hunts a carrier
 * on its own, which a Yaesu's panel calls DNF. Naming it "Notch" in CW while Phone calls it
 * "Auto notch" would rebuild the misread one cockpit over. CW offers no manual notch — the rig
 * field is not read here — so this is the whole of the pair in this cockpit. DSP_FUNCS in
 * `PhoneCockpit.tsx` carries the full reasoning. */
const CW_DSP_FUNCS = [
  { key: 'nb', label: 'NB', titleKey: 'cw.dsp.nb.title' },
  { key: 'nr', label: 'NR', titleKey: 'cw.dsp.nr.title' },
  { key: 'notch', label: 'Auto notch', titleKey: 'cw.dsp.notch.title' },
] as const

export function CwCockpit({
  esmSetting,
  speedMatch,
  turnSound = false,
  announceVerbosity = 'needed',
  onResumeContest,
  active = true,
  snap,
  theme,
  pitchHz = 600,
  onPitch,
  wheelSensitivity,
  pendingWork,
  onConsumeWork,
  onSnap,
  fieldDay,
  spots,
  tciSpots,
  onTciSpot,
  needByCall,
  typeByCall,
  onWorkSpot,
  onRecallMemory,
  onOpenMemories,
  onOpenSettings,
  onOpenLogbook,
  onOpenSatellite,
  onEntryCall,
  panels,
  boxes,
  framed = false,
}: Props) {
  // The Spots board exactly as App wires the Spots VIEW — Phone's, the same object — so working a row from
  // CW's Spots pane is the view's own act, and the Needed board as App wires the Needed VIEW: self-fed
  // (features/selfFed/feeds). `spots` is the feed. Absent ⇒ no Spots (Needed) pane to show, ticked or not.
  const spotsBoard = useSpotsFeed()?.board
  const neededBoard = useNeededBoard()
  // The compact chrome (features/compactChrome): md and up, the meters stand in the TX strip, and the
  // header's occasional controls fold behind ⋯ at md and lg.
  const chrome = useCompactChrome()
  const laptopWide = useViewportClass() === 'md'
  // The frame's Contact pane: where the log form draws its station card (LogEntry `recallHost`).
  const [contactHost, setContactHost] = useState<HTMLDivElement | null>(null)
  const [pickedArrangement, setArrangement] = useRadioArrangement('cw')
  // On Auto, the Console only where the window is tall enough for it (radioBoards `effectiveArrangement`).
  const arrangement = effectiveArrangement(pickedArrangement, useEffectiveHeightAtLeast(CONSOLE_MIN_HEIGHT_PX))
  const readouts = useRadioReadouts('cw')
  // The live S-meter (shared 100 ms poll, lock-free backend) is read by each scope itself (`liveSmeter`): held
  // here, every reading drew this whole screen again to change one strip of the scope's (#611).
  const catOk = snap.radio.catOk === true
  // Wheel-to-tune over the CW scope, sharing the tuning strip's step selector.
  // Tuning step, persisted per cockpit ('nexus.cw.tuneStep'): the cockpit unmounts on every
  // mode switch, so plain state reset the step to 100 Hz on each round-trip (FTDX10
  // report 2026-07-21 — the third remount-state-loss bug today). localStorage so a
  // CW operator's 10 Hz survives restarts too, like nexus.cw.sensitivity.
  const [tuneStep, setTuneStep] = useState(() => {
    try {
      const v = Number(localStorage.getItem('nexus.cw.tuneStep'))
      return Number.isFinite(v) && v > 0 ? v : 100
    } catch {
      return 100
    }
  })

  // QSO recording. Phone has had this since the audio bridge landed; CW never got one, so the
  // only way to record a CW contact was to switch cockpits. Same session-level toggle driven by
  // the snapshot, so the TopBar REC badge and its stop work here identically.
  const [recBusy, setRecBusy] = useState(false)
  const recording = snap.radio.qsoRecording
  const toggleRecord = () => {
    if (recBusy) return
    setRecBusy(true)
    const fn = recording ? stopQsoRecording : startQsoRecording
    fn()
      .then((snapshot) => onSnap?.(snapshot))
      // Two whole sentences, not a stem with the verb spliced in: word order is not
      // universal and a sentence assembled from fragments cannot be translated.
      .catch(() =>
        pushToast(recording ? t('cw.record.stopFailed') : t('cw.record.startFailed'), 'error'),
      )
      .finally(() => setRecBusy(false))
  }
  useEffect(() => {
    try {
      localStorage.setItem('nexus.cw.tuneStep', String(tuneStep))
    } catch {
      /* ignore */
    }
  }, [tuneStep])
  // Spot-to-cluster popup, seeded from the LogEntry call field (operator ask: CW too).
  const [spotOpen, setSpotOpen] = useState(false)
  const [spotCall, setSpotCall] = useState('')
  // The call the Stats pane follows: the strip's call once it has stood (LogEntry `onEntryCall`).
  const [statsCall, setStatsCall] = useState('')
  const scopeRef = useRef<HTMLElement>(null)
  useWheelTune(scopeRef, {
    dialMhz: snap.radio.dialMhz,
    dialOf: wheelDialOf(snap.radio),
    sideband: snap.radio.sideband || 'USB',
    enabled: wheelTuneOpen(snap.radio),
    stepHz: tuneStep,
    sensitivity: wheelSensitivity,
    onSnap,
  })
  // Click/drag tuning from the scope (Flex-style): a click zero-beats the clicked CW
  // signal to the pitch; a press-drag slides the passband box, coalesced ~120 ms.
  // The CAT write keeps the raw sideband (what wheel-tune sends — the CW rig-mode
  // policy is applied separately by the engine).
  const onScopeTune = useScopeTune({
    sideband: snap.radio.sideband || 'USB',
    enabled: catOk && !snap.radio.txBusyReason && !snap.radio.transmitting,
    onSnap,
  })
  // RX filter width (CW wants a NARROW filter — default 500 Hz, 50-Hz steps, 50–2000 Hz span).
  const filterHz = snap.radio.filterWidthHz ?? null
  // What a width or a notch is for: one being typed is dropped when this changes under it.
  const filterOf = `${snap.activeRadioId}|${snap.radio.rigMode}|${snap.radio.band}`
  const filterWidth = useFilterWidth({
    hz: filterHz,
    defaultHz: 500,
    limits: PASSBAND_LIMITS.cw,
    of: filterOf,
    onSnap,
    onError: () => pushToast(t('cw.filter.failed'), 'error'),
  })
  // Source of truth = the engine's actual keyer speed (survives navigation; the
  // old hard-coded 25 silently re-keyed at the wrong speed after a nav round-trip).
  const [wpm, setWpm] = useState(() => snap.radio.cwWpm ?? 25)
  useEffect(() => {
    if (snap.radio.cwWpm != null) setWpm(snap.radio.cwWpm)
  }, [snap.radio.cwWpm])
  // --- CI-V RX DSP + panadapter controls, at PARITY with the Phone cockpit (a CW op wants
  //     AGC speed, NR depth, and the rig's real panadapter just as much). Each control is
  //     capability-gated on what the rig actually reports, so nothing shows on a rig that lacks it.
  const [nr, setNr] = useState(30) // % noise-reduction depth — pushed once touched
  const nrDragging = useRef(false)
  useEffect(() => {
    const rb = snap.radio.nrLevel
    if (rb != null && !nrDragging.current) {
      const pct = Math.round(rb * 100)
      setNr((n) => (Math.abs(n - pct) >= 2 ? pct : n))
    }
  }, [snap.radio.nrLevel])
  const shownNr = nr
  const changeNr = (pct: number) => {
    setNr(pct)
    void setNrLevel(pct / 100).catch(error => pushToast(String(error), 'error'))
  }
  // AGC speed — the chip lights on the click (snap.radio.agc is the rig READ-BACK and lags a
  // poll behind), then the rig gets the last word: DERIVED, so there is no mirror to go stale.
  // Showing the pick past a REFUSAL is the case that matters — Hamlib's AGC is an enum and a
  // rig without that step answers RPRT -1, so the read-back never becomes the pick and a
  // remembered mirror would light Mid forever on a radio that is still on Fast.
  const [agcPick, setAgcPick] = useState<string | null>(null)
  const agc =
    agcPick != null && agcPick !== snap.radio.refusedAgc ? agcPick : (snap.radio.agc ?? null)
  const changeAgc = (sp: 'auto' | 'fast' | 'mid' | 'slow' | 'off') => {
    setAgcPick(sp)
    void setAgc(sp)
      .then((s) => s && onSnap?.(s))
      .catch(showWhenDriving)
  }
  // Native scope feed (reported by PhoneScope) → drives the RF-panadapter switch, exactly like
  // Phone. When a Flex/Icom CI-V scope is streaming we show the real RF spectrum (with client
  // RF-zoom + the rig scope controls); otherwise the CW-narrow audio zero-beat view stays.
  const [scopeFeed, setScopeFeed] = useState<{ source: string; loHz: number; hiHz: number } | null>(
    null,
  )
  const nativeRf = scopeFeed != null && isRfScopeSource(scopeFeed.source)
  // THE RADIO'S OWN SCOPE, ONCE SEEN, for this radio: an Icom over native CI-V, a Yaesu over its LAN
  // scope link or a FlexRadio has streamed its scope here. Only then is there a choice to offer, so
  // only then does the view chip show (RF / Audio / Both, kept per window; `loadScopeView` validates
  // the stored word). It stays seen for the radio while its stream stalls, so the radio's pane can
  // say the scope has stopped rather than vanish; a radio swap forgets it.
  const [rigScopeOf, setRigScopeOf] = useState<{ radio: number | undefined } | null>(null)
  const rigScope = rigScopeOf != null && rigScopeOf.radio === snap.activeRadioId
  const [scopeView, setScopeViewState] = useState<ScopeView>(() => loadScopeView('cw'))
  // How fast the radio's scope is sweeping, as measured where it is drawn (PhoneScope `onSweepRate`).
  const [sweepRate, setSweepRate] = useState<number | null>(null)
  const setScopeView = (v: ScopeView) => {
    setScopeViewState(v)
    saveScopeView('cw', v)
    // The next view's scope reports its own feed and rate; the last one's say nothing about it.
    setScopeFeed(null)
    setSweepRate(null)
  }
  // BOTH: the radio's scope as the wide view, the audio view under it (two panes in the strip).
  // AUDIO: the audio view alone. Otherwise the one rig scope, as on a radio without a scope.
  const stacked = rigScope && scopeView === 'both'
  const audioOnlyView = rigScope && scopeView === 'audio'
  // RF: the radio's scope ONLY (`feed='rf'`), as Both's radio pane reads it. The rig scope read
  // ('scope') gives way to the audio FFT once the last sweep is a second old, and a radio whose
  // sweeps arrive further apart than that (an IC-7300 through wfview's virtual port) flipped the RF
  // view to Audio and back every couple of seconds. The RF read holds the last sweep for a few
  // seconds and then says the radio's scope is not arriving, rather than drawing the audio. Before
  // a radio scope is seen the view is the rig scope read, which is how the radio's scope is found.
  const singleFeed = audioOnlyView ? 'audio' : rigScope && scopeView === 'rf' ? 'rf' : 'scope'
  const noteFeed = (source: string, loHz: number, hiHz: number) => {
    setScopeFeed({ source, loHz, hiHz })
    if (isRadioScopeSource(source) && !rigScope) setRigScopeOf({ radio: snap.activeRadioId })
  }
  // The stacked halves' toolbars go into their pane heads (PhoneScope `toolbarHost`), so each half
  // is all picture under its head.
  const [rfTools, setRfTools] = useState<HTMLDivElement | null>(null)
  // Where a compact scope's own toolbar goes (its ⚙ sheet), and a compact Spots pane's head (its frame's title line).
  const [scopeTools, setScopeTools] = useState<HTMLDivElement | null>(null)
  // …and where it is drawn in the one-row head (`scopeOneRow`).
  const [headTools, setHeadTools] = useState<HTMLDivElement | null>(null)
  const [spotsHead, setSpotsHead] = useState<HTMLDivElement | null>(null)
  // ON A SHORT WINDOW THE HALVES STAND SIDE BY SIDE. Two scopes one above the other in a strip capped
  // at 45 % of the window leave each a sliver of picture under its head (1366×768 at 175 %: the
  // effective window is 439 px tall); beside each other each keeps the strip's whole height. A
  // default the sheet cannot make, as it turns on the effective HEIGHT (`useViewport`).
  const stackFits = useEffectiveHeightAtLeast(STACK_MIN_EFF_H)
  const [audioTools, setAudioTools] = useState<HTMLDivElement | null>(null)
  // THE STRIP'S DEFAULT HEIGHT: 40 % of the shell on a radio whose own scope has been seen, in every
  // view, so the chip never moves the TX strip under it; 25 % on any other radio, every cockpit's
  // waterfall default. It changes once, when the radio's scope first appears (or the radio is
  // swapped), and never while the station is on the air: the TX strip does not move under Stop TX
  // mid-over, it waits for the unkey. A height the operator dragged always wins (PaneSeam, clamped
  // on load).
  const onAirNow =
    snap.radio.transmitting || !!snap.radio.txBusyReason || snap.radio.tuning === true || snap.radio.rigKeyed === true
  const [tallStrip, setTallStrip] = useState(false)
  // When the station was last seen on the air. The snapshot cannot see the last element of a CW
  // over (the keyer's tail after the send returns), so the change also waits out a second after it.
  const lastOnAirAt = useRef(0)
  if (onAirNow) lastOnAirAt.current = Date.now()
  useEffect(() => {
    if (onAirNow || tallStrip === rigScope) return
    const wait = lastOnAirAt.current + STRIP_UNKEY_HOLD_MS - Date.now()
    if (wait <= 0) {
      setTallStrip(rigScope)
      return
    }
    const id = window.setTimeout(() => setTallStrip(rigScope), wait)
    return () => window.clearTimeout(id)
  }, [onAirNow, rigScope, tallStrip])
  // The scope's spot tags: Band Activity's set (CW spots on this band), each with its mark.
  // A watched spot's tag takes its watch entry's colour, as the band map's does (#634).
  const watchOf = useWatchMatch()
  const scopeTags = useMemo(
    () =>
      scopeSpots(spots ?? [], 'CW', snap.radio.band, needByCall, typeByCall, (s) =>
        watchOf({ call: s.call, entity: s.entity, grid: s.grid })?.color,
      ),
    [spots, snap.radio.band, needByCall, typeByCall, watchOf],
  )
  // The FT-710's span is commandable over plain CAT, so its row is the rig's own ladder rather
  // than a client-side crop — the app then shows exactly what the radio sweeps. Mirror of Phone.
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

  const civScope = scopeFeed?.source === 'civ'
  const flexScope = scopeFeed?.source === 'flex'
  // A quiet hint while the radio's scope is slow: its SPEED read back where the station reports it,
  // else the rate measured here (`scopeIsSlow`, the one rule). SPEED is never sent to the radio.
  const slowScope = scopeIsSlow(snap.radio.scopeRate, scopeFeed?.source, sweepRate)
  // The sub-plate under the scope title: the fed span in MHz — a MEASUREMENT, so it is
  // assembled here rather than in the catalog — or the word for what the audio view centres
  // on. The `·` separator is chrome and belongs to neither.
  const scopeSub =
    nativeRf && scopeFeed
      ? `· ${(scopeFeed.loHz / 1e6).toFixed(4)}–${(scopeFeed.hiHz / 1e6).toFixed(4)} MHz`
      : `· ${t('cw.scope.audio.sub')}`
  const [flexRefDbm, setFlexRefDbm] = useState(-80)
  const changeFlexRef = (dbm: number) => {
    setFlexRefDbm(dbm)
    void setFlexPanRef(dbm)
      .then((s) => onSnap?.(s))
      .catch(showWhenDriving)
  }
  const [rfSpanPick, setRfSpanState] = useState<(typeof RF_SPANS)[number]>(() => {
    const id = loadRfSpan('cw', RF_SPANS.map((sp) => sp.id), '±25k')
    return RF_SPANS.find((sp) => sp.id === id) ?? RF_SPANS[0]
  })
  const setRfSpan = (sp: (typeof RF_SPANS)[number]) => {
    setRfSpanState(sp)
    saveRfSpan('cw', sp.id)
  }
  // The row's own span as the source sweeps it (PhoneScope `onSweep`), for `useSpanAsk`, tagged with
  // the radio and source it was reported under (`sweepFor`: after a swap it is the old radio's).
  const [scopeSweep, setScopeSweep] = useState<TaggedSweep | null>(null)
  // The RF window the chosen span draws, and the sweep asked of the radio for it (as Phone's).
  const dialHzNow = snap.radio.dialMhz > 0 ? Math.round(snap.radio.dialMhz * 1e6) : null
  // The spans this source offers: every rung the old rig-span buttons had, and for a Flex pan its 1M and 2M
  // too. A stored pick the source does not offer (±1M kept from a Flex, then an Icom) is drawn as the
  // default, and stays stored for the radio that offers it.
  const rfOffered = RF_SPANS.filter((sp) => !('only' in sp) || sp.only === scopeFeed?.source)
  const rfSpan =
    rfOffered.find((sp) => sp.id === rfSpanPick.id) ?? rfOffered.find((sp) => sp.id === '±25k') ?? rfOffered[0]
  const bandFit = rfSpan.id === 'band' ? bandWindow(dialHzNow) : null
  const rfWant =
    rfSpan.id === 'band'
      ? bandFit
      : rfSpan.id === 'full' || dialHzNow == null
        ? null
        : { loHz: dialHzNow + rfSpan.lo, hiHz: dialHzNow + rfSpan.hi }
  useSpanAsk({
    radio: snap.activeRadioId,
    source: nativeRf && scopeFeed ? scopeFeed.source : null,
    dialHz: dialHzNow,
    want: rfWant,
    choice: rfSpan.id,
    sweep: sweepFor(scopeSweep, snap.activeRadioId, nativeRf && scopeFeed ? scopeFeed.source : null),
    // On the air by the cockpit's own keyed state too (`keyedNow` below: a send, a tune, the rig's
    // PTT read back), not only the snapshot's transmitting flag.
    transmitting:
      snap.radio.transmitting ||
      !!snap.radio.txBusyReason ||
      snap.radio.tuning === true ||
      snap.radio.rigKeyed === true,
    send: (a) =>
      void (a.kind === 'civ' ? setScopeSpan(a.halfHz) : setFlexPanSpan(a.hz))
        .then((s) => onSnap?.(s))
        .catch(showWhenDriving),
  })
  const [scopeRefTenths, setScopeRefTenths] = useState(0)
  const changeScopeRef = (tenths: number) => {
    setScopeRefTenths(tenths)
    void setScopeRef(tenths).catch(showWhenDriving)
  }
  // Live single-signal CW decode of the receive audio at the marker pitch — poll the
  // engine ~1.4 Hz (the decode reads a multi-second ring, so faster adds no detail).
  // `pending` is the AI decoder's UNCONFIRMED tail: drawn dimmed after the confirmed copy and
  // replaced by the next pass. For the eye only — the chips, the report and name the log takes
  // and the screen reader's log all come from the confirmed `text`.
  const [decoded, setDecoded] = useState<{ text: string; pending: string; wpm: number }>({ text: '', pending: '', wpm: 0 })
  // Decode transcript: bottom-pinned via the shared discipline. The old
  // unconditional `scrollTop = scrollHeight` on every reveal tick (the 50 ms
  // typewriter) made scroll-back physically impossible while copy was flowing —
  // exactly when the operator wants to re-read a callsign that just scrolled
  // off. Pinned follows the copy; scrolled-up reading is never yanked.
  const decodePin = usePinnedScroll<HTMLDivElement>()
  // Decode sensitivity for the internal pitch decoder (now WPM-estimation + AI-off
  // fallback only — the slider left with the classic pane; the stored value still applies).
  const sensitivityRef = useRef<number>(
    (() => {
      const v = parseFloat(localStorage.getItem('nexus.cw.sensitivity') ?? '')
      return Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0.5
    })(),
  )
  // No typewriter: it smoothed the 2 s batches of a decoder that now passes back to back and
  // shows its unconfirmed tail at once, and holding confirmed letters back behind it would
  // blank a letter the unconfirmed tail had already drawn.
  // TX echo — what we've actually transmitted (macros expanded), polled alongside the decode.
  // Same pin discipline: during an F-key macro run the operator must be able to
  // scroll back and verify what was actually keyed (the whole point of the echo).
  const [sent, setSent] = useState<string[]>([])
  const sentPin = usePinnedScroll<HTMLDivElement>()
  // Panels (Phase 3): scope + keyer/macros/send/log stay pinned; the panes under the scope are
  // removable, and the four content panes (Band Activity / Copilot / Decode / Sent) seam-resize.
  //
  // Whether each conditional pane CAN render at all right now, independent of the ⊞ tick —
  // computed HERE, above the menu, so the entry's note and the pane read ONE boolean each
  // and cannot drift apart. Five CW entries can be ticked with nothing on screen behind
  // them, and each carries a NOTE saying why; the four station-conditional ones clear by
  // themselves the moment the station can feed them:
  //   - Scope Controls command the RADIO's panadapter, so on the audio bandscope that pane
  //     can never mount however its box is ticked (Phone's twin of this entry is what the
  //     operator caught on 2026-08-03).
  //   - DSP Toggles / RX DSP Levels are capability-gated on what the rig reports over CAT,
  //     the same rule the DSP row applies to its own buttons.
  //   - Sent Echo holds this session's transmissions, so at EVERY session start it is empty
  //     and there is nothing to see — the operator's exact complaint, in another cockpit.
  //     Its box still answers to him THERE, which is when he is most likely to use it: an
  //     operator who does not want the echo should not have to transmit first to hide it.
  //   - TX meters here are the unpinned variant — nothing at all on receive — so that entry
  //     says when it has something to show rather than looking dead.
  const cwDspFuncs = CW_DSP_FUNCS.filter((f) => snap.radio[f.key] != null)
  const canRxDsp = snap.radio.nrLevel != null || snap.radio.agc != null
  // The SUB row rides the RX DSP box too (see `hasSubRow`), so a radio drawing one has something
  // behind that box even when it reports no NR/AGC — and its ⊞ entry must not say otherwise.
  const subRowHere = subRowShown({ catOk, receivers: snap.radio.receivers })
  // THE BOXES (2026-10-07): what each box on screen shows, none where the window lends them nothing
  // (Phone's rule), each named for what it shows.
  // Once per screen across the cockpit and the dashboard rail beside it: a box gives way to the rail (App).
  const entries = panels && boxes ? boxEntries(CW_PANELS, panels.layout, panels.stateOf, boxes.rail?.shows) : {}
  const labels = { ...cwPanelLabels(), ...boxLabels(entries) }
  // IN THE FRAME THE SPOTS FEED AND THE LAST CONTACTS SHIP SHOWN, where the record says
  // nothing (PhoneCockpit `withFrameStock`): a tick the operator made is the record's and wins; nothing is written.
  const withFrameStock = <A extends Pick<PanelLayoutApi<CwPanelId>, 'stateOf' | 'setPanelState' | 'layout'>>(api: A): A =>
    framed
      ? { ...api, stateOf: (id: CwPanelId) => (api.layout.state[id] == null && FRAME_STOCK_ON.includes(id) ? 'docked' : api.stateOf(id)) }
      : api
  // The Stats pane where the record says nothing: on where there is room (CallStatsPane `withStatsRoom`).
  const statsRoom = useStatsRoom()
  // An unassisted contest entry at the station: it decodes no CW, so its read carries no copy,
  // speed, calls, report or name, and the Decode pane says why in place of the copy (the Copilot
  // pane too, where it would promise decoded calls). Nothing drawn from the read, the turn cue
  // included, has anything to show then either.
  const [unassisted, setUnassisted] = useState(false)
  // Whether the turn cue can show at all: the AI decoder on, the Decode pane shown (the record read
  // as the host below reads it) and no unassisted entry. Its ⊞ entry says so while it cannot.
  const cueHere = (snap.aiCw?.enabled ?? false) && !unassisted && (!panels || panels.stateOf('decode') !== 'removed')
  // THE BOARD IN USE (features/widgets/boardHost): this screen's place shows a board of the operator's own once one is
  // picked; until then the factory board, drawn from this window's record as before. The entries of ⊞ Panels that are
  // a pane of the board read and write the board in use (see `useRadioBoardInUse`).
  const radioBoard = useRadioBoardInUse<CwPanelId>({
    screen: 'cw',
    framed,
    onAir: isOnAir(snap.radio),
    contestRunning: fieldDay?.running === true,
    paneOfTick: CW_PANE_OF_TICK,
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
  const host = panels
    ? panelHost(radioBoard.api(withFrameStock(withStatsRoom(panels, statsRoom))), {
        menu: CW_MENU,
        side: [],
        main: 'decode',
        labels,
        notes: {
          scopeCtl: civScope || flexScope ? undefined : NO_NATIVE_SCOPE_REASON,
          dsp: cwDspFuncs.length > 0 ? undefined : NO_DSP_FUNCS_REASON,
          rxdsp: canRxDsp || subRowHere ? undefined : NO_DSP_LEVELS_REASON,
          sent: sent.length > 0 ? undefined : NOTHING_SENT_REASON,
          txmeters: TX_METERS_WHEN,
          turnCue: cueHere ? undefined : t('cw.panel.turnCue.note'),
        },
        // Spots and Needed ship unticked: the stock ⊞ button must not read "2 hidden" (Phone's rule).
        shipsHidden: framed ? (CW_PANELS.defaultRemoved ?? []).filter((id) => !FRAME_STOCK_ON.includes(id)) : CW_PANELS.defaultRemoved,
      })
    : null
  const shown = (id: CwPanelId) => (host ? host.shown(id) : true)
  // The pane's own ✕ — the SAME setPanelState the ⊞ tick makes (panelHost.closeProps).
  const closeProps = (id: CwPanelId) => (host ? host.closeProps(id) : {})
  // A CW-keyer failure surfaced by the radio loop (e.g. the rig rejected CAT send_morse).
  const [keyerError, setKeyerError] = useState<string | null>(null)
  // The operator's own paddle took over from Nexus's CW (Nexus's Flex client): the rest of the
  // message was dropped. Information, not a failure: it reads as a notice until the next send.
  const [paddleTookOver, setPaddleTookOver] = useState(false)
  const [leftOut, setLeftOut] = useState('')
  // --- CW copilot: decoded-call chips only (Expert). The Guided/Expert selector + its bar were
  //     removed to reclaim vertical space for the decode transcript (operator ask). ---
  const [cand, setCand] = useState<{ call: string; best: boolean }[]>([])
  const [guide, setGuide] = useState<{
    workedCall: string | null
    rst: string | null
    name: string | null
  }>({
    workedCall: null,
    rst: null,
    name: null,
  })
  // THE TURN CUE's read: whose turn it is and what fits, from the station (`turn` in the CW read).
  const [turn, setTurn] = useState<CwTurn | null>(null)
  // True once the operator sets WPM by hand → stop auto-matching to the decoded speed.
  const wpmTouched = useRef(false)
  // F-key macros come from the ACTIVE named CW profile (Settings ▸ CW). A rotating
  // operator can switch profiles right here in the cockpit bar; an empty profile falls
  // back to the built-in defaults — which swap to the Field Day set (with the {EXCH}
  // exchange tokens) while FD mode is on. The settings as they were when the view opened,
  // for display only: the switcher saves through the patch seam, never from this copy.
  const [cwSettings, setCwSettings] = useState<Settings | null>(null)
  // Models whose CAT CW keyer is UNPROVEN and cannot report its own failure. Fetched from the
  // backend, which owns the rule (`rigmodels::cat_cw_unproven_rig_models`) — the SAME list
  // Settings ▸ CW reads, never a second copy here: membership changes as backends are fixed
  // upstream, and two sources of truth is how the two surfaces come to disagree about a radio.
  // Empty = rule unread (built without the `radio` feature, or the command failed), and no
  // caution is shown — an unreadable rule must not warn an operator off a keyer that works.
  const [catCwUnproven, setCatCwUnproven] = useState<number[]>([])
  const [profiles, setProfiles] = useState<
    { name: string; macros: { key: string; label: string; text: string }[]; esmRoles?: EsmRoleMap }[]
  >([])
  const [activeProfile, setActiveProfile] = useState(0)
  // A park activation running: the built-in keys are the POTA set's. Read from the snapshot, so an
  // activation started or stopped with the cockpit open changes the keys at once. A paused one
  // (taken up at launch, not yet confirmed) tags nothing, so it keys the home set.
  const parkActivation =
    snap.activation?.program === 'POTA' && !!snap.activation.reference && snap.activation.restored !== true
  useEffect(() => {
    if (!active) return
    let alive = true
    void getSettings()
      .then((s) => {
        if (!alive) return
        setCwSettings(s)
        setProfiles(s.macros?.cwProfiles ?? [])
        setActiveProfile(s.macros?.activeCwProfile ?? 0)
      })
      .catch(() => {})
    void getCatCwUnprovenRigModels()
      .then((m) => {
        if (alive && Array.isArray(m)) setCatCwUnproven(m)
      })
      .catch(() => {})
    return () => {
      alive = false
    }
    // Re-read on a radio switch too: the flat rig fields (model, connection, baud, CI-V switch) are
    // the ACTIVE radio's, and the scope toolbar's Icom hint reads them (`icomScopeCure`).
  }, [active, snap.activeRadioId])
  // During a contest, a profile on the built-ins shows the contest's own profile when an edit made
  // one (`cwShownProfile`); everywhere else the active profile.
  // A blank event is ARRL Field Day, as everywhere else.
  const contestProfile = fieldDay ? contestShortName(fieldDay.event || 'arrlfd') : null
  const shownProfile = cwShownProfile(profiles, activeProfile, contestProfile)
  const profileMacros = profiles[shownProfile]?.macros
  // Typed as CwMacro[] so the row renderer reads ONE shape: a profile macro's label is the
  // operator's own words, a built-in's is either on-air shorthand or a catalog key.
  // ⭐ WHICH CONTEST IS RUNNING decides the built-in set: Field Day's own `CQ FD` is right
  // for the two Field Day events and wrong on the air in every other contest. Among those,
  // the exchange says whether the set sends a report: the strip's received slots, the same
  // `rst` slot it fills 599 into.
  const builtIn = fieldDay
    ? isFieldDay(fieldDay.event)
      ? CW_CONTEST_SETS.fieldDay
      : fieldDay.receives?.some((f) => f.kind === 'rst')
        ? CW_CONTEST_SETS.report
        : CW_CONTEST_SETS.noReport
    : parkActivation
      ? CW_POTA_SET
      : DEFAULT_MACROS
  // …and as many keys as Settings ▸ CW ▸ Macro keys shows: 8, 12 or 16 (`cwVisibleMacros`). A
  // key past the count is kept in the profile, hidden, and is never sent by a key or a press.
  // Memoised: the list is a new array otherwise, and the reply previews refetch on its identity.
  const cwCount = macroCount(cwSettings?.macros?.cwMacroCount)
  const macros: CwMacro[] = useMemo(
    () => cwVisibleMacros(profileMacros && profileMacros.length ? profileMacros : builtIn, cwCount),
    [profileMacros, builtIn, cwCount],
  )
  // Switch the active macro profile from the cockpit (optimistic) and persist it — the index
  // alone, over the live settings. Saving the view's copy with the index merged in wrote every
  // field changed since the view opened back to what it was, the dial the operator had tuned
  // to among them (and the radio loop then retuned the rig there).
  const switchProfile = (i: number) => {
    setEditing(null)
    setActiveProfile(i)
    void patchSettings((s) => ({ macros: { ...s.macros, activeCwProfile: i } }))
      .then((s) => onSnap?.(s))
      .catch(() => pushToast(t('cw.macroProfile.failed'), 'error'))
  }
  const macrosRef = useRef(macros)
  macrosRef.current = macros
  // The log strip's RST Sent, which `{RST}` keys (the engine holds it: `set_cw_rst_sent`). Set
  // only once the engine has it, so the previews below are asked again after it does.
  const [rstSent, setRstSent] = useState('')
  const rstPushed = useRef<string | null>(null)
  const onMacroFields = ({ rstSent: rst }: { rstSent: string }) => {
    if (rst === rstPushed.current) return
    rstPushed.current = rst
    void setCwRstSent(rst)
      .catch(() => {})
      .then(() => setRstSent(rst))
  }
  // Reply preview: the exact text each F-key WILL send (macros expanded with the worked
  // call and the strip's RST Sent). Refetched from the backend when either changes — cheap.
  const [previews, setPreviews] = useState<Record<string, string>>({})
  useEffect(() => {
    let alive = true
    Promise.all(
      macros.map((m) =>
        previewCw(m.text)
          .then((p) => [m.key, p] as const)
          .catch(() => [m.key, m.text] as const),
      ),
    ).then((entries) => {
      if (alive) setPreviews(Object.fromEntries(entries))
    })
    return () => {
      alive = false
    }
  }, [guide.workedCall, macros, rstSent])
  useEffect(() => {
    if (!active) return
    const tick = (owns: () => boolean) =>
      cwDecode(sensitivityRef.current)
        .then((d) => {
          if (owns()) {
            setDecoded({ text: d.text, pending: d.pending ?? '', wpm: d.wpm })
            setSent(d.sent)
            setKeyerError(d.keyerError)
            setPaddleTookOver(d.paddleTookOver === true)
            setLeftOut(d.leftOut ?? '')
            setUnassisted(d.unassisted === true)
            setCand(d.candidates)
            setGuide({
              workedCall: d.workedCall,
              rst: d.rst,
              name: d.name,
            })
            setTurn(d.turn ?? null)
          }
        })
        .catch(() => {})
    // Poll the decoded transcript often — the Rust streaming decoder updates every ~20 ms, so a
    // slow poll is pure display lag (the "desktop lags the web decoder" report). 200 ms ≈ 5 Hz
    // keeps copy near real-time without hammering the command channel. Single-flight (#335):
    // `cw_decode` takes the engine mutex, so a tick skips while the last read is still out.
    return pollSingleFlight('cw decode', 200, tick)
  }, [active])
  // Initialize the keyer toggle from the engine's ACTUAL setting (the snapshot is the source
  // of truth) — not a hard-coded 'cat'. A stale local default showed CAT while the backend was
  // on Soundcard, so CW silently went to USB (Soundcard keying = rig in a DATA submode) with no clue why.
  const [keyer, setKeyer] = useState<'cat' | 'soundcard' | 'winkeyer' | 'serial'>(
    () => (snap.radio.cwKeyer as 'cat' | 'soundcard' | 'winkeyer' | 'serial') || 'cat',
  )
  // The scope's click/box math needs a CW-CLASSIFIED mode string, so a click zero-beats instead
  // of carrier-snapping and the box centres on the dial — with the SIGN of the side the rig is
  // really on: for the soundcard keyer, the band rule (see `cwScopeSideSign`).
  const scopeMode = cwScopeSideSign(keyer, snap.radio.dialMhz, snap.radio.sideband || 'USB') < 0 ? 'CW-L' : 'CW'
  // THE SCOPE'S FILTER EDGE: the ± stepper's own write and range, grabbable only where the rig
  // REPORTS its width, CAT is up, and this window is the station's own (the Remote page's scope is
  // click-only). Never on the soundcard keyer: the rig is then in a DATA mode, whose filter is
  // FT8's — and its passband is an SSB one, so the scope draws none rather than a CW-shaped lie.
  // Held, like tuning, while anything transmits — the rig's own PTT included.
  const soundcardKeyer = keyer === 'soundcard'
  const rigInData = (snap.radio.rigMode ?? '').toUpperCase().startsWith('PKT')
  // …AND BW'S − AND + AND THE TYPED NUMBER BETWEEN THEM UNDER THE SAME CONDITION: Nexus sets no
  // width in a DATA mode, so there they are drawn dead and say why (a live button that does nothing
  // reads as a broken one). The number's dead state also stops its wheel and closes an open box.
  const widthWhy = soundcardKeyer ? t('cw.filter.soundcard.title') : rigInData ? t('cw.filter.data.title') : null
  const passbandEditable = catOk && (filterHz ?? 0) > 0 && widthWhy === null
  const onScopePassband = useScopePassband({
    enabled: passbandEditable && !snap.radio.txBusyReason && !snap.radio.transmitting && snap.radio.rigKeyed !== true,
    limits: PASSBAND_LIMITS.cw,
    send: (hz) => {
      filterWidth.forget()
      return setFilterWidth(hz)
    },
    onSnap,
    onError: () => pushToast(t('cw.filter.failed'), 'error'),
  })
  // Keep it in sync if the backend value changes (or arrives after first render).
  useEffect(() => {
    if (snap.radio.cwKeyer) setKeyer(snap.radio.cwKeyer as 'cat' | 'soundcard' | 'winkeyer' | 'serial')
  }, [snap.radio.cwKeyer])
  // The four back-end descriptions, read once per render — the select wears the SELECTED
  // one's and each <option> wears its own.
  const keyerHelpText = keyerHelp()
  // CAT KEYING IS UNPROVEN ON THIS RADIO (field report 2026-08-28, Yaesu FTX-1: "Try send a cw,
  // never went to tx"). The rig's Hamlib backend reports success whether or not it keyed, so the
  // keyer-error banner below can never light for this fault — the operator is told UP FRONT
  // instead. Read off the LIVE `keyer` state, not the saved setting, because this header switch
  // is where a backend gets changed without Settings ever being opened.
  const catCwUnprovenHere =
    keyer === 'cat' && !!cwSettings && catCwUnproven.includes(cwSettings.rigModel)
  const [text, setText] = useState('')
  // #286 — HIS CALL, editable. `!` in a macro is expanded by the ENGINE from its active peer
  // (`Engine::expand_cw`), and `selectPeer` is the one setter (a decoded chip and a spot handoff
  // use it too). The field shows that call — a decode fills it — and an overtype commits through
  // the same `selectPeer` on Enter, on blur, or just before a macro sends, so "type the call, press
  // F2" keys the TYPED call and never the stale one. Nothing here keys the rig on its own.
  //
  // ⭐ HIS CALL AND THE LOG STRIP'S CALL ARE ONE FIELD, shown twice (RTTY's shape). The strip bound
  // its call to the contest session and never to the peer, so a call typed only in the strip was
  // not the call the F-keys keyed: they keyed His Call, the last station or none. Now a call the
  // strip reports (typed, or a spot handoff's prefill; a logged contact's clear is below) is an
  // edit of His Call, committed like one before the next send; and His Call, settled, is what the
  // strip shows (`cwLive`). DEBOUNCED as RTTY's is: the strip spends a callbook lookup on a call
  // it is given, so typing K, K9, K9A… waits out the typing. A call that arrives whole is settled
  // at once.
  //
  // ⭐ UNTIL A STATION IS WORKED OR A CALL IS TYPED, THE DECODER'S BEST GUESS FILLS THE ONE FIELD,
  // shown unconfirmed in the strip and committed like a typed call before a send: the F-keys send
  // it unless it is corrected first. Untouched, it follows a better guess. A station worked, a
  // spot handoff or a chip pick replaces it at once, so it is never an edit (`hisCallEditing`),
  // which would hold the field against them. Once a call is typed in either box, or Start is pressed
  // on the guess (the strip reports it as it does a typed call), the guess stays out until the strip
  // is cleared for the next contact (logged, or its ✕). The calls of the
  // contact cleared, the one in the field and the decoder's guess then, most often both the
  // station just logged, are not offered again, nor taken back when the call just sent reaches
  // the decode poll after the strip was cleared.
  const [hisCallDraft, setHisCallDraft] = useState('')
  const hisCallEditing = useRef(false)
  // The field is the decoder's to fill: holding its guess, or empty for the next one.
  const guessing = useRef(true)
  const best = cand.find((c) => c.best)?.call ?? null
  const [spent, setSpent] = useState<string[]>([])
  const offered = best && !spent.includes(best) ? best : null
  const hisCallRef = useRef({ draft: '', worked: null as string | null, best: null as string | null })
  hisCallRef.current = { draft: hisCallDraft, worked: guide.workedCall, best }
  const [settledHisCall, setSettledHisCall] = useState('')
  const settling = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => {
    const id = setTimeout(() => setSettledHisCall(callsignChars(hisCallDraft)), 500)
    settling.current = id
    return () => clearTimeout(id)
  }, [hisCallDraft])
  // The settle still pending for a call typed must not land after this one: a contact logged
  // within half a second of typing its call put that call back, and the strip, holding none,
  // reported its own empty box as the operator's.
  const setCallNow = (call: string) => {
    clearTimeout(settling.current)
    setHisCallDraft(call)
    setSettledHisCall(call)
  }
  useEffect(() => {
    // A station worked takes the field, from the guess too. None, or the contact just cleared,
    // leaves it the decoder's.
    const worked = guide.workedCall
    if (hisCallEditing.current || (guessing.current && (worked == null || spent.includes(worked)))) return
    guessing.current = false
    setCallNow(worked ?? '')
  }, [guide.workedCall])
  useEffect(() => {
    if (guessing.current) setCallNow(offered ?? '')
  }, [offered])
  const onStripCall = (call: string) => {
    hisCallEditing.current = true
    guessing.current = false
    setCallNow(call)
  }
  // The strip was cleared for the next contact: the field is the decoder's again. The station
  // still worked is dropped at the next send, as it was when the emptied field was an edit.
  const onStripReset = () => {
    const { draft, best: guess } = hisCallRef.current
    hisCallEditing.current = false
    guessing.current = true
    setSpent([callsignChars(draft), guess ?? ''].filter(Boolean))
    setCallNow('')
  }
  // The call the engine last took from this cockpit; null while a pick is out, or after one that failed.
  const handedOver = useRef<string | null>('')
  const pickPeer = async (call: string) => {
    handedOver.current = null
    const s = await selectPeer(call || null)
    handedOver.current = call
    if (s) onSnap?.(s)
  }
  // Rejects when the engine did not take the call: a send then does not go out. Nothing is asked, and
  // nothing waits, while the engine is known to hold this call: taken from here, and in its own report.
  const commitHisCall = async (raw?: string) => {
    hisCallEditing.current = false
    const call = callsignChars(raw ?? hisCallRef.current.draft)
    // A guess sent is the call from then on; an empty field stays the decoder's.
    if (call) guessing.current = false
    setHisCallDraft(call)
    if (call !== handedOver.current || call !== (hisCallRef.current.worked ?? '')) await pickPeer(call)
  }
  // Esc, Stop TX and TX Off, counted: a send still waiting for its pick when one is pressed never goes.
  const stopsPressed = useRef(0)
  // Sidetone pitch — local for instant marker response; persisted via set_cw_keyer.
  const [pitch, setPitch] = useState(pitchHz)
  useEffect(() => setPitch(pitchHz), [pitchHz])
  // The audio scope window follows the pitch, so the signal being zero-beat is mid-screen
  // whatever pitch the operator runs (it used to be a fixed 300–1100, centered on 600 only).
  // Filter frames the rig's filter round it and Pitch, the default, a wider window round it; Std
  // and Full show the band as the waterfalls do.
  const [audioSpan, setAudioSpan] = useState<CwAudioSpan>(() => coerceCwAudioSpan(surfaceGet(CW_SCOPE_SPAN_KEY)))
  const cwView = cwAudioView(audioSpan, pitch, filterHz)
  // The Pitch chip's tooltip names the window it would show at the pitch now.
  const cwPitchWin = cwPitchView(pitch)
  // The audio view's span: Filter (the rig's filter round the pitch), Pitch (wider, round the pitch,
  // the default), or the waterfalls' Std and Full views. Display only: the click maps through whichever window is shown. They stand at the start of
  // the scope's own toolbar strip: a row of their own took its height out of the picture, which sits at
  // the panel's floor at 1024x768. Hidden on a native RF row only, where an audio span means nothing. A
  // radio with its own scope whose rows are the sound card's (an FT-710 without its SCU-LAN10 link)
  // draws audio like any other radio, so the operator can widen it there too.
  // In Both the audio view stands under the radio's scope, and its chips go with it.
  const audioShown = !nativeRf || stacked
  // The audio is what came through the RADIO's filter, so in Pitch, Std and Full, where the window is wider
  // than that filter, the rest of the window is the filter's stopband and can never show a signal.
  // Say so, or a 500 Hz filter reads as a scope that will not zoom out. Never in Filter: that view
  // frames the filter by design, and saying so there would be noise.
  const filterLimits =
    audioShown && audioSpan !== 'filter' && filterHz != null && filterHz > 0 && filterHz < cwView.hiHz - cwView.loHz
  const audioSpanChips =
    audioShown ? (
      <div
        className="ph-span"
        role="group"
        aria-label={t('cw.scope.span.aria')}
        // In Both the chips sit in the audio pane's head, and the filter note rides them as their
        // tooltip rather than as a line that would wrap the head onto three rows.
        title={stacked && filterLimits ? t('cw.scope.filterLimit', { hz: filterHz }) : undefined}
      >
        {CW_AUDIO_SPANS.map((id) => (
          <button
            key={id}
            type="button"
            className={`theme-chip${audioSpan === id ? ' active' : ''}`}
            aria-pressed={audioSpan === id}
            title={
              id === 'filter'
                ? t('cw.scope.span.filter.title')
                : id === 'pitch'
                  ? t('cw.scope.span.pitch.title', { lo: cwPitchWin.loHz, hi: cwPitchWin.hiHz })
                  : id === 'std'
                    ? t('cw.scope.span.std.title', { lo: WF_F_MIN, hi: WF_STD_HI })
                    : t('cw.scope.span.full.title', { lo: WF_F_MIN, hi: WF_F_MAX })
            }
            onClick={() => {
              setAudioSpan(id)
              surfaceSet(CW_SCOPE_SPAN_KEY, id)
            }}
          >
            {id === 'filter'
              ? t('cw.scope.span.filter.label')
              : id === 'pitch'
                ? t('cw.scope.span.pitch.label')
                : id === 'std'
                  ? t('cw.scope.span.std.label')
                  : t('cw.scope.span.full.label')}
          </button>
        ))}
      </div>
    ) : null
  // ONE ROW OVER THE PICTURE on a laptop-wide window (md, under 1600 px): the scope's own toolbar, with the span
  // controls at its start, stands in the title row, and its set-once controls behind its ⚙ (PhoneScope `oneRow`);
  // HiDef, the zero beat and the S reading stay in the row. Not in Both, whose halves carry toolbars of their own.
  const scopeOneRow = framed && laptopWide && !stacked && !scopeCompact
  // An Icom whose own wide scope is one setting away (`icomScopeCure`): the audio view is all an
  // operator on Hamlib ever sees, with nothing saying the radio's panadapter can be drawn here.
  const scopeCure = !nativeRf && cwSettings ? icomScopeCure(cwSettings) : null
  const settingsLink = (where: string) =>
    onOpenSettings ? (
      <button type="button" className="settings-linkbtn" onClick={() => onOpenSettings(where)} />
    ) : (
      <strong />
    )
  const cureWords = scopeCure
    ? scopeCure === 'native-off'
      ? t('cw.scope.nativeHint.civOff.plain')
      : t('cw.scope.nativeHint.baud.plain')
    : undefined
  const scopeToolbar = (
    <>
      {audioSpanChips}
      {filterLimits && !stacked && (
        <span className="ph-scope-sub ph-scope-note" role="status" title={t('cw.scope.filterLimit', { hz: filterHz })}>
          {t('cw.scope.filterLimit', { hz: filterHz })}
        </span>
      )}
      {scopeCure && !scopeOneRow && (
        <span className="ph-scope-sub">
          {scopeCure === 'native-off' ? (
            <T k="cw.scope.nativeHint.civOff" tags={{ link: settingsLink('rig-advanced') }} />
          ) : (
            <T k="cw.scope.nativeHint.baud" tags={{ link: settingsLink('rig-control') }} />
          )}
        </span>
      )}
      {/* In the one-row head the sentence has no room and its link would be cut off with it: the link alone, whose
          tooltip and name are the sentence. */}
      {scopeCure && scopeOneRow && onOpenSettings && (
        <button
          type="button"
          className="settings-linkbtn"
          title={cureWords}
          aria-label={cureWords}
          onClick={() => onOpenSettings(scopeCure === 'native-off' ? 'rig-advanced' : 'rig-control')}
        >
          {t('cw.scope.nativeHint.short')}
        </button>
      )}
    </>
  )
  // The RF span chips, the one control of the radio's span, with what they say under them.
  const rfZoomRow = (
    <div className="ph-span" role="group" aria-label={t('cw.rfZoom.aria')}>
      {/* Side by side on a short window, the radio's half is too narrow for seven chips beside its
          title: the same choice, as one select. */}
      {stacked && !stackFits ? (
        <select
          className="theme-chip"
          aria-label={t('cw.rfZoom.aria')}
          title={rfSpan.title()}
          value={rfSpan.id}
          onChange={(e) => {
            const sp = rfOffered.find((x) => x.id === e.target.value)
            if (sp) setRfSpan(sp)
          }}
        >
          {rfOffered.map((sp) => (
            <option key={sp.id} value={sp.id}>
              {sp.label()}
            </option>
          ))}
        </select>
      ) : rfOffered.map((sp) => (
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
      {bandFit && onlyPart(scopeFeed, bandFit) && (
        <span className="ph-scope-sub" role="status" title={t('cw.rfZoom.band.partial')}>
          {t('cw.rfZoom.band.partial')}
        </span>
      )}
      {slowScope && (
        <span className="ph-scope-sub" role="status" title={t('scope.slow.hint')}>
          {t('scope.slow.hint')}
        </span>
      )}
    </div>
  )
  const changePitch = (v: number) => {
    const p = Math.max(300, Math.min(1200, Math.round(v)))
    setPitch(p)
    onPitch?.(p)
    void setCwKeyer(keyer, p).then((s) => s && onSnap?.(s))
  }

  // Debounced persist. The live change always goes out immediately; the SAVE lands once the
  // operator stops moving (slider drag and PgUp/PgDn autorepeat both fire continuously, and
  // each save fsyncs the whole settings file). `persist: false` is the decoder's automatic
  // speed-match — it should track the station being worked WITHOUT overwriting the operator's
  // own stored speed. SF ticket #2.
  const wpmCommit = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const changeWpm = (w: number, persist = true) => {
    const v = Math.max(WPM_MIN, Math.min(WPM_MAX, Math.round(w)))
    setWpm(v)
    // A refused speed goes back to what the keyer reports: the read-back moves the slider only
    // when its value changes, and a refusal changes nothing.
    void setCwWpm(v, false).catch((e) => {
      const rb = snap.radio.cwWpm
      if (rb != null) setWpm(rb)
      showWhenDriving(e)
    })
    if (!persist) return
    clearTimeout(wpmCommit.current)
    wpmCommit.current = setTimeout(() => void setCwWpm(v, true).catch(showWhenDriving), 600)
  }
  // The F-key last sent from here, for the turn cue's "send it again".
  const lastKeyRef = useRef<string | null>(null)
  // Live snapshot ref so the keyboard handler (bound once, `[]` deps) reads the CURRENT
  // TX-allowed privilege state through send() — not whatever existed at mount.
  const snapRef = useRef(snap)
  snapRef.current = snap
  // ⭐ ENTER SENDS MESSAGE in this cockpit's contest strip (`features/esmHost.ts`). The set is the
  // one the F-keys send, with the active profile's own step mapping over the built-in layout's;
  // the guards are read at the press; and the send is the F-keys' own path but for the re-arm:
  // His Call becomes the strip's call before the send that may expand `!` to it, and
  // `sendCwArmed` refuses while TX is off where `sendCw` would turn it on (rule 5).
  // A profile on the built-in sets sends their steps, as Settings shows them: a mapping is the
  // profile's only while it has keys of its own, and the one an earlier Reset left is not read.
  const roles = esmRoles(
    cwBuiltInRoles(macros),
    profileMacros && profileMacros.length ? profiles[shownProfile]?.esmRoles : undefined,
  )
  // CW SPEED MATCH: an answer is marked as one only while the switch is on, so with it off every
  // send goes to the engine exactly as before. The engine decides the speed (and falls back to
  // the operator's own without a fresh measurement of the station being worked).
  const speedMatchOn = !!speedMatch?.on
  const speedMatchRef = useRef({ on: speedMatchOn, roles })
  speedMatchRef.current = { on: speedMatchOn, roles }
  const esm = useEsmHost({
    cockpit: 'cw',
    on: !!esmSetting?.on && !!fieldDay,
    callOnce: !!esmSetting?.callOnce,
    roles,
    slots: macros,
    guards: () => ({
      cockpit: 'cw',
      txEnabled: snapRef.current.radio.txEnabled,
      txAllowed: snapRef.current.radio.txAllowed,
      lockWords: txOtherDialWords(snapRef.current.radio),
      clockRepair: snapRef.current.radio.clockRepairTxHeld === true,
    }),
    send: async ({ role, text, call }: EsmMessage) => {
      const stops = stopsPressed.current
      try {
        await commitHisCall(call)
        if (stops !== stopsPressed.current) return t('client.refused.stopped')
        if (speedMatchRef.current.on && role !== 'cq') await sendCwArmed(text, true)
        else await sendCwArmed(text)
        return null
      } catch (e) {
        return e instanceof Error ? e.message : String(e)
      }
    },
  })
  // The keyboard handler is bound once: it reads the host through this.
  const esmRef = useRef(esm)
  esmRef.current = esm
  const esmLit = esmLitKeys(esm.preview)
  // `line`, not `t` — the catalog lookup is `t()` in every migrated file, so a parameter by
  // that name would shadow it here and nowhere else.
  //
  // It answers false when the line was refused here, and otherwise whether the station took it, for
  // the send field and the macro editor's Send once, which keep the operator's text when it did not:
  // the call failed, or the engine refused the message (`taken` false: a clock repair holding TX, a
  // keyer that will not take it). An older station does not say, and counts as having taken it.
  const send = (line: string, key: string | null = null): false | Promise<boolean> => {
    if (!line.trim()) return false
    // The engine blocks keying outside privileges anyway; surface why up front.
    if (!snapRef.current.radio.txAllowed) {
      const radio = snapRef.current.radio
      pushToast(radio.txRefusal ?? txOtherDialWords(radio) ?? t('cw.send.txLocked'), 'info', TX_LOCK_TOAST_MS)
      return false
    }
    // The turn cue's "send it again" names the key last sent (none after typed text).
    lastKeyRef.current = key
    // #286: the call in His Call lands BEFORE the send that may expand `!` to it, however it came there.
    const stops = stopsPressed.current
    const committing = commitHisCall()
    // Through the ref: the keyboard handler is bound once and calls the first render's `send`.
    const answer =
      speedMatchRef.current.on && cwSendsAnswer(speedMatchRef.current.roles, key, line)
    return withErrorToast(async () => {
      await committing
      if (stops !== stopsPressed.current) return null
      return answer ? sendCw(line, true) : sendCw(line)
    }, t('cw.send.failed')).then((s) => s !== null && s?.taken !== false)
  }
  /** One F-key macro, from its button or the editor's Send once: `send()` and Enter Sends
   *  Message hearing the key, as the F-key itself does. */
  const sendMacro = (m: { key: string; text: string }): false | Promise<boolean> => {
    const sent = send(m.text, m.key)
    esm.noteKey(m.key)
    return sent
  }
  const sendTyped = () => {
    const sent = send(text)
    if (!sent) return
    // Emptied at once, so a second Enter sends nothing twice; not taken, the text comes back, before
    // whatever was typed since.
    setText('')
    void sent.then((taken) => {
      if (!taken) setText((now) => (now ? `${text} ${now}` : text))
    })
  }
  const abort = () => {
    stopsPressed.current++
    // Stop the CW keyer AND drop any tune carrier / stray PTT — a true stop-everything (Esc).
    void stopCw()
    void haltTx()
    // …and for Enter Sends Message, what went out to the call in the strip counts as not sent.
    esm.noteStop()
  }

  // ── THE MACRO EDITOR (RTTY's and PSK's, `MacroEditor.tsx`, through `CwMacroEditor.tsx`) ──────
  // Opened by a key's ✎, a right-click on the key, or Ctrl+Shift with its F-key; none of them
  // sends. It edits the key AS THE DOCK SHOWS IT: the active profile's key, or, on a profile with
  // no keys of its own, the built-in set the dock shows (the running contest's or Field Day's
  // during one, the everyday set otherwise).
  //
  // SAVE writes THE STORE SETTINGS ▸ CW ▸ MACROS EDITS: the active profile's keys,
  // `settings.macros.cwProfiles[activeCwProfile]`, over the profiles the backend holds at that
  // moment, through the dock's own narrow save (`set_cw_macros`, in the settings patch queue) and
  // NEVER the settings form, which advances the TX gate generation, revokes Remote actuation and
  // clears the FT queues. A profile on
  // the built-ins becomes the operator's own set first, the keys the dock showed with this one
  // changed (`withCwEntry`, which also keeps the Enter Sends Message steps it was sending); during
  // a contest that set goes into a profile named for the contest instead (`withCwDockEntry`), so the
  // everyday profile stays on the built-ins. Neither save touches the CW queue, so an over on the
  // air keeps keying through it.
  //
  // SEND ONCE sends the editor's message through `sendMacro`, the key's own path: `send()`'s
  // licence check, the His Call commit, `send_cw` and the engine's every gate behind it, and its
  // tokens expanded there exactly as the key's are. The saved key is not touched. The editor
  // closes once the engine has taken the message, so ONE Send once is in flight at a time
  // (`sendingOnce`): a second press while the engine answers would key the message twice.
  const [editing, setEditing] = useState<string | null>(null)
  const editingRef = useRef(editing)
  editingRef.current = editing
  /** The editor a Send once is in flight from (its `editorSeq`), or null. */
  const sendingOnce = useRef<number | null>(null)
  /** Counts the editor's openings, so a Send once answered late never closes a later one. */
  const editorSeq = useRef(0)
  const [editorFocus, setEditorFocus] = useState<MacroEditorFocus>('title')
  const [editorLeft, setEditorLeft] = useState(0)
  const [savingMacros, setSavingMacros] = useState(false)
  const dockRef = useRef<HTMLDivElement | null>(null)
  const ownKeys = !!(profileMacros && profileMacros.length)
  const builtInStored = builtIn.map(cwStoredBuiltIn)
  /** The built-in a key would show here: the set's own for F1–F8, an empty key past them. */
  const builtInOf = (key: string) => builtInStored.find((b) => b.key === key) ?? { key, label: '', text: '' }
  /** A key as the shared surface reads it. Its caption is the one the dock has always shown (a
   *  key of the operator's with no label shows its F-key name), and a key with neither label nor
   *  message is empty, so a click opens its editor. `custom`: the key is not the built-in the dock
   *  would show here without the profile's keys, so Reset this button has something to put back. */
  const slotOf = (m: CwMacro): MacroSlot => {
    const stock = builtInOf(m.key)
    return {
      key: m.key as MacroKey,
      label: m.labelKey ? t(m.labelKey) : m.label || (m.text.trim() ? macroSlotName(m.key) : ''),
      text: m.text,
      custom: ownKeys && (stock.label !== (m.label ?? '') || stock.text !== m.text),
    }
  }
  /** The same key as its editor opens it: its own label, never the F-key name standing in for one. */
  const editorSlotOf = (m: CwMacro): MacroSlot => ({ ...slotOf(m), label: m.labelKey ? t(m.labelKey) : (m.label ?? '') })
  const openEditor = (key: string, focus: MacroEditorFocus = 'title') => {
    // Layout units (`offsetLeft`, against the dock — the key's nearest positioned ancestor), so
    // the app's zoom cancels out; the editor clamps itself against the dock's right edge.
    const el = dockRef.current?.querySelector<HTMLElement>(`[data-cw-macro="${key}"]`)
    setEditorLeft(el?.offsetLeft ?? 0)
    setEditorFocus(focus)
    editorSeq.current += 1
    setEditing(key)
  }
  const closeEditor = () => {
    const key = editing
    setEditing(null)
    // The caret goes back to the key the editor was opened from, not to the top of the page.
    if (key) {
      const back = dockRef.current?.querySelector<HTMLElement>(`[data-cw-macro="${key}"] .cw-macro`)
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
  const writeKey = async (key: string, entry: { label: string; text: string }) => {
    setSavingMacros(true)
    const out: { saved: { profiles: CwProfile[]; active: number } | null } = { saved: null }
    // In this window's settings queue, read and write together: a profile switch or any other
    // patch started first is written before this read, and none started after can write an older
    // copy back over the key.
    const after = await withErrorToast(
      () =>
        inSettingsQueue(async () => {
          const s = await getSettings()
          const saved = withCwDockEntry(s.macros?.cwProfiles ?? [], s.macros?.activeCwProfile ?? 0, contestProfile, builtInStored, key, entry)
          out.saved = saved
          return setCwMacros(saved.profiles, saved.active)
        }),
      t('cw.macros.saveFailed'),
    )
    setSavingMacros(false)
    // A failed save keeps the editor open with the operator's draft.
    if (!after || !out.saved) return
    setProfiles(after.cwProfiles ?? out.saved.profiles)
    setActiveProfile(after.activeCwProfile ?? out.saved.active)
    closeEditor()
  }
  const saveMacro = (key: string, label: string, text: string) => {
    const m = macros.find((x) => x.key === key)
    if (!m) return
    const was = editorSlotOf(m)
    if (label === was.label && text === was.text) {
      closeEditor()
      return
    }
    // A caption left as the editor showed it stays the key's own; on a built-in key that is the
    // built-in's, stored as Settings stores it rather than in the language on screen.
    const stock = builtInStored.find((b) => b.key === key)
    void writeKey(key, { label: label === was.label && !ownKeys && stock ? stock.label : label, text })
  }
  const resetMacro = (key: string) => {
    const stock = builtInOf(key)
    void writeKey(key, { label: stock.label, text: stock.text })
  }
  // Sent, the editor closes; refused here or by the station, or the `send_cw` call failed, it stays
  // open with the draft, as a failed Save does. A press while one is in flight sends nothing.
  const sendOnce = (key: string, message: string) => {
    if (sendingOnce.current !== null) return
    const sent = macros.some((x) => x.key === key) ? sendMacro({ key, text: message }) : false
    if (!sent) return
    const seq = editorSeq.current
    sendingOnce.current = seq
    void sent.then((ok) => {
      sendingOnce.current = null
      if (ok && editorSeq.current === seq && editingRef.current === key) closeEditor()
    })
  }
  // "Live" is anything the snapshot shows holding the transmitter (`txBusyReason`, the engine's
  // arbiter: CW's queue, a tune, a PTT, any other mode's over) or keying a slot or a tune. It
  // cannot show the LAST word of a CW over, which has left the queue while the keyer still sends
  // it; that is why the idle Esc below still stops the CW keyer.
  const live = !!snap.radio.txBusyReason || snap.radio.transmitting || snap.radio.tuning === true
  const editRef = useRef({ editorOpen: false, live: false, openEditor, closeEditor })
  editRef.current = { editorOpen: editing !== null, live, openEditor, closeEditor }
  const editingMacro = editing ? macros.find((m) => m.key === editing) : undefined

  // ── THE TURN CUE ──────────────────────────────────────────────────────────────────────────
  // For an operator who copies by the decoder: a lamp at the head of the send row saying whose turn
  // it is, the F-key that fits lit, and their speed beside ours. Only where it can show (`cueHere`)
  // and while its ⊞ entry is ticked: one tick hides it for good.
  //
  // ⛔ IT NEVER SENDS. It lights a key, and the key sends only when it is pressed, exactly as it
  // always has; nothing is held back while the lamp says the other station is sending either. With
  // Enter Sends Message running, ESM knows what comes next and lights its own keys, so the lamp says
  // only when ("Your turn · Enter") and lights none.
  const cueShown = cueHere && shown('turnCue')
  const cue = cueShown ? turn : null
  const esmRunning = !!esmSetting?.on && !!fieldDay
  const cueLamp = cue
    ? turnLamp(cue, cueKeys(cue.role, { slots: macros, contest: !!fieldDay, roles, lastKey: lastKeyRef.current }), esmRunning)
    : null
  const cueOn = (key: string) =>
    cueLamp?.glow && cueLamp.keys.includes(key) ? { glow: cueLamp.glow, describedBy: CW_TURN_SUGGEST_ID } : undefined
  const paceNow = cueShown ? paceOf(decoded.wpm, wpm) : null
  // Its sound and its words for a screen reader: each once per over, and never while anything is
  // keyed. The sound only when chosen in Settings; "not sure" and "no reply" only at the fullest
  // announcement setting.
  const keyedNow = live || snap.radio.rigKeyed === true
  const spoken = useRef<{ over: number | null; said: Set<string> }>({ over: null, said: new Set() })
  useEffect(() => {
    if (!cue || !cueLamp) return
    if (cue.state === 'youSend' || cue.over !== spoken.current.over) spoken.current = { over: cue.over, said: new Set() }
    if (cue.state === 'youSend' || keyedNow) return
    const id = `${cue.state}|${cue.hint ?? ''}`
    if (spoken.current.said.has(id)) return
    spoken.current.said.add(id)
    const say = cueLamp.speech
    const read = () => {
      if (say && announceVerbosity !== 'off' && (say.at === 'needed' || announceVerbosity === 'all')) announce(say.text)
    }
    if (cue.state === 'yourTurn' && turnSound && turnEarcon(read)) return // spoken: not said by a screen reader as well
    read()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cue?.state, cue?.hint, cue?.over, keyedNow])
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
  const changeKeyer = (k: 'cat' | 'soundcard' | 'winkeyer' | 'serial') => {
    setKeyer(k)
    void setCwKeyer(k).then((s) => s && onSnap?.(s))
  }
  // Confirm a decoded station as the one we're working: make it the macro/log peer (so the
  // `!` token + logging use it), match our speed to theirs (unless WPM was set by hand), and
  // prefill the log with the read call/RST/name. Never transmits — the operator still keys.
  const workCall = (call: string) => {
    // The pick replaces an edit in progress in either field, or the guess, rather than waiting
    // under it to be overwritten by that edit's commit at the next send.
    hisCallEditing.current = false
    guessing.current = false
    setCallNow(call)
    void pickPeer(call).catch(() => {})
    if (!wpmTouched.current && decoded.wpm >= WPM_MIN) changeWpm(decoded.wpm, false)
    // The log fills continuously from the confirmed worked station (see cwLive on LogEntry) —
    // call now, then RST + name as they're decoded through the QSO.
  }

  // A click-to-work / spot-click handoff (pendingWork) must ARM the macro peer, or the `!` macros
  // would key the previously-selected chip's call on the new station's frequency. Plain selectPeer
  // (NOT workCall) — don't speed-match to the old decoded WPM (a different signal). The log prefill
  // is handled separately by LogEntry.
  useEffect(() => {
    if (pendingWork?.call) {
      void pickPeer(pendingWork.call).catch(() => {})
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingWork?.ts])

  // Keyboard: F1–F8 fire macros (F1–F12 when the dock shows 12 or 16 keys; keys 13–16 have no
  // F-key, `dockMacroKey`, and Shift+F10 is the system's context menu); Esc aborts; PgUp/PgDn nudge speed (±2, Shift ±4). One press of a
  // macro key is one send, and never with Alt, Ctrl or Cmd held (RTTY's guard): a held F3's
  // auto-repeat queued the exchange again on every repeat, and Alt+F4, the window's close,
  // sent F4's macro. A modified key is left to the system; PgUp/PgDn still repeat.
  // Live ref so the document listener (bound once) always reads current state.
  // Esc's ABORT rides the shared capture listener (useEscStop, operator 2026-10-01), so no
  // control on the screen can swallow it; here its default is cancelled, as it always was, and it
  // is checked first so the stop key can never also fire a macro.
  //
  // With the macro editor open, Esc is decided as RTTY's and PSK's is: anything live, it is the
  // abort, editor or no editor; nothing live, it closes the editor and turns nothing off (no
  // `halt_tx`, so TX stays on and Enter Sends Message is not refused after a cancel). It still
  // stops the CW keyer (`stop_cw`) there, because the last word of an over is on the air with
  // nothing the snapshot shows; on an idle keyer that stop has nothing to cut.
  // A Send once the engine has not answered yet counts as live: the editor is still open, and the
  // over it handed over may be about to key.
  useEscStop(true, () => {
    const k = editRef.current
    if (k.editorOpen && !k.live && sendingOnce.current === null) {
      stopsPressed.current++
      void stopCw()
      k.closeEditor()
    } else abort()
  })
  const stateRef = useRef({ wpm, text })
  stateRef.current = { wpm, text }
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const shown = macrosRef.current.map((m) => m.key)
      const chord = macroEditChordKey(e, shown)
      const sendKey = dockMacroKey(e, shown)
      const macro = sendKey ? macrosRef.current.find((m) => m.key === sendKey) : undefined
      if (e.key === 'Escape') {
        e.preventDefault()
      } else if (chord) {
        // Ctrl+Shift with a key's F-key: that key's editor, with the caret in its message. It
        // never sends (`macroEditChordKey` says why the chord is free).
        e.preventDefault()
        if (!e.repeat) editRef.current.openEditor(chord, 'message')
      } else if (macro) {
        // `dockMacroKey` has already left Alt, Ctrl and Cmd to the system.
        e.preventDefault()
        // Not while the editor is open: the caret is in it, as in RTTY and PSK.
        if (!e.repeat && !editRef.current.editorOpen) {
          send(macro.text, macro.key)
          esmRef.current.noteKey(macro.key)
        }
      } else if (e.key === 'PageUp') {
        e.preventDefault()
        wpmTouched.current = true
        changeWpm(stateRef.current.wpm + (e.shiftKey ? 4 : 2))
      } else if (e.key === 'PageDown') {
        e.preventDefault()
        wpmTouched.current = true
        changeWpm(stateRef.current.wpm - (e.shiftKey ? 4 : 2))
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // ── THE PANE REGION (2026-07-30 layout assessment, design3 §3) ───────────────────────
  // Every operator-content block under the scope renders through a CockpitPaneFrame in ONE
  // .cockpit-panes grid; the ⊞ Panels 'removed' gating is unchanged (shown()). TX chrome
  // never enters the region — the F-key macros and the type-ahead send bar live in the
  // pinned .cockpit-txdock, and Tune and Stop TX up in the TX strip.
  //
  // ONLY THE HEADER PAIR IS THE STOP LINE. Stop TX (→ stopCw + haltTx) and Tune render
  // OUTSIDE every ⊞-removable pane and have no id, so no tick can take CW's way to stop off
  // the screen; that is the rule (features/panelState.ts), and Esc reaches the same abort.
  // The macros and the send bar have no id EITHER, and that is this cockpit's own choice
  // rather than a safety constraint — they are SENDERS, and the rule is indifferent to
  // senders (Operate's Tx messages is a hideable one). Said the same way at the dock below.
  //
  // The TX meters ALSO render in the dock and DO have a ⊞ id (`txmeters` is in CW_PANEL_IDS):
  // a readout, not a control, and nothing about the rule turns on where a readout sits.
  //
  // Which panes CAN render right now — the exact conditions that gated them in the old
  // `.cw-lower` JSX, hoisted because the region's column budget (maxCols) depends on them.
  // The four station-conditional ones read the SAME booleans the ⊞ menu was built from
  // (up at the panelHost spec), so the menu cannot claim one thing and the region another.
  // IN THE BOARD FRAME A PANE IS BUILT WHENEVER THE COCKPIT CAN BUILD IT, whatever is ticked: which panes are on
  // the board is the board's alone (the ticks are applied to the board, below at `board`), so a pane a board places
  // is never without its element. `inFrame(tick, can)`: in the frame what the station allows, else the tick's own rule.
  const inFrame = (ticked: boolean, can = true) => (framed ? can : ticked)
  const hasDecodePane = shown('decode')
  const hasSentPane = shown('sent') && sent.length > 0
  const hasScopeCtlPane = shown('scopeCtl') && (civScope || flexScope)
  const hasDspPane = shown('dsp') && cwDspFuncs.length > 0
  const hasRxDspPane = shown('rxdsp') && canRxDsp
  // THE SUB ROW (dual-receiver radios; operator ruling 2026-09-23, "Phone and CW"). The Sub's
  // levels are receive levels, so they ride the RX DSP group's ⊞ id: hide RX DSP and they go
  // with it. Only for a Sub Nexus can command — every other radio draws exactly what it drew —
  // and on the Remote page too, through the station's `radio.subLevel` intent.
  const hasSubRow = subRowHere && shown('rxdsp')
  const hasBandPane = shown('bandActivity') && onWorkSpot != null
  const hasCopilotPane = shown('copilot')
  // THE TWO FEEDS (Phone's #345): the Spots and Needed boards. Each needs its board's wiring
  // from the host as well as the tick — Band Activity's `onWorkSpot` rule — and ships unticked
  // (CW_PANELS.defaultRemoved), so a stock CW screen is exactly what it was.
  const hasSpotsPane = spotsBoard != null && shown('spots')
  const hasNeededPane = neededBoard != null && shown('needed')
  // THE STATS PANE under the log form, in the station's own window (CallStatsPane). It ships hidden, so
  // with no panel record at all (no ⊞, nothing ticked) it stays hidden, as its vocabulary says.
  const hasStatsPane = host != null && shown('stats')
  // THE LARGE TX METERS PANE: ships hidden, so with no panel record it stays hidden (the Stats pane's rule).
  const hasMetersPane = host != null && shown('txMetersPane')
  // THE RECENT CONTACTS PANE, the same way (RecentQsosPane): inside the log pane, under the form.
  const hasRecentPane = host != null && shown('recent')
  // The three rig-control groups share ONE frame (see rigCtlPane), so the frame renders when
  // ANY of them can — each group is still gated on its own ⊞ id inside it.
  const hasRigCtlPane = hasScopeCtlPane || hasDspPane || hasRxDspPane || hasSubRow
  // Three columns are decode+sent | aux | log, so the tier is only offered when BOTH the
  // leading (transcript) column and the aux column have something to hold — otherwise a
  // track would sit empty, the operator's "band of empty black" rebuilt. Same collapse
  // panelHost ships as dataCols 'one'|'two' for Operate; it feeds maxCols and is NEVER
  // stamped on the region (useRegionCols owns data-cols='1|2|3').
  //
  // And all the way to ONE when nothing but the log can render (every other CW pane is
  // ⊞-removable): a 2-col template with an empty leading minmax(0,1fr) track is that
  // same band of black at full height. At tier 1 rows are `auto`, so an empty column
  // simply takes no space (fix-round, 2026-07-31).
  // WHERE EACH PANE STANDS (layout L3, ⊞ Panels ▸ Arrange): the record's placement, or the stock
  // grouping (features/panelPlace). The Rig controls frame is not a vocabulary pane: it stays at the
  // head of the middle column, and counts for that column's track.
  const place = panels?.layout.place
  const paneShown = (id: CwPanelId): boolean =>
    isBoxId(id)
      ? entries[id] != null
      : (({
          decode: hasDecodePane,
          sent: hasSentPane,
          bandActivity: hasBandPane,
          copilot: hasCopilotPane,
          spots: hasSpotsPane,
          needed: hasNeededPane,
          stats: hasStatsPane,
          txMetersPane: hasMetersPane,
        })[id as string] ?? false)
  const placed3 = regionGroups(CW_PANELS.arrange!, place, 3, paneShown)
  // BELOW THREE TRACKS the leading and middle columns are one (regionGroups): column a then b once
  // anything is arranged, and on the stock placement `stockMerged`, the two feeds after every strip
  // (Phone's rule), so ticking one never pushes the Rig controls, Band Activity or the copilot down
  // the column. The Rig controls frame stands where the middle column's panes begin, and on the
  // stock placement ahead of the feeds too.
  const merged = regionGroups(CW_PANELS.arrange!, place, 2, paneShown)[0].ids
  const stockPlace = isStockPlacement(CW_PANELS.arrange!, place)
  const midAt = merged.findIndex(
    (id) => !placed3[0].ids.includes(id) || (stockPlace && (id === 'spots' || id === 'needed')),
  )
  const rigAt = midAt < 0 ? merged.length : midAt
  // The DASHBOARD RAIL'S boxes, on a window too small for the rail (the operator's "They move into the
  // columns"), stand at the foot of the leading column, where CW's own boxes stand until placed.
  const folded = boxes?.rail?.folded?.boxes ?? []
  const leadCount = placed3[0].ids.length + folded.length
  const midCount = placed3[1].ids.length + (hasRigCtlPane ? 1 : 0)
  // Stock, this is exactly the rule it replaced (the lead column's decode + sent, and the middle's
  // rig controls, Band Activity and copilot, each present or not).
  // A box counts for the column it stands in, like any pane there (placed3 holds it).
  const { ref: panesRef, cols, flow } = useRegionCols<HTMLDivElement>(
    leadCount > 0 && midCount > 0 ? 3 : leadCount + midCount > 0 ? 2 : 1,
  )
  // The boxes' selection: the cockpit's own, shared by its boxes and never the window's (CockpitBox).
  // ⛔ In CW above all: the selected station is the one a macro's `!` sends.
  const boxSel = useBoxSelection()
  // The columns, for the dividers between them to measure (panes/RegionColumnSeams).
  const mainColRef = useRef<HTMLDivElement>(null)
  const auxColRef = useRef<HTMLDivElement>(null)
  const logColRef = useRef<HTMLDivElement>(null)
  // The divider between the two feeds measures and repaints their frames (PaneSeam).
  const spotsFrameRef = useRef<HTMLElement>(null)
  const neededFrameRef = useRef<HTMLElement>(null)
  // ⊞ ARRANGE BY DRAG (2026-10-08): Phone's (PhoneCockpit, the same words): a pane is picked up by its title
  // and dropped onto a column or between two panes, the drop the arrows' moves with their own arguments. The
  // Rig controls frame holds no grip, so it stays where it stands; Stop TX, Tune and the dock are no place.
  const cockpitRef = useRef<HTMLElement>(null)
  const dropPane = panels?.dropPane != null ? (id: CwPanelId, drop: PaneDrop<CwPanelId>) => panels.dropPane?.(id, drop, paneShown) : undefined
  const holds = (area: DropArea) => placed3.some((g) => g.col === area && g.ids.length > 0)
  const paneDrag = usePaneDrag<CwPanelId>({
    root: cockpitRef,
    region: panesRef,
    enabled: dropPane != null,
    spec: CW_PANELS.arrange!,
    arrangement: { place },
    shown: paneShown,
    sideShows: false,
    stacked: flow === 'stack',
    targets: () =>
      gridTargets(
        [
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
    names: { a: t('panels.arrange.column.a'), b: t('panels.arrange.column.b'), log: t('panels.arrange.column.log') },
    onDrop: (id, drop) => dropPane?.(id, drop),
  })

  // DECODE's own head row is DELETED, and its controls render in the frame head's action
  // cluster — which was rendering EMPTY on every CW pane (2026-08-04 density pass). The row's
  // first span read "DECODE" two lines under a frame head reading "Decode"; that is the only
  // thing actually gone. Everything else — the AI badge, the WPM readout, the AI switch, its
  // status and Clear — is here, in the same left-to-right order, so the toggle still renders
  // BEFORE the optional status text (the status coming and going must not shift the switch
  // under the operator's pointer).
  //
  // WHY THE HEAD AND NOT SOMEWHERE SMALLER: DECODE is the column's only grower and it sits at
  // its fill floor at the default window, so a row deleted from its BODY is a row the
  // transcript gets. The frame head grows by the switch's 26px − the title's line box, and the
  // body loses the whole 26px row plus the panel's gap: net transcript gain, computed in
  // CwCockpit.density.test.tsx rather than asserted here.
  const decodeActions = (
    <>
      <span className="cw-ai-beta">{t('cw.decode.ai.badge')}</span>
      {paceNow ? (
        // The turn cue's pace hint: their speed beside ours. A click keys at theirs for this
        // contact, the saved speed untouched (`changeWpm(…, false)`); it never sends.
        <button
          type="button"
          className={`cw-pace${paceNow.fast ? ' fast' : ''}`}
          onClick={() => changeWpm(decoded.wpm, false)}
          title={t('cw.pace.title', { them: decoded.wpm })}
        >
          {paceNow.label}
        </button>
      ) : (
        decoded.wpm > 0 && (
          <span className="cw-decode-wpm">
            {decoded.wpm} {WPM}
          </span>
        )
      )}
      <button
        type="button"
        role="switch"
        aria-checked={snap.aiCw?.enabled ?? false}
        className={`toggle${snap.aiCw?.enabled ? ' on' : ''}`}
        onClick={() => {
          const next = !(snap.aiCw?.enabled ?? false)
          void setAiCw(next)
        }}
        title={snap.aiCw?.enabled ? t('cw.decode.ai.on.title') : t('cw.decode.ai.off.title')}
      >
        <span className="toggle-knob" />
      </button>
      {snap.aiCw?.enabled && snap.aiCw.status && (
        <span className="cw-ai-status">{snap.aiCw.status}</span>
      )}
      <button
        className="cw-decode-clear"
        onClick={() => {
          const repin = () => {
            // A wipe re-pins both panes so the next copy stays visible.
            decodePin.repin()
            sentPin.repin()
          }
          void cwClear()
          setDecoded({ text: '', pending: '', wpm: 0 })
          setSent([])
          repin()
        }}
        title={t('cw.decode.clear.title')}
      >
        {t('cw.decode.clear.label')}
      </button>
    </>
  )

  const decodePane = inFrame(hasDecodePane) ? (
    <CockpitPaneFrame title={t('cw.pane.decode.title')} paneId="decode" weight={3} actions={decodeActions} {...closeProps('decode')}>
      <div className="cw-decode panel" title={t('cw.decode.title', { window: AI_WINDOW_HZ })}>
        {unassisted ? (
          // No transcript at all in an unassisted entry: the one line saying why, where a screen
          // reader reads it too (the typed-out copy below is hidden from one).
          <p className="cw-decode-off">{t('cw.decode.unassisted')}</p>
        ) : (
          <>
            {/* The visible transcript animates character-by-character (typewriter) —
                aria-hidden so a screen reader doesn't announce every keystroke; the
                hidden role=log mirror below receives whole batches instead (a log
                region announces only ADDITIONS). */}
            <div className="cw-decode-text" ref={decodePin.ref} onScroll={decodePin.onScroll} aria-hidden="true">
              {decoded.text || decoded.pending ? (
                <>
                  {decoded.text}
                  {decoded.pending && <span className="cw-decode-unconfirmed">{decoded.pending}</span>}
                </>
              ) : (
                <span className="cw-decode-idle">
                  {(snap.aiCw?.enabled && snap.aiCw.status) || t('cw.decode.listening')}
                </span>
              )}
            </div>
            <div className="sr-only" role="log" aria-label={t('cw.decode.log.aria')}>
              {decoded.text}
            </div>
          </>
        )}
      </div>
    </CockpitPaneFrame>
  ) : null

  const sentPane = inFrame(hasSentPane, sent.length > 0) ? (
    <CockpitPaneFrame title={t('cw.pane.sent.title')} paneId="sent" fit="content" {...closeProps('sent')}>
      {/* No head row: it held ONE span reading "SENT ▲" under a frame head reading "Sent", and
          what makes the echo readable as YOUR transmissions at a glance is the accent stripe
          (`.pane-body > .cw-sent-panel`), which stays. Deleting it also lets the framed floor
          come down from 6em to 4em with the SAME number of visible lines — the 26px the row
          was taking is 26px the transcript gets back (styles.css, `.pane-body >
          .cw-sent-panel`). */}
      <div className="cw-decode cw-sent-panel panel" title={t('cw.sent.title')}>
        <div className="cw-decode-text" ref={sentPin.ref} onScroll={sentPin.onScroll}>
          {sent.map((line, i) => (
            <div key={i} className="cw-sent-line">
              {line}
            </div>
          ))}
        </div>
      </div>
    </CockpitPaneFrame>
  ) : null

  /* Aux panes — ONE merged rig-control strip plus the band + copilot boards. In the 3-column
     tier they take the middle column; below that they append to the transcript column.
     civScope and flexScope are mutually exclusive (one scope feed), so at most one
     scope group renders.

     THE THREE RIG STRIPS SHARE ONE FRAME (2026-08-04 density pass, the move Operate's
     header-density pass made). Scope controls, DSP toggles and RX DSP levels are three
     one-row control groups, and each was wrapped in its own [head + body padding + border +
     column gap] — 44px of chrome around ~30px of chips, twice over. They are now one
     `.cw-rigctl` wrapping strip inside one "Rig controls" frame, and at the tier-2 column
     width they sit on ONE row.

     THE ⊞ VOCABULARY IS UNCHANGED, deliberately: `scopeCtl`, `dsp` and `rxdsp` are still
     three separate ids with three separate menu entries and three separate reason notes, each
     still gating exactly the group it names. Merging the FRAMES is a layout decision; taking
     an operator's three switches away and giving him one would be a different, worse change.
     The frame itself carries `paneId="rigctl"`, which is NOT in CW_PANEL_IDS — the same
     sanctioned spelling `assist` already uses for a frame the menu does not own. */
  const rigCtlBody = hasRigCtlPane ? (
    <>
      <div className="cw-rigctl">
      {/* MAIN — exactly while the SUB row below is drawn; nothing for any other radio. */}
      {hasSubRow && <MainReceiverPlate radio={snap.radio} catOk={catOk} />}
      {/* Rig scope controls (native Icom CI-V only) — command the RADIO's real panadapter: ref sets
          weak-signal visibility. Parity with Phone. The radio's SPAN is the scope's own span chips
          (RF_SPANS), the one control that sets it, so it is not offered a second time here. */}
      {hasScopeCtlPane && civScope && (
          <div className="ph-rigscope" role="group" aria-label={t('cw.rigScope.aria')}>
            <span className="ph-rigscope-lbl" title={t('cw.rigScope.title')}>
              {t('cw.rigScope.label')}
            </span>
            <label className="ph-rigscope-ref" title={t('cw.rigScope.ref.title')}>
              <span>{t('cw.scope.ref.label')}</span>
              <input
                type="range"
                min={-200}
                max={200}
                step={5}
                value={scopeRefTenths}
                onChange={(e) => changeScopeRef(Number(e.target.value))}
                aria-label={t('cw.rigScope.ref.aria')}
              />
              <span className="ph-power-val">
                {(scopeRefTenths / 10).toFixed(1)} {DB}
              </span>
            </label>
          </div>
      )}

      {/* FlexRadio SmartSDR panadapter controls — the reference level. Parity with Phone. The pan's
          bandwidth is the scope's own span chips, as for an Icom. */}
      {hasScopeCtlPane && flexScope && (
          <div className="ph-rigscope" role="group" aria-label={t('cw.flexPan.aria')}>
            <span className="ph-rigscope-lbl" title={t('cw.flexPan.title')}>
              {t('cw.flexPan.label')}
            </span>
            <label className="ph-rigscope-ref" title={t('cw.flexPan.ref.title')}>
              <span>{t('cw.scope.ref.label')}</span>
              <input
                type="range"
                min={-140}
                max={-20}
                step={5}
                value={flexRefDbm}
                onChange={(e) => changeFlexRef(Number(e.target.value))}
                aria-label={t('cw.flexPan.ref.aria')}
              />
              <span className="ph-power-val">
                {flexRefDbm} {DBM}
              </span>
            </label>
          </div>
      )}

      {/* DSP toggles (NB/NR/Notch) — capability-gated; only funcs the rig reports render. */}
      {hasDspPane && (
          <div className="ph-dsp" role="group" aria-label={t('cw.dsp.aria')}>
            <span className="ph-dsp-label">{DSP}</span>
            {cwDspFuncs.map((f) => {
              const on = snap.radio[f.key] === true
              return (
                <button
                  key={f.key}
                  type="button"
                  className={`ph-dsp-btn${on ? ' on' : ''}`}
                  aria-pressed={on}
                  title={t(f.titleKey)}
                  onClick={() =>
                    void setRigFunc(f.key, !on)
                      .then((s) => s && onSnap?.(s))
                      .catch(() => pushToast(t('cw.dsp.toggleFailed', { func: f.label }), 'error'))
                  }
                >
                  {f.label}
                </button>
              )
            })}
          </div>
      )}

      {/* RX DSP levels — NR depth + AGC speed, each shown only when the rig reports it. Parity
          with the Phone cockpit; a CW op leans on AGC speed and NR depth heavily. */}
      {hasRxDspPane && (
          <div className="ph-dsp-levels" role="group" aria-label={t('cw.rxDsp.aria')}>
            {snap.radio.nrLevel != null && (
              <label className="ph-dsplev" title={t('cw.rxDsp.nr.title')}>
                <span>{NR}</span>
                <input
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
                  aria-label={t('cw.rxDsp.nr.aria')}
                />
                <span className="ph-power-val">{shownNr}%</span>
              </label>
            )}
            {snap.radio.agc != null && (
              <div
                className="ph-agc"
                role="group"
                aria-label={t('cw.rxDsp.agc.aria')}
                title={t('cw.rxDsp.agc.title')}
              >
                <span className="ph-dsplev-lbl">{AGC}</span>
                {AGC_CHIPS.map(({ id, labelKey }) => (
                  <button
                    key={id}
                    type="button"
                    className={`theme-chip${agc === id ? ' active' : ''}`}
                    aria-pressed={agc === id}
                    onClick={() => changeAgc(id)}
                  >
                    {t(labelKey)}
                  </button>
                ))}
              </div>
            )}
          </div>
      )}
      </div>
      {hasSubRow && <SubReceiverStrip radio={snap.radio} catOk={catOk} onSnap={onSnap} />}
    </>
  ) : null
  const rigCtlPane =
    hasRigCtlPane && !framed ? (
      <CockpitPaneFrame title={t('cw.pane.rigctl.title')} paneId="rigctl" fit="content">
        {rigCtlBody}
      </CockpitPaneFrame>
    ) : null

  // One element per pane (layout L3): ⊞ Arrange places each where the operator put it.
  /* CW spot band-activity strip; ⧉ pops the vertical band map into its own window. */
  const bandPane = inFrame(hasBandPane) && onWorkSpot ? (
        <CockpitPaneFrame title={t('cw.pane.bandActivity.title')} paneId="bandActivity" fit="content" {...closeProps('bandActivity')}>
          <BandStrip
            band={snap.radio.band}
            dialMhz={snap.radio.dialMhz}
            txAllowed={snap.radio.txAllowed}
            lockWords={txOtherDialWords(snap.radio)}
            spots={spots ?? []}
            tciSpots={tciSpots}
            onTciSpot={onTciSpot}
            fieldDay={fieldDay}
            spotMode="CW"
            needByCall={needByCall}
            typeByCall={typeByCall}
            onWorkSpot={onWorkSpot}
            onPopOut={() => void openPanelWindow('bandmapCw')}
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

  /* CW copilot — decoded-call chips + (Guided) the next-step prompt. Configurable for
     new hams (Guided: plain-English prompts + the next key highlighted) vs experienced
     ops (Expert: just the chips). Nothing here transmits — the operator always keys. */
  const copilotPane = inFrame(hasCopilotPane) ? (
        <CockpitPaneFrame title={t('cw.pane.copilot.title')} paneId="copilot" fit="content" {...closeProps('copilot')}>
          <div className="cw-copilot panel expert">
            <div className="cw-copilot-chips">
              {guide.workedCall ? (
                <span className="cw-copilot-label">{t('cw.copilot.working.label')}</span>
              ) : cand.length > 0 ? (
                <span className="cw-copilot-label">{t('cw.copilot.heard.label')}</span>
              ) : unassisted ? (
                // No calls are decoded to appear in an unassisted entry: the Decode pane's line says
                // why, as that pane draws it (a sentence, not the small italic placeholder it replaces).
                <span className="cw-decode-off">{t('cw.decode.unassisted')}</span>
              ) : (
                <span className="cw-copilot-label dim">{t('cw.copilot.empty')}</span>
              )}
              {guide.workedCall && (
                <span className="cw-chip worked" title={t('cw.copilot.worked.title')}>
                  {guide.workedCall}
                  {guide.rst ? ` · ${guide.rst}` : ''}
                  {guide.name ? ` · ${guide.name}` : ''}
                </span>
              )}
              {cand
                .filter((c) => c.call !== guide.workedCall)
                .map((c) => (
                  <button
                    key={c.call}
                    type="button"
                    className={`cw-chip${c.best ? ' best' : ''}`}
                    onClick={() => workCall(c.call)}
                    title={t('cw.copilot.work.title', { call: c.call })}
                  >
                    {c.call}
                  </button>
                ))}
            </div>
          </div>
        </CockpitPaneFrame>
  ) : null

  // The last few contacts, a row a click into the Logbook's editor (App's handoff).
  const recentPane = <RecentQsosFrame close={closeProps('recent')} stretch={framed} logTick={snap.logTick} active={active} onOpen={onOpenLogbook} />
  const statsPane = (
    <CallStatsFrame close={closeProps('stats')} call={statsCall} band={snap.radio.band} mode="CW" logTick={snap.logTick} newModeByClass={snap.newModeByClass} />
  )

  const logPane = (
    <CockpitPaneFrame
      title={t('cw.pane.log.title')}
      paneId="log"
      // The contest score chip rides in this head: the strip below has no room left for it.
      actions={fieldDay ? <ContestScoreChip place="head" fieldDay={fieldDay} /> : undefined}
    >
      {/* compactRecall died here (2026-07-31) — same reasoning as PhoneCockpit's log pane: the
          pane grid made this pane's .pane-body the scroller, so the FULL recall card (photo /
          bearing / history) can no longer crush the cockpit the way it did pre-overhaul. */}
      <LogEntry
        clearCallOnBandChange
        onOpenLogbook={onOpenLogbook}
        onEntryCall={(c) => {
          setStatsCall(c)
          onEntryCall?.(c)
        }}
        snap={snap}
        mode="CW"
        defaultRst="599"
        exchange="terrestrial"
        // The frame head above already reads LOG and is this pane's accessible name.
        titled={false}
        onSpot={(call) => {
          setSpotCall(call)
          setSpotOpen(true)
        }}
        pendingWork={pendingWork}
        onConsumeWork={onConsumeWork}
        // His Call, settled, and the strip's call back into it: one field. See `settledHisCall`.
        // Unconfirmed while it is the decoder's guess, as the strip always showed one (it spends no
        // callbook lookup on a guess); the RST and name are the decoder's read.
        cwLive={
          settledHisCall
            ? { call: settledHisCall, rst: guide.rst, name: guide.name, confirmed: !guessing.current }
            : null
        }
        onCallChange={onStripCall}
        onMacroFields={onMacroFields}
        onReset={onStripReset}
        onSnap={onSnap}
        fieldDay={fieldDay}
        scoreChip={false}
        active={active}
        fdMode="CW"
        esm={esm.host}
        // App unmounts this cockpit on a page switch; the contact in its strip waits for it. A call
        // it puts back reaches His Call through `onCallChange`, as a typed one does.
        draft="cw"
        // #438: a long contact whose call went in early restarts its start time here.
        startButton
        recallHost={framed ? contactHost : undefined}
        onResumeContest={onResumeContest}
      />
      {/* Inside the log pane, under the form: it takes only the room the form leaves (RecentQsosPane). In the
          frame the recent contacts are a board widget of their own, and the log form stands in the dock. */}
      {hasRecentPane && !framed && recentPane}
    </CockpitPaneFrame>
  )

  // ── THE SPOTS AND NEEDED FEEDS (Phone's #345 in CW) ───────────────────────────────────────────
  // The REAL boards (SpotsPanel / NeededPanel) with the wiring App gives their views, hosted as FILL
  // panes — a list stretches to what it is given — exactly as Phone hosts them: Spots at the foot of
  // the leading (Decode's) column, Needed at the foot of the middle one at three tracks, and below
  // that both at the foot of the one merged column, after every strip. Neither sends (a row QSYs
  // through its board's handler, keying nothing), neither holds a stop control, and a hide ends
  // nothing, so THE STOP LINE is not near them and their ⊞ entries carry no note. On Remote each
  // shows the station's existing `spots` / `needs` collection, or the existing unavailable status.
  //
  // The wrapper that sizes a board inside its pane (styles.css `.pane-body > .np-pane`, Phone's):
  // the board's rows scroll at the bounded tiers, and in the stacking flow it takes a floor.
  const feedWrap = `np-pane${cols === 1 ? ' np-pane--stacked' : ''}`
  // The two feeds are a PAIR only while a divider between them is on screen: when Needed stands
  // directly under Spots in one column the region bounds (tier 2 or 3). Stock, that is tier 2, where
  // the merged column ends with them (Phone's shape); at three tracks they are in different columns
  // unless ⊞ Arrange puts them together. Then each carries the operator's share (Phone's rule).
  const renderedCols: string[][] =
    cols === 3
      ? [placed3[0].ids, [...(hasRigCtlPane ? ['rigctl'] : []), ...placed3[1].ids], placed3[2].ids]
      : [[...merged.slice(0, rigAt), ...(hasRigCtlPane ? ['rigctl'] : []), ...merged.slice(rigAt)], placed3[2].ids]
  const feedsAdjacent = renderedCols.some((c) => {
    const i = c.indexOf('spots')
    return i >= 0 && c[i + 1] === 'needed'
  })
  const feedsSplit = hasSpotsPane && hasNeededPane && feedsAdjacent && cols >= 2 && panels != null
  // The large TX meters pane shares a divider with a feed directly under it, as the feeds do with each other.
  // Each pane stands in one pair at most, so a feed already in the feeds' pair is not its partner.
  const metersIds = cols === 3 ? [placed3[0].ids, placed3[1].ids, placed3[2].ids].find((ids) => ids.includes('txMetersPane')) : merged
  const underMeters = cols >= 2 && hasMetersPane && panels != null && metersIds?.includes('txMetersPane') ? metersIds[metersIds.indexOf('txMetersPane') + 1] : undefined
  const timesSplit = (share: number | undefined, split: number) => (share != null ? share * split : undefined)
  const metersWith = !feedsSplit && (underMeters === 'spots' || underMeters === 'needed') ? underMeters : null
  // The pair's split is the mean of its two stock weights (the meters' TX_METERS_PANE_WEIGHT and the feed's 1), as
  // FT's pairs have it (OperateCockpit `fillPairs`), so a drag keeps the pair's stock total.
  const metersSplit = (TX_METERS_PANE_WEIGHT.cw + 1) / 2
  const metersFrameRef = useRef<HTMLElement>(null)
  const spotsPane =
    inFrame(hasSpotsPane) && spotsBoard ? (
      <CockpitPaneFrame
        title={t('cw.pane.spots.title')}
        paneId="spots"
        split={feedsSplit ? 1 : metersWith === 'spots' ? metersSplit : undefined}
        share={feedsSplit ? panels?.layout.share.spots : metersWith === 'spots' ? timesSplit(panels?.layout.share.spots, metersSplit) : undefined}
        paneRef={spotsFrameRef}
        actions={spotsCompact ? <div className="pane-head-host" ref={setSpotsHead} /> : undefined}
        {...closeProps('spots')}
      >
        <div className={feedWrap}>
          <SpotsPanel
            {...spotsBoard}
            spots={spots ?? []}
            pane={{ scope: CW_SPOTS_SCOPE, modes: CW_SPOT_MODES, band: snap.radio.band, compact: spotsCompact, headHost: spotsHead }}
            fieldDay={fieldDay}
          />
        </div>
      </CockpitPaneFrame>
    ) : null
  const neededPane =
    inFrame(hasNeededPane) && neededBoard ? (
      <CockpitPaneFrame
        title={t('cw.pane.needed.title')}
        paneId="needed"
        split={feedsSplit ? 1 : metersWith === 'needed' ? metersSplit : undefined}
        share={feedsSplit ? panels?.layout.share.needed : metersWith === 'needed' ? timesSplit(panels?.layout.share.needed, metersSplit) : undefined}
        paneRef={neededFrameRef}
        {...closeProps('needed')}
      >
        <div className={feedWrap}>
          <NeededPanel {...neededBoard} pane={{ filterKey: CW_NEEDED_FILTERS, modes: CW_NEEDED_MODES }} />
        </div>
      </CockpitPaneFrame>
    ) : null
  // The divider between the two feeds, rendered between them wherever they are a pair (`feedsSplit`):
  // the operator's split, painted live and committed to the CW record on release (Phone's seam).
  const feedSeam =
    feedsSplit && panels ? (
      <PaneSeam
        above={spotsFrameRef}
        below={neededFrameRef}
        varName="--pane-share"
        onCommit={(av, bv) => panels.setShares({ spots: av, needed: bv })}
        onReset={() => panels.setShares({ spots: null, needed: null })}
        label={t('cw.seam.spotsNeeded.label')}
        className="in-column"
      />
    ) : null

  // Each placed pane by its id, KEYED by it (layout L3): a move within a column is a React move, not
  // a remount, and only a change of column remounts a pane (the log form, keyed apart, never moves).
  // The feeds' divider rides with Spots.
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
  const paneEls: Partial<Record<CwPanelId, React.ReactNode>> = {
    txMetersPane: inFrame(hasMetersPane, host != null) ? (
      <TxMetersPane
        radio={snap.radio}
        paneRef={metersFrameRef}
        // In the frame the pane fills its own row of the board (radioBoards METER_ROWS); in the cockpit it takes its share of a column.
        weight={framed ? 1 : TX_METERS_PANE_WEIGHT.cw}
        split={metersWith ? metersSplit : undefined}
        share={metersWith ? timesSplit(panels?.layout.share.txMetersPane, metersSplit) : undefined}
        close={closeProps('txMetersPane')}
      />
    ) : null,
    decode: decodePane,
    sent: sentPane,
    bandActivity: bandPane,
    copilot: copilotPane,
    spots: spotsPane,
    needed: neededPane,
    stats: statsPane,
  }
  // THE BOXES (2026-10-07), as Phone's: each one on screen, its picker marking what is on screen
  // elsewhere — the other boxes' entries and the boards CW shows as its own panes (`sharedAs`).
  const onScreen = new Set<string>([
    ...Object.values(entries),
    ...(Object.entries(CW_PANELS.sharedAs ?? {}) as [CwPanelId, string][]).filter(([own]) => shown(own)).map(([, e]) => e),
    // …and what the dashboard rail beside it shows.
    ...(boxes?.rail?.shows ?? []),
  ])
  for (const b of BOX_IDS) {
    const entry = entries[b]
    if (entry == null || !boxes || !panels) continue
    paneEls[b] = (
      <CockpitBox
        box={b}
        cockpit="cw"
        entry={entry}
        source={boxes}
        selection={boxSel}
        onScreen={(e) => onScreen.has(e)}
        onPick={(e) => pickForBox(panels.setBox, boxes, b, e, entry)}
        onRemove={() => panels.setPanelState(b, 'removed')}
        stacked={flow === 'stack'}
      />
    )
  }
  const placedPane = (id: CwPanelId) => (
    <Fragment key={id}>
      {paneEls[id]}
      {id === 'spots' && feedSeam}
      {id === 'txMetersPane' && metersSeam}
    </Fragment>
  )
  const rigCtlSlot = <Fragment key="rigctl">{rigCtlPane}</Fragment>
  // THE LOG FORM HEADS ITS COLUMN (2026-10-14): a pane placed in the log column — the Stats pane, a box —
  // stands under it, so nothing placed there can push the call field down. Keyed, so the order is a move.
  const logSlot = <Fragment key="log-form">{logPane}</Fragment>

  // THE TX STRIP — FT's cluster (2026-10-01): the TX-enable latch READ-ONLY at the station (the
  // mode change arms TX here), Tune, the rig's ATU and Stop TX (→ stopCw + haltTx, the same abort
  // Esc runs), sticky so they never leave the window. ON A COMPUTER DRIVING A STATION the latch is a
  // button, as Phone's is: entering CW from afar arms nothing, so it reads TX Off and Enter Sends
  // Message (which never arms) refuses; one click is one `set_tx_enabled` under every guard the
  // station applies to a start from afar, and a refusal is shown. A shell child with no ⊞ id: under
  // the scope, or after the contact in the hosted Quick presentation (below).
  const renderTxStrip = (extras?: ReactNode, more?: { tail?: ReactNode }) => (
    <CockpitTxStrip
      extras={extras}
      tail={more?.tail}
      alarm={<TxAlarmBanner alarms={snap.txAlarms} onSnap={onSnap} />}
      radio={snap.radio}
      onSetTxEnabled={
        drivesAnotherStation()
          ? (on) => {
              if (!on) stopsPressed.current++
              void setTxEnabled(on)
                .then((s) => onSnap?.(s))
                .catch((e) => pushToast(String(e), 'error'))
            }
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
      onStopTx={abort}
      // THE COMPACT DOCK (md and up): the read-only meters stand in the strip's empty right side, as
      // in Operate's QSO strip, and the dock loses their row. They keep their ⊞ id — a readout.
      meters={chrome.wide && shown('txmeters') ? <TxMeters radio={snap.radio} strip /> : undefined}
      needleMeters
      // The same entry as its tick in ⊞ Panels: on the frame it goes to the board in use (`useRadioBoardInUse`).
      metersPane={panels?.setPanelState ? { shown: hasMetersPane, onToggle: () => radioBoard.api(panels).setPanelState('txMetersPane', hasMetersPane ? 'removed' : 'docked') } : undefined}
    />
  )
  const txStrip = renderTxStrip()
  const splitEl = (
    <SplitControl
      snap={snap}
      onSnap={onSnap}
      onError={(m) => pushToast(m, 'error')}
      unavailable={catOk ? undefined : { title: t('cockpit.header.cat.bad.title') }}
    />
  )
  // The header's occasional controls, each one element: the header draws them inline or behind its ⋯; the frame
  // stands the memories and Rec in its tuning row and the rotator and Split in its strip.
  const memoryEl = (
    <>
      {onRecallMemory && (
        <MemoryStrip
          dialMhz={snap.radio.dialMhz}
          mode="CW"
          screen="cw"
          onRecall={onRecallMemory}
          onManage={onOpenMemories}
        />
      )}
    </>
  )
  const rotorEl = (
    <>
      <RotorStrip
        onOpenSettings={onOpenSettings}
        targetCall={guide.workedCall}
        onPointAt={rotorPointAt()}
      />
    </>
  )
  const recEl = (
    <>
      {/* Dot + "REC", the same `.ph-rec` class Phone uses. This header already carries the band
          picker, tuning strip, Tune, Stop TX, speed, pitch, macros, BW, memories and the rotator,
          and its own density note records that width here is what wraps it at 1024, so this was
          first built glyph-only to cost ~24px. That is exactly what made Phone's copy unfindable
          (operator, 2026-08-08), so it carries the label and costs ~50px. The accessible name is
          explicit rather than left to the glyph, and the glyph is aria-hidden so it is not read
          twice. */}
      <button
        type="button"
        className={`ph-rec${recording ? ' on' : ''}`}
        onClick={toggleRecord}
        disabled={recBusy}
        aria-label={recording ? t('cw.record.stop.aria') : t('cw.record.start.aria')}
        title={recording ? t('cw.record.on.title') : t('cw.record.off.title')}
      >
        <span className="ph-rec-dot" aria-hidden="true">
          {recording ? '■' : '●'}
        </span>
        {REC}
      </button>
    </>
  )
  const occasionalEls = (
    <>
      {memoryEl}
      {rotorEl}
      {/* ⭐ A REAL SPLIT CONTROL, not a read-only plate. Until 2026-08-26 this header only
          DISPLAYED that split was on; there was no way to set it from the CW cockpit at all.
          A General working a DX in the Extra-only CW bottom — RX 14.015, TX 14.026, which is
          simply how DX is worked — had to reach for the radio's front panel and then found
          Nexus refusing to key, because the privilege gate had no way to learn where he was
          transmitting. Fixing the gate without this left the fix unreachable by the operator
          who reported it, and he was a CW operator.
  
          DRAWN WHATEVER CAT SAYS, disabled without it (2026-11-07). It was gated on `catOk`,
          and this header stands above the TX strip: the control coming and going with CAT
          re-wrapped the header and moved Stop TX. It costs no width CAT-up did not already pay.
          NOT a stop control — see SplitControl's header. */}
      {splitEl}
      {recEl}
    </>
  )
  // THE KEYER BACK-END AND THE MACRO PROFILE: the header's in the cockpit; the dock's in the frame, beside the keys
  // they decide (what keys the rig, and what each F-key sends).
  const keyerSelect = (
    <label className="cw-wpm" title={keyerHelpText[keyer]}>
        <span>{t('cw.keyer.label')}</span>
        <select
          className="settings-input cw-keyer-select"
          value={keyer}
          onChange={(e) => changeKeyer(e.target.value as typeof keyer)}
          aria-label={t('cw.keyer.aria')}
        >
          {/* Every `value` is the stored token. Two of the four LABELS are tokens as well —
              CAT is a protocol and WinKeyer K1EL's product — and the other two are words. */}
          <option value="cat" title={keyerHelpText.cat}>
            {CAT}
          </option>
          <option value="serial" title={keyerHelpText.serial}>
            {t('cw.keyer.serial.label')}
          </option>
          <option value="winkeyer" title={keyerHelpText.winkeyer}>
            {WINKEYER}
          </option>
          <option value="soundcard" title={keyerHelpText.soundcard}>
            {t('cw.keyer.soundcard.label')}
          </option>
        </select>
      </label>
  )
  const profileSelect = (
    <>
        {profiles.length > 1 && (
          <label className="cw-wpm" title={t('cw.macroProfile.title')}>
            <span>{t('cw.macroProfile.label')}</span>
            <select
              className="settings-input"
              value={shownProfile}
              onChange={(e) => switchProfile(Number(e.target.value))}
              aria-label={t('cw.macroProfile.aria')}
            >
              {profiles.map((p, i) => (
                <option key={i} value={i}>
                  {/* The operator's own profile NAME, never translated; only what an unnamed
                      one is called is prose. */}
                  {p.name || t('cw.macroProfile.unnamed', { n: i + 1 })}
                </option>
              ))}
            </select>
          </label>
        )}
    </>
  )
  // THE HEADER'S PARTS, each one element: in the cockpit's header, and in the frame's Mode, Filter and DSP and Levels panes.
  const modeBadge = (
          <span className="cw-mode-badge" title={(snap.radio.catDetail && catDetailText(localizeRefusal(snap.radio.catDetail))) || t('cw.header.mode.title')}>
            {CW}
          </span>
  )
  const speedEl = (
        <label
          // The speed slider is shorter where the header folds to one row (`.cw-wpm-compact`).
          className={`cw-wpm${chrome.fold && !framed ? ' cw-wpm-compact' : ''}`}
          // Compact Mac keyboards have no PgUp/PgDn keys — Fn+↑/↓ is what sends them, which is
          // a second statement rather than a tail on the first: one whole sentence each.
          title={IS_MAC ? t('cw.wpm.title.mac') : t('cw.wpm.title')}
        >
          <span>{t('cw.wpm.label')}</span>
          <input
            type="range"
            min={WPM_MIN}
            max={WPM_MAX}
            value={wpm}
            onChange={(e) => {
              wpmTouched.current = true
              changeWpm(Number(e.target.value))
            }}
            aria-label={t('cw.wpm.aria')}
          />
          <span className="cw-wpm-val">
            {wpm} {WPM}
          </span>
        </label>
  )
  const pitchEl = (
        <label className="cw-wpm" title={t('cw.pitch.title')}>
          <span>{t('cw.pitch.label')}</span>
          <DraftNumberInput
            className="settings-input cw-pitch"
            min={300}
            max={1200}
            step={10}
            value={pitch}
            onValue={changePitch}
            aria-label={t('cw.pitch.aria')}
          />
        </label>
  )
  const bwEl = (
        <div className="ph-filter" title={catOk ? t('cw.filter.title') : t('cockpit.header.cat.bad.title')}>
          <span className="ph-filter-lbl">{BW}</span>
          <button
            type="button"
            className="ph-filter-step"
            disabled={!catOk || widthWhy !== null}
            onClick={() => filterWidth.step(-1)}
            title={!catOk ? t('cockpit.header.cat.bad.title') : (widthWhy ?? t('cw.filter.narrower.title', { step: FILTER_STEP_HZ }))}
          >
            −
          </button>
          <FilterWidthEntry
            key={filterOf}
            hz={filterHz}
            text={filterHz ? `${filterHz}` : '—'}
            limits={PASSBAND_LIMITS.cw}
            width={filterWidth}
            disabled={!catOk || widthWhy !== null}
            deadTitle={!catOk ? t('cockpit.header.cat.bad.title') : (widthWhy ?? undefined)}
          />
          <button
            type="button"
            className="ph-filter-step"
            disabled={!catOk || widthWhy !== null}
            onClick={() => filterWidth.step(1)}
            title={!catOk ? t('cockpit.header.cat.bad.title') : (widthWhy ?? t('cw.filter.wider.title', { step: FILTER_STEP_HZ }))}
          >
            +
          </button>
        </div>
  )

  // THE HEADER, the cockpit's own. The frame draws no header: its parts are panes of the board's head (below).
  const headerEl = framed ? null : (
      <CockpitHeader
        snap={snap}
        onSnap={onSnap}
        modeIndicator={modeBadge}
        bandControl={<BandPicker snap={snap} mode="cw" onSnap={onSnap} onOpenSatellite={onOpenSatellite} />}
        onCommitDial={commitDial}
        actions={
          host && panels ? (
            <PanelsMenu
              items={host.menuItems}
              onToggle={(id, show) => panels.setPanelState(id as CwPanelId, show ? 'docked' : 'removed')}
              onUndo={panels.undo}
              canUndo={panels.canUndo}
              onReset={panels.reset}
              // ⊞ Arrange (layout L3): where each region pane stands. Undo and Reset above cover it.
              lead={
                panels.movePane ? (
                  <ArrangePanes
                    spec={CW_PANELS.arrange!}
                    layout={panels.layout}
                    shown={paneShown}
                    labels={labels}
                    onMove={(id, move) => panels.movePane!(id, move, paneShown)}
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
      >
        {speedEl}
        {/* THE KEYER BACK-END, one select (2026-08-04 density pass — the move Operate's header
            made with its DXped chips). Four always-visible option buttons stood ~292px wide in
            a header that also carries the band picker, the tuning strip, Tune, Stop TX, speed,
            pitch, macros, BW, memories and the rotator; at 1024 that width is what wraps the
            header onto a second and third row, and a wrapped header is what pushes Stop TX
            toward the shell's scrolling valve. ~110px now.
            EVERY WORD OF THE FOUR TITLES SURVIVES: each is on its own <option>, and the title
            of the SELECTED back-end is on the select itself, so the one an operator is
            actually keying with is one hover away — including the soundcard warning, which is
            the one that matters on the air (route audio to the rig, keep drive below ALC). */}
        {keyerSelect}
        {pitchEl}
        {profileSelect}
        {/* Drawn whatever CAT says, disabled without it, for Split's reason just above. */}
        {bwEl}
        {/* THE OCCASIONAL CONTROLS — memories, the rotator, split and REC: inline at xl and below md,
            behind the header's ⋯ at md and lg (components/HeaderOverflow, features/compactChrome),
            so the header is one row on a 1080p window. None of them keys or stops a transmission. */}
        {chrome.fold ? (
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
            {occasionalEls}
          </HeaderOverflow>
        ) : (
          occasionalEls
        )}
      </CockpitHeader>
  )

  // The FT-710 sweeps its own span and owns where the sweep sits, so these command the RADIO
  // and the app draws what comes back. Two compact <select>s rather than thirteen chips: the
  // rig has ten span rungs and three positions, and a chip row that long crowds the scope it
  // is supposed to serve.
  const yaesuSpanEl = yaesuScope ? (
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
            {sp.label}
            {HZ}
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
  ) : null
  // THE SCOPE, one element for both forms: the shell child below, or the head's scope widget in the frame (where its
  // cell, not a splitter, gives it its height: `.radio-scope-cell`).
  // `inFrame && scopeCompact` (the placement's form): the picture only, the head row and the span row and the
  // scope's own toolbar behind the ⚙ at its corner (components/FrameSheet `PanelTools`); every control is the same.
  const scopeSectionEl = (inFrame: boolean) => {
    const oneRow = inFrame && scopeOneRow
    return (
      <section className={`ph-scope-panel${inFrame ? ' radio-scope-cell' : ''}`} ref={scopeRef} title={t('cw.scope.tuneHint')} data-form={inFrame && scopeCompact ? 'compact' : undefined}>
        <PanelTools compact={inFrame && scopeCompact} label={t('simple.tools.aria')} title={t('simple.tools.title')} hostRef={setScopeTools}>
        <div className="ph-scope-head" data-one-row={oneRow ? '' : undefined}>
          {/* When a native panadapter drives the scope, name it honestly (real RF spectrum);
              otherwise it's the CW-narrow audio view for zero-beating. */}
          <span
            className="ph-scope-title"
            title={
              nativeRf
                ? `${t('cw.scope.nativeRf.title')}\n${scopeSub.slice(2)}`
                : audioSpan === 'filter' || audioSpan === 'pitch'
                  ? t('cw.scope.audio.title', { lo: cwView.loHz, hi: cwView.hiHz })
                  // Std and Full are not centred on the pitch, so the title says what they are.
                  : audioSpan === 'std'
                    ? t('cw.scope.span.std.title', { lo: cwView.loHz, hi: cwView.hiHz })
                    : t('cw.scope.span.full.title', { lo: cwView.loHz, hi: cwView.hiHz })
            }
          >
            {nativeRf ? t('cw.scope.nativeRf.label') : t('cw.scope.audio.label')}{' '}
            <span className="ph-scope-sub">{scopeSub}</span>
          </span>
          {oneRow && <div className="radio-scope-tools radio-scope-tools-grow" ref={setHeadTools} />}
          {/* THE VIEW CHIP: the radio's scope, the audio view, or both stacked. Only on a radio whose
              own scope has been seen here; a display choice, it sends the radio nothing. */}
          {rigScope && <ScopeViewChips views={CW_SCOPE_VIEWS} value={scopeView} onChange={setScopeView} />}
          {/* ⭐ THE ZERO-BEAT INDICATOR sits in the SCOPE HEAD, beside the marker it
              completes: the scope below draws your pitch, this says where the received
              tone actually is, and its needle runs in the scope's own axis so the two can
              never disagree. It is chrome in an existing row — no new shell child, no new
              pane, no ⊞ id — and it is a display only: nothing here can move the radio. It
              goes with the scope when the strip is hidden, which is right, because it is
              the other half of that picture. */}
          <ZeroBeat active={active} targetHz={pitch} filterHz={filterHz} />
          {/* "Colors" and its picker are ONE group, a <label> around both: as two loose items the
              word sat against the zero-beat reading, in the same small uppercase, and read as part
              of it, while the picker sat apart (`.ph-scope-palette`). Clicking the word opens the
              picker; the picker keeps its own aria-label, which names it better than the word. */}
          <label className="ph-scope-palette">
            <span className="ph-scope-head-label">{t('cw.scope.colors.label')}</span>
            <PalettePicker />
          </label>
          {/* THE STRIP'S OWN ✕ (⊞ `scope`), last in the head — the title carries
              `margin-right: auto`, so this row's tail is its right edge. The strip hosts no
              stop control (THE STOP LINE), so its hide ends nothing and it warns of nothing. */}
          <PaneCloseButton title={cwPanelLabels().scope} {...closeProps('scope')} />
        </div>
        {!oneRow && yaesuSpanEl}
        {/* Native RF panadapter: the RF span chips (mirror of Phone). In Both they ride the radio's
            pane instead, in its head with the rest of its toolbar. */}
        {nativeRf && !yaesuScope && !stacked && !oneRow && rfZoomRow}
        </PanelTools>
        {stacked ? (
          // BOTH, STACKED: the radio's own scope as the wide view, and under it the sound-card audio
          // view for the detail inside the radio's filter. Two fill panes in the strip; the strip's
          // height is the divider's, and each pane takes a share of it (cockpit-panes.css
          // `.scope-stack`). The radio's pane reads the radio's scope only, and says so when that
          // stalls; the audio pane reads the audio only, so it keeps working either way.
          <div className={stackFits ? 'scope-stack' : 'scope-stack scope-stack--beside'}>
            <CockpitPaneFrame
              title={t('scope.view.rf.label')}
              paneId="scopeRf"
              weight={1}
              actions={<div ref={setRfTools} />}
            >
              <div className="rf-scope">
                <PhoneScope
                  feed="rf"
                  cockpit="rfpan"
                  compact
                  toolbarHost={rfTools}
                  toolbarStart={yaesuScope ? undefined : rfZoomRow}
                  active={active}
                  transmitting={snap.radio.transmitting}
                  theme={theme}
                  liveSmeter
                  viewLoHz={yaesuRf ? -1e9 : rfSpan.lo}
                  viewHiHz={yaesuRf ? 1e9 : rfSpan.hi}
                  sideband={scopeMode}
                  dialHz={dialHzNow}
                  onFeed={noteFeed}
                  rfViewHz={yaesuRf ? null : bandFit}
                  onSweep={(source, loHz, hiHz) => setScopeSweep({ loHz, hiHz, radio: snap.activeRadioId, source })}
                  onSweepRate={setSweepRate}
                  onTune={onScopeTune}
                  filterWidthHz={filterHz ?? 500}
                  passbandHz={soundcardKeyer ? null : filterHz}
                  onPassband={passbandEditable ? onScopePassband : undefined}
                  notchHz={snap.radio.manualNotch === true ? (snap.radio.notchFreqHz ?? null) : null}
                  subReceiver={subScopeMarker(snap.radio, catOk)}
                  pitchHz={pitch}
                  cwPitchRefDial={keyer !== 'soundcard'}
                  traceHoldMs={TRACE_HOLD_MS.fast}
                  interactive={catOk && !snap.radio.txBusyReason && !snap.radio.transmitting && snap.radio.dialMhz > 0}
                  spots={scopeTags}
                  onSpot={onWorkSpot}
                  privilegeMode={snap.radio.operatingMode}
                />
              </div>
            </CockpitPaneFrame>
            <CockpitPaneFrame
              title={t('scope.view.audio.label')}
              paneId="scopeAudio"
              weight={1}
              actions={<div ref={setAudioTools} />}
            >
              <div className="rf-scope">
                <PhoneScope
                  feed="audio"
                  cockpit="cw"
                  compact
                  toolbarHost={audioTools}
                  active={active}
                  transmitting={snap.radio.transmitting}
                  theme={theme}
                  toolbarStart={scopeToolbar}
                  viewLoHz={cwView.loHz}
                  viewHiHz={cwView.hiHz}
                  markerHz={pitch}
                  sideband={scopeMode}
                  dialHz={dialHzNow}
                  onTune={onScopeTune}
                  filterWidthHz={filterHz ?? 500}
                  passbandHz={soundcardKeyer ? null : filterHz}
                  onPassband={passbandEditable ? onScopePassband : undefined}
                  notchHz={snap.radio.manualNotch === true ? (snap.radio.notchFreqHz ?? null) : null}
                  pitchHz={pitch}
                  cwPitchRefDial={keyer !== 'soundcard'}
                  traceHoldMs={TRACE_HOLD_MS.fast}
                  interactive={catOk && !snap.radio.txBusyReason && !snap.radio.transmitting && snap.radio.dialMhz > 0}
                  privilegeMode={snap.radio.operatingMode}
                />
              </div>
            </CockpitPaneFrame>
          </div>
        ) : (
        // The audio view at the operator's span (cwAudioView: Filter and Pitch are CENTERED ON THE
        // PITCH, Std and Full are the waterfalls' views) — unless a native RF scope is streaming, in
        // which case we show the real RF spectrum around the dial. The dashed hairline is YOUR pitch,
        // and on Filter and Pitch it sits mid-screen where a rig puts it. The
        // Audio view reads the audio only and the RF view the radio's scope only (`singleFeed`), so
        // neither gives way to the other; the feed is fixed for a scope's life, so the key remounts
        // it when the view changes.
        <PhoneScope
          key={singleFeed}
          feed={singleFeed}
          cockpit="cw"
          toolbarHost={inFrame && scopeCompact ? scopeTools : oneRow ? headTools : undefined}
          oneRow={oneRow}
          active={active}
          transmitting={snap.radio.transmitting}
          theme={theme}
          liveSmeter
          toolbarStart={oneRow ? <>{yaesuSpanEl ?? (nativeRf && rfZoomRow)}{scopeToolbar}</> : scopeToolbar}
          viewLoHz={yaesuRf ? -1e9 : nativeRf ? rfSpan.lo : cwView.loHz}
          viewHiHz={yaesuRf ? 1e9 : nativeRf ? rfSpan.hi : cwView.hiHz}
          markerHz={nativeRf ? undefined : pitch}
          sideband={scopeMode}
          dialHz={snap.radio.dialMhz > 0 ? Math.round(snap.radio.dialMhz * 1e6) : null}
          onFeed={noteFeed}
          rfViewHz={nativeRf && !yaesuRf ? bandFit : null}
          onSweep={(source, loHz, hiHz) => setScopeSweep({ loHz, hiHz, radio: snap.activeRadioId, source })}
          onSweepRate={audioOnlyView ? undefined : setSweepRate}
          onTune={onScopeTune}
          filterWidthHz={filterHz ?? 500}
          passbandHz={soundcardKeyer ? null : filterHz}
          onPassband={passbandEditable ? onScopePassband : undefined}
          notchHz={snap.radio.manualNotch === true ? (snap.radio.notchFreqHz ?? null) : null}
          subReceiver={subScopeMarker(snap.radio, catOk)}
          pitchHz={pitch}
          cwPitchRefDial={keyer !== 'soundcard'}
          traceHoldMs={TRACE_HOLD_MS.fast}
          interactive={catOk && !snap.radio.txBusyReason && !snap.radio.transmitting && snap.radio.dialMhz > 0}
          spots={scopeTags}
          // A tag's click is Band Activity's own: QSY to the spot and prefill the log.
          onSpot={onWorkSpot}
          privilegeMode={snap.radio.operatingMode}
        />
        )}
      </section>
    )
  }

  // THE KEYER'S NOTICES (an error, the paddle taking over, characters left out, the unproven-keyer caution): shell children under the
  // header in the cockpit; in the frame, at the top of the dock, over the keys they are about.
  const keyerNotes = (
    <>
      {keyerError && (
        <div className="cw-keyer-warn" role="alert">
          ⚠ {keyerError}
        </div>
      )}

      {/* The operator's paddle took over from Nexus's CW: what happened, not a fault. The same
          sanctioned `.cw-keyer-warn` shell-child kind as the caution below, in the information
          colour, so it adds no shell-child kind and does not read as the error banner. */}
      {paddleTookOver && (
        <div className="cw-keyer-warn info" role="status">
          {t('cw.paddleTookOver')}
        </div>
      )}

      {/* The characters this keyer left out of the message just sent, until the next send. */}
      {leftOut && (
        <div className="cw-keyer-warn info" role="status">
          {t('cw.leftOut', { chars: [...leftOut].join(' ') })}
        </div>
      )}

      {/* The standing caution, BELOW a live error because an error outranks a notice. Same
          sanctioned `.cw-keyer-warn` shell-child kind (the census admits one alert kind here,
          not two), warning-toned rather than error-toned via `.caution`: this never blocks and
          never disables the keyer, which keeps working if it works. The sentence is the SAME
          catalog string Settings ▸ CW renders. */}
      {catCwUnprovenHere && (
        <div className="cw-keyer-warn caution" role="status">
          ⚠ <T k="settings.cw.keyer.unproven" tags={{ b: <strong /> }} />
        </div>
      )}
    </>
  )

  // THE DOCK'S KEYS AND SEND ROW, one element each for both forms (the cockpit's dock and the frame's).
  const dockKeys = (
    <>
        <MacroBank label={t('cw.macros.aria')} gridClass="cw-macros" bankClass="cw-macros macro-bank">
          {/* The buttons ADVERTISE their F-keys, and default Mac keyboards eat bare F-keys
              as media keys — the tooltip carries the cure there (mac QA audit). */}
          {/* A built-in caption that is a WORD arrives as a key; one that is on-air shorthand
              (CQ, 73, AGN, TU) and an operator's own profile label are both written as they
              stand (`slotOf`). The key or keys the next Enter sends glow (Enter Sends Message). */}
          {macros.map((m) => (
            <CwMacroButton
              key={m.key}
              slot={slotOf(m)}
              editing={editing === m.key}
              lit={esmLit.includes(m.key)}
              cue={cueOn(m.key)}
              title={`${previews[m.key] || m.text}${IS_MAC && macroKeyCaption(m.key) ? `\n${FN_KEY_HINT}` : ''}`}
              onSend={() => sendMacro(m)}
              onEdit={(focus) => openEditor(m.key, focus)}
            />
          ))}
        </MacroBank>

        {/* THE EDITOR — out of flow, standing on the dock's top edge over the key it edits, so
            it moves and covers no control in the dock; non-modal, so Stop TX in the TX strip
            stays one click away. Esc is decided by this cockpit's Esc above, never here. */}
        {editingMacro && (
          <CwMacroEditor
            key={editingMacro.key}
            slot={editorSlotOf(editingMacro)}
            left={editorLeft}
            saving={savingMacros}
            focus={editorFocus}
            onSave={(label, message) => saveMacro(editingMacro.key, label, message)}
            onSendOnce={(message) => sendOnce(editingMacro.key, message)}
            onCancel={closeEditor}
            onReset={() => resetMacro(editingMacro.key)}
          />
        )}
    </>
  )
  const sendRow = (
        <div className={`cw-send cw-send-wrap cockpit-txdock-keep${framed ? ' radio-dock-send' : ''}`}>
          {/* THE TURN CUE's lamp, first on the row in a slot of its own width, so what it says
              never moves His Call or Send. A readout: no click, and it sends nothing. */}
          {cueLamp && <CwTurnLamp lamp={cueLamp} window={cue?.window ?? null} />}
          {/* #286: His Call, on the send row so the dock does not grow a row. */}
          <label className="cw-hiscall" title={t('cw.hisCall.title')}>
            <span className="cw-hiscall-label">{t('cw.hisCall.label')}</span>
            <input
              className="settings-input cw-hiscall-input"
              aria-label={t('cw.hisCall.label')}
              value={hisCallDraft}
              maxLength={15}
              onChange={(e) => {
                hisCallEditing.current = true
                guessing.current = false
                setHisCallDraft(e.target.value)
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault()
                  void commitHisCall(e.currentTarget.value).catch(() => {})
                }
              }}
              onBlur={(e) => {
                if (hisCallEditing.current) void commitHisCall(e.currentTarget.value).catch(() => {})
              }}
              autoComplete="off"
              spellCheck={false}
            />
          </label>
          <input
            className="settings-input cw-type"
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                sendTyped()
              }
            }}
            placeholder={t('cw.compose.placeholder')}
            autoComplete="off"
            spellCheck={false}
          />
          <button type="button" className="cw-send-btn" onClick={sendTyped} disabled={!text.trim()}>
            {t('cw.compose.send.label')}
          </button>
          {/* ENTER SENDS MESSAGE's switch and plate, while a contest runs: last on the row, so
              what it says never moves Send or His Call. */}
          {esmSetting && fieldDay && (
            <EsmPlate
              on={esmSetting.on}
              onSwitch={esmSetting.onSwitch}
              mode={esm.host.state.mode}
              onToggle={esm.toggle}
              preview={esm.preview}
            />
          )}
          {/* CW SPEED MATCH's switch, beside ESM's while a contest runs. */}
          {speedMatch && fieldDay && (
            <button
              type="button"
              role="switch"
              aria-checked={speedMatch.on}
              aria-label={t('cw.speedMatch.label')}
              className={`esm-switch${speedMatch.on ? ' on' : ''}`}
              onClick={() => speedMatch.onSwitch(!speedMatch.on)}
              title={t('cw.speedMatch.title')}
            >
              {t('cw.speedMatch.short')}
            </button>
          )}
        </div>
  )

  // ── THE FRAME'S HEAD PANES ──────────────────────────────────────────────────────────────────────────────────────
  // The same slots as Phone's, slot for slot (PhoneCockpit, where each is described): the band grid on the band
  // menu's own pick, the mode, the two dials, the tuning row, Filter and DSP, Levels, and the Contact pane. Each is
  // the header's own element or the Rig controls pane's own body, on the same handlers. None keys or stops anything:
  // the keys, the send line, the keyer back-end and the macro profile are the dock's, Tune, Stop TX and Split the strip's.
  const onAir = isOnAir(snap.radio)
  // Built only for the frame: the cockpit draws none of them.
  const bandGridPane = framed && (
    <CockpitPaneFrame title={t('radioWidgets.bands.title')} paneId="bandGrid" fit="content">
      <RadioBandGrid mode="cw" snap={snap} onSnap={onSnap} arrangement={arrangement} />
    </CockpitPaneFrame>
  )
  const modeGridPane = framed && (
    <CockpitPaneFrame title={t('radio.pane.mode.title')} paneId="modeGrid" fit="content">
      <RadioArranged arrangement={arrangement}>{modeBadge}</RadioArranged>
    </CockpitPaneFrame>
  )
  const vfoAPane = framed && (
    <RadioVfo
      name={VFO_A}
      tags={
        <>
          <span className={`radio-vfo-state${onAir ? ' tx' : ''}`}>{onAir ? TX : RX}</span>
          <BandPicker snap={snap} mode="cw" onSnap={onSnap} onOpenSatellite={onOpenSatellite} />
          <span className="radio-vfo-tag">{CW}</span>
        </>
      }
    >
      <CockpitDial radio={snap.radio} onSnap={onSnap} onCommitDial={commitDial} wheelTune digitTune wheelStepHz={tuneStep} wheelSensitivity={wheelSensitivity} well={false} />
      <VfoBandActivity
        radio={snap.radio}
        spotMode="CW"
        markers={hasBandPane}
        spots={spots ?? []}
        tciSpots={tciSpots}
        onTciSpot={onTciSpot}
        fieldDay={fieldDay}
        needByCall={needByCall}
        typeByCall={typeByCall}
        onWorkSpot={onWorkSpot}
        onPopOut={() => void openPanelWindow('bandmapCw')}
        // Wheel tuning over the band display: the same step, sensitivity and gate as the scope.
        tuneEnabled={wheelTuneOpen(snap.radio)}
        stepHz={tuneStep}
        wheelSensitivity={wheelSensitivity}
        onSnap={onSnap}
      />
    </RadioVfo>
  )
  const vfoBPane = framed && (
    <VfoBPanel radio={snap.radio} splitMode={CW} onSnap={onSnap} wheelSensitivity={wheelSensitivity}>
      <VfoBandActivity radio={snap.radio} spotMode="CW" sub markers={hasBandPane} spots={spots ?? []} tciSpots={tciSpots} onTciSpot={onTciSpot} fieldDay={fieldDay} needByCall={needByCall} typeByCall={typeByCall} onWorkSpot={onWorkSpot} />
    </VfoBPanel>
  )
  const tuningPane = framed && (
    <div className="radio-tune panel">
      <TuningStrip snap={snap} onSnap={onSnap} step={tuneStep} onStep={setTuneStep} sensitivity={wheelSensitivity} showReadout={false} />
      <div className="radio-tune-end">
        <AmpStrip amp={snap.radio.amp ?? null} radioTransmitting={onAir} caption />
        {memoryEl}
        <FrameNarrow>{rotorEl}</FrameNarrow>
        {recEl}
      </div>
    </div>
  )
  // FILTER AND DSP: the passband's shape and its stepper, then the Rig controls pane's own body (the rig's scope
  // reference, the DSP switches, the sub receiver), each group still under its own ⊞ tick.
  const filterDspPane = framed && (
    <CockpitPaneFrame title={t('radio.pane.filterDsp.title')} paneId="filterDsp">
      <div className="radio-col">
        <FilterShape mode={CW} widthHz={filterHz} shiftHz={null} notchHz={null} pitchHz={pitch} />
        <div className="ph-chain">
          <div className="ph-chain-item" data-level="">
            {bwEl}
          </div>
        </div>
        {rigCtlBody}
      </div>
    </CockpitPaneFrame>
  )
  // LEVELS: the keying speed and the sidetone pitch.
  const levelsPane = framed && (
    <CockpitPaneFrame title={t('radio.pane.levels.title')} paneId="levels">
      <div className="radio-col">
        <div className="ph-chain">
          <div className="ph-chain-item" data-level="">
            {speedEl}
          </div>
          <div className="ph-chain-item" data-level="">
            {pitchEl}
          </div>
        </div>
      </div>
    </CockpitPaneFrame>
  )
  const contactPane = framed && (
    <CockpitPaneFrame title={t('radio.pane.contact.title')} paneId="contact">
      <div className="radio-contact" ref={setContactHost} />
      <p className="radio-contact-empty">{t('radio.contact.empty')}</p>
    </CockpitPaneFrame>
  )

  // ── THE CW SCREEN IN ITS BOARD FRAME ────────────────────────────────────────────────────────────────────────────
  // The head (the radio's controls, the readouts, the scope) and the panes are the board's widgets; the strip and the
  // dock are this cockpit's own, on the same handlers as the cockpit below. Each frame pane is the element built above
  // for the pane region (radioFrame): the same JSX and the same handlers, placed by the board instead of the region.
  // In the frame Split stands in the strip, and the keyer back-end, the macro profile and the log form in the dock,
  // beside the keys and the send line, because each decides what keys the rig, where, or what it sends (the log
  // form's Enter sends a message while a contest runs).
  // THE ONE-LINE RADIO HEAD (the `radioHeadLine` panel; built only while the board on screen holds it): the band menu,
  // the mode, VFO A's own dial with its handlers, the S meter as one bar, the speed with − and + (the speed slider's
  // own handler), and ⋯ Radio. Its drawer holds the head panes the board does not hold, each this cockpit's own
  // element for that pane, so none is ever drawn twice. Nothing here keys or stops anything.
  const stepWpm = (by: number) => {
    wpmTouched.current = true
    changeWpm(wpm + by)
  }
  const inDrawer = (id: string, pane: ReactNode): readonly [string, ReactNode] => [id, storedBoard != null && boardHas(storedBoard, id) ? null : pane]
  const radioHeadPane = headLineOn && (
    <RadioHeadLine
      band={<BandPicker snap={snap} mode="cw" onSnap={onSnap} onOpenSatellite={onOpenSatellite} />}
      mode={<span className="radio-vfo-tag">{CW}</span>}
      dial={<CockpitDial radio={snap.radio} onSnap={onSnap} onCommitDial={commitDial} wheelTune digitTune wheelStepHz={tuneStep} wheelSensitivity={wheelSensitivity} />}
      meter={<SMeterRow radio={snap.radio} />}
      extra={
        <span className="radio-head-speed" role="group" aria-label={t('cw.wpm.aria')} title={IS_MAC ? t('cw.wpm.title.mac') : t('cw.wpm.title')}>
          <button type="button" onClick={() => stepWpm(-1)} disabled={wpm <= WPM_MIN} aria-label={t('simple.speed.slower')} title={t('simple.speed.slower')}>
            −
          </button>
          <span className="radio-head-speed-val">
            {wpm} {WPM}
          </span>
          <button type="button" onClick={() => stepWpm(1)} disabled={wpm >= WPM_MAX} aria-label={t('simple.speed.faster')} title={t('simple.speed.faster')}>
            +
          </button>
        </span>
      }
      drawer={[inDrawer('tuning', tuningPane), inDrawer('bandGrid', bandGridPane), inDrawer('vfoB', vfoBPane), inDrawer('filterDsp', filterDspPane), inDrawer('levels', levelsPane)]}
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
    decode: decodePane,
    sent: sentPane,
    // Band activity is no pane of the frame: its stations stand on the two VFOs' band displays (VfoBandActivity),
    // under the same ⊞ Panels tick, which stays this window's record.
    copilot: copilotPane,
    spots: spotsPane,
    needed: neededPane,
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
  const [headFill] = useHeadFill(CW_HEAD_FILL_KEY)
  // WHAT IS ON THE BOARD: the factory board, less the panes the cockpit cannot build now and the ones the operator
  // ticked off in ⊞ Panels (`CW_FRAME_TICKS`). The ticks are read HERE and nowhere in what the cockpit hands over.
  const hiddenReadouts = readouts.hidden
  // The factory board as this window shows it: its arrangement, less the panes the cockpit cannot build now, the ones
  // `tick` says are off and the readouts hidden. (The head's factory height is taller once a radio scope is seen; a
  // height the operator dragged is the window's record and wins either way.)
  const factoryBoardOf = (tick: (id: CwPanelId) => boolean, hidden: readonly string[]) => {
    const on = new Set<string>((Object.keys(framePanes) as (keyof RadioFramePanes)[]).filter((id) => framePanes[id] != null && (CW_FRAME_TICKS[id]?.some(tick) ?? true)))
    return withHeadFill(radioBoardShown(radioBoardArranged(tallStrip ? CW_BOARD_RIG_SCOPE : CW_BOARD, arrangement), (w) => !hidden.includes(w) && (!isFramePane(w) || on.has(w))), headFill)
  }
  const shownKey = (Object.keys(framePanes) as (keyof RadioFramePanes)[]).filter((id) => framePanes[id] != null && (CW_FRAME_TICKS[id]?.some(shown) ?? true)).join(',')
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
    [shownKey, headFill, arrangement, tallStrip, hiddenReadouts, ownBoard, fixedBoard, builtKey],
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
    } else if (!radioBoard.change({ tick: id as CwPanelId }, show)) panels?.setPanelState(id as CwPanelId, show ? 'docked' : 'removed')
  }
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
    if (ownBoard) showBoard('cw', 'factory:cw')
    return true
  }
  // An arrangement is the factory board's: picking one from a board of the operator's own shows the factory board.
  const pickArrangement = (a: RadioArrangement) => {
    // An arrangement is another head (the Console's side columns, the Strip's one row): never on the air.
    if (radioBoard.lock === 'air') return refuseLocked('air')
    if (ownBoard || fixedBoard) {
      if (radioBoard.lock) return refuseLocked(radioBoard.lock)
      showBoard('cw', 'factory:cw')
    }
    setArrangement(a)
  }
  const boardControl = (
    <BoardControl
      place="cw"
      home="cw"
      factory={[
        { id: 'factory:cw', label: t('boards.factory.name') },
        // The Simple layout's board (features/layout): a default entry of the library, in both layouts.
        { id: CW_SIMPLE_BOARD.id, label: t('layout.simple'), title: t('layout.board.simple.cw.title'), fixed: true },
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
          frame="cw"
          // The arrangement is the window's: the Dashboard opening beside the frame narrows it and moves nothing.
          windowTier
          board={board}
          factory={ownBoard == null}
          catalog={WIDGET_CATALOG}
          renderWidget={(ctx) => renderRadioWidget(ctx, 'cw')}
          tabLabel={radioTabLabel}
          headDivider
          strip={renderTxStrip(splitEl, { tail: <FrameWide>{rotorEl}</FrameWide> })}
          dock={
            // THE DOCK, TWO HALF ROWS OF ONE HEIGHT (cockpit-panes.css `.radio-dock-cw`): the macro keys over the send
            // line (the keep row) on the left, the log line on the right at both rows' height. The keyer back-end and
            // the macro profile stand at the end of the keys' row (they decide what keys the rig and what a key
            // sends, so they are the dock's, never a pane's). The keyer's notices stand on the dock's top edge,
            // out of its flow, so one coming or going moves no key and changes no height.
            <RadioDock form="cw" className={editingMacro ? 'cockpit-txdock-editing' : undefined} dockRef={dockRef}>
              {!chrome.wide && shown('txmeters') && (
                <div className="radio-dock-meters">
                  <TxMeters radio={snap.radio} pinned />
                </div>
              )}
              <div className="cw-dock-notes">{keyerNotes}</div>
              <div className="radio-dock-cell cw-dock-keys">
                {dockKeys}
                <div className="cw-dock-settings">
                  {keyerSelect}
                  {profileSelect}
                </div>
              </div>
              {/* The log: the dock's cell in its row; on a narrow frame a box of one height that scrolls
                  (cockpit-panes.css `.radio-dock-body`). */}
              <div className="radio-dock-body">
                <RadioDockLog screen="cw" pinned={!!fieldDay}>{logPane}</RadioDockLog>
              </div>
              {sendRow}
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
              <PanelsMenu
                // After the panes, the board's readouts (the needle, the bars, VFO B, the Contact pane): display only,
                // kept per window beside the arrangement; Reset brings them back with the panes.
                items={[...host.menuItems, ...radioBoard.readoutItems(readouts.items)]}
                onToggle={tickEntry}
                // Undo of Band activity's entry is refused on the air, as the entry is (`useRadioBoardInUse`).
                onUndo={() => radioBoard.undo(panels.undoFlips, panels.undo)}
                canUndo={panels.canUndo}
                onReset={() => void resetBoard()}
                stopRoot='main.board-frame[data-frame="cw"]'
              />
            ) : undefined
          }
        />
        <SpotDialog
          open={spotOpen}
          onClose={() => setSpotOpen(false)}
          initialCall={spotCall}
          freqMhz={snap.radio.dialMhz}
          defaultComment="CW"
        />
      </RadioFrameProvider>
    )
  }

  return (
    <main className="layout single cw-cockpit" ref={cockpitRef} data-pane-drag={dropPane ? '' : undefined}>
      {headerEl}

      {keyerNotes}

      {/* THE SCOPE STRIP, ⊞-hideable since 2026-08-16 — the Phone twin of this gate carries the
          full reasoning. In short: the shell's four-child census is unchanged (one of the four is
          simply conditional), the gate is at the SHELL CHILD so no empty bordered box is left
          holding its `flex: 0 1 25%` basis and 8em floor, the Splitter goes with it (it drags
          --cw-scope-h, which is that basis, and would otherwise strand a seam), and
          `.cockpit-panes { flex: 1 1 0 }` takes the freed height with no rule change.

          Nothing here stops a transmission: the strip is a display plus click- and scroll-to-tune,
          and Stop TX / Tune sit in the TX strip, outside every ⊞ id (THE STOP LINE). Scroll-to-tune
          survives a hide/show because useWheelTune re-attaches on the TARGET's identity, not the
          hook's mount — which it did not do until this change; see the note there. */}
      {shown('scope') && (
        <>
      {scopeSectionEl(false)}
      <PaneSeam
        // Remounted when the default changes, so the new default is read (a stored height still wins).
        key={tallStrip ? 'rig-scope' : 'audio'}
        // The default here depends on the radio (25 % or 40 %), so a Reset forgets the stored height
        // rather than storing the default in force: the next radio opens on its own default.
        resetClears
        axis="y"
        varName="--cw-scope-h"
        strip={scopeRef}
        storageKey="nexus.split.cw.scope"
        min={SCOPE_SPLIT_MIN}
        max={SCOPE_SPLIT_MAX}
        // 25 % of the shell, every cockpit's waterfall default (2026-10-26); 40 % once a radio scope
        // is seen (`tallStrip`, the same in every view). A dragged height is kept.
        defaultPct={tallStrip ? 40 : 25}
        label={t('cw.scope.splitter.label')}
      />
        </>
      )}

      {/* THE TX STRIP (`txStrip` above), under the scope. */}
      {txStrip}

      {/* THE PANE REGION — one CockpitPaneFrame grid for every operator-content block.
          useRegionCols OWNS data-cols (measured from the region itself, stamped
          imperatively — never rendered here); the JSX renders exactly as many
          .cockpit-col groups as the tier: at 1 the two-column grouping simply stacks and
          the region is the scroller; at 2 it is transcripts+aux | log; at 3 DECODE takes
          the leading (widest) track on its own, which is what "the decode is the primary
          pane" means once growth is an fr share instead of a sole flex grower. Columns
          are implicit-row grids, so a pane hidden from ⊞ Panels leaves no empty cell.

          The leading column is not rendered when it would be EMPTY — every CW pane but the
          log is ⊞-removable, and an empty `.cockpit-col` is a `minmax(0,1fr)` grid row of
          dead space beside the log: the "band of empty black", one level below the empty
          TRACK maxCols already collapses. (It used to be merely cheap, because one track
          meant content-height rows; the track count is a content budget, not a width claim,
          so that state is now genuinely bounded — see useRegionCols. Phone's twin gate is
          `leadPresent`.) The key stays "main", so the log column reconciles unmoved.

          The columns are KEYED so a tier flip reconciles them by identity: the log
          column (and the transcript column) keep their fibers across 2↔3, because a
          pane that lands under a different column div is UNMOUNTED by React — which
          wiped every in-progress LogEntry field mid-QSO (fix-round D1, 2026-07-31;
          guarded by CwCockpit.structure.test.tsx). Aux panes still change columns on a
          2↔3 flip and do remount — their state (guide, candidates, slider values) lives
          in this component, so the residual is cosmetic and accepted.

          THE COLUMN DIVIDERS (layout L2) ride the region after its columns and move only the
          boundaries between them — Phone's twin, which says why. */}
      <div
        className="cockpit-panes"
        ref={panesRef}
        style={regionColsStyle(panels?.layout.cols)}
      >
        {/* Each column's children are ONE flat keyed list at every tier: a pane that stays in its
            column keeps its fiber across a 2↔3 flip only if its place in the tree is the same
            shape at both (a nested list at one tier and a flat one at the other remounts it). */}
        {cols === 3 ? (
          <>
            <div className="cockpit-col" key="main" ref={mainColRef}>
              {placed3[0].ids.map(placedPane)}
              {foldedRailBoxes(boxes, boxSel, (e) => onScreen.has(e), flow === 'stack')}
            </div>
            <div className="cockpit-col" key="aux" ref={auxColRef}>
              {[rigCtlSlot, ...placed3[1].ids.map(placedPane)]}
            </div>
            <div className="cockpit-col" key="log" ref={logColRef}>
              {[logSlot, ...placed3[2].ids.map(placedPane)]}
            </div>
          </>
        ) : (
          <>
            {leadCount + midCount > 0 && (
              <div className="cockpit-col" key="main" ref={mainColRef}>
                {[...merged.slice(0, rigAt).map(placedPane), rigCtlSlot, ...merged.slice(rigAt).map(placedPane)]}
                {foldedRailBoxes(boxes, boxSel, (e) => onScreen.has(e), flow === 'stack')}
              </div>
            )}
            <div className="cockpit-col" key="log" ref={logColRef}>
              {[logSlot, ...placed3[2].ids.map(placedPane)]}
            </div>
          </>
        )}
        {panels?.setCols && (
          <RegionColumnSeams
            region={panesRef}
            cols={cols}
            tracks={cols === 3 ? [mainColRef, auxColRef, logColRef] : [mainColRef, logColRef]}
            stored={panels.layout.cols}
            setCols={panels.setCols}
            splitLabel={t('cw.seam.columns.label')}
            widthLabel={t('pane.seam.logWidth.label')}
          />
        )}
        {/* A drag in flight, drawn inside the region (panes/PaneDrag); nothing at all otherwise. */}
        <PaneDropLayer drag={paneDrag} host={panesRef} />
      </div>

      {/* TX DOCK — the transmit chrome, pinned OUTSIDE the pane region so no pane layout,
          stored or hand-edited, can move, hide or scroll it away. Tune and Stop TX are up in
          the header and have no ⊞ id: that is THE STOP LINE, and it is the only part of this
          the rule requires. The F-key macros and the send bar have no id either — they are
          SENDERS, which the rule is indifferent to (Operate's Tx messages is a hideable one),
          so that is this cockpit keeping its one-click transmits where the operator put them,
          not a safety constraint. Same reading as the pane-region comment above. The TX meters
          keep their ⊞ id (`txmeters` in CW_PANEL_IDS — a readout, not a control) and render at
          the TOP of the dock: the panel changes height on key-down, and growing the dock
          downward would shift the Send button under the operator's pointer mid-QSO. */}
      <div
        className={`cockpit-txdock${editingMacro ? ' cockpit-txdock-editing' : ''}`}
        ref={dockRef}
      >
        {/* Transmit meters (SWR / ALC / Po / COMP) — only the meters the rig reports, and
            `pinned`, so the last send's readings stay on screen (dimmed) after the key is
            up. CW keys in short bursts: unpinned, the panel appeared and was gone before a
            reading could be read at all. See PhoneCockpit's dock for the full reasoning. */}
        {!chrome.wide && shown('txmeters') && <TxMeters radio={snap.radio} pinned />}

        {/* The keys: the grid CW always drew at 8, groups of four that wrap by width at 12 or 16
            (Settings ▸ CW ▸ Macro keys, `MacroBank`). */}
        {dockKeys}
        {sendRow}
      </div>
      <SpotDialog
        open={spotOpen}
        onClose={() => setSpotOpen(false)}
        initialCall={spotCall}
        freqMhz={snap.radio.dialMhz}
        defaultComment="CW"
      />
    </main>
  )
}
