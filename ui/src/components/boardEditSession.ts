// EDIT MODE — the one board a window is editing, the steps taken since it began, and every change edit mode makes.
// One per window (module state, listeners, useSyncExternalStore). The board control starts it (components/
// BoardControl, "Edit this board"); the edit bar (components/BoardEditBar) and the edit layer over the board
// (features/boards/BoardEditLayer, through features/boards/boardEditMode) ask it for changes.
//
// WHAT IT GUARANTEES
//   · NOTHING IS APPLIED ON THE AIR, WHILE A CONTEST HOLDS THE BOARDS, OR WHILE TX IS ARMED, AND THE LOCK IS READ
//     WHEN THE BUTTON IS PRESSED. Every change here, the layer's (remove, a width or a height step, the head's
//     height), the bar's (Undo, Redo, Revert, one arrangement for every size) and a removal's Undo line, goes
//     through one function that reads the gestures' lock at that moment (features/widgets/boardLocks `gestureLock`:
//     the place's lock, then TX armed) and refuses with the lock's own line. Edit mode cannot begin under a lock; one
//     that begins during it pauses the handles and ends nothing. A line's Undo refused while TX is armed stays up,
//     saying why, to be pressed again once TX is off (`heldWhileArmed`).
//     So no head changes above a transmit strip under a transmission, by any route out of edit mode.
//   · EVERY CHANGE IS THE EDIT ENGINE'S, THROUGH THE GATE (features/boards/boardEdit). Nothing here builds a board
//     by hand, so nothing here can name the transmit strip or the dock, put a sender on a free board, or take the
//     radio line off a board: the engine refuses, and the refusal is said in one line.
//   · A FACTORY BOARD IS NEVER CHANGED: the first change makes the operator's own board from the board on screen
//     (components/boardActions `makeOwnBoard`), shows it and says so with Undo, and edit mode carries on with it.
//   · CHANGES ARE SAVED AS THEY ARE MADE. Leaving asks nothing. Undo and Redo walk the steps of this visit; Revert
//     puts the board back as edit mode found it, as one more step. A board switched from under edit mode (a line's
//     Undo, another window's delete) starts the steps again from the board now on screen.
//   · THE PALETTE LISTS EXACTLY WHAT THE BOARD MAY HOLD (`paletteFor`), and adding from it is the engine's `addWidget`
//     through the same one way a board changes here: on the air it is refused, and the palette closes with a lock.
//   · IT ENDS WHEN THE SCREEN GOES. The board control that hosts it leaving the screen (an area click, a rig mode
//     change) ends edit mode; the keyboard goes back to the control that started it on Done.
//   · OUTSIDE EDIT MODE, A BOARD OF THE OPERATOR'S OWN TAKES THE SAME MOVES AND EDGE DRAGS ON ITS CANVAS (`publishLive`,
//     features/boards/boardEditMode `PanelGestures`). Each one reads the place's lock WHEN IT IS MADE and is refused
//     on the air, under a contest's lock and while TX is armed and nothing is keyed, exactly as in edit mode
//     (features/widgets/boardLocks `gestureLock`); a drag in flight ends when any
//     of them begins; each is the engine's edit through the gate; and
//     each says what it did in one line with Undo, whose press reads the lock again. A stock board offers none (it
//     changes in edit mode alone, where the first change makes the operator's copy), nor does a place whose layout the
//     operator has locked (`setLayoutLocked`, kept per window), nor any place while a board is being edited. The head
//     is never offered them: what stands over the transmit strip changes in edit mode only.
//   · IT KEYS NOTHING. No import here reaches a transmit command.
import { useSyncExternalStore } from 'react'
import { t } from '../i18n'
import { pushToast } from '../toast'
import {
  addWidget,
  arrangeForSize,
  moveWidget,
  panelAcross,
  panelSize,
  pushEdit,
  redoEdit,
  removeWidget,
  resizeEdge,
  resizePanel,
  restoreBoard,
  revertEdits,
  setHeadFill,
  setWidgetOptions,
  startHistory,
  undoEdit,
  useEverywhere,
  type EditContext,
  type EditHistory,
  type EditRefusal,
  type EditResult,
  type MoveTarget,
} from '../features/boards/boardEdit'
import { onArrangeRequest, setBoardEditApi, setLiveGestures, type BoardEditApi, type BoardEditAt, type DragSource, type EdgeSteps, type OptionView, type PaletteEntry, type PanelGestures, type ResizeOutcome } from '../features/boards/boardEditMode'
import { CELL_MIN_EM, type BoardTier } from '../features/boards/boardGrid'
import { clampOption, isFactoryBoardId, widgetAllowed, type Board, settingsOf } from '../features/boards/boardSchema'
import { isOperatingFrame, type FrameId } from '../features/boards/frames'
import type { HomeId } from '../features/boards/homes'
import { boardLibraryState } from '../features/widgets/boardHost'
import { gestureLock, placeLock, subscribePlaceLocks, type GestureLock } from '../features/widgets/boardLocks'
import { WIDGET_GROUPS, WIDGET_GROUP_LABEL } from '../features/widgets/palette'
import { WIDGETS, WIDGET_CATALOG, widgetById } from '../features/widgets/registry'
import { surfaceGet, surfaceSet } from '../features/windowScope'
import { BOARD_UNDO_MS, boardEditContext, editOwnBoard, lockedReason, makeOwnBoard, refuseLocked } from './boardActions'

