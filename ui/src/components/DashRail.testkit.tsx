// THE DASHBOARD RAIL AS APP MOUNTS IT, for the tests that render the rail on its own: over the records App
// owns (`useDashRail`, one per cockpit), for the section it stands beside, with the feed boards its boxes
// draw staged as App stages them (features/selfFed/feeds), so a test hands them over as it did the props.
import { DashRail, dashRailRecords, useDashRail, type DashRailProps } from './DashRail'
import { isDashRailSection } from '../features/dashRail'
import { stageFeedBoards, type FeedBoards } from '../features/selfFed/feeds'
import { useCommitSlices } from '../features/selfFed/sliceStore'

export function OwnedDashRail({ spotsFeed, otaBoard, neededBoard, ...p }: Omit<DashRailProps, 'rail'> & FeedBoards) {
  const rail = useDashRail()
  useCommitSlices()
  stageFeedBoards({ spotsFeed, otaBoard, neededBoard })
  if (!isDashRailSection(p.section)) throw new Error(`no dashboard rail beside ${p.section}`)
  return <DashRail {...p} rail={dashRailRecords(rail, p.section)} />
}
