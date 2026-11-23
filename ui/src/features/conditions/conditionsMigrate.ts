// FROM LAYOUTS AND INTENTS TO BOARDS — the one-time read that turns what a window kept for Conditions before
// boards (its goal chip, the seven slots with their tabs, its closed slots and text sizes) into its first board
// record (features/conditions/conditionsBoardState).
//
// WHAT IT GUARANTEES
//   · THE OLD RECORDS ARE READ, NEVER WRITTEN OR DELETED. A build from before boards still finds them as it left
//     them, so going back costs nothing.
//   · THE DEFAULT IS NOT COPIED. A window on the default layout (Frame + bar, the one everyone was moved to)
//     opens on the factory board for its goal: Chase DX on DX chase, POTA/SOTA on POTA/SOTA, Ragchew on Band
//     watch, 6m/VHF on the 6m/VHF board. The map's record is the goal's own, so its view and layers come along.
//   · ANYTHING ELSE IS KEPT WHOLE, as a board of the window's own ("Your layout"): every slot where it stood
//     round the map (the two rails beside it, the strip under it), each slot's tabs, the shown tab, the rotation,
//     the text sizes, and the slots it had closed, closed again (⊞ Panels brings each back). Its map keeps the
//     goal's record. It opens on that board.
//   · RUNS ONCE PER WINDOW: only where no board record exists yet, read or inherited.
import { connectLayoutNow, CONNECT_PRESETS } from '../connectPresets'
import { loadConnectConfig, SLOT_IDS, slotBoxes, type SlotId } from '../connectConfig'
import { CONNECT_PANELS, loadPanelLayout, panelStorageKey } from '../panelState'
import { durableGet } from '../durableStore'
import { loadRailWidths } from '../connectRails'
import { surfaceGet, surfaceId } from '../windowScope'
import type { Board } from '../boards/boardSchema'
import type { BoardCell, BoardLayout } from '../boards/boardGrid'
import type { MapIntent } from '../../components/MapView'
import { SHARED_PANES } from '../sharedPanes'
import { t } from '../../i18n'
import { conditionsFactoryBoard, MAP_KEY, MAP_WIDGET, type StockBoardId } from './conditionsBoards'
import { emptyRecord, type BoxState, type ConditionsBoardsRecord } from './conditionsBoardState'

const INTENTS: readonly MapIntent[] = ['dx', 'pota', 'casual', 'vhf']
const BOARD_OF_INTENT: Readonly<Record<string, StockBoardId>> = { dx: 'dx', pota: 'pota', casual: 'bandwatch', vhf: 'vhf' }
/** The bar's per-surface record (ConnectView `BAR_KEY`). */
const BAR_KEY = 'nexus.connect.bar'

/** The personal board's id. */
export const MINE_ID = 'mine'

/** The shared widget id of a pane (four boxes have ids of their own beside a cockpit's panes). */
function widgetOfPane(pane: string): string | null {
  return SHARED_PANES.find((e) => e.pane === pane)?.id ?? null
}

/** The goal this window last picked, or Chase DX. */
export function storedIntent(): MapIntent {
  const v = surfaceGet('nexus.connect.intent')
  return v != null && (INTENTS as readonly string[]).includes(v) ? (v as MapIntent) : 'dx'
}

/** What the window had, as the pure input of `migrate`. */
export interface OldConditions {
  intent: MapIntent
  slots: Record<SlotId, string>
  tabs: Partial<Record<SlotId, string[]>>
  rotate: Partial<Record<SlotId, number>>
  hidden: SlotId[]
  scale: Partial<Record<SlotId, number>>
  /** The layout picker would read this arrangement as Frame + bar, the default. */
  isDefault: boolean
}

/** Whether this window (or the main window it inherits from) ever stored any part of a Conditions layout. */
function storedAnything(): boolean {
  return surfaceGet('nexus.connect.config') != null || surfaceGet('nexus.connect.railWidths') != null || surfaceGet(BAR_KEY) != null || loadPanelRecordStored()
}

