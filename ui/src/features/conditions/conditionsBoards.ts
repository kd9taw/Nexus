// CONDITIONS' FACTORY BOARDS — the ready-made boards the Conditions screen ships with, one per thing an
// operator is doing there, and the gallery boards offered under "More boards". Each board sets both halves
// of what used to be two pickers: the boxes and where they stand (a layout), and the map's own record (an
// intent: its view, its layers and its colouring, remembered per board as an intent's always were).
//
// WHAT IT GUARANTEES
//   · FREE BOARDS. Every board here is on the free frame: a canvas and nothing else, so nothing on it can
//     transmit (features/boards/frames). A box's ▶ Work moves the rig and opens a cockpit; it keys nothing.
//   · THE MAP LEADS ITS CELL AT EVERY WIDTH CLASS, under one key, so a width-class switch moves its cell
//     whole and never remounts it (the map is the heaviest thing on the screen).
//   · ONE KEY IS ONE BOX, the same box at every width class, so a box keeps its tabs and its text size
//     when the window changes class.
//   · EVERY COLUMN ENDS IN A FEED or in the map, so no column leaves a blank under its last box.
//   · A BOARD IS ABOUT ITS OWN JOB. The Needed board has a screen of its own and is on none of DX chase, POTA/SOTA
//     and Contest as they ship; the HF chase feed is not on Satellites. Both can still be put on any board.
//   · EVERY BOX CAN STAND ON EVERY BOARD. A board names a few boxes; the box picker and ⋯ ▸ Add a tab offer
//     every one of the shared list's boxes on every board (`conditionsPaneChoices`).
//   · DATA IN CODE. The ids are `factory:` ids, which nothing stored or imported can take; the names are
//     the catalogue's, read at every access so they follow the language.
import type { BoardCell, BoardItem, BoardLayout, BoardTier } from '../boards/boardGrid'
import type { Board, BoardSettings } from '../boards/boardSchema'
import type { MapIntent } from '../../components/MapView'
import type { MapChoice } from '../intentMapSettings'
import { beamZoomFor, REGIONAL_EDGE_KM } from '../../mapGeo'
import { t } from '../../i18n'

/** The map's widget id and its key on every Conditions board. */
export const MAP_WIDGET = 'conditionsMap'
export const MAP_KEY = 'map'

/** The factory boards, in the order the board picker shows them. */
export const CONDITIONS_BOARD_IDS = ['dx', 'pota', 'contest', 'sats', 'bandwatch', 'prop'] as const
export type ConditionsBoardId = (typeof CONDITIONS_BOARD_IDS)[number]

/** The gallery boards (More boards ▾): offered, never the default. */
export const GALLERY_BOARD_IDS = ['vhf', 'rove'] as const
export type GalleryBoardId = (typeof GALLERY_BOARD_IDS)[number]

export type StockBoardId = ConditionsBoardId | GalleryBoardId

const item = (key: string, weight?: number): BoardItem => (weight === undefined ? { key, widget: key === MAP_KEY ? MAP_WIDGET : key } : { key, widget: key === MAP_KEY ? MAP_WIDGET : key, weight })
const cell = (x: number, y: number, keys: readonly string[], w = 1, h = 1): BoardCell => ({ x, y, w, h, items: keys.map((k) => item(k)) })
const layout = (cols: number, cells: BoardCell[], colWeights?: number[], rowWeights?: number[]): BoardLayout => ({
  cols,
  cells,
  ...(colWeights ? { colWeights } : {}),
  ...(rowWeights ? { rowWeights } : {}),
})

/** A box's tabs on its board: the box shown first, then the rest, by widget id. */
const tabs = (...ids: string[]): BoardSettings => ({ tabs: ids })

interface StockBoard {
  id: StockBoardId
  /** The map's record (view, layers, colour) this board keeps: one per board. */
  intent: MapIntent
  name: () => string
  title: () => string
  layouts: Partial<Record<BoardTier, BoardLayout>>
  settings: Record<string, BoardSettings>
}

