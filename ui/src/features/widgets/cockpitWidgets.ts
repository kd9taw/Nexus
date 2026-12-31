// THE COCKPIT WIDGETS — the second source list of the widget registry (features/widgets/registry),
// beside the shared list (features/sharedPanes). The shared list is the Conditions boxes, which a
// board draws through the box body; this list is a cockpit's own panes (FT's feeds, its roster, its
// waterfall; Phone's and CW's radio readouts), each drawn by a component of its own. The registry is the union of the two.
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
//   · `ownFrame` — the widget draws its own pane frame (a title bar and a box), or none at all (the radio
//     line), so a host draws it bare. Absent: the pane draws its head and its body only, and the host
//     gives it the one box it stands in. Either way a widget is drawn in exactly one frame.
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
import { t } from '../../i18n'
import { WIDGET_DEFAULT_SETTINGS, type WidgetSettings } from './settings'
import type { BoardSettings, BoardWidgetSpec } from '../boards/boardSchema'
import {
  CARD_LINE_KEY,
  BandActivityWidget,
  CallRosterWidget,
  CallStatsWidget,
  CallsignCardWidget,
  RecentContactsWidget,
  RfScopeWidget,
  RxFrequencyWidget,
  StationsWidget,
  TxMetersWidget,
  WaterfallWidget,
} from './ft/FtWidgets'
import { RadioLineWidget } from './ft/RadioLine'
import { NeededBandWidget } from './ft/NeededBand'
import { MoonPanel } from './ft/MoonPanel'
import { GuidedCallersWidget, GuidedContactWidget, GuidedWatchingWidget, GuidedWorkableWidget } from './ft/guided/GuidedWidgets'
import { RADIO_WIDGETS } from './radio/radioWidgetEntries'
import { DIGITAL_WIDGETS } from './digital/digitalWidgets'
import { ConditionsMapWidget } from './conditions/ConditionsMapWidget'
import { NeededTableWidget } from './sections/NeededTableWidget'
import { SpotsTableWidget } from './sections/SpotsTableWidget'
import { BandMapWidget } from './sections/BandMapWidget'
import { OtaHuntWidget } from './sections/OtaHuntWidget'
import { OtaActivateWidget } from './sections/OtaActivateWidget'
import { SatBirdsWidget, SatGlobeWidget, SatLogWidget, SatPassWidget, SatRadioWidget, SatScheduleWidget } from './sections/SatWidgets'
import { OTA_TITLE } from '../../components/PotaSotaView'
import type { HomeId } from '../boards/homes'

/** A value on the widgets' selection bus. */
export type SelectionLink = 'station' | 'band'

/** What a widget reads from the selection bus, and what it sets there. */
export interface WidgetLinks {
  readonly reads: readonly SelectionLink[]
  readonly publishes: readonly SelectionLink[]
}

/** What a cockpit widget's component is handed: its instance (its key on its board), and what its board stores for
 *  this placement (its declared options, features/widgets/palette). Nothing else. */
export interface CockpitWidgetProps {
  instance: string
  settings?: BoardSettings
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
  /** A custom property (cockpit-panes.css) that raises the feed's floor above `minHeightEm` on some windows. */
  readonly minHeightKnob?: string
  readonly usefulWidthEm?: number
  readonly remote: boolean
  readonly defaults: Readonly<WidgetSettings>
  readonly links: WidgetLinks
  readonly component: ComponentType<CockpitWidgetProps>
  /** Draws its own frame, or none (see the header): the host adds no box. */
  readonly ownFrame?: true
  /** A strip that may stand in an operating frame's head, above the transmit strip (boardSchema
   *  `BoardWidgetSpec.head`): its height is fixed for a given width. Declared by every strip a factory board's
   *  head holds; a feed needs none (the head's fill row is one fixed height). */
  readonly head?: true
  /** The homes it is bound to (boardSchema `BoardWidgetSpec.homes`): a part its own section's view fills. */
  readonly homes?: readonly HomeId[]
  /** Heavy or stateful: first in its stack at every size (boardSchema `BoardWidgetSpec.leads`). */
  readonly leads?: true
  /** Never taken off a board (boardSchema `BoardWidgetSpec.permanent`). */
  readonly permanent?: true
  /** On every board of its screen (boardSchema `BoardWidgetSpec.required`). */
  readonly required?: true
  /** The screen's own table (boardSchema `BoardWidgetSpec.fixed`). */
  readonly fixed?: true
  /** Never offered in an Add-panel list (boardSchema `BoardWidgetSpec.unlisted`). */
  readonly unlisted?: true
  /** A strip whose height the operator sets (boardSchema `BoardWidgetSpec.ownHeight`). */
  readonly ownHeight?: BoardWidgetSpec['ownHeight']
}

