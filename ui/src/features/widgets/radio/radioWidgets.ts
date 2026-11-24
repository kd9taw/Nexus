// THE PHONE/CW RADIO WIDGETS' REGISTRY ENTRIES — the cockpit list's Phone and CW part
// (features/widgets/cockpitWidgets takes this list whole). The READOUTS are self-fed, drawn by
// radio/RadioWidgets, content height, and none transmits: the meters, the filter shape and the band plan
// stand in the Phone and CW frames, whose radio they read; the compass dial reads no radio and may stand
// anywhere a rotation direction is useful.
//
// The two drawn faces' floors (meterNeedle 25 em, compass 23 em) are what keep their printed labels at
// 12 px or more: the labels scale with the face (radioWidgets.test checks every label at the floor).
//
// THE FRAME PANES (radioFrame): the panes the Phone and CW cockpits build from their own state and hand their board,
// each drawn exactly as the cockpit built it, and nothing outside a Phone or CW frame: the band grid (on the band
// menu's own licensed pick), the mode buttons, the two dials, the tuning row, Filter and DSP, Levels, the scope, the
// contact card and the feeds. The cockpit's own pane frame draws each (a title bar and a box), so a host draws them
// bare. None transmits: PTT, Lock, the voice keyer, the CW keys and send line, VOX, Split, Tune and Stop TX are the
// frame's strip and dock, never a widget.
//
// Typed `as const`, so the registry's compile-time guard reads every id as written: an id that is a word
// of the stop line's name guard does not compile.
import { t } from '../../../i18n'
import { WIDGET_DEFAULT_SETTINGS } from '../settings'
import type { CockpitWidgetDef, WidgetLinks } from '../cockpitWidgets'
import { BandPlanWidget, CompassWidget, FilterShapeWidget, MeterBarsWidget, MeterNeedleWidget } from './RadioWidgets'
import { framePane } from './radioFrame'

const SETTINGS = WIDGET_DEFAULT_SETTINGS
const NO_LINKS: WidgetLinks = { reads: [], publishes: [] }
const READS_STATION: WidgetLinks = { reads: ['station'], publishes: [] }

