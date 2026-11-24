// THE NEEDED TABLE AS A WIDGET — the Needed section's own table (components/NeededPanel) with its toolbar, the lead of
// the Needed section's board (features/sections/neededBoard), self-fed so a board anywhere can stand it in a cell.
//
// WHAT IT GUARANTEES
//   · THE SAME TABLE: the one component, its filters (the Needed view's own record), its sort and its rows, over the
//     Needed board the window stages (features/selfFed/feeds), exactly as App hands it to the Needed view.
//   · ITS SELECTION REACHES THE BUS: a row's click selects the station for the window as before AND for every widget
//     on the board (features/widgets/selectionBus), so the detail column follows the row without a second click.
//     The click's QSY is the row's own, once: the bus selects, it never tunes.
//   · IT KEYS NOTHING: a row moves the rig and opens a cockpit (App's handlers); nothing here transmits.
//   · IT DRAWS ITS OWN FRAME (the table's panel, its toolbar the head), and draws nothing while no board is staged.
import type { ReactNode } from 'react'
import { NeededPanel, type NeededPanelProps } from '../../../components/NeededPanel'
import { useNeededBoard } from '../../selfFed/feeds'
import { selectStation } from '../selectionBus'
import type { CockpitWidgetProps } from '../cockpitWidgets'

/** The table on a section board: the board's props, with the row's select also published on the bus. */
export function NeededTable(props: Omit<NeededPanelProps, 'pane' | 'section'>): ReactNode {
  const onSelect = (call: string) => {
    props.onSelect(call)
    selectStation(call)
  }
  return <NeededPanel {...props} onSelect={onSelect} section />
}

export function NeededTableWidget(_props: CockpitWidgetProps) {
  const board = useNeededBoard()
  if (!board) return null
  return <NeededTable {...board} />
}