/** What the screen that draws a place tells edit mode about it (the board control's own props). */
export interface BoardEditHost {
  place: string
  home: HomeId
  /** The board the screen draws now. */
  current: Board
  /** The factory board's name on screen, for the line that says a copy was made. */
  from: string
  /** The copy's name, where "My <from>" would not read. */
  copyName?: string
  onShow?: (id: string) => void
  /** A free place whose stock board the editor may start from (a section's own board: the first change makes the
   *  operator's copy). Absent on a free place: only a board of the operator's own is edited there (Conditions and
   *  the stage keep their stock boards to themselves). An operating screen's is always editable. */
  factoryEditable?: boolean
}

export interface BoardEditSession {
  place: string
  home: HomeId
  frame: FrameId
  /** The board the steps are of. */
  boardId: string
  name: string
  history: EditHistory
  selected: string | null
  /** The size class the canvas draws. */
  tier: BoardTier | null
  /** Why nothing is applied now, or null. */
  lock: GestureLock
  /** The live region's line, and a count that makes a repeated line a new one. */
  said: { text: string; n: number }
  /** The palette (＋ Add panel) is open. */
  palette: boolean
  /** The panel the layer is asked to bring into view and focus (see `BoardEditApi.reveal`). */
  reveal: { key: string; n: number } | null
  /** Where the canvas draws the arrangement merged, the window being too narrow for its own columns; null where it
   *  draws them as they are. The bar then offers to keep what is shown as this size's arrangement. */
  narrowed: BoardEditAt | null
}

let session: BoardEditSession | null = null
let returnTo: HTMLElement | null = null
let bars = 0
const hosts = new Map<string, BoardEditHost>()
const listeners = new Set<() => void>()

const nameOf = (widget: string): string => widgetById(widget)?.title ?? widget
/** A placement's name: its widget's, whatever key it stands under on the board. */
const nameOfKey = (s: BoardEditSession, key: string): string => nameOf(itemsOf(hosts.get(s.place)?.current).find((i) => i.key === key)?.widget ?? key)

function publish(): void {
  const s = session
  const api: BoardEditApi | null = s
    ? {
        frame: s.frame,
        place: s.place,
        paused: s.lock != null,
        selected: s.selected,
        reveal: s.reveal,
        nameOf,
        select: selectInBoardEdit,
        remove: removeInBoardEdit,
        // The keyboard's width and height steps are the panel's own edges: its right edge (its left where the right is
        // the canvas's), its bottom edge (its top where nothing below it can give way).
        widen: (key, units, at) => void change((b, ctx) => stepEdge(b, key, ['right', 'left'], units, ctx, at), at, () => (units > 0 ? t('boardEdit.said.wider', { name: nameOfKey(s, key) }) : t('boardEdit.said.narrower', { name: nameOfKey(s, key) }))),
        heighten: (key, steps, at) => void change((b, ctx) => stepEdge(b, key, ['bottom', 'top'], steps, ctx, at), at, () => (steps > 0 ? t('boardEdit.said.taller', { name: nameOfKey(s, key) }) : t('boardEdit.said.shorter', { name: nameOfKey(s, key) }))),
        announce: say,
        move: (source, target, at, dry) => moveInBoardEdit(source, target, at, dry === true),
        resize: (key, by, at, opts) => resizeInBoardEdit(key, by, at, opts?.line === true, opts?.dry === true),
        sizeOf: (key, at) => {
          const b = editable(s)
          return b ? panelSize(b, key, boardEditContext(s.home), at.tier, at.region) : null
        },
        headFill: (tier, em) => void change((b, ctx) => setHeadFill(b, tier, em, ctx), undefined, () => t('boardEdit.said.head')),
        undo: undoBoardEdit,
        redo: redoBoardEdit,
        arranging: (tier, narrowed = null) => {
          if (session && (session.tier !== tier || JSON.stringify(session.narrowed) !== JSON.stringify(narrowed))) set({ ...session, tier, narrowed })
        },
        palette: { open: s.palette, entries: paletteEntries(s), close: () => setBoardPalette(false), add: addInBoardEdit, find: (widget) => revealInBoardEdit(keyOfWidget(s, widget)) },
        optionsOf: (key) => optionsOf(s, key),
        setOption: (key, option, value) => void change((b, ctx) => setPanelOption(b, key, option, value, ctx), undefined, () => t('boardEdit.said.option', { name: nameOfKey(s, key) })),
      }
    : null
  setBoardEditApi(api)
  for (const l of [...listeners]) l()
}

