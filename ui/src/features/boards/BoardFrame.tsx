// THE BOARD FRAME — the frame a board is drawn in, as a component. The frame's parts and their
// order come from code (features/boards/frames); the board fills the canvas and nothing else.
//
// WHAT THIS COMPONENT GUARANTEES
//   · THE ORDER IS FIXED: head, transmit strip, canvas, dock. No prop reorders them. The head and the
//     canvas are the board's two regions (BoardCanvas `BoardHead`, `BoardCanvas`); the radio line and
//     the waterfall are widgets in the head, so nothing above the strip is a frame prop. An empty head
//     draws nothing and the strip stands at the top.
//   · HOW ITS FEEDS PAINT A ROW'S MEANING (`data-highlight`): absent the calm look, 'classic' full-row fills.
//     The host passes it; it changes colours only (features/widgets/ft/ftSignals.css).
//   · THE FRAME'S OWN WIDTH CLASS (`data-frame-tier`): the size class of the frame's own measured
//     width (useViewport `classifyViewport`), not the window's, because a side column can stand
//     beside the frame at any size. With nothing beside it, it is the window's `data-viewport`.
//     The strip, the dock and the head's children read it; the head and the canvas resolve their
//     layouts from their own widths, as before. A frame may instead hold all three to the WINDOW'S class
//     (`windowTier`, Phone and CW): a side column opening beside it then re-arranges nothing.
//   · WHETHER THE DOCK FOLDS (`data-fold="on"`), decided by size alone and re-read on every resize:
//     the frame's width class is xs or sm, or the frame is shorter than the strip, the dock, the
//     canvas's floor and 6em together (`dockFolds`). Neither the strip's height nor the dock's
//     depends on state, so neither does the fold. Written on the frame, and handed to what stands in it
//     (`FrameInfo.fold`): FT's dock folds on it. A dock that folds into the flow has no box of its own,
//     so while it is folded the fold is judged on the dock's height as it last stood unfolded (a
//     folded dock measured at nothing would unfold, stand whole, and fold again on every resize).
//   · AN OPERATING FRAME CANNOT BE DRAWN WITHOUT ITS TRANSMIT STRIP AND ITS DOCK: both are required
//     props of every operating frame, and a free frame cannot be given either. They are the
//     section's own components (the strip that holds Stop TX, the dock that holds the keys), drawn
//     as DIRECT children of the frame, which is what lets them park at its edges when it scrolls
//     (cockpit-panes.css `.cockpit-txstrip`, `.cockpit-txdock`). The frame adds no wrapper round
//     either, takes no id for either, and passes neither to the board.
//   · THE FRAME IS THE SECTION'S `<main>`, as every cockpit shell is. The transmit strip, FT's QSO
//     strip and the panels menu find the box that scrolls as their nearest `<main>` (to keep a
//     focused control clear of what is parked, to write the parked heights on it, to hold a menu
//     off Stop TX), so the frame has to be that element or all three would address the wrong box.
//   · THE DOCK NEVER COVERS STOP TX. The other screens' strip measures the dock itself and parks
//     above it. FT's strip parks its first line at the frame's foot, where today's FT has no dock;
//     in a frame it has one, so the frame measures its dock and hands the strip the height to park
//     above (features/boards/useDockPark). With room for both, the line's foot is the dock's top
//     and the two cannot overlap. Only on a frame too short for both does the strip outrank the
//     dock, and it is that hook, not the sheet, that writes the higher level there.
//   · EDIT MODE ADDS NO BOX TO THE FRAME AND CHANGES NOTHING OF THE STRIP OR THE DOCK. The frame reads whether its
//     board is being edited (features/boards/boardEditMode) and hands that to its head and its canvas, the only two
//     parts that draw anything of it; the strip and the dock are the same elements with the same props in both
//     states. `data-board-editing` says so for a test; no rule of the structural sheet reads it.
//   · THE CANVAS CAN NEVER COVER THEM. It is one in-flow box between the strip and the dock, it
//     scrolls its own overflow, and it is a stacking context under both (cockpit-panes.css, THE
//     BOARD GRID), so nothing a widget draws leaves it or paints over Stop TX.
//   · IT HOLDS WHICH OF THE SIMPLE LAYOUT'S SHEETS IS OPEN (features/boards/frameSheets), one per frame, and hands
//     that to what stands in it. A value in context only: the frame draws no sheet, and gains no element, no
//     attribute and no change of order for it. The strip and the dock are the same elements with the same props.
import { createContext, useContext, useLayoutEffect, useMemo, useRef, useState, type ReactElement, type ReactNode, type RefObject } from 'react'
import { BoardCanvas, BoardHead, type BoardItemContext } from './BoardCanvas'
import type { Board, BoardCatalog } from './boardSchema'
import type { BoardTier, ResolvedItem } from './boardGrid'
import { FRAMES, type OperatingFrameId } from './frames'
import { useDockPark } from './useDockPark'
import { useBoardWindow } from './useBoardWindow'
import { useBoardEdit, useLiveGestures } from './boardEditMode'
import { FrameSheetsProvider, useFrameSheetsState } from './frameSheets'
import { classifyViewport } from '../../useViewport'

