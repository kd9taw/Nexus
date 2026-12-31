import { useEscStop } from '../useEscStop'
// ⚠️ THIS FILE IS ON THE MIGRATED LIST (i18n/hardcoded-strings.test.ts). Every reading in this
// cockpit is DATA and stays in the code — the dial, the audio offsets in Hz, the band, the
// tier, the decode depth, the split TX frequency, the next-slot seconds — and so does the
// technical vocabulary the header is built out of: the mode chips' own names and T/R slot
// lengths, `Native`/`Companion` (the backend's own words for the signal source, which the
// group tooltip interpolates beside them), the `Rx`/`Tx` of the two DF spinners, the `Hz`
// unit and the `SPLIT ▲` and `HOUND` annunciators. What moved is the prose around them.
//
// Nothing that stops or keys a transmission is in this file: Operate's stop line is Stop TX
// and Tune in `OperateQsoStrip.tsx` (both deferred, see that file's header) plus the Esc
// binding below, which is a keyboard handler with no string of its own.
import { Fragment, createRef, useCallback, useEffect, useId, useMemo, useRef, useState, type ComponentProps, type ReactNode, type Ref, type RefObject } from 'react'
import { t } from '../i18n'
import { contestName, contestShortName } from '../fdEvent'
import { engagedInQso } from '../alerts'
import type {
  AppSnapshot,
  BandChannel,
  ModeRequest,
  NeedAlert,
  NeedTag,
  PointedAt,
  Settings,
  SourceKind,
  Tier,
} from '../types'
import { isRxOnly, isBeacon, isOnAir } from '../types'
import type { NeedBandScopes } from '../features/needs'
import { lookupCall, sameCall } from '../callsign'
import { bandLabelForMhz } from '../band'
import { clampOffsetHz, toggleIgnored } from '../txMessages'
import { atuBypass, atuTune, closePanelWindow, openPanelWindow, getSettings, notifyErase, setSettings, setMsk144Period, type FdRulesetDto } from '../api'
import { WSPR_WATERFALL_WINDOW } from '../waterfall'
import { ftOverlay } from '../spectrum/overlays'
import { noCreditNote } from './FdAdvisories'
import { pointRotatorAtCall, redecode, startRunning, startSearchAndPounce, startQsoRecording, stopQsoRecording } from '../api'
import { setDecodeDepth } from '../api'
import { setSkipTx1 as setSkipTx1Cmd } from '../api'
import { pushToast, withErrorToast } from '../toast'
import { SplitControl } from './SplitControl'
import { RotorStrip } from './RotorStrip'
import { DfField, DF_RX, DF_TX, FtolField, msk144RxProps } from './DfField'
import { pointedTo } from './rotorPointAt'
import { FastGraph } from './FastGraph'
import { Waterfall, type WaterfallTag } from './Waterfall'
import { RfScopePane } from './RfScopePane'
import { FT_PALETTE_SCOPE } from '../waterfallPalette'
import { PaneSeam } from './PaneSeam'
import { TX_SPLIT_MAX, TX_SPLIT_MIN, WATERFALL_SPLIT_MIN } from '../features/paneSeam'
import { buildHighlightMap, OperateDecodes } from './OperateDecodes'
import { DecodeHistory, type DecodeSort } from '../decodeHistory'
import { FtTuckedControls, OperateQsoStrip } from './OperateQsoStrip'
import { TxMetersCell, TxMetersPane, TX_METERS_PANE_WEIGHT, TX_METERS_WHEN } from './TxMeters'
import { SpotDialog } from './SpotDialog'
import { DEFAULT_ROSTER_SORT, OperateRoster, type RosterSort } from './OperateRoster'
import { OperateRecall } from './OperateRecall'
import { CallStatsFrame } from './CallStatsPane'
import { RecentQsosFrame } from './RecentQsosPane'
import { TxPanel } from './TxPanel'
import { useFtTxMachine } from './useFtTxMachine'
import { useMoonDxGrid } from '../features/widgets/ft/moonSteer'
import { CockpitHeader } from './CockpitHeader'
import { PanelsMenu } from './PanelsMenu'
import { ArrangePanes } from './panes/ArrangePanes'
import { PaneDropLayer, usePaneDrag, type PaneDropTarget } from './panes/PaneDrag'
import { CockpitBox, boxLabels, foldedRailBoxes, pickForBox, useBoxSelection, type BoxSource } from './panes/CockpitBox'
import { paneRoleStyle } from './panes/CockpitPaneFrame'
import {
  BOX_IDS,
  GUIDED_PANEL_IDS,
  OPERATE_ARRANGE,
  OPERATE_PANELS,
  boxEntries,
  extrasIn,
  isBoxId,
  placeOf,
  type BoxId,
  type OperatePanelId,
  type PanelLayoutApi,
  type PanelState,
} from '../features/panelState'
import { columnsOf, placedColumns, stockColumn, type PaneColumn, type PaneDrop } from '../features/panelPlace'
import { panelHost, type PanelHostSpec } from '../features/panelHost'
import {
  CLASSIC_FLOOR,
  CLASSIC_VARS,
  ROSTER_FLOOR,
  ROSTER_SCALE,
  ROSTER_VARS,
  classicCommit,
  classicReset,
  classicScale,
  classicStyle,
  classicWidths,
  rosterStyle,
} from '../features/operateColumns'
import { surfaceGet, surfaceSet } from '../features/windowScope'
import { FrequencyControl } from './FrequencyControl'
import { TuningStrip } from './TuningStrip'
import { IS_MAC, FN_KEY_HINT } from '../platform'
import { BoardFrame } from '../features/boards/BoardFrame'
import type { BoardTier } from '../features/boards/boardGrid'
import { eraseWindows, ftKeyAction, txKeyStepHz, type EraseWindow, type FtKeyAction } from './ftKeys'
import { tx4AfterKey } from './tx4Final'
import { SignalOrderProvider, useHighlightOrder } from '../features/signalOrder'
import { useSignalHighlights } from '../features/signalHighlights'
import { WIDGET_CATALOG } from '../features/widgets/registry'
import { showBoard, useBoardInUse } from '../features/widgets/boardHost'
import { placeLock, usePlaceLock } from '../features/widgets/boardLocks'
import { useLayout } from '../features/layout'
import { factoryBoards, isSimpleBoardId } from '../features/widgets/factoryBoards'
import { boardEditContext, editOwnBoard, makeOwnBoard, refuseLocked, sameHead } from './boardActions'
import { addWidget, boardHas, removeWidget, replaceWidget, type EditContext, type EditResult } from '../features/boards/boardEdit'
import { restoreTarget } from '../features/boards/boardLibrary'
import { isFactoryBoardId, type Board } from '../features/boards/boardSchema'
import type { BoardLock } from './BoardControl'
import { FT_EME_BOARD, FT_GUIDED_BOARD, FT_TOGGLED, ftFactoryBoard, ftFactoryHas, ftHeadWithout, ftTabLabel, renderFtWidget } from '../features/widgets/ft/ftBoards'
import { useBoardEdit } from '../features/boards/boardEditMode'
import { ftBoardOf, type FtStored } from '../features/widgets/ft/ftMigrate'
import { FtFrameProvider, waterfallHold, type FtFrameActions } from '../features/widgets/ft/ftFrame'
import { eraseFtWindow } from '../features/widgets/ft/FtWidgets'
import { selectStation, useWidgetSelection, widgetSelection } from '../features/widgets/selectionBus'
import { FtDock } from './FtDock'
import { FtBoardTools, FtFrameStrip, FtPower, useFtHeadFill, withHeadFill } from './ftScreen'

interface Props {
  /** Configured companion UDP listen address (Settings) — shown instead of a
   * hardcoded :2237 so a moved WSJT-X port reads truthfully. */
  companionAddr?: string
  /** Field Day master switch + the active event's ruleset facts — the warn-only
   * banned-mode chip in the header (a passive status div, outside every
   * ⊞-removable pane; nothing is ever removed or disabled by rule). */
  fdActive?: boolean
  fdRuleset?: FdRulesetDto | null
  /** The picked contest's rules-file id (`settings.fdEvent`; blank is ARRL Field Day), named by the
   *  header's "Contest: …" chip while `fdActive`, and the chip's click: the Contest screen. The chip
   *  needs both; the pop-out passes neither switch nor screen, and draws none. */
  fdEvent?: string
  onOpenContest?: () => void
  /** Open the Needed section (Hunt ▸ Needed): the Board button of the frame's Needed on this band. Absent: no button. */
  onOpenNeeded?: () => void
  /** Calls of DXpeditions that are ON THE AIR NOW and announced SuperFox (the propagation
   * snapshot's workable-now cards, `ft8Mode === 'SuperFox'`). Nexus does not decode SuperFox
   * in this version, so the header names them beside the Hound button — an operator has to
   * learn that before they call, not halfway through a pileup that never answers. Empty or
   * absent ⇒ no notice at all. */
  superFoxCalls?: string[]
  snap: AppSnapshot
  theme: string
  /** Active mode/tier (authoritative from the snapshot's link). */
  tier: Tier
  /** How wide the waterfall draws its RX/TX markers on this tier (`markerWidthHz`, WSJT-X's
   *  bracket), passed straight through to it. Absent ⇒ the single line. Paint only. */
  markerWidthHz?: number | null
  onTierChange: (t: Tier) => void
  /** Open the Logbook filtered to a callsign (#192) — handed to the recall card in the side
   *  rail, whose previous-contact rows become clickable when it is present. Omitted ⇒ inert. */
  onOpenLogbook?: (call: string, id?: string | null) => void
  /** Switch the RX signal source (native engine vs WSJT-X companion over UDP). */
  onSourceChange: (k: SourceKind) => void
  /** Click-to-tune on the waterfall: left=TX, right=RX, both buttons=TX+RX. */
  onTune: (freqHz: number, target: 'tx' | 'rx' | 'both') => void
  /** Work / answer a decoded station (double-click a decode or roster row). */
  onCall: (call: string, grid?: string, message?: string, snr?: number, freq?: number) => void
  /** The persistent blocked-callsigns list (settings.blockedCalls). When provided, the
   * cockpit's ignore surfaces read it instead of the session-only set. */
  blockedCalls?: string[]
  /** Toggle a call on the persistent blocklist (api.setBlockedCalls — the narrow write).
   * When absent, Alt-double-click falls back to the session-only dimming set. */
  onToggleBlocked?: (call: string) => void
  /** Set the TX audio drive level (0.0–1.0) — the Drive slider. */
  onSetTxLevel: (level: number) => void
  /** Band plan (channel select) shown in the header — FT8/FT4 freq+band moved
   * out of the global TopBar into the cockpit header. */
  bandPlan: BandChannel[]
  /** Commit a dial/band/mode change (the app's setFrequency handler). */
  onSetFrequency: (dialMhz: number, band: string, mode: string) => void
  /** Switch the QSO sequencer role (Call CQ / Monitor). */
  onSetMode: (mode: ModeRequest) => void
  /** Set the transmit period (Tx 1st/even vs Tx 2nd/odd). */
  onSetTxEven: (even: boolean) => void
  onSetTxCycleAuto: (auto: boolean) => void
  /** Re-arm the current QSO message. */
  onResend: () => void
  /** Send in-QSO free text (Tx5). */
  onFreetext: (text: string) => void
  /** Log the active QSO now (inline button). */
  onLog: () => void
  /** WSJT-X Tx-slot click: force `text` as the next transmission to `call`. */
  onOverrideTx: (call: string, grid: string | null, text: string) => void
  /** Halt TX immediately (the Esc key — same api as the Stop TX button). */
  onHaltTx: () => void
  /** TX-control cluster consolidated into the QSO strip (beside CQ/S&P). */
  onSetTxEnabled?: (on: boolean) => void
  onSetTune?: (on: boolean) => void
  onSetHoldTxFreq?: (on: boolean) => void
  /** Apply a fresh snapshot returned by a cockpit-local api call. */
  onSnap?: (s: AppSnapshot) => void
  /** Roger the final with RRR instead of RR73 (Settings preferRrr). */
  preferRrr?: boolean
  /** Saves Settings preferRrr (the board frame's Alt+R / Ctrl+R: Tx4 RR73 / RRR, components/tx4Final). */
  onSetPreferRrr?: (on: boolean) => void
  /** Settings' "Alternate Erase button behavior" (alternateEraseButton): which window Alt+E empties first
   *  (components/ftKeys `eraseWindows`). On unless false, as WSJT-X 3.0.2 ships it. Each window's own Erase is
   *  untouched by it. */
  alternateErase?: boolean
  /** Bumps when a QSO was logged with "Clear DX call after logging" on — the
   * panel's DX fields wipe (stock WSJT-X option). */
  dxClearTick?: number
  /** Operator QSO macros — the Tx5 free-text datalist suggestions. */
  qsoMacros?: string[]
  /** The compact Call Roster (a wired StationList) shown in the Classic side column. */
  roster: ReactNode
  /** Award-need tier per call — drives the Roster layout's Need column + sort. */
  needByCall: Map<string, NeedTag>
  /** Full NeedAlerts per call — drives the band-activity decode feed's need icons +
   * row colour. Forwarded to every OperateDecodes instance. */
  needAlertsByCall?: Map<string, NeedAlert[]>
  /** The operator's per-type alert band scopes — forwarded to every OperateDecodes so the
   * need icons honour them exactly as the sound/toast does. The ROSTER needs none: its
   * alerts arrive already scoped. */
  needScopes?: NeedBandScopes
  /** Currently selected/open station (highlighted in the Roster layout). */
  selectedCall: string | null
  /** Select (open) a station from the Roster layout (single click). */
  onSelect: (call: string) => void
  /** Deselect — clear the app-wide selected station (App: `selectPeer(null)`).
   *
   * #204 (KR4FQG). The callsign card reads `selectedCall || snap.qso.dxcall`, and BOTH are
   * owned outside this component: `selectedCall` is the backend's `activePeer` and the QSO's
   * dxcall is the sequencer's. `clearDx` touched neither, so nothing anywhere put the card
   * back to empty — the reporter was told F4 did it and F4 could not. This is the half of the
   * clear this component cannot do for itself; the other half is local (`dismissedCall`).
   * Optional so a host that has no selection to clear (the detached panel) can omit it. */
  onClearSelection?: () => void
  /** Layout: 'classic' (WSJT-X — Band Activity dominant + compact roster aside) or
   * 'roster' (GridTracker — the full sortable Call Roster dominant). */
  layoutMode: 'classic' | 'roster'
  onLayoutMode: (m: 'classic' | 'roster') => void
  /** Open Operate in its own window (omit when already standalone). */
  onPopOut?: () => void
  /** Which panels this surface shows, hides, or has torn off. Owned by the HOST
   * (App's `.operate-host` / DetachedPanel), never here — the cockpit remounts and
   * would lose it. */
  panels: PanelLayoutApi<OperatePanelId>
  /** Recall a saved memory (App applies settings + retune + cockpit switch).
   * Absent when the Memories feature is disabled — the MEM strip then hides. */
  /** Open Settings at a section id (see settings/registry.ts). Absent ⇒ the surfaces that
   * point at Settings stay plain text. */
  onOpenSettings?: (target: string) => void
  /** Wheel sensitivity (Settings) — how much scroll one tuning step costs on the readout. */
  wheelSensitivity?: number
  /** True when the cockpit is the active view. The cockpit stays MOUNTED across
   * navigation (so Band Activity keeps accumulating in the background); this flag
   * pauses the waterfall's render loop while it's hidden. */
  active?: boolean
  /** What the window lends this cockpit's BOXES (2026-10-07) — exactly what it lends the dashboard
   *  rail. Absent ⇒ no box is drawn or offered, whatever the record says (Phone's rule): the hosted
   *  Remote page and the pop-out lend none. */
  boxes?: BoxSource
  /** Draw the FT screen in its board frame: the radio line and the waterfall in the head, the strip, the
   *  board's feeds, and the dock with Tx1–Tx6 and the log box. EVERY WINDOW DRAWS THIS FORM: the main
   *  window's FT screen and the pop-out (DetachedPanel). Absent: the cockpit as it stood before the frame,
   *  which no window draws any more and which the tests of its own parts still mount; its Classic layout
   *  holds the Tx1–Tx6 machine as a fixed part of its middle column. In neither form is the machine a pane:
   *  it has no id, so nothing can tick it, close it, arrange it or name it. */
  framed?: boolean
}

/** Mode chips, in the order the cockpit presents them (popular modes first). */
// The DX-area cockpit operates the structured WSJT-X modes only. TempoFast/TempoDeep live in
// the MSG (Chat) area — no mixed tier picker.
/** The cockpit header's own mode row stays FT8/FT4 ONLY. The full tier set —
 *  including the six receive-only WSJT-X modes — lives in the TOP BAR pills,
 *  which is where the operator already picks a tier; duplicating ten tiles into
 *  the cockpit header made the same choice appear in two places, one of which
 *  was easy to miss. */
//
// THE TIER NAMES AND THEIR T/R SLOT LENGTHS ARE TOKENS and stay written here; only the
// explanation is a word, and it resolves through a getter so the record is not frozen to
// whichever locale loaded this module first (the registry rule, batch 3).
const MODES: { tier: Tier; label: string; slot: string; title: string }[] = [
  {
    tier: 'FT8',
    label: 'FT8',
    slot: '15s',
    get title() {
      return t('operate.mode.ft8.title')
    },
  },
  {
    tier: 'FT4',
    label: 'FT4',
    slot: '7.5s',
    get title() {
      return t('operate.mode.ft4.title')
    },
  },
  // FT2 sits beside its siblings here because it IS one: a slotted digital QSO
  // tier running the same FT8/FT4 sequencer, just faster. Decodium's mode, not
  // WSJT-X's — hence the attribution in the tooltip, where the operator can see
  // which population they are calling into.
  {
    tier: 'FT2',
    label: 'FT2',
    slot: '3.75s',
    get title() {
      return t('operate.mode.ft2.title')
    },
  },
]

/** WSJT-X's DXpedition ROLE name and the annunciator that reports it — protocol tokens (an
 *  expedition announces itself as running "Fox/Hound"), not words a translator replaces. */
const HOUND_LABEL = 'Hound'
const HOUND_BADGE = 'HOUND'


/** The two RX signal sources, named exactly as the BACKEND names them: `radio.sourceLabel`
 *  is interpolated into the group tooltip beside these buttons, so a translated button would
 *  disagree with the live readout next to it. Tokens, like a mode name. */
const SOURCE_NATIVE = 'Native'
const SOURCE_COMPANION = 'Companion'

/** WSJT-X's stock UDP endpoint, shown when Settings names no other. A HOST AND PORT never
 *  belongs inside a translatable sentence — it is interpolated in, like a frequency. */
