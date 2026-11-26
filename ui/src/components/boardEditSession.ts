// EDIT MODE — the one board a window is editing, the steps taken since it began, and every change edit mode makes.
// One per window (module state, listeners, useSyncExternalStore). The board control starts it (components/
// BoardControl, "Edit this board"); the edit bar (components/BoardEditBar) and the edit layer over the board
// (features/boards/BoardEditLayer, through features/boards/boardEditMode) ask it for changes.
//
// WHAT IT GUARANTEES
//   · NOTHING IS APPLIED ON THE AIR, OR WHILE A CONTEST HOLDS THE BOARDS, AND THE LOCK IS READ WHEN THE BUTTON IS
//     PRESSED. Every change here, the layer's (remove, a width or a height step, the head's height), the bar's
//     (Undo, Redo, Revert, one arrangement for every size) and a removal's Undo line, goes through one function
//     that reads the place's lock at that moment (features/widgets/boardLocks) and refuses with the lock's own
//     line. Edit mode cannot begin under a lock; one that begins during it pauses the handles and ends nothing.
//     So no head changes above a transmit strip under a transmission, by any route out of edit mode.
//   · EVERY CHANGE IS THE EDIT ENGINE'S, THROUGH THE GATE (features/boards/boardEdit). Nothing here builds a board
//     by hand, so nothing here can name the transmit strip or the dock, put a sender on a free board, or take the
//     radio line off a board: the engine refuses, and the refusal is said in one line.
//   · A FACTORY BOARD IS NEVER CHANGED: the first change makes the operator's own board from the board on screen
//     (components/boardActions `makeOwnBoard`), shows it and says so with Undo, and edit mode carries on with it.
//   · CHANGES ARE SAVED AS THEY ARE MADE. Leaving asks nothing. Undo and Redo walk the steps of this visit; Revert
//     puts the board back as edit mode found it, as one more step. A board switched from under edit mode (a line's
//     Undo, another window's delete) starts the steps again from the board now on screen.
//   · IT ENDS WHEN THE SCREEN GOES. The board control that hosts it leaving the screen (an area click, a rig mode
//     change) ends edit mode; the keyboard goes back to the control that started it on Done.
//   · IT KEYS NOTHING. No import here reaches a transmit command.
import { useSyncExternalStore } from 'react'
import { t } from '../i18n'
import { pushToast } from '../toast'
import {
  pushEdit,
  redoEdit,
  removeWidget,
  resizeColumnOf,
  resizeStack,
  restoreBoard,
  revertEdits,
  setHeadFill,
  startHistory,
  undoEdit,
  useEverywhere,
  type EditContext,
  type EditHistory,
  type EditRefusal,
  type EditResult,
} from '../features/boards/boardEdit'
import { setBoardEditApi, type BoardEditApi, type BoardEditAt } from '../features/boards/boardEditMode'
import type { BoardTier } from '../features/boards/boardGrid'
import { isFactoryBoardId, type Board } from '../features/boards/boardSchema'
import { isOperatingFrame, type FrameId } from '../features/boards/frames'
import type { HomeId } from '../features/boards/homes'
import { placeLock, subscribePlaceLocks, type BoardLock } from '../features/widgets/boardLocks'
import { widgetById } from '../features/widgets/registry'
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
  lock: BoardLock
  /** The live region's line, and a count that makes a repeated line a new one. */
  said: { text: string; n: number }
}

let session: BoardEditSession | null = null
let returnTo: HTMLElement | null = null
let bars = 0
const hosts = new Map<string, BoardEditHost>()
const listeners = new Set<() => void>()

const nameOf = (widget: string): string => widgetById(widget)?.title ?? widget

function publish(): void {
  const s = session
  const api: BoardEditApi | null = s
    ? {
        frame: s.frame,
        paused: s.lock != null,
        selected: s.selected,
        nameOf,
        select: selectInBoardEdit,
        remove: removeInBoardEdit,
        widen: (key, units, at) => void change((b, ctx) => resizeColumnOf(b, key, units, ctx, at.tier, at.region), at, () => (units > 0 ? t('boardEdit.said.wider', { name: nameOf(key) }) : t('boardEdit.said.narrower', { name: nameOf(key) }))),
        heighten: (key, steps, at) => void change((b, ctx) => resizeStack(b, key, steps, ctx, at.tier, at.region), at, () => (steps > 0 ? t('boardEdit.said.taller', { name: nameOf(key) }) : t('boardEdit.said.shorter', { name: nameOf(key) }))),
        headFill: (tier, em) => void change((b, ctx) => setHeadFill(b, tier, em, ctx), undefined, () => t('boardEdit.said.head')),
        undo: undoBoardEdit,
        redo: redoBoardEdit,
        arranging: (tier) => {
          if (session && session.tier !== tier) set({ ...session, tier })
        },
      }
    : null
  setBoardEditApi(api)
  for (const l of [...listeners]) l()
}

