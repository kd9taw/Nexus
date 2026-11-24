// THE SATELLITES SECTION'S WIDGETS — its lead (`satSchedule`: the Satellites view itself, self-fed from the wiring the
// window stages, features/selfFed/feeds) and the five places the view draws its other parts into on its section's
// board (features/sections/satsBoard, satSlots): the Pass box, the Frequencies · transponder box, Log this QSO, the
// Birds box and the ground-track globe's column.
//
// WHAT IT GUARANTEES
//   · ONE VIEW, ONE STATE TREE. The five places draw no control of their own: each is a panel that names itself as it
//     mounts, and the view draws its part there through a portal, with its own handlers (features/sections/satSlots).
//     A place that is not on the board leaves its part in the view's own box, never lost.
//   · NOTHING HERE MOVES HARDWARE OR KEYS ANYTHING. Work this pass, Lock on, the rig binding, the transponder chooser
//     and the tracking ■ stop are the view's controls, unchanged; the tracking ■ stop stands in the view's own
//     toolbar, which no tab, fold or place can hide.
import { useLayoutEffect, useRef } from 'react'
import { SatellitesView } from '../../../components/SatellitesView'
import { useSatsBoard } from '../../selfFed/feeds'
import { clearSatSlot, setSatSlot, type SatSlot } from '../../sections/satSlots'
import type { CockpitWidgetProps } from '../cockpitWidgets'

export function SatScheduleWidget(_props: CockpitWidgetProps) {
  const board = useSatsBoard()
  if (!board) return null
  return <SatellitesView {...board} section />
}

/** A place on the board: an empty panel that names itself while it stands. */
function SatPlace({ id }: { id: SatSlot }) {
  const ref = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    setSatSlot(id, el)
    return () => clearSatSlot(id, el)
  }, [id])
  return <section className="panel section-sat" data-sat-place={id} ref={ref} />
}

export const SatPassWidget = (_props: CockpitWidgetProps) => <SatPlace id="satPass" />
export const SatRadioWidget = (_props: CockpitWidgetProps) => <SatPlace id="satRadio" />
export const SatLogWidget = (_props: CockpitWidgetProps) => <SatPlace id="satLog" />
export const SatBirdsWidget = (_props: CockpitWidgetProps) => <SatPlace id="satBirds" />
export const SatGlobeWidget = (_props: CockpitWidgetProps) => <SatPlace id="satGlobe" />