/** The panel record's own key, stored for this window or the main one. */
function loadPanelRecordStored(): boolean {
  return durableGet(panelStorageKey(CONNECT_PANELS.view, surfaceId())) != null || durableGet(panelStorageKey(CONNECT_PANELS.view, 'main')) != null
}

/** Read the old records of this window (never writing them). */
export function readOldConditions(): OldConditions {
  const cfg = loadConnectConfig()
  const panels = loadPanelLayout(CONNECT_PANELS, surfaceId(), 'main')
  const rails = loadRailWidths()
  const reads = connectLayoutNow({ slots: cfg.slots, tabs: cfg.tabs, panels, rails, bar: surfaceGet(BAR_KEY) === '1' }, CONNECT_PRESETS, null)
  const tabs: Partial<Record<SlotId, string[]>> = {}
  for (const s of SLOT_IDS) {
    const list = slotBoxes(cfg, s)
    if (list.length > 1) tabs[s] = list
  }
  return {
    intent: storedIntent(),
    slots: { ...cfg.slots },
    tabs,
    rotate: { ...cfg.rotate },
    hidden: SLOT_IDS.filter((s) => panels.state[s] === 'removed'),
    scale: { ...(panels.scale ?? {}) },
    // A window that never stored a Conditions layout (a fresh install) has nothing of its own to keep.
    isDefault: reads === 'frameBar' || !storedAnything(),
  }
}

const cell = (x: number, y: number, keys: readonly string[], widgets: Record<string, string>, w = 1, h = 1): BoardCell => ({
  x,
  y,
  w,
  h,
  items: keys.filter((k) => widgets[k]).map((k) => ({ key: k, widget: widgets[k] })),
})

/** The seven slots round the map, as a board: the left rail, the map, the right rail; the strip under them. */
function boardOfSlots(old: OldConditions): Board {
  const widgets: Record<string, string> = { [MAP_KEY]: MAP_WIDGET }
  for (const s of SLOT_IDS) {
    const w = widgetOfPane(old.slots[s])
    if (w) widgets[s] = w
  }
  const cells = [
    cell(0, 0, ['left1', 'left2'], widgets),
    cell(1, 0, [MAP_KEY], widgets),
    cell(2, 0, ['right1', 'right2'], widgets),
    cell(0, 1, ['bottom1'], widgets),
    cell(1, 1, ['bottom2'], widgets),
    cell(2, 1, ['bottom3'], widgets),
  ].filter((c) => c.items.length > 0)
  const lg: BoardLayout = { cols: 3, cells, colWeights: [1, 2.4, 1], rowWeights: [2.6, 1] }
  return { v: 1, id: MINE_ID, name: t('conditions.board.mine'), frame: 'free', layouts: { lg }, settings: { [MAP_KEY]: { intent: old.intent } } }
}

/** The first board record of a window, from what it had before boards (see the header). */
export function migrate(old: OldConditions): ConditionsBoardsRecord {
  const rec = emptyRecord()
  if (old.isDefault) {
    rec.active = conditionsFactoryBoard(BOARD_OF_INTENT[old.intent] ?? 'dx').id
    return rec
  }
  const mine = boardOfSlots(old)
  const boxes: Record<string, BoxState> = {}
  for (const s of SLOT_IDS) {
    const shown = old.slots[s] as BoxState['shown']
    const box: BoxState = { shown }
    const tabs = old.tabs[s]
    if (tabs && tabs.length > 1) box.tabs = tabs as BoxState['shown'][]
    if (box.tabs && old.rotate[s]) box.rotate = old.rotate[s]
    const sc = old.scale[s]
    if (sc != null && sc !== 1) box.scale = sc
    boxes[s] = box
  }
  rec.mine = mine
  rec.active = MINE_ID
  rec.edits[MINE_ID] = { boxes, hidden: [...old.hidden] }
  return rec
}
