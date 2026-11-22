// THE COCKPIT WIDGETS — the second source list of the widget registry (features/widgets/registry),
// beside the shared list (features/sharedPanes). The shared list is the Conditions boxes, which a
// board draws through the box body; this list is a cockpit's own panes (FT's feeds, its roster, its
// waterfall), each drawn by a component of its own. The registry is the union of the two.
//
// WHAT AN ENTRY CARRIES (what the shared list cannot say for a cockpit's pane)
//   · `id` — what a board file records. A literal, so the registry's compile-time guard reads it: an id
//     that is a word of the stop line's name guard does not compile (registry `CockpitIdsNameNoStopControl`).
//   · `title` — a getter over the i18n catalogue, read at every access, so it follows the language.
//   · `role` (+ `weight`) — the pane frame's two roles, as on the shared list.
//   · `minWidthEm`, `minHeightEm`, `usefulWidthEm` — the widget's own floors and its useful width, in em.
//     Absent is the engine's stock (features/boards/boardGrid).
//   · `frames` and `transmits` — where it may stand, and whether it may start a transmission. A widget
//     that STARTS one (a double-click works a station) lists the operating frames it belongs to, by
//     TYPE: `starts` with `'any'`, or with no frame, does not compile, and the registry leaves out at
//     runtime what the board catalogue would refuse (boardSchema `specRefusal`). Nothing here can
//     STOP a transmission: a stop control has no id anywhere.
//   · `remote` — whether the hosted Remote page has everything it draws.
//   · `defaults` — the per-instance settings a fresh placement starts with (features/widgets/settings).
//   · `links` — the selection-bus values it reads and publishes (features/widgets/selectionBus). Declared;
//     the widget itself does the reading and publishing.
//   · `component` — the widget, SELF-FED: it reads its data from stores (features/selfFed, the selection
//     bus, its settings) and takes its instance and nothing else, so it draws the same wherever a board
//     puts it.
//
// ⚠️ NO CYCLE: this module must never import a cockpit (components/OperateCockpit and its kind). A
// widget's component imports the PANE it draws, never the cockpit that hosts the pane today; the
// registry imports this list, and the board engine takes the registry only through its injected
// catalogue.
import type { ComponentType } from 'react'
import type { FrameId, OperatingFrameId } from '../boards/frames'
import type { WidgetSettings } from './settings'
import { RADIO_WIDGETS } from './radio/radioWidgets'

/** A value on the widgets' selection bus. */
export type SelectionLink = 'station' | 'band'

/** What a widget reads from the selection bus, and what it sets there. */
export interface WidgetLinks {
  readonly reads: readonly SelectionLink[]
  readonly publishes: readonly SelectionLink[]
}

/** What a cockpit widget's component is handed: its instance (its key on its board), nothing else. */
export interface CockpitWidgetProps {
  instance: string
}

/** Where a widget may stand, by its transmit class. A sender lists at least one operating frame. */
export type WidgetPlacement =
  | { readonly transmits: 'never'; readonly frames: 'any' | readonly FrameId[] }
  | { readonly transmits: 'starts'; readonly frames: readonly [OperatingFrameId, ...OperatingFrameId[]] }

/** Its sizing role, as the pane frame's. */
export type WidgetRoleSpec = { readonly role: 'content' } | { readonly role: 'fill'; readonly weight: number }

interface CockpitWidgetBase {
  readonly id: string
  readonly title: () => string
  readonly minWidthEm?: number
  readonly minHeightEm?: number
  readonly usefulWidthEm?: number
  readonly remote: boolean
  readonly defaults: Readonly<WidgetSettings>
  readonly links: WidgetLinks
  readonly component: ComponentType<CockpitWidgetProps>
}

/** One entry of the list (see the header). */
export type CockpitWidgetDef = CockpitWidgetBase & WidgetRoleSpec & WidgetPlacement

/** Every cockpit widget. Typed `as const` so the registry's compile-time guard reads each id as written.
 *  The Phone and CW radio readouts (features/widgets/radio/radioWidgets). */
export const COCKPIT_WIDGETS = [...RADIO_WIDGETS] as const satisfies readonly CockpitWidgetDef[]
