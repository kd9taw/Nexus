// A PANEL THAT HAS NOTHING TO SHOW JUST NOW — how a widget tells the board it stands in that it draws nothing at the
// moment, so the board can close up round it (BoardCanvas) and, in edit mode, still give it a cap to be named, moved
// and removed by (#596, #598).
//
// WHAT IT GUARANTEES
//   · IT IS A RENDER-TIME STATE, NEVER A BOARD'S. What a widget says here lives in the region that draws it, for as
//     long as the widget is mounted; nothing is written to a board, to the library or to a window's record. A
//     widget unmounted says nothing, so a region never closes up round a panel that is gone.
//   · ONLY WHAT A WIDGET SAYS COUNTS. A board never guesses that a panel is empty from its size; a widget with no
//     region round it (a test host, a cockpit's own pane) says it to nobody, and nothing changes.
//   · ONE SHIPPED WIDGET SAYS IT, AND ONLY WHERE THE OPERATOR ASKED: FT's callsign card, switched to close up while
//     nobody is picked. It once came and went by itself (#596), and the lists beside it moved under the pointer, so that
//     a double-click worked another station. A panel beside a list that acts on a double-click may say it only by the
//     rule the card keeps (features/widgets/ft/cardCloseUp). What a region does with it is in BoardCanvas (`closeUp`).
import { createContext, useContext, useLayoutEffect } from 'react'

/** What a region hands each widget frame: tell the region whether this panel draws nothing just now. */
export type ReportEmpty = (empty: boolean) => void

export const BoardItemEmptyContext = createContext<ReportEmpty | null>(null)

/** A widget's word to the region it stands in: `empty` while it draws nothing. Said before the paint (a layout
 *  effect), so a board closing up round it never draws one frame with the blank in it; taken back when the widget
 *  goes. Outside a region it does nothing. */
export function useBoardItemEmpty(empty: boolean): void {
  const report = useContext(BoardItemEmptyContext)
  useLayoutEffect(() => {
    report?.(empty)
  }, [report, empty])
  useLayoutEffect(() => () => report?.(false), [report])
}