// Width classes: md is the 1366×768 laptop, lg the 1920×1080 desktop, xl the 3440-wide screen (xxl and
// xxxl read xl's; xs and sm merge md's down, column by column).
// On the xl boards that gave up a fourth column of boxes, the two box columns took its width: the map keeps
// the share of the window it had (a little under half), so the freed width goes to the conditions boxes.

// (Heard near you, the measured half of "open now", is one tab behind the region matrix on DX chase and behind
// Getting out on POTA/SOTA; on 6m/VHF, where nothing but a near receiver counts, it stands on the board.)
// DX CHASE — "Which band, which way, right now?" The beam map (bearings are straight lines on it) with the
// reach of the bands; what is open by region now; the paths over the day; Best times to one station; the
// greyline (a tab behind who hears you); and what the sun is doing to a path. The band tiles and advisor,
// the openings and the rotor are one tab away. Chase and its feed are not on it: the board is about
// conditions, and the spots stay on Hunt ▸ Spots (the operator's ruling). The selection is a tab behind Best
// times, the other box about one station; Getting out ends the column the chase box left, so every column
// still ends in a box that can take its height.
const DX: StockBoard = {
  id: 'dx',
  intent: 'dx',
  name: () => t('conditions.board.dx'),
  title: () => t('conditions.board.dx.title'),
  settings: {
    [MAP_KEY]: { pins: ['daynight', 'reach', 'liveSpots', 'txPaths'] },
    activityMatrix: tabs('activityMatrix', 'heardNear', 'bandTiles', 'bandAdvisor', 'bestband'),
    pathRegions: tabs('pathRegions', 'openings', 'openingsLog'),
    spacewx: tabs('spacewx', 'kpOutlook', 'rotor'),
    getout: tabs('getout', 'greyline'),
    bestTimes: tabs('bestTimes', 'selection'),
  },
  layouts: {
    // The 1366×768 laptop: Reach by band needs a column's height, so it stands in the full-height column with
    // Space Wx, as on POTA/SOTA; the row under the map is tall enough for Open now by region.
    md: layout(4, [cell(0, 0, [MAP_KEY], 3), cell(3, 0, ['spacewx', 'reach', 'getout'], 1, 2), cell(0, 1, ['activityMatrix']), cell(1, 1, ['pathRegions']), cell(2, 1, ['bestTimes'])], [1, 1, 1, 1.25], [1.5, 1]),
    lg: layout(3, [cell(0, 0, ['activityMatrix', 'pathRegions'], 1, 2), cell(1, 0, [MAP_KEY]), cell(2, 0, ['spacewx', 'reach', 'getout'], 1, 2), cell(1, 1, ['bestTimes'])], [1.1, 2.5, 1.1], [2.6, 1]),
    xl: layout(3, [cell(0, 0, ['activityMatrix', 'pathRegions'], 1, 2), cell(1, 0, [MAP_KEY]), cell(2, 0, ['spacewx', 'reach', 'beacons', 'getout'], 1, 2), cell(1, 1, ['bestTimes'])], [1.5, 2.8, 1.7], [2.6, 1]),
  },
}

