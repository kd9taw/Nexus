// WHAT THE PALETTE SAYS OF EACH WIDGET, AND WHAT A PLACEMENT MAY BE SET TO — one row per registry entry: the group it
// is listed under when a panel is added to a board, the one line that says what it is, and its per-placement options.
// Data only: nothing here draws, and nothing here decides where a widget may stand (that is the catalogue's `frames`,
// `homes` and `transmits`, read by features/boards/boardSchema `widgetAllowed`).
//
// WHAT IT GUARANTEES
//   · EVERY REGISTRY ENTRY HAS A ROW, AND EVERY ROW AN ENTRY. The registry refuses, at import, an entry with no row
//     here (features/widgets/registry), and its test holds the two lists equal: a widget cannot reach the palette
//     with no group or no line, and a row cannot outlive its widget.
//   · A GROUP IS ONE OF A FIXED LIST, in the order the palette shows them.
//   · AN OPTION IS DECLARED, NEVER GUESSED. A placement's options are the ones its entry lists, each with its kind, its
//     default and its range or choices; what a board stores for a placement is clamped to that list wherever a board
//     is read (features/boards/boardSchema), so a key no entry declares is dropped and a value out of range is brought
//     in. Only an option declared `portable` is written to an exported file.
//   · THE TEXT SIZE IS THE BOXES' OWN (80 to 160 %, the A− / A+ of a Conditions box): offered on the widgets drawn in
//     the shared box frame, which is what reads it (features/widgets/WidgetView), and on the two decode windows, whose
//     lists read it. Any other pane of a cockpit draws its own words and declares no option until it has one that works.
//   · WHAT A SCREEN ALREADY STORES ON ITS BOARDS IS DECLARED HERE TOO, or the gate would drop it: a Conditions box's
//     tabs and the tab it opens on, the Conditions map's goal and pinned layers. Those have no name and are not in a
//     panel's ⚙: their screen sets them.
import { t } from '../../i18n'
import type { BoardOptionSpec } from '../boards/boardSchema'
import type { FrameId } from '../boards/frames'

/** The palette's groups, in the order they are listed. */
export const WIDGET_GROUPS = ['radio', 'mode', 'contact', 'conditions', 'station'] as const
export type WidgetGroup = (typeof WIDGET_GROUPS)[number]

/** Each group's heading. Literal keys, resolved when read. */
export const WIDGET_GROUP_LABEL: Record<WidgetGroup, () => string> = {
  radio: () => t('palette.group.radio'),
  mode: () => t('palette.group.mode'),
  contact: () => t('palette.group.contact'),
  conditions: () => t('palette.group.conditions'),
  station: () => t('palette.group.station'),
}

/** A per-placement option as the registry declares it: what the board engine clamps by, and, where a panel's ⚙ offers
 *  it, its name. An option with no name is kept by the board and set by its screen's own controls (a Conditions box's
 *  tabs, the map's goal and pins), not from the ⚙. `frames`: the only screens whose ⚙ offers it (absent: all). */
export type WidgetOption = BoardOptionSpec & { readonly label?: () => string; readonly frames?: readonly FrameId[] }

/** The text size of a placement drawn in the shared box frame. */
export const TEXT_SIZE_OPTION: WidgetOption = Object.freeze({ key: 'textScale', kind: 'scale', default: 1, min: 0.8, max: 1.6, step: 0.1, portable: true, label: () => t('palette.option.textSize') })

/** A Conditions box's tabs (the widgets it holds, each a widget id) and the one it opens on: what a Conditions board
 *  stores for a box (features/conditions/conditionsBoardState reads them). */
const TABS_OPTION: WidgetOption = Object.freeze({ key: 'tabs', kind: 'ids', default: null, max: 16, portable: true })
const SHOWN_OPTION: WidgetOption = Object.freeze({ key: 'shown', kind: 'id', default: null, portable: true })

/** The options of a widget drawn in the shared box frame, and of one that draws itself. */
export const BOX_OPTIONS: readonly WidgetOption[] = Object.freeze([TEXT_SIZE_OPTION, TABS_OPTION, SHOWN_OPTION])
export const NO_OPTIONS: readonly WidgetOption[] = Object.freeze([])

/** The Conditions map's: the goal its map record is kept for, and the layers pinned to its bar (at most six, as the
 *  bar reads them: features/conditions/mapLayers `pinsOf`; an empty list is no pin, not the default three). */
