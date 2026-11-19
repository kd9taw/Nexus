// THE BOARD FRAME — the frame a board is drawn in, as a component. The frame's parts and their
// order come from code (features/boards/frames); the board fills the canvas and nothing else.
//
// WHAT THIS COMPONENT GUARANTEES
//   · THE ORDER IS FIXED: radio, scope, transmit strip, canvas, dock. No prop reorders them and a
//     board cannot reach them.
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
//   · THE CANVAS CAN NEVER COVER THEM. It is one in-flow box between the strip and the dock, it
//     scrolls its own overflow, and it is a stacking context under both (cockpit-panes.css, THE
//     BOARD GRID), so nothing a widget draws leaves it or paints over Stop TX.
import type { ReactElement, ReactNode } from 'react'
import { BoardCanvas, type BoardItemContext } from './BoardCanvas'
import type { Board, BoardCatalog } from './boardSchema'
import { FRAMES, type OperatingFrameId } from './frames'

interface CanvasProps {
  board: Board
  /** The board ships in code (see `BoardCanvas`). */
  factory?: boolean
  catalog: BoardCatalog
  renderWidget: (ctx: BoardItemContext) => ReactNode
}

export type BoardFrameProps =
  | (CanvasProps & {
      frame: OperatingFrameId
      /** The radio strip (Phone, CW) or radio line (the digital sections). */
      radio: ReactNode
      /** The scope. Not drawn in a frame that has none (APRS). */
      scope?: ReactNode
      /** The section's transmit strip: the element that carries Stop TX. Required. */
      strip: ReactElement
      /** The section's dock. Required. */
      dock: ReactElement
    })
  | (CanvasProps & { frame: 'free'; radio?: never; scope?: never; strip?: never; dock?: never })

export function BoardFrame(props: BoardFrameProps) {
  const spec = FRAMES[props.frame]
  const canvas = <BoardCanvas frame={props.frame} board={props.board} factory={props.factory} catalog={props.catalog} renderWidget={props.renderWidget} />
  if (props.frame === 'free') {
    return (
      <main className="board-frame" data-frame={spec.id} data-frame-kind={spec.kind}>
        {canvas}
      </main>
    )
  }
  return (
    <main className="board-frame" data-frame={spec.id} data-frame-kind={spec.kind}>
      {props.radio}
      {spec.parts.includes('scope') ? props.scope : null}
      {props.strip}
      {canvas}
      {props.dock}
    </main>
  )
}