// POTA/SOTA — "Which activators can I actually hear?" The map with the reach of the bands (the skip zone is
// the whole question for a park hunter), the activators, the reach band by band, who hears you, the UTC day's
// clock, and the activation. Space weather and the band tiles are one tab away.
const POTA: StockBoard = {
  id: 'pota',
  intent: 'pota',
  name: () => t('conditions.board.pota'),
  title: () => t('conditions.board.pota.title'),
  settings: {
    // Reach from here is the park map's distance answer; the plain range rings are not pinned beside it.
    [MAP_KEY]: { pins: ['ota', 'reach', 'daynight'] },
    pota: tabs('pota', 'spotsBoard'),
    reach: tabs('reach', 'bandTiles', 'bandAdvisor'),
    clock: tabs('clock', 'spacewx', 'kpOutlook'),
    getout: tabs('getout', 'heardNear'),
  },
  layouts: {
    md: layout(3, [cell(0, 0, [MAP_KEY], 2), cell(2, 0, ['clock', 'reach', 'pota'], 1, 2), cell(0, 1, ['activation']), cell(1, 1, ['getout'])], [1.2, 1.2, 1.1], [2.4, 1]),
    lg: layout(3, [cell(0, 0, ['clock', 'reach', 'getout'], 1, 2), cell(1, 0, [MAP_KEY]), cell(2, 0, ['pota'], 1, 2), cell(1, 1, ['activation'])], [1, 2.4, 1.4], [2.6, 1]),
    xl: layout(3, [cell(0, 0, ['clock', 'reach', 'getout'], 1, 2), cell(1, 0, [MAP_KEY]), cell(1, 1, ['activation']), cell(2, 0, ['pota'], 1, 2)], [1.5, 2.8, 1.9], [2.6, 1]),
  },
}

// CONTEST — "Where are my rate and my multipliers this hour?" The rate of the running contest; what the spots
// would add, band by band (Available now), over the spot table they are counted from, which stands on the
// board (the operator's ruling); the beam map with the reach of the bands as its rings; the band plan over the
// next 24 hours; what is open by continent now; what the field does to the paths; the low-band windows; the
// contest calendar; and the operators. Reach by band (the rings' own box), the band tiles and the rotor are one
// tab away.
const CONTEST: StockBoard = {
  id: 'contest',
  intent: 'contest',
  name: () => t('conditions.board.contest'),
  title: () => t('conditions.board.contest.title'),
  settings: {
    [MAP_KEY]: { pins: ['liveSpots', 'reach', 'daynight', 'rings'] },
    activityMatrix: tabs('activityMatrix', 'bestband', 'bandTiles', 'openings'),
    spacewx: tabs('spacewx', 'reach', 'kpOutlook', 'rotor'),
  },
  layouts: {
    // The 1366×768 laptop: the rate leads the full-height column; the 24-hour plan's ten bands set the height of
    // the row under the map. The beam map is round, so two of the three columns hold all of it, and the third is a
    // full-height column for Available now over the spot table.
    md: layout(4, [cell(0, 0, [MAP_KEY], 2), cell(2, 0, ['contestMults', 'spotsBoard'], 1, 2), cell(3, 0, ['contestRate', 'spacewx', 'contests'], 1, 2), cell(0, 1, ['bandHours']), cell(1, 1, ['activityMatrix'])], [1.1, 1.1, 1, 1.2], [1.5, 1]),
    lg: layout(3, [cell(0, 0, ['contestMults', 'activityMatrix', 'greyline', 'spotsBoard'], 1, 2), cell(1, 0, [MAP_KEY]), cell(1, 1, ['bandHours']), cell(2, 0, ['contestRate', 'spacewx', 'operators', 'contests'], 1, 2)], [1.1, 2.5, 1.1], [2.6, 1]),
    xl: layout(3, [cell(0, 0, ['contestMults', 'activityMatrix', 'greyline', 'spotsBoard'], 1, 2), cell(1, 0, [MAP_KEY]), cell(1, 1, ['bandHours']), cell(2, 0, ['contestRate', 'spacewx', 'operators', 'contests'], 1, 2)], [1.6, 2.8, 1.7], [2.6, 1]),
  },
}