const DEFAULT_COMPANION_ADDR = '127.0.0.1:2237'


/** Is this saved special-op value Hound? `superhound` is a RETIRED alias that the engine
 *  treats as plain Hound (settings.rs), so a settings file carrying it reads as Hound ON —
 *  never as a third state, and never as its own choice on the button. */
const isHound = (op: Settings['specialOp'] | undefined): boolean =>
  op === 'hound' || op === 'superhound'

const NO_MACROS: string[] = []
/** Stable empty default — a fresh `[]` per render would re-run every memo that reads it. */
const NO_CALLS: string[] = []

/** Operator-facing names for the removable panels (the ⊞ Panels menu). Resolved when the
 *  menu is BUILT — a module constant would freeze the first locale loaded. The boxes are named
 *  by what they show (CockpitBox `boxLabels`). */
const panelLabels = (): Record<Exclude<OperatePanelId, BoxId>, string> => ({
  waterfall: t('operate.panel.waterfall'),
  rfScope: t('rfScope.title'),
  bandActivity: t('operate.panel.bandActivity'),
  callRoster: t('operate.panel.callRoster'),
  rxfreq: t('operate.panel.rxfreq'),
  neededBand: t('neededBand.title'),
  stations: t('operate.panel.stations'),
  txmeters: t('operate.panel.txmeters'),
  txMetersPane: t('meters.tx.pane.title'),
  recall: t('operate.panel.recall'),
  stats: t('callStats.pane.title'),
  recent: t('recentQsos.pane.title'),
  guidedContact: t('guided.panel.contact'),
  guidedCallers: t('guided.panel.callers'),
  guidedWorkable: t('guided.panel.workable'),
  guidedWatching: t('guided.panel.watching'),
  moon: t('moon.title'),
})

/** What each layout can render — the menu lists only these, so a panel the current layout has no
 *  place for can't be ticked into nowhere. Since every FT pane can stand in both layouts (the operator's
 *  pick, 2026-10-07), each also lists the panes only the other draws in stock (OPERATE_ARRANGE `extra`):
 *  the Call Roster in Classic, Stations in Roster, unticked until added.
 *  THE Tx1–Tx6 MACHINE IS IN NEITHER LIST AND HAS NO ID: it is the frame's dock (FtDock), and a fixed part of
 *  Classic in the cockpit as it stood before the frame. No tick, no ✕ and no grip can reach it. */
const LAYOUT_PANELS: Record<'classic' | 'roster', readonly OperatePanelId[]> = {
  classic: ['waterfall', 'rfScope', 'bandActivity', 'rxfreq', 'stations', 'callRoster', 'recall', 'stats', 'recent', 'txmeters', 'txMetersPane'],
  roster: ['waterfall', 'rfScope', 'callRoster', 'bandActivity', 'rxfreq', 'stations', 'recall', 'stats', 'recent', 'txmeters', 'txMetersPane'],
}

/** Where the rail side is stored (per surface): 'left', or anything else for the stock right. */
const RAIL_SIDE_KEY = 'nexus.operate.railSide'
/** Per surface: the callsign tags on the FT waterfall (#312), on unless turned off. */
const WF_CALLS_KEY = 'nexus.operate.waterfallCalls'
/** How many rows of callsign tags the FT waterfall stacks before it counts the rest. */
const WF_CALL_LANES = 3

/** Classic's column dividers' names, by the pair they sit between (column indices in grid order
 *  with the rail on the right: 0 Band Activity, 1 the Rx Frequency column, 2 Stations). Resolved
 *  per render, so a locale change reaches them. */
const classicSeamLabel = (pair: string): string =>
  pair === '0-1'
    ? t('operate.seam.decodesQsocol.label')
    : pair === '1-2'
      ? t('operate.seam.qsocolStations.label')
      : t('operate.seam.stationsDecodes.label')

/** Side-rail occupants per layout — the rail unmounts when all of them are removed.
 *  Classic's rail is the Stations roster alone since the decode-first rebuild: the
 *  Rx-Frequency pane + Tx machine hold their own middle column (.cockpit-qsocol). */
const SIDE_PANELS: Record<'classic' | 'roster', readonly OperatePanelId[]> = {
  classic: ['stations'],
  roster: ['bandActivity', 'rxfreq'],
}

/** Classic three-column geometry: Band Activity | the promoted Rx-Frequency column
 *  (decode pane + Tx1–Tx6 machine) | the Stations roster. Drives the populated-column
 *  count (`data-cols`) so removing panels collapses the grid track-for-track. The middle
 *  column ALWAYS stands (`CLASSIC_TX_COLUMN`): the Tx1–Tx6 machine is a fixed part of it. */
const CLASSIC_COLUMNS: readonly (readonly OperatePanelId[])[] = [
  ['bandActivity'],
  ['rxfreq'],
  ['stations'],
]
/** The index of Classic's column that holds the Tx1–Tx6 machine, and its place among the arranged columns. */
const CLASSIC_TX_COLUMN = 1
const CLASSIC_TX_PLACE = 'b'

/** ⊞ ARRANGE'S FILL PANES (2026-10-07): the four feeds, which share their column's height by weight in the
 *  arranged columns. The Tx1–Tx6 machine and the callsign card are content-sized there, as everywhere. */
const FILL_PANES = ['bandActivity', 'rxfreq', 'callRoster', 'stations', 'txMetersPane'] as const
type FillPane = (typeof FILL_PANES)[number]
const isFillPane = (id: OperatePanelId): id is FillPane => (FILL_PANES as readonly string[]).includes(id)

/** A fill pane's weight: the share the stock layouts give it beside another — Band Activity's 1.6 : 1
 *  over Rx Frequency in Roster's rail, Stations' 1.8 in Classic's, the large TX meters pane's less than 1
 *  (TX_METERS_PANE_WEIGHT) — and 1 for the others. */
const FILL_WEIGHT: Partial<Record<OperatePanelId, number>> = { bandActivity: 1.6, stations: 1.8, txMetersPane: TX_METERS_PANE_WEIGHT.operate }
const weightOf = (id: OperatePanelId): number => FILL_WEIGHT[id] ?? 1

/**
 * The strip's "next slot" countdown: the seconds to the next period from the last poll's `nextSlotMs`, counted down
 * four times a second, around the strip alone. Only what `children` draws (the strip) renders on a tick; the cockpit
 * and the board's lists render on a poll, as before (#611). Ticks only while `active`, as the cockpit's own ticker
 * did: the cockpit stays mounted across navigation, and a hidden one must not render four times a second.
 */
function SlotCountdown({ anchor, active, children }: { anchor: RefObject<{ ms: number; at: number }>; active: boolean; children: (nextSlotSec: number) => ReactNode }) {
  const [, tick] = useState(0)
  useEffect(() => {
    if (!active) return
    const id = window.setInterval(() => tick((t) => (t + 1) % 1000), 250)
    return () => window.clearInterval(id)
  }, [active])
  const base = anchor.current!
  return <>{children(Math.max(0, Math.ceil((base.ms - (Date.now() - base.at)) / 1000)))}</>
}

/** The dividers of one arranged column (Phone's rule: a divider stands between two fill panes that are
 *  adjacent in a column). Taken top to bottom, each pane in one pair at most, so each divider moves only its
 *  own two panes and keeps their stock total (PaneSeam `scale`, CockpitPaneFrame `split`). */
function fillPairs(ids: readonly OperatePanelId[]): Array<[FillPane, FillPane]> {
  const out: Array<[FillPane, FillPane]> = []
  for (let i = 0; i + 1 < ids.length; i++) {
    const [a, b] = [ids[i], ids[i + 1]]
    if (isFillPane(a) && isFillPane(b)) {
      out.push([a, b])
      i++
    }
  }
  return out
}

/**
 * The Operate cockpit — the nerve center's primary operating surface. The
 * waterfall is the centerpiece (not a detached rail); a prominent mode selector
 * drives the live native decoder (FT8/FT4/TempoFast/TempoDeep); the Band Activity table
 * accumulates, freezes-on-hover, filters and sorts. Click the waterfall to tune
 * RX (or shift-click for TX); single-click a decode to select it into the Tx
 * panel; double-click to work the station (stock WSJT-X click model).
 */
