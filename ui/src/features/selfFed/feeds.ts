// THE FEEDS FAMILY, SELF-FED (features/selfFed/sliceStore's pattern): the boards App wires once and
// every feed pane draws — the Spots board and its feed, the POTA/SOTA board's hunt wiring, the Needed board,
// and the Satellites view's wiring (what the Satellites section's lead widget hands its view).
//
// WHO READS THEM HERE: the Spots and Needed panes of the Phone and CW cockpits, and every box body
// (components/panes/BoxBody — the cockpit boxes and the board widgets) and the dashboard rail, whose
// Spots, POTA/SOTA and Needed boxes are these boards. Each slice is the object App built for the
// matching prop, unchanged: the Spots, POTA/SOTA and Needed VIEWS and Connect keep being handed the same
// objects as props, so a pane can never be wired differently from its view.
//
// ⛔ WORK, QSY, HUNT AND POINT ARE APP'S HANDLERS, passed through untouched: they move the rig (or open a
// cockpit), and none keys a transmitter. A box gives the Spots and Needed boards its own selection in
// place of the app's (BoxBody, DashRail), exactly as it did with the props.
import type { NeededBoard, OtaBoard, SpotsFeed } from '../../components/connect/paneContext'
import type { AppSnapshot } from '../../types'
import { sliceStore } from './sliceStore'

/** The Satellites view's wiring, exactly the props App hands the view (components/SatellitesView): the snapshot its
 *  log strip reads, the bird a map click or the band picker asked for, and App's Logbook and snapshot handlers.
 *  Nothing in it moves a rotor or retunes a radio: that is the view's own explicit controls, as always. */
export interface SatsBoard {
  snap: AppSnapshot
  onSnap: (s: AppSnapshot) => void
  onOpenLogbook?: (call: string, id?: string | null) => void
  focusSat?: string | null
  focusNorad?: number | null
  onPopOut?: () => void
}

const spotsFeed = sliceStore<SpotsFeed>()
const otaBoard = sliceStore<OtaBoard>()
const neededBoard = sliceStore<NeededBoard>()
const satsBoard = sliceStore<SatsBoard>()

/** The boards, as App builds them. Absent ⇒ the panes show what they showed without the prop. */
export interface FeedBoards {
  spotsFeed?: SpotsFeed
  otaBoard?: OtaBoard
  neededBoard?: NeededBoard
  satsBoard?: SatsBoard
}

/** App, during its render, where it builds the boards (see sliceStore `stage`). */
export function stageFeedBoards(f: FeedBoards): void {
  spotsFeed.stage(f.spotsFeed)
  otaBoard.stage(f.otaBoard)
  neededBoard.stage(f.neededBoard)
  satsBoard.stage(f.satsBoard)
}

/** Outside a render (a test host): the boards, readers told at once. */
export function publishFeedBoards(f: FeedBoards): void {
  spotsFeed.publish(f.spotsFeed)
  otaBoard.publish(f.otaBoard)
  neededBoard.publish(f.neededBoard)
  satsBoard.publish(f.satsBoard)
}

/** The Spots board and the feed it lists. */
export function useSpotsFeed(): SpotsFeed | undefined {
  return spotsFeed.use()
}

/** The POTA/SOTA board's wiring. */
export function useOtaBoard(): OtaBoard | undefined {
  return otaBoard.use()
}

/** The Needed board (its rows are in it). */
export function useNeededBoard(): NeededBoard | undefined {
  return neededBoard.use()
}

/** The Satellites view's wiring. */
export function useSatsBoard(): SatsBoard | undefined {
  return satsBoard.use()
}
