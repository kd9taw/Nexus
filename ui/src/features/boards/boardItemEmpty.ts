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
//   · NO SHIPPED WIDGET SAYS IT TODAY. The callsign card did (#596), and the lists beside it moved under the pointer
//     each time it came or went, so that a double-click worked another station: it keeps its place now, with nobody
//     picked too (features/widgets/ft/FtWidgets `CallsignCardWidget`). A panel that comes and goes by itself beside a
//     list that acts on a double-click must not use this. The rule a region applies is in BoardCanvas (`closeUp`).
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