export function OperateCockpit({
  snap,
  theme,
  tier,
  markerWidthHz,
  onTierChange,
  onOpenLogbook,
  bandPlan,
  onSetFrequency,
  onSourceChange,
  onTune,
  onCall,
  blockedCalls,
  onToggleBlocked,
  onSetTxLevel,
  onSetMode,
  onSetTxEven,
  onSetTxCycleAuto,
  onResend,
  onFreetext,
  onLog,
  onOverrideTx,
  onHaltTx,
  onSetTxEnabled,
  onSetTune,
  onSetHoldTxFreq,
  onSnap,
  preferRrr = false,
  onSetPreferRrr,
  alternateErase = true,
  dxClearTick = 0,
  qsoMacros = NO_MACROS,
  roster,
  needByCall,
  needAlertsByCall,
  needScopes,
  selectedCall,
  onSelect,
  onClearSelection,
  layoutMode: layoutPick,
  onLayoutMode: onLayoutPick,
  onPopOut,
  panels,
  active = true,
  companionAddr,
  fdActive = false,
  fdRuleset = null,
  fdEvent = '',
  onOpenContest,
  onOpenNeeded,
  superFoxCalls = NO_CALLS,
  onOpenSettings,
  wheelSensitivity,
  boxes,
  framed = false,
}: Props) {
  // The waterfall strip its height divider sizes: the divider sets its CSS var on the strip's
  // parent (.cockpit-body, a box-less `.cockpit-flat` wrapper) and measures the range the layout
  // honours in the box the strip is laid out in, the shell (the sheet caps the strip at 60 % of it).
  const wfRef = useRef<HTMLElement>(null)
  // The two resizable side-rail panes in roster mode (Band Activity above, Rx Frequency
  // below) + the seam that splits them. A sole survivor auto-fills because flex-grow is
  // share-driven (`--pane-share`), so deleting Band Activity grows Rx Frequency to fill.
  const decodesSideRef = useRef<HTMLDivElement>(null)
  const rxfreqRef = useRef<HTMLDivElement>(null)
  // The lower grid (its templates consume the column tokens the column dividers paint on it: a
  // grid template cannot read a variable off its children) and the columns those dividers sit
  // between (layout L5). Classic: Band Activity | the Rx Frequency column (qsocol) | the Stations
  // rail; Roster: the Call Roster | the side rail.
  const lowerRef = useRef<HTMLDivElement>(null)
  const decodesRef = useRef<HTMLDivElement>(null)
  const qsocolRef = useRef<HTMLDivElement>(null)
  const classicSideRef = useRef<HTMLElement>(null)
  const rosterMainRef = useRef<HTMLDivElement>(null)
  const rosterSideRef = useRef<HTMLElement>(null)
  // Classic's Tx1–Tx6 machine, which the divider above it sizes (layout L5).
  const txRef = useRef<HTMLElement>(null)
  // ⊞ ARRANGE (2026-10-07): the fill panes of the arranged columns, for the divider between two of them
  // to measure (PaneSeam), and the boxes' selection — the cockpit's own, never the window's (CockpitBox).
  const fillRefs = useMemo(
    () => ({
      bandActivity: createRef<HTMLDivElement>(),
      rxfreq: createRef<HTMLDivElement>(),
      callRoster: createRef<HTMLDivElement>(),
      stations: createRef<HTMLDivElement>(),
      txMetersPane: createRef<HTMLDivElement>(),
    }),
    [],
  )
  const boxSel = useBoxSelection()
  // Only apply a stored share; an un-dragged pane keeps the CSS default proportions.
  const shareStyle = (id: OperatePanelId): React.CSSProperties | undefined => {
    const s = panels.layout.share[id]
    return s != null ? ({ '--pane-share': s } as React.CSSProperties) : undefined
  }
  // Which side the rail stands on (layout L5): Classic's Stations rail, Roster's Band Activity +
  // Rx Frequency rail. A layout choice like Classic / Roster, per surface. CSS `order` and the
  // mirrored templates move it (styles.css `[data-rail='left']`), so no pane changes its place in
  // the tree and nothing remounts.
  const [railLeft, setRailLeft] = useState(() => surfaceGet(RAIL_SIDE_KEY) === 'left')
  const railNoteId = `${useId()}-rail`
  const toggleRail = () => {
    const next = !railLeft
    surfaceSet(RAIL_SIDE_KEY, next ? 'left' : 'right')
    setRailLeft(next)
  }
  const source = snap.radio.source

  // Live next-slot countdown: the snapshot's nextSlotMs only updates each poll,
  // so anchor it to wall-clock on each new value and tick locally for a smooth
  // 1-second cadence (the WSJT-X period clock operators watch).
  // Cockpit-owned decode histories, one per pane role, shared by BOTH layouts —
  // the cockpit stays mounted across layout switches (and navigation), so the
  // decode window survives Classic ↔ Roster instead of wiping to "no decodes"
  // mid-session (operator report 2026-07-21).
  const bandHistRef = useRef(new DecodeHistory())
  const rxHistRef = useRef(new DecodeHistory())
  // Band Activity's and the Call Roster's sorts live here too, for the same reason: the region remounts
  // its panes when it switches between today's tree and the arranged columns (⊞ Arrange's first move,
  // and the dashboard rail's boxes folding in below `lg` and out again), and a sort held in the pane
  // went back to Time or Need each time.
  const [bandSort, setBandSort] = useState<DecodeSort>('time')
  // Band Activity's search box text, held here for the same reason, and like the sort never stored:
  // a restart opens on the whole band.
  const [bandSearch, setBandSearch] = useState('')
  const [rosterSort, setRosterSort] = useState<RosterSort>(DEFAULT_ROSTER_SORT)
  // The RF scope pane's FT overlay: the last period's decodes and the RX/TX offsets, at dial ± offset.
  const rfFt = useMemo(
    () => ftOverlay(snap.recentDecodes ?? [], snap.radio.rxOffsetHz, snap.radio.txOffsetHz, snap.radio.sideband, snap.earlierDecodes),
    [snap.recentDecodes, snap.earlierDecodes, snap.radio.rxOffsetHz, snap.radio.txOffsetHz, snap.radio.sideband],
  )
  const slotBase = useRef({ ms: snap.radio.nextSlotMs, at: Date.now() })
  useEffect(() => {
    slotBase.current = { ms: snap.radio.nextSlotMs, at: Date.now() }
  }, [snap.radio.nextSlotMs])
  // The strip's "next slot" countdown ticks in `SlotCountdown`, around the strip alone: a tick here
  // re-rendered the whole cockpit four times a second, and every list on the FT board with it (#611).

  // --- QSO recording (audio bridge) — same toggle as the Phone cockpit; the
  // global TopBar ● REC badge is the persistent stop once recording is on.
  const [recBusy, setRecBusy] = useState(false)
  // Tuning step (Hz) for the header's TuningStrip nudge/step — shared with the
  // step selector, same control CW/Phone carry (dial-nudge + VFO/RIT/XIT).
  // Tuning step, persisted per cockpit ('nexus.operate.tuneStep'): the cockpit unmounts on every
  // mode switch, so plain state reset the step to 100 Hz on each round-trip (FTDX10
  // report 2026-07-21 — the third remount-state-loss bug today). localStorage so a
  // CW operator's 10 Hz survives restarts too, like nexus.cw.sensitivity.
  const [tuneStep, setTuneStep] = useState(() => {
    try {
      const v = Number(localStorage.getItem('nexus.operate.tuneStep'))
      return Number.isFinite(v) && v > 0 ? v : 100
    } catch {
      return 100
    }
  })
  useEffect(() => {
    try {
      localStorage.setItem('nexus.operate.tuneStep', String(tuneStep))
    } catch {
      /* ignore */
    }
  }, [tuneStep])
  // Skip Tx1 is the station's own session setting: the box draws the snapshot's value, so a
  // computer driving a station shows the station's, and a click draws the station's answer. A
  // refusal is said; the box keeps the value the station still has.
  const skipTx1 = snap.radio.skipTx1 ?? false
  const handleSkipTx1 = useCallback(
    (v: boolean) => {
      void withErrorToast(() => setSkipTx1Cmd(v), t('operate.strip.skipTx1.failed')).then((s) => {
        if (s) onSnap?.(s)
      })
    },
    [onSnap],
  )
  const recording = snap.radio.qsoRecording
  const toggleRecord = () => {
    if (recBusy) return
    setRecBusy(true)
    const fn = recording ? stopQsoRecording : startQsoRecording
    fn()
      .then((s) => onSnap?.(s))
      // ONE whole sentence per outcome, never "Could not " plus a verb.
      .catch(() =>
        pushToast(
          recording
            ? t('operate.header.record.stopFailed')
            : t('operate.header.record.startFailed'),
          'error',
        ),
      )
      .finally(() => setRecBusy(false))
  }

  // --- DXpedition special-op selector ---
  // Fetched on mount and again whenever the screen is shown or hidden (lightweight — just reads the one field), so a
  // change made in Settings meanwhile is the one shown. After the operator picks a chip we patch specialOp + save,
  // then update local state. In the board frame this is the ONE Hound state: the radio line's Hound control is
  // handed it and `handleSpecialOp` (FtFrameActions), so the strip's HOUND badge follows a toggle made there.
  const [specialOp, setSpecialOp] = useState<NonNullable<Settings['specialOp']>>('none')
  const specialOpLoaded = useRef(false)
  useEffect(() => {
    let alive = true
    const load = () => getSettings()
      .then((s) => {
        if (alive) {
          setSpecialOp(s.specialOp ?? 'none')
          specialOpLoaded.current = true
        }
      })
      .catch(() => {})
    void load()
    return () => { alive = false }
  }, [active])

  const handleSpecialOp = (val: NonNullable<Settings['specialOp']>) => {
    if (val === specialOp) return
    setSpecialOp(val)
    // Patch the one field: fetch current saved settings, apply the change, save.
    getSettings()
      .then((s) => setSettings({ ...s, specialOp: val }))
      .then((freshSnap) => onSnap?.(freshSnap))
      .catch(() => {})
  }

  // --- JTAlert highlight map (built once per highlights array reference) ---
  const highlightMap = useMemo(
    () => buildHighlightMap(snap.highlights),
    [snap.highlights],
  )

  // Spot-to-cluster popup: open state + the call to pre-fill (from the toolbar button or a roster row).
  const [spotOpen, setSpotOpen] = useState(false)
  const [spotSeedCall, setSpotSeedCall] = useState('')
  // The Guided board's free text box, behind the dock's Tx messages key (OperateQsoStrip `FtTuckedControls`): held
  // here, so closing the key keeps what was typed, as the strip's own box keeps it.
  const [guidedFree, setGuidedFree] = useState('')
  const openSpot = (call: string) => {
    setSpotSeedCall(call)
    setSpotOpen(true)
  }
  // #204 — THE CALLSIGN CARD'S DISMISSAL. The call the operator last cleared, so the card can
  // go back to empty without this component pretending to own either of the two values it is
  // derived from. It is scoped to a CALL rather than a boolean on purpose: a plain "hidden"
  // flag would have to be reset by hand from every path that changes who the card is about,
  // and the one that would get missed is the CQ auto-answer, where a QSO starts with no click
  // anywhere. Comparing against the current call needs no reset at all.
  const [dismissedCall, setDismissedCall] = useState<string | null>(null)
  // #204: the station the card's own "Calling …" button opened. It leads the card until the
  // operator selects someone else or clears the selection, which drops it — a local override
  // rather than a backend selection, so a station heard only as the one being CALLED still shows.
  const [cardCall, setCardCall] = useState<string | null>(null)
  useEffect(() => {
    setCardCall(null)
  }, [selectedCall])
  // The card's current subject, readable from `clearDx` — which is created once, like `keyRef`.
  const recallCallRef = useRef<string | null>(null)
  // The blocked-callsigns set (Alt-double-click a decode/roster row). PERSISTED and
  // engine-honored when App wires `blockedCalls`/`onToggleBlocked` (the auto-responder
  // never answers a listed call); the session-only useState survives as the fallback for
  // hosts that don't (detached panels, tests) — there it remains display-only dimming.
  const [sessionIgnored, setSessionIgnored] = useState<ReadonlySet<string>>(() => new Set())
  const ignored: ReadonlySet<string> = useMemo(
    () =>
      blockedCalls != null
        ? new Set(blockedCalls.map((c) => c.trim().toUpperCase()))
        : sessionIgnored,
    [blockedCalls, sessionIgnored],
  )

  // --- Panel visibility (⊞ Panels). The record is per-SURFACE and host-owned; here we
  // only read it and render accordingly. A panel with no stored state is docked. The
  // render glue (shown/sideShown/mainShown/dataCols/menuItems) is derived by the reusable
  // panelHost primitive from this layout's spec — so a new cockpit is a spec, not a copy.
  // WHICH station the card is about, and the order is the whole of it: an explicit
  // click WINS over the sequencer. `selectedCall` is the operator saying "show me this
  // one"; `snap.qso.dxcall` is the station the sequencer is actually working, and it
  // fills in when they have not clicked — which is most of an FT8 session, because
  // double-clicking a decode starts a QSO without ever selecting a peer. Reading only
  // the click left the card blank through every contact the operator ran; reading only
  // the QSO would yank it away from a station they had deliberately opened mid-run.
  // Same field the roster highlights as `workingCall`, so the two can never disagree
  // about who is being worked.
  // #204: the card's own "Calling …" pick (`cardCall`) leads, until the selection changes.
  // In a contest the sequencer's station is `fieldDay.dxcall`: a contest has no `qso`, so the
  // caller its run took by itself left the card blank, filled only by a click.
  const recallCall = cardCall || selectedCall || snap.qso?.dxcall || snap.fieldDay?.dxcall || null
  // #204 — what F4 / Clear actually empties. `dismissedCall` holds the call the operator
  // dismissed; the card reappears by itself as soon as `recallCall` names a DIFFERENT station,
  // so a clear never outlives the thing it cleared. The ref exists so `clearDx` (created once)
  // can read the current value without taking it as a dependency.
  recallCallRef.current = recallCall
  // An unresolved hash (`<...>`) names no station (`lookupCall`): no card, so no slot and no question.
  const shownRecallCall = !recallCall || !lookupCall(recallCall) || recallCall === dismissedCall ? null : recallCall
  // #204: the callsign card joins the side rail — and Classic's third column — only while
  // there is a card to show. panelHost counts any listed side panel that is not removed, so a
  // standing 'recall' entry would mount an EMPTY rail with Stations hidden and nothing selected.
  // THE STATS PANE (CallStatsPane) stands under the card, about the same station, in the station's own
  // window. Unlike the card it always has something to say (its own empty line), so a ticked one counts
  // for the rail whether or not a station is selected. So does the Recent contacts pane at the rail's foot.
  const statsSide: readonly OperatePanelId[] = ['stats', 'recent']
  // THE BOARD IN USE (features/widgets/boardHost), read first: in the Simple layout it also says which of FT's two
  // older factory boards is picked.
  const boardInUse = useBoardInUse('ft')
  // CLASSIC OR ROSTER IS EACH LAYOUT'S OWN PICK (features/layout). Full's is the host's record, as it always was
  // (`layoutPick`, written by `onLayoutPick`). In Simple the pick is the board Simple's own place remembers, read
  // here and never written to the host: so a pick made in Simple changes nothing Full shows, and where Simple's
  // place shows another board (its Simple board, one of the operator's own) Full's pick is only what the lists read.
  const layoutNow = useLayout()
  const simpleOn = framed === true && layoutNow === 'simple'
  const layoutMode: 'classic' | 'roster' = (simpleOn ? (boardInUse?.id === 'factory:ft-classic' ? 'classic' : boardInUse?.id === 'factory:ft-roster' ? 'roster' : null) : null) ?? layoutPick
  const onLayoutMode = (m: 'classic' | 'roster') => {
    if (!simpleOn) onLayoutPick(m)
  }
  const sidePanels: readonly OperatePanelId[] = shownRecallCall
    ? [...SIDE_PANELS[layoutMode], 'recall', ...statsSide]
    : [...SIDE_PANELS[layoutMode], ...statsSide]
  const classicColumns: readonly (readonly OperatePanelId[])[] = [
    ...CLASSIC_COLUMNS.slice(0, 2),
    [...(shownRecallCall ? ['recall' as const] : []), ...statsSide, ...CLASSIC_COLUMNS[2]],
  ]
  const { stateOf, setPanelState } = panels
  // EVERY FT PANE IN BOTH LAYOUTS (2026-10-07): a pane only the other layout draws in stock
  // (OPERATE_ARRANGE `extra`) is on screen here once the operator adds it to this layout (the record's
  // `extras`); its ⊞ tick and its ✕ add it to this layout or take it out and leave the other layout as it
  // is. A hide in either layout still hides it, as for every FT pane. Every other pane reads and writes as
  // ever, so with nothing added each layout's menu and screen are what they always were.
  const extra: readonly OperatePanelId[] = OPERATE_ARRANGE[layoutMode].extra ?? []
  // NEEDED ON THIS BAND (the frame's only; ftBoards `FT_SOME_WIDTHS`): with no entry in the record it follows the
  // factory board at the width the canvas draws, so its tick says whether it stands on screen; ticked on it stands
  // at every width, unticked at none.
  const [canvasTier, setCanvasTier] = useState<BoardTier | null>(null)
  const neededOff = stateOf('neededBand') === 'removed'
  const neededTicked = !neededOff && panels.layout.state?.neededBand != null
  const neededHere = !neededOff && (neededTicked || ftFactoryHas(ftFactoryBoard(layoutMode), canvasTier, 'neededBand'))
  // THE BOARD IN USE (features/widgets/boardHost): FT's place shows one of the operator's own boards once one is
  // picked, and until then the factory board of the layout pick, drawn from this window's panel record as before.
  // ON AN OWN BOARD WHAT IS ON SCREEN IS THE BOARD'S ALONE: a pane's tick in ⊞ Panels and its ✕ read and write the
  // board (features/boards/boardEdit: on at its default place, off at every size), for the panes that are board
  // widgets (`FT_TOGGLED`). Everything else in the list (the meters in the dock, the boxes) is this window's record,
  // as ever. Tx1–Tx6, the strip and the dock are the frame's, on no board and in no list.
  // BOARDS ARE NOT SWITCHED ON THE AIR, AND A RUNNING CONTEST LOCKS THEM until the operator unlocks them on purpose
  // (for that contest: the lock is back when the next one starts). The board control greys with the reason.
  const contestRunning = snap.fieldDay?.running === true
  const [boardsUnlocked, setBoardsUnlocked] = useState(false)
  useEffect(() => {
    if (!contestRunning) setBoardsUnlocked(false)
  }, [contestRunning])
  const boardLock: BoardLock = isOnAir(snap.radio) ? 'air' : contestRunning && !boardsUnlocked ? 'contest' : null
  const ownBoard = framed && boardInUse && !isFactoryBoardId(boardInUse.id) ? boardInUse : null
  const ownBoardLive = useRef(ownBoard)
  ownBoardLive.current = ownBoard
  // THE SIMPLE BOARD (features/widgets/ft/ftBoards `FT_SIMPLE_BOARD`) IS A FACTORY BOARD DRAWN AS IT IS: this window's
  // panel record takes nothing off it and puts nothing on it, so its ⊞ Panels ticks read the board, as an own
  // board's do. It is never changed: the first tick makes the operator's own board from it, as on Roster or Classic.
  // THE GUIDED BOARD (`FT_GUIDED_BOARD`) and the EME board (`FT_EME_BOARD`) are drawn as they are too, for the same reason.
  const guidedOn = framed === true && boardInUse?.id === FT_GUIDED_BOARD.id
  const fixedBoard = framed && boardInUse && (isSimpleBoardId('ft', boardInUse.id) || guidedOn || boardInUse.id === FT_EME_BOARD.id) ? boardInUse : null
  /** The board whose own widgets are what is on screen: the operator's own, or the Simple board. */
  const asStored = ownBoard ?? fixedBoard
  const boardHolds = (id: OperatePanelId) => asStored != null && FT_TOGGLED.includes(id)
  /** An edit of the own board on screen (components/boardActions): the board as the library holds it now, saved. */
  const editOwn = (edit: (board: Board, ctx: EditContext) => EditResult) => {
    const id0 = ownBoardLive.current?.id
    if (id0) editOwnBoard('ft', id0, edit)
  }
  const tickOwnBoard = (id: OperatePanelId, on: boolean) => editOwn((b, ctx) => (on ? addWidget(b, id, ctx) : removeWidget(b, id, ctx)))
  const layoutStateOf = (id: OperatePanelId): PanelState =>
    boardHolds(id)
      ? boardHas(asStored!, id)
        ? 'docked'
        : 'removed'
      : id === 'neededBand'
        ? neededHere
          ? 'docked'
          : 'removed'
        : extrasIn(OPERATE_PANELS, panels.layout, layoutMode, id, stateOf)
  // A TICK ON A FACTORY BOARD MAKES THE COPY (the frame's panes only): a factory board is never changed, so the first
  // change makes a board of the operator's own from the board on screen with that change in it, shows it, and says
  // so in one line with Undo (`tickFactoryBoard`, below where the board is made).
  // NOTHING ABOVE THE TRANSMIT STRIP CHANGES ON THE AIR: a tick that would alter the head on screen (the waterfall's,
  // the RF scope's) is refused with the
  // reason while a transmission is on the air, because the strip stands right under the head. A pane of the canvas
  // comes and goes as before (the canvas is the one part between the strip and the dock that grows, and moves
  // neither), and the copy its first change makes has the same head as the factory board it is made from.
  const tickFactoryBoard = useRef<(id: OperatePanelId, on: boolean) => void>(() => {})
  /** Whether one pane ticked on or off would change THE HEAD ON SCREEN (set where the board is made, below). */
  const headWouldChange = useRef<(id: OperatePanelId, on: boolean) => boolean>(() => false)
  const layoutSetPanelState = (id: OperatePanelId, s: PanelState) => {
    if (framed && FT_TOGGLED.includes(id)) {
      if (boardLock === 'air' && headWouldChange.current(id, s !== 'removed')) return refuseLocked('air')
      return ownBoard ? tickOwnBoard(id, s !== 'removed') : tickFactoryBoard.current(id, s !== 'removed')
    }
    return extra.includes(id) && panels.setExtra ? panels.setExtra(layoutMode, id, s !== 'removed') : setPanelState(id, s)
  }
  // THE BOXES (2026-10-07): what each box on screen shows — none where the window lends them nothing
  // (Phone's rule), and none while this keep-alive cockpit is not the one on screen: a box's body polls
  // the Conditions feeds while it is mounted, and a hidden FT must not keep them asking (JS8's rule).
  // Once per screen across the cockpit and the dashboard rail beside it: a box gives way to the rail (App).
  const entries = boxes && active ? boxEntries(OPERATE_PANELS, panels.layout, stateOf, boxes.rail?.shows) : {}
  // The same boxes for the board frame, read whether or not FT is on screen, so the board keeps its shape while it is
  // hidden; the frame draws a box's body only while FT is on screen (`renderKeptBox`).
  const keptBoxes = boxes ? boxEntries(OPERATE_PANELS, panels.layout, stateOf, boxes.rail?.shows) : {}
  const labels = { ...panelLabels(), ...boxLabels(entries) }
  // Guided's four are in the ⊞ Panels list where the board on screen is Guided or was made from it, or holds one.
  const guidedShown = guidedOn || (ownBoard != null && (ownBoard.base === FT_GUIDED_BOARD.id || GUIDED_PANEL_IDS.some((id) => boardHas(ownBoard, id))))
  const panelSpec: PanelHostSpec<OperatePanelId> = {
    // The frame's menu also lists Needed on this band, after the decode windows, and the Moon, last of FT's own; the cockpit draws neither.
    // On the Guided board, or a board of the operator's own made from it, the list also offers Guided's four, first.
    menu: framed
      ? [...(guidedShown ? GUIDED_PANEL_IDS : []), ...LAYOUT_PANELS[layoutMode].flatMap((id) => (id === 'rxfreq' ? [id, 'neededBand' as const] : id === 'txMetersPane' ? [id, 'moon' as const] : [id]))]
      : LAYOUT_PANELS[layoutMode],
    side: sidePanels,
    main: layoutMode === 'roster' ? 'callRoster' : 'bandActivity',
    labels,
    // The meters read on transmit — here as the pinned strip, which holds the last
    // readings dimmed between overs, so the entry says WHEN it is populated rather than
    // leaving an operator to guess mid-menu (the same words the strip shows when idle).
    notes: { txmeters: TX_METERS_WHEN },
    // The other layout's panes ship hidden here as well: unticked, they are this layout as it shipped. So does Needed
    // on this band where the board leaves it off at this width and the operator has not unticked it: the button's
    // "hidden" count is what the operator hid.
    shipsHidden: [...(OPERATE_PANELS.defaultRemoved ?? []), ...extra, ...(framed && !neededOff ? ['neededBand' as const] : [])],
    ...(layoutMode === 'classic' ? { columns: classicColumns } : {}),
  }
  const { shown, sideShown, dataCols: paneCols, menuItems, closeProps } = panelHost({ stateOf: layoutStateOf, setPanelState: layoutSetPanelState }, panelSpec)
  // Classic's middle column counts whether or not Rx Frequency is shown: the Tx1–Tx6 machine stands in it
  // always, and has no id for the count (or anything else) to read.
  const dataCols =
    layoutMode === 'classic'
      ? (['one', 'one', 'two', 'three'] as const)[classicColumns.filter((col, i) => i === CLASSIC_TX_COLUMN || col.some(shown)).length]
      : paneCols
  const wfState = stateOf('waterfall')

  // ⊞ PANELS ▸ ARRANGE (2026-10-07: the operator's "Arrange on FT's grid" and "Two saved arrangements"):
  // where this layout's panes stand (features/panelState OPERATE_ARRANGE, one placement per layout).
  // UNTIL THE OPERATOR ARRANGES SOMETHING — a pane moved in this layout, or a box on screen — the region is
  // drawn exactly as it always was (the stock branch below, untouched), so nobody's FT screen changes on
  // the update: OperateCockpit.arrange.test.tsx holds it to a golden of the tree as it was. Once arranged,
  // each column is a keyed stack of role-typed frames (the arranged branch; cockpit-panes.css "FT'S
  // ARRANGED COLUMNS"), and a pane moved up or down in its column is moved, not remounted. The first
  // arranging act remounts the region's panes once; the decode windows' history and the two sorts are
  // this cockpit's (and the Stations list's chip and search are App's), so they come back as they were.
  const arrangeSpec = OPERATE_ARRANGE[layoutMode]
  const place = placeOf(OPERATE_PANELS, panels.layout, layoutMode)
  // A box arranges only a window that lends boxes: in the pop-out and on the hosted page a box in the record,
  // or a box's place, leaves today's tree, so there only a pane placed in this layout arranges it.
  // THE DASHBOARD RAIL'S BOXES, on a window too small for the rail (the operator's "They move into the
  // columns"): they stand at the foot of the column FT's own boxes stand in until placed, the side rail.
  const folded = boxes?.rail?.folded?.boxes ?? []
  const foldCol = stockColumn(arrangeSpec, BOX_IDS[0]) ?? 'log'
  // The other layout's panes, and the rail's boxes, stand only in the arranged columns, so either arranges
  // FT too. (The Recent contacts pane does not: it stands in the stock rail, `railFloor` below.)
  const arranged =
    (boxes
      ? place != null || BOX_IDS.some((b) => stateOf(b) !== 'removed')
      : place != null && Object.keys(place).some((id) => !isBoxId(id))) ||
    extra.some(shown) ||
    folded.length > 0
  // THE RECENT CONTACTS PANE IN THE STOCK RAIL: ticking it keeps FT's stock layout (Classic's Rx/Tx column
  // and its Tx messages divider as they were). It is its own height at the rail's foot, and the stock rail's
  // feeds have no floor, so they gave it their height (Band Activity and Rx Frequency 12 px each in Roster's
  // rail at 1024x768, measured in Chrome). While it stands there the rail floors its feeds instead
  // (cockpit-panes.css `.op-rail-floor`, read through each feed's `min-height`) and scrolls, and the card
  // keeps its size as it does in an arranged column, or it would be the one item left to shrink.
  const railFloor = !arranged && shown('recent')
  const railFeedStyle = (style?: React.CSSProperties): React.CSSProperties | undefined =>
    railFloor ? { ...style, minHeight: 'var(--cockpit-fill-min, 0)' } : style
  const cardOn = shownRecallCall != null && shown('recall')
  // What stands on screen in an arranged column: a pane the ⊞ menu shows (the card only while it is about
  // a station), and a box only where the window lends it one.
  const arrangedOn = (id: OperatePanelId): boolean =>
    isBoxId(id) ? entries[id] != null : id === 'recall' ? cardOn : shown(id)
  // What ⊞ Arrange lists and steps past: the same, but the card whether or not a station is selected, so
  // the operator can place it before it has anything to show.
  const arrangeListed = (id: OperatePanelId): boolean =>
    isBoxId(id) ? entries[id] != null : shown(id)
  const arrangedCols = placedColumns(arrangeSpec, place)
  // Classic's `b` always stands, arranged or not: the Tx1–Tx6 machine is at its foot.
  const txInColumn = (c: string) => layoutMode === 'classic' && c === CLASSIC_TX_PLACE
  const arrangedShown = columnsOf(arrangeSpec).filter((c) => arrangedCols[c].some(arrangedOn) || (c === foldCol && folded.length > 0) || txInColumn(c))
  // The populated-column count and whether the rail stands, from whichever branch draws the region: the
  // column collapse, the rail side and the dividers between the columns read them, positional as ever.
  const lowerCols = arranged ? (['one', 'one', 'two', 'three'] as const)[Math.max(1, arrangedShown.length)] : dataCols
  const railShown = arranged ? arrangedShown.includes('log') : sideShown

  // THE COLUMN DIVIDERS (layout L5): absolutely positioned children of the lower grid, each placed
  // on the gap before its track (styles.css `.op-colseam`), so none takes a track, a cell or a
  // column's clip. Only where the template has the columns to divide: Classic's three, Roster's
  // two. Each divider moves only its own pair — Classic's paint a pair at its own total
  // (features/operateColumns) — and the rail side only reverses which column is where. The rail
  // is on the left only while it and at least one other column are on screen.
  const railOnLeft = railLeft && railShown && lowerCols !== 'one'
  let columnSeams: React.ReactNode = null
  if (layoutMode === 'roster' && lowerCols === 'two') {
    columnSeams = (
      <PaneSeam
        above={railOnLeft ? rosterSideRef : rosterMainRef}
        below={railOnLeft ? rosterMainRef : rosterSideRef}
        axis="x"
        columnsOn={lowerRef}
        varName="--op-roster"
        columnVars={railOnLeft ? [ROSTER_VARS[1], ROSTER_VARS[0]] : ROSTER_VARS}
        scale={ROSTER_SCALE}
        floors={railOnLeft ? [ROSTER_FLOOR[1], ROSTER_FLOOR[0]] : ROSTER_FLOOR}
        className="op-colseam op-colseam-2"
        // The Call Roster's share is stored; the rail's is the rest of 2 (operateColumns).
        onCommit={(av, bv) => panels.setShares({ callRoster: railOnLeft ? bv : av })}
        onReset={() => panels.setShares({ callRoster: null })}
        label={railOnLeft ? t('operate.seam.railRoster.label') : t('operate.seam.rosterRail.label')}
      />
    )
  } else if (layoutMode === 'classic' && lowerCols === 'three') {
    const widths = classicWidths(panels.layout)
    const cols = [decodesRef, qsocolRef, classicSideRef]
    const order = railOnLeft ? [2, 0, 1] : [0, 1, 2]
    columnSeams = [
      [order[0], order[1]],
      [order[1], order[2]],
    ].map(([i, j], n) => (
      <PaneSeam
        key={`${i}-${j}`}
        above={cols[i]}
        below={cols[j]}
        axis="x"
        columnsOn={lowerRef}
        varName="--op-col"
        columnVars={[CLASSIC_VARS[i], CLASSIC_VARS[j]]}
        scale={classicScale(widths, i, j)}
        floors={[CLASSIC_FLOOR[i], CLASSIC_FLOOR[j]]}
        className={`op-colseam op-colseam-${n + 2}`}
        onCommit={(av, bv) => panels.setCols?.(classicCommit(widths, i, j, av, bv))}
        onReset={() => panels.setCols?.(classicReset(widths, i, j) ?? { a: null, b: null })}
        label={classicSeamLabel(`${i}-${j}`)}
      />
    ))
  }

  // Waterfall pop-out: 'popped' unmounts the docked copy so the decode lists + roster
  // reclaim the space (that's the whole point of popping it out) and leaves the re-dock
  // bar behind; 'removed' renders nothing at all. Closing the torn-off window re-docks
  // it (below) — but only a POPPED waterfall follows, or the close would resurrect one
  // the operator deleted.
  const wfStateRef = useRef(wfState)
  wfStateRef.current = wfState
  const redockLive = useRef(() => {})
  // The close is heard as Tauri's own `tauri://destroyed` for that window, which arrives however
  // it went, as `useContestScreenWindow` hears its window, and never as something its page says on
  // the way out: a close runs no `beforeunload` (WebView2's `Close` "won't trigger" it), and a page
  // that only reloads does (#718). `panel-waterfall` is `open_panel_window`'s label for the slug
  // (`chains::panel_label`).
  useEffect(() => {
    const listen = window.__TAURI__?.event?.listen
    if (!listen) return
    let alive = true
    let unlisten: (() => void) | undefined
    listen(
      'tauri://destroyed',
      () => {
        if (wfStateRef.current === 'popped') redockLive.current()
      },
      { target: { kind: 'WebviewWindow', label: 'panel-waterfall' } },
    )
      .then((un) => {
        if (alive) unlisten = un
        else un()
      })
      .catch(() => {})
    return () => {
      alive = false
      unlisten?.()
    }
  }, [])
  // THE OPERATOR'S OWN CLICK moves the head with TX On too, when nothing is on the air at that click (`headClosedDrawn`,
  // below): the ⧉ frees the waterfall's room, and Re-dock, or closing its window, brings it back, so Stop TX moves once,
  // there and then. During an over or a tune the head stays as it is. Re-dock pressed while a docked waterfall waits
  // only draws it: writing the record again would lose the change Undo takes back.
  const nothingOnAir = () => waterfallHold({ ...snap.radio, txEnabled: false }) == null
  const [, redraw] = useState(0)
  const popOutWaterfall = () => {
    if (!boardEditing && nothingOnAir()) headClosedDrawn.current = true
    setPanelState('waterfall', 'popped')
  }
  const redockWaterfall = () => {
    if (nothingOnAir()) headClosedDrawn.current = false
    if (wfState === 'docked') redraw((n) => n + 1)
    else setPanelState('waterfall', 'docked')
  }
  redockLive.current = redockWaterfall
  // THE WINDOW FOLLOWS THE RECORD, whatever changed it: the ⧉ and the re-dock buttons, and ⊞ Panels'
  // Undo and Reset. #263, #718: the waterfall came back in the cockpit while its window stayed up
  // beside it — two waterfalls; an Undo of a re-dock left none. The window's own close comes through
  // here too, and closing a window that is gone does nothing.
  const wfWas = useRef(wfState)
  useEffect(() => {
    const was = wfWas.current
    wfWas.current = wfState
    if (was === wfState) return
    if (wfState === 'popped') void openPanelWindow('waterfall')
    else if (was === 'popped') void closePanelWindow('waterfall').catch(() => {})
  }, [wfState])

  // --- WSJT-X Tx1–Tx6 message machine (the Classic layout's Tx panel; FT's dock runs the same hook) ---
  // #204 — AND THE CALLSIGN CARD, which is the half that was missing from every clear. Two owners, so two
  // moves: `selectedCall` is backend state and rounds through the app (`selectPeer(null)`),
  // while the sequencer's `qso.dxcall` is not this screen's to clear — F4 and the Clear button
  // end the contact in the engine (`clearDxAndContact`), the after-log clear does not —
  // so the card is dismissed for THAT call and comes back by itself the
  // moment the card would be about a different station. `recallCallRef` carries the value
  // because the machine's clear is created once, the same way `keyRef` does for the key handler.
  // The bus's station: what the frame's widgets select (a roster or Stations row's click), never App's peer.
  const { station: busStation } = useWidgetSelection()
  const txMachine = useFtTxMachine({
    snap,
    tier,
    preferRrr,
    dxClearTick,
    onOverrideTx,
    onSnap,
    onCleared: () => {
      setDismissedCall(recallCallRef.current)
      onClearSelection?.()
      // In the frame the card and the rotor follow the widgets' selection, so a clear leaves that too.
      if (framed) selectStation(null)
    },
  })
  const {
    dxCall,
    dxGrid,
    editDxCall,
    setDxGrid,
    msgs,
    tx5,
    handleTx5,
    tx6,
    handleTx6,
    finishTx6Edit,
    contestCq,
    nextIndex,
    txWorksNobody,
    doTx,
    handleGenerate,
    clearDxAndContact,
    selectDecode,
  } = txMachine
  useMoonDxGrid(snap.radio, dxGrid)

  // #312 — the last period's decodes as callsign tags along the top of the waterfall, each over
  // its own audio frequency, the RF scope's set (`rfFt`). The DX call is red, as WSJT-X marks it;
  // in a crowd it keeps the top row, then a station calling us, then the strongest.
  const [wfCalls, setWfCalls] = useState(() => surfaceGet(WF_CALLS_KEY) !== '0')
  const wfTags = useMemo((): WaterfallTag[] => {
    if (!wfCalls) return []
    const dx = dxCall.trim().toUpperCase()
    const order = [...rfFt.decodes].sort(
      (a, b) =>
        Number(b.call.toUpperCase() === dx) - Number(a.call.toUpperCase() === dx) ||
        Number(b.me) - Number(a.me) ||
        b.snr - a.snr,
    )
    return order.map((d, rank) => ({
      key: `${d.call}@${d.hz}`,
      hz: d.hz,
      label: d.call,
      title: t('waterfall.tag.title', { call: d.call, snr: d.snr, hz: Math.round(d.hz) }),
      opacity: 1,
      dim: false,
      selected: d.call.toUpperCase() === dx,
      rank,
    }))
  }, [wfCalls, rfFt, dxCall])
  /** Re-decode the last period (WSJT-X Decode / F6). */
  const handleRedecode = () => {
    redecode().then((s) => onSnap?.(s)).catch(() => {})
  }

  /** The station a decode's click put in the card (below), until a contact or a pick in a list takes the card. */
  const decodeLook = useRef<string | null>(null)
  /** Roster single-click. Wraps the host's `onSelect` so that re-opening the SAME station the
   * operator just cleared brings its card back — without this, the dismissal would outlive the
   * click that contradicts it and the card would stay stubbornly blank. */
  const handleSelectStation = (call: string) => {
    decodeLook.current = null
    setDismissedCall(null)
    onSelect(call)
  }

  // #735 — A DECODE'S SINGLE CLICK SHOWS ITS STATION IN THE CALLSIGN CARD (and Stats), beside the DX boxes it fills: in
  // the frame, on the widgets' selection. It is a look: the engine is told nothing more (no `select_peer`), and nothing
  // is called, tuned or enabled. It shows at once, between the clicks of a double-click too: the card keeps its place
  // (CallsignCardWidget), so no row moves from under the second.
  // THE SEQUENCER'S NEXT STATION TAKES THE CARD BACK, as it takes the DX Call box the same click filled: a look at one
  // decode must not hold the card through the callers of a run. A station picked in a list since is not a look, and stays.
  const handleSelectDecode = (call: string, grid?: string) => {
    selectDecode(call, grid)
    // An unresolved hash names no station, and the operator's own line is no station to look up.
    if (!framed || !lookupCall(call) || sameCall(call, snap.mycall)) return
    decodeLook.current = call
    selectStation(call)
  }
  const workingCall = snap.qso?.dxcall ?? snap.fieldDay?.dxcall ?? null
  useEffect(() => {
    const look = decodeLook.current
    if (!workingCall || !look) return
    decodeLook.current = null
    if (widgetSelection().station === look) selectStation(null)
  }, [workingCall])

  const handleToggleIgnore = (call: string) => {
    if (onToggleBlocked) onToggleBlocked(call)
    else setSessionIgnored((prev) => toggleIgnored(prev, call))
  }
  const handleSetRx = (hz: number) => onTune(hz, 'rx')

  // Cockpit keyboard (stock WSJT-X): Esc = halt TX, F4 = clear DX, F6 = re-decode,
  // Alt+1…6 = the Tx buttons. Window-level and active-view only. F6 and Alt+1–6 stay behind
  // the typing guard; Esc and F4 are hoisted above it. Handlers ride a ref so the listener
  // binds once per activation without re-subscribing on every keystroke of state.
  //
  // Esc's HALT rides the shared capture listener (useEscStop, operator 2026-10-01): the same
  // onHaltTx, WSJT-X's Esc, but heard before any control on the screen can swallow the key, and
  // only with stop authority, so an observer's Esc on the hosted page attempts no halt.
  useEscStop(active, onHaltTx)
  // Alt+H, the frame's Stop TX key, is heard in the same capture phase for the same reason: a control that keeps
  // its keys to itself (the RxHz/TxHz field in the folded More menu) must not keep the stop from hearing it. It
  // calls onHaltTx, which is all Stop TX's click does, and acts on every auto-repeat: a stop is never ignored.
  const haltRef = useRef(onHaltTx)
  haltRef.current = onHaltTx
  useEffect(() => {
    if (!active || !framed) return
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null
      const tag = t?.tagName
      const typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || t?.isContentEditable === true
      if (ftKeyAction(e, typing, IS_MAC)?.kind === 'halt') haltRef.current()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [active, framed])
  // THE FRAME'S KEYS (components/ftKeys, WSJT-X's keyboard), in the board frame only: each one a control's click on
  // this screen, done by clicking that control (so a control that is disabled is a key that does nothing) or by
  // calling the handler its click calls. Nothing here is a new way to key the transmitter.
  // THE ERASE (WSJT-X 3.0.2's two): Alt+E is its Erase button (components/ftKeys `eraseWindows`), the first window by
  // the mode set and, pressed again within 500 ms, both. Each decode window's own Erase is the Erase on that window's
  // right-click menu (widgets/displaytext.cpp:63-78): its window alone, every time, and never half of Alt+E's double
  // press (it leaves `lastErase` alone, as WSJT-X's leaves `m_msErase`). A window is emptied through its history and
  // its Clear path (`clearTick`), so a window folded behind Filters, hidden, or off the board is emptied too, and the
  // loggers hear a Clear only when Band Activity is emptied: WSJT-X connects only that window's `erased` to
  // `band_activity_cleared` → `decodes_cleared` (widgets/mainwindow.cpp:833, 7633-7638); Rx Frequency's
  // (`rx_frequency_activity_cleared`, 7640-7644) sends nothing.
  const lastErase = useRef<number | null>(null)
  const [ownErased, setOwnErased] = useState({ band: 0, rx: 0 })
  const emptyWindows = (windows: EraseWindow[]) => {
    for (const w of windows) {
      if (framed) eraseFtWindow(w)
      else {
        ;(w === 'band' ? bandHistRef : rxHistRef).current.erase()
        setOwnErased((n) => ({ ...n, [w]: n[w] + 1 }))
      }
    }
    if (windows.includes('band')) void notifyErase(0).catch(() => {})
  }
  const eraseKey = () => {
    const r = eraseWindows(alternateErase, Date.now(), lastErase.current, tier)
    lastErase.current = r.last
    emptyWindows(r.windows)
  }
  const eraseProps = (w: EraseWindow) => ({
    onErase: () => emptyWindows([w]),
    eraseTitle: w === 'band' ? t('operate.decodes.erase.title.band') : t('operate.decodes.erase.title.rx'),
  })
  const frameKey = (a: FtKeyAction) => {
    const frame = document.querySelector<HTMLElement>('main.board-frame[data-frame="ft"]')
    const click = (sel: string) => frame?.querySelector<HTMLButtonElement>(sel)?.click()
    switch (a.kind) {
      case 'txEnable':
        return click('[data-cell="arm"] .op-btn.monitor')
      case 'halt':
        return // heard in the capture phase (above)
      case 'tune':
        return click('[data-cell="arm"] .op-btn.tune')
      case 'decode':
        return handleRedecode()
      case 'erase':
        // WSJT-X's Alt+E is its Erase button's mnemonic: that button's click (components/ftKeys `eraseWindows`).
        return eraseKey()
      case 'generate':
        return click('.ft-dock .ftdock-keys .ftdock-key')
      case 'log':
        return click('.ft-dock .ftdock-logbtn')
      case 'rr73':
      case 'rrr': {
        // WSJT-X 3.0.2's Alt+R / Ctrl+R (components/tx4Final): Tx4 becomes RR73 / RRR, its compound-call rule and
        // FT4's always-RR73 included. Only the message changes; nothing keys.
        const next = tx4AfterKey(a.kind, preferRrr, snap.mycall, tier)
        return void (next !== null && onSetPreferRrr?.(next))
      }
      case 'lookup':
        return click('.ft-dock .ftdock-qrz')
      case 'evenOn':
        return onSetTxEven(true)
      case 'evenOff':
        return onSetTxEven(false)
      case 'freeText': {
        const box = frame?.querySelector<HTMLInputElement>('[data-cell="free"] input')
        box?.focus({ preventScroll: true })
        return box?.scrollIntoView?.({ block: 'nearest' })
      }
      case 'rxDown':
        return onTune(snap.radio.rxOffsetHz - 1, 'rx')
      case 'rxUp':
        return onTune(snap.radio.rxOffsetHz + 1, 'rx')
      case 'txDown':
      case 'txUp': {
        // WSJT-X's Shift+F11 / F12: the Tx box's number moved and committed as typing it does (DfField: the same
        // 200–4000 Hz clamp, and no call when that leaves it where it was). The engine's own holds apply as to the box.
        // On WSPR and FST4W this box is the beacon's own transmit frequency, which WSJT-X's key never moves (its
        // Tx box is hidden there and is not the WSPR one), so the key does nothing; Ctrl's below likewise.
        if (isBeacon(tier)) return
        const tx = Math.round(snap.radio.txOffsetHz)
        const next = clampOffsetHz(tx + (a.kind === 'txUp' ? 1 : -1) * txKeyStepHz(tier))
        return void (next !== tx && onTune(next, 'tx'))
      }
      case 'rxTxDown':
      case 'rxTxUp': {
        // WSJT-X's Ctrl+F11 / F12 (`bumpFqso`): Rx 1 Hz, and Tx with it when the two boxes read the same.
        if (isBeacon(tier)) return
        const rx = Math.round(snap.radio.rxOffsetHz)
        const next = rx + (a.kind === 'rxTxUp' ? 1 : -1)
        return onTune(next, Math.round(snap.radio.txOffsetHz) === rx ? 'both' : 'rx')
      }
      case 'tx':
        return frame?.querySelectorAll<HTMLButtonElement>('.ft-dock .ftdock-fire')[a.row - 1]?.click()
    }
  }
  const keyRef = useRef({ doTx, clearDx: clearDxAndContact, redecode: handleRedecode, frameKey })
  keyRef.current = { doTx, clearDx: clearDxAndContact, redecode: handleRedecode, frameKey }
  useEffect(() => {
    if (!active) return
    const onKey = (e: KeyboardEvent) => {
      // Escape is an ABORT key, not an editing key — it halts TX even while the operator is
      // typing in the Tx5 free-text field (above). Here its default is cancelled, as it always
      // was, BEFORE the typing guard; F4 / F6 / Alt+1–6 stay behind it.
      if (e.key === 'Escape') {
        e.preventDefault()
        return
      }
      // F4 IS ALSO ABOVE THE GUARD (#204). WSJT-X handles it in `MainWindow::keyPressEvent`
      // (mainwindow.cpp), so a focused QLineEdit never swallows it — an operator half-way
      // through typing a call presses F4 and the fields clear. Ours returned early on
      // INPUT/TEXTAREA/SELECT, so F4 did nothing in exactly the moment it is reached for, and
      // the reporter's "pressed F4 and nothing happened" was the guard, not the wiring.
      // WSJT-X parity is the goal, so it moves up beside Escape rather than gaining a second
      // shortcut. Modifier-free only: Alt+F4 is the platform's close-window gesture and must
      // never be answered here — hoisted, it would otherwise clear the DX fields on the way out.
      if (e.key === 'F4' && !e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey) {
        e.preventDefault()
        keyRef.current.clearDx()
        return
      }
      const t = e.target as HTMLElement | null
      const tag = t?.tagName
      const typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || t?.isContentEditable === true
      if (framed) {
        const action = ftKeyAction(e, typing, IS_MAC)
        if (action) {
          e.preventDefault()
          // A held key acts once, as a click does: auto-repeat would flap TX On or the tune carrier.
          if (!e.repeat) keyRef.current.frameKey(action)
          return
        }
      }
      if (typing) return
      if (e.key === 'F6') {
        e.preventDefault()
        keyRef.current.redecode()
        return
      }
      const m = e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey ? /^Digit([1-6])$/.exec(e.code) : null
      if (m) {
        e.preventDefault()
        // A held Alt+digit fires its row once, as a click does: auto-repeat would start the CQ again and again.
        if (!e.repeat) keyRef.current.doTx(Number(m[1]))
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [active, framed])

  // Click-model props shared by every decode pane (Band Activity + Rx Freq in
  // both layouts) so select/ignore behave identically everywhere.
  const decodeClickProps = {
    onSelectDecode: handleSelectDecode,
    onSetRx: handleSetRx,
    selectedCall: dxCall || null,
    ignoredCalls: ignored,
    onToggleIgnore: handleToggleIgnore,
    highlights: highlightMap,
  }

  // Active special-op badge shown next to the TX indicator.
  const specialOpBadge =
    specialOp === 'hound' ? (
      <span className="cockpit-specialop-badge hound" title={t('operate.dxped.hound.title')}>
        {HOUND_BADGE}
      </span>
    ) : specialOp === 'superhound' ? (
      // Retired option still present in an old settings file: same discipline.
      <span className="cockpit-specialop-badge hound" title={t('operate.dxped.hound.title')}>
        {HOUND_BADGE}
      </span>
    ) : null

  // Commit a typed dial from the shared header readout — routes through the
  // app's setFrequency handler (same path the old global TopBar readout used);
  // rejects out-of-plan frequencies with a toast.
  const commitDial = (mhz: number) => {
    // An EMPTY band label is not a refusal: listening off the ham bands is first-class (operator,
    // 2026-08-13), so a typed WWV/shortwave/inter-band frequency tunes there. This used to toast
    // "outside the band plan" and discard the entry.
    onSetFrequency(mhz, bandLabelForMhz(mhz), snap.radio.sideband || 'USB')
  }

  // THE CALLSIGN CARD (#168), rendered into the SIDE RAIL of whichever layout is up — one
  // node, two placements, so the two layouts cannot drift into showing different cards.
  //
  // WHY THE RAIL AND NOT A SHELL-LEVEL BLOCK. This cockpit's four-child shell is header /
  // waterfall / QSO strip / `.cockpit-lower`, and the card belongs to none of them: a fifth
  // shell child would sit above `.cockpit-lower`, which is `flex: 1; min-height: 0` and would
  // simply give up the card's height — the pre-overhaul crush, reintroduced. `.cockpit-side`
  // is the one container here that is already an interposed scroller (`overflow-y: auto`,
  // styles.css), which is the same structural reason the CW and Phone log panes can host the
  // full card: it scrolls INSIDE the rail instead of squeezing the cockpit. It also lands
  // where the click did in Classic — the Stations roster is directly beneath it.
  //
  // It costs the rail NOTHING until a call is selected: unselected there is no element at
  // all, so the idle layout is unchanged. Selected, it takes rail height from the roster
  // (which keeps its `flex: 1.8` share of what is left) and the rail scrolls if the pair no
  // longer fits. Two known limits, stated rather than papered over: with the whole side rail
  // ⊞-hidden the card goes with it, and in Roster layout the rail is opposite the roster the
  // click happened in.
  // The decode panes' hide-filter exemption: the station the sequencer is actively working,
  // and nobody after Done — the same "engaged" line the alerts draw.
  const partnerCall = engagedInQso({
    state: snap.fieldDay?.state ?? snap.qso?.state ?? null,
    dxcall: snap.qso?.dxcall ?? null,
  })
    ? (snap.qso?.dxcall ?? null)
    : null
  // In the arranged columns the card keeps its size and the column scrolls (`.cockpit-recall-kept`).
  const recallCard = shownRecallCall && shown('recall')
    ? <OperateRecall snap={snap} call={shownRecallCall} mode={tier} fdActive={fdActive} onOpenLog={onOpenLogbook} onShowCall={setCardCall} kept={arranged || railFloor} {...closeProps('recall')} paneTitle={labels.recall} grip="recall" />
    : null
  // THE STATS PANE under the card: what the log holds for the station the card is about — the one the
  // operator clicked, else the one the sequencer is working (`recallCall`), on this band in this mode.
  const statsFrame =
    shown('stats') ? (
      <CallStatsFrame
        close={closeProps('stats')}
        call={shownRecallCall && lookupCall(shownRecallCall)}
        band={snap.radio.band}
        mode={tier}
        logTick={snap.logTick}
        newModeByClass={snap.newModeByClass}
        empty={t('callStats.emptyPicked')}
      />
    ) : null
  // THE RECENT CONTACTS PANE at the foot of the rail (stock or arranged, see `railFloor`): the last few
  // contacts in the log, each a click into the Logbook's editor, as under every other cockpit's log entry form.
  const recentFrame = shown('recent') ? (
    <RecentQsosFrame close={closeProps('recent')} logTick={snap.logTick} active={active} onOpen={onOpenLogbook} />
  ) : null

  // #204: S&P clears the callsign card, as F4 does — the operator is leaving the station the card
  // was about to go and find the next one. UI only: the mode request goes on exactly as the strip
  // sent it, so the sequencer sees no difference.
  const onSetModeFromStrip: typeof onSetMode = (mode) => {
    if (mode === 'qso-monitor') {
      setDismissedCall(recallCallRef.current)
      onClearSelection?.()
      // In the frame the card and the rotor's "→ CALL" follow the widgets' selection: S&P leaves that too.
      if (framed) selectStation(null)
      // This computer's S&P asks for it by its own verb.
      void startSearchAndPounce().then((s) => onSnap?.(s)).catch((e) => pushToast(String(e), 'error'))
      return
    }
    onSetMode(mode)
  }

  // ── THE ARRANGED BRANCH (⊞ Arrange, 2026-10-07) ─────────────────────────────────────────────────────
  // Each pane exactly as the stock branch draws it in this layout — the same props, so the same click
  // model (one `decodeClickProps`, the cockpit's `onCall`: a double-click calls the station wherever the
  // pane stands) — in a frame typed by its ROLE (CockpitPaneFrame's own placement, `paneRoleStyle`): a feed
  // fills its column by its weight, the Tx1–Tx6 machine is its own height, and the card keeps its bound
  // (`.cockpit-recall`). Two fill panes adjacent in a column share a divider, which writes their shares as
  // the Roster rail's always has.
  const boxOnScreen = new Set<string>([...Object.values(entries), ...(boxes?.rail?.shows ?? [])])
  // THE Tx1–Tx6 MACHINE of the cockpit as it stood before the frame (Classic only; the frame draws the dock instead):
  // a fixed part, handed no ✕, no title and no grip, because it has no id for any of them to act on.
  const txPanel = (stripRef?: Ref<HTMLElement>): ReactNode => (
    <TxPanel
      stripRef={stripRef}
      compact
      dxCall={dxCall}
      dxGrid={dxGrid}
      onDxCall={editDxCall}
      onDxGrid={setDxGrid}
      messages={msgs}
      tx5={tx5}
      onTx5={handleTx5}
      tx6={tx6}
      onTx6={handleTx6}
      onTx6Done={finishTx6Edit}
      tx6Contest={contestCq}
      nextIndex={nextIndex}
      onTx={doTx}
      worksNobody={txWorksNobody}
      onGenerate={handleGenerate}
      onClear={clearDxAndContact}
      qsoMacros={qsoMacros}
    />
  )
  const arrangedPane = (id: OperatePanelId, split: number | undefined): ReactNode => {
    const share = panels.layout.share[id]
    const fill = (cls: string, body: ReactNode) => (
      <div
        className={`${cls} panel`}
        ref={fillRefs[id as FillPane]}
        data-pane={id}
        style={paneRoleStyle({ weight: weightOf(id), split, share: split != null && share != null ? share * split : undefined })}
      >
        {body}
      </div>
    )
    switch (id) {
      case 'bandActivity':
        return fill(
          layoutMode === 'roster' ? 'cockpit-decodes-side' : 'cockpit-decodes',
          <OperateDecodes
            {...closeProps('bandActivity')}
            paneTitle={labels.bandActivity}
            grip="bandActivity"
            history={bandHistRef.current}
            sort={bandSort}
            onSort={setBandSort}
            search={bandSearch}
            onSearch={setBandSearch}
            decodes={snap.recentDecodes}
            slot={snap.radio.slot}
            rxOffsetHz={snap.radio.rxOffsetHz}
            band={snap.radio.band}
            tier={tier}
            periodSecs={snap.link.periodSecs}
            clockOffsetMs={snap.radio.clockOffsetMs}
            harqRescues={snap.harqRescues}
            onCall={onCall}
            needAlertsByCall={needAlertsByCall}
            needScopes={needScopes}
            myGrid={snap.mygrid}
            myCall={snap.mycall}
            {...decodeClickProps}
            partnerCall={partnerCall}
            {...eraseProps('band')}
            clearTick={(snap.clearTick ?? 0) + ownErased.band}
            {...(layoutMode === 'roster' ? { title: t('operate.decodes.title') } : {})}
          />,
        )
      case 'rxfreq':
        return fill(
          'cockpit-rxfreq',
          <OperateDecodes
            {...closeProps('rxfreq')}
            paneTitle={labels.rxfreq}
            grip="rxfreq"
            history={rxHistRef.current}
            decodes={snap.recentDecodes}
            slot={snap.radio.slot}
            rxOffsetHz={snap.radio.rxOffsetHz}
            band={snap.radio.band}
            tier={tier}
            periodSecs={snap.link.periodSecs}
            clockOffsetMs={snap.radio.clockOffsetMs}
            harqRescues={snap.harqRescues}
            onCall={onCall}
            needAlertsByCall={needAlertsByCall}
            needScopes={needScopes}
            myGrid={snap.mygrid}
            {...decodeClickProps}
            partnerCall={partnerCall}
            {...eraseProps('rx')}
            clearTick={(snap.rxFreqClearTick ?? 0) + ownErased.rx}
            lockedFilter="rx"
            hideExcludedCountries={false}
            compact
            title={t('operate.decodes.rxFreq.title', { hz: Math.round(snap.radio.rxOffsetHz) })}
          />,
        )
      case 'callRoster':
        return fill(
          'cockpit-roster-main',
          <OperateRoster
            {...closeProps('callRoster')}
            paneTitle={labels.callRoster}
            grip="callRoster"
            stations={snap.stations}
            myGrid={snap.mygrid}
            currentSlot={snap.radio.slot}
            needByCall={needByCall}
            needAlertsByCall={needAlertsByCall}
            band={snap.radio.band}
            feedMode={tier}
            selectedCall={selectedCall}
            workingCall={snap.qso?.dxcall ?? snap.fieldDay?.dxcall ?? null}
            myCall={snap.mycall}
            onSelect={handleSelectStation}
            onCall={onCall}
            ignoredCalls={ignored}
            onToggleIgnore={handleToggleIgnore}
            onSpot={(call) => openSpot(call)}
            sort={rosterSort}
            onSort={setRosterSort}
          />,
        )
      case 'stations':
        return fill('cockpit-roster', roster)
      case 'txMetersPane':
        return (
          <TxMetersPane
            radio={snap.radio}
            paneRef={fillRefs.txMetersPane as RefObject<HTMLElement>}
            weight={weightOf(id)}
            split={split}
            share={split != null && share != null ? share * split : undefined}
            close={closeProps(id)}
            lowFloor="--txmeters-pane-floor-ft"
            digital
          />
        )
      case 'recall':
        return recallCard
      case 'stats':
        return statsFrame
      case 'recent':
        return recentFrame
      default: {
        const entry = isBoxId(id) ? entries[id] : undefined
        return entry != null && boxes && isBoxId(id) ? (
          <CockpitBox
            box={id}
            cockpit="operate"
            entry={entry}
            source={boxes}
            selection={boxSel}
            onScreen={(e) => boxOnScreen.has(e)}
            onPick={(e) => pickForBox(panels.setBox, boxes, id, e, entry)}
            onRemove={() => setPanelState(id, 'removed')}
            stacked={false}
          />
        ) : null
      }
    }
  }
  // Each column KEYED by its place, each pane by its id, a pair's divider right after the pane above it.
  // The column elements carry the refs the dividers between the columns measure, so those stay positional.
  const arrangedRegion = arrangedShown.map((c) => {
    const ids = arrangedCols[c].filter(arrangedOn)
    const splitOf = new Map<OperatePanelId, number>()
    const seamAfter = new Map<OperatePanelId, ReactNode>()
    for (const [a, b] of fillPairs(ids)) {
      const split = (weightOf(a) + weightOf(b)) / 2
      splitOf.set(a, split)
      splitOf.set(b, split)
      seamAfter.set(
        a,
        <PaneSeam
          above={fillRefs[a]}
          below={fillRefs[b]}
          varName="--pane-share"
          scale={split}
          onCommit={(av, bv) => panels.setShares({ [a]: av, [b]: bv } as Partial<Record<OperatePanelId, number>>)}
          onReset={() => panels.setShares({ [a]: null, [b]: null } as Partial<Record<OperatePanelId, null>>)}
          label={t('operate.seam.pair.label', { above: labels[a], below: labels[b] })}
          className="in-op-stack"
        />,
      )
    }
    const body = [
      ...ids.map((id) => (
        <Fragment key={id}>
          {arrangedPane(id, splitOf.get(id))}
          {seamAfter.get(id)}
        </Fragment>
      )),
      // The rail's boxes, below lg, at the foot of the column the boxes stand in.
      ...(c === foldCol ? foldedRailBoxes(boxes, boxSel, (e) => boxOnScreen.has(e), false) : []),
      // THE Tx1–Tx6 MACHINE, at the foot of Classic's `b` whatever is arranged above it: its own height, no id,
      // no ✕, no grip. Not a pane of the arrangement, so no placement can move it or leave it out.
      ...(txInColumn(c)
        ? [
            <div key="tx-machine" style={paneRoleStyle({ fit: 'content' })}>
              {txPanel()}
            </div>,
          ]
        : []),
    ]
    if (c === 'log')
      return (
        <aside key="log" className={`op-stack${railOnLeft ? ' op-stack-lead' : ''}`} ref={layoutMode === 'roster' ? rosterSideRef : classicSideRef}>
          {body}
        </aside>
      )
    return (
      <div key={c} className="op-stack" ref={c === 'a' ? (layoutMode === 'roster' ? rosterMainRef : decodesRef) : qsocolRef}>
        {body}
      </div>
    )
  })
  // ⊞ Arrange's columns as they stand on screen, the rail first while it stands on the left.
  const colOrder: readonly PaneColumn[] = railOnLeft
    ? ['log', ...columnsOf(arrangeSpec).filter((c) => c !== 'log')]
    : columnsOf(arrangeSpec)
  const columnNames: Record<PaneColumn, { name: string; addAria: string }> =
    layoutMode === 'roster'
      ? {
          a: { name: t('operate.arrange.main'), addAria: t('operate.arrange.main.add.aria') },
          b: { name: t('panels.arrange.column.b'), addAria: t('panels.box.add.b.aria') },
          log: { name: t('operate.arrange.rail'), addAria: t('operate.arrange.rail.add.aria') },
        }
      : {
          a: { name: t('panels.arrange.column.a'), addAria: t('panels.box.add.a.aria') },
          b: { name: t('panels.arrange.column.b'), addAria: t('panels.box.add.b.aria') },
          log: { name: t('operate.arrange.rail'), addAria: t('operate.arrange.rail.add.aria') },
        }
  // ⊞ ARRANGE BY DRAG (2026-10-08, the operator's "drag with the mouse"): a pane is picked up by its title and
  // dropped onto a column or between two panes, in the region itself and in ⊞ Arrange's list; the drop is the
  // arrows' moves with the arrows' own arguments, so it stores the record they would (panes/PaneDrag). The
  // places are this layout's columns in their order on screen, each the element the dividers measure in
  // either branch; a column with nothing on screen gets a zone where it would stand. The QSO strip with Stop
  // TX is no place and holds no grip, so a release over it cancels.
  const columnEls: Record<PaneColumn, RefObject<HTMLElement | null>> =
    layoutMode === 'roster' ? { a: rosterMainRef, b: qsocolRef, log: rosterSideRef } : { a: decodesRef, b: qsocolRef, log: classicSideRef }
  const dropPane = panels.dropPane
    ? (id: OperatePanelId, drop: PaneDrop<OperatePanelId>) => panels.dropPane?.(id, drop, arrangeListed, false, { layout: layoutMode, order: colOrder })
    : undefined
  const cockpitRef = useRef<HTMLElement>(null)
  const paneDrag = usePaneDrag<OperatePanelId>({
    root: cockpitRef,
    region: lowerRef,
    enabled: dropPane != null,
    spec: arrangeSpec,
    arrangement: { place },
    shown: arrangeListed,
    sideShows: false,
    order: colOrder,
    targets: () => colOrder.map((col): PaneDropTarget => ({ el: columnEls[col].current, areas: [col] })),
    labels,
    names: Object.fromEntries(colOrder.map((col) => [col, columnNames[col].name])),
    onDrop: (id, drop) => dropPane?.(id, drop),
  })
  const arrangeMenu = panels.movePane ? (
    <ArrangePanes
      spec={arrangeSpec}
      layout={{ ...panels.layout, place }}
      shown={arrangeListed}
      labels={labels}
      onMove={(id, move) => panels.movePane?.(id, move, arrangeListed, false, { layout: layoutMode, order: colOrder })}
      onDrop={dropPane}
      // "+ Add a box" only where the window lends them (never the hosted Remote page or the pop-out).
      onAddBox={boxes && panels.addBox ? (area) => panels.addBox?.(area, layoutMode, boxes.rail?.shows) : undefined}
      boxesFull={BOX_IDS.every((b) => shown(b))}
      columns={colOrder.map((col) => ({ col, ...columnNames[col] }))}
      narrow={t('operate.arrange.narrow')}
    />
  ) : null

  // ⭐ CONTEST MODE IS ON, SAID IN THE HEADER. With the contest switch on and the station in plain FT8
  // (a contest worked with standard messages: the QSO parties, CQ WW, WPX), Tx6 and Call CQ look as they
  // always do, and a click on a CQ answers in the contest's S&P. An operator was in a contest without
  // knowing it: the only sign was the top bar's "Set operator". So the header names the contest, by the
  // short form the Contest screen's own header shows, whenever the switch is on (not only once S&P or Run
  // starts), and a click opens that screen. Not a transmit control: it starts and stops nothing, and
  // carries no pane-vocabulary id.
  // A ZERO-COST SLOT AT THE HEAD OF THE ACTIONS (styles.css `.cockpit-contest-slot`). The first build put
  // the chip in the header's wrapping row as an ordinary item, and wherever that row was nearly full it
  // broke onto a new line and moved Stop TX down 21-36 px. In the slot it adds nothing to the actions'
  // width, so the header breaks into exactly the lines it does with the switch off; it takes only the
  // room the actions' line leaves empty, just left of the actions, and shortens to fit.
  const contestId = fdEvent.trim() || 'arrlfd'
  const contestShort = contestShortName(contestId)
  const contestLabel = t('operate.header.contest.label', { contest: contestShort })
  const contestTitle = t('operate.header.contest.title', { contest: contestName(contestId) })
  // The label in two parts, the contest's name and the words before it ("Contest: "), so a slot too narrow
  // for both keeps the name and lets the words go (styles.css). Split on the placeholder, in any language.
  const [contestLead, contestTail = ''] = t('operate.header.contest.label', { contest: '\u0001' }).split('\u0001')
  const contestChip =
    fdActive && onOpenContest ? (
      <button
        type="button"
        className="cockpit-contest-chip"
        onClick={onOpenContest}
        title={contestTitle}
        aria-label={contestLabel}
      >
        {/* Laid out right to left and wrapping: the name first, the words after it in the DOM, so it is the
            words that wrap away (clipped) when both do not fit. */}
        <span className="ccc-text">
          <span className="ccc-name">{contestShort + contestTail}</span>
          {contestLead && <span className="ccc-lead">{contestLead}</span>}
        </span>
      </button>
    ) : null

  // ── THE FRAME'S HANDLERS (`framed`): what FT's board widgets are handed (features/widgets/ft/ftFrame), each
  // the handler the cockpit's own panes are given above, unchanged. Built once per value they carry and calling
  // the current handler through a ref, so the frame's widgets do not redraw on the cockpit's 4 Hz countdown.
  // A box the operator kept, in the board frame: the cockpit's own box (its title, its picker, its ✕), exactly as the
  // cockpit draws one, and nothing while FT is not the screen on screen.
  const keptOnScreen = new Set<string>([...Object.values(keptBoxes), ...(boxes?.rail?.shows ?? [])])
  const renderKeptBox = (box: string, entry: string): ReactNode =>
    active && boxes && isBoxId(box) ? (
      <CockpitBox
        box={box}
        cockpit="operate"
        entry={entry}
        source={boxes}
        selection={boxSel}
        onScreen={(e) => keptOnScreen.has(e)}
        onPick={(e) => pickForBox(panels.setBox, boxes, box, e, entry)}
        onRemove={() => setPanelState(box, 'removed')}
        stacked={false}
      />
    ) : null
  // …AND ON AN OWN BOARD a box is the board's: the same frame (its title, picker and ✕), over what the board holds
  // under that box's key. Its picker puts another shared panel in its place on the board and its ✕ takes it off the
  // board; this window's record of boxes is not read or written. Keys nothing, as every box.
  const renderOwnBox = (box: string, entry: string): ReactNode =>
    active && boxes && isBoxId(box) && ownBoard ? (
      <CockpitBox
        box={box}
        cockpit="operate"
        entry={entry}
        source={boxes}
        selection={boxSel}
        onScreen={(e) => boardHas(ownBoard, e)}
        onPick={(e) => editOwn((b, ctx) => replaceWidget(b, box, e, ctx))}
        onRemove={() => editOwn((b, ctx) => removeWidget(b, box, ctx))}
        stacked={false}
      />
    ) : null
  // The radio's ATU: the strip's ATU button, and ⋯ Radio's on the Guided board (the same handlers).
  const onAtuTune = () =>
    // A control that keys the transmitter must never fail silently: the backend
    // returns every refusal (TX off, busy, lockout) WITH ITS REASON — show it.
    void atuTune()
      .then((s) => onSnap?.(s))
      .catch((e) => pushToast(String(e), 'error'))
  const onAtuBypass = () =>
    void atuBypass()
      .then((s) => onSnap?.(s))
      .catch((e) => pushToast(String(e), 'error'))
  const frameLive = useRef({ onAtuTune, onAtuBypass, onCall, onResend, clearDxAndContact, handleSelectDecode, onTune, handleToggleIgnore, openSpot, onOpenLogbook, onOpenNeeded, onTierChange, onSetFrequency, onSourceChange, onSnap, popOutWaterfall, redockWaterfall, closeProps, handleSpecialOp, handleSelectStation, renderKeptBox, renderOwnBox, eraseProps })
  frameLive.current = { onAtuTune, onAtuBypass, onCall, onResend, clearDxAndContact, handleSelectDecode, onTune, handleToggleIgnore, openSpot, onOpenLogbook, onOpenNeeded, onTierChange, onSetFrequency, onSourceChange, onSnap, popOutWaterfall, redockWaterfall, closeProps, handleSpecialOp, handleSelectStation, renderKeptBox, renderOwnBox, eraseProps }
  const hasLogbook = onOpenLogbook != null
  const hasNeeded = onOpenNeeded != null
  const hasSnap = onSnap != null
  const ownsBoard = ownBoard != null
  // What holds a popped-out waterfall's cell (the hold below), for its re-dock bar to name. Only while the hold is what
  // keeps the cell: in edit mode the board is drawn as saved, so the cell stays whatever transmit does, and the bar
  // names nothing (TX Off would not free it).
  const boardEditing = useBoardEdit('ft') != null
  const headClosedNow = wfState === 'popped' && !boardEditing
  const wfHeld = headClosedNow ? waterfallHold(snap.radio) : null
  const frameActions = useMemo<FtFrameActions>(
    () => ({
      onCall: (call, grid, message, snr, freq) => frameLive.current.onCall(call, grid, message, snr, freq),
      onSelectDecode: (call, grid) => frameLive.current.handleSelectDecode(call, grid),
      onSelectStation: (call) => frameLive.current.handleSelectStation(call),
      onTune: (hz, target) => frameLive.current.onTune(hz, target),
      // The decode windows' Erase: the cockpit's one (above), redrawn when the mode changes (its tooltip, its right-click).
      eraseProps: (w) => frameLive.current.eraseProps(w),
      dxCall,
      dxGrid,
      ignoredCalls: ignored,
      onToggleIgnore: (call) => frameLive.current.handleToggleIgnore(call),
      onSpot: (call) => frameLive.current.openSpot(call),
      onOpenLogbook: hasLogbook ? (call, id) => frameLive.current.onOpenLogbook?.(call, id) : undefined,
      onOpenNeeded: hasNeeded ? () => frameLive.current.onOpenNeeded?.() : undefined,
      // The frame's own box (its title, picker and ✕): the panel record's on a factory board, the board's on an own one.
      renderBox: (box, entry) => (ownsBoard ? frameLive.current.renderOwnBox(box, entry) : frameLive.current.renderKeptBox(box, entry)),
      active,
      onTierChange: (next) => frameLive.current.onTierChange(next),
      onSetFrequency: (mhz, band, mode) => frameLive.current.onSetFrequency(mhz, band, mode),
      onSourceChange: (k) => frameLive.current.onSourceChange(k),
      onSnap: hasSnap ? (next) => frameLive.current.onSnap?.(next) : undefined,
      // A pane's ✕: the ⊞ Panels list's untick for that pane, as each cockpit pane's ✕ always was.
      paneClose: (widget) => frameLive.current.closeProps(widget as OperatePanelId),
      // The waterfall's window: the cockpit's record and listeners above, as the cockpit's own waterfall has them.
      // On an own board the waterfall's presence is the board's; the record still says whether it is out in a window.
      waterfall: { state: ownsBoard && wfState !== 'popped' ? 'docked' : wfState, onPopOut: () => frameLive.current.popOutWaterfall(), onRedock: () => frameLive.current.redockWaterfall(), held: wfHeld },
      // The Guided card's Send again and End contact: the strip's Resend and the dock's Clear (F4), unchanged.
      onResend: () => frameLive.current.onResend(),
      onClearContact: () => frameLive.current.clearDxAndContact(),
      // Hound: the cockpit's one state and its one handler, so the strip's HOUND badge follows a toggle made anywhere.
      specialOp,
      onSpecialOp: (op) => frameLive.current.handleSpecialOp(op),
      // The Guided board: one band picker, and ATU in ⋯ Radio with the strip's handlers (RadioLine).
      guided: guidedOn,
      onAtuTune: () => frameLive.current.onAtuTune(),
      onAtuBypass: () => frameLive.current.onAtuBypass(),
    }),
    [dxCall, dxGrid, ignored, active, hasLogbook, hasNeeded, hasSnap, wfState, wfHeld, specialOp, ownsBoard, guidedOn, alternateErase],
  )
  // The board: the layout pick's factory board, named in the language on screen, as this window's ⊞ Panels list has it
  // (its record: what the operator unticked or closed, what it ticked on), with the window's own head height.
  const [headFill] = useFtHeadFill()
  const boardName = guidedOn ? t('operate.header.layout.guided.label') : fixedBoard ? t('layout.simple') : layoutMode === 'classic' ? t('operate.header.layout.classic.label') : t('operate.header.layout.roster.label')
  // THE FEEDS' COLOURS (features/signalOrder): in the frame they mark each row with the meaning that colours it,
  // in the highlight list's order, calm or Classic as the list says; the old cockpit's feeds keep their look.
  const signalOrder = useHighlightOrder()
  const classicHighlight = useSignalHighlights().classic
  // Needed on this band is kept unless unticked, and placed at every width once ticked (see `neededHere` above).
  const shownKey = FT_TOGGLED.filter((id) => (id === 'neededBand' ? !neededOff : shown(id as OperatePanelId))).join(',')
  // FT'S SAVED LAYOUT (features/widgets/ft/ftMigrate): the columns this layout was arranged in, the rail's side and
  // the boxes the window keeps on screen (`keptBoxes`, above), read from the record as it is (never written).
  const storedKey = JSON.stringify([place ?? null, keptBoxes, railLeft])
  const board = useMemo(() => {
    const on = new Set(shownKey.split(','))
    const [storedPlace, storedBoxes, storedRailLeft] = JSON.parse(storedKey) as [FtStored['place'] | null, FtStored['boxes'], boolean]
    const stored: FtStored = { place: storedPlace ?? undefined, boxes: storedBoxes, railLeft: storedRailLeft }
    // An own board is drawn as it is stored: nothing in this window's record takes a pane off it.
    if (ownBoard) return withHeadFill(ownBoard, headFill)
    // The Simple board is drawn as it is too (see `fixedBoard`), named in the language on screen.
    // Not this window's stored head heights either: those were dragged for the other factory boards (Full's).
    if (fixedBoard) return { ...fixedBoard, name: boardName }
    return withHeadFill(ftBoardOf(ftFactoryBoard(layoutMode), layoutMode, (id) => on.has(id), (id) => id === 'neededBand' && neededTicked, stored), headFill)
  }, [layoutMode, boardName, headFill, shownKey, neededTicked, storedKey, ownBoard, fixedBoard])
  // THE FIRST CHANGE TO A FACTORY BOARD (see `layoutSetPanelState`): the board on screen with one pane ticked on or
  // off, placed exactly where the factory board's own rules put it (features/widgets/ft/ftBoards), saved as a board
  // of the operator's own named after the factory board, and shown. The factory board and this window's record are
  // left as they are; Undo takes the copy away and shows the factory board again.
  const factoryWithTick = (id: OperatePanelId, tickOn: boolean): Board => {
    // The Simple board with one pane ticked: the edit engine's own add or remove, on the board on screen.
    if (fixedBoard) {
      const ctx = boardEditContext('ft')
      const next = tickOn ? addWidget(board, id, ctx) : removeWidget(board, id, ctx)
      return next.ok ? next.board : board
    }
    const on = new Set(shownKey.split(','))
    const [storedPlace, storedBoxes, storedRailLeft] = JSON.parse(storedKey) as [FtStored['place'] | null, FtStored['boxes'], boolean]
    const stored: FtStored = { place: storedPlace ?? undefined, boxes: storedBoxes, railLeft: storedRailLeft }
    const changed = withHeadFill(
      ftBoardOf(
        ftFactoryBoard(layoutMode),
        layoutMode,
        (w) => (w === id ? tickOn : on.has(w)),
        (w) => w === 'neededBand' && (id === 'neededBand' ? tickOn : neededTicked),
        stored,
      ),
      headFill,
    )
    return changed
  }
  // The place's lock, for whatever is pressed later than it was offered (features/widgets/boardLocks).
  usePlaceLock('ft', boardLock)
  // THE FIRST CHANGE OF A CANVAS PANE ON THE AIR, OR UNDER A CONTEST, STILL MAKES THE COPY AND SHOWS IT (the operator's
  // ruling): the head is the same across that switch, which is all the lock protects. Its Undo reads the lock when
  // it is pressed.
  tickFactoryBoard.current = (id, tickOn) => {
    const changed = factoryWithTick(id, tickOn)
    // A tick the Simple board refuses (nothing to add or take off) makes no copy.
    if (fixedBoard && changed === board) return
    makeOwnBoard({ place: 'ft', home: 'ft', changed, from: boardName, lock: () => placeLock('ft') })
  }
  // The head on screen is read from the board in use, own or factory: the waterfall and the RF scope today, and
  // whatever a board of the operator's own holds above the strip.
  headWouldChange.current = (id, tickOn) => {
    if (ownBoard) {
      const ctx = boardEditContext('ft')
      const next = tickOn ? addWidget(ownBoard, id, ctx) : removeWidget(ownBoard, id, ctx)
      return next.ok && !sameHead(next.board, ownBoard)
    }
    return !sameHead(factoryWithTick(id, tickOn), board)
  }
  // #604 — A POPPED-OUT WATERFALL GIVES ITS ROOM BACK (the operator's ruling: free the space, never while
  // transmitting). Out in its own window, the waterfall leaves the board on screen as an unticked one does, WHEREVER it
  // stands: on a factory board it is in the head (`ftHeadWithout`); on a board of the operator's own it may be in the
  // head or in the canvas (ticked back on in ⊞ Panels, `addWidget` puts it in the canvas), and it is drawn without it
  // exactly as its untick would leave that board (`removeWidget`, never saved), so the decode windows and the roster
  // take its room, as 1.25.1's cockpit did; re-docked, it is back where it stood. It is the one change of the head's height outside edit mode on this screen, which that ruling allows for this
  // case only (BoardCanvas's header names it), so it waits while transmit is armed (TX On, or anything on the air):
  // the head stays as it stands, the re-dock bar holding the waterfall's cell, until transmit is off, and Stop TX never
  // moves under an over, nor between two but for the operator's own ⧉ or Re-dock (`popOutWaterfall`,
  // `redockWaterfall`): pressed with TX On and nothing on the air, it moves the head there and then. In edit mode the head is the board's as saved (once transmit is off: entered
  // while it is armed, the hold above wins, and edits wait for TX Off anyway). Only what is drawn changes: the board,
  // and what the head checks above compare, are the board's own, and nothing is written. So while the board drawn is
  // not the board saved its canvas takes no live drag (`drawnNotSaved`): an edge dragged there would size panels
  // against a board the operator cannot see.
  const headClosedDrawn = useRef(headClosedNow)
  if (!isOnAir(snap.radio) && !snap.radio.txEnabled) headClosedDrawn.current = headClosedNow
  const headClosed = headClosedDrawn.current
  const drawnBoard = useMemo(() => {
    if (!headClosed) return board
    const unticked = ownBoard ? removeWidget(board, 'waterfall', boardEditContext('ft')) : null
    return unticked?.ok ? unticked.board : ftHeadWithout(board, 'waterfall')
  }, [board, headClosed, ownBoard])

  // THE QSO STRIP, one element for both of the screen's forms: the same props, the same handlers. What differs
  // is the host's: where Log QSO is drawn (the strip in the cockpit, the dock in the frame), the meters cell,
  // and whether the dock draws the meters instead (the frame below lg).
  const renderStrip = (extra: Pick<ComponentProps<typeof OperateQsoStrip>, 'onLog' | 'telemetry' | 'power' | 'metersInDock' | 'nextSlotSec' | 'guided'>) => (
    <OperateQsoStrip
      // The note cell (one line, the highest first): the transmitter alarms, and what the header said
      // before (SuperFox on the air, the contest's no-credit chip, the contest chip).
      alarms={snap.txAlarms}
      onSnap={onSnap}
      superFoxCalls={superFoxCalls}
      deepLate={snap.decodeLoad?.deepLate}
      noCredit={noCreditNote(fdActive, fdRuleset, tier)}
      contestChip={contestChip}
      qso={snap.qso}
      contestRunning={snap.fieldDay?.running}
      contest={
        snap.fieldDay
          ? { state: snap.fieldDay.state, dxcall: snap.fieldDay.dxcall, txNow: snap.contestTxNow }
          : null
      }
      txOnAir={snap.txOnAir}
      radio={snap.radio}
      rxOnly={isRxOnly(tier)}
      beacon={isBeacon(tier)}
      onSetTxEnabled={onSetTxEnabled}
      onSetTune={onSetTune}
      onAtuTune={onAtuTune}
      onAtuBypass={onAtuBypass}
      onHaltTx={onHaltTx}
      onSetHoldTxFreq={onSetHoldTxFreq}
      onSetMode={onSetModeFromStrip}
      onCallCq={() => {
        // ⭐ CALL CQ SENDS TX6, as WSJT-X's does: calling CQ there IS transmitting the Tx6 box
        // (`m_ntx = 6`, then `ui->tx6->text()`, mainwindow.cpp 7801), as typed or as
        // `genCQMsg` last wrote it. The row's text goes with the strip's own verb, which the
        // station reads: outside a contest it is the run's first over; in a contest WSJT-X has
        // no activity for, the contest's Running calls it; in one it has an activity for, the
        // row shows the activity's CQ and that is called. A refusal is shown with its reason.
        void startRunning(null, tx6).then((s) => onSnap?.(s)).catch((e) => pushToast(String(e), 'error'))
      }}
      callCqText={contestCq ?? tx6}
      onResend={onResend}
      onFreetext={onFreetext}
      logWaiting={snap.logQsoWaiting ?? 0}
      onSetTxEven={onSetTxEven}
      onSetTxCycleAuto={onSetTxCycleAuto}
      skipTx1={skipTx1}
      onSkipTx1={handleSkipTx1}
      specialOpBadge={specialOpBadge}
      rotor={
        <RotorStrip
          active={active}
          dialSize={28}
          onOpenSettings={onOpenSettings}
          // In the frame a roster click selects on the widgets' bus, so the rotor points at that station.
          targetCall={framed ? busStation || selectedCall : selectedCall}
          // The path is forwarded, and the LP toast names it: see `rotorPointAt`, which the
          // other cockpits share. This one keeps its own `operate.rotor.*` wording.
          onPointAt={(call, longPath) =>
            pointRotatorAtCall(call, longPath)
              .then((pointed: PointedAt | null | undefined) =>
                // A browser gets nothing back: the station resolves it. The toast names what
                // the bearing was taken to, as every point-at-call's does (`pointedTo`).
                pushToast(pointed == null ? t('remote.b1.rotatorPointing', { call }) : longPath ? t('shell.rotator.pointedLong', { bearing: Math.round(pointed.bearing), call, to: pointedTo(pointed) }) : t('operate.rotor.pointed', { call, deg: Math.round(pointed.bearing), to: pointedTo(pointed) }), 'info'),
              )
              // `{{error}}` is the backend's own refusal, passed through as a value.
              .catch((e) =>
                pushToast(
                  t('operate.rotor.failed', {
                    error: e instanceof Error ? e.message : String(e),
                  }),
                  'error',
                ),
              )
          }
        />
      }
      {...extra}
    />
  )

  // THE FT SCREEN IN ITS BOARD FRAME: the head (radio line, waterfall) and the feeds are the board's widgets; the
  // strip and the dock are this cockpit's own, on the same Tx machine, keys and handlers as the cockpit below.
  // Log QSO is the dock's here (the strip is given none), and the meters stand in the dock below lg.
  if (framed) {
    // The meters cell's bars, as the ⊞ Panels list has them (TX Meters), with the way to the larger pane.
    const ftMeters = shown('txmeters') ? (
      <TxMetersCell
        radio={snap.radio}
        // The Guided board shows the meters only while on the air (the operator's pick).
        onAirOnly={guidedOn}
        pane={{ shown: shown('txMetersPane'), onToggle: () => layoutSetPanelState('txMetersPane', shown('txMetersPane') ? 'removed' : 'docked') }}
      />
    ) : undefined
    return (
      <FtFrameProvider actions={frameActions}>
        <SignalOrderProvider value={signalOrder}>
        <BoardFrame
          frame="ft"
          board={drawnBoard}
          drawnNotSaved={drawnBoard !== board}
          factory={ownBoard == null}
          catalog={WIDGET_CATALOG}
          highlight={classicHighlight ? 'classic' : undefined}
          renderWidget={renderFtWidget}
          tabLabel={ftTabLabel}
          onCanvasTier={setCanvasTier}
          headDivider
          strip={
            <FtFrameStrip
              render={(metersInDock) => (
                <SlotCountdown anchor={slotBase} active={active}>
                  {(nextSlotSec) =>
                    renderStrip({ telemetry: ftMeters, power: <FtPower radio={snap.radio} onSetTxLevel={onSetTxLevel} />, metersInDock, nextSlotSec, guided: guidedOn })
                  }
                </SlotCountdown>
              )}
            />
          }
          dock={
            <FtDock
              tx={txMachine}
              // The Guided board shows Tx1 to Tx6 behind one key at every width (FtDock `rowsBehindKey`).
              rowsBehindKey={guidedOn}
              // …with the strip's Hold Tx, S&P and free text (the operator's pick): the strip's elements and handlers.
              tucked={
                guidedOn ? (
                  <FtTuckedControls
                    qso={snap.qso}
                    contestRunning={snap.fieldDay?.running}
                    radio={snap.radio}
                    rxOnly={isRxOnly(tier)}
                    beacon={isBeacon(tier)}
                    onSetMode={onSetModeFromStrip}
                    onSetHoldTxFreq={onSetHoldTxFreq}
                    onFreetext={onFreetext}
                    free={guidedFree}
                    onFree={setGuidedFree}
                  />
                ) : undefined
              }
              qso={snap.qso}
              qsoMacros={qsoMacros}
              meters={ftMeters}
              power={<FtPower radio={snap.radio} onSetTxLevel={onSetTxLevel} />}
              metersTemps={snap.radio.paTempC != null || snap.radio.paTempMeter != null || snap.radio.amp != null}
              onLog={onLog}
              logWaiting={snap.logQsoWaiting ?? 0}
            />
          }
        />
        </SignalOrderProvider>
        <FtBoardTools
          active={active}
          layout={layoutMode}
          onLayout={onLayoutMode}
          board={board}
          locked={boardLock}
          onUnlock={() => setBoardsUnlocked(true)}
          onPopOut={onPopOut}
          // While the closed-up head has no waterfall to hold the re-dock bar, the way back stands in the row.
          onRedockWaterfall={headClosed ? redockWaterfall : undefined}
          // Re-docked while transmit was armed: the head waits for TX off, and the chip says that is when it returns.
          redockWaits={headClosed && wfState !== 'popped'}
          panels={
            <PanelsMenu
              // Tx1–Tx6 are always in the dock, and have no id for a tick to carry.
              items={menuItems}
              onToggle={(id, show) => layoutSetPanelState(id as OperatePanelId, show ? 'docked' : 'removed')}
              onUndo={panels.undo}
              canUndo={panels.canUndo}
              // Reset is the stock layout: this window's record back to stock, and from a board of the operator's own
              // back to the factory board it came from (the board itself is kept). Not on the air, as any switch.
              onReset={() => {
                // Reset may bring the waterfall back: never on the air. From an own board it is a switch too.
                if (boardLock === 'air' || (ownBoard && boardLock)) return refuseLocked(boardLock)
                // The Simple board is drawn as it is: nothing of this window's record is on it, so there is nothing
                // to put back, and the record (which the other factory boards are drawn from) is left alone.
                if (fixedBoard) return
                panels.reset()
                const target = ownBoard ? restoreTarget(ownBoard, factoryBoards('ft')) : null
                if (!target) return
                showBoard('ft', target.id)
                const mode = target.id === 'factory:ft-classic' ? 'classic' : 'roster'
                if (mode !== layoutMode) onLayoutMode(mode)
              }}
              stopRoot='main.board-frame[data-frame="ft"]'
            />
          }
        />
        <SpotDialog
          open={spotOpen}
          onClose={() => setSpotOpen(false)}
          initialCall={spotSeedCall}
          freqMhz={snap.radio.dialMhz}
          defaultComment={String(snap.link.tier).toUpperCase()}
        />
      </FtFrameProvider>
    )
  }

  return (
    <main className="layout single operate-cockpit" ref={cockpitRef} data-pane-drag={dropPane ? '' : undefined}>
      <CockpitHeader
        snap={snap}
        onSnap={onSnap}
        modeIndicator={
          <div className="cockpit-modes" role="group" aria-label={t('operate.header.modes.aria')}>
            {MODES.map((m) => (
              <button
                key={m.tier}
                type="button"
                className={`cockpit-mode${tier === m.tier ? ' active' : ''}`}
                aria-pressed={tier === m.tier}
                onClick={() => onTierChange(m.tier)}
                title={m.title}
              >
                <span className="cm-name">{m.label}</span>
                <span className="cm-slot">{m.slot}</span>
              </button>
            ))}
            {tier === 'MSK144' && (
              /* WSJT-X shows its T/R spinner on the main window exactly in fast mode
                 (sbTR, mainwindow.cpp:8387) — the period is an operating decision on
                 meteor scatter, not configuration, so it lives here and not only in
                 Settings. Narrow write: a full settings apply is the #54 mid-QSO reset. */
              <select
                className="cockpit-mode cm-trperiod"
                aria-label={t('operate.header.msk144Period.aria')}
                title={t('operate.header.msk144Period.title')}
                value={String(snap.link.periodSecs || 15)}
                onChange={(e) => {
                  const secs = Number(e.target.value)
                  void setMsk144Period(secs).then((s2) => onSnap?.(s2))
                }}
              >
                {[5, 10, 15, 30].map((p) => (
                  <option key={p} value={p}>{`${p}s`}</option>
                ))}
              </select>
            )}
          </div>
        }
        bandControl={
          <FrequencyControl
            channels={bandPlan}
            dialMhz={snap.radio.dialMhz}
            band={snap.radio.band}
            mode={snap.radio.sideband}
            variant="compact"
            showReadout={false}
            showModeToggle={false}
            onSet={onSetFrequency}
          />
        }
        onCommitDial={commitDial}
        digitTune
        wheelSensitivity={wheelSensitivity}
        actions={
          <>
            <div
              className="cockpit-decode-depth"
              role="group"
              aria-label={t('operate.header.decodeDepth.aria')}
              title={t('operate.header.decodeDepth.title')}
            >
              {([
                [1, t('operate.header.decodeDepth.fast')],
                [2, t('operate.header.decodeDepth.norm')],
                [3, t('operate.header.decodeDepth.deep')],
              ] as [number, string][]).map(([d, label]) => (
                <button
                  key={d}
                  type="button"
                  className={`cockpit-depth-chip${snap.radio.decodeDepth === d ? ' active' : ''}`}
                  aria-pressed={snap.radio.decodeDepth === d}
                  onClick={() => {
                    void setDecodeDepth(d)
                      .then((s) => onSnap?.(s))
                      .catch(() => {})
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
            <PanelsMenu
              items={menuItems}
              onToggle={(id, show) => layoutSetPanelState(id as OperatePanelId, show ? 'docked' : 'removed')}
              onUndo={panels.undo}
              canUndo={panels.canUndo}
              onReset={panels.reset}
              // The rail side (layout L5), where the operator already arranges this cockpit: in
              // the header it wrapped the row at 1024×768 and took 44 px from the decode lists.
              lead={
                <>
                  <div className="panels-menu-item">
                    <div className="panels-menu-row">
                      <label className="panels-menu-check">
                        <input type="checkbox" checked={railLeft} onChange={toggleRail} aria-describedby={railNoteId} />
                        <span>{t('operate.panels.railLeft.label')}</span>
                      </label>
                    </div>
                    <span className="panels-menu-why" id={railNoteId}>
                      {t('operate.panels.railLeft.note')}
                    </span>
                  </div>
                  {/* ⊞ Arrange (2026-10-07): where this layout's panes stand. Undo and Reset cover it. */}
                  {arrangeMenu}
                </>
              }
            />
          </>
        }
        frequencyExtras={
          <TuningStrip
            snap={snap}
            onSnap={onSnap}
            step={tuneStep}
            onStep={setTuneStep}
            showReadout={false}
          />
        }
        power={{
          value: snap.radio.txLevel,
          unit: 'drive',
          onChange: onSetTxLevel,
          // A CONFIGURATION control on the transmit path is not a transmit control — the
          // batch-13 ruling, where the drive slider moved and Prove TX did not.
          label: t('operate.header.power.label'),
          title: t('operate.header.power.title'),
        }}
      >
        {/* HOUND — ONE CLICK, in the cockpit header, always visible in both layouts.
            Operator ask: "so users can click it on and off without having to go into the
            settings". Hound is a per-DXpedition mode entered and left inside a session (the
            engine drops it at every launch for exactly that reason), so a dropdown — open it,
            read two options, pick one — was one interaction too many for something operated
            mid-pileup. It edits the same `settings.specialOp` Settings does; this is a second
            way in, not a second source of truth.

            TWO STATES, because there are only two: `superhound` is a retired alias the engine
            treats as plain Hound, so it renders the button ON and is never offered as a choice
            of its own.

            NOT A STOP CONTROL, and not part of the stop line: it neither starts nor stops a
            transmission. It sits here with the other header state controls, outside every
            ⊞-removable pane, and carries no vocabulary id.

            Toggling it mid-QSO is safe by construction — a contact in flight keeps the rules it
            started under (engine.rs `hound_split`); the toggle governs the NEXT one. */}
        <div className="cockpit-specialop">
          <button
            type="button"
            className={`cockpit-specialop-btn${isHound(specialOp) ? ' active' : ''}`}
            aria-pressed={isHound(specialOp)}
            onClick={() => handleSpecialOp(isHound(specialOp) ? 'none' : 'hound')}
            title={t('operate.dxped.hound.title')}
          >
            {HOUND_LABEL}
          </button>
        </div>

        <div className="cockpit-meta">
          <div
            className="cockpit-source"
            role="group"
            aria-label={t('operate.header.source.aria')}
            // TWO whole sentences: "listening …" is a statement about where we are
            // listening, not a tail glued onto the one before it.
            title={
              source === 'companion'
                ? t('operate.header.source.title.listening', {
                    active: snap.radio.sourceLabel || SOURCE_NATIVE,
                    addr: companionAddr || DEFAULT_COMPANION_ADDR,
                  })
                : t('operate.header.source.title', {
                    active: snap.radio.sourceLabel || SOURCE_NATIVE,
                    addr: companionAddr || DEFAULT_COMPANION_ADDR,
                  })
            }
          >
            <button
              type="button"
              className={`cs-opt${source === 'native' ? ' active' : ''}`}
              aria-pressed={source === 'native'}
              onClick={() => onSourceChange('native')}
              title={t('operate.header.source.native.title')}
            >
              ◉ {SOURCE_NATIVE}
            </button>
            <button
              type="button"
              className={`cs-opt${source === 'companion' ? ' active' : ''}`}
              aria-pressed={source === 'companion'}
              onClick={() => onSourceChange('companion')}
              title={t('operate.header.source.companion.title', {
                addr: companionAddr || DEFAULT_COMPANION_ADDR,
              })}
            >
              ⇄ {SOURCE_COMPANION}
            </button>
          </div>
          {/* The active-source label folded into the source group's tooltip
              (header-density pass 2026-08 — the label alone was ~220px). */}
          {/* DF readouts: type an exact audio offset and commit on Enter/blur
              (clamped to the 200–4000 Hz passband) — WSJT-X's Rx/Tx Hz spinners. */}
          <div className="cockpit-offsets" role="group" aria-label={t('operate.header.offsets.aria')}>
            <DfField
              key="rx"
              label={DF_RX}
              hz={snap.radio.rxOffsetHz}
              onCommit={(hz) => onTune(hz, 'rx')}
              {...(tier === 'MSK144' ? msk144RxProps() : {})}
            />
            {/* MSK144 keys 1500 Hz whatever the Tx offset says, and WSJT-X hides its Tx box
                there (sbFtol shown, TxFreqSpinBox hidden: mainwindow.cpp:11515): F Tol has
                its place. */}
            {tier === 'MSK144' ? (
              <FtolField key="ftol" hz={snap.radio.msk144FtolHz} onSnap={onSnap} />
            ) : (
              <DfField key="tx" label={DF_TX} hz={snap.radio.txOffsetHz} onCommit={(hz) => onTune(hz, 'tx')} />
            )}
          </div>
          {/* Decode button — re-run the decoder over the last period's audio (F6). */}
          <button
            type="button"
            className="cockpit-decode-btn"
            onClick={handleRedecode}
            // The F6 the button advertises is a media key on default Mac keyboards. The hint
            // itself is FN_KEY_HINT (platform.ts) and migrates with that module.
            title={
              IS_MAC
                ? t('operate.header.decode.title.mac', { hint: FN_KEY_HINT })
                : t('operate.header.decode.title')
            }
          >
            {t('operate.header.decode.label')}
          </button>
          <button
            type="button"
            className={`ph-rec${recording ? ' on' : ''}`}
            onClick={toggleRecord}
            disabled={recBusy}
            aria-label={
              recording
                ? t('operate.header.record.stop.aria')
                : t('operate.header.record.start.aria')
            }
            title={
              recording
                ? t('operate.header.record.stop.title')
                : t('operate.header.record.start.title')
            }
          >
            {recording ? '■' : '●'}
          </button>
          {/* ⭐ A REAL SPLIT CONTROL. This was an annunciator only — it told you split was on
              and gave you no way to set it. Operate is the FT8 cockpit, so it is where a
              DXpedition pile-up is actually worked, and "UP 5" is the ordinary case: the spot
              parser already reads the offset out of the comment and commands it, but an
              operator who tuned to the DX by hand had no control at all. NOT a stop control —
              see SplitControl's header.
              DRAWN WHATEVER CAT SAYS, disabled without it (2026-11-07): this header stands above
              the QSO strip, and the control coming and going with `catOk` re-wrapped it and moved
              Stop TX 26 to 56 px every time CAT dropped. */}
          <SplitControl
            snap={snap}
            onSnap={onSnap}
            onError={(m) => pushToast(m, 'error')}
            unavailable={snap.radio.catOk === true ? undefined : { title: t('cockpit.header.cat.bad.title') }}
          />
          <div className="cockpit-layout-toggle" role="group" aria-label={t('operate.header.layout.aria')}>
            <button
              type="button"
              className={`clt-opt${layoutMode === 'classic' ? ' active' : ''}`}
              aria-pressed={layoutMode === 'classic'}
              onClick={() => onLayoutMode('classic')}
              title={t('operate.header.layout.classic.title')}
            >
              {t('operate.header.layout.classic.label')}
            </button>
            <button
              type="button"
              className={`clt-opt${layoutMode === 'roster' ? ' active' : ''}`}
              aria-pressed={layoutMode === 'roster'}
              onClick={() => onLayoutMode('roster')}
              title={t('operate.header.layout.roster.title')}
            >
              {t('operate.header.layout.roster.label')}
            </button>
          </div>
          <button
            type="button"
            className="cockpit-map-btn"
            onClick={() => void openPanelWindow('operatemap')}
            title={t('operate.header.map.title')}
          >
            {t('operate.header.map.label')}
          </button>
          {/* No MemoryStrip here, deliberately (operator ruling, 2026-08-16). Memories are
              repeaters, nets and calling frequencies — Phone/CW things. In this header a
              favorite chip was worse than clutter: one click retuned the rig off the FT8
              band mid-sequence. Phone and CW keep the strip; the global recall hotkeys are
              unaffected. */}
          <button
            type="button"
            className="cockpit-popout icon"
            onClick={() => openSpot(dxCall || selectedCall || '')}
            aria-label={t('operate.header.spot.aria')}
            title={t('operate.header.spot.title')}
          >
            📢
          </button>
          {onPopOut && (
            <button
              type="button"
              className="cockpit-popout icon"
              onClick={onPopOut}
              aria-label={t('operate.header.popOut.aria')}
              title={t('operate.header.popOut.title')}
            >
              ⧉
            </button>
          )}
        </div>
      </CockpitHeader>

      {/* The old .cockpit-status row is GONE — its TX-state/txNow display duplicated
          the QSO strip's; its protected controls (period, Skip Tx1, next-Ns, HOUND
          badge, rotor) merged INTO the strip below. ~42px of the reported blank gray
          space lived here. */}
      {/* NO BOX (`.cockpit-flat`, cockpit-panes.css): the waterfall, its divider, the QSO strip and the lower region
          are flex items of the shell itself, so the strip's sticky edge is measured against the shell. In a box of its
          own it could not leave that box, and at 150–175 % on a small window the header alone ran past the window's
          foot, so Stop TX was off screen until the operator scrolled (`.cockpit-ftstrip`). */}
      <div className="cockpit-body cockpit-flat">
        {/* Waterfall: a short full-width strip (not a tall column) — the spectrum
            is a glance tool; the real estate goes to the decode lists + roster. */}
        {wfState === 'popped' && (
          <button
            type="button"
            className="wf-redock"
            onClick={redockWaterfall}
            title={t('operate.waterfall.redock.title')}
          >
            {t('operate.waterfall.redock.label')}
          </button>
        )}
        {/* THE RF SCOPE PANE (RF_SCOPE_PANEL_ID), hidden until ticked, stands BESIDE the waterfall
            in its strip: the strip is a row, so the pane takes half its width and none of the decode
            lists' height, and the QSO strip with Stop TX below it stays exactly where it was. The
            strip's divider sizes both. With the waterfall hidden or popped out, the pane has the
            strip to itself. Display only: it hosts no stop control and no sender (THE STOP LINE). */}
        {(wfState === 'docked' || shown('rfScope')) && (
          <>
            <section
              className={`cockpit-waterfall panel${wfState === 'docked' && shown('rfScope') ? ' cockpit-rfbeside' : ''}`}
              ref={wfRef}
            >
              {wfState !== 'docked' ? null : tier === 'MSK144' ? (
                /* MSK144 is a TIME display, not a frequency one — every signal sits at
                 * 1500 Hz and lives for milliseconds, so the waterfall shows one unmoving
                 * stripe while the actual event (the ping) is invisible. WSJT-X hides its
                 * waterfall here and shows the Fast Graph; so does Nexus. Same strip, same
                 * splitter — only the picture changes. */
                <FastGraph
                  periodS={snap.link.periodSecs || 15}
                  decodes={snap.recentDecodes?.filter((d) => d.tier === 'MSK144')}
                  theme={theme}
                  rxHz={snap.radio.rxOffsetHz}
                  ftolHz={snap.radio.msk144FtolHz}
                />
              ) : (
                <Waterfall
                  {...closeProps('waterfall')}
                  paneTitle={labels.waterfall}
                  onPopOut={popOutWaterfall}
                  fixedWindow={tier === 'WSPR' ? WSPR_WATERFALL_WINDOW : undefined}
                  transmitting={snap.radio.transmitting}
                  passbandHz={snap.radio.filterWidthHz ?? null}
                  passbandMode={snap.radio.rigMode || snap.radio.sideband}
                  rxOffsetHz={snap.radio.rxOffsetHz}
                  txOffsetHz={snap.radio.txOffsetHz}
                  theme={theme}
                  onTune={(hz, target) => onTune(hz, target)}
                  active={active}
                  paletteScope={FT_PALETTE_SCOPE}
                  markerWidthHz={markerWidthHz}
                  tags={wfTags}
                  tagLanes={WF_CALL_LANES}
                  // A tag is a click on the picture at its frequency: the RX offset, as there.
                  onTag={(hz) => onTune(Math.round(hz), 'rx')}
                  headerExtra={
                    <button
                      type="button"
                      className={`wf-popout wf-calls${wfCalls ? ' on' : ''}`}
                      aria-pressed={wfCalls}
                      onClick={() => {
                        const next = !wfCalls
                        surfaceSet(WF_CALLS_KEY, next ? '1' : '0')
                        setWfCalls(next)
                      }}
                      title={t('waterfall.tags.toggle.title')}
                    >
                      {t('waterfall.tags.toggle.label')}
                    </button>
                  }
                  // An FT over is 13 s: the dark band reads as "that was us", and there is
                  // genuinely no receiver to picture during it. Explicit here because the
                  // default is OFF — the shared Waterfall also draws RTTY's and SSTV's band,
                  // where an over runs minutes and a black band reads as a dead display.
                  txBlanks
                />
              )}
              {shown('rfScope') && (
                <RfScopePane
                  closeProps={closeProps('rfScope')}
                  dialMhz={snap.radio.dialMhz}
                  keyed={snap.radio.transmitting || snap.radio.tuning}
                  theme={theme}
                  active={active}
                  privilegeMode={snap.radio.operatingMode}
                  ft={rfFt}
                />
              )}
            </section>
            <PaneSeam
              axis="y"
              varName="--cockpit-wf-h"
              strip={wfRef}
              storageKey="nexus.split.operate.waterfall"
              min={WATERFALL_SPLIT_MIN}
              max={420}
              // 25 % of the SHELL, as every cockpit's waterfall starts (2026-10-26: "width and height to
              // be consistent"). The strip stands in the body, under the cockpit's own rows, so the
              // default is measured against the shell; a stored height stays a share of the body.
              defaultPct={25}
              defaultOf={() => wfRef.current?.closest<HTMLElement>('main.operate-cockpit') ?? null}
              label={t('operate.waterfall.splitter.label')}
            />
          </>
        )}

        {/* THE merged operating strip (one row at lg/xl): state cap + sequencer +
            Call CQ / S&P + the TX cluster + now-sending + Tx5 free text, PLUS the
            controls absorbed from the deleted status row (period, Skip Tx1, next-Ns,
            HOUND badge, rotor) and the fixed-width TX telemetry cell. */}
        <SlotCountdown anchor={slotBase} active={active}>
          {(nextSlotSec) =>
            renderStrip({
              onLog,
              nextSlotSec,
              // Transmit meters (SWR / ALC / Po / COMP): the old PERMANENT body row is
              // gone (the operator's "eating up a whole line" complaint) — the same
              // pinned semantics (live while keyed, last readings dimmed between overs)
              // now render into the strip's fixed-width telemetry cell, so the FT TX
              // cycle still cannot bounce the layout. Still a ⊞ Panels entry. #446: the cell opens
              // the same live meters at full size in a dialog (TxMetersCell), a readout as the cell is.
              telemetry: shown('txmeters') ? (
                <TxMetersCell
                  radio={snap.radio}
                  pane={{ shown: shown('txMetersPane'), onToggle: () => layoutSetPanelState('txMetersPane', shown('txMetersPane') ? 'removed' : 'docked') }}
                />
              ) : undefined,
            })
          }
        </SlotCountdown>

        {/* data-cols collapses the grid to ONE column once the main cell or the whole
            side rail is gone — otherwise the survivor keeps its 2fr/1fr track and the
            removed panel's space is never actually reclaimed. */}
        <div
          className={`cockpit-lower ${layoutMode}`}
          data-cols={lowerCols}
          data-rail={railOnLeft ? 'left' : undefined}
          data-arranged={arranged ? '' : undefined}
          ref={lowerRef}
          style={layoutMode === 'classic' ? classicStyle(panels.layout) : rosterStyle(panels.layout)}
        >
          {arranged ? arrangedRegion : layoutMode === 'roster' ? (
            <>
              {/* Roster layout (GridTracker-style): the full sortable Call Roster is
                  the centerpiece; Band Activity + Rx Frequency move to a side rail. */}
              {shown('callRoster') && (
                <div className="cockpit-roster-main panel" ref={rosterMainRef}>
                  <OperateRoster
                    {...closeProps('callRoster')}
                    paneTitle={labels.callRoster}
                    grip="callRoster"
                    stations={snap.stations}
                    myGrid={snap.mygrid}
                    currentSlot={snap.radio.slot}
                    needByCall={needByCall}
                    needAlertsByCall={needAlertsByCall}
                    // Scope the need chips to what this cockpit can actually close, so a
                    // cross-band or cross-mode alert for the same callsign can't claim a
                    // need here (a CW "new mode" on a 30m FT8 roster).
                    band={snap.radio.band}
                    feedMode={tier}
                    selectedCall={selectedCall}
                    // The station the sequencer is working, straight off the QSO status. NOT
                    // `selectedCall` — App binds that to `activePeer`, which is the Tempo CHAT
                    // peer and is null throughout an FT8 session, so the roster had nothing to
                    // highlight and #16 was reported.
                    workingCall={snap.qso?.dxcall ?? snap.fieldDay?.dxcall ?? null}
                    myCall={snap.mycall}
                    onSelect={handleSelectStation}
                    onCall={onCall}
                    ignoredCalls={ignored}
                    onToggleIgnore={handleToggleIgnore}
                    // Open the reviewable Spot popup pre-filled with this station (posting to a public
                    // cluster deserves a glance before it goes out); the dialog seeds the dial + a mode
                    // comment itself.
                    onSpot={(call) => openSpot(call)}
                    sort={rosterSort}
                    onSort={setRosterSort}
                  />
                </div>
              )}
              {sideShown && (
                <aside className={railFloor ? 'cockpit-side op-rail-floor' : 'cockpit-side'} ref={rosterSideRef}>
                  {recallCard}
                  {statsFrame}
                  {shown('bandActivity') && (
                    <div className="cockpit-decodes-side panel" ref={decodesSideRef} style={railFeedStyle(shareStyle('bandActivity'))}>
                      {/* The FULL decode window (filters + sort), not the compact
                          strip — roster mode = decode window + roster on one page
                          (operator request); only Rx Frequency stays compact. */}
                      <OperateDecodes
                        {...closeProps('bandActivity')}
                        paneTitle={labels.bandActivity}
                        grip="bandActivity"
                        history={bandHistRef.current}
                        sort={bandSort}
                        onSort={setBandSort}
                        search={bandSearch}
                        onSearch={setBandSearch}
                        decodes={snap.recentDecodes}
                        late={snap.lateDecodes}
                        slot={snap.radio.slot}
                        rxOffsetHz={snap.radio.rxOffsetHz}
                        band={snap.radio.band}
                        tier={tier}
                        periodSecs={snap.link.periodSecs}
                        clockOffsetMs={snap.radio.clockOffsetMs}
                        harqRescues={snap.harqRescues}
                        onCall={onCall}
                        needAlertsByCall={needAlertsByCall}
                        needScopes={needScopes}
                        myGrid={snap.mygrid}
                        myCall={snap.mycall}
                        {...decodeClickProps}
                    partnerCall={partnerCall}
                        {...eraseProps('band')}
                        clearTick={(snap.clearTick ?? 0) + ownErased.band}
                        title={t('operate.decodes.title')}
                      />
                    </div>
                  )}
                  {shown('bandActivity') && shown('rxfreq') && (
                    <PaneSeam
                      above={decodesSideRef}
                      below={rxfreqRef}
                      varName="--pane-share"
                      onCommit={(av, bv) => panels.setShares({ bandActivity: av, rxfreq: bv })}
                      onReset={() => panels.setShares({ bandActivity: null, rxfreq: null })}
                      label={t('operate.seam.bandActivityRxFreq.label')}
                    />
                  )}
                  {shown('rxfreq') && (
                    <div className="cockpit-rxfreq panel" ref={rxfreqRef} style={railFeedStyle(shareStyle('rxfreq'))}>
                      <OperateDecodes
                        {...closeProps('rxfreq')}
                        paneTitle={labels.rxfreq}
                        grip="rxfreq"
                        history={rxHistRef.current}
                        decodes={snap.recentDecodes}
                        late={snap.lateDecodes}
                        slot={snap.radio.slot}
                        rxOffsetHz={snap.radio.rxOffsetHz}
                        band={snap.radio.band}
                        tier={tier}
                        periodSecs={snap.link.periodSecs}
                        clockOffsetMs={snap.radio.clockOffsetMs}
                        harqRescues={snap.harqRescues}
                        onCall={onCall}
                        needAlertsByCall={needAlertsByCall}
                        needScopes={needScopes}
                        myGrid={snap.mygrid}
                        {...decodeClickProps}
                    partnerCall={partnerCall}
                        {...eraseProps('rx')}
                        clearTick={(snap.rxFreqClearTick ?? 0) + ownErased.rx}
                        lockedFilter="rx"
                        // This pane is situational awareness, not a chase list: a station
                        // from an excluded country sitting on OUR frequency is exactly what
                        // we need to see, so the exclusion stops at Band Activity.
                        hideExcludedCountries={false}
                        compact
                        title={t('operate.decodes.rxFreq.title', {
                          hz: Math.round(snap.radio.rxOffsetHz),
                        })}
                      />
                    </div>
                  )}
                  {recentFrame}
                </aside>
              )}
            </>
          ) : (
            <>
              {/* Classic layout — DECODE-FIRST (2026-08 field feedback from an advanced
                  DX operator): a three-column grid whose first two columns are the
                  WSJT-X pair. Band Activity (col 1) beside the PROMOTED full-height
                  Rx-Frequency pane — the QSO stream with the operator's own TX lines
                  interleaved — with the compact Tx1–Tx6 machine docked beneath it
                  (col 2, WSJT-X's bottom-right geometry), and the Stations roster as
                  col 3. Click a call in either pane, watch the exchange line-by-line
                  in col 2, next TX visible right below. */}
              {shown('bandActivity') && (
                <div className="cockpit-decodes panel" ref={decodesRef}>
                  <OperateDecodes
                    {...closeProps('bandActivity')}
                    paneTitle={labels.bandActivity}
                    grip="bandActivity"
                    history={bandHistRef.current}
                    sort={bandSort}
                    onSort={setBandSort}
                    search={bandSearch}
                    onSearch={setBandSearch}
                    decodes={snap.recentDecodes}
                    late={snap.lateDecodes}
                    slot={snap.radio.slot}
                    rxOffsetHz={snap.radio.rxOffsetHz}
                    band={snap.radio.band}
                    tier={tier}
                    periodSecs={snap.link.periodSecs}
                    clockOffsetMs={snap.radio.clockOffsetMs}
                    harqRescues={snap.harqRescues}
                    onCall={onCall}
                    needAlertsByCall={needAlertsByCall}
                    needScopes={needScopes}
                    myGrid={snap.mygrid}
                    myCall={snap.mycall}
                    {...decodeClickProps}
                    partnerCall={partnerCall}
                    {...eraseProps('band')}
                    clearTick={(snap.clearTick ?? 0) + ownErased.band}
                  />
                </div>
              )}
              {/* The column always stands: the Tx1–Tx6 machine is a fixed part of it. */}
              {
                <div className="cockpit-qsocol" ref={qsocolRef}>
                  {shown('rxfreq') && (
                    <div className="cockpit-rxfreq panel">
                      {/* Identical decodeClickProps spread as Band Activity — click
                          parity is free and STAYS free because the props are shared,
                          never forked (guarded by OperateCockpit.structure.test). */}
                      <OperateDecodes
                        {...closeProps('rxfreq')}
                        paneTitle={labels.rxfreq}
                        grip="rxfreq"
                        history={rxHistRef.current}
                        decodes={snap.recentDecodes}
                        late={snap.lateDecodes}
                        slot={snap.radio.slot}
                        rxOffsetHz={snap.radio.rxOffsetHz}
                        band={snap.radio.band}
                        tier={tier}
                        periodSecs={snap.link.periodSecs}
                        clockOffsetMs={snap.radio.clockOffsetMs}
                        harqRescues={snap.harqRescues}
                        onCall={onCall}
                        needAlertsByCall={needAlertsByCall}
                        needScopes={needScopes}
                        myGrid={snap.mygrid}
                        {...decodeClickProps}
                    partnerCall={partnerCall}
                        {...eraseProps('rx')}
                        clearTick={(snap.rxFreqClearTick ?? 0) + ownErased.rx}
                        lockedFilter="rx"
                        // This pane is situational awareness, not a chase list: a station
                        // from an excluded country sitting on OUR frequency is exactly what
                        // we need to see, so the exclusion stops at Band Activity.
                        hideExcludedCountries={false}
                        compact
                        title={t('operate.decodes.rxFreq.title', {
                          hz: Math.round(snap.radio.rxOffsetHz),
                        })}
                      />
                    </div>
                  )}
                  {/* THE Rx FREQUENCY / Tx1–Tx6 DIVIDER (layout L5): it sizes the Tx machine BELOW it,
                      and paints nothing until moved, so the machine keeps its content height and
                      Rx Frequency takes the rest (`.tx-panel[data-sized]`, styles.css). Moved, it
                      gives Rx Frequency more room (the machine scrolls) or takes it back, never
                      making the machine taller than its rows. It sends and stops nothing. */}
                  {shown('rxfreq') && (
                    <PaneSeam
                      axis="y"
                      varName="--op-tx-h"
                      strip={txRef}
                      after
                      storageKey="nexus.split.operate.tx"
                      min={TX_SPLIT_MIN}
                      max={TX_SPLIT_MAX}
                      defaultPct={null}
                      label={t('operate.txmsgs.splitter.label')}
                    />
                  )}
                  {txPanel(txRef)}
                </div>
              }
              {sideShown && (
                <aside className={railFloor ? 'cockpit-side op-rail-floor' : 'cockpit-side'} ref={classicSideRef}>
                  {recallCard}
                  {statsFrame}
                  {shown('stations') && <div className="cockpit-roster panel" style={railFeedStyle()}>{roster}</div>}
                  {recentFrame}
                </aside>
              )}
            </>
          )}
          {columnSeams}
          {/* A drag in flight, drawn inside the region (panes/PaneDrag); nothing at all otherwise. */}
          <PaneDropLayer drag={paneDrag} host={lowerRef} />
        </div>
      </div>
      <SpotDialog
        open={spotOpen}
        onClose={() => setSpotOpen(false)}
        initialCall={spotSeedCall}
        freqMhz={snap.radio.dialMhz}
        defaultComment={String(snap.link.tier).toUpperCase()}
      />
    </main>
  )
}