/** One step of the keyboard's resize: the first of `edges` that can move takes it (a step wider on the left edge is a
 *  step to the left). */
function stepEdge(board: Board, key: string, edges: readonly ['right', 'left'] | readonly ['bottom', 'top'], steps: number, ctx: EditContext, at: BoardEditAt): EditResult {
  const first = resizeEdge(board, key, edges[0], steps, ctx, at.tier, at.region)
  if (first.ok || (first.reason !== 'limit' && first.reason !== 'rigid')) return first
  const second = resizeEdge(board, key, edges[1], -steps, ctx, at.tier, at.region)
  return second.ok ? second : first
}

/** What a resize left of a panel (see `ResizeOutcome`), read off the board it answered. */
function outcomeOf(board: Board, key: string, by: EdgeSteps, at: BoardEditAt, home: HomeId): ResizeOutcome | null {
  const size = panelSize(board, key, boardEditContext(home), at.tier, at.region)
  if (!size) return null
  const edge = by.right ? 'right' : by.left ? 'left' : null
  return { size, across: edge ? panelAcross(board, key, edge, at.tier, at.region) : null }
}

function set(next: BoardEditSession | null): void {
  session = next
  publish()
}

function say(text: string): void {
  if (session) set({ ...session, said: { text, n: session.said.n + 1 } })
}

/** The board on screen in the place being edited. */
const boardOf = (s: BoardEditSession): Board | undefined => hosts.get(s.place)?.current
const itemsOf = (b: Board | undefined) => (b ? [...Object.values(b.layouts), ...Object.values(b.head ?? {})].flatMap((l) => l.cells.flatMap((c) => c.items)) : [])
const widgetOfKey = (s: BoardEditSession, key: string): string | undefined => itemsOf(boardOf(s)).find((i) => i.key === key)?.widget
const keyOfWidget = (s: BoardEditSession, widget: string): string | null => itemsOf(boardOf(s)).find((i) => i.widget === widget)?.key ?? null

/**
 * WHAT THE PALETTE LISTS: every widget the board being edited may hold, and nothing else. The one rule is the
 * engine's own (boardSchema `widgetAllowed`, and a widget bound to other homes or never offered left out), so the
 * list is exactly what `addWidget` would take: a mode's own panels and the shared ones on its board, never another
 * mode's, and on a free board nothing that transmits. Grouped in the palette's order, by name inside a group.
 */
export function paletteFor(frame: FrameId, home: string, board: Board | undefined): PaletteEntry[] {
  const on = new Set(itemsOf(board).map((i) => i.widget))
  return WIDGETS.filter((w) => {
    const spec = WIDGET_CATALOG.get(w.id)
    return spec != null && !spec.unlisted && widgetAllowed(spec, frame) && (!spec.homes || spec.homes.includes(home))
  })
    .map((w) => ({ id: w.id, name: w.title, describe: w.describe, group: w.group, groupLabel: WIDGET_GROUP_LABEL[w.group](), role: w.role, on: on.has(w.id) && !WIDGET_CATALOG.get(w.id)?.multiple, minWidthEm: w.minWidthEm ?? CELL_MIN_EM }))
    .sort((a, b) => WIDGET_GROUPS.indexOf(a.group) - WIDGET_GROUPS.indexOf(b.group) || a.name.localeCompare(b.name))
}

const paletteEntries = (s: BoardEditSession): PaletteEntry[] => (s.palette ? paletteFor(s.frame, s.home, boardOf(s)) : [])

/** Set one option from a panel's ⚙, wherever that panel stands on the board: a panel a board holds once can stand under
 *  another key at another width (FT's callsign card, one line there), and it is the same panel to the operator. */
function setPanelOption(board: Board, key: string, option: string, value: number | boolean | string | null, ctx: EditContext): EditResult {
  const widget = itemsOf(board).find((i) => i.key === key)?.widget
  const once = widget != null && !ctx.catalog.get(widget)?.multiple
  const keys = once ? [...new Set(itemsOf(board).filter((i) => i.widget === widget).map((i) => i.key))] : [key]
  let res: EditResult = { ok: false, reason: 'missing' }
  for (const k of keys) {
    res = setWidgetOptions(res.ok ? res.board : board, k, { [option]: value }, ctx)
    if (!res.ok) return res
  }
  return res
}

