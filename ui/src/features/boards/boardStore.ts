// THE BOARDS A WINDOW KEEPS — persistence, per window. One record holds, for each frame, the
// boards the operator made there and which board that frame shows.
//
// WHAT THIS MODULE GUARANTEES
//   · PER WINDOW. The record is keyed by the surface (features/windowScope): a torn-off window
//     opens on the main window's boards and keeps its own from its first change, and two windows
//     never write each other's.
//   · EVERYTHING READ IS COERCED (features/boards/boardSchema `coerceBoard`): a board with widgets
//     this build lacks loses those widgets, one that names a transmit control is not loaded at all,
//     junk reads as "no boards". A board filed under a frame other than its own is dropped.
//   · WHAT THIS BUILD CANNOT READ IS KEPT, NOT ERASED. A board of a version with no reader here is
//     carried through every save untouched, and a whole record written by a newer build is never
//     overwritten: a downgrade and an upgrade back lose nothing.
//   · NO WINDOW SIZE IS STORED, SO NONE GOES STALE. A layout is whole tracks and weights; what a
//     given window can show of it is worked out when it is drawn (boardGrid `resolveLayout`) and
//     never written back, so a board arranged on a wide window comes back whole on one.
//   · Factory boards are code. They are never written here; the record only remembers that one is
//     the frame's current board, by its `factory:` id.
import { surfaceGet, surfaceSet } from '../windowScope'
import { coerceBoard, type Board, type BoardCatalog } from './boardSchema'
import { FRAME_IDS, type FrameId } from './frames'

/** One record for every frame, per window. */
const BOARDS_KEY = 'nexus.boards'

export const BOARD_STORE_VERSION = 1
/** The most boards one frame keeps. */
export const MAX_BOARDS_PER_FRAME = 24
/** The most unread boards (see the header) one frame carries, and the largest one it will carry. */
const MAX_KEPT = 24
const MAX_KEPT_CHARS = 64 * 1024

export interface FrameBoards {
  /** The id of the board this frame shows: one of `boards`, or a factory board's. Absent is the
   *  frame's first factory board. */
  active?: string
  boards: Board[]
  /** Boards of a version this build cannot read, exactly as they were stored. */
  kept?: unknown[]
}

export interface BoardStore {
  v: typeof BOARD_STORE_VERSION
  frames: Partial<Record<FrameId, FrameBoards>>
}

export function emptyBoardStore(): BoardStore {
  return { v: BOARD_STORE_VERSION, frames: {} }
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** Whether a stored record was written by a build newer than this one. */
function isNewer(raw: unknown): boolean {
  return isObject(raw) && typeof raw.v === 'number' && raw.v > BOARD_STORE_VERSION
}

/** A valid store from any input (see the header). */
export function coerceBoardStore(raw: unknown, catalog: BoardCatalog): BoardStore {
  const out = emptyBoardStore()
  if (!isObject(raw) || raw.v !== BOARD_STORE_VERSION || !isObject(raw.frames)) return out
  for (const frame of FRAME_IDS) {
    const src = raw.frames[frame]
    if (!isObject(src)) continue
    const boards: Board[] = []
    const kept: unknown[] = []
    const ids = new Set<string>()
    for (const item of Array.isArray(src.boards) ? src.boards.slice(0, MAX_BOARDS_PER_FRAME * 4) : []) {
      const res = coerceBoard(item, catalog)
      if (!res.ok) {
        if (res.reason === 'version' && kept.length < MAX_KEPT && JSON.stringify(item).length <= MAX_KEPT_CHARS) kept.push(item)
        continue
      }
      if (res.board.frame !== frame || ids.has(res.board.id) || boards.length >= MAX_BOARDS_PER_FRAME) continue
      ids.add(res.board.id)
      boards.push(res.board)
    }
    for (const item of Array.isArray(src.kept) ? src.kept : []) {
      // Still unreadable: still carried. One this build can read now would have been in `boards`.
      if (kept.length < MAX_KEPT && isObject(item) && !coerceBoard(item, catalog).ok && JSON.stringify(item).length <= MAX_KEPT_CHARS) kept.push(item)
    }
    const entry: FrameBoards = { boards }
    if (typeof src.active === 'string' && (ids.has(src.active) || /^factory:[a-z0-9][a-z0-9_-]{0,47}$/.test(src.active))) entry.active = src.active
    if (kept.length > 0) entry.kept = kept
    if (boards.length > 0 || entry.active != null || entry.kept) out.frames[frame] = entry
  }
  return out
}

function readRaw(): unknown {
  const text = surfaceGet(BOARDS_KEY)
  if (text == null) return null
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

/** This window's boards. `newer`: the record on disk is a newer build's, so nothing is read from
 *  it and `saveBoardStore` will not replace it. */
export function loadBoardStore(catalog: BoardCatalog): { store: BoardStore; newer: boolean } {
  const raw = readRaw()
  return { store: coerceBoardStore(raw, catalog), newer: isNewer(raw) }
}

/** Write this window's boards. Returns false, having written nothing, where the record on disk is a
 *  newer build's. */
export function saveBoardStore(store: BoardStore): boolean {
  if (isNewer(readRaw())) return false
  surfaceSet(BOARDS_KEY, JSON.stringify(store))
  return true
}

/**
 * The board a frame shows: the stored choice where it still exists (among the operator's boards,
 * then the factory boards), else the first factory board, else the operator's first, else none.
 * Never a board of another frame.
 */
export function activeBoard(store: BoardStore, frame: FrameId, factory: readonly Board[]): Board | null {
  const own = store.frames[frame]
  const stock = factory.filter((b) => b.frame === frame)
  const all = [...(own?.boards ?? []), ...stock]
  return all.find((b) => b.id === own?.active) ?? stock[0] ?? own?.boards[0] ?? null
}
