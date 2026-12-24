// ONE WIDGET, DRAWN FROM STORES. Its props are its id and its instance and nothing else: the data comes
// from the stores — the selection bus (features/widgets/selectionBus), its per-instance settings
// (features/widgets/settings) and, until the panes have stores of their own, what App lends
// (features/widgets/appLent, the named debt).
//
// THE SAME BODY A BOX DRAWS. The pane goes through the cockpit boxes' body (components/panes/BoxBody),
// which builds the pane context with the one builder and draws through the one renderer every
// Conditions box uses (connect/PaneFrame `PaneBody`), so a widget reads exactly as the same box does on
// Conditions, in the dashboard rail and beside a cockpit — registry.test.tsx compares them.
//
// WORK PASSES THROUGH TO APP. A widget's clicks that SELECT go to the selection bus and never to App (a
// row's select, a band tile). A Work, HUNT or Point is the board's own and is App's lent handler,
// unchanged (`onWorkSpot`, the Spots, Needed and POTA/SOTA boards' `onWork` / `onHunt`, `onPoint`): it
// moves the rig, or the rotator, and opens a cockpit; it keys nothing. A board host therefore lends the
// same handlers a cockpit's boxes get, and must not lend one that keys. A Spots or Needed ROW's click is
// both at once, as it is on those boards today: its select goes to the bus, its Work to App's handler.
//
// THE TEXT SIZE is the box's own: the frame is `.pane-frame[data-slot]` and the factor is written
// inline on its `.pane-body` as `--box-text-scale`, only when it is not 1 — the DOM and the sheet's rule
// that PaneFrame.textScale.test.tsx computes for every box, so the A− / A+ a box had is the one the
// widget has. The frame carries no size of its own (no class beyond the box's, no style): where it
// stands and how big it is are the board's.
//
// A COCKPIT WIDGET (features/widgets/cockpitWidgets) is drawn by its own component in the same frame and
// body, handed its instance and nothing else: it reads its data from the self-fed stores, so it draws
// whether or not App lends anything.
//
// Nothing renders this yet: today's screens are unchanged.
import { useMemo, useState, type CSSProperties } from 'react'
import { BoxBody } from '../../components/panes/BoxBody'
import type { BoxSelection } from '../../components/panes/CockpitBox'
import type { MapIntent } from '../../components/MapView'
import { surfaceGet } from '../windowScope'
import { widgetById } from './registry'
import { clampOptions, type BoardSettings } from '../boards/boardSchema'
import { useWidgetSettings } from './settings'
import { selectStation, toggleBand, useWidgetSelection } from './selectionBus'
import { useAppLentWidgetData } from './appLent'

const INTENTS: readonly MapIntent[] = ['dx', 'pota', 'casual', 'vhf']

/** Connect's goal chips live on Connect; a widget reads the one this window last picked there, as the
 *  dashboard rail and the cockpit boxes do. */
function lastIntent(): MapIntent {
  const v = surfaceGet('nexus.connect.intent')
  return v != null && (INTENTS as readonly string[]).includes(v) ? (v as MapIntent) : 'dx'
}

/** `settings`: the placement's options as its board stores them (features/boards/BoardCanvas hands them to every
 *  renderer): where given, they are the board's and the board is their one home; a host with no board (the side
 *  rail) leaves it out and the window's own store answers. */
export function WidgetView({ id, instance, settings }: { id: string; instance: string; settings?: BoardSettings }) {
  const entry = widgetById(id)
  const lent = useAppLentWidgetData()
  const { station, band } = useWidgetSelection()
  const stored = useWidgetSettings(instance, entry?.defaults)
  // Held to the widget's declaration again here: a renderer may be handed a board that did not come through the gate.
  const textScale = settings ? Number(clampOptions(settings, entry?.options ?? []).textScale ?? entry?.defaults.textScale ?? 1) : stored.textScale
  const [intent] = useState(lastIntent)
  const selection: BoxSelection = useMemo(
    () => ({ selectedCall: station, onSelectCall: selectStation, focusBand: band, toggleFocusBand: toggleBand, intent }),
    [station, band, intent],
  )
  // A box draws over what App lends; a cockpit widget is self-fed and needs nothing lent.
  if (!entry || (entry.source === 'box' && !lent)) return null
  // THE MAP HAS NO PANE BODY: it is a picture with bars of its own, so it fills its frame (cockpit-panes.css `.section-map`)
  // with no padding and no scroller between. In a body it was as tall as its bars, and drew no map.
  if (entry.source !== 'box' && entry.id === 'conditionsMap' && lent) {
    return (
      <section className="pane-frame section-map" data-slot={instance} data-widget={entry.id}>
        <entry.component instance={instance} />
      </section>
    )
  }
  return (
    <section className="pane-frame" data-slot={instance} data-widget={entry.id}>
      <div className="pane-body" style={textScale === 1 ? undefined : ({ '--box-text-scale': textScale } as CSSProperties)}>
        {entry.source === 'box' ? <BoxBody pane={entry.pane} source={lent!} selection={selection} instance={instance} /> : <entry.component instance={instance} />}
      </div>
    </section>
  )
}