/** A placement's options with the values its board holds now. */
function optionsOf(s: BoardEditSession, key: string): OptionView[] {
  const widget = widgetOfKey(s, key)
  const entry = widget ? widgetById(widget) : undefined
  const stored = settingsOf(boardOf(s), key) ?? {}
  // Only what a panel's ⚙ offers: an option with a name. (What a screen stores for itself has none.)
  return (entry?.options ?? []).flatMap(({ label, frames, ...spec }) => (label && (!frames || frames.includes(s.frame)) && spec.kind !== 'ids' && spec.kind !== 'id' ? [{ ...spec, label: label(), value: (clampOption(spec, stored[spec.key]) ?? spec.default) as never }] : []))
}

/** A refusal in the operator's words. */
function refusalLine(reason: EditRefusal): string {
  switch (reason) {
    case 'no-room':
      return t('boardEdit.refused.noRoom')
    case 'limit':
      return t('boardEdit.refused.limit')
    case 'tracks':
      return t('boardEdit.refused.tracks')
    case 'rigid':
      return t('boardEdit.refused.rigid')
    case 'permanent':
      return t('boardEdit.refused.permanent')
    case 'head':
      return t('boardEdit.refused.head')
    case 'unchanged':
      return t('boardEdit.refused.unchanged')
    case 'full':
      return t('boardEdit.refused.full')
    case 'copy':
      return t('boardEdit.refused.copy')
    default:
      return t('boardEdit.refused.other')
  }
}

// The gestures' lock (the place's, as the screen writes it, then TX armed): the handles pause and resume with it.
subscribePlaceLocks(() => {
  if (!session) return
  const lock = gestureLock(session.place)
  // (The palette closes with a lock: nothing it offers could be applied.)
  if (lock !== session.lock) set({ ...session, lock, palette: lock ? false : session.palette, said: lock ? { text: lock === 'air' ? t('boardEdit.paused.air') : lockedReason(lock), n: session.said.n + 1 } : session.said })
})

/**
 * THE ONE WAY A BOARD CHANGES IN EDIT MODE (see the header). Reads the lock now; applies an engine edit to the
 * operator's own board as the library holds it, or makes the first copy of a factory board with the edit in it; adds
 * the step. Returns the board as it now is, or null where nothing changed, having said why.
 */
function change(edit: (board: Board, ctx: EditContext) => EditResult, at?: BoardEditAt, said?: () => string, step: (h: EditHistory, board: Board) => EditHistory = pushEdit): Board | null {
  const s = session
  const host = s ? hosts.get(s.place) : undefined
  if (!s || !host) return null
  const lock = gestureLock(s.place)
  if (lock) {
    refuseLocked(lock)
    say(lockedReason(lock))
    return null
  }
  const withCanvas = (ctx: EditContext): EditContext => (at?.canvas ? { ...ctx, canvas: at.canvas } : ctx)
  let out: EditResult | null = null
  if (!isFactoryBoardId(host.current.id)) {
    const saved = editOwnBoard(s.home, host.current.id, (b, ctx) => (out = edit(b, withCanvas(ctx))))
    if (out == null) return null
    if ((out as EditResult).ok && !saved) out = { ok: false, reason: 'unknown' }
  } else {
    out = edit(host.current, withCanvas(boardEditContext(s.home)))
    if (out.ok) {
      const copy = makeOwnBoard({ place: s.place, home: s.home, changed: out.board, from: host.from, name: host.copyName, lock: () => placeLock(s.place), onShow: host.onShow })
      if (!copy) return null
      out = { ok: true, board: copy }
    }
  }
  const res = out as EditResult
  if (!res.ok) {
    say(refusalLine(res.reason))
    return null
  }
  // (Read again: making the copy has shown it, and the session may have been told so already.)
  const now = session ?? s
  set({ ...now, boardId: res.board.id, name: res.board.name, history: step(now.history, res.board), said: said ? { text: said(), n: now.said.n + 1 } : now.said })
  return res.board
}

/** The board an edit would be made to now: the operator's own as the library holds it, or the factory board on screen. */
function editable(s: BoardEditSession): Board | undefined {
  const cur = boardOf(s)
  if (!cur || isFactoryBoardId(cur.id)) return cur
  return boardLibraryState().library.homes[s.home]?.boards.find((b) => b.id === cur.id) ?? cur
}

/** Edges of one panel dragged by whole steps (see `PanelGestures.resize`). A dry run asks the engine and changes
 *  nothing: no lock is read for it and nothing is said, because nothing is applied; the release that follows goes
 *  through the one way a board changes here, which reads the lock then. */