/** One entry of the list (see the header). */
export type CockpitWidgetDef = CockpitWidgetBase & WidgetRoleSpec & WidgetPlacement

const SETTINGS = WIDGET_DEFAULT_SETTINGS
/** The keyboard and image cockpits' frames (step six of the redesign): each fills the radio line, the waterfall and
 *  the radio's scope with its own element (features/widgets/digital/digitalFrame `FRAME_ONLY`), never FT's. */
const DIGITAL_FRAMES = ['rtty', 'psk', 'jtty', 'js8', 'tempo', 'sstv', 'aprs'] as const satisfies readonly OperatingFrameId[]
/** …those of them with a band waterfall (APRS has none). */
const WATERFALL_FRAMES = ['rtty', 'psk', 'jtty', 'js8', 'tempo', 'sstv'] as const satisfies readonly OperatingFrameId[]
const NO_LINKS: WidgetLinks = { reads: [], publishes: [] }
/** The Satellites section's home: its view and the places the view draws its parts into stand on that section's
 *  boards alone (ONE view, one state tree; the view holds the uplink confirm). */
const SATS_HOME = ['section-sats'] as const satisfies readonly HomeId[]
/** The POTA/SOTA section's home: the Activation head is filled by that section's view. */
const POTA_HOME = ['section-pota'] as const satisfies readonly HomeId[]
const STATION: WidgetLinks = { reads: ['station'], publishes: ['station'] }
const READS_STATION: WidgetLinks = { reads: ['station'], publishes: [] }

/** Every cockpit widget. Typed `as const` so the registry's compile-time guard reads each id as written.
 *
 *  FT's panes (features/widgets/ft/FtWidgets), with the ids the FT cockpit's panel record already uses.
 *  The six that work a station on a double-click are senders and stand in the FT frame only (Needed on this
 *  band, the one new sender, works a card exactly as the roster works a row). The links
 *  say what each reads and sets ON THE BUS: a decode's single click fills the dock's DX call through the
 *  FT frame instead, and the frame, not the widget, selects the station, so the decode windows and the waterfall's labels link nothing. */
