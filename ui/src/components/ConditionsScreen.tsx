// ⚠️ THIS FILE IS ON THE MIGRATED LIST (i18n/hardcoded-strings.test.ts): every word is the catalogue's.
//
// THE CONDITIONS SCREEN ON BOARDS — the main window's Conditions: a board bar ("I'm here to": the boards, then
// ⊞ Panels and Pop out) over one free board (features/boards/BoardFrame) whose cells hold the map and the
// Conditions boxes. The dashboard window and the TV page keep their own layout picker (ConnectView).
//
// WHAT IT GUARANTEES
//   · A BOARD IS A GOAL AND A LAYOUT AT ONCE. Picking one sets where the boxes stand AND which map record is
//     shown (its view, layers and colouring, kept per board as an intent's always were): the two pickers this
//     replaces (the goal chips and the Layout menu) are one (features/conditions/conditionsBoards).
//   · NOTHING ON IT TRANSMITS. It is a free frame: no transmit strip, no dock, and no widget that starts a
//     transmission may stand in it (features/boards/frames). A box's ▶ Work and HUNT, and a double-click on the
//     map, move the rig and open a cockpit; they key nothing. Esc reaches App's stop as it always did.
//   · EVERY BOX KEEPS ITS HEAD (components/connect/PaneFrame): its picker, Options ⋯ (Add a tab, Remove, the
//     text size, its manual page), its ✕, and its tabs. Every Conditions box is offered on every board.
//   · A FACTORY BOARD IS NEVER WRITTEN: what the operator changes sits beside it, per window, and ⊞ Panels ▸
//     Reset layout gives the factory board back. One Undo takes back the last change.
//   · THE MAP LEADS ITS CELL at every width class under one key, so a width-class switch never remounts it.
//   · FIRST OPEN MIGRATES (features/conditions/conditionsMigrate): the window's old arrangement becomes "Your
//     layout", or the factory board for its goal where it was on the default; the old records stay as they were.
//   · EACH STOCK BOARD SAYS WHAT IT IS FOR: its question and the answer in a sentence, on one line under the bar
//     (connect/BoardAnswerLine). The operator's own board asks none, and the side stage's column has no line.
//   · ON THE SIDE STAGE (`stage`, components/DashRail) it is the same boards with a record of their own: the stage
//     first opens on a copy of the screen's record and keeps its own from its first change, so a board picked
//     beside a cockpit never moves the Conditions screen. There it is not the window's goal (it writes no intent)
//     and does not answer Best times (the screen does), and its frame is a plain box inside the stage's landmark.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { NeedAlert, NeedTag, PropagationSnapshot, Station, AmpStatus, FieldDayStatus } from '../types'
import type { ActivationBoard } from './ActivationPane'
import type { Theme } from '../useTheme'
import type { MapIntent } from './MapView'
import type { DayScrub } from './prop/PathDayStrip'
import type { BoardItemContext } from '../features/boards/BoardCanvas'
import type { Board } from '../features/boards/boardSchema'
import type { BoardLayout } from '../features/boards/boardGrid'
import type { NeededBoard, OtaBoard, SpotsFeed } from './connect/paneContext'
import { devXrayOverride, effectiveXray } from '../flareAlert'
import { flareNoaaOf } from '../flareNow'
import { snapXray } from '../propViz'
import { heardMeSince } from '../features/getout'
import { claimAsk, subscribeAsk } from '../features/bestTimesAsk'
import { surfaceSet } from '../features/windowScope'
import { keepSatFavOnly } from '../features/satChase'
import type { PaneId } from '../features/connectConfig'
import { BoardFrame } from '../features/boards/BoardFrame'
import { WIDGET_CATALOG } from '../features/widgets/registry'
import { Menu } from './ui/Menu'
import { PanelsMenu } from './PanelsMenu'
import { PaneFrame } from './connect/PaneFrame'
import { ConditionsMap } from './connect/ConditionsMap'
import { BoardAnswerLine } from './connect/BoardAnswerLine'
import { paneById } from './connect/panes'
import { resolveSelection, usePaneContext } from './connect/usePaneContext'
import {
  boardBeamZoom,
  boardDefaultMap,
  CONDITIONS_BOARD_IDS,
  conditionsFactoryBoard,
  GALLERY_BOARD_IDS,
  MAP_WIDGET,
  stockIdOf,
  stockIntent,
  stockTitle,
} from '../features/conditions/conditionsBoards'
import {
  addablePanes,
  addPaneTab,
  assignPane,
  boardsOf,
  boxesOf,
  boxKeys,
  boxPanes,
  hasRecord,
  loadRecord,
  ownFigureTabs,
  removePaneTab,
  saveRecord,
  STAGE_RECORD_KEY,
  withActive,
  withEdits,
  type BoardEdits,
  type BoxState,
  type ConditionsBoardsRecord,
} from '../features/conditions/conditionsBoardState'
import { migrate, MINE_ID, readOldConditions } from '../features/conditions/conditionsMigrate'
import { pinsOf } from '../features/conditions/mapLayers'
import { useOsnFiguresInUse } from '../features/osnFigures'
import { t } from '../i18n'
import { CONDITIONS_PLACE, STAGE_PLACE } from '../features/boards/boardStore'
import { FREE_HOME_ID } from '../features/boards/homes'
import { showBoard, useOwnBoardAt } from '../features/widgets/boardHost'
import { usePlaceLockOf } from '../features/widgets/boardLocks'
import { renderBoardWidget } from '../features/widgets/renderBoardWidget'
import { BoardControl, type FactoryChoice } from './BoardControl'
import { refuseLocked } from './boardActions'
import { BoardEditBar } from './BoardEditBar'
import { clearBoardEditHost, mountBoardEditBar, setBoardEditHost, useBoardEditSession, type BoardEditHost } from './boardEditSession'
import { useLocale } from '../i18n/useLocale'
import { useBarFit } from '../shell/useBarFit'
import './connect/conditions.css'