function resizeInBoardEdit(key: string, by: EdgeSteps, at: BoardEditAt, line: boolean, dry: boolean): ResizeOutcome | null {
  const s = session
  if (!s) return null
  const edit = (b: Board, ctx: EditContext): EditResult => resizePanel(b, key, by, ctx, at.tier, at.region, line)
  if (dry) {
    const b = editable(s)
    if (!b || s.lock != null) return null
    const res = edit(b, { ...boardEditContext(s.home), ...(at.canvas ? { canvas: at.canvas } : {}) })
    return res.ok ? outcomeOf(res.board, key, by, at, s.home) : null
  }
  // Said with the width it left, where a width was asked for: "VFO B, 14 of 24 wide".
  let left: EditResult | null = null
  const done = change(
    (b, ctx) => (left = edit(b, ctx)),
    at,
    () => {
      const now = left?.ok && (by.left || by.right) ? panelSize(left.board, key, boardEditContext(s.home), at.tier, at.region) : null
      return now ? t('boardEdit.said.sized', { name: nameOfKey(s, key), units: now.units, of: now.of }) : t('boardEdit.said.resized')
    },
  )
  return done ? outcomeOf(done, key, by, at, s.home) : null
}

/** "Arrange for this size": what the narrow window shows becomes this size's own arrangement (the bar's button). */
export function arrangeForThisSize(): void {
  const at = session?.narrowed
  if (!at) return
  change((b, ctx) => arrangeForSize(b, ctx, at.tier), at, () => t('boardEdit.said.arranged'))
}

/** What a pointer carries put at a place (see `BoardEditApi.move`): a panel of the board moved there at the size on
 *  screen, or a widget of the palette added to the board and then stood there, as one step. A dry run changes and
 *  says nothing (see `divideInBoardEdit`). */
function moveInBoardEdit(source: DragSource, target: MoveTarget, at: BoardEditAt, dry: boolean): boolean {
  const s = session
  if (!s) return false
  let moved: string | null = null
  const edit = (b: Board, ctx: EditContext): EditResult => {
    if (source.kind === 'panel') {
      moved = source.key
      return moveWidget(b, source.key, target, ctx, at.tier, at.region)
    }
    const had = new Set(itemsOf(b).map((i) => i.key))
    const added = addWidget(b, source.widget, ctx, at.region)
    if (!added.ok) return added
    moved = itemsOf(added.board).find((i) => i.widget === source.widget && !had.has(i.key))?.key ?? source.widget
    const placed = moveWidget(added.board, moved, target, ctx, at.tier, at.region)
    // Already where it was asked to stand (its default place was that place): the add is the edit.
    return placed.ok || placed.reason !== 'unchanged' ? placed : added
  }
  if (dry) {
    const b = editable(s)
    return b != null && s.lock == null && edit(b, { ...boardEditContext(s.home), ...(at.canvas ? { canvas: at.canvas } : {}) }).ok
  }
  const name = source.kind === 'panel' ? nameOfKey(s, source.key) : nameOf(source.widget)
  const done = change(edit, at, () => (source.kind !== 'panel' ? t('boardEdit.said.added', { name }) : target.to === 'swap' ? t('boardEdit.said.swapped', { name, other: nameOfKey(s, target.anchor) }) : t('boardEdit.said.moved', { name })))
  if (done && moved) revealInBoardEdit(moved)
  return done != null
}

/** A step back or forward: the board put back as the step had it. The steps move only where the board did, or
 *  already stood there; a refused walk (on the air) leaves them as they were. */
function walk(to: (h: EditHistory) => EditHistory, said: string): void {
  const s = session
  if (!s) return
  const next = to(s.history)
  if (next === s.history) return
  const target = next.present
  let same = false
  const done = change(
    (b, ctx) => {
      const res = restoreBoard(b, target, ctx)
      same = !res.ok && res.reason === 'unchanged'
      return res
    },
    undefined,
    () => said,
    () => next,
  )
  if (!done && same && session) set({ ...session, history: next, said: { text: said, n: session.said.n + 1 } })
}

export function undoBoardEdit(): void {
  walk(undoEdit, t('boardEdit.said.undone'))
}

export function redoBoardEdit(): void {
  walk(redoEdit, t('boardEdit.said.redone'))
}

/** Revert: the board as edit mode found it, as one more step. */
export function revertBoardEdits(): void {
  const s = session
  if (!s) return
  const next = revertEdits(s.history)
  if (next === s.history) return
  change((b, ctx) => restoreBoard(b, s.history.entry, ctx), undefined, () => t('boardEdit.said.reverted'), () => next)
}

