// WHAT IS DONE TO THE LIBRARY OF BOARDS — make a blank one, copy one, duplicate, rename, tag, delete (and put
// back), replace one with its edited self, add an imported one. Pure: each takes a library and answers a NEW
// library, or a refusal with its reason; nothing here reads or writes storage (features/boards/boardStore does).
//
// WHAT THIS MODULE GUARANTEES
//   · A BOARD NEVER CHANGES HOME OR FRAME. Every board made here has the frame of the home it is made in
//     (homes `homeFrame`), and a board of another frame is refused, so no operation can file a transmitting
//     frame's board in a free home or a free board in an operating one.
//   · IDS ARE FRESH AND NEVER A FACTORY'S. A new, copied or imported board gets an id made here from its name
//     (`freshId`): lower-case, never `factory:…`, never one the home or the factory boards already use. An
//     import therefore always ADDS a board and can never replace one.
//   · A FACTORY BOARD IS NEVER IN THE LIBRARY. A copy of one is a new board whose `base` names it; "Restore
//     factory board" is a switch back to that board (`restoreTarget`), and deletes nothing.
//   · NAMES ARE CLEANED AND DO NOT CLASH: the gate's own cleaning (boardSchema `cleanName`), 1 to 64 characters,
//     and a name another board of the home already has gets " (2)", " (3)", …
//   · A DELETE CAN BE PUT BACK: `removeBoard` hands back what it removed and where it stood, and `putBack`
//     returns it to that place (or the end), unless its id has been taken since.
//   · THE CAP HOLDS (boardStore `MAX_BOARDS_PER_HOME`): the 25th board of a home is refused, never dropped later
//     by a load.
import { BOARD_ID, BOARD_NAME_MAX, BOARD_SCHEMA_VERSION, cleanName, cleanTags, isFactoryBoardId, type Board, type BoardTag } from './boardSchema'
import type { BoardItem } from './boardGrid'
import { MAX_BOARDS_PER_HOME, type BoardLibrary } from './boardStore'
import { homeFrame, type HomeId } from './homes'

export type LibraryRefusal =
  /** The home already keeps as many boards as it may. */
  | 'full'
  /** No board of that id in that home. */
  | 'missing'
  /** The board's frame is not the home's. */
  | 'frame'
  /** The id is a factory board's, or already another board's. */
  | 'id'

export type LibraryResult = { ok: true; library: BoardLibrary; board: Board } | { ok: false; reason: LibraryRefusal }

const boardsOf = (library: BoardLibrary, home: HomeId): readonly Board[] => library.homes[home]?.boards ?? []

function withBoards(library: BoardLibrary, home: HomeId, boards: Board[]): BoardLibrary {
  const kept = library.homes[home]?.kept
  const homes = { ...library.homes }
  if (boards.length === 0 && !kept) delete homes[home]
  else homes[home] = { boards, ...(kept ? { kept } : {}) }
  return { v: library.v, homes }
}

/**
 * An id for a new board: its name in lower-case letters, digits, `-` and `_`, 48 characters at most, numbered
 * (`-2`, `-3`, …) until neither the home's boards nor `taken` use it. Never a factory id (it has no `:`).
 */
export function freshId(name: string, taken: Iterable<string>): string {
  const used = new Set(taken)
  const slug =
    name
      .toLowerCase()
      .normalize('NFKD')
      // The accents a decomposed letter leaves behind go, so "été" is "ete" and not "e-te".
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40)
      .replace(/-+$/, '') || 'board'
  let id = slug
  for (let n = 2; used.has(id) || !BOARD_ID.test(id); n++) id = `${slug}-${n}`
  return id
}

/** `name`, cleaned (`fallback` where nothing is left of it), with " (2)", " (3)", … while another board has it. */
export function uniqueName(name: string, taken: Iterable<string>, fallback = 'Board'): string {
  const used = new Set([...taken].map((n) => n.toLowerCase()))
  const base = cleanName(name) || cleanName(fallback) || 'Board'
  if (!used.has(base.toLowerCase())) return base
  for (let n = 2; ; n++) {
    const tail = ` (${n})`
    const next = `${base.slice(0, BOARD_NAME_MAX - tail.length).trimEnd()}${tail}`
    if (!used.has(next.toLowerCase())) return next
  }
}

function add(library: BoardLibrary, home: HomeId, board: Board, at?: number): LibraryResult {
  const boards = [...boardsOf(library, home)]
  if (board.frame !== homeFrame(home)) return { ok: false, reason: 'frame' }
  if (boards.length >= MAX_BOARDS_PER_HOME) return { ok: false, reason: 'full' }
  if (isFactoryBoardId(board.id) || !BOARD_ID.test(board.id) || boards.some((b) => b.id === board.id)) return { ok: false, reason: 'id' }
  boards.splice(at == null ? boards.length : Math.max(0, Math.min(boards.length, at)), 0, board)
  return { ok: true, library: withBoards(library, home, boards), board }
}

/** What a new board's id and name must avoid: the home's own, and the factory boards' ids. */
const idsTaken = (library: BoardLibrary, home: HomeId, factory: readonly Board[]) => [...boardsOf(library, home).map((b) => b.id), ...factory.map((b) => b.id)]
const namesTaken = (library: BoardLibrary, home: HomeId, but?: string) => boardsOf(library, home).filter((b) => b.id !== but).map((b) => b.name)

