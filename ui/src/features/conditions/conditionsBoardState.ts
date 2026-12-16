// WHAT THE OPERATOR DID TO A CONDITIONS BOARD — the boxes' own state on top of a board's layout, per window.
//
// A board (features/conditions/conditionsBoards) says where its boxes stand. Each box is a Conditions box
// with today's head (components/connect/PaneFrame): its picker shows another box in its place, ⋯ ▸ Add a tab
// and Remove change its tabs, ⋯ ▸ A− / A+ its text size, its ✕ closes it, and on a dashboard window its tabs
// can rotate. This module is that state, kept per board, and the rules each of those changes follows —
// connectConfig's slot rules (assignBox, addTab, removeTab, showTab, addableTo) restated over a board's box
// keys instead of the seven fixed slots, so a box on a board behaves exactly as a box in a slot did.
//
// WHAT IT GUARANTEES
//   · A FACTORY BOARD IS NEVER WRITTEN. What the operator changed is kept beside it, by the board's id; Reset
//     layout drops that and the factory board is back as it shipped.
//   · A BOX IS NEVER ON SCREEN TWICE. A box shown or tabbed in one place that is picked for another swaps
//     places with the box there (assign), or moves (add a tab), as in the slots.
//   · EVERY BOX IS OFFERED ON EVERY BOARD: the picker lists every Conditions box, and Add a tab every box but
//     another place's only one (which would leave that place empty).
//   · READING IS COERCION. Unknown boxes, repeats, a tab list of one, an unknown rotation and a text size
//     outside the frame's range are dropped on load, never trusted; a record from a newer build is read as
//     nothing and left alone.
//   · THE BAND-FIGURE TABS COME AND GO WITH THE FIGURES, on a stock board the operator has touched as well: a
//     change of any box stores every box of the board, so a stored tab list that is the stock one, with or
//     without its band-figure tab, is read as the stock one of now (`boxesOf`). Any other list is the
//     operator's and is never touched, and neither is a band-figure tab they moved or removed (`hidden`).
//   · PER WINDOW (features/windowScope): a torn-off window opens on the main window's and keeps its own from
//     its first change, the rule every board record follows until the board library is shared.
import { isPaneId, PANE_IDS, ROTATE_CHOICES, type PaneId } from '../connectConfig'
import { BOX_SCALE_MAX, BOX_SCALE_MIN } from '../panelState'
import { coerceBoard, type Board, settingsOf } from '../boards/boardSchema'
import { WIDGET_CATALOG, widgetById } from '../widgets/registry'
import { surfaceGet, surfaceSet } from '../windowScope'
import { conditionsFactoryBoard, CONDITIONS_BOARD_IDS, DEFAULT_CONDITIONS_BOARD, GALLERY_BOARD_IDS, MAP_WIDGET, stockIdOf } from './conditionsBoards'

const KEY = 'nexus.conditions.boards'
/** The side stage's own Conditions record (components/DashRail): the same shape, apart from the screen's, so a
 *  board picked or changed beside a cockpit never moves the Conditions screen, and the other way round. */
export const STAGE_RECORD_KEY = 'nexus.stage.conditions'
/** Where a record is kept: the Conditions screen's, or the side stage's. */
export type RecordKey = typeof KEY | typeof STAGE_RECORD_KEY
const VERSION = 1

export interface BoxState {
  /** The box shown, as a pane id. */
  shown: PaneId
  /** Its tabs in order, the shown one among them; absent for a box with no tabs. */
  tabs?: PaneId[]
  /** Seconds between tabs where this window rotates them. */
  rotate?: number
  /** Its text size, a factor on the app's; absent is 1. */
  scale?: number
}

/** One board's changes. */
export interface BoardEdits {
  boxes: Record<string, BoxState>
  /** The box keys closed with ✕ (⊞ Panels brings each back), and the band-figure panes the operator added, moved
   *  or removed on this board (`ownFigureTabs`): where one of those stands is theirs until Reset layout. No box has
   *  a pane's id of these as its key, and a build from before them keeps the names and does nothing with them. */
  hidden: string[]
}

