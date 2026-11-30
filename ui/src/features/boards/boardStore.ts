// THE BOARDS THE OPERATOR KEEPS, AND THE BOARD EACH PLACE SHOWS — persistence, in two records.
//
//   the LIBRARY  every board the operator made, filed by home (features/boards/homes). ONE for the station's
//                windows: durable (features/durableStore: in ui-state.json, beside the settings, in the backup).
//   the PLACES   which board each place on screen shows (an operating screen, Conditions, the side stage, a
//                section, a board's own window). PER WINDOW (features/windowScope), like every other choice of
//                what a window shows, AND PER LAYOUT (features/layout): Full and Simple each remember their own
//                boards, so a switch of layout writes nothing here and switching back shows what was left.
//                Full's record is the key as it always was; the library is one for both.
//
// WHAT THIS MODULE GUARANTEES
//   · EVERYTHING READ IS COERCED (features/boards/boardSchema `coerceBoard`, with the home it is filed under):
//     a board with widgets this build lacks loses those widgets, one that names a transmit control is not
//     loaded at all, junk reads as "no boards". A board filed under a home of another frame is dropped: a
//     home's frame comes from code (homes `homeFrame`), so no record can file a transmitting board under a
//     free home or the other way round.
//   · WHAT A NEWER BUILD WROTE IS KEPT, NOT ERASED. A board of a version above this build's is carried through
//     every save untouched, and a whole library written by a newer build is never overwritten: a downgrade and
//     an upgrade back lose nothing.
//   · WHAT A LOAD DID NOT KEEP IS HANDED BACK, PER HOME (`lost`): the widgets and names the gate dropped from
//     the boards it loaded, and how many stored boards it did not load at all. The record on disk still holds
//     them until the next save, so a caller can say so before that save makes the loss permanent.
//   · NO WINDOW SIZE IS STORED, SO NONE GOES STALE. A layout is whole tracks and weights; what a given window
//     can show of it is worked out when it is drawn (boardGrid `resolveLayout`) and never written back. Every
//     weight, span, track count and head height is clamped by the gate on every load.
//   · A PLACE REMEMBERS AN ID, NEVER A BOARD. `boardInUse` answers a board of the place's own home or one of
//     the factory boards it is handed for that home, else the home's first factory board: a stale, foreign or
//     made-up id shows the factory board, never nothing and never another home's board.
//   · Factory boards are code. They are never written here; a place only remembers one by its `factory:` id.
//   · THE RECORD BEFORE THIS ONE (version 1: one record per window, filed by frame, `nexus.boards`) was never
//     written by the app. Where one exists (a test machine) and there is no library yet, it is read as the
//     library, its frames as the homes of the same names, and it is never written or deleted.
import { durableGet, durableSet } from '../durableStore'
import { currentLayout, layoutKey, type Layout } from '../layout'
import { surfaceGet, surfaceSet } from '../windowScope'
import { BOARD_SCHEMA_VERSION, coerceBoard, isFactoryBoardId, type Board, type BoardCatalog } from './boardSchema'
import type { FrameId } from './frames'
import { HOME_IDS, FREE_HOME_ID, homeFrame, isHomeId, type HomeId } from './homes'

/** The library: one record, durable, shared by the station's windows. */
export const BOARD_LIBRARY_KEY = 'nexus.boards.library'
/** The places: one record per window and per layout (`boardPlacesKey`). This is Full's, as it always was. */
export const BOARD_PLACES_KEY = 'nexus.boards.place'
/** The places' key for a layout (features/layout `layoutKey`). */
export const boardPlacesKey = (layout: Layout = currentLayout()): string => layoutKey(BOARD_PLACES_KEY, layout)
/** The record before the library (see the header): read where there is no library, never written. */
const LEGACY_KEY = 'nexus.boards'

export const BOARD_STORE_VERSION = 2
const BOARD_PLACES_VERSION = 1
/** The most boards one home keeps. */
export const MAX_BOARDS_PER_HOME = 24
/** The most unread boards (see the header) one home carries, and the largest one it will carry. */
const MAX_KEPT = 24
const MAX_KEPT_CHARS = 64 * 1024
/** The most places one window remembers. */
const MAX_PLACES = 64