export const COCKPIT_WIDGETS = [
  { id: 'radioLine', title: () => t('radioLine.title'), role: 'content', minWidthEm: 28, frames: ['ft', ...DIGITAL_FRAMES], transmits: 'never', remote: false, defaults: SETTINGS, links: NO_LINKS, component: RadioLineWidget, ownFrame: true, head: true, permanent: true, required: true },
  { id: 'waterfall', title: () => t('operate.panel.waterfall'), role: 'fill', weight: 1, minWidthEm: 20, minHeightEm: 5, frames: ['ft', ...WATERFALL_FRAMES, 'free'], transmits: 'never', remote: false, defaults: SETTINGS, links: NO_LINKS, component: WaterfallWidget, leads: true },
  { id: 'rfScope', title: () => t('rfScope.title'), role: 'fill', weight: 1, minWidthEm: 20, minHeightEm: 5, frames: ['ft', ...WATERFALL_FRAMES, 'free'], transmits: 'never', remote: false, defaults: SETTINGS, links: NO_LINKS, component: RfScopeWidget, ownFrame: true, leads: true },
  { id: 'callRoster', title: () => t('operate.panel.callRoster'), role: 'fill', weight: 1.2, minWidthEm: 30, minHeightEm: 8, usefulWidthEm: 62, frames: ['ft'], transmits: 'starts', remote: false, defaults: SETTINGS, links: STATION, component: CallRosterWidget },
  { id: 'bandActivity', title: () => t('operate.panel.bandActivity'), role: 'fill', weight: 3, minWidthEm: 24, minHeightEm: 8, usefulWidthEm: 52, frames: ['ft'], transmits: 'starts', remote: false, defaults: SETTINGS, links: NO_LINKS, component: BandActivityWidget },
  { id: 'rxfreq', title: () => t('operate.panel.rxfreq'), role: 'fill', weight: 1, minWidthEm: 24, minHeightEm: 6, usefulWidthEm: 52, frames: ['ft'], transmits: 'starts', remote: false, defaults: SETTINGS, links: NO_LINKS, component: RxFrequencyWidget },
  { id: 'neededBand', title: () => t('neededBand.title'), role: 'fill', weight: 1, minWidthEm: 15, minHeightEm: 8, usefulWidthEm: 24, frames: ['ft'], transmits: 'starts', remote: false, defaults: SETTINGS, links: STATION, component: NeededBandWidget },
  // The Guided board's four (features/widgets/ft/guided): FT as stations, not messages. Senders like the roster (Call,
  // Answer and a row's double-click are the roster's own call; Send again is the strip's Resend), in the FT frame only.
  { id: 'guidedContact', title: () => t('guided.panel.contact'), role: 'content', minWidthEm: 24, usefulWidthEm: 52, frames: ['ft'], transmits: 'starts', remote: false, defaults: SETTINGS, links: NO_LINKS, component: GuidedContactWidget },
  { id: 'guidedCallers', title: () => t('guided.panel.callers'), role: 'content', minWidthEm: 18, usefulWidthEm: 36, frames: ['ft'], transmits: 'starts', remote: false, defaults: SETTINGS, links: NO_LINKS, component: GuidedCallersWidget },
  { id: 'guidedWorkable', title: () => t('guided.panel.workable'), role: 'fill', weight: 1, minWidthEm: 24, minHeightEm: 8, usefulWidthEm: 60, frames: ['ft'], transmits: 'starts', remote: false, defaults: SETTINGS, links: STATION, component: GuidedWorkableWidget },
  { id: 'guidedWatching', title: () => t('guided.panel.watching'), role: 'fill', weight: 1, minWidthEm: 18, minHeightEm: 8, usefulWidthEm: 40, frames: ['ft'], transmits: 'starts', remote: false, defaults: SETTINGS, links: STATION, component: GuidedWatchingWidget },
  // The Moon and what it does to a signal, for moonbounce: one height always, so nothing under it moves.
  { id: 'moon', title: () => t('moon.title'), role: 'content', minWidthEm: 20, usefulWidthEm: 34, frames: ['ft'], transmits: 'never', remote: false, defaults: SETTINGS, links: NO_LINKS, component: MoonPanel },
  { id: 'stations', title: () => t('operate.panel.stations'), role: 'fill', weight: 1, minWidthEm: 16, minHeightEm: 8, usefulWidthEm: 30, frames: ['ft'], transmits: 'starts', remote: false, defaults: SETTINGS, links: STATION, component: StationsWidget },
  { id: 'recall', title: () => t('operate.panel.recall'), role: 'content', minWidthEm: 16, usefulWidthEm: 30, frames: 'any', transmits: 'never', remote: true, defaults: SETTINGS, links: READS_STATION, component: CallsignCardWidget, ownFrame: true, ownHeight: { option: 'height', frames: ['ft'], except: [CARD_LINE_KEY] } },
  { id: 'stats', title: () => t('callStats.pane.title'), role: 'content', minWidthEm: 16, usefulWidthEm: 30, frames: 'any', transmits: 'never', remote: true, defaults: SETTINGS, links: READS_STATION, component: CallStatsWidget, ownFrame: true },
  { id: 'recent', title: () => t('recentQsos.pane.title'), role: 'content', minWidthEm: 16, usefulWidthEm: 36, frames: 'any', transmits: 'never', remote: true, defaults: SETTINGS, links: NO_LINKS, component: RecentContactsWidget, ownFrame: true },
  { id: 'txMetersPane', title: () => t('meters.tx.pane.title'), role: 'fill', weight: 1, minWidthEm: 14, minHeightEm: 7.8, minHeightKnob: '--txmeters-pane-floor-ft', usefulWidthEm: 40, frames: ['ft', 'phone', 'cw', ...WATERFALL_FRAMES, 'free'], transmits: 'never', remote: false, defaults: SETTINGS, links: NO_LINKS, component: TxMetersWidget, ownFrame: true },
  // The Phone and CW radio readouts (features/widgets/radio/radioWidgetEntries).
  ...RADIO_WIDGETS,
  // The keyboard and image cockpits' own panes (features/widgets/digital/digitalWidgets).
  ...DIGITAL_WIDGETS,
  // The Conditions map (features/widgets/conditions): a free board's widget. A double-click works a station
  // through App's handler (moves the rig, opens a cockpit, keys nothing), as the boxes' Work does.
  { id: 'conditionsMap', title: () => t('conditions.map.title'), role: 'fill', weight: 3, minWidthEm: 24, minHeightEm: 12, minHeightKnob: '--board-map-floor', frames: 'any', transmits: 'never', remote: false, defaults: SETTINGS, links: STATION, component: ConditionsMapWidget, ownFrame: true, leads: true },
  // The sections' tables (features/widgets/sections): each the lead of its section's free board, its toolbar its
  // head, and on free boards only (a section's table is a section, not a cockpit's pane). A row's click moves the rig and opens a cockpit through App's handlers, as on the section; it keys nothing.
  { id: 'neededTable', title: () => t('needed.title'), role: 'fill', weight: 3, minWidthEm: 30, minHeightEm: 12, usefulWidthEm: 84, frames: ['free'], transmits: 'never', remote: false, defaults: SETTINGS, links: NO_LINKS, component: NeededTableWidget, ownFrame: true },
  { id: 'spotsTable', title: () => t('spots.title'), role: 'fill', weight: 3, minWidthEm: 30, minHeightEm: 12, usefulWidthEm: 88, frames: ['free'], transmits: 'never', remote: false, defaults: SETTINGS, links: NO_LINKS, component: SpotsTableWidget, ownFrame: true },
  // The Spots section's band map: a click works the spot as its row does (moves the rig, opens a cockpit, keys nothing).
  { id: 'bandMap', title: () => t('bandMap.title'), role: 'fill', weight: 1, minWidthEm: 12, minHeightEm: 12, usefulWidthEm: 16, frames: ['free'], transmits: 'never', remote: false, defaults: SETTINGS, links: NO_LINKS, component: BandMapWidget, ownFrame: true },
  // The POTA/SOTA section's hunt: HUNT moves the rig and tags the next contact; nothing keys.
  { id: 'otaHunt', title: () => OTA_TITLE, role: 'fill', weight: 3, minWidthEm: 30, minHeightEm: 12, usefulWidthEm: 74, frames: ['free'], transmits: 'never', remote: false, defaults: SETTINGS, links: NO_LINKS, component: OtaHuntWidget, ownFrame: true },
  // The head of the POTA/SOTA board's Activation column: the view's activating strip is drawn into it (no control of its own).
  { id: 'otaActivate', title: () => t('connect.pane.activation.title'), role: 'content', minWidthEm: 16, frames: ['free'], transmits: 'never', remote: false, defaults: SETTINGS, links: NO_LINKS, component: OtaActivateWidget, ownFrame: true, homes: POTA_HOME },
  // The Satellites section: its view as the lead (the tracking ■ stop in its toolbar), and the places it draws its
  // other parts into. Work this pass, Lock on, the rig binding and the chooser are the view's own controls; nothing keys.
  { id: 'satSchedule', title: () => t('sat.head.title'), role: 'fill', weight: 3, minWidthEm: 30, minHeightEm: 12, usefulWidthEm: 60, frames: ['free'], transmits: 'never', remote: false, defaults: SETTINGS, links: NO_LINKS, component: SatScheduleWidget, ownFrame: true, homes: SATS_HOME, fixed: true },
  { id: 'satPass', title: () => t('sat.pane.pass'), role: 'fill', weight: 2, minWidthEm: 24, minHeightEm: 10, frames: ['free'], transmits: 'never', remote: false, defaults: SETTINGS, links: NO_LINKS, component: SatPassWidget, ownFrame: true, homes: SATS_HOME },
  { id: 'satRadio', title: () => `${t('sat.radio.frequencies.head')} · ${t('sat.transponder.head')}`, role: 'content', minWidthEm: 24, frames: ['free'], transmits: 'never', remote: false, defaults: SETTINGS, links: NO_LINKS, component: SatRadioWidget, ownFrame: true, homes: SATS_HOME },
  { id: 'satLog', title: () => t('logEntry.title'), role: 'content', minWidthEm: 24, frames: ['free'], transmits: 'never', remote: false, defaults: SETTINGS, links: NO_LINKS, component: SatLogWidget, ownFrame: true, homes: SATS_HOME },
  { id: 'satBirds', title: () => t('sat.pane.birds'), role: 'fill', weight: 1, minWidthEm: 16, minHeightEm: 6, frames: ['free'], transmits: 'never', remote: false, defaults: SETTINGS, links: NO_LINKS, component: SatBirdsWidget, ownFrame: true, homes: SATS_HOME },
  { id: 'satGlobe', title: () => t('sat.pane.globe'), role: 'fill', weight: 3, minWidthEm: 24, minHeightEm: 12, frames: ['free'], transmits: 'never', remote: false, defaults: SETTINGS, links: NO_LINKS, component: SatGlobeWidget, ownFrame: true, homes: SATS_HOME },
] as const satisfies readonly CockpitWidgetDef[]