/** "Use this arrangement at every size": the size on screen's arrangement, for the canvas. */
export function useArrangementEverywhere(): void {
  const tier = session?.tier
  if (!tier) return
  change((b, ctx) => useEverywhere(b, tier, ctx), undefined, () => t('boardEdit.said.everySize'))
}

/** Open or close the palette. Not opened while nothing can be applied (on the air, a contest's lock, TX armed). */
export function setBoardPalette(open: boolean): void {
  const s = session
  if (!s || s.palette === open) return
  if (open) {
    const lock = gestureLock(s.place)
    if (lock) return refuseLocked(lock)
  }
  set({ ...s, palette: open })
}

/** Put a widget on the board being edited, at its default place (the palette's ＋ and Enter), and select it. */
export function addInBoardEdit(widget: string): void {
  const had = new Set(itemsOf(session ? boardOf(session) : undefined).map((i) => i.key))
  const done = change((b, ctx) => addWidget(b, widget, ctx, 'canvas'), undefined, () => t('boardEdit.said.added', { name: nameOf(widget) }))
  // The placement just made (a widget that may stand twice has more than one): the one whose key is new.
  if (done) revealInBoardEdit(itemsOf(done).find((i) => i.widget === widget && !had.has(i.key))?.key ?? itemsOf(done).find((i) => i.widget === widget)?.key ?? null)
}

/** Select a panel and ask the layer to bring it into view and give it the keyboard. */
export function revealInBoardEdit(key: string | null): void {
  if (!session || key == null) return
  set({ ...session, selected: key, reveal: { key, n: (session.reveal?.n ?? 0) + 1 } })
}

export function selectInBoardEdit(key: string | null): void {
  if (session && session.selected !== key) set({ ...session, selected: key })
}

/** A line's Undo pressed while TX is armed: refused, and the line stays up saying why (components/Toasts keeps a
 *  toast whose action rejects), so it can be pressed again once TX is off. */
function heldWhileArmed(): Promise<never> {
  return Promise.reject(new Error(lockedReason('armed')))
}

/** Take a widget off the board being edited, with a line that puts it back. */
export function removeInBoardEdit(key: string): void {
  const s = session
  const host = s ? hosts.get(s.place) : undefined
  if (!s || !host) return
  const name = nameOfKey(s, key)
  const wasFactory = isFactoryBoardId(host.current.id)
  let before: Board | null = null
  const after = change(
    (b, ctx) => {
      before = b
      return removeWidget(b, key, ctx)
    },
    undefined,
    () => t('boardEdit.said.removed', { name }),
  )
  if (!after || !before) return
  if (session?.selected === key) set({ ...session, selected: null })
  // The first change to a factory board has its own line, whose Undo takes the whole copy back.
  if (wasFactory) return
  const snapshot: Board = before
  const { place, home } = s
  pushToast(t('boardEdit.said.removed', { name }), 'info', BOARD_UNDO_MS, {
    actionLabel: t('boards.toast.undo'),
    action: () => {
      const lock = gestureLock(place)
      if (lock === 'armed') return heldWhileArmed()
      // Still in edit mode on this board: one more step, through the one way a board changes here.
      if (session?.place === place && session.boardId === after.id) return void change((b, ctx) => restoreBoard(b, snapshot, ctx), undefined, () => t('boardEdit.said.undone'))
      // Edit mode has ended: the lock is read now, as for every line's Undo.
      if (lock) return refuseLocked(lock)
      editOwnBoard(home, after.id, (b, ctx) => restoreBoard(b, snapshot, ctx))
    },
  })
}

// ── OUTSIDE EDIT MODE: A BOARD OF THE OPERATOR'S OWN (see the header) ──────────────────────────────────────────

const LOCKED_KEY = 'nexus.boards.layoutLocked'

/** The places whose layout the operator has locked, as this window keeps them. A record that is not a list of
 *  names is no record. */
function lockedPlaces(): string[] {
  try {
    const raw = JSON.parse(surfaceGet(LOCKED_KEY) ?? '[]') as unknown
    return Array.isArray(raw) ? raw.filter((p): p is string => typeof p === 'string' && p.length > 0 && p.length <= 64).slice(0, 64) : []
  } catch {
    return []
  }
}

/** Whether a place's layout is locked: its panels then move and resize in edit mode only. */
export function layoutLocked(place: string): boolean {
  return lockedPlaces().includes(place)
}

/** Lock or unlock a place's layout, in this window. A preference, not a change of any board: it is never refused. */
export function setLayoutLocked(place: string, locked: boolean): void {
  const was = lockedPlaces()
  if (was.includes(place) === locked) return
  surfaceSet(LOCKED_KEY, JSON.stringify(locked ? [...was, place] : was.filter((p) => p !== place)))
  publishLive(place)
  for (const l of [...listeners]) l()
}