export interface ConditionsBoardsRecord {
  v: typeof VERSION
  /** The board on screen: a factory board's id or `mine`'s. */
  active: string
  edits: Record<string, BoardEdits>
  /** The board migrated from the layout this window had before boards, when it had one of its own. */
  mine?: Board
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** A widget id as the pane it draws (the shared list's ids differ from the panes' for four boxes). */
export function paneOfWidget(widget: string): PaneId | null {
  const e = widgetById(widget)
  return e && e.source === 'box' ? e.pane : null
}

/** Every factory and gallery board, named in the language on screen. */
export function stockBoards(osnFigures = false): Board[] {
  return [...CONDITIONS_BOARD_IDS, ...GALLERY_BOARD_IDS].map((id) => conditionsFactoryBoard(id, osnFigures))
}

/** The board ids this window may show. */
function knownBoardIds(mine: Board | undefined): Set<string> {
  const ids = new Set(stockBoards().map((b) => b.id))
  if (mine) ids.add(mine.id)
  return ids
}

/** The default record: the default factory board, nothing changed. */
export function emptyRecord(): ConditionsBoardsRecord {
  return { v: VERSION, active: conditionsFactoryBoard(DEFAULT_CONDITIONS_BOARD).id, edits: {} }
}

function coerceBox(raw: unknown): BoxState | null {
  if (!isObject(raw) || !isPaneId(raw.shown)) return null
  const out: BoxState = { shown: raw.shown }
  if (Array.isArray(raw.tabs)) {
    const tabs: PaneId[] = []
    for (const p of raw.tabs) if (isPaneId(p) && !tabs.includes(p)) tabs.push(p)
    if (!tabs.includes(out.shown)) tabs.unshift(out.shown)
    if (tabs.length > 1) out.tabs = tabs
  }
  if (typeof raw.rotate === 'number' && (ROTATE_CHOICES as readonly number[]).includes(raw.rotate) && out.tabs) out.rotate = raw.rotate
  if (typeof raw.scale === 'number' && raw.scale >= BOX_SCALE_MIN && raw.scale <= BOX_SCALE_MAX && raw.scale !== 1) out.scale = raw.scale
  return out
}

/** Any stored value as a valid record (see the header). */
export function coerceRecord(raw: unknown): ConditionsBoardsRecord {
  const out = emptyRecord()
  if (!isObject(raw) || raw.v !== VERSION) return out
  if (raw.mine !== undefined) {
    const res = coerceBoard(raw.mine, WIDGET_CATALOG)
    if (res.ok && res.board.frame === 'free') out.mine = res.board
  }
  const known = knownBoardIds(out.mine)
  if (typeof raw.active === 'string' && known.has(raw.active)) out.active = raw.active
  if (isObject(raw.edits)) {
    for (const [id, e] of Object.entries(raw.edits)) {
      if (!known.has(id) || !isObject(e)) continue
      const boxes: Record<string, BoxState> = {}
      if (isObject(e.boxes)) for (const [k, b] of Object.entries(e.boxes)) {
        const box = coerceBox(b)
        if (box) boxes[k] = box
      }
      const hidden = Array.isArray(e.hidden) ? [...new Set(e.hidden.filter((k): k is string => typeof k === 'string'))] : []
      out.edits[id] = { boxes, hidden }
    }
  }
  return out
}

export function loadRecord(key: RecordKey = KEY): ConditionsBoardsRecord {
  const text = surfaceGet(key)
  if (text == null) return emptyRecord()
  try {
    return coerceRecord(JSON.parse(text))
  } catch {
    return emptyRecord()
  }
}

/** Whether this window has a record of its own or inherited yet (the migration's question). */
export function hasRecord(key: RecordKey = KEY): boolean {
  return surfaceGet(key) != null
}

export function saveRecord(r: ConditionsBoardsRecord, key: RecordKey = KEY): void {
  surfaceSet(key, JSON.stringify(r))
}

/** The boards the picker offers this window, and the one on screen. `osnFigures`: the Open Spotting Network's
 *  band figures are in use on this station (conditionsBoards `OSN_TABS`). */
export function boardsOf(r: ConditionsBoardsRecord, osnFigures = false): { boards: Board[]; active: Board } {
  const boards = [...stockBoards(osnFigures), ...(r.mine ? [r.mine] : [])]
  return { boards, active: boards.find((b) => b.id === r.active) ?? boards[0] }
}

/** The box keys a board's layouts name, the map's excepted, in reading order of its widest layout. */
export function boxKeys(board: Board): string[] {
  const keys: string[] = []
  for (const l of Object.values(board.layouts)) for (const c of l?.cells ?? []) for (const i of c.items) if (i.widget !== MAP_WIDGET && !keys.includes(i.key)) keys.push(i.key)
  return keys
}

/** A box as the board shipped it: its own widget shown, and the board's tabs for it. */
function factoryBox(board: Board, key: string): BoxState | null {
  const widget = Object.values(board.layouts).flatMap((l) => l?.cells ?? []).flatMap((c) => c.items).find((i) => i.key === key)?.widget
  const shown = widget ? paneOfWidget(widget) : null
  if (!shown) return null
  const raw = settingsOf(board, key)?.tabs
  const tabs = Array.isArray(raw) ? raw.map((w) => (typeof w === 'string' ? paneOfWidget(w) : null)).filter((p): p is PaneId => p != null) : []
  // A board may open a box on another of its tabs than the widget its cell is sized for (settings `shown`).
  const first = settingsOf(board, key)?.shown
  const opens = typeof first === 'string' ? paneOfWidget(first) : null
  return coerceBox({ shown: opens && tabs.includes(opens) ? opens : shown, tabs })
}

const OSN_PANES: readonly PaneId[] = ['osnBands', 'osnDxcc', 'osnReach']

/** A stock box with some of its tabs left out (never the one it shows). */
function without(box: BoxState | null, gone: ReadonlySet<PaneId>): BoxState | null {
  return box?.tabs && gone.size > 0 ? coerceBox({ ...box, tabs: box.tabs.filter((p) => !gone.has(p)) }) : box
}

/** Every box of a board as it stands now: the operator's changes over the factory's. */
export function boxesOf(board: Board, edits: BoardEdits | undefined): Record<string, BoxState> {
  const out: Record<string, BoxState> = {}
  const id = stockIdOf(board.id)
  const [off, on] = [false, true].map((inUse) => (id ? conditionsFactoryBoard(id, inUse) : board))
  for (const key of boxKeys(board)) {
    const stored = edits?.boxes[key]
    // What the operator put in a box is theirs: a band-figure tab the board gains never takes it from them.
    const elsewhere = Object.entries(edits?.boxes ?? {}).flatMap(([k, b]) => (k === key ? [] : boxPanes(b)))
    const theirs = new Set(OSN_PANES.filter((p) => elsewhere.includes(p) || edits?.hidden.includes(p)))
    const now = without(factoryBox(board, key), theirs)
    const tab = factoryBox(on, key)?.tabs?.find((p) => OSN_PANES.includes(p))
    const stockList = stored && tab && now && !edits?.hidden.includes(tab) && [off, on].some((b) => sameList(stored, factoryBox(b, key)))
    const b = stockList ? withList(stored, boxPanes(now)) : (stored ?? now)
    if (b) out[key] = b
  }
  return dedupe(out)
}

const sameList = (a: BoxState, b: BoxState | null) => b != null && boxPanes(a).join() === boxPanes(b).join()

/** A box with another tab list, the rest of it kept; where the tab it showed is not in the list, the first is shown. */
function withList(box: BoxState, tabs: PaneId[]): BoxState | null {
  return coerceBox({ ...box, tabs, shown: tabs.includes(box.shown) ? box.shown : tabs[0] })
}

/** `hidden` after a change of the boxes: with every band-figure pane the change added, moved or removed. */
export function ownFigureTabs(before: Record<string, BoxState>, after: Record<string, BoxState>, hidden: string[]): string[] {
  const moved = OSN_PANES.filter((p) => !hidden.includes(p) && keyOf(before, p) !== keyOf(after, p))
  return moved.length > 0 ? [...hidden, ...moved] : hidden
}

/** A box's panes in tab order; a one-pane box is `[its pane]`. */
export function boxPanes(b: BoxState): PaneId[] {
  return b.tabs && b.tabs.length > 1 ? b.tabs : [b.shown]
}

/** No pane in two places: the first place in key order keeps it. A box left with nothing is dropped. */
function dedupe(boxes: Record<string, BoxState>): Record<string, BoxState> {
  const used = new Set<PaneId>()
  const out: Record<string, BoxState> = {}
  for (const [k, b] of Object.entries(boxes)) {
    const panes = boxPanes(b).filter((p) => !used.has(p))
    if (panes.length === 0) continue
    for (const p of panes) used.add(p)
    const shown = panes.includes(b.shown) ? b.shown : panes[0]
    out[k] = { ...b, shown, tabs: panes.length > 1 ? panes : undefined }
    if (!out[k].tabs) {
      delete out[k].tabs
      delete out[k].rotate
    }
  }
  return out
}

const keyOf = (boxes: Record<string, BoxState>, p: PaneId) => Object.keys(boxes).find((k) => boxPanes(boxes[k]).includes(p))

/** THE PICKER: `pane` shown in `key`, in the place of the pane shown there; a pane already elsewhere swaps
 *  places with it (connectConfig `assignBox`). */
export function assignPane(boxes: Record<string, BoxState>, key: string, pane: PaneId): Record<string, BoxState> {
  const here = boxes[key]
  if (!here) return boxes
  const lists = Object.fromEntries(Object.entries(boxes).map(([k, b]) => [k, [...boxPanes(b)]])) as Record<string, PaneId[]>
  if (lists[key].includes(pane)) return { ...boxes, [key]: { ...here, shown: pane } }
  const displaced = here.shown
  const from = keyOf(boxes, pane)
  lists[key][lists[key].indexOf(displaced)] = pane
  const next = { ...boxes, [key]: { ...here, shown: pane, tabs: lists[key].length > 1 ? lists[key] : undefined } }
  if (from) {
    lists[from][lists[from].indexOf(pane)] = displaced
    const f = boxes[from]
    next[from] = { ...f, shown: f.shown === pane ? displaced : f.shown, tabs: lists[from].length > 1 ? lists[from] : undefined }
  }
  return dedupe(next)
}

/** ⋯ ▸ ADD A TAB (connectConfig `addTab`): null where refused. */
export function addPaneTab(boxes: Record<string, BoxState>, key: string, pane: PaneId): Record<string, BoxState> | null {
  const here = boxes[key]
  if (!here || boxPanes(here).includes(pane)) return null
  const next = { ...boxes }
  const from = keyOf(boxes, pane)
  if (from) {
    const list = [...boxPanes(boxes[from])]
    if (list.length < 2) return null
    const j = list.indexOf(pane)
    list.splice(j, 1)
    const f = boxes[from]
    next[from] = { ...f, shown: f.shown === pane ? list[Math.min(j, list.length - 1)] : f.shown, tabs: list.length > 1 ? list : undefined }
  }
  next[key] = { ...here, shown: pane, tabs: [...boxPanes(here), pane] }
  return dedupe(next)
}

/** ⋯ ▸ REMOVE (connectConfig `removeTab`): null for a box's only pane — ✕ closes a box. */
export function removePaneTab(boxes: Record<string, BoxState>, key: string): Record<string, BoxState> | null {
  const here = boxes[key]
  if (!here) return null
  const list = [...boxPanes(here)]
  if (list.length < 2) return null
  const j = list.indexOf(here.shown)
  list.splice(j, 1)
  return dedupe({ ...boxes, [key]: { ...here, shown: list[Math.min(j, list.length - 1)], tabs: list.length > 1 ? list : undefined } })
}

/** What ⋯ ▸ Add a tab offers (connectConfig `addableTo`): every pane not in this box, but another box's only one. */
export function addablePanes(boxes: Record<string, BoxState>, key: string): PaneId[] {
  return PANE_IDS.filter((p) => {
    const from = keyOf(boxes, p)
    return from !== key && (!from || boxPanes(boxes[from]).length > 1)
  })
}

/** The board on screen's id in a record, kept only where the window may show it. */
export function withActive(r: ConditionsBoardsRecord, id: string): ConditionsBoardsRecord {
  return knownBoardIds(r.mine).has(id) ? { ...r, active: id } : r
}

/** The record with one board's changes replaced (null: dropped, the factory board back). */
export function withEdits(r: ConditionsBoardsRecord, id: string, edits: BoardEdits | null): ConditionsBoardsRecord {
  const all = { ...r.edits }
  if (edits) all[id] = edits
  else delete all[id]
  return { ...r, edits: all }
}

/** Whether a board is one of the stock ones (factory or gallery). */
export function isStockBoard(id: string): boolean {
  return stockIdOf(id) != null
}