/** WHAT LEAVES THE TOP BAR WHEN ITS LINE IS FULL, in order (shell/useBarFit: the lowest level that fits, found
 *  before paint): 1 the two leads ("I'm here to", "Map"), which are words and not controls; 2 the pinned
 *  layer chips (each is a row of the Layers menu beside them); 3 the map style (it is the first row of the map's own Layers panel); 4 the
 *  spacing is tightened. Past that the bar wraps: it is never cut. Nothing is removed from the screen at any
 *  level: every view, style and layer stays one click away. */
export const BAR_FIT = { noLeads: 1, noPins: 2, noStyle: 3, tight: 4 } as const

/** What a place remembers while it shows one of this screen's stock boards: a factory-form id that is no board, so the
 *  library's boards are not drawn (features/widgets/boardHost `useOwnBoardAt`). */
const STOCK_PLACE_ID = 'factory:conditions-screen'
/** This screen's stock boards are its own buttons: the board control lists none. */
const NO_FACTORY: readonly FactoryChoice[] = []

const INTENTS: readonly MapIntent[] = ['dx', 'pota', 'casual', 'vhf', 'contest', 'sats', 'prop']

/** The map record a board keeps: a stock board's own; the personal board's, carried from the goal it had. */
export function boardIntent(board: Board): MapIntent {
  const stock = stockIdOf(board.id)
  if (stock) return stockIntent(stock)
  const v = board.settings?.map?.intent
  return typeof v === 'string' && (INTENTS as readonly string[]).includes(v) ? (v as MapIntent) : 'dx'
}

/** A board with the boxes the operator closed taken out: an emptied cell's area goes to the cell above it in
 *  the same columns, else to its neighbour in the same rows, so a closed box leaves no hole. */
