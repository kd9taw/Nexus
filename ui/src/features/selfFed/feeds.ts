// THE FEEDS FAMILY, SELF-FED (features/selfFed/sliceStore's pattern): the three boards App wires once and
// every feed pane draws — the Spots board and its feed, the POTA/SOTA board's hunt wiring, the Needed board.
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
import { sliceStore } from './sliceStore'

const spotsFeed = sliceStore<SpotsFeed>()
const otaBoard = sliceStore<OtaBoard>()
const neededBoard = sliceStore<NeededBoard>()

/** The three boards, as App builds them. Absent ⇒ the panes show what they showed without the prop. */
export interface FeedBoards {
  spotsFeed?: SpotsFeed
  otaBoard?: OtaBoard
  neededBoard?: NeededBoard
}

/** App, during its render, where it builds the boards (see sliceStore `stage`). */
export function stageFeedBoards(f: FeedBoards): void {
  spotsFeed.stage(f.spotsFeed)
  otaBoard.stage(f.otaBoard)
  neededBoard.stage(f.neededBoard)
}

/** Outside a render (a test host): the boards, readers told at once. */
export function publishFeedBoards(f: FeedBoards): void {
  spotsFeed.publish(f.spotsFeed)
  otaBoard.publish(f.otaBoard)
  neededBoard.publish(f.neededBoard)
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
