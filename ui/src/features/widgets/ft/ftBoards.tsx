// FT'S FACTORY BOARDS AND HOW FT DRAWS A WIDGET — the two boards the FT screen ships with (Roster, the stock
// one, and Classic), and the one way a widget is drawn in FT's board frame, shared by the cockpit and the
// probe pages so neither draws a pane differently.
//
// WHAT IT GUARANTEES
//   · BAND FIRST, THEN MODE, AT THE TOP LEFT. Both boards' heads are the same at every width class: the radio
//     line alone on the first row, full width, so its first group (the band) and its second (the tier) are the
//     first things at the head's top-left corner; then the waterfall, alone in its cell, so it leads its cell
//     at every width class and a tier switch never remounts it.
//   · EVERY COLUMN ENDS IN A FEED (a fill widget), so no column leaves a blank under its last pane.
//   · NO TRANSMIT CONTROL IS HERE. A board names widgets, and no widget id names a transmit control (the
//     registry's guard); Tx1–Tx6, Generate, Clear, the log box and the whole strip are the frame's own dock
//     and strip, never a board's. Classic loses its Tx messages pane for that reason: they are always in the
//     dock.
//   · ONE FRAME PER WIDGET (`renderFtWidget`). A widget that draws its own frame, or none (the radio line),
//     is drawn bare; every other one (a feed that draws its own head and body) is given the one box it stands
//     in, `.board-pane`. Never a box around a frame, never a title bar over a pane's own head.
//   · The boards are DATA in code: their ids are `factory:` ids, which nothing stored or imported can take, and
//     their names are the layout picker's own words, in the language on screen.
//
// Needed on this band joins the Roster board's third column with its widget; until then the Roster board has
// two columns at every width.
import type { ReactNode } from 'react'
import type { BoardItemContext } from '../../boards/BoardCanvas'
import type { BoardCell, BoardItem, BoardLayout, BoardTier, ResolvedItem } from '../../boards/boardGrid'
import type { Board } from '../../boards/boardSchema'
import { t } from '../../../i18n'
import { widgetById } from '../registry'

const item = (widget: string, weight?: number): BoardItem => (weight === undefined ? { key: widget, widget } : { key: widget, widget, weight })
const cell = (x: number, y: number, items: BoardItem[], tabs = false): BoardCell => ({ x, y, w: 1, h: 1, items, ...(tabs ? { tabs: true as const } : {}) })
const layout = (cells: BoardCell[], colWeights?: number[]): BoardLayout => ({ cols: cells.length, cells, ...(colWeights ? { colWeights } : {}) })

/** Both boards' head: the radio line, then the waterfall, each alone in a full-width row. */
const FT_HEAD: Partial<Record<BoardTier, BoardLayout>> = {
  xs: { cols: 1, cells: [cell(0, 0, [item('radioLine')]), cell(0, 1, [item('waterfall')])] },
}

/** The head's height at md, above the engine's stock: at 1366×768 (the supported floor) the waterfall's title bar
 *  carries the decode tools, and the stock height left its picture a few rows tall. */
const FT_HEAD_FILL: Board['headFill'] = { md: 10.5 }

/** The stock board: the call roster first, the decode windows beside it. At md the roster's column is the wider
 *  share: narrower, its ten columns ran into each other (measured at 1366×768). */
export const FT_ROSTER_BOARD: Board = {
  v: 1,
  id: 'factory:ft-roster',
  name: '',
  frame: 'ft',
  head: FT_HEAD,
  headFill: FT_HEAD_FILL,
  layouts: {
    xs: layout([cell(0, 0, [item('callRoster'), item('bandActivity'), item('rxfreq')], true)]),
    sm: layout([cell(0, 0, [item('callRoster')]), cell(1, 0, [item('bandActivity'), item('rxfreq')], true)], [1.2, 1]),
    md: layout([cell(0, 0, [item('callRoster')]), cell(1, 0, [item('bandActivity', 3), item('rxfreq')])], [1.5, 1]),
    lg: layout([cell(0, 0, [item('callRoster')]), cell(1, 0, [item('bandActivity', 4), item('rxfreq')])], [1.2, 1]),
  },
}

/** WSJT-X's arrangement: Band Activity, Rx Frequency, and the card over Stations. */
export const FT_CLASSIC_BOARD: Board = {
  v: 1,
  id: 'factory:ft-classic',
  name: '',
  frame: 'ft',
  head: FT_HEAD,
  headFill: FT_HEAD_FILL,
  layouts: {
    xs: layout([cell(0, 0, [item('bandActivity'), item('rxfreq'), item('stations'), item('recall')], true)]),
    sm: layout([cell(0, 0, [item('bandActivity')]), cell(1, 0, [item('rxfreq'), item('stations'), item('recall')], true)], [1.2, 1]),
    md: layout([cell(0, 0, [item('bandActivity')]), cell(1, 0, [item('rxfreq')]), cell(2, 0, [item('recall'), item('stations')])], [1.3, 1, 0.7]),
    lg: layout([cell(0, 0, [item('bandActivity')]), cell(1, 0, [item('rxfreq')]), cell(2, 0, [item('recall'), item('stations')])], [1.25, 1, 0.6]),
  },
}

/** The FT screen's two layouts, by the name the operator picks them by. */
export type FtLayoutMode = 'roster' | 'classic'

/** The factory board for a layout pick, named in the language on screen (the name is the canvas's label). */
export function ftFactoryBoard(mode: FtLayoutMode): Board {
  return mode === 'classic'
    ? { ...FT_CLASSIC_BOARD, name: t('operate.header.layout.classic.label') }
    : { ...FT_ROSTER_BOARD, name: t('operate.header.layout.roster.label') }
}

/** One widget as FT's frame draws it (see the header). `instance` is the widget's place on this screen. */
export function renderFtWidget({ item }: BoardItemContext, scope = 'ft'): ReactNode {
  const entry = widgetById(item.widget)
  if (!entry || entry.source !== 'cockpit') return null
  const Widget = entry.component
  const body = <Widget instance={`${scope}.${item.key}`} />
  return entry.ownFrame ? (
    body
  ) : (
    <div className="board-pane panel" data-pane={item.widget}>
      {body}
    </div>
  )
}

/** A tabbed cell's tab: the widget's title. */
export function ftTabLabel(item: ResolvedItem): ReactNode {
  return widgetById(item.widget)?.title ?? item.key
}