export const MAP_OPTIONS: readonly WidgetOption[] = Object.freeze([
  Object.freeze({ key: 'intent', kind: 'choice', default: 'dx', choices: ['dx', 'pota', 'casual', 'vhf', 'contest', 'sats', 'prop'], portable: true }),
  Object.freeze({ key: 'pins', kind: 'ids', default: null, max: 6, portable: true }),
] as const)

/** A PANEL'S FORM, FULL OR COMPACT (features/widgets/formOption says what it guarantees): the one option of the
 *  panels a Simple board holds, the same key on each. Its default is never stored (`clampOptions` drops it). */
export const FORM_OPTION: WidgetOption = Object.freeze({ key: 'form', kind: 'choice', default: 'full', choices: Object.freeze(['full', 'compact']), portable: true, label: () => t('palette.option.form') })
export const FORM_OPTIONS: readonly WidgetOption[] = Object.freeze([FORM_OPTION])
/** The panels that declare it: a Simple board's, and the Moon, for an own board in either layout. (The POTA/SOTA hunt joins with its Simple screen.) */
export const FORM_WIDGETS: readonly string[] = ['radioLine', 'waterfall', 'radioScope', 'bandActivity', 'rxfreq', 'spots', 'moon']

/** The two decode windows' (Band Activity, Rx Frequency): their form, the text size of their rows, and bold messages. */
const BOLD_OPTION: WidgetOption = Object.freeze({ key: 'bold', kind: 'bool', default: false, portable: true, label: () => t('palette.option.bold') })
export const DECODE_OPTIONS: readonly WidgetOption[] = Object.freeze([FORM_OPTION, TEXT_SIZE_OPTION, BOLD_OPTION])

/** The callsign card's height on FT, a share of its usual one: set by its edge on the board, so it has no name here. */
const CARD_HEIGHT_OPTION: WidgetOption = Object.freeze({ key: 'height', kind: 'scale', default: 1, min: 0.6, max: 2, step: 0.1, portable: true })

/** The callsign card gives its room up while nobody is picked (features/widgets/ft/cardCloseUp). FT's alone, as its height
 *  is, and never written to a shared board: a card that is not there is a surprise on another station's screen. */
const CARD_CLOSE_OPTION: WidgetOption = Object.freeze({ key: 'closeUp', kind: 'bool', default: false, portable: false, label: () => t('palette.option.closeUp'), frames: Object.freeze(['ft'] as const) })

/** The options of the cockpit-list entries that declare any, by id; every other one declares none. */
export const OWN_OPTIONS: Readonly<Record<string, readonly WidgetOption[]>> = { conditionsMap: MAP_OPTIONS, ...Object.fromEntries(FORM_WIDGETS.map((id) => [id, FORM_OPTIONS])), bandActivity: DECODE_OPTIONS, rxfreq: DECODE_OPTIONS, recall: Object.freeze([CARD_HEIGHT_OPTION, CARD_CLOSE_OPTION]) }

export interface PaletteRow {
  readonly group: WidgetGroup
  /** One line that says what the widget is, in the language now. */
  readonly describe: () => string
}

