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

const DX: StockBoard = {
  id: 'dx',
  intent: 'dx',
  name: () => t('conditions.board.dx'),
  title: () => t('conditions.board.dx.title'),
  settings: {
    [MAP_KEY]: { pins: ['daynight', 'liveSpots', 'txPaths'] },
    chase: tabs('chase', 'chaseFeed', 'selection'),
    bandTiles: tabs('bandTiles', 'bandAdvisor', 'bestband'),
    spacewx: tabs('spacewx', 'kpOutlook'),
    getout: tabs('getout', 'greyline'),
    openings: tabs('openings', 'openingsLog'),
  },
  layouts: {
    md: layout(3, [cell(0, 0, [MAP_KEY], 2), cell(2, 0, ['spacewx', 'bandTiles', 'chase']), cell(0, 1, ['bestTimes']), cell(1, 1, ['openings', 'getout']), cell(2, 1, ['rotor'])], [1.2, 1.2, 1], [2.4, 1]),
    lg: layout(3, [cell(0, 0, ['bandTiles', 'openings', 'getout'], 1, 2), cell(1, 0, [MAP_KEY]), cell(2, 0, ['spacewx', 'rotor', 'chase'], 1, 2), cell(1, 1, ['bestTimes'])], [1, 2.6, 1.1], [2.6, 1]),
    xl: layout(3, [cell(0, 0, ['bandTiles', 'openings', 'getout'], 1, 2), cell(1, 0, [MAP_KEY]), cell(2, 0, ['spacewx', 'rotor', 'chase'], 1, 2), cell(1, 1, ['bestTimes'])], [1.5, 2.8, 1.7], [2.6, 1]),
  },
}

const POTA: StockBoard = {
  id: 'pota',
  intent: 'pota',
  name: () => t('conditions.board.pota'),
  title: () => t('conditions.board.pota.title'),
  settings: {
    [MAP_KEY]: { pins: ['ota', 'daynight', 'rings'] },
    pota: tabs('pota', 'spotsBoard'),
    bandTiles: tabs('bandTiles', 'bandAdvisor'),
    spacewx: tabs('spacewx', 'kpOutlook'),
  },
  layouts: {
    md: layout(3, [cell(0, 0, [MAP_KEY], 2), cell(2, 0, ['clock', 'spacewx', 'pota'], 1, 2), cell(0, 1, ['activation']), cell(1, 1, ['bandTiles', 'getout'])], [1.2, 1.2, 1.1], [2.4, 1]),
    lg: layout(3, [cell(0, 0, ['clock', 'bandTiles', 'getout'], 1, 2), cell(1, 0, [MAP_KEY]), cell(2, 0, ['spacewx', 'pota'], 1, 2), cell(1, 1, ['activation'])], [1, 2.6, 1.2], [2.6, 1]),
    xl: layout(3, [cell(0, 0, ['clock', 'bandTiles', 'getout'], 1, 2), cell(1, 0, [MAP_KEY]), cell(1, 1, ['activation']), cell(2, 0, ['spacewx', 'pota'], 1, 2)], [1.5, 2.8, 1.9], [2.6, 1]),
  },
}

const CONTEST: StockBoard = {
  id: 'contest',
  intent: 'contest',
  name: () => t('conditions.board.contest'),
  title: () => t('conditions.board.contest.title'),
  settings: {
    [MAP_KEY]: { pins: ['liveSpots', 'daynight', 'rings'] },
    bandTiles: tabs('bandTiles', 'openings'),
    activityMatrix: tabs('activityMatrix', 'bestband'),
    spacewx: tabs('spacewx', 'kpOutlook'),
  },
  layouts: {
    md: layout(3, [cell(0, 0, [MAP_KEY], 2), cell(2, 0, ['spacewx', 'bandTiles', 'contests'], 1, 2), cell(0, 1, ['activityMatrix']), cell(1, 1, ['rotor', 'spotsBoard'])], [1.2, 1.2, 1.1], [2.4, 1]),
    lg: layout(3, [cell(0, 0, ['bandTiles', 'activityMatrix', 'spotsBoard'], 1, 2), cell(1, 0, [MAP_KEY]), cell(1, 1, ['bandHours']), cell(2, 0, ['spacewx', 'rotor', 'operators', 'contests'], 1, 2)], [1.1, 2.5, 1.1], [2.6, 1]),
    xl: layout(3, [cell(0, 0, ['bandTiles', 'activityMatrix', 'spotsBoard'], 1, 2), cell(1, 0, [MAP_KEY]), cell(1, 1, ['bandHours']), cell(2, 0, ['spacewx', 'rotor', 'operators', 'contests'], 1, 2)], [1.6, 2.8, 1.7], [2.6, 1]),
  },
}