// SATELLITES — "What is the next pass I can work?" The globe with the birds and the tracked pass, over the passes
// of the next eight hours on a line of time (a wide chart: it has the map's width); beside them the next pass
// (its countdown and its track across the sky, with its frequencies with Doppler one tab behind it), the clock,
// the rotor and the list of passes, whose stars choose the birds every box here plans with. Space weather,
// Getting out and the selection are one tab away. The insights box is not on it: it printed HF band news on a
// board about passes (the operator's ruling).
const SATS: StockBoard = {
  id: 'sats',
  intent: 'sats',
  name: () => t('conditions.board.sats'),
  title: () => t('conditions.board.sats.title'),
  settings: {
    [MAP_KEY]: { pins: ['sats', 'pass', 'daynight'] },
    clock: tabs('clock', 'spacewx', 'kpOutlook'),
    satNext: tabs('satNext', 'satDoppler'),
    satPasses: tabs('satPasses', 'getout', 'selection'),
  },
  layouts: {
    md: layout(3, [cell(0, 0, [MAP_KEY], 2), cell(0, 1, ['satTimeline'], 2), cell(2, 0, ['satNext', 'clock', 'rotor', 'satPasses'], 1, 2)], [1.2, 1.2, 1.1], [2.4, 1]),
    lg: layout(3, [cell(0, 0, [MAP_KEY], 2), cell(0, 1, ['satTimeline'], 2), cell(2, 0, ['satNext', 'clock', 'rotor', 'satPasses'], 1, 2)], [1.5, 1.5, 1.2], [2.6, 1]),
  },
}

// BAND WATCH — "Where is it open, and who is on?" The flat map with who is on; the bands by region and the
// activity; what changed (the openings log) and what the band model expects to change next (Coming up); the
// plain-words insights and the beacons. The greyline is one tab behind Coming up.
const BANDWATCH: StockBoard = {
  id: 'bandwatch',
  intent: 'casual',
  name: () => t('conditions.board.bandwatch'),
  title: () => t('conditions.board.bandwatch.title'),
  settings: {
    [MAP_KEY]: { pins: ['heat', 'openings', 'daynight'] },
    activityMatrix: tabs('activityMatrix', 'bandHours'),
    openingsLog: tabs('openingsLog', 'openings'),
    coming: tabs('coming', 'greyline'),
  },
  layouts: {
    md: layout(3, [cell(0, 0, [MAP_KEY], 2), cell(2, 0, ['bestband', 'activityMatrix', 'openingsLog'], 1, 2), cell(0, 1, ['coming']), cell(1, 1, ['insights'])], [1.2, 1.2, 1.1], [2.4, 1]),
    lg: layout(3, [cell(0, 0, ['bestband', 'coming', 'insights'], 1, 2), cell(1, 0, [MAP_KEY]), cell(2, 0, ['activityMatrix', 'openingsLog'], 1, 2), cell(1, 1, ['beacons'])], [1.1, 2.4, 1.2], [2.6, 1]),
    xl: layout(4, [cell(0, 0, ['bestband', 'coming', 'insights'], 1, 2), cell(1, 0, [MAP_KEY]), cell(1, 1, ['beacons']), cell(2, 0, ['activityMatrix', 'openingsLog'], 1, 2), cell(3, 0, ['advisory', 'esNowcast', 'pathRegions'], 1, 2)], [1.1, 2.6, 1.2, 1.1], [2.6, 1]),
  },
}

/** The operator's drawing: the propagation map with its MUF card and a column of Space Wx, Bands for you
 *  and Openings beside it; Best times, Getting out and Greyline across the foot. */