/** Every registry entry's row (see the header). */
export const WIDGET_PALETTE: Readonly<Record<string, PaletteRow>> = {
  radioLine: { group: 'radio', describe: () => t('palette.describe.radioLine') },
  waterfall: { group: 'radio', describe: () => t('palette.describe.waterfall') },
  rfScope: { group: 'radio', describe: () => t('palette.describe.rfScope') },
  callRoster: { group: 'mode', describe: () => t('palette.describe.callRoster') },
  bandActivity: { group: 'mode', describe: () => t('palette.describe.bandActivity') },
  rxfreq: { group: 'mode', describe: () => t('palette.describe.rxfreq') },
  neededBand: { group: 'mode', describe: () => t('palette.describe.neededBand') },
  guidedContact: { group: 'contact', describe: () => t('palette.describe.guidedContact') },
  guidedCallers: { group: 'mode', describe: () => t('palette.describe.guidedCallers') },
  guidedWorkable: { group: 'mode', describe: () => t('palette.describe.guidedWorkable') },
  guidedWatching: { group: 'mode', describe: () => t('palette.describe.guidedWatching') },
  moon: { group: 'mode', describe: () => t('palette.describe.moon') },
  stations: { group: 'mode', describe: () => t('palette.describe.stations') },
  recall: { group: 'contact', describe: () => t('palette.describe.recall') },
  stats: { group: 'contact', describe: () => t('palette.describe.stats') },
  recent: { group: 'contact', describe: () => t('palette.describe.recent') },
  txMetersPane: { group: 'radio', describe: () => t('palette.describe.txMetersPane') },
  conditionsMap: { group: 'conditions', describe: () => t('palette.describe.conditionsMap') },
  neededTable: { group: 'contact', describe: () => t('palette.describe.neededTable') },
  spotsTable: { group: 'contact', describe: () => t('palette.describe.spotsTable') },
  bandMap: { group: 'radio', describe: () => t('palette.describe.bandMap') },
  otaHunt: { group: 'contact', describe: () => t('palette.describe.otaHunt') },
  otaActivate: { group: 'contact', describe: () => t('palette.describe.otaActivate') },
  satSchedule: { group: 'station', describe: () => t('palette.describe.satSchedule') },
  satPass: { group: 'station', describe: () => t('palette.describe.satPass') },
  satRadio: { group: 'station', describe: () => t('palette.describe.satRadio') },
  satLog: { group: 'contact', describe: () => t('palette.describe.satLog') },
  satBirds: { group: 'station', describe: () => t('palette.describe.satBirds') },
  satGlobe: { group: 'station', describe: () => t('palette.describe.satGlobe') },
  meterNeedle: { group: 'radio', describe: () => t('palette.describe.meterNeedle') },
  meterBars: { group: 'radio', describe: () => t('palette.describe.meterBars') },
  filterShape: { group: 'radio', describe: () => t('palette.describe.filterShape') },
  bandPlan: { group: 'radio', describe: () => t('palette.describe.bandPlan') },
  bandGrid: { group: 'radio', describe: () => t('palette.describe.bandGrid') },
  modeGrid: { group: 'radio', describe: () => t('palette.describe.modeGrid') },
  vfoA: { group: 'radio', describe: () => t('palette.describe.vfoA') },
  vfoB: { group: 'radio', describe: () => t('palette.describe.vfoB') },
  tuning: { group: 'radio', describe: () => t('palette.describe.tuning') },
  filterDsp: { group: 'radio', describe: () => t('palette.describe.filterDsp') },
  levels: { group: 'radio', describe: () => t('palette.describe.levels') },
  contact: { group: 'contact', describe: () => t('palette.describe.contact') },
  lastContacts: { group: 'contact', describe: () => t('palette.describe.lastContacts') },
  radioHeadLine: { group: 'radio', describe: () => t('palette.describe.radioHeadLine') },
  radioScope: { group: 'radio', describe: () => t('palette.describe.radioScope') },
  spots: { group: 'contact', describe: () => t('palette.describe.spots') },
  needed: { group: 'contact', describe: () => t('palette.describe.needed') },
  rigscope: { group: 'radio', describe: () => t('palette.describe.rigscope') },
  freedv: { group: 'mode', describe: () => t('palette.describe.freedv') },
  decode: { group: 'mode', describe: () => t('palette.describe.decode') },
  sent: { group: 'mode', describe: () => t('palette.describe.sent') },
  copilot: { group: 'mode', describe: () => t('palette.describe.copilot') },
  cockpitBoxes: { group: 'conditions', describe: () => t('palette.describe.cockpitBoxes') },
  compass: { group: 'station', describe: () => t('palette.describe.compass') },
  rttyStream: { group: 'mode', describe: () => t('palette.describe.rttyStream') },
  rttyTuning: { group: 'mode', describe: () => t('palette.describe.rttyTuning') },
  pskStream: { group: 'mode', describe: () => t('palette.describe.pskStream') },
  jttyAll: { group: 'mode', describe: () => t('palette.describe.jttyAll') },
  jttyQso: { group: 'mode', describe: () => t('palette.describe.jttyQso') },
  tempoStations: { group: 'mode', describe: () => t('palette.describe.tempoStations') },
  tempoConversation: { group: 'mode', describe: () => t('palette.describe.tempoConversation') },
  tempoBandActivity: { group: 'mode', describe: () => t('palette.describe.tempoBandActivity') },
  sstvReceive: { group: 'mode', describe: () => t('palette.describe.sstvReceive') },
  sstvGallery: { group: 'mode', describe: () => t('palette.describe.sstvGallery') },
  sstvComposer: { group: 'mode', describe: () => t('palette.describe.sstvComposer') },
  aprsMap: { group: 'mode', describe: () => t('palette.describe.aprsMap') },
  aprsStations: { group: 'mode', describe: () => t('palette.describe.aprsStations') },
  aprsMessages: { group: 'mode', describe: () => t('palette.describe.aprsMessages') },
  aprsStationCard: { group: 'mode', describe: () => t('palette.describe.aprsStationCard') },
  js8Rx: { group: 'mode', describe: () => t('palette.describe.js8Rx') },
  js8Band: { group: 'mode', describe: () => t('palette.describe.js8Band') },
  js8Stations: { group: 'mode', describe: () => t('palette.describe.js8Stations') },
  js8Inbox: { group: 'mode', describe: () => t('palette.describe.js8Inbox') },
  advisory: { group: 'conditions', describe: () => t('palette.describe.advisory') },
  bandAdvisor: { group: 'conditions', describe: () => t('palette.describe.bandAdvisor') },
  selection: { group: 'contact', describe: () => t('palette.describe.selection') },
  outlook: { group: 'conditions', describe: () => t('palette.describe.outlook') },
  openings: { group: 'conditions', describe: () => t('palette.describe.openings') },
  openingsLog: { group: 'conditions', describe: () => t('palette.describe.openingsLog') },
  spacewx: { group: 'conditions', describe: () => t('palette.describe.spacewx') },
  getout: { group: 'conditions', describe: () => t('palette.describe.getout') },
  bestband: { group: 'conditions', describe: () => t('palette.describe.bestband') },
  activityMatrix: { group: 'conditions', describe: () => t('palette.describe.activityMatrix') },
  beacons: { group: 'conditions', describe: () => t('palette.describe.beacons') },
  insights: { group: 'conditions', describe: () => t('palette.describe.insights') },
  chase: { group: 'contact', describe: () => t('palette.describe.chase') },
  greyline: { group: 'conditions', describe: () => t('palette.describe.greyline') },
  bandHours: { group: 'conditions', describe: () => t('palette.describe.bandHours') },
  esNowcast: { group: 'conditions', describe: () => t('palette.describe.esNowcast') },
  measuredMuf: { group: 'conditions', describe: () => t('palette.describe.measuredMuf') },
  chaseFeed: { group: 'contact', describe: () => t('palette.describe.chaseFeed') },
  satPasses: { group: 'station', describe: () => t('palette.describe.satPasses') },
  rotor: { group: 'station', describe: () => t('palette.describe.rotor') },
  contests: { group: 'contact', describe: () => t('palette.describe.contests') },
  awards: { group: 'station', describe: () => t('palette.describe.awards') },
  bandScope: { group: 'radio', describe: () => t('palette.describe.bandScope') },
  amp: { group: 'station', describe: () => t('palette.describe.amp') },
  kpOutlook: { group: 'conditions', describe: () => t('palette.describe.kpOutlook') },
  bandTiles: { group: 'conditions', describe: () => t('palette.describe.bandTiles') },
  clock: { group: 'station', describe: () => t('palette.describe.clock') },
  spotsBoard: { group: 'contact', describe: () => t('palette.describe.spotsBoard') },
  pota: { group: 'contact', describe: () => t('palette.describe.pota') },
  neededBoard: { group: 'contact', describe: () => t('palette.describe.neededBoard') },
  operators: { group: 'station', describe: () => t('palette.describe.operators') },
  activation: { group: 'contact', describe: () => t('palette.describe.activation') },
  pathDay: { group: 'conditions', describe: () => t('palette.describe.pathDay') },
  pathRegions: { group: 'conditions', describe: () => t('palette.describe.pathRegions') },
  bestTimes: { group: 'conditions', describe: () => t('palette.describe.bestTimes') },
  reach: { group: 'conditions', describe: () => t('palette.describe.reach') },
  contestRate: { group: 'contact', describe: () => t('palette.describe.contestRate') },
  contestMults: { group: 'contact', describe: () => t('palette.describe.contestMults') },
  satTimeline: { group: 'station', describe: () => t('palette.describe.satTimeline') },
  satNext: { group: 'station', describe: () => t('palette.describe.satNext') },
  coming: { group: 'conditions', describe: () => t('palette.describe.coming') },
  bandLadder: { group: 'conditions', describe: () => t('palette.describe.bandLadder') },
  satDoppler: { group: 'station', describe: () => t('palette.describe.satDoppler') },
  heardNear: { group: 'conditions', describe: () => t('palette.describe.heardNear') },
  osnBands: { group: 'conditions', describe: () => t('palette.describe.osnBands') },
  osnDxcc: { group: 'conditions', describe: () => t('palette.describe.osnDxcc') },
  osnReach: { group: 'conditions', describe: () => t('palette.describe.osnReach') },
}
