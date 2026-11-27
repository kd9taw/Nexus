// ONE RENDERER, BY FRAME — how a widget of a board is drawn on a screen, whichever screen hosts the board. Each family
// of screens keeps its own way of drawing a widget (FT's frame hands its handlers through a context, Phone's and CW's
// and the digital screens' cockpits hand over the panes they build), and this picks the one for a frame, so a host
// that is not a cockpit (a free board in a section, in the side stage or in its own window) and the cockpits draw a
// widget the same way.
//
// WHAT IT GUARANTEES
//   · A FREE FRAME DRAWS EVERY WIDGET IN ITS SHARED FORM (features/widgets/WidgetView): the form that reads the
//     self-fed stores and what the window lends, with no cockpit behind it. A cockpit's own pane has no element there
//     and draws nothing, and a sender has no handler there (it is inert); the gate keeps both off a free board
//     (features/boards/boardSchema `widgetAllowed`), so neither is ever asked for.
//   · AN OPERATING FRAME'S WIDGETS ARE DRAWN BY THAT FRAME'S OWN RENDERER, unchanged: nothing here adds a handler,
//     a control or a frame of its own.
//   · NOTHING HERE DRAWS A TRANSMIT CONTROL: a board names widgets, and the strip and the dock are the frame's.
import type { ReactNode } from 'react'
import type { BoardItemContext } from '../boards/BoardCanvas'
import type { FrameId } from '../boards/frames'
import { renderDigitalWidget } from './digital/digitalBoards'
import { renderFtWidget } from './ft/ftBoards'
import { renderRadioWidget } from './radio/radioBoards'
import { WidgetView } from './WidgetView'

/** One widget of a board, as the frame it stands in draws it. `scope`: the place's name, for the widget's instance
 *  (its remembered state is kept under `<scope>.<key>`); the frame's own name where none is given. */
export function renderBoardWidget(frame: FrameId, ctx: BoardItemContext, scope: string = frame): ReactNode {
  switch (frame) {
    case 'ft':
      return renderFtWidget(ctx, scope)
    case 'phone':
    case 'cw':
      return renderRadioWidget(ctx, frame)
    case 'free':
      return <WidgetView id={ctx.item.widget} instance={`${scope}.${ctx.item.key}`} settings={ctx.settings ?? {}} />
    default:
      return renderDigitalWidget(ctx, frame)
  }
}
