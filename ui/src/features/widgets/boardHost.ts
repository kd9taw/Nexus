// THE WINDOW'S BOARDS, LIVE — the library of boards and this window's places (features/boards/boardStore) as
// stores a screen reads and writes, so every place that shows a board draws the same library and hears of a
// change at once.
//
// WHAT IT GUARANTEES
//   · ONE LIBRARY PER WINDOW IN MEMORY, THE SAME ONE ON DISK FOR EVERY WINDOW. It is read once, through the
//     store's gate with the real catalogue and the real factory boards, and every reader gets that object until
//     it changes.
//   · A CHANGE IS READ-MODIFY-WRITE (`changeBoardLibrary`): the library on disk is read again, the change is
//     applied to THAT, and the result is saved. Another window's boards saved since this window last read are
//     therefore kept; of two changes to the same board the later wins whole. A window that hears another's save
//     (the browser's `storage` event) reads the library again.
//   · A NEWER BUILD'S LIBRARY IS NEVER WRITTEN OVER: a change is then refused (`false`) and nothing is saved.
//   · NOTHING HERE CAN PUT A BOARD IN ANOTHER HOME OR FRAME: every change goes through the library's own
//     operations (features/boards/boardLibrary), and what a place shows is `boardInUse`'s answer, which is
//     always a board of the place's own home or one of its factory boards.
//   · EACH LAYOUT HAS ITS OWN PLACES (features/layout): a switch of layout reads the other layout's places and
//     writes nothing, and the library is the one both share. Where a place remembers nothing, Simple shows the
//     home's Simple board where it has one (features/widgets/factoryBoards `factoryBoardsFor`), Full its stock one.
//   · NOTHING HERE DRAWS OR TRANSMITS. A board names widgets; the frame's strip and dock come from code.
//
// The codebase's store pattern (module state + listeners + useSyncExternalStore): one per window.
import { homeFrame } from '../boards/homes'
import { useMemo, useSyncExternalStore } from 'react'
import type { Board } from '../boards/boardSchema'
import {
  BOARD_LIBRARY_KEY,
  boardInUse,
  lastOwnBoard,
  loadBoardLibrary,
  loadBoardPlaces,
  placeHome,
  saveBoardLibrary,
  saveBoardPlaces,
  withBoardInUse,
  type BoardLibrary,
  type BoardLibraryLoss,
  type BoardPlaces,
} from '../boards/boardStore'
import { currentLayout, subscribeLayout, useLayout } from '../layout'
import { factoryBoardsFor, factoryIdsOf } from './factoryBoards'
import { WIDGET_CATALOG } from './registry'

interface LibraryState {
  library: BoardLibrary
  /** The library on disk is a newer build's: nothing is read from it and nothing is written over it. */
  newer: boolean
  /** What the last read did not keep, per home; still on disk until the next save. */
  lost: BoardLibraryLoss
}

let state: LibraryState | null = null
let places: BoardPlaces | null = null
const listeners = new Set<() => void>()
const tell = () => {
  for (const l of [...listeners]) l()
}

const read = (): LibraryState => loadBoardLibrary(WIDGET_CATALOG, factoryIdsOf)
const current = (): LibraryState => (state ??= read())
/** The layout `places` was read for: a switch of layout reads the other layout's own record. */
let placesLayout = currentLayout()
function currentPlaces(): BoardPlaces {
  const layout = currentLayout()
  if (places == null || placesLayout !== layout) {
    placesLayout = layout
    places = loadBoardPlaces(layout)
  }
  return places
}

/** Another window saved the library: read it again. */
function onStorage(e: StorageEvent) {
  if (e.key !== null && e.key !== BOARD_LIBRARY_KEY) return
  state = read()
  tell()
}

let unsubscribeLayout: (() => void) | null = null

function subscribe(l: () => void): () => void {
  if (listeners.size === 0) {
    if (typeof window !== 'undefined') window.addEventListener('storage', onStorage)
    // The layout switched: the places are the other layout's now (read on the next ask), so every place draws again.
    unsubscribeLayout = subscribeLayout(tell)
  }
  listeners.add(l)
  return () => {
    listeners.delete(l)
    if (listeners.size === 0) {
      if (typeof window !== 'undefined') window.removeEventListener('storage', onStorage)
      unsubscribeLayout?.()
      unsubscribeLayout = null
    }
  }
}

/** The library now, with what its last read lost and whether a newer build wrote it. */
export function boardLibraryState(): LibraryState {
  return current()
}

/**
 * Change the library (see the header): `edit` is handed the library as it is on disk NOW and answers the new
 * one, or null to change nothing. False where nothing was saved (no change, or a newer build's library).
 */
export function changeBoardLibrary(edit: (library: BoardLibrary) => BoardLibrary | null): boolean {
  const fresh = read()
  if (fresh.newer) {
    state = fresh
    tell()
    return false
  }
  const next = edit(fresh.library)
  if (next == null || !saveBoardLibrary(next)) {
    state = fresh
    tell()
    return false
  }
  // What was just saved is read back through the gate, so memory holds exactly what a reload would.
  state = read()
  tell()
  return true
}

/** Show board `id` in a place of this window. A name that is no place changes nothing. */
export function showBoard(place: string, id: string): void {
  const before = currentPlaces()
  const next = withBoardInUse(before, place, id)
  if (next === before) return
  places = next
  saveBoardPlaces(next, placesLayout)
  tell()
}

/** The library, in a component. */
export function useBoardLibrary(): BoardLibrary {
  return useSyncExternalStore(subscribe, () => current().library)
}

/** The board a place of this window shows (boardStore `boardInUse`): one of its home's boards or factory boards.
 *  Null only for a name that is no place, or a home with no board at all. */
export function useBoardInUse(place: string): Board | null {
  const library = useBoardLibrary()
  const here = useSyncExternalStore(subscribe, currentPlaces)
  const layout = useLayout()
  return useMemo(() => {
    const home = placeHome(place)
    return home == null ? null : boardInUse(library, here, place, factoryBoardsFor(home, layout))
  }, [library, here, place, layout])
}

/** The board of the operator's own a place shows, where the board it remembers IS one of its home's own boards; null
 *  where it remembers a stock board, nothing, or a board that is gone. For a place whose stock boards are its screen's
 *  own (Conditions, the side stage): the library's board is drawn only where one was picked. */
export function useOwnBoardAt(place: string): Board | null {
  const library = useBoardLibrary()
  const here = useSyncExternalStore(subscribe, currentPlaces)
  return useMemo(() => {
    const home = placeHome(place)
    const want = Object.prototype.hasOwnProperty.call(here.places, place) ? here.places[place] : undefined
    return home == null || want == null ? null : ((library.homes[home]?.boards ?? []).find((b) => b.id === want && b.frame === homeFrame(home)) ?? null)
  }, [library, here, place])
}

/** The last board of the operator's own this place showed, where its home still has it (boardStore `lastOwnBoard`). */
export function useLastOwnBoard(place: string): Board | null {
  const library = useBoardLibrary()
  const here = useSyncExternalStore(subscribe, currentPlaces)
  return useMemo(() => lastOwnBoard(library, here, place), [library, here, place])
}

/** Tests: forget what is in memory, so the next read is the disk's. */
export function __resetBoardHostForTests(): void {
  state = null
  places = null
  tell()
}
;(globalThis as { __nexusTestResets?: Set<() => void> }).__nexusTestResets?.add(__resetBoardHostForTests)
