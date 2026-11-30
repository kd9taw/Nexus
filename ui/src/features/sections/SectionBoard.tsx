// THE SECTION BOARD — a re-laid-out section's screen: one free board frame (features/boards/BoardFrame) whose first
// column is the section's own table and whose other columns are companion boxes, chosen by the frame's width
// (features/sections/sectionBoard). Needed, Spots, POTA/SOTA and Satellites stand on it.
//
// WHAT IT GUARANTEES
//   · NOTHING ON IT TRANSMITS. It is the free frame: no transmit strip, no dock, and no widget that starts a
//     transmission may stand in it (features/boards/frames). A row's click and a box's ▶ Work move the rig and
//     open a cockpit, and key nothing. The shell's TX Off, Tune, Stop TX and Hold Tx are the shell's, untouched.
//   · THE LEAD IS THE SECTION'S OWN: the host draws it (`renderLead`), with its toolbar and its handlers, exactly as
//     the section drew it before; the board only says where it stands. It leads its cell under one key at every
//     width, so a change of arrangement never remounts it.
//   · A COMPANION BOX IS THE SHARED BOX: a Conditions box (Selected, Rotor, Best times) drawn through the one box
//     body (components/panes/BoxBody) in the board's pane frame, over the slices App lends the cockpits' boxes
//     (`source`), and the Conditions map through its widget's own body. The boxes read the station the table's row
//     selected (`selected`: the window's selection, which a row's click already sets), so the detail follows the
//     row without a second click and without a second QSY. Nothing is published on the widgets' window-wide bus,
//     so a row here never moves a cockpit's own callsign card. Without `selected` the boxes read that bus. Without `source` (a host that lends nothing) a companion draws nothing. The band
//     map (features/widgets/sections/BandMapWidget) is self-fed and stands either way.
//   · FIXED UNLESS ITS HOST SAYS IT IS EDITABLE (Satellites): no box picker, no ✕, no Panels menu, the section's
//     factory board. Editable, the row's board control offers Edit; the first change makes the operator's own board of
//     this section, and the section's table is never moved, taken off or put under an edit cap (boardSchema `fixed`),
//     so every control in it stays live while the board is edited.
//   · ITS WIDTH IS ITS OWN: the frame's width is measured here and decides the arrangement; the window's width class
//     decides nothing (a pop-out window draws the arrangement its own width holds).
import { useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { BoardFrame } from '../boards/BoardFrame'
import { BoardPane, type BoardItemContext } from '../boards/BoardCanvas'
import { WIDGET_CATALOG } from '../widgets/registry'
import { selectStation, toggleBand, useWidgetSelection } from '../widgets/selectionBus'
import { LentMap } from '../widgets/conditions/ConditionsMapWidget'
import { BandMapColumn } from '../widgets/sections/BandMapWidget'
import { OtaActivateWidget } from '../widgets/sections/OtaActivateWidget'
import { SatBirdsWidget, SatGlobeWidget, SatLogWidget, SatPassWidget, SatRadioWidget } from '../widgets/sections/SatWidgets'
import { BoxBody } from '../../components/panes/BoxBody'
import type { BoxSelection, BoxSource } from '../../components/panes/CockpitBox'
import { paneById } from '../../components/connect/panes'
import type { PaneId } from '../connectConfig'
import { MAP_WIDGET } from '../conditions/conditionsBoards'
import type { CockpitWidgetProps } from '../widgets/cockpitWidgets'
import { sectionBoard, type SectionBoardSpec } from './sectionBoardLayout'
import { createPortal } from 'react-dom'
import { t } from '../../i18n'
import { isHomeId } from '../boards/homes'
import { standsAloneAtEverySize } from '../boards/boardSchema'
import { useOwnBoardAt } from '../widgets/boardHost'
import { usePlaceLockOf } from '../widgets/boardLocks'
import { useShellSlot } from '../../shell/shellSlots'
import { BoardControl } from '../../components/BoardControl'

/** The Satellites board's places (features/sections/satsBoard), by widget id. */
const SAT_PLACES: Readonly<Record<string, (p: CockpitWidgetProps) => ReactNode>> = {
  satPass: SatPassWidget,
  satRadio: SatRadioWidget,
  satLog: SatLogWidget,
  satBirds: SatBirdsWidget,
  satGlobe: SatGlobeWidget,
}

/** The frame's width, measured in layout px, rounded to 8 px so a drag does not rebuild the board per pixel. */
function useWidth(): [React.RefObject<HTMLDivElement>, number | null] {
  const ref = useRef<HTMLDivElement>(null)
  const [w, setW] = useState<number | null>(null)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const read = () => setW(el.clientWidth > 0 ? Math.round(el.clientWidth / 8) * 8 : null)
    read()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(read)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return [ref, w]
}

export function SectionBoard({
  spec,
  name,
  renderLead,
  source,
  selected,
  editable = false,
}: {
  spec: SectionBoardSpec
  /** The board's name (the section's title). */
  name: string
  /** The section's table, with its toolbar: drawn as the section drew it. */
  renderLead: () => ReactNode
  /** What App lends the cockpits' boxes; the companions draw over it. */
  source?: BoxSource
  /** The station the table's rows select, and its setter: the window's selection. */
  selected?: { call: string | null; onSelect: (call: string | null) => void }
  /** The board can be edited (Satellites): the row's board control, and a board of the operator's own in place of
   *  the stock one once anything is changed. The section's table stays where it is, live (boardSchema `fixed`). */
  editable?: boolean
}) {
  const [ref, width] = useWidth()
  const stock = useMemo(() => sectionBoard(spec, width, name), [spec, width, name])
  // THE OPERATOR'S OWN BOARD FOR THIS SECTION, once one is made (the first change in edit mode copies the stock board as
  // it stands at this width): drawn in place of the stock one, with the same parts in the same hands (the table is
  // still the section's, the Satellites places still the view's).
  const home = `section-${spec.section}`
  const place = editable && isHomeId(home) ? home : null
  const own = useOwnBoardAt(place ?? '')
  // …and only a board that holds the section's table, alone in its cell, at every size it has. The view, with every control in it (on
  // Satellites the stop of a running track), is drawn where the table stands, so a stored board without it (a
  // hand-edited library, an older one) is never drawn: the stock board is.
  const board = place && own && standsAloneAtEverySize(own, spec.lead) ? own : stock
  const lock = usePlaceLockOf(place ?? '')
  const slot = useShellSlot('boardTools', place != null)
  const { station, band } = useWidgetSelection()
  const call = selected ? selected.call : station
  const onSelectCall = selected ? selected.onSelect : selectStation
  const selection: BoxSelection = useMemo(
    () => ({ selectedCall: call, onSelectCall, focusBand: band, toggleFocusBand: toggleBand, intent: 'dx' }),
    [call, onSelectCall, band],
  )
  const renderWidget = ({ item }: BoardItemContext) => {
    if (item.widget === spec.lead) return renderLead()
    // The band map is self-fed; the window's need tags colour its tags as the rows are coloured.
    if (item.widget === 'bandMap') return <BandMapColumn needByCall={source?.needByCall} />
    // The head of POTA/SOTA's Activation column, where the view draws its activating strip.
    if (item.widget === 'otaActivate') return <OtaActivateWidget instance={`${spec.section}.${item.key}`} />
    // The Satellites board's places, where the Satellites view draws its parts (features/sections/satSlots).
    const Place = SAT_PLACES[item.widget]
    if (Place) return <Place instance={`${spec.section}.${item.key}`} />
    if (!source) return null
    if (item.widget === MAP_WIDGET)
      return (
        <section className="panel section-map">
          <div className="conditions-cell">
            <LentMap lent={source} />
          </div>
        </section>
      )
    const pane = item.widget as PaneId
    return (
      <BoardPane item={item} title={paneById(pane)?.title ?? item.widget}>
        <BoxBody pane={pane} source={source} selection={selection} instance={`${spec.section}.${item.key}`} />
      </BoardPane>
    )
  }
  return (
    <div className="section-board" ref={ref} data-section={spec.section}>
      <BoardFrame frame="free" place={place ?? undefined} board={board} factory={board === stock} catalog={WIDGET_CATALOG} renderWidget={renderWidget} />
      {/* The board control, in the shell's tools row (the section has no bar of its own). A window with no row (a
          pop-out) has no slot: the board is drawn there and not edited. */}
      {place && isHomeId(home) && slot.el
        ? createPortal(
            <BoardControl place={place} home={home} factory={[{ id: stock.id, label: name }]} current={board} locked={lock} copyName={t('boards.name.my', { name })} editFactory />,
            slot.el,
          )
        : null}
    </div>
  )
}