/** A blank board in a home: no panel, the home's frame. */
export function createBlank(library: BoardLibrary, home: HomeId, name: string, factory: readonly Board[] = [], keep: readonly BoardItem[] = []): LibraryResult {
  const clean = uniqueName(name, namesTaken(library, home))
  // What a blank board of this screen still holds (`keep`: the screen's own table, which no board of it may lack)
  // stands alone in its one cell.
  const cells = keep.length ? [{ x: 0, y: 0, w: 1, h: 1, items: keep.map((i) => ({ ...i })) }] : []
  return add(library, home, { v: BOARD_SCHEMA_VERSION, id: freshId(clean, idsTaken(library, home, factory)), name: clean, frame: homeFrame(home), layouts: { xl: { cols: 1, cells } } })
}

/**
 * A copy of a board, factory or the operator's own, as a new board of the home: the same panels, places, sizes
 * and options under a fresh id. A copy of a factory board names it as its `base`; a copy of a copy keeps the
 * base its source had. Tags are not copied from a factory board (it has none) and are from an own one.
 */
export function copyOf(library: BoardLibrary, home: HomeId, source: Board, name: string, factory: readonly Board[] = []): LibraryResult {
  if (source.frame !== homeFrame(home)) return { ok: false, reason: 'frame' }
  const clean = uniqueName(name, namesTaken(library, home))
  const base = isFactoryBoardId(source.id) ? source.id : source.base
  const copy: Board = { ...(JSON.parse(JSON.stringify(source)) as Board), id: freshId(clean, idsTaken(library, home, factory)), name: clean }
  if (base) copy.base = base
  else delete copy.base
  return add(library, home, copy)
}

/** An imported board (already through the gate, boardSchema `importBoard`) as a NEW board of the home: a fresh
 *  id whatever the file's id was, and a name that does not clash. */
export function addImported(library: BoardLibrary, home: HomeId, board: Board, name: string | undefined, factory: readonly Board[] = []): LibraryResult {
  return copyOf(library, home, { ...board, id: 'imported' }, name ?? board.name, factory)
}

function change(library: BoardLibrary, home: HomeId, id: string, edit: (b: Board) => Board): LibraryResult {
  const boards = [...boardsOf(library, home)]
  const i = boards.findIndex((b) => b.id === id)
  if (i < 0) return { ok: false, reason: 'missing' }
  const next = edit(boards[i])
  if (next.frame !== homeFrame(home)) return { ok: false, reason: 'frame' }
  boards[i] = { ...next, id: boards[i].id }
  return { ok: true, library: withBoards(library, home, boards), board: boards[i] }
}

/** Rename one of the home's boards (cleaned; a clash is numbered; an empty name keeps the old one). */
export function renameBoard(library: BoardLibrary, home: HomeId, id: string, name: string): LibraryResult {
  return change(library, home, id, (b) => ({ ...b, name: uniqueName(name, namesTaken(library, home, id), b.name) }))
}

/** Set one of the home's boards' activity tags (boardSchema `BOARD_TAGS`; anything else is left out). */
export function setBoardTags(library: BoardLibrary, home: HomeId, id: string, tags: readonly string[]): LibraryResult {
  return change(library, home, id, (b) => {
    const clean: BoardTag[] = cleanTags(tags)
    const { tags: _was, ...rest } = b
    return clean.length > 0 ? { ...rest, tags: clean } : rest
  })
}

/** Replace one of the home's boards with its edited self (the editor's save): the same id, whatever the edit says. */
export function replaceBoard(library: BoardLibrary, home: HomeId, board: Board): LibraryResult {
  return change(library, home, board.id, () => board)
}

/** A board that was removed, and where it stood: what `putBack` needs. */
export interface RemovedBoard {
  home: HomeId
  board: Board
  index: number
}

/** Delete one of the home's boards. A factory board is not in the library, so it cannot be deleted. */
export function removeBoard(library: BoardLibrary, home: HomeId, id: string): { ok: true; library: BoardLibrary; removed: RemovedBoard } | { ok: false; reason: LibraryRefusal } {
  const boards = [...boardsOf(library, home)]
  const index = boards.findIndex((b) => b.id === id)
  if (index < 0) return { ok: false, reason: 'missing' }
  const [board] = boards.splice(index, 1)
  return { ok: true, library: withBoards(library, home, boards), removed: { home, board, index } }
}

/** Put a removed board back where it stood (the Undo of a delete). Refused where its id has been taken since. */
export function putBack(library: BoardLibrary, removed: RemovedBoard): LibraryResult {
  return add(library, removed.home, removed.board, removed.index)
}

/**
 * The factory board "Restore factory board" switches to from a board: the one it was copied from where this
 * build still has it, else the first factory board of its frame, else none. It deletes nothing.
 */
export function restoreTarget(board: Board, factory: readonly Board[]): Board | null {
  const stock = factory.filter((b) => b.frame === board.frame)
  const from = isFactoryBoardId(board.id) ? board.id : board.base
  return stock.find((b) => b.id === from) ?? stock[0] ?? null
}
