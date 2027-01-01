// FT'S PANES AS BOARD WIDGETS — each the pane the FT cockpit draws today, the SAME component, fed from
// the stores instead of the cockpit's props: its data from the FT family's slices (features/selfFed/ft),
// the station the widgets share from the selection bus (features/widgets/selectionBus), and the section's
// handlers from the FT frame it stands in (features/widgets/ft/ftFrame). Each is handed its instance and
// nothing else (features/widgets/cockpitWidgets), so it draws the same wherever a board puts it.
//
// WHAT IT GUARANTEES
//   · MOVED, NOT REWRITTEN. Every widget renders the cockpit's own pane with the props the cockpit's
//     arranged branch hands it, read from the stores; nothing about a pane's rows, filters or clicks is
//     re-implemented here. What the cockpit kept for a pane (a sort, a search, the decode windows'
//     rolling history) the widget keeps the same way: the histories per window (`ftHistory`), so a
//     widget that remounts keeps its rows, as the cockpit's did across a layout switch.
//   · NOTHING IS SHIMMED. Before App stages its slices a widget draws nothing, never a made-up station.
//   · ONLY THE FRAME CAN MAKE ONE SEND. A double-click works a station through the frame's `onCall`;
//     outside an FT frame that is inert (ftFrame). No widget here draws Stop TX, TX enable, Tune, a Tx
//     row or a send: those are the frame's strip and dock, and have no widget id.
//   · A SELECT GOES TO THE BUS. A roster or Stations row's single click selects the station on the
//     widgets' selection bus (the card and the stats follow it), never App's active peer; a decode's
//     single click goes to the frame, which fills the dock's DX call and selects the station there too (#735).
import { memo, useMemo, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from 'react'
import { t } from '../../../i18n'
import { useLocale } from '../../../i18n/useLocale'
import { quietlyEqual } from '../../../keepAliveProps'
import { engagedInQso } from '../../../alerts'
import { lookupCall } from '../../../callsign'
import { DecodeHistory, type DecodeSort } from '../../../decodeHistory'
import { WSPR_WATERFALL_WINDOW } from '../../../waterfall'
import { ftOverlay } from '../../../spectrum/overlays'
import { FT_PALETTE_SCOPE } from '../../../waterfallPalette'
import { surfaceGet, surfaceSet } from '../../windowScope'
import { useRadioFrameCall } from '../radio/radioFrame'
import { buildHighlightMap, OperateDecodes } from '../../../components/OperateDecodes'
import { DEFAULT_ROSTER_SORT, OperateRoster, type RosterSort } from '../../../components/OperateRoster'
import { StationList, type StationFilter } from '../../../components/StationList'
import { OperateRecall } from '../../../components/OperateRecall'
import { RecallIdle } from '../../../components/RecallPanel'
import { CallStatsFrame } from '../../../components/CallStatsPane'
import { RecentQsosFrame } from '../../../components/RecentQsosPane'
import { TxMetersPane } from '../../../components/TxMeters'
import { Waterfall, type WaterfallTag } from '../../../components/Waterfall'
import { FastGraph } from '../../../components/FastGraph'
import { RfScopePane } from '../../../components/RfScopePane'
import { useFtDecodes, useFtLog, useFtNeeds, useFtQso, useFtRadio, useFtRoster, useFtWaterfall, type FtLogFeed } from '../../selfFed/ft'
import { selectStation, useWidgetSelection } from '../selectionBus'
import type { CockpitWidgetProps } from '../cockpitWidgets'
import { useFtFrame, type FtFrameActions, type WaterfallHold } from './ftFrame'
import { useFrameInfo } from '../../boards/BoardFrame'
import { useBoardItemEmpty } from '../../boards/boardItemEmpty'
import { useCloseUp } from './cardCloseUp'
import { toolHomes, waterfallHasBar } from './toolHomes'
import { DecodeTools } from './RadioLine'
import { boardFormOf, formOf } from '../formOption'
import { DECODE_OPTIONS } from '../palette'
import { clampOptions, type BoardSettings } from '../../boards/boardSchema'
import { useFrameSheets } from '../../boards/frameSheets'
import { SheetButton, useSheetDomId, useSheetOwner } from '../../../components/FrameSheet'
import type { QsoStatus } from '../../../types'

// ── The decode windows' rolling histories, one pair per window ─────────────────────────────────────
let histories: { band: DecodeHistory; rx: DecodeHistory } | null = null

/** The rolling history of one decode window in this window: Band Activity's or Rx Frequency's. */
export function ftHistory(which: 'band' | 'rx'): DecodeHistory {
  histories ??= { band: new DecodeHistory(), rx: new DecodeHistory() }
  return histories[which]
}

;(globalThis as { __nexusTestResets?: Set<() => void> }).__nexusTestResets?.add(() => {
  histories = null
})

/** The re-dock bar's words: while something holds the popped-out waterfall's cell, what holds it and that the space
 *  comes back when it ends; nothing holding it, the plain words. */
function wfRedockLabel(held: WaterfallHold | null | undefined): string {
  switch (held) {
    case 'tx':
      return t('operate.waterfall.redock.held.tx')
    case 'rig':
      return t('operate.waterfall.redock.held.rig')
    case 'tune':
      return t('operate.waterfall.redock.held.tune')
    case 'busy':
      return t('operate.waterfall.redock.held.busy')
    default:
      return t('operate.waterfall.redock.label')
  }
}

// ── The frame's Erase (Alt+E, components/ftKeys `eraseWindows`, and each window's own) ─────────────────
// The cockpit empties a window here, whether or not its Erase is on screen: a short or one-line window folds it
// behind Filters, and a window taken off the board draws none. The history is wiped here, so a window that is not
// drawn is emptied too; a window on screen also wipes, re-pins and redraws through its Clear path (`clearTick`),
// which never tells the loggers again: the cockpit sends that Clear.
const keyErases = { band: 0, rx: 0 }
const keyEraseReaders = new Set<() => void>()
const readKeyErases = (l: () => void) => {
  keyEraseReaders.add(l)
  return () => {
    keyEraseReaders.delete(l)
  }
}

/** Erase one decode window for the frame's Erase: Band Activity's or Rx Frequency's. */
export function eraseFtWindow(which: 'band' | 'rx'): void {
  ftHistory(which).erase()
  keyErases[which]++
  for (const l of [...keyEraseReaders]) l()
}

/** How many times the frame's Erase has erased this window: added to the window's Clear count. */
function useKeyErases(which: 'band' | 'rx'): number {
  return useSyncExternalStore(readKeyErases, () => keyErases[which])
}

/** The station the QSO in progress is with, while it is engaged (the cockpit's own reading). */
function partnerOf(qso: QsoStatus | null | undefined, log: FtLogFeed | undefined): string | null {
  return engagedInQso({ state: log?.fieldDay?.state ?? qso?.state ?? null, dxcall: qso?.dxcall ?? null }) ? (qso?.dxcall ?? null) : null
}

/** What the decode windows share: the needs, the highlights, the frame's clicks. */
function useDecodeShared() {
  const d = useFtDecodes()
  const needs = useFtNeeds()
  const qso = useFtQso()
  const log = useFtLog()
  const frame = useFtFrame()
  const highlights = useMemo(() => buildHighlightMap(d?.highlights), [d?.highlights])
  const onTune = frame.onTune
  const shared = {
    onCall: frame.onCall,
    needAlertsByCall: needs?.needAlertsByCall,
    needScopes: needs?.needScopes,
    onSelectDecode: frame.onSelectDecode,
    onSetRx: onTune ? (hz: number) => onTune(hz, 'rx') : undefined,
    selectedCall: frame.dxCall || null,
    ignoredCalls: frame.ignoredCalls,
    onToggleIgnore: frame.onToggleIgnore,
    highlights,
    partnerCall: partnerOf(qso, log),
  }
  return { d, shared }
}

/** The text size and bold a board stores for a decode window, held to their declaration as `formOf` holds the form. */
function rowText(settings: BoardSettings | undefined): { textScale?: number; bold?: boolean } {
  const { textScale, bold } = clampOptions(settings ?? {}, DECODE_OPTIONS)
  return { textScale: textScale as number | undefined, bold: bold as boolean | undefined }
}

/** Band Activity: every decode of the band, newest period first or last as the operator sorts it. */
export function BandActivityWidget({ settings }: CockpitWidgetProps) {
  const { d, shared } = useDecodeShared()
  const frame = useFtFrame()
  const [sort, setSort] = useState<DecodeSort>('time')
  const [search, setSearch] = useState('')
  const keyErased = useKeyErases('band')
  if (!d) return null
  return (
    <OperateDecodes
      {...frame.paneClose?.('bandActivity')}
      paneTitle={t('operate.panel.bandActivity')}
      history={ftHistory('band')}
      sort={sort}
      onSort={setSort}
      search={search}
      onSearch={setSearch}
      decodes={d.decodes}
      slot={d.slot}
      rxOffsetHz={d.rxOffsetHz}
      band={d.band}
      tier={d.tier}
      periodSecs={d.periodSecs}
      clockOffsetMs={d.clockOffsetMs}
      harqRescues={d.harqRescues}
      myGrid={d.myGrid}
      myCall={d.myCall}
      {...shared}
      {...frame.eraseProps?.('band')}
      clearTick={d.clearTick + keyErased}
      oneLine={formOf('bandActivity', settings) === 'compact'}
      {...rowText(settings)}
    />
  )
}

/** Rx Frequency: the decodes on the RX offset, the QSO's own window. */
export function RxFrequencyWidget({ settings }: CockpitWidgetProps) {
  const { d, shared } = useDecodeShared()
  const frame = useFtFrame()
  const keyErased = useKeyErases('rx')
  if (!d) return null
  return (
    <OperateDecodes
      {...frame.paneClose?.('rxfreq')}
      paneTitle={t('operate.panel.rxfreq')}
      history={ftHistory('rx')}
      decodes={d.decodes}
      slot={d.slot}
      rxOffsetHz={d.rxOffsetHz}
      band={d.band}
      tier={d.tier}
      periodSecs={d.periodSecs}
      clockOffsetMs={d.clockOffsetMs}
      harqRescues={d.harqRescues}
      myGrid={d.myGrid}
      {...shared}
      {...frame.eraseProps?.('rx')}
      clearTick={d.rxFreqClearTick + keyErased}
      lockedFilter="rx"
      hideExcludedCountries={false}
      compact
      oneLine={formOf('rxfreq', settings) === 'compact'}
      {...rowText(settings)}
      title={t('operate.decodes.rxFreq.title', { hz: Math.round(d.rxOffsetHz) })}
    />
  )
}

// THE STATION LISTS ARE DRAWN FROM THEIR STORES, NOT BY THEIR HOST (#611). The board under them renders on every
// snapshot poll, equal or not, and each of these lists draws a row per station heard: a hundred and more on a busy band,
// so on a wide board they crowded out the waterfall. They read everything they show from the stores (the roster and
// the needs slices, the selection bus, the frame, the locale), so a host's render that hands them the same placement
// is skipped (keepAliveProps `quietlyEqual`), and a slice that changed in value still draws them. The decode windows
// are not memoised: a new decode list is what they ingest, every poll (OperateDecodes), and their rows are already memoised.
// Sitting out the cockpit's renders, a list must not hold a handler of the cockpit's from an older one: the frame's
// handlers already reach the cockpit's latest (ftFrame), and the pane's ✕ asks for the cockpit's close when pressed
// (`closeWhenPressed`), so it reads the board, the lock and the layout as they are then.

/** A pane's ✕ (the frame's `paneClose`), resolved when it is pressed rather than when the pane was last drawn. */
function closeWhenPressed(frame: FtFrameActions, widget: string): { onRemove?: () => void; hideNote?: string } | undefined {
  const drawn = frame.paneClose?.(widget)
  return drawn?.onRemove ? { ...drawn, onRemove: () => frame.paneClose?.(widget)?.onRemove?.() } : drawn
}

/** The Call Roster: every station heard, one row each, with what it would earn. */
export const CallRosterWidget = memo(function CallRosterWidget(_: CockpitWidgetProps) {
  useLocale()
  const r = useFtRoster()
  const needs = useFtNeeds()
  const log = useFtLog()
  const frame = useFtFrame()
  const { station } = useWidgetSelection()
  const [sort, setSort] = useState<RosterSort>(DEFAULT_ROSTER_SORT)
  if (!r || !needs) return null
  return (
    <OperateRoster
      {...closeWhenPressed(frame, 'callRoster')}
      paneTitle={t('operate.panel.callRoster')}
      stations={r.stations}
      myGrid={r.myGrid}
      currentSlot={r.slot}
      needByCall={needs.needByCall}
      needAlertsByCall={needs.needAlertsByCall}
      band={r.band}
      feedMode={r.tier}
      selectedCall={station}
      // In a contest the station being worked is the contest's (the cockpit reads the same two).
      workingCall={r.workingCall ?? log?.fieldDay?.dxcall ?? null}
      myCall={r.myCall}
      onSelect={(call) => {
        selectStation(call)
        frame.onSelectStation?.(call)
      }}
      onCall={frame.onCall}
      ignoredCalls={frame.ignoredCalls}
      onToggleIgnore={frame.onToggleIgnore}
      onSpot={frame.onSpot}
      sort={sort}
      onSort={setSort}
    />
  )
}, quietlyEqual)

const NO_UNREAD: Record<string, number> = {}
const NO_CONVERSATIONS: never[] = []
const nothing = () => {}

/** Stations: the compact heard list (Classic's rail). Tempo's conversations are not FT's and are not fed. Memoised as
 *  the Call Roster is (above). It stands in a box that measures its room: too low for its head and a station, the panel
 *  scrolls as one (cockpit-panes.css `.cockpit-stations-box`). */
export const StationsWidget = memo(function StationsWidget(_: CockpitWidgetProps) {
  useLocale()
  const r = useFtRoster()
  const needs = useFtNeeds()
  const frame = useFtFrame()
  const { station } = useWidgetSelection()
  const [filter, setFilter] = useState<StationFilter>('all')
  const [query, setQuery] = useState('')
  if (!r || !needs) return null
  return (
    <div className="cockpit-stations-box">
      <StationList
        {...closeWhenPressed(frame, 'stations')}
        paneTitle={t('operate.panel.stations')}
        stations={r.stations}
        myGrid={r.myGrid}
        currentSlot={r.slot}
        activePeer={station}
        unreadByPeer={NO_UNREAD}
        needByCall={needs.needByCall}
        needAlertsByCall={needs.needAlertsByCall}
        band={r.band}
        feedMode={r.tier}
        onSelect={(call) => {
          selectStation(call)
          frame.onSelectStation?.(call)
        }}
        onCall={frame.onCall}
        conversations={NO_CONVERSATIONS}
        onArchive={nothing}
        bandActive={false}
        bandUnread={0}
        onSelectBand={nothing}
        dropAfterCycles={3}
        filter={filter}
        onFilter={setFilter}
        query={query}
        onQuery={setQuery}
      />
    </div>
  )
}, quietlyEqual)

/** The station the card and the stats are about: on a Phone or CW board the call in the frame's log form (#598);
 *  else the one selected on the bus, else the one worked (a contest's own: a contest has no `qso`). */
function useCardCall(): string | null {
  const { station } = useWidgetSelection()
  const qso = useFtQso()
  const contest = useFtLog()?.fieldDay
  const logged = useRadioFrameCall()
  return logged || station || qso?.dxcall || contest?.dxcall || null
}

/** The callsign card's key where a board draws it as ONE LINE (FT's board over the roster at md, ftBoards
 *  `withExtras`): the card reads its instance, so the board, not the width alone, says which form it is. */
export const CARD_LINE_KEY = 'recallLine'

/** The callsign card. IT KEEPS ITS PLACE: one height on a board, whoever it is about and with nobody picked
 *  (`cockpit-recall-hold`, cockpit-panes.css; the line its own), on FT the one the operator set by its handle, so no
 *  list moves when it fills or empties. It comes and goes with no click (a CQ takes a caller, a contact ends), and
 *  while it took room only when filled, a double-click begun just after worked the station that had slid under the
 *  pointer (the cardplace probe). It gives the room back by its ✕, and with nobody picked where the operator switched
 *  that on (`closeUp`), only ever at a moment when no row moves under the mouse (./cardCloseUp). */
export function CallsignCardWidget({ instance, settings }: CockpitWidgetProps) {
  const r = useFtRoster()
  const radio = useFtRadio()
  const log = useFtLog()
  const frame = useFtFrame()
  const typed = useRadioFrameCall() !== undefined
  const call = useCardCall()
  // One line where the board puts it as one (over the roster at the 1366-class width, ftBoards `CARD_LINE_KEY`), its
  // whole self behind its ⤢; everywhere else it is whole.
  const line = instance.endsWith(`.${CARD_LINE_KEY}`)
  // On FT the card stands in a box that says how tall it is: the share its board keeps of the usual height
  // (cockpit-panes.css `.cockpit-recall-box`), which is enough for the last contact's date under the name.
  const sized = instance.startsWith('ft.') && !line
  const boxed = (card: ReactNode) =>
    sized ? (
      <div className="cockpit-recall-box" style={{ '--card-share': typeof settings?.height === 'number' ? settings.height : 1 } as CSSProperties}>
        {card}
      </div>
    ) : (
      card
    )
  // Nobody: no call, or one the card draws nothing for (an unresolved hash, a call half typed).
  const nobody = !r || !radio || !log || !call || lookupCall(call).length < 3
  useBoardItemEmpty(useCloseUp(instance.startsWith('ft.') && settings?.closeUp === true, nobody))
  if (nobody)
    return boxed(<RecallIdle line={line} hint={typed ? t('recall.idle.typed') : t('recall.idle.picked')} paneTitle={t('operate.panel.recall')} {...frame.paneClose?.('recall')} />)
  const snap = {
    stations: r.stations,
    radio,
    mygrid: r.myGrid,
    fieldDay: log.fieldDay,
    logTick: log.logTick,
    b4MatchMode: log.b4MatchMode,
    newModeByClass: log.newModeByClass,
    hunt: log.hunt,
    activation: log.activation,
  }
  return boxed(
    <OperateRecall
      snap={snap}
      call={call}
      mode={r.tier}
      fdActive={log.fdActive}
      onOpenLog={frame.onOpenLogbook}
      onShowCall={selectStation}
      kept
      board
      line={line}
      lastFirst={sized}
      {...frame.paneClose?.('recall')}
      paneTitle={t('operate.panel.recall')}
    />,
  )
}

const NO_CLOSE = {}

/** What the log holds for the card's station on this band and mode. */
export function CallStatsWidget(_: CockpitWidgetProps) {
  const frame = useFtFrame()
  const r = useFtRoster()
  const log = useFtLog()
  const call = useCardCall()
  if (!r || !log) return null
  return <CallStatsFrame close={frame.paneClose?.('stats') ?? NO_CLOSE} call={call && lookupCall(call)} band={r.band} mode={r.tier} logTick={log.logTick} newModeByClass={log.newModeByClass} empty={t('callStats.emptyPicked')} />
}

/** The last few contacts in the log. */
export function RecentContactsWidget(_: CockpitWidgetProps) {
  const log = useFtLog()
  const frame = useFtFrame()
  if (!log) return null
  return <RecentQsosFrame close={frame.paneClose?.('recent') ?? NO_CLOSE} logTick={log.logTick} active={frame.active ?? true} onOpen={frame.onOpenLogbook} />
}

/** The large TX meters (bars). It fills its widget frame (weight 1): the board item carries the pane's share of its
 *  stack, and a pane frame under 1 inside it would leave the rest of the item's room empty under the pane. */
export function TxMetersWidget(_: CockpitWidgetProps) {
  const radio = useFtRadio()
  const frame = useFtFrame()
  if (!radio) return null
  return <TxMetersPane radio={radio} weight={1} lowFloor="--txmeters-pane-floor-ft" close={frame.paneClose?.('txMetersPane')} digital />
}

/** Whether the waterfall labels its signals with their calls, per window (the cockpit's own key). */
const WF_CALLS_KEY = 'nexus.operate.waterfallCalls'
/** …and the compact waterfall's own answer, kept apart (a hyphen, never a dot: the dot is the window scope's separator): there the labels are OFF until the operator turns them on
 *  (about forty controls fewer on a small picture), and its choice never changes the full waterfall's. */
const WF_CALLS_COMPACT_KEY = 'nexus.operate.waterfallCalls-compact'
/** The face of the compact waterfall's tools button: a gear, named by its label. */
const TOOLS_FACE = '⚙'
/** How many lanes the call labels stack in (the cockpit's). */
const WF_CALL_LANES = 3

/** The waterfall (MSK144's Fast Graph in its place, as in the cockpit). */
export function WaterfallWidget({ settings }: CockpitWidgetProps) {
  const radio = useFtRadio()
  const d = useFtDecodes()
  const wf = useFtWaterfall()
  const frame = useFtFrame()
  // COMPACT (the placement's form): the picture only, its title bar behind ⚙ (components/Waterfall `tools`).
  const compact = formOf('waterfall', settings) === 'compact'
  const [calls, setCalls] = useState(() => (compact ? surfaceGet(WF_CALLS_COMPACT_KEY) === '1' : surfaceGet(WF_CALLS_KEY) !== '0'))
  const sheets = useFrameSheets()
  const toolsId = useSheetDomId()
  useSheetOwner('scope')
  // The radio line's decode tools stand in this title bar where the line has no room for them (toolHomes);
  // a board with no radio line has none to give. A compact line always hands them here (its own row has none).
  const info = useFrameInfo()
  const lineCompact = boardFormOf(info, 'radioLine') === 'compact'
  const decodeHere = info.widgets.has('radioLine') && toolHomes(info.tier, info.widgets, false, lineCompact, waterfallHasBar(wf?.tier, frame.waterfall?.state)).decode === 'waterfall'
  const overlay = useMemo(
    () => (radio && d ? ftOverlay(d.decodes ?? [], radio.rxOffsetHz, radio.txOffsetHz, radio.sideband, d.earlierDecodes) : null),
    [d, radio],
  )
  const dx = (frame.dxCall ?? '').trim().toUpperCase()
  const tags = useMemo((): WaterfallTag[] => {
    if (!calls || !overlay) return []
    const order = [...overlay.decodes].sort(
      (a, b) => Number(b.call.toUpperCase() === dx) - Number(a.call.toUpperCase() === dx) || Number(b.me) - Number(a.me) || b.snr - a.snr,
    )
    return order.map((x, rank) => ({
      key: `${x.call}@${x.hz}`,
      hz: x.hz,
      label: x.call,
      title: t('waterfall.tag.title', { call: x.call, snr: x.snr, hz: Math.round(x.hz) }),
      opacity: 1,
      dim: false,
      selected: x.call.toUpperCase() === dx,
      rank,
    }))
  }, [calls, overlay, dx])
  if (!radio || !d || !wf) return null
  const tune = frame.onTune
  // Out in its own window: the re-dock bar in its place (the same height: the head's row is the board's). Taken
  // off the screen: nothing. Held on the board (TX On, or on the air), the bar says what holds it and that the space
  // comes back when that ends.
  const own = frame.waterfall
  if (own?.state === 'removed') return null
  if (own?.state === 'popped')
    return (
      <button type="button" className="wf-redock" onClick={own.onRedock} title={t('operate.waterfall.redock.title')}>
        {wfRedockLabel(own.held)}
      </button>
    )
  if (wf.tier === 'MSK144') return <FastGraph periodS={d.periodSecs || 15} decodes={d.decodes?.filter((x) => x.tier === 'MSK144')} theme={wf.theme} rxHz={radio?.rxOffsetHz} ftolHz={radio?.msk144FtolHz} />
  return (
    <Waterfall
      {...frame.paneClose?.('waterfall')}
      paneTitle={t('operate.panel.waterfall')}
      onPopOut={own?.onPopOut}
      fixedWindow={wf.tier === 'WSPR' ? WSPR_WATERFALL_WINDOW : undefined}
      transmitting={radio.transmitting || radio.tuning}
      passbandHz={radio.filterWidthHz ?? null}
      passbandMode={radio.rigMode || radio.sideband}
      rxOffsetHz={radio.rxOffsetHz}
      txOffsetHz={radio.txOffsetHz}
      theme={wf.theme}
      onTune={tune ? (hz, target) => tune(hz, target) : undefined}
      active={frame.active ?? true}
      paletteScope={FT_PALETTE_SCOPE}
      markerWidthHz={wf.markerWidthHz}
      tags={tags}
      tagLanes={WF_CALL_LANES}
      onTag={tune ? (hz) => tune(Math.round(hz), 'rx') : undefined}
      headerExtra={
        <>
        {decodeHere && <DecodeTools />}
        <button
          type="button"
          className={`wf-popout wf-calls${calls ? ' on' : ''}`}
          aria-pressed={calls}
          onClick={() => {
            const next = !calls
            if (compact) surfaceSet(WF_CALLS_COMPACT_KEY, next ? '1' : '0')
            else surfaceSet(WF_CALLS_KEY, next ? '1' : '0')
            setCalls(next)
          }}
          title={t('waterfall.tags.toggle.title')}
        >
          {t('waterfall.tags.toggle.label')}
        </button>
        </>
      }
      txHolds
      tools={
        compact
          ? {
              open: sheets.open === 'scope',
              id: toolsId,
              label: t('simple.tools.aria'),
              button: (
                <SheetButton sheet="scope" controls={toolsId} className="panel-tools-btn" aria-label={t('simple.tools.aria')} title={t('simple.tools.title')}>
                  {TOOLS_FACE}
                </SheetButton>
              ),
            }
          : undefined
      }
    />
  )
}

/** The RF scope: the rig's panadapter with FT's signals over it. Display only. */
export function RfScopeWidget(_: CockpitWidgetProps) {
  const radio = useFtRadio()
  const d = useFtDecodes()
  const wf = useFtWaterfall()
  const frame = useFtFrame()
  const overlay = useMemo(() => (radio && d ? ftOverlay(d.decodes ?? [], radio.rxOffsetHz, radio.txOffsetHz, radio.sideband, d.earlierDecodes) : null), [d, radio])
  if (!radio || !wf) return null
  return (
    <RfScopePane
      closeProps={frame.paneClose?.('rfScope') ?? NO_CLOSE}
      dialMhz={radio.dialMhz}
      keyed={radio.transmitting || radio.tuning}
      theme={wf.theme}
      active={frame.active ?? true}
      privilegeMode={radio.operatingMode}
      ft={overlay}
    />
  )
}