const PROP: StockBoard = {
  id: 'prop',
  intent: 'prop',
  name: () => t('conditions.board.prop'),
  title: () => t('conditions.board.prop.title'),
  settings: {
    [MAP_KEY]: { pins: ['daynight', 'mufBands', 'muf', 'txPaths'] },
    spacewx: tabs('spacewx', 'kpOutlook'),
    // The drawing's Openings box, with its log a tab away: the log is a feed, so it holds its column's foot.
    openingsLog: { tabs: ['openings', 'openingsLog', 'esNowcast'], shown: 'openings' },
    greyline: tabs('greyline', 'pathDay'),
  },
  layouts: {
    md: layout(3, [cell(0, 0, [MAP_KEY], 2), cell(2, 0, ['spacewx', 'bandTiles', 'openingsLog']), cell(0, 1, ['bestTimes']), cell(1, 1, ['getout']), cell(2, 1, ['greyline'])], [1.2, 1.2, 1.15], [2.4, 1]),
    lg: layout(3, [cell(0, 0, [MAP_KEY], 2), cell(2, 0, ['spacewx', 'bandTiles', 'openingsLog']), cell(0, 1, ['bestTimes']), cell(1, 1, ['getout']), cell(2, 1, ['greyline'])], [1.5, 1, 1], [2.45, 1]),
    xl: layout(4, [cell(0, 0, [MAP_KEY], 2), cell(2, 0, ['spacewx', 'bandTiles', 'openingsLog']), cell(3, 0, ['measuredMuf', 'pathRegions'], 1, 2), cell(0, 1, ['bestTimes']), cell(1, 1, ['getout']), cell(2, 1, ['greyline'])], [1.3, 1.1, 1.1, 1], [2.2, 1]),
  },
}

/** 6m/VHF: the old intent of that name, as a board — band heat and openings over the map, Sporadic-E and
 *  the openings beside it. */
// 6m/VHF — "Is the magic band open, and how?" The map with the band heat and the openings; the Sporadic-E
// nowcast; the band ladder (10 m to 70 cm against the five ways VHF opens); who is heard near you and who hears
// you; what changed; and the Kp outlook (the aurora's). No HF box stands on it at rest: the
// band tiles and the activity matrix are one tab away.
const VHF: StockBoard = {
  id: 'vhf',
  intent: 'vhf',
  name: () => t('conditions.board.vhf'),
  title: () => t('conditions.board.vhf.title'),
  settings: {
    [MAP_KEY]: { pins: ['heat', 'openings', 'liveSpots'] },
    esNowcast: tabs('esNowcast', 'openings', 'bandTiles', 'activityMatrix'),
    kpOutlook: tabs('kpOutlook', 'insights'),
  },
  layouts: {
    md: layout(3, [cell(0, 0, [MAP_KEY], 2), cell(2, 0, ['esNowcast', 'bandLadder', 'kpOutlook', 'openingsLog'], 1, 2), cell(0, 1, ['heardNear']), cell(1, 1, ['getout'])], [1.2, 1.2, 1.1], [2.4, 1]),
    lg: layout(3, [cell(0, 0, ['esNowcast', 'bandLadder', 'getout'], 1, 2), cell(1, 0, [MAP_KEY], 1, 2), cell(2, 0, ['heardNear', 'kpOutlook', 'openingsLog'], 1, 2)], [1, 2.6, 1.2], [2.6, 1]),
  },
}

/** Rove / portable: a small screen in the field — the clock, how far you get out, the bands, the activation.
 *  Space Wx stands in the full-height column, above the activation, which takes what is left: in the row under
 *  the map, beside the amplifier, it ran below the window at 1366 (and at 1920 on a storm day, when it says more). */
const ROVE: StockBoard = {
  id: 'rove',
  intent: 'pota',
  name: () => t('conditions.board.rove'),
  title: () => t('conditions.board.rove.title'),
  settings: {
    [MAP_KEY]: { pins: ['reach', 'rings', 'gridLabels', 'liveSpots'] },
  },
  layouts: {
    md: layout(3, [cell(0, 0, [MAP_KEY], 2), cell(2, 0, ['clock', 'bandTiles', 'spacewx', 'activation'], 1, 2), cell(0, 1, ['getout']), cell(1, 1, ['amp'])], [1.2, 1.2, 1.1], [2.4, 1]),
  },
}

const STOCK: Readonly<Record<StockBoardId, StockBoard>> = { dx: DX, pota: POTA, contest: CONTEST, sats: SATS, bandwatch: BANDWATCH, prop: PROP, vhf: VHF, rove: ROVE }

const FACTORY_PREFIX = 'factory:conditions-'