export interface HomeBoards {
  boards: Board[]
  /** Boards of a version this build cannot read, exactly as they were stored. */
  kept?: unknown[]
}

export interface BoardLibrary {
  v: typeof BOARD_STORE_VERSION
  homes: Partial<Record<HomeId, HomeBoards>>
}

export function emptyBoardLibrary(): BoardLibrary {
  return { v: BOARD_STORE_VERSION, homes: {} }
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** Whether a stored library was written by a build newer than this one. */
function isNewer(raw: unknown): boolean {
  return isObject(raw) && typeof raw.v === 'number' && raw.v > BOARD_STORE_VERSION
}

function isNewerBoard(raw: unknown): boolean {
  return isObject(raw) && typeof raw.v === 'number' && Number.isInteger(raw.v) && raw.v > BOARD_SCHEMA_VERSION
}

/** What a read did not keep of one home's stored boards. */
export interface HomeLoss {
  /** Widget ids dropped from boards that loaded (boardSchema `CoercedBoard.dropped`). */
  dropped: string[]
  /** Names not kept as written in boards that loaded (`CoercedBoard.droppedKeys`). */
  droppedKeys: string[]
  /** Stored boards that did not load and are not carried: refused by the gate, filed under a home of another
   *  frame, a second board with one id, or past the home's cap. */
  boards: number
}
export type BoardLibraryLoss = Partial<Record<HomeId, HomeLoss>>

/** The factory boards' ids for a frame, where the caller has them: a stored `base` that is none of them is dropped. */
export type FactoryIds = (frame: FrameId) => readonly string[]

/** A valid library from any input, and what was lost in making it (see the header). A version-1 record's frames
 *  are read as the homes of the same names. */
export function coerceBoardLibrary(raw: unknown, catalog: BoardCatalog, factoryIds?: FactoryIds): { library: BoardLibrary; lost: BoardLibraryLoss } {
  const out = emptyBoardLibrary()
  const lost: BoardLibraryLoss = {}
  if (!isObject(raw)) return { library: out, lost }
  const filed = raw.v === BOARD_STORE_VERSION ? raw.homes : raw.v === 1 ? raw.frames : null
  if (!isObject(filed)) return { library: out, lost }
  for (const home of HOME_IDS) {
    const src = filed[home]
    if (!isObject(src)) continue
    const frame = homeFrame(home)
    const boards: Board[] = []
    const kept: unknown[] = []
    const ids = new Set<string>()
    const dropped = new Set<string>()
    const droppedKeys = new Set<string>()
    let notLoaded = 0
    // The boards, then what an earlier build could not read and carried: a carried board this build CAN read is
    // a board again, which is how one written by a newer build comes back after the upgrade.
    const stored = [...(Array.isArray(src.boards) ? src.boards.slice(0, MAX_BOARDS_PER_HOME * 4) : []), ...(Array.isArray(src.kept) ? src.kept.slice(0, MAX_KEPT) : [])]
    for (const item of stored) {
      const res = coerceBoard(item, catalog, { home, factoryIds })
      if (!res.ok) {
        // Carried only where a NEWER build wrote it: a whole-number version above this build's. Anything else
        // this build cannot read (no version, an older one, a fraction) has no reader coming.
        if (res.reason === 'version' && isNewerBoard(item) && kept.length < MAX_KEPT && JSON.stringify(item).length <= MAX_KEPT_CHARS) kept.push(item)
        else notLoaded++
        continue
      }
      if (res.board.frame !== frame || ids.has(res.board.id) || boards.length >= MAX_BOARDS_PER_HOME) {
        notLoaded++
        continue
      }
      ids.add(res.board.id)
      boards.push(res.board)
      for (const d of res.dropped) dropped.add(d)
      for (const k of res.droppedKeys) droppedKeys.add(k)
    }
    notLoaded += Math.max(0, (Array.isArray(src.boards) ? src.boards.length : 0) - MAX_BOARDS_PER_HOME * 4)
    if (dropped.size > 0 || droppedKeys.size > 0 || notLoaded > 0) lost[home] = { dropped: [...dropped].sort(), droppedKeys: [...droppedKeys].sort(), boards: notLoaded }
    const entry: HomeBoards = { boards }
    if (kept.length > 0) entry.kept = kept
    if (boards.length > 0 || entry.kept) out.homes[home] = entry
  }
  return { library: out, lost }
}

function parse(text: string | null): unknown {
  if (text == null) return null
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

/** The library as stored: the durable record, or, where there is none, the record before it (see the header). */
function readLibraryRaw(): { raw: unknown; legacy: boolean; stored: boolean } {
  const text = durableGet(BOARD_LIBRARY_KEY)
  if (text != null) return { raw: parse(text), legacy: false, stored: true }
  const before = surfaceGet(LEGACY_KEY)
  return { raw: parse(before), legacy: true, stored: before != null }
}

/** Whether what is stored reads as a library of a version this build knows: an object with its homes. */
function isLibraryRecord(raw: unknown): boolean {
  return isObject(raw) && (raw.v === BOARD_STORE_VERSION ? isObject(raw.homes) : raw.v === 1 && isObject(raw.frames))
}

/** Every board id filed under a home in WHAT IS STORED, whether this build read the board or not: the boards it
 *  drew, the ones it left out (malformed, of another frame, past the limit) and the ones a newer build wrote and
 *  this one carries. For a caller that must not treat a board as gone while it is still on disk. `[]` where nothing
 *  is stored, or nothing under that home. NULL where the stored record cannot be listed whole: a newer build's
 *  library, something that is not a library, a home that is not a record, a list that is not a list, or an entry with
 *  no id of its own. */
export function storedBoardIds(home: HomeId): string[] | null {
  const { raw, stored } = readLibraryRaw()
  if (!stored) return []
  if (isNewer(raw) || !isLibraryRecord(raw) || !isObject(raw)) return null
  const filed = raw.v === BOARD_STORE_VERSION ? raw.homes : raw.frames
  const src = isObject(filed) ? filed[home] : undefined
  if (src === undefined) return []
  if (!isObject(src)) return null
  const ids: string[] = []
  for (const list of [src.boards, src.kept]) {
    if (list === undefined) continue
    if (!Array.isArray(list)) return null
    for (const item of list) {
      if (!isObject(item) || typeof item.id !== 'string') return null
      ids.push(item.id)
    }
  }
  return ids
}

/** The library. `newer`: the record on disk is a newer build's, so nothing is read from it and
 *  `saveBoardLibrary` will not replace it. `lost`: what the read did not keep, per home; the record on disk
 *  still has it until the next `saveBoardLibrary`. */
export function loadBoardLibrary(catalog: BoardCatalog, factoryIds?: FactoryIds): { library: BoardLibrary; newer: boolean; unreadable: boolean; lost: BoardLibraryLoss } {
  const { raw, stored } = readLibraryRaw()
  const newer = isNewer(raw)
  // `unreadable`: something IS stored and it is not a library this build can read (cut short, not a library, an
  // unknown version). The library answered is then empty because nothing was read, not because there are no boards:
  // a caller that acts on "these are all the boards there are" must not act on it.
  return { ...coerceBoardLibrary(raw, catalog, factoryIds), newer, unreadable: stored && !newer && !isLibraryRecord(raw) }
}

/** Write the library. Returns false, having written nothing, where the record on disk is a newer build's. */
export function saveBoardLibrary(library: BoardLibrary): boolean {
  if (isNewer(parse(durableGet(BOARD_LIBRARY_KEY)))) return false
  durableSet(BOARD_LIBRARY_KEY, JSON.stringify(library))
  return true
}

// ── THE PLACES ───────────────────────────────────────────────────────────────────────────────────────────────

/** The places that are not a home's own screen: Conditions and the side stage (the free library). A board's own
 *  window is `window:<board id>`. An operating screen's and a section's place is its home's id. */
export const CONDITIONS_PLACE = 'conditions'
export const STAGE_PLACE = 'stage'
const WINDOW_PLACE = /^window:[a-z0-9][a-z0-9_-]{0,47}$/

/** The home a place shows boards of, or null for a name that is no place. */
export function placeHome(place: string): HomeId | null {
  if (isHomeId(place)) return place
  if (place === CONDITIONS_PLACE || place === STAGE_PLACE || WINDOW_PLACE.test(place)) return FREE_HOME_ID
  return null
}

/** The place of a board's own window. */
export const windowPlace = (boardId: string): string => `window:${boardId}`

export interface BoardPlaces {
  v: typeof BOARD_PLACES_VERSION
  /** The id of the board each place shows: one of its home's boards, or a factory board's. */
  places: Record<string, string>
  /** The last board of the operator's own each place showed: the one its board control keeps one click away
   *  beside the factory boards. Absent where none was shown. */
  last?: Record<string, string>
}

const STORED_ID = /^[a-z0-9][a-z0-9_-]{0,47}$/

/** Valid places from any input: a name that is a place, an id that could be a board's. Whether the board still
 *  exists is `boardInUse`'s to answer, on every read. */
export function coerceBoardPlaces(raw: unknown): BoardPlaces {
  const out: BoardPlaces = { v: BOARD_PLACES_VERSION, places: {} }
  if (!isObject(raw) || raw.v !== BOARD_PLACES_VERSION) return out
  const read = (src: unknown, ok: (id: string) => boolean): Record<string, string> => {
    const kept: Record<string, string> = {}
    if (!isObject(src)) return kept
    for (const place of Object.keys(src).slice(0, MAX_PLACES * 4)) {
      const id = src[place]
      if (Object.keys(kept).length >= MAX_PLACES) break
      if (placeHome(place) != null && typeof id === 'string' && ok(id)) kept[place] = id
    }
    return kept
  }
  out.places = read(raw.places, (id) => STORED_ID.test(id) || isFactoryBoardId(id))
  // The last own board is never a factory board's id.
  const last = read(raw.last, (id) => STORED_ID.test(id))
  if (Object.keys(last).length > 0) out.last = last
  return out
}

/** This window's places, in a layout (the one on screen unless named). */
export function loadBoardPlaces(layout: Layout = currentLayout()): BoardPlaces {
  return coerceBoardPlaces(parse(surfaceGet(boardPlacesKey(layout))))
}

/** Write this window's places, in a layout (the one on screen unless named). The other layout's are not touched. */
export function saveBoardPlaces(places: BoardPlaces, layout: Layout = currentLayout()): void {
  surfaceSet(boardPlacesKey(layout), JSON.stringify({ v: places.v, places: { ...places.places }, ...(places.last ? { last: { ...places.last } } : {}) }))
}

/**
 * The board a place shows: the remembered one where it still exists (among its home's boards, then the factory
 * boards handed for that home's frame), else the first factory board, else the home's first, else none. Never a
 * board of another home, and never one of another frame.
 */
export function boardInUse(library: BoardLibrary, places: BoardPlaces, place: string, factory: readonly Board[]): Board | null {
  const home = placeHome(place)
  if (home == null) return null
  const frame = homeFrame(home)
  const own = (library.homes[home]?.boards ?? []).filter((b) => b.frame === frame)
  const stock = factory.filter((b) => b.frame === frame)
  const want = Object.prototype.hasOwnProperty.call(places.places, place) ? places.places[place] : undefined
  return [...own, ...stock].find((b) => b.id === want) ?? stock[0] ?? own[0] ?? null
}

/** The places with `place` showing board `id` (a new record; the one given is not changed). A board of the
 *  operator's own is also remembered as the place's last own board. */
export function withBoardInUse(places: BoardPlaces, place: string, id: string): BoardPlaces {
  if (placeHome(place) == null) return places
  const last = isFactoryBoardId(id) || !STORED_ID.test(id) ? places.last : { ...places.last, [place]: id }
  return { v: places.v, places: { ...places.places, [place]: id }, ...(last ? { last } : {}) }
}

/** The last board of the operator's own a place showed, where the home still has it: the one kept one click
 *  away beside the factory boards. Else the home's first own board, else none. */
export function lastOwnBoard(library: BoardLibrary, places: BoardPlaces, place: string): Board | null {
  const home = placeHome(place)
  if (home == null) return null
  const frame = homeFrame(home)
  const own = (library.homes[home]?.boards ?? []).filter((b) => b.frame === frame)
  const want = places.last && Object.prototype.hasOwnProperty.call(places.last, place) ? places.last[place] : undefined
  return own.find((b) => b.id === want) ?? own[0] ?? null
}
