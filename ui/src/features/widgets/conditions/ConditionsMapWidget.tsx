// THE CONDITIONS MAP AS A WIDGET — the map Conditions draws (components/connect/ConditionsMap), self-fed, so a
// board anywhere (the side stage, a window of its own) can stand it in a cell.
//
// WHAT IT GUARANTEES
//   · THE SAME MAP AS CONDITIONS: the one component, its picker, its renderers and its per-board record. It
//     reads the board's map record through the intent the window last showed on Conditions, as every box
//     outside Conditions reads that window's goal (WidgetView).
//   · ITS SELECTION IS THE BUS'S (features/widgets/selectionBus): a click on a station selects it for every
//     widget on the window; a band click focuses that band.
//   · IT DRAWS OVER WHAT APP LENDS (features/widgets/appLent, the named debt) and draws nothing without it,
//     never a map over a made-up station.
//   · A DOUBLE-CLICK WORKS A STATION through App's lent handler: it moves the rig and opens a cockpit, and
//     keys nothing, as the boxes' ▶ Work.
import { useMemo, useState } from 'react'
import type { MapIntent } from '../../../components/MapView'
import { ConditionsMap } from '../../../components/connect/ConditionsMap'
import { resolveSelection, usePaneContext } from '../../../components/connect/usePaneContext'
import { effectiveXray, devXrayOverride } from '../../../flareAlert'
import { flareNoaaOf } from '../../../flareNow'
import { snapXray } from '../../../propViz'
import { surfaceGet } from '../../windowScope'
import { useAppLentWidgetData } from '../appLent'
import { DEFAULT_PINS } from '../../conditions/mapLayers'
import { selectStation, toggleBand, useWidgetSelection } from '../selectionBus'
import type { CockpitWidgetProps } from '../cockpitWidgets'

const INTENTS: readonly MapIntent[] = ['dx', 'pota', 'casual', 'vhf', 'contest', 'sats', 'prop']

function lastIntent(): MapIntent {
  const v = surfaceGet('nexus.connect.intent')
  return v != null && (INTENTS as readonly string[]).includes(v) ? (v as MapIntent) : 'dx'
}

export function ConditionsMapWidget(_props: CockpitWidgetProps) {
  const lent = useAppLentWidgetData()
  if (!lent) return null
  return <LentMap lent={lent} />
}

/** The map over what a host hands it: the widget's own body, for a host that holds App's slices itself (a section's
 *  board, features/sections/SectionBoard) rather than reading them lent. */
export function LentMap({ lent }: { lent: NonNullable<ReturnType<typeof useAppLentWidgetData>> }) {
  const { station, band } = useWidgetSelection()
  const [intent] = useState(lastIntent)
  const selection = useMemo(() => resolveSelection(station, lent.stations, lent.prop), [station, lent.stations, lent.prop])
  const { ctx, xrayNow, xrayLane } = usePaneContext({
    myGrid: lent.myGrid,
    stationPowerW: lent.stationPowerW,
    antGainDbi: lent.antGainDbi,
    theme: lent.theme,
    intent,
    prop: lent.prop,
    needByCall: lent.needByCall,
    needAlerts: lent.needAlerts,
    amp: lent.amp,
    radioOnAir: lent.radioOnAir,
    rigBand: lent.rigBand ?? null,
    selectedCall: station,
    selection,
    onSelectCall: selectStation,
    onWorkSpot: lent.onWorkSpot,
    onPoint: lent.onPoint,
    focusBand: band,
    toggleFocusBand: toggleBand,
    fieldDay: lent.fieldDay,
    activation: lent.activation,
  })
  const xrayLong = effectiveXray(xrayNow, snapXray(lent.prop?.spaceWx, Date.now()))
  const flareNoaa = useMemo(() => flareNoaaOf(xrayLane, devXrayOverride() != null), [xrayLane])
  return (
    // Conditions' own map box (styles.css `.connect-map`): a column in its cell's one track, the bar on top and the
    // renderer filling the rest, clipped to its box. Where a board draws it with no cell round it, it fills its panel
    // itself (cockpit-panes.css `.section-map`).
    <section className="board-map connect-map section-map" data-widget="conditionsMap">
      <ConditionsMap
        intent={intent}
        myGrid={lent.myGrid}
        myCall={lent.myCall}
        theme={lent.theme}
        stations={lent.stations}
        prop={lent.prop}
        selectedCall={station}
        onSelectCall={selectStation}
        needByCall={lent.needByCall}
        onWorkSpot={lent.onWorkSpot}
        focusBand={band}
        onFocusBand={toggleBand}
        outlook={station ? ctx.pathPred : ctx.bandOutlook}
        muf={ctx.muf}
        xrayLong={xrayLong}
        flareNoaa={flareNoaa}
        pins={DEFAULT_PINS}
      />
    </section>
  )
}