interface CanvasProps {
  board: Board
  /** The board ships in code (see `BoardCanvas`). */
  factory?: boolean
  catalog: BoardCatalog
  renderWidget: (ctx: BoardItemContext) => ReactNode
  /** A tabbed cell's tab label (see `BoardCanvas`). */
  tabLabel?: (item: ResolvedItem) => ReactNode
  /** Told the width class the canvas draws (see `BoardCanvas`). */
  onCanvasTier?: (tier: BoardTier | null) => void
  /** How the feeds in the frame paint their rows' meanings (`data-highlight`): 'classic' for full-row fills;
   *  absent, the calm bar and wash (features/signalHighlights `classic`). Colour only: no box changes with it. */
  highlight?: 'classic'
}

export type BoardFrameProps =
  | (CanvasProps & {
      frame: OperatingFrameId
      /** The section's transmit strip: the element that carries Stop TX. Required. */
      strip: ReactElement
      /** The section's dock. Required. */
      dock: ReactElement
      /** The head has its divider's box under it (BoardCanvas `BoardHead`): a divider while the board is edited, a
       *  box that does nothing at every other time. Absent: no box, and the head's height is not the operator's. */
      headDivider?: boolean
      /** Tempo's waterfall drag, live outside edit mode (BoardCanvas `BoardHead`, the header's one exception): with
       *  `headDivider`, the box is a divider while the board is not being edited, and its height goes here. */
      onHeadFill?: (tier: BoardTier, em: number | null) => void
      /** HOLD THE ARRANGEMENT TO THE WINDOW'S WIDTH CLASS (Phone and CW): the frame's class, its head's and its
       *  canvas's layouts and the head's height are the window's, not the frame's own width's, so a side column
       *  opening beside the frame only narrows it: nothing re-arranges, the head keeps its height and Stop TX its
       *  place. A real window resize still switches. Absent (FT): each is its own width's, as the header says. */
      windowTier?: boolean
      /** THE BOARD DRAWN IS NOT THE BOARD SAVED (FT's popped-out waterfall, #604: drawn as its untick would leave the
       *  board): the canvas takes no live gesture, as while a cell is closed up (BoardCanvas's header), because an
       *  edge dragged there would size panels against a board the operator cannot see and write it to the saved one. */
      drawnNotSaved?: boolean
    })
  | (CanvasProps & {
      frame: 'free'
      strip?: never
      dock?: never
      headDivider?: never
      onHeadFill?: never
      windowTier?: never
      drawnNotSaved?: never
      /** Drawn inside another landmark (the side stage beside a cockpit): a plain box, since the page's
       *  `<main>` is the screen's. */
      nested?: boolean
      /** The place this free frame shows a board of (Conditions, the side stage, a board's window): what lets the
       *  board be edited here. Absent: this frame's board is not edited (a section's own board, a fixed view). */
      place?: string
    })

/** What a widget may know of the frame it stands in: the frame's own width class, its width (layout px,
 *  the measurement the class is read from) and the widgets its board holds (in either region, at any
 *  width class). Outside a frame: no class, no width, no widgets. */
export interface FrameInfo {
  tier: BoardTier | null
  width?: number | null
  widgets: ReadonlySet<string>
  /** The frame folds its dock into the flow (`data-fold`): absent outside a frame. */
  fold?: boolean
  /** What the board stores for its placements, by key (their declared options): a panel may read a neighbour's
   *  (the waterfall asks whether the radio line is compact, to know which of them holds the decode tools). Never
   *  read by the strip or the dock. */
  settings?: Board['settings']
}
const NO_FRAME: FrameInfo = Object.freeze({ tier: null, width: null, widgets: new Set<string>() })
const FrameCtx = createContext<FrameInfo>(NO_FRAME)

/** A frame's info for what stands in it: BoardFrame provides it; a test host or a pop-out may too. */
export const FrameInfoProvider = FrameCtx.Provider

/** The frame this widget stands in (see `FrameInfo`). */
export function useFrameInfo(): FrameInfo {
  return useContext(FrameCtx)
}

/** The extra room, in em, a frame must have over its strip, dock and canvas floor to keep its dock. */
export const FOLD_SLACK_EM = 6

/** Whether an operating frame folds its dock into the flow (see the header). Pure; px are layout px. */
export function dockFolds(m: { tier: BoardTier | null; frameH: number; stripH: number; dockH: number; canvasFloorPx: number; emPx: number }): boolean {
  if (m.tier === 'xs' || m.tier === 'sm') return true
  return m.frameH < m.stripH + m.dockH + m.canvasFloorPx + FOLD_SLACK_EM * m.emPx
}

