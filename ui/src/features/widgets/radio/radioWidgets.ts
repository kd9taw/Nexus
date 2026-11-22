// THE PHONE/CW RADIO WIDGETS' REGISTRY ENTRIES — the cockpit list's Phone and CW part
// (features/widgets/cockpitWidgets takes this list whole). Each is a self-fed readout drawn by
// radio/RadioWidgets, content height, and none transmits: the meters, the filter shape, the band plan
// and the band grid stand in the Phone and CW frames, whose radio they read; the compass dial reads no
// radio and may stand anywhere a rotation direction is useful.
//
// The two drawn faces' floors (meterNeedle 25 em, compass 23 em) are what keep their printed labels at
// 12 px or more: the labels scale with the face (radioWidgets.test checks every label at the floor).
//
// Typed `as const`, so the registry's compile-time guard reads every id as written: an id that is a word
// of the stop line's name guard does not compile.
import { t } from '../../../i18n'
import { WIDGET_DEFAULT_SETTINGS } from '../settings'
import type { CockpitWidgetDef, WidgetLinks } from '../cockpitWidgets'
import { BandGridWidget, BandPlanWidget, CompassWidget, FilterShapeWidget, MeterBarsWidget, MeterNeedleWidget } from './RadioWidgets'

const SETTINGS = WIDGET_DEFAULT_SETTINGS
const NO_LINKS: WidgetLinks = { reads: [], publishes: [] }
const READS_STATION: WidgetLinks = { reads: ['station'], publishes: [] }

export const RADIO_WIDGETS = [
  { id: 'meterNeedle', title: () => t('radioWidgets.needle.title'), role: 'content', minWidthEm: 25, usefulWidthEm: 32, frames: ['phone', 'cw'], transmits: 'never', remote: false, defaults: SETTINGS, links: NO_LINKS, component: MeterNeedleWidget },
  { id: 'meterBars', title: () => t('radioWidgets.meters.title'), role: 'content', minWidthEm: 16, usefulWidthEm: 40, frames: ['phone', 'cw'], transmits: 'never', remote: false, defaults: SETTINGS, links: NO_LINKS, component: MeterBarsWidget },
  { id: 'filterShape', title: () => t('radioWidgets.filter.title'), role: 'content', minWidthEm: 12, usefulWidthEm: 20, frames: ['phone', 'cw'], transmits: 'never', remote: false, defaults: SETTINGS, links: NO_LINKS, component: FilterShapeWidget },
  { id: 'bandPlan', title: () => t('radioWidgets.plan.title'), role: 'content', minWidthEm: 20, usefulWidthEm: 48, frames: ['phone', 'cw'], transmits: 'never', remote: false, defaults: SETTINGS, links: NO_LINKS, component: BandPlanWidget },
  { id: 'bandGrid', title: () => t('radioWidgets.bands.title'), role: 'content', minWidthEm: 12, usefulWidthEm: 20, frames: ['phone', 'cw'], transmits: 'never', remote: false, defaults: SETTINGS, links: NO_LINKS, component: BandGridWidget },
  { id: 'compass', title: () => t('radioWidgets.compass.title'), role: 'content', minWidthEm: 23, usefulWidthEm: 28, frames: 'any', transmits: 'never', remote: false, defaults: SETTINGS, links: READS_STATION, component: CompassWidget },
] as const satisfies readonly CockpitWidgetDef[]