const SATS: StockBoard = {
  id: 'sats',
  intent: 'sats',
  name: () => t('conditions.board.sats'),
  title: () => t('conditions.board.sats.title'),
  settings: {
    [MAP_KEY]: { pins: ['sats', 'pass', 'daynight'] },
    spacewx: tabs('spacewx', 'kpOutlook'),
  },
  layouts: {
    md: layout(3, [cell(0, 0, [MAP_KEY], 2), cell(2, 0, ['clock', 'rotor', 'satPasses'], 1, 2), cell(0, 1, ['spacewx', 'getout']), cell(1, 1, ['insights'])], [1.2, 1.2, 1.1], [2.4, 1]),
    lg: layout(3, [cell(0, 0, ['clock', 'spacewx', 'getout'], 1, 2), cell(1, 0, [MAP_KEY]), cell(2, 0, ['rotor', 'satPasses'], 1, 2), cell(1, 1, ['insights'])], [1, 2.6, 1.2], [2.6, 1]),
    xl: layout(3, [cell(0, 0, ['clock', 'spacewx', 'getout'], 1, 2), cell(1, 0, [MAP_KEY]), cell(1, 1, ['insights']), cell(2, 0, ['rotor', 'selection', 'satPasses'], 1, 2)], [1.5, 2.8, 1.7], [2.6, 1]),
  },
}

const BANDWATCH: StockBoard = {
  id: 'bandwatch',
  intent: 'casual',
  name: () => t('conditions.board.bandwatch'),
  title: () => t('conditions.board.bandwatch.title'),
  settings: {
    [MAP_KEY]: { pins: ['heat', 'openings', 'daynight'] },
    activityMatrix: tabs('activityMatrix', 'bandHours'),
    openingsLog: tabs('openingsLog', 'openings'),
  },
  layouts: {
    md: layout(3, [cell(0, 0, [MAP_KEY], 2), cell(2, 0, ['bestband', 'activityMatrix', 'openingsLog'], 1, 2), cell(0, 1, ['greyline']), cell(1, 1, ['insights'])], [1.2, 1.2, 1.1], [2.4, 1]),
    lg: layout(3, [cell(0, 0, ['bestband', 'greyline', 'insights'], 1, 2), cell(1, 0, [MAP_KEY]), cell(2, 0, ['activityMatrix', 'openingsLog'], 1, 2), cell(1, 1, ['beacons'])], [1.1, 2.4, 1.2], [2.6, 1]),
    xl: layout(4, [cell(0, 0, ['bestband', 'greyline', 'insights'], 1, 2), cell(1, 0, [MAP_KEY]), cell(1, 1, ['beacons']), cell(2, 0, ['activityMatrix', 'openingsLog'], 1, 2), cell(3, 0, ['advisory', 'esNowcast', 'pathRegions'], 1, 2)], [1.1, 2.6, 1.2, 1.1], [2.6, 1]),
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
const VHF: StockBoard = {
  id: 'vhf',
  intent: 'vhf',
  name: () => t('conditions.board.vhf'),
  title: () => t('conditions.board.vhf.title'),
  settings: {
    [MAP_KEY]: { pins: ['heat', 'openings', 'liveSpots'] },
    esNowcast: tabs('esNowcast', 'openings'),
  },
  layouts: {
    md: layout(3, [cell(0, 0, [MAP_KEY], 2), cell(2, 0, ['esNowcast', 'bandTiles', 'openingsLog'], 1, 2), cell(0, 1, ['activityMatrix']), cell(1, 1, ['getout'])], [1.2, 1.2, 1.1], [2.4, 1]),
    lg: layout(3, [cell(0, 0, ['bandTiles', 'activityMatrix', 'getout'], 1, 2), cell(1, 0, [MAP_KEY]), cell(2, 0, ['esNowcast', 'openingsLog'], 1, 2), cell(1, 1, ['insights'])], [1, 2.6, 1.2], [2.6, 1]),
  },
}

/** Rove / portable: a small screen in the field — the clock, how far you get out, the bands, the activation. */
const ROVE: StockBoard = {
  id: 'rove',
  intent: 'pota',
  name: () => t('conditions.board.rove'),
  title: () => t('conditions.board.rove.title'),
  settings: {
    [MAP_KEY]: { pins: ['rings', 'gridLabels', 'liveSpots'] },},
  layouts: {
    md: layout(3, [cell(0, 0, [MAP_KEY], 2), cell(2, 0, ['clock', 'bandTiles', 'activation'], 1, 2), cell(0, 1, ['getout']), cell(1, 1, ['amp', 'spacewx'])], [1.2, 1.2, 1.1], [2.4, 1]),
  },
}

const STOCK: Readonly<Record<StockBoardId, StockBoard>> = { dx: DX, pota: POTA, contest: CONTEST, sats: SATS, bandwatch: BANDWATCH, prop: PROP, vhf: VHF, rove: ROVE }

const FACTORY_PREFIX = 'factory:conditions-'

/** A stock board as a board, named in the language on screen. */
export function conditionsFactoryBoard(id: StockBoardId): Board {
  const s = STOCK[id]
  return { v: 1, id: `${FACTORY_PREFIX}${id}`, name: s.name(), frame: 'free', layouts: s.layouts, settings: s.settings }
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

/** The default board. */
export const DEFAULT_CONDITIONS_BOARD: ConditionsBoardId = 'dx'

/** The view a board's map opens on the first time it is shown on a window: Globe for the four that were
 *  intents (as they always opened), the beam map for Contest (bearings), the flat map for Propagation (the
 *  operator's drawing) and the 3-D globe for Satellites (the 3-D-only tracked pass), which stands in as Globe
 *  on a machine that cannot draw it. After that the operator's own pick is kept, per board. */
export function boardDefaultMap(intent: MapIntent): MapChoice {
  return intent === 'contest' ? 'aeqd' : intent === 'prop' ? 'world' : intent === 'sats' ? '3d' : 'globe'
}