export function BoardFrame(props: BoardFrameProps) {
  const spec = FRAMES[props.frame]
  const { ref, win } = useBoardWindow<HTMLElement>()
  const operating = spec.kind === 'operating'
  // Where the strip parks a line at the foot (FT's), it parks above the dock, never under it.
  useDockPark(ref, operating)
  const held = props.windowTier === true && win.tier != null
  const tier = held ? win.tier : win.width != null ? classifyViewport(win.width) : win.tier
  const [fold, setFold] = useState(false)
  // The dock's height as it last stood unfolded (layout px): what the fold is judged on while it is folded.
  const unfoldedDockH = useRef(0)
  // The fold, by size alone: read again whenever the frame is resized (the width class comes in with it).
  useLayoutEffect(() => {
    const frame = ref.current
    if (!frame || !operating) return
    const apply = () => {
      const canvas = frame.querySelector<HTMLElement>(':scope > .board-canvas')
      const strip = canvas?.previousElementSibling as HTMLElement | null
      const dock = frame.lastElementChild as HTMLElement | null
      const em = parseFloat(getComputedStyle(frame).fontSize) || 16
      const floor = canvas ? parseFloat(getComputedStyle(canvas).minHeight) || 0 : 0
      if (!frame.hasAttribute('data-fold') && dock && dock.offsetHeight > 0) unfoldedDockH.current = dock.offsetHeight
      const dockH = frame.hasAttribute('data-fold') ? unfoldedDockH.current : (dock?.offsetHeight ?? 0)
      const fold =
        frame.clientHeight > 0 &&
        dockFolds({ tier, frameH: frame.clientHeight, stripH: strip?.offsetHeight ?? 0, dockH, canvasFloorPx: floor, emPx: em })
      if (fold) frame.setAttribute('data-fold', 'on')
      else frame.removeAttribute('data-fold')
      setFold(fold)
    }
    apply()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(apply)
    ro.observe(frame)
    return () => ro.disconnect()
  }, [ref, operating, tier])
  const board = props.board
  // Edit mode, where it is the board at this frame's place that is edited: an operating frame's place is its own id,
  // a free frame's the place it was given (none: never edited).
  const place = props.frame === 'free' ? (props.place ?? null) : props.frame
  const edit = useBoardEdit(place)
  // Outside edit mode, on a board of the operator's own: what its CANVAS takes (a panel moved by its title bar, an edge
  // dragged). The head is handed none of it, and the strip and the dock are never anyone's subject.
  const live = useLiveGestures(place)
  // The Simple layout's sheets (see the header): state only.
  const sheets = useFrameSheetsState(ref)
  const info = useMemo<FrameInfo>(() => {
    const ids = [...Object.values(board.layouts ?? {}), ...Object.values(board.head ?? {})].flatMap((l) => l?.cells.flatMap((c) => c.items.map((i) => i.widget)) ?? [])
    return { tier, width: win.width, widgets: new Set(ids), fold, settings: board.settings }
  }, [board, tier, win.width, fold])
  const region = { frame: props.frame, board: props.board, factory: props.factory, catalog: props.catalog, renderWidget: props.renderWidget, tabLabel: props.tabLabel, windowTier: props.windowTier === true }
  const canvas = <BoardCanvas {...region} onTier={props.onCanvasTier} edit={edit} live={props.drawnNotSaved ? null : live} place={place} />
  if (props.frame === 'free') {
    const attrs = { className: 'board-frame', 'data-frame': spec.id, 'data-frame-kind': spec.kind, 'data-frame-tier': tier ?? undefined, 'data-highlight': props.highlight, 'data-board-editing': edit ? '' : undefined }
    const body = <FrameCtx.Provider value={info}>{canvas}</FrameCtx.Provider>
    return props.nested ? (
      <div ref={ref as RefObject<HTMLDivElement>} {...attrs}>
        {body}
      </div>
    ) : (
      <main ref={ref} {...attrs}>
        {body}
      </main>
    )
  }
  return (
    <main className="board-frame" ref={ref} data-frame={spec.id} data-frame-kind={spec.kind} data-frame-tier={tier ?? undefined} data-highlight={props.highlight} data-board-editing={edit ? '' : undefined}>
      {/* Keyed by the board, so a board with a head after one without measures its own head from the start; a copy
          has its factory board's key (`base`), so the first change to a factory board remounts nothing above the
          transmit strip (the waterfall keeps its picture, a menu's ids stay). */}
      <FrameCtx.Provider value={info}>
        <FrameSheetsProvider value={sheets}>
          <BoardHead key={props.board.base ?? props.board.id} {...region} edit={edit} divider={props.headDivider === true} onHeadFill={props.onHeadFill} />
          {props.strip}
          {canvas}
          {props.dock}
        </FrameSheetsProvider>
      </FrameCtx.Provider>
    </main>
  )
}