/** THE OPEN SPOTTING NETWORK'S BOXES, AS TABS ONLY, and only where its band figures are in use on this station:
 *  box key → the box's tab one behind it, so the forecast sits beside the box it reads with (the model's Coming
 *  up, the measured Getting Out). None stands at rest, so no layout changes. Contest has none (the figures
 *  pause in one); Satellites, 6m/VHF and Rove are about something else. */
const OSN_TABS: Partial<Record<StockBoardId, Readonly<Record<string, string>>>> = {
  dx: { activityMatrix: 'osnBands', getout: 'osnReach', pathRegions: 'osnDxcc' },
  bandwatch: { coming: 'osnBands', activityMatrix: 'osnDxcc' },
  prop: { getout: 'osnReach' },
  pota: { getout: 'osnReach' },
}

function withOsnTabs(id: StockBoardId, settings: StockBoard['settings']): StockBoard['settings'] {
  const out = { ...settings }
  for (const [key, tab] of Object.entries(OSN_TABS[id] ?? {})) {
    const own = settings[key] ?? {}
    const [first, ...rest] = Array.isArray(own.tabs) ? (own.tabs as string[]) : [key]
    out[key] = { ...own, tabs: [first, tab, ...rest] }
  }
  return out
}

/** A stock board as a board, named in the language on screen. `osnFigures`: the band figures are in use. */
export function conditionsFactoryBoard(id: StockBoardId, osnFigures = false): Board {
  const s = STOCK[id]
  return { v: 1, id: `${FACTORY_PREFIX}${id}`, name: s.name(), frame: 'free', layouts: s.layouts, settings: osnFigures ? withOsnTabs(id, s.settings) : s.settings }
}

/** A stock board's id from a board id, or null for any other board. */
export function stockIdOf(boardId: string): StockBoardId | null {
  if (!boardId.startsWith(FACTORY_PREFIX)) return null
  const id = boardId.slice(FACTORY_PREFIX.length)
  return id in STOCK ? (id as StockBoardId) : null
}

/** The map record a stock board keeps. */
export function stockIntent(id: StockBoardId): MapIntent {
  return STOCK[id].intent
}

/** What a stock board is for, in a sentence (the picker's tooltip). */
export function stockTitle(id: StockBoardId): string {
  return STOCK[id].title()
}

/** The boards whose question is about the region round the grid: one hop for a park hunter, a sporadic-E
 *  cloud for a 6 m operator, a rover's own reach. */
const REGIONAL: readonly StockBoardId[] = ['pota', 'vhf', 'rove']

/** The zoom a board's BEAM map opens on and Reset returns to: the Regional preset (the grid at the centre,
 *  `REGIONAL_EDGE_KM` to the map's short edge) on the regional boards; undefined (the whole Earth) on every
 *  other board and on the operator's own. Where the map starts, never a limit. */
export function boardBeamZoom(id: StockBoardId | null): number | undefined {
  return id != null && REGIONAL.includes(id) ? beamZoomFor(REGIONAL_EDGE_KM) : undefined
}

/** The default board. */
export const DEFAULT_CONDITIONS_BOARD: ConditionsBoardId = 'dx'

/** The view a board's map opens on the first time it is shown on a window: the one that answers the board's
 *  question. The beam map where the question is a bearing and a distance from the grid (DX chase, Contest,
 *  the park boards, 6 m), the flat map where it is the ionosphere or who is on (Propagation, the operator's
 *  drawing; Band watch), and the 3-D globe for Satellites (the 3-D-only tracked pass), which stands in as
 *  Globe on a machine that cannot draw it. After that the operator's own pick is kept, per board. */
export function boardDefaultMap(intent: MapIntent): MapChoice {
  if (intent === 'sats') return '3d'
  // The ionosphere and who is on, where: the flat map (the operator's propagation drawing).
  if (intent === 'prop' || intent === 'casual') return 'world'
  // Bearings and distance from the grid: the beam map (DX chase, Contest, the park boards, 6 m).
  return 'aeqd'
}
