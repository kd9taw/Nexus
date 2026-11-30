// THE NEEDED TABLE AS A WIDGET — the Needed section's own table (components/NeededPanel) with its toolbar, the lead of
// the Needed section's board (features/sections/neededBoard), self-fed so a board anywhere can stand it in a cell.
//
// WHAT IT GUARANTEES
//   · THE SAME TABLE: the one component, its filters (the Needed view's own record), its sort and its rows, over the
//     Needed board the window stages (features/selfFed/feeds), exactly as App hands it to the Needed view.
//   · ITS ROW SELECTS FOR THE WINDOW, as on the view (the board's own `onSelect`); the section board's detail
//     column reads that selection (features/sections/SectionBoard).
//   · IT KEYS NOTHING: a row moves the rig and opens a cockpit (App's handlers); nothing here transmits.
//   · IT DRAWS ITS OWN FRAME (the table's panel, its toolbar the head), and draws nothing while no board is staged.
import type { ReactNode } from 'react'
import { NeededPanel, type NeededPanelProps } from '../../../components/NeededPanel'
import { useNeededBoard } from '../../selfFed/feeds'
import type { CockpitWidgetProps } from '../cockpitWidgets'

/** The table on a section board: the board's own props, drawn as the board's lead. */
export function NeededTable(props: Omit<NeededPanelProps, 'pane' | 'section'>): ReactNode {
  return <NeededPanel {...props} section />
}

export function NeededTableWidget(_props: CockpitWidgetProps) {
  const board = useNeededBoard()
  if (!board) return null
  return <NeededTable {...board} />
}
