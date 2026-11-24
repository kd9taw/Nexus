// THE POTA/SOTA HUNT AS A WIDGET — the POTA/SOTA section's own view (components/PotaSotaView): the activators on the
// air with HUNT, its filters and its sort, the activating strip and the park directory, the lead of the section's
// board (features/sections/potaBoard), self-fed from the POTA/SOTA board the window stages (features/selfFed/feeds).
//
// WHAT IT GUARANTEES
//   · THE SAME VIEW: the one component and its own filter record, over the snapshot and the HUNT App hands the view.
//   · HUNT MOVES THE RIG AND TAGS THE NEXT CONTACT, as on the view; nothing here keys the radio. Spot me posts to
//     pota.app and the cluster after its own confirmation, as it always has.
import { PotaSotaView } from '../../../components/PotaSotaView'
import { useOtaBoard } from '../../selfFed/feeds'
import type { CockpitWidgetProps } from '../cockpitWidgets'

export function OtaHuntWidget(_props: CockpitWidgetProps) {
  const board = useOtaBoard()
  if (!board) return null
  return <PotaSotaView snap={board.snap} onHunt={board.onHunt} onSnap={board.onSnap} section />
}
