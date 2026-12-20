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
//
// ON A HIDDEN SCREEN THE SPOTS AND NEEDED BOARDS ARE HANDED EMPTY, AND NOTHING WAKES THEM (#670). App keeps the
// digital cockpits mounted while another screen is up, and each builds these boards. With a busy feed and an
// empty log that was three hidden Needed boards of thousands of rows, sorted again on every refresh. So under a
// hidden host (`useScreenShown`) the list is empty and the store does not wake its readers. The pane itself stays
// mounted, so its sort, filters, search and scroll are its own to keep; showing the screen hands it the list the
// store holds then, in the same render. No alert, sound or count reads these hooks: App works those out from the
// lists themselves.
import { useMemo } from 'react'
import { useScreenShown } from '../../components/LiveMeters'
import type { NeededBoard, OtaBoard, SpotsFeed } from '../../components/connect/paneContext'
import type { AppSnapshot, NeedAlert, SpotRow } from '../../types'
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

// Stable empties: a hidden pane handed a fresh [] each time would work its empty list out again.
const NO_SPOTS: SpotRow[] = []
const NO_NEEDS: NeedAlert[] = []

/** The Spots board and the feed it lists (no rows on a hidden screen, see the header). */
export function useSpotsFeed(): SpotsFeed | undefined {
  const shown = useScreenShown()
  const feed = spotsFeed.use(shown)
  return useMemo(
    () => (shown || !feed ? feed : { rows: NO_SPOTS, board: { ...feed.board, needAlerts: NO_NEEDS } }),
    [shown, feed],
  )
}

/** The POTA/SOTA board's wiring. */
export function useOtaBoard(): OtaBoard | undefined {
  return otaBoard.use()
}

/** The Needed board, its rows in it (none on a hidden screen, see the header). */
export function useNeededBoard(): NeededBoard | undefined {
  const shown = useScreenShown()
  const board = neededBoard.use(shown)
  return useMemo(() => (shown || !board ? board : { ...board, alerts: NO_NEEDS }), [shown, board])
}

/** The Satellites view's wiring. */
export function useSatsBoard(): SatsBoard | undefined {
  return satsBoard.use()
}