/** Whether a place's layout is locked, for what draws the tick. */
export function useLayoutLocked(place: string): boolean {
  return useSyncExternalStore(subscribe, () => layoutLocked(place), () => false)
}

/** THE ONE WAY A BOARD CHANGES OUTSIDE EDIT MODE. Reads the lock now; applies an engine edit to the operator's own
 *  board as the library holds it; says what it did with Undo. Returns the board as it now is, or null where nothing
 *  changed, having said why where the operator asked for something that was refused. */
function liveChange(place: string, edit: (board: Board, ctx: EditContext) => EditResult, at: BoardEditAt, said: () => string): Board | null {
  const host = hosts.get(place)
  if (!host || session || isFactoryBoardId(host.current.id) || at.region !== 'canvas' || layoutLocked(place)) return null
  const lock = gestureLock(place)
  if (lock) {
    refuseLocked(lock)
    return null
  }
  let before: Board | null = null
  let out: EditResult | null = null
  const saved = editOwnBoard(host.home, host.current.id, (b, ctx) => {
    before = b
    return (out = edit(b, at.canvas ? { ...ctx, canvas: at.canvas } : ctx))
  })
  const res = out as EditResult | null
  if (!res || !before) return null
  if (!res.ok) {
    if (res.reason !== 'unchanged') pushToast(refusalLine(res.reason), 'info')
    return null
  }
  if (!saved) return null
  const snapshot: Board = before
  const { home } = host
  const id = res.board.id
  pushToast(said(), 'info', BOARD_UNDO_MS, {
    actionLabel: t('boards.toast.undo'),
    action: () => {
      // The lock is read when Undo is pressed, as for every line's Undo.
      const now = gestureLock(place)
      if (now === 'armed') return heldWhileArmed()
      if (now) return refuseLocked(now)
      editOwnBoard(home, id, (b, ctx) => restoreBoard(b, snapshot, ctx))
    },
  })
  return res.board
}

/** A dry run outside edit mode: the engine asked, nothing changed and nothing said. */
function liveDry(place: string, edit: (board: Board, ctx: EditContext) => EditResult, at: BoardEditAt): EditResult | null {
  const host = hosts.get(place)
  if (!host || session || isFactoryBoardId(host.current.id) || at.region !== 'canvas' || layoutLocked(place) || gestureLock(place)) return null
  const b = boardLibraryState().library.homes[host.home]?.boards.find((x) => x.id === host.current.id) ?? host.current
  return edit(b, { ...boardEditContext(host.home), ...(at.canvas ? { canvas: at.canvas } : {}) })
}

function liveGestures(place: string, home: HomeId, paused: boolean): PanelGestures {
  const nameAt = (key: string) => nameOf(itemsOf(hosts.get(place)?.current).find((i) => i.key === key)?.widget ?? key)
  return {
    place,
    paused,
    nameOf,
    // Only a panel of the board is carried outside edit mode: nothing is added there (the palette is edit mode's).
    move: (source, target, at, dry) => {
      if (source.kind !== 'panel') return false
      const edit = (b: Board, ctx: EditContext) => moveWidget(b, source.key, target, ctx, at.tier, at.region)
      if (dry) return liveDry(place, edit, at)?.ok === true
      return liveChange(place, edit, at, () => (target.to === 'swap' ? t('boardEdit.said.swapped', { name: nameAt(source.key), other: nameAt(target.anchor) }) : t('boardEdit.said.moved', { name: nameAt(source.key) }))) != null
    },
    resize: (key, by, at, opts) => {
      const edit = (b: Board, ctx: EditContext) => resizePanel(b, key, by, ctx, at.tier, at.region, opts?.line === true)
      if (opts?.dry) {
        const res = liveDry(place, edit, at)
        return res?.ok ? outcomeOf(res.board, key, by, at, home) : null
      }
      const done = liveChange(place, edit, at, () => t('boardEdit.live.resized', { name: nameAt(key) }))
      return done ? outcomeOf(done, key, by, at, home) : null
    },
    sizeOf: (key, at) => {
      const b = hosts.get(place)?.current
      return b ? panelSize(b, key, boardEditContext(home), at.tier, at.region) : null
    },
    sayPaused: () => {
      const lock = gestureLock(place)
      if (lock) refuseLocked(lock)
    },
  }
}

const liveNow = new Map<string, { paused: boolean; home: HomeId; gestures: PanelGestures }>()

