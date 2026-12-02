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
//   · THE SAME REQUESTS, OUTSIDE EDIT MODE, ON A BOARD OF THE OPERATOR'S OWN (`PanelGestures`, `useLiveGestures`):
//     a panel moved by its title bar, an edge dragged. Only the CANVAS is offered them there: the head, which stands
//     over the transmit strip, changes in edit mode alone. The owner publishes them per place and takes them away for
//     a stock board, for a place whose layout the operator has locked, and for the place being edited (edit mode's own
//     requests are then the only ones).
import { useSyncExternalStore } from 'react'
import type { BoardTier } from './boardGrid'
import type { BoardRegion, MoveTarget, PanelEdge, PanelSize } from './boardEdit'
import type { BoardOptionSpec } from './boardSchema'
import type { FrameId } from './frames'

/** Where on screen a request was made: the region, the size class it draws, and that region's measured size (the
 *  head's own in the head; the field keeps its first name). */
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

/** What a drag of a panel's edges would leave, or left: the panel's own size and, for a left or right edge, the
 *  panel across it. What a handle's readout says. */
export interface ResizeOutcome {
  size: PanelSize
  /** The first panel across the edge that was dragged (a left or right one), with its width in guide units. */
  across: { key: string; units: number } | null
}

/** The edges of one panel a request moves, each by whole steps (guide units sideways, twelfths up and down; right
 *  and down are positive). */
export type EdgeSteps = Partial<Record<PanelEdge, number>>

/** What a pointer carries: a panel of the board, by its key, or a widget from the palette that is not on it yet. */
export type DragSource = { kind: 'panel'; key: string } | { kind: 'new'; widget: string }

/** WHAT A POINTER MAY ASK OF A BOARD'S PANELS: move one, drag its edges. Edit mode's requests, and the same ones
 *  outside it on a board of the operator's own (see the header). */
export interface PanelGestures {
  /** The place whose board the requests are about (features/boards/boardStore `placeHome`): an operating screen's is
   *  its frame's own id; a free board's is the place that shows it (Conditions, the side stage, a board's window).
   *  Several free frames can be on screen at once, and only the one at this place is in edit mode. */
  place: string
  /** Nothing is applied now (on the air, a contest's lock, TX armed): the handles are quiet. */
  paused: boolean
  /** A widget's name in the operator's words. */
  nameOf: (widget: string) => string
  /** Put what a pointer carries at a place (a panel moved, or a widget added there). `dry`: only say whether the edit
   *  would be taken. True where it was (or would be) taken. */
  move: (source: DragSource, target: MoveTarget, at: BoardEditAt, dry?: boolean) => boolean
  /** Drag edges of one panel by whole steps. `line`: the whole line each edge is on, not only what the panel touches.
   *  `dry`: only say what the edit would leave, changing nothing and saying nothing. Null where it was (or would be)
   *  refused. */
  resize: (key: string, by: EdgeSteps, at: BoardEditAt, opts?: { line?: boolean; dry?: boolean }) => ResizeOutcome | null
  /** A panel's size as it stands (null: not on the board at this size). */
  sizeOf: (key: string, at: BoardEditAt) => PanelSize | null
  /** Say why nothing is applied now, where a press was refused for it (outside edit mode: the lock's own line). */
  sayPaused?: () => void
}

export interface BoardEditApi extends PanelGestures {
  /** The frame whose board is being edited. */
  frame: FrameId
  /** The selected widget's key. */
  selected: string | null
  /** A widget to bring into view and give the keyboard (one just added, one found from the palette): its key, and a
   *  count that makes asking again for the same one a new request. */
  reveal: { key: string; n: number } | null
  select: (key: string | null) => void
  /** Take a widget off the board, with its Undo line. */
  remove: (key: string) => void
  /** One guide unit wider (`units` > 0) or narrower for the widget's column. */
  widen: (key: string, units: number, at: BoardEditAt) => void
  /** One step taller (`steps` > 0) or shorter for a feed in its stack. */
  heighten: (key: string, steps: number, at: BoardEditAt) => void
  /** Say a line in edit mode's one polite live region (where the keyboard's pick-up is, which place is chosen). */
  announce: (text: string) => void
  /** The head's height at a size, in em (null: the factory height). */
  headFill: (tier: BoardTier, em: number | null) => void
  undo: () => void
  redo: () => void
  /** The canvas says which size class it draws, so the bar can name it; and, where the window is too narrow for the
   *  arrangement's own columns and draws them merged, where that is (`narrowed`), so the bar can offer to keep what
   *  is shown as this size's own arrangement. */
  arranging: (tier: BoardTier | null, narrowed?: BoardEditAt | null) => void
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

// ── OUTSIDE EDIT MODE ──────────────────────────────────────────────────────────────────────────────────────────

const live = new Map<string, PanelGestures>()
const liveListeners = new Set<() => void>()

/** The owner's side: the gestures a place offers outside edit mode (see the header), or null to take them away. */
export function setLiveGestures(place: string, next: PanelGestures | null): void {
  if ((live.get(place) ?? null) === next) return
  if (next) live.set(place, next)
  else live.delete(place)
  for (const l of [...liveListeners]) l()
}

function subscribeLive(l: () => void): () => void {
  liveListeners.add(l)
  return () => {
    liveListeners.delete(l)
  }
}

/** A frame's side: the gestures its place offers outside edit mode, or null (a stock board, a locked layout, the
 *  place being edited, a frame with no place). */
export function useLiveGestures(place: string | null): PanelGestures | null {
  const now = useSyncExternalStore(subscribeLive, () => (place == null ? null : (live.get(place) ?? null)), () => null)
  // (While any board of this window is being edited, edit mode's requests are the only ones.)
  const editing = useSyncExternalStore(subscribe, () => api != null, () => false)
  return editing ? null : now
}

/** WHAT A PLACE'S PANELS MAY BE ASKED AT THIS MOMENT, for what acts later than it was drawn (a drag in flight): edit
 *  mode's requests where that place is being edited, else the ones it offers outside edit mode, else null. */
export function currentGestures(place: string): PanelGestures | null {
  if (api) return api.place === place ? api : null
  return live.get(place) ?? null
}

/** Told whenever what `currentGestures` answers may have changed. */
export function subscribeGestures(l: () => void): () => void {
  const a = subscribe(l)
  const b = subscribeLive(l)
  return () => {
    a()
    b()
  }
}

/** ASKING FOR EDIT MODE FROM THE BOARD ITSELF (a double-click on a panel's title bar). The owner listens; a frame
 *  asks by its place. A request, like every other: the owner refuses it on the air and under a contest's lock. */
let arrange: ((place: string) => void) | null = null
export function onArrangeRequest(handler: ((place: string) => void) | null): void {
  arrange = handler
}
export function requestArrange(place: string): void {
  arrange?.(place)
}

export function __resetLiveGesturesForTests(): void {
  live.clear()
  for (const l of [...liveListeners]) l()
}

/** A frame's side: edit mode, where it is the board at this frame's place that is being edited. A frame with no place
 *  (null) is never edited. */
export function useBoardEdit(place: string | null): BoardEditApi | null {
  const now = useSyncExternalStore(subscribe, () => api, () => null)
  return now && place != null && now.place === place ? now : null
}