export const RADIO_WIDGETS = [
  { id: 'meterNeedle', title: () => t('radioWidgets.needle.title'), role: 'content', minWidthEm: 25, usefulWidthEm: 32, frames: ['phone', 'cw'], transmits: 'never', remote: false, defaults: SETTINGS, links: NO_LINKS, component: MeterNeedleWidget },
  { id: 'meterBars', title: () => t('radioWidgets.meters.title'), role: 'content', minWidthEm: 16, usefulWidthEm: 40, frames: ['phone', 'cw'], transmits: 'never', remote: false, defaults: SETTINGS, links: NO_LINKS, component: MeterBarsWidget },
  { id: 'filterShape', title: () => t('radioWidgets.filter.title'), role: 'content', minWidthEm: 12, usefulWidthEm: 20, frames: ['phone', 'cw'], transmits: 'never', remote: false, defaults: SETTINGS, links: NO_LINKS, component: FilterShapeWidget },
  { id: 'bandPlan', title: () => t('radioWidgets.plan.title'), role: 'content', minWidthEm: 20, usefulWidthEm: 48, frames: ['phone', 'cw'], transmits: 'never', remote: false, defaults: SETTINGS, links: NO_LINKS, component: BandPlanWidget },
  { id: 'bandGrid', title: () => t('radioWidgets.bands.title'), role: 'content', minWidthEm: 12, usefulWidthEm: 20, frames: ['phone', 'cw'], transmits: 'never', remote: false, defaults: SETTINGS, links: NO_LINKS, component: framePane('bandGrid'), ownFrame: true },
  { id: 'modeGrid', title: () => t('radio.pane.mode.title'), role: 'content', minWidthEm: 12, usefulWidthEm: 20, frames: ['phone', 'cw'], transmits: 'never', remote: false, defaults: SETTINGS, links: NO_LINKS, component: framePane('modeGrid'), ownFrame: true },
  { id: 'vfoA', title: () => t('radio.pane.vfoA.title'), role: 'content', minWidthEm: 20, usefulWidthEm: 40, frames: ['phone', 'cw'], transmits: 'never', remote: false, defaults: SETTINGS, links: NO_LINKS, component: framePane('vfoA'), ownFrame: true },
  { id: 'vfoB', title: () => t('radio.pane.vfoB.title'), role: 'content', minWidthEm: 16, usefulWidthEm: 32, frames: ['phone', 'cw'], transmits: 'never', remote: false, defaults: SETTINGS, links: NO_LINKS, component: framePane('vfoB'), ownFrame: true },
  { id: 'tuning', title: () => t('radio.pane.tuning.title'), role: 'content', minWidthEm: 20, usefulWidthEm: 60, frames: ['phone', 'cw'], transmits: 'never', remote: false, defaults: SETTINGS, links: NO_LINKS, component: framePane('tuning'), ownFrame: true },
  { id: 'filterDsp', title: () => t('radio.pane.filterDsp.title'), role: 'fill', weight: 1, minWidthEm: 13, minHeightEm: 9, usefulWidthEm: 22, frames: ['phone', 'cw'], transmits: 'never', remote: false, defaults: SETTINGS, links: NO_LINKS, component: framePane('filterDsp'), ownFrame: true },
  { id: 'levels', title: () => t('radio.pane.levels.title'), role: 'fill', weight: 1, minWidthEm: 13, minHeightEm: 9, usefulWidthEm: 22, frames: ['phone', 'cw'], transmits: 'never', remote: false, defaults: SETTINGS, links: NO_LINKS, component: framePane('levels'), ownFrame: true },
  { id: 'contact', title: () => t('radio.pane.contact.title'), role: 'fill', weight: 1, minWidthEm: 16, minHeightEm: 6, usefulWidthEm: 40, frames: ['phone', 'cw'], transmits: 'never', remote: false, defaults: SETTINGS, links: NO_LINKS, component: framePane('contact'), ownFrame: true },
  { id: 'lastContacts', title: () => t('recentQsos.pane.title'), role: 'fill', weight: 1, minWidthEm: 16, minHeightEm: 6, usefulWidthEm: 36, frames: ['phone', 'cw'], transmits: 'never', remote: false, defaults: SETTINGS, links: NO_LINKS, component: framePane('lastContacts'), ownFrame: true },
  { id: 'radioHead', title: () => t('radioWidgets.head.title'), role: 'content', minWidthEm: 28, frames: ['phone', 'cw'], transmits: 'never', remote: false, defaults: SETTINGS, links: NO_LINKS, component: framePane('radioHead'), ownFrame: true },
  { id: 'radioScope', title: () => t('phone.panel.scope'), role: 'fill', weight: 1, minWidthEm: 20, minHeightEm: 5, frames: ['phone', 'cw'], transmits: 'never', remote: false, defaults: SETTINGS, links: NO_LINKS, component: framePane('radioScope'), ownFrame: true },
  { id: 'bandSpots', title: () => t('phone.pane.bandActivity.title'), role: 'content', minWidthEm: 16, usefulWidthEm: 48, frames: ['phone', 'cw'], transmits: 'never', remote: false, defaults: SETTINGS, links: NO_LINKS, component: framePane('bandSpots'), ownFrame: true },
  { id: 'spots', title: () => t('phone.pane.spots.title'), role: 'fill', weight: 1, minWidthEm: 20, minHeightEm: 8, usefulWidthEm: 60, frames: ['phone', 'cw'], transmits: 'never', remote: false, defaults: SETTINGS, links: NO_LINKS, component: framePane('spots'), ownFrame: true },
  { id: 'needed', title: () => t('phone.pane.needed.title'), role: 'fill', weight: 1, minWidthEm: 20, minHeightEm: 8, usefulWidthEm: 60, frames: ['phone', 'cw'], transmits: 'never', remote: false, defaults: SETTINGS, links: NO_LINKS, component: framePane('needed'), ownFrame: true },
  { id: 'receiver', title: () => t('phone.pane.receiver.title'), role: 'content', minWidthEm: 16, usefulWidthEm: 40, frames: ['phone'], transmits: 'never', remote: false, defaults: SETTINGS, links: NO_LINKS, component: framePane('receiver'), ownFrame: true },
  { id: 'transmitter', title: () => t('phone.pane.transmitter.title'), role: 'content', minWidthEm: 16, usefulWidthEm: 40, frames: ['phone'], transmits: 'never', remote: false, defaults: SETTINGS, links: NO_LINKS, component: framePane('transmitter'), ownFrame: true },
  { id: 'rigscope', title: () => t('phone.pane.rigscope.title'), role: 'content', minWidthEm: 16, usefulWidthEm: 40, frames: ['phone'], transmits: 'never', remote: false, defaults: SETTINGS, links: NO_LINKS, component: framePane('rigscope'), ownFrame: true },
  { id: 'freedv', title: () => t('phone.pane.freedv.title'), role: 'fill', weight: 1, minWidthEm: 16, minHeightEm: 6, usefulWidthEm: 40, frames: ['phone'], transmits: 'never', remote: false, defaults: SETTINGS, links: NO_LINKS, component: framePane('freedv'), ownFrame: true },
  { id: 'decode', title: () => t('cw.pane.decode.title'), role: 'fill', weight: 2, minWidthEm: 20, minHeightEm: 6, usefulWidthEm: 60, frames: ['cw'], transmits: 'never', remote: false, defaults: SETTINGS, links: NO_LINKS, component: framePane('decode'), ownFrame: true },
  { id: 'sent', title: () => t('cw.pane.sent.title'), role: 'fill', weight: 1, minWidthEm: 16, minHeightEm: 4, usefulWidthEm: 60, frames: ['cw'], transmits: 'never', remote: false, defaults: SETTINGS, links: NO_LINKS, component: framePane('sent'), ownFrame: true },
  { id: 'copilot', title: () => t('cw.pane.copilot.title'), role: 'content', minWidthEm: 16, usefulWidthEm: 40, frames: ['cw'], transmits: 'never', remote: false, defaults: SETTINGS, links: NO_LINKS, component: framePane('copilot'), ownFrame: true },
  { id: 'rigControls', title: () => t('cw.pane.rigctl.title'), role: 'content', minWidthEm: 16, usefulWidthEm: 40, frames: ['cw'], transmits: 'never', remote: false, defaults: SETTINGS, links: NO_LINKS, component: framePane('rigControls'), ownFrame: true },
  { id: 'cockpitBoxes', title: () => t('radioWidgets.boxes.title'), role: 'fill', weight: 1, minWidthEm: 16, minHeightEm: 8, usefulWidthEm: 40, frames: ['phone', 'cw'], transmits: 'never', remote: false, defaults: SETTINGS, links: NO_LINKS, component: framePane('cockpitBoxes'), ownFrame: true },
  { id: 'compass', title: () => t('radioWidgets.compass.title'), role: 'content', minWidthEm: 23, usefulWidthEm: 28, frames: 'any', transmits: 'never', remote: false, defaults: SETTINGS, links: READS_STATION, component: CompassWidget },
] as const satisfies readonly CockpitWidgetDef[]
