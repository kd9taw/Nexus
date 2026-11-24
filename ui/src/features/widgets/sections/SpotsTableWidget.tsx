// THE SPOTS TABLE AS A WIDGET — the Spots section's own table (components/SpotsPanel) with its toolbar, the lead of
// the Spots section's board (features/sections/spotsBoard), self-fed from the Spots feed the window stages
// (features/selfFed/feeds), exactly as App hands it to the Spots view.
//
// WHAT IT GUARANTEES
//   · THE SAME TABLE: the one component, its filters (the view's own), its sort, its rows, its Spot me and each
//     row's Spot button (which opens the reviewed spot dialog, as before).
//   · ITS ROW SELECTS FOR THE WINDOW, as on the view (the board's own `onSelect`); the section board's detail
//     column reads that selection (features/sections/SectionBoard).
//   · IT KEYS NOTHING: a row moves the rig and opens a cockpit (App's handlers); Spot me and a row's Spot post a
//     cluster spot after their own review, as they always have.
import type { ReactNode } from 'react'
import { SpotsPanel, type SpotsPanelProps } from '../../../components/SpotsPanel'
import { useSpotsFeed } from '../../selfFed/feeds'
import type { CockpitWidgetProps } from '../cockpitWidgets'

/** The table on a section board: the board's own props, drawn as the board's lead. */
export function SpotsTable(props: Omit<SpotsPanelProps, 'pane' | 'section'>): ReactNode {
  return <SpotsPanel {...props} section />
}

export function SpotsTableWidget(_props: CockpitWidgetProps) {
  const feed = useSpotsFeed()
  if (!feed) return null
  return <SpotsTable spots={feed.rows} {...feed.board} />
}
