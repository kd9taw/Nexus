// EDIT MODE, AS A FRAME SEES IT — whether the board a frame draws is being edited, and what the edit layer may ask
// for. One per window (the codebase's store pattern: module state, listeners, useSyncExternalStore). The frame and
// its layer read this and nothing else: what an edit does to a board, whether it may be done now, and where it is
// saved are the owner's (components/boardEditSession), which publishes this object and replaces it on every change.
//
// WHAT IT GUARANTEES
//   · NOTHING HERE NAMES THE TRANSMIT STRIP OR THE DOCK. Every request is about a widget of the board, by its key,
//     in one of the board's two regions (the head, the canvas): there is no request a strip or a dock control
//     could be the subject of.
//   · A REQUEST IS A REQUEST. The layer never changes a board; the owner decides, at the moment it is asked, and
//     refuses with its reason while a transmission is on the air or a contest holds the boards.
import { useSyncExternalStore } from 'react'
import type { BoardTier } from './boardGrid'
import type { BoardRegion, MoveTarget } from './boardEdit'
import type { BoardOptionSpec } from './boardSchema'
import type { FrameId } from './frames'

/** Where on screen a request was made: the region, the size class it draws, and the canvas's measured size. */
export interface BoardEditAt {
  region: BoardRegion
  tier: BoardTier
  canvas?: { widthPx: number; fontPx: number }
}

/** One widget the board being edited may hold, as the palette lists it. */
export interface PaletteEntry {
  id: string
  name: string
  /** One line that says what it is. */
  describe: string
  /** Its group's key and heading; entries arrive grouped, in the palette's order. */
  group: string
  groupLabel: string
  role: 'content' | 'fill'
  /** It stands on the board already (and may stand only once): its row finds it. */
  on: boolean
  /** The least width it is useful at, in em. */
  minWidthEm: number
}

/** One option of a placement, as its ⚙ shows it: the declaration, its name, and the value the board holds now. */
export type OptionView = Exclude<BoardOptionSpec, { kind: 'ids' | 'id' }> & { label: string; value: number | boolean | string }

/** A divider a pointer drags: between column track `index` and the next, between row `index` and the next, or under
 *  the feed `key` in its stack. */
export type DividerRef = { kind: 'col'; index: number } | { kind: 'row'; index: number } | { kind: 'stack'; key: string }

/** What a pointer carries: a panel of the board, by its key, or a widget from the palette that is not on it yet. */
export type DragSource = { kind: 'panel'; key: string } | { kind: 'new'; widget: string }

export interface BoardEditApi {
  /** The frame whose board is being edited. */
  frame: FrameId
  /** The place whose board is being edited (features/boards/boardStore `placeHome`): an operating screen's is its
   *  frame's own id; a free board's is the place that shows it (Conditions, the side stage, a board's window). Several
   *  free frames can be on screen at once, and only the one at this place is in edit mode. */
  place: string
  /** Nothing is applied now (on the air, a contest's lock): the handles are quiet. */
  paused: boolean
  /** The selected widget's key. */
  selected: string | null
  /** A widget to bring into view and give the keyboard (one just added, one found from the palette): its key, and a
   *  count that makes asking again for the same one a new request. */
  reveal: { key: string; n: number } | null
  /** A widget's name in the operator's words. */
  nameOf: (widget: string) => string
  select: (key: string | null) => void
  /** Take a widget off the board, with its Undo line. */
  remove: (key: string) => void
  /** One guide unit wider (`units` > 0) or narrower for the widget's column. */
  widen: (key: string, units: number, at: BoardEditAt) => void
  /** One step taller (`steps` > 0) or shorter for a feed in its stack. */
  heighten: (key: string, steps: number, at: BoardEditAt) => void
  /** Put what a pointer carries at a place (a panel moved, or a widget added there). `dry`: only say whether the edit
   *  would be taken. True where it was (or would be) taken. */
  move: (source: DragSource, target: MoveTarget, at: BoardEditAt, dry?: boolean) => boolean
  /** Say a line in edit mode's one polite live region (where the keyboard's pick-up is, which place is chosen). */
  announce: (text: string) => void
  /** Move a divider by whole steps (guide units for a column, twelfths for a row or a stack; right and down are
   *  positive). `dry`: only say whether the edit would be taken, changing nothing and saying nothing. True where it
   *  was (or would be) taken. */
  divide: (bar: DividerRef, steps: number, at: BoardEditAt, dry?: boolean) => boolean
  /** The head's height at a size, in em (null: the factory height). */
  headFill: (tier: BoardTier, em: number | null) => void
  undo: () => void
  redo: () => void
  /** The canvas says which size class it draws, so the bar can name it. */
  arranging: (tier: BoardTier | null) => void
  /** The palette: open or not, what it lists (exactly what this board may hold), and what its rows ask for. */
  palette: {
    open: boolean
    entries: readonly PaletteEntry[]
    close: () => void
    /** Put a widget on the board, at its default place. */
    add: (widget: string) => void
    /** Select the widget already on the board. */
    find: (widget: string) => void
  }
  /** A placement's options (none: it has no ⚙). */
  optionsOf: (key: string) => readonly OptionView[]
  /** Set one option of a placement; null puts its default back. */
  setOption: (key: string, option: string, value: number | boolean | string | null) => void
}

let api: BoardEditApi | null = null
const listeners = new Set<() => void>()

/** The owner's side: edit mode as it is now, or null where no board is being edited. */
export function setBoardEditApi(next: BoardEditApi | null): void {
  if (next === api) return
  api = next
  for (const l of [...listeners]) l()
}

function subscribe(l: () => void): () => void {
  listeners.add(l)
  return () => {
    listeners.delete(l)
  }
}

/** Told whenever edit mode changes (begins, ends, pauses, any change of it): for what must end with it at once. */
export function subscribeBoardEdit(l: () => void): () => void {
  return subscribe(l)
}

/** Edit mode as it is at this moment, for what acts later than it was drawn (a drag in flight). */
export function currentBoardEdit(): BoardEditApi | null {
  return api
}

/** A frame's side: edit mode, where it is the board at this frame's place that is being edited. A frame with no place
 *  (null) is never edited. */
export function useBoardEdit(place: string | null): BoardEditApi | null {
  const now = useSyncExternalStore(subscribe, () => api, () => null)
  return now && place != null && now.place === place ? now : null
}