export function withoutKeys(board: Board, hidden: readonly string[]): Board {
  if (hidden.length === 0) return board
  const gone = new Set(hidden)
  const layouts: Board['layouts'] = {}
  for (const [tier, l] of Object.entries(board.layouts) as [keyof Board['layouts'], BoardLayout][]) {
    let cells = l.cells.map((c) => ({ ...c, items: c.items.filter((i) => !gone.has(i.key)) }))
    for (const empty of cells.filter((c) => c.items.length === 0)) {
      const above = cells.find((c) => c.items.length > 0 && c.x === empty.x && c.w === empty.w && c.y + c.h === empty.y)
      const below = cells.find((c) => c.items.length > 0 && c.x === empty.x && c.w === empty.w && empty.y + empty.h === c.y)
      const left = cells.find((c) => c.items.length > 0 && c.y === empty.y && c.h === empty.h && c.x + c.w === empty.x)
      const right = cells.find((c) => c.items.length > 0 && c.y === empty.y && c.h === empty.h && empty.x + empty.w === c.x)
      if (above) above.h += empty.h
      else if (below) {
        below.y = empty.y
        below.h += empty.h
      } else if (left) left.w += empty.w
      else if (right) {
        right.x = empty.x
        right.w += empty.w
      }
    }
    cells = cells.filter((c) => c.items.length > 0)
    if (cells.length > 0) layouts[tier] = { ...l, cells }
  }
  return { ...board, layouts: Object.keys(layouts).length ? layouts : { md: { cols: 1, cells: [] } } }
}

interface Props {
  myGrid: string
  /** The operator's callsign, for the tag that marks their station on the map. */
  myCall: string
  stationPowerW?: number | null
  antGainDbi?: number
  theme: Theme
  stations: Station[]
  prop: PropagationSnapshot | null
  selectedCall: string | null
  onSelectCall: (call: string | null) => void
  needByCall: Map<string, NeedTag>
  onWorkSpot?: (t: { call: string; band: string; mode: string | null; freqMhz: number | null }) => void
  needAlerts?: NeedAlert[]
  onPoint?: (call: string) => void
  onSelectSat?: (name: string) => void
  amp?: AmpStatus | null
  radioOnAir?: boolean
  fieldDay?: FieldDayStatus | null
  activation?: ActivationBoard
  onPopOut?: () => void
  rigBand?: string | null
  spotsFeed?: SpotsFeed
  otaBoard?: OtaBoard
  neededBoard?: NeededBoard
  /** Drawn on the side stage (see the header). */
  stage?: boolean
}

/** This window's board record: migrated from its old Conditions records the first time it is read. The side
 *  stage's: its own, else a copy of the screen's (nothing written until the stage's first change). */
function firstRecord(stage: boolean): ConditionsBoardsRecord {
  if (stage) return hasRecord(STAGE_RECORD_KEY) ? loadRecord(STAGE_RECORD_KEY) : loadRecord()
  if (hasRecord()) return loadRecord()
  const rec = migrate(readOldConditions())
  saveRecord(rec)
  return rec
}