/** Say what a place offers outside edit mode now (see the header): the same object while nothing about it changed. */
function publishLive(place: string): void {
  const host = hosts.get(place)
  const offered = host != null && !isFactoryBoardId(host.current.id) && !layoutLocked(place)
  if (!offered) {
    liveNow.delete(place)
    return setLiveGestures(place, null)
  }
  const paused = gestureLock(place) != null
  const was = liveNow.get(place)
  if (was && was.paused === paused && was.home === host.home) return setLiveGestures(place, was.gestures)
  const next = { paused, home: host.home, gestures: liveGestures(place, host.home, paused) }
  liveNow.set(place, next)
  setLiveGestures(place, next.gestures)
}

// A transmission beginning or ending, TX armed or not, a contest's lock: what every place offers is said again.
subscribePlaceLocks(() => {
  for (const place of hosts.keys()) publishLive(place)
})

// ── THE SCREEN'S SIDE ──────────────────────────────────────────────────────────────────────────────────────────

/** The board control's side: what its place shows now. Told on every render of it. */
export function setBoardEditHost(host: BoardEditHost): void {
  const was = hosts.get(host.place)?.current
  hosts.set(host.place, host)
  publishLive(host.place)
  const s = session
  if (!s || s.place !== host.place) return
  // What the layer is told of the board (what the palette marks as on it, a placement's options) is read off the
  // board on screen: said again when that board is another object.
  if (was !== host.current && host.current.id === s.boardId && host.current.name === s.name) return publish()
  // The board changed under edit mode by another hand (a line's Undo, a delete, a pick in another window): the steps
  // begin again from the board now on screen.
  if (host.current.id !== s.boardId) set({ ...s, boardId: host.current.id, name: host.current.name, history: startHistory(host.current), selected: null })
  else if (host.current.name !== s.name) set({ ...s, name: host.current.name })
}

/** The board control left the screen. Edit mode of its place ends, unless the control is back at once (a re-mount). */
export function clearBoardEditHost(place: string, host?: BoardEditHost): void {
  if (host && hosts.get(place) !== host) return
  hosts.delete(place)
  publishLive(place)
  queueMicrotask(() => {
    if (!hosts.has(place) && session?.place === place) set(null)
  })
}

/** The edit bar's row is on screen (shell/ShellBars): only then can a board be edited in this window. */
export function mountBoardEditBar(): () => void {
  bars++
  for (const l of [...listeners]) l()
  return () => {
    bars--
    for (const l of [...listeners]) l()
    queueMicrotask(() => {
      if (bars === 0 && session) set(null)
    })
  }
}

function subscribe(l: () => void): () => void {
  listeners.add(l)
  return () => {
    listeners.delete(l)
  }
}

/** Edit mode as it is now, or null. */
export function useBoardEditSession(): BoardEditSession | null {
  return useSyncExternalStore(subscribe, () => session, () => null)
}

/** Whether this window can edit a board at all (it has the row the edit bar stands in). */
export function useCanEditBoards(): boolean {
  return useSyncExternalStore(subscribe, () => bars > 0, () => false)
}

/** Whether a place's board is the one being edited. */
export function boardEditPlace(): string | null {
  return session?.place ?? null
}

/**
 * Begin editing the board a place shows. Refused, with the lock's line, on the air, under a contest's lock and while
 * TX is armed.
 * `from`: the control that asked, which gets the keyboard back on Done.
 */
export function enterBoardEdit(place: string, from?: HTMLElement | null): boolean {
  const host = hosts.get(place)
  // An operating screen's board, factory or the operator's own; on a free place only a board of the operator's own
  // (a free place's stock boards are its screen's, with rules of their own).
  if (!host || bars === 0 || (!isOperatingFrame(host.current.frame) && isFactoryBoardId(host.current.id) && !host.factoryEditable)) return false
  const lock = gestureLock(place)
  if (lock) {
    refuseLocked(lock)
    return false
  }
  returnTo = from ?? null
  set({ place, home: host.home, frame: host.current.frame, boardId: host.current.id, name: host.current.name, history: startHistory(host.current), selected: null, tier: null, lock: null, said: { text: t('boardEdit.said.entered'), n: 1 }, palette: false, reveal: null, narrowed: null })
  return true
}

/** Done. Nothing to save (changes are saved as they are made); the keyboard goes back to where edit mode was asked for. */
export function leaveBoardEdit(): void {
  if (!session) return
  set(null)
  const el = returnTo
  returnTo = null
  if (el?.isConnected) el.focus({ preventScroll: true })
}

// A double-click on a panel's title bar asks for edit mode (features/boards/BoardCanvas): begun here, where it is
// refused on the air and under a contest's lock like the menu's own entry.
onArrangeRequest((place) => void enterBoardEdit(place))

export function __resetBoardEditForTests(): void {
  session = null
  returnTo = null
  bars = 0
  for (const place of [...hosts.keys(), ...liveNow.keys()]) setLiveGestures(place, null)
  hosts.clear()
  liveNow.clear()
  setBoardEditApi(null)
}