function set(next: BoardEditSession | null): void {
  session = next
  publish()
}

function say(text: string): void {
  if (session) set({ ...session, said: { text, n: session.said.n + 1 } })
}

/** A refusal in the operator's words. */
function refusalLine(reason: EditRefusal): string {
  switch (reason) {
    case 'no-room':
      return t('boardEdit.refused.noRoom')
    case 'limit':
      return t('boardEdit.refused.limit')
    case 'rigid':
      return t('boardEdit.refused.rigid')
    case 'permanent':
      return t('boardEdit.refused.permanent')
    case 'head':
      return t('boardEdit.refused.head')
    case 'unchanged':
      return t('boardEdit.refused.unchanged')
    default:
      return t('boardEdit.refused.other')
  }
}

// The place's lock, as the screen writes it: the handles pause and resume with it.
subscribePlaceLocks(() => {
  if (!session) return
  const lock = placeLock(session.place)
  if (lock !== session.lock) set({ ...session, lock, said: lock ? { text: lock === 'air' ? t('boardEdit.paused.air') : lockedReason(lock), n: session.said.n + 1 } : session.said })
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
  const lock = placeLock(s.place)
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

export function selectInBoardEdit(key: string | null): void {
  if (session && session.selected !== key) set({ ...session, selected: key })
}

/** Take a widget off the board being edited, with a line that puts it back. */
export function removeInBoardEdit(key: string): void {
  const s = session
  const host = s ? hosts.get(s.place) : undefined
  if (!s || !host) return
  const name = nameOf(key)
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
      // Still in edit mode on this board: one more step, through the one way a board changes here.
      if (session?.place === place && session.boardId === after.id) return void change((b, ctx) => restoreBoard(b, snapshot, ctx), undefined, () => t('boardEdit.said.undone'))
      // Edit mode has ended: the lock is read now, as for every line's Undo.
      const lock = placeLock(place)
      if (lock) return refuseLocked(lock)
      editOwnBoard(home, after.id, (b, ctx) => restoreBoard(b, snapshot, ctx))
    },
  })
}

// ── THE SCREEN'S SIDE ──────────────────────────────────────────────────────────────────────────────────────────

/** The board control's side: what its place shows now. Told on every render of it. */
export function setBoardEditHost(host: BoardEditHost): void {
  hosts.set(host.place, host)
  const s = session
  if (!s || s.place !== host.place) return
  // The board changed under edit mode by another hand (a line's Undo, a delete, a pick in another window): the steps
  // begin again from the board now on screen.
  if (host.current.id !== s.boardId) set({ ...s, boardId: host.current.id, name: host.current.name, history: startHistory(host.current), selected: null })
  else if (host.current.name !== s.name) set({ ...s, name: host.current.name })
}

/** The board control left the screen. Edit mode of its place ends, unless the control is back at once (a re-mount). */
export function clearBoardEditHost(place: string, host?: BoardEditHost): void {
  if (host && hosts.get(place) !== host) return
  hosts.delete(place)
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
 * Begin editing the board a place shows. Refused, with the lock's line, on the air and under a contest's lock.
 * `from`: the control that asked, which gets the keyboard back on Done.
 */
export function enterBoardEdit(place: string, from?: HTMLElement | null): boolean {
  const host = hosts.get(place)
  if (!host || bars === 0 || !isOperatingFrame(host.current.frame)) return false
  const lock = placeLock(place)
  if (lock) {
    refuseLocked(lock)
    return false
  }
  returnTo = from ?? null
  set({ place, home: host.home, frame: host.current.frame, boardId: host.current.id, name: host.current.name, history: startHistory(host.current), selected: null, tier: null, lock: null, said: { text: t('boardEdit.said.entered'), n: 1 } })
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

export function __resetBoardEditForTests(): void {
  session = null
  returnTo = null
  bars = 0
  hosts.clear()
  setBoardEditApi(null)
}