export function ConditionsScreen(props: Props) {
  const { myGrid, theme, stations, prop, selectedCall, onSelectCall, needByCall, onWorkSpot, onSelectSat } = props
  const stage = props.stage === true
  const recordKey = stage ? STAGE_RECORD_KEY : undefined
  const [rec, setRec] = useState<ConditionsBoardsRecord>(() => firstRecord(stage))
  // ONE UNDO: the record before the last change (any change of a box or a board's arrangement).
  const [before, setBefore] = useState<ConditionsBoardsRecord | null>(null)
  const commit = useCallback(
    (next: ConditionsBoardsRecord, undoable = true) => {
      setBefore(undoable ? rec : null)
      setRec(next)
      saveRecord(next, recordKey)
    },
    [rec, recordKey],
  )
  const { boards, active } = boardsOf(rec, useOsnFiguresInUse())
  const intent = boardIntent(active)
  // The board's goal is what every box outside Conditions reads as this window's goal (WidgetView, the rail).
  useEffect(() => {
    if (!stage) surfaceSet('nexus.connect.intent', intent)
  }, [stage, intent])
  useEffect(keepSatFavOnly, [])
  const edits: BoardEdits = rec.edits[active.id] ?? { boxes: {}, hidden: [] }
  const boxes = useMemo(() => boxesOf(active, rec.edits[active.id]), [active, rec.edits])
  const keys = boxKeys(active)
  const shownBoard = useMemo(() => withoutKeys(active, edits.hidden), [active, edits.hidden])
  const setBoxes = (next: Record<string, BoxState>, hidden = edits.hidden) => commit(withEdits(rec, active.id, { boxes: next, hidden: ownFigureTabs(boxes, next, hidden) }))
  // THE OPERATOR'S OWN FREE BOARDS (the board library's free home, shared by every window) are listed after this
  // screen's stock boards, and one is drawn here only where it was picked for this place. Picking a stock board says
  // so to the place too, with an id that is no board of the library.
  const place = stage ? STAGE_PLACE : CONDITIONS_PLACE
  const own = useOwnBoardAt(place)
  const lock = usePlaceLockOf(place)
  const editing = useBoardEditSession()?.place === place
  // This screen has a bar the edit bar can stand in: a board can be edited here.
  useEffect(() => mountBoardEditBar(), [])
  // THE SCREEN ITSELF IS EDIT MODE'S HOST FOR ITS PLACE while one of the operator's own boards is shown: the board
  // control stands in the bar the edit bar replaces, so it cannot be what keeps edit mode alive. (Set after the
  // control's own, on every render; taken away when the screen goes or shows a stock board again.)
  const hostRef = useRef<BoardEditHost | null>(null)
  useEffect(() => {
    if (!own) return
    const host: BoardEditHost = { place, home: FREE_HOME_ID, current: own, from: own.name }
    hostRef.current = host
    setBoardEditHost(host)
  })
  const ownId = own?.id ?? null
  useEffect(
    () => () => {
      if (hostRef.current) clearBoardEditHost(place, hostRef.current)
      hostRef.current = null
    },
    [place, ownId == null],
  )
  const pickBoard = (id: string) => {
    // Leaving one of the operator's own boards is a switch of boards like any other: not on the air.
    if (own && lock) return refuseLocked(lock)
    if (own) showBoard(place, STOCK_PLACE_ID)
    if (id !== active.id) commit(withActive(rec, id), false)
  }

  // A call handed to Best times (a card's See full day): the box comes on screen, shown where it is, or
  // added as a tab of the board's first box.
  useEffect(() => {
    if (stage) return
    const bring = () => {
      if (!claimAsk()) return
      const at = Object.keys(boxes).find((k) => boxPanes(boxes[k]).includes('bestTimes'))
      if (at) {
        if (boxes[at].shown !== 'bestTimes') setBoxes({ ...boxes, [at]: { ...boxes[at], shown: 'bestTimes' } }, edits.hidden.filter((k) => k !== at))
      } else if (keys[0]) {
        const next = addPaneTab(boxes, keys[0], 'bestTimes')
        if (next) setBoxes(next)
      }
    }
    bring()
    return subscribeAsk(bring)
  })

  // WHAT THE BOXES READ (connect/usePaneContext), exactly as ConnectView builds it.
  const [focusBand, setFocusBand] = useState<string | null>(null)
  const toggleFocusBand = (band: string) => setFocusBand((f) => (f === band ? null : band))
  const selection = useMemo(() => resolveSelection(selectedCall, stations, prop), [selectedCall, stations, prop])
  const [dayScrub, setDayScrub] = useState<DayScrub | null>(null)
  useEffect(() => setDayScrub(null), [selectedCall])
  const { ctx, xrayNow, xrayLane } = usePaneContext({
    myGrid,
    stationPowerW: props.stationPowerW,
    antGainDbi: props.antGainDbi,
    theme,
    intent,
    sixUpOnly: intent === 'vhf',
    prop,
    needByCall,
    needAlerts: props.needAlerts,
    amp: props.amp,
    radioOnAir: props.radioOnAir,
    rigBand: props.rigBand ?? null,
    selectedCall,
    selection,
    onSelectCall,
    onWorkSpot,
    onPoint: props.onPoint,
    focusBand,
    toggleFocusBand,
    spotsFeed: props.spotsFeed,
    otaBoard: props.otaBoard,
    neededBoard: props.neededBoard,
    fieldDay: props.fieldDay,
    activation: props.activation,
    dayScrub,
    onDayScrub: setDayScrub,
  })
  const mapProp = useMemo(() => heardMeSince(prop, ctx.getoutSince ?? null), [prop, ctx.getoutSince])
  const xrayLong = effectiveXray(xrayNow, snapXray(prop?.spaceWx, Date.now()))
  const flareNoaa = useMemo(() => flareNoaaOf(xrayLane, devXrayOverride() != null), [xrayLane])
  // FULL-SCREEN MAP: the board bar goes with the rest of the frame; the map owns the state (MapView).
  const [mapFull, setMapFull] = useState(false)
  const [map3d, setMap3d] = useState(false)
  const full = mapFull && !map3d
  // THE ONE TOP BAR: the boards, then the map's own controls, drawn by the map into this slot.
  const barRef = useRef<HTMLDivElement>(null)
  const [mapSlot, setMapSlot] = useState<HTMLDivElement | null>(null)
  const fit = useBarFit(barRef, `${useLocale()}|${rec.active}`, BAR_FIT.tight)
  // In full screen the board is the map alone, in its own cell under its own key, so it is not remounted.
  const drawn = useMemo<Board>(() => {
    if (!full) return shownBoard
    const items = [{ key: 'map', widget: MAP_WIDGET }]
    return { ...shownBoard, layouts: { md: { cols: 1, cells: [{ x: 0, y: 0, w: 1, h: 1, items }] } } }
  }, [full, shownBoard])

  const renderWidget = ({ item }: BoardItemContext) => {
    if (item.widget === MAP_WIDGET) {
      return (
        <div className="conditions-cell">
          <div className="connect-map">
            <ConditionsMap
              intent={intent}
              defaultMap={boardDefaultMap(intent)}
              homeZoom={boardBeamZoom(stockIdOf(active.id))}
              myGrid={myGrid}
              myCall={props.myCall}
              theme={theme}
              stations={stations}
              prop={mapProp}
              selectedCall={selectedCall}
              onSelectCall={onSelectCall}
              needByCall={needByCall}
              onWorkSpot={onWorkSpot}
              onSelectSat={onSelectSat}
              focusBand={focusBand}
              onFocusBand={toggleFocusBand}
              outlook={selectedCall ? ctx.pathPred : ctx.bandOutlook}
              muf={ctx.muf}
              xrayLong={xrayLong}
              flareNoaa={flareNoaa}
              dayScrub={dayScrub}
              onDayScrub={setDayScrub}
              onFullChange={setMapFull}
              onMap3d={setMap3d}
              pins={pinsOf(active.settings?.map?.pins)}
              barSlot={full ? undefined : mapSlot}
            />
          </div>
        </div>
      )
    }
    const key = item.key
    const box = boxes[key]
    if (!box) return null
    return (
      <div className="conditions-cell">
        <PaneFrame<string>
          slotId={key}
          slotName={paneById(box.shown)?.title}
          paneId={box.shown}
          ctx={ctx}
          onAssign={(k, p) => setBoxes(assignPane(boxes, k, p))}
          onHide={() => setBoxes(boxes, [...edits.hidden, key])}
          textScale={box.scale ?? 1}
          onTextScale={(f) => setBoxes({ ...boxes, [key]: { ...box, scale: f === 1 ? undefined : f } })}
          tabs={boxPanes(box)}
          onShowTab={(p) => {
            // Showing a tab is not an arrangement change: it leaves the one Undo alone.
            if (p !== box.shown) commit(withEdits(rec, active.id, { boxes: { ...boxes, [key]: { ...box, shown: p } }, hidden: edits.hidden }), false)
          }}
          addable={addablePanes(boxes, key)}
          onAddTab={(p) => {
            const next = addPaneTab(boxes, key, p)
            if (next) setBoxes(next)
          }}
          onRemoveTab={() => {
            const next = removePaneTab(boxes, key)
            if (next) setBoxes(next)
          }}
        />
      </div>
    )
  }

  const stock = (id: (typeof CONDITIONS_BOARD_IDS)[number] | (typeof GALLERY_BOARD_IDS)[number]) => conditionsFactoryBoard(id).id
  const boardButton = (b: Board, label: string, title: string) => (
    <button
      key={b.id}
      type="button"
      className={`conditions-board${!own && active.id === b.id ? ' active' : ''}`}
      aria-pressed={!own && active.id === b.id}
      title={title}
      onClick={() => pickBoard(b.id)}
    >
      {label}
    </button>
  )
  const mine = boards.find((b) => b.id === MINE_ID)
  const galleryActive = !own && GALLERY_BOARD_IDS.some((g) => stock(g) === active.id)
  const activeStock = own ? null : stockIdOf(active.id)
  const panelItems = keys.map((k) => ({
    id: k,
    label: paneById(boxes[k]?.shown ?? ('clock' as PaneId))?.title ?? k,
    state: edits.hidden.includes(k) ? ('removed' as const) : ('docked' as const),
  }))

  return (
    <div className="conditions-screen" data-map-full={full ? '' : undefined} data-own-board={own ? '' : undefined}>
      {!full && editing && (
        // While a board of the operator's own is edited here, the bar is the edit bar (no transmit strip stands under
        // a free board, so nothing has to keep its place).
        <div className="conditions-boardbar" data-editing="">
          <BoardEditBar inline place={place} />
        </div>
      )}
      {!full && !editing && (
        <div className="conditions-boardbar" ref={barRef} data-fit={fit}>
          <span className="conditions-boardbar-lead">{t('conditions.boards.lead')}</span>
          <div className="conditions-boards" role="group" aria-label={t('conditions.boards.aria')}>
            {CONDITIONS_BOARD_IDS.map((id) => boardButton(conditionsFactoryBoard(id), conditionsFactoryBoard(id).name, stockTitle(id)))}
            {mine && boardButton(mine, t('conditions.board.mine'), t('conditions.board.mine.title'))}
            <Menu
              trigger={
                <button type="button" className={`conditions-board conditions-more${galleryActive ? ' active' : ''}`} aria-pressed={galleryActive}>
                  {galleryActive ? active.name : t('conditions.boards.more')}
                </button>
              }
              items={GALLERY_BOARD_IDS.map((id) => ({ label: conditionsFactoryBoard(id).name, title: stockTitle(id), onSelect: () => pickBoard(stock(id)) }))}
            />
          </div>
          {/* The map's views, style and layers (connect/ConditionsMap draws them here). */}
          <div className="conditions-mapbar" ref={setMapSlot} />
          <div className="conditions-boardbar-end">
            {/* The operator's own free boards: the list, a new one (blank, or a copy of the board on screen), rename,
                delete, and Edit for one of their own. A free board has no transmit strip and no dock, and can hold
                nothing that transmits (features/boards/boardSchema). */}
            <BoardControl
              place={place}
              home={FREE_HOME_ID}
              factory={NO_FACTORY}
              factorySegments={false}
              copyName={t('boards.name.my', { name: active.name || t('conditions.board.mine') })}
              current={own ?? drawn}
              locked={lock}
            />
            {!own && <PanelsMenu
              items={panelItems}
              onToggle={(id, show) => {
                const hidden = show ? edits.hidden.filter((k) => k !== id) : [...edits.hidden, id]
                commit(withEdits(rec, active.id, { boxes, hidden }))
              }}
              onUndo={() => {
                if (!before) return
                setRec(before)
                saveRecord(before, recordKey)
                setBefore(null)
              }}
              canUndo={before != null}
              onReset={() => commit(withEdits(rec, active.id, null))}
            />}
            {props.onPopOut && (
              <button type="button" className="connect-popout" onClick={props.onPopOut} title={t('connect.popOut.title')}>
                {t('connect.popOut.label')}
              </button>
            )}
          </div>
        </div>
      )}
      {/* The board's question and its answer: the screen's stock boards, not the side stage's column. */}
      {!full && !stage && activeStock && <BoardAnswerLine board={activeStock} ctx={ctx} />}
      {own ? (
        // One of the operator's own: every widget in its shared form, as on any free board (features/widgets/
        // renderBoardWidget), and editable at this place.
        <BoardFrame frame="free" nested={stage} place={place} board={own} catalog={WIDGET_CATALOG} renderWidget={(ctx) => renderBoardWidget('free', ctx, place)} />
      ) : (
        <BoardFrame frame="free" nested={stage} board={drawn} factory={stockIdOf(active.id) != null} catalog={WIDGET_CATALOG} renderWidget={renderWidget} />
      )}
    </div>
  )
}
