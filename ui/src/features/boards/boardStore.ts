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
//   · WHAT A NEWER BUILD WROTE IS KEPT, NOT ERASED. A board of a version above this build's is
//     carried through every save untouched, and a whole record written by a newer build is never
//     overwritten: a downgrade and an upgrade back lose nothing.
//   · WHAT A LOAD DID NOT KEEP IS HANDED BACK, PER FRAME (`lost`): the widgets and names the gate
//     dropped from the boards it loaded, and how many stored boards it did not load at all. The
//     record on disk still holds them until the next save, so a caller can say so, or keep the
//     old record, before that save makes the loss permanent.
//   · NO WINDOW SIZE IS STORED, SO NONE GOES STALE. A layout is whole tracks and weights; what a
//     given window can show of it is worked out when it is drawn (boardGrid `resolveLayout`) and
//     never written back, so a board arranged on a wide window comes back whole on one.
//   · Factory boards are code. They are never written here; the record only remembers that one is
//     the frame's current board, by its `factory:` id.
import { surfaceGet, surfaceSet } from '../windowScope'
import { BOARD_SCHEMA_VERSION, coerceBoard, isFactoryBoardId, type Board, type BoardCatalog } from './boardSchema'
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

function isNewerBoard(raw: unknown): boolean {
  return isObject(raw) && typeof raw.v === 'number' && Number.isInteger(raw.v) && raw.v > BOARD_SCHEMA_VERSION
}

/** What a read did not keep of one frame's stored boards. */
export interface FrameLoss {
  /** Widget ids dropped from boards that loaded (boardSchema `CoercedBoard.dropped`). */
  dropped: string[]
  /** Names not kept as written in boards that loaded (`CoercedBoard.droppedKeys`). */
  droppedKeys: string[]
  /** Stored boards that did not load and are not carried: refused by the gate, filed under
   *  another frame, a second board with one id, or past the frame's cap. */
  boards: number
}
export type BoardStoreLoss = Partial<Record<FrameId, FrameLoss>>

/** A valid store from any input, and what was lost in making it (see the header). */
export function coerceBoardStore(raw: unknown, catalog: BoardCatalog): { store: BoardStore; lost: BoardStoreLoss } {
  const out = emptyBoardStore()
  const lost: BoardStoreLoss = {}
  if (!isObject(raw) || raw.v !== BOARD_STORE_VERSION || !isObject(raw.frames)) return { store: out, lost }
  for (const frame of FRAME_IDS) {
    const src = raw.frames[frame]
    if (!isObject(src)) continue
    const boards: Board[] = []
    const kept: unknown[] = []
    const ids = new Set<string>()
    const dropped = new Set<string>()
    const droppedKeys = new Set<string>()
    let notLoaded = 0
    // The boards, then what an earlier build could not read and carried: a carried board this build
    // CAN read is a board again, which is how one written by a newer build comes back after the upgrade.
    const stored = [...(Array.isArray(src.boards) ? src.boards.slice(0, MAX_BOARDS_PER_FRAME * 4) : []), ...(Array.isArray(src.kept) ? src.kept.slice(0, MAX_KEPT) : [])]
    for (const item of stored) {
      const res = coerceBoard(item, catalog)
      if (!res.ok) {
        // Carried only where a NEWER build wrote it: a whole-number version above this build's. Anything
        // else this build cannot read (no version, an older one, a fraction) has no reader coming.
        if (res.reason === 'version' && isNewerBoard(item) && kept.length < MAX_KEPT && JSON.stringify(item).length <= MAX_KEPT_CHARS) kept.push(item)
        else notLoaded++
        continue
      }
      if (res.board.frame !== frame || ids.has(res.board.id) || boards.length >= MAX_BOARDS_PER_FRAME) {
        notLoaded++
        continue
      }
      ids.add(res.board.id)
      boards.push(res.board)
      for (const d of res.dropped) dropped.add(d)
      for (const k of res.droppedKeys) droppedKeys.add(k)
    }
    notLoaded += Math.max(0, (Array.isArray(src.boards) ? src.boards.length : 0) - MAX_BOARDS_PER_FRAME * 4)
    if (dropped.size > 0 || droppedKeys.size > 0 || notLoaded > 0) lost[frame] = { dropped: [...dropped].sort(), droppedKeys: [...droppedKeys].sort(), boards: notLoaded }
    const entry: FrameBoards = { boards }
    if (typeof src.active === 'string' && (ids.has(src.active) || isFactoryBoardId(src.active))) entry.active = src.active
    if (kept.length > 0) entry.kept = kept
    if (boards.length > 0 || entry.active != null || entry.kept) out.frames[frame] = entry
  }
  return { store: out, lost }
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
 *  it and `saveBoardStore` will not replace it. `lost`: what the read did not keep, per frame; the
 *  record on disk still has it until the next `saveBoardStore`. */
export function loadBoardStore(catalog: BoardCatalog): { store: BoardStore; newer: boolean; lost: BoardStoreLoss } {
  const raw = readRaw()
  return { ...coerceBoardStore(raw, catalog), newer: isNewer(raw) }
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
