// FT'S FACTORY BOARDS AND HOW FT DRAWS A WIDGET — the boards the FT screen ships with (Roster, the stock
// one, Classic, the Simple layout's, Guided and EME), and the one way a widget is drawn in FT's board frame, shared by the cockpit and the
// probe pages so neither draws a pane differently.
//
// WHAT IT GUARANTEES
//   · BAND FIRST, THEN MODE, AT THE TOP LEFT. Every board's head is the same two rows at every width class (Roster's
//     and Classic's the same height too; the Simple board's is shorter): the radio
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
//     in, `.board-pane`; a shared widget (a box the operator kept) is drawn in the box frame it has everywhere
//     (features/widgets/WidgetView). Never a box around a frame, never a title bar over a pane's own head.
//   · The boards are DATA in code: their ids are `factory:` ids, which nothing stored or imported can take, and
//     their names are the layout picker's own words, in the language on screen.
//
// NEEDED ON THIS BAND is on neither factory board: the Needed board, the roster and the decode colours already say
// what is needed. It is one tick away in ⊞ Panels, and an operator who ticked it on keeps it, at the foot of the
// decode windows' column at every width (`FT_SOME_WIDTHS`).
import type { ReactNode } from 'react'
import type { BoardItemContext } from '../../boards/BoardCanvas'
import { layoutForTier, type BoardCell, type BoardItem, type BoardLayout, type BoardTier, type ResolvedItem } from '../../boards/boardGrid'
import type { Board, BoardSettings } from '../../boards/boardSchema'
import { t } from '../../../i18n'
import { widgetById } from '../registry'
import { isBoxId } from '../../panelState'
import { CARD_LINE_KEY } from './FtWidgets'
import { WidgetView } from '../WidgetView'
import { useFtFrame } from './ftFrame'
import './ftSignals.css'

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
    md: layout([cell(0, 0, [item('callRoster')]), cell(1, 0, [item('bandActivity', 4), item('rxfreq')])], [1.5, 1]),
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

/** The Simple board's head height: the waterfall as a 96 px picture at md and lg (its title bar is behind its ⚙),
 *  a little more from xl. Its own, never this window's stored head height (that was dragged for the other two). */
const FT_SIMPLE_HEAD_FILL: Board['headFill'] = { md: 6.9, lg: 6.9, xl: 8, xxl: 8, xxxl: 8 }

/** THE SIMPLE LAYOUT'S FT BOARD (features/layout): WSJT-X's two decode windows under a short head, every panel in
 *  its compact form (features/widgets/formOption: the radio line one row with the rest behind ⋯ Radio, the
 *  waterfall a picture with its tools behind ⚙, the feeds one head line each). The head is the same two rows as
 *  the other two boards', the radio line then the waterfall alone in its cell, so the waterfall leads its cell at
 *  every width class; it is SHORTER than theirs, so a switch to or from this board is a real board switch and is
 *  never made on the air (it is not the live Classic | Roster pick). The roster, the card, Needed on this band and
 *  Stations are one ⊞ Panels tick away, and the first tick makes a board of the operator's own from it, as on any
 *  factory board. Unlike Roster and Classic it is drawn AS IT IS: this window's panel record (Full's ticks) takes
 *  nothing off it and puts nothing on it. Listed in both layouts; the stock board in Simple. What it stores is the
 *  panels' forms only: the transmit strip's and the dock's forms are the layout's, in code, and no board reaches
 *  them (features/boards/simpleForm). */
export const FT_SIMPLE_BOARD: Board = {
  v: 1,
  id: 'factory:ft-simple',
  name: '',
  frame: 'ft',
  head: FT_HEAD,
  headFill: FT_SIMPLE_HEAD_FILL,
  layouts: {
    xs: layout([cell(0, 0, [item('bandActivity'), item('rxfreq')], true)]),
    sm: layout([cell(0, 0, [item('bandActivity')]), cell(1, 0, [item('rxfreq')])], [1.2, 1]),
    md: layout([cell(0, 0, [item('bandActivity')]), cell(1, 0, [item('rxfreq')])], [1.3, 1]),
  },
  settings: { radioLine: { form: 'compact' }, waterfall: { form: 'compact' }, bandActivity: { form: 'compact' }, rxfreq: { form: 'compact' } },
}

/** THE GUIDED BOARD (features/widgets/ft/guided): FT shown as stations, not messages, for an operator who wants to be
 *  shown who to call. Under the Simple board's short head: the contact card over Workable, Calling you over Watching,
 *  and from lg the callsign card over Band Activity (compact) as a third column, so the raw decodes are in view for
 *  anyone who wants them. At xs one column, Workable and Watching as tabs. The card and Calling you are fixed heights of
 *  their own (cockpit-panes.css), so nothing under them moves when a contact starts. Drawn AS IT IS, like the Simple
 *  board: this window's panel record takes nothing off it, and a first ⊞ Panels tick makes a board of the operator's
 *  own from it. It shows the six Tx rows behind one key at the foot (components/FtDock `rowsBehindKey`), the one
 *  thing about the dock a board decides (features/boards/simpleForm says why). Listed in both layouts. */
export const FT_GUIDED_BOARD: Board = {
  v: 1,
  id: 'factory:ft-guided',
  name: '',
  frame: 'ft',
  head: FT_HEAD,
  headFill: FT_SIMPLE_HEAD_FILL,
  layouts: {
    xs: { cols: 1, cells: [cell(0, 0, [item('guidedContact')]), cell(0, 1, [item('guidedCallers')]), cell(0, 2, [item('guidedWorkable'), item('guidedWatching')], true)] },
    sm: layout([cell(0, 0, [item('guidedContact'), item('guidedWorkable')]), cell(1, 0, [item('guidedCallers'), item('guidedWatching')])], [1.55, 1]),
    lg: layout(
      [cell(0, 0, [item('guidedContact'), item('guidedWorkable')]), cell(1, 0, [item('guidedCallers'), item('guidedWatching')]), cell(2, 0, [item('recall'), item('bandActivity')])],
      [1.5, 1, 0.95],
    ),
  },
  settings: { radioLine: { form: 'compact' }, waterfall: { form: 'compact' }, bandActivity: { form: 'compact' } },
}

/** The EME board's head: the waterfall in its compact form, so its picture is taller than Classic's at the 1366 class in
 *  less of the window (its tools are behind its ⚙), and taller again where there is room: half the work on a weak signal. */
const FT_EME_HEAD_FILL: Board['headFill'] = { md: 6.9, lg: 10, xl: 12, xxl: 12, xxxl: 12 }

/** THE EME BOARD (moonbounce): the two decode windows, and the Moon (MoonPanel) over the callsign card and Stations,
 *  which takes the rest of its column. At the 1366 class the card is its one line, so the column stands whole there.
 *  Narrower, the three are tabs beside Rx Frequency. Drawn AS IT IS, like the Simple board; no board comes on by itself. */
export const FT_EME_BOARD: Board = {
  v: 1,
  id: 'factory:ft-eme',
  name: '',
  frame: 'ft',
  head: FT_HEAD,
  headFill: FT_EME_HEAD_FILL,
  layouts: {
    xs: layout([cell(0, 0, [item('bandActivity'), item('rxfreq'), item('moon'), item('stations'), item('recall')], true)]),
    sm: layout([cell(0, 0, [item('bandActivity')]), cell(1, 0, [item('rxfreq'), item('moon'), item('stations'), item('recall')], true)], [1.2, 1]),
    md: layout([cell(0, 0, [item('bandActivity')]), cell(1, 0, [item('rxfreq')]), cell(2, 0, [item('moon'), { key: CARD_LINE_KEY, widget: 'recall' }, item('stations')])], [1.22, 1.08, 0.9]),
    lg: layout([cell(0, 0, [item('bandActivity')]), cell(1, 0, [item('rxfreq')]), cell(2, 0, [item('moon'), item('recall'), item('stations')])], [1.3, 1, 0.8]),
  },
  settings: { waterfall: { form: 'compact' } },
}

/** The FT screen's two layouts, by the name the operator picks them by. */
export type FtLayoutMode = 'roster' | 'classic'

/** The factory board for a layout pick, named in the language on screen (the name is the canvas's label). */
export function ftFactoryBoard(mode: FtLayoutMode): Board {
  return mode === 'classic'
    ? { ...FT_CLASSIC_BOARD, name: t('operate.header.layout.classic.label') }
    : { ...FT_ROSTER_BOARD, name: t('operate.header.layout.roster.label') }
}

/** The widgets FT's ⊞ Panels list shows and hides (its ticks and each pane's ✕), by the ids the board names. */
export const FT_TOGGLED: readonly string[] = ['waterfall', 'rfScope', 'callRoster', 'bandActivity', 'rxfreq', 'neededBand', 'stations', 'recall', 'stats', 'recent', 'txMetersPane', 'guidedContact', 'guidedCallers', 'guidedWorkable', 'guidedWatching', 'moon']
/** The widgets that follow the factory board where the operator has made no choice (Needed on this band, which no
 *  factory board holds: it once stood at some width classes, and a record that never named it must not bring it
 *  back). Ticked on, they stand at every width, as an extra where the board lacks them; unticked, nowhere. So
 *  their tick in ⊞ Panels says whether one stands at the width on screen (the cockpit's `ftShownHere`), and is
 *  never a tick that changes nothing. */
export const FT_SOME_WIDTHS: readonly string[] = ['neededBand']

/** Whether a widget stands on the factory board at a width class (the nearest narrower one authored). */
export function ftFactoryHas(base: Board, tier: BoardTier | null, widget: string): boolean {
  return layoutForTier(base.layouts, tier)?.cells.some((c) => c.items.some((i) => i.widget === widget)) ?? false
}
/** Where a widget the factory board lacks stands when it is ticked on: the card, the stats and the recent contacts at
 *  the top of the last column (they are their own height, so the column still ends in a feed), the feeds at its foot. */
const CONTENT_EXTRAS = new Set(['moon', 'recall', 'stats', 'recent'])

/** A layout with only the widgets `keep` keeps, its emptied cells gone and its tracks closed up. */
function keepOnly(l: BoardLayout, keep: (widget: string) => boolean): BoardLayout | null {
  const cells = l.cells
    .map((c) => ({ ...c, items: c.items.filter((i) => keep(i.widget)) }))
    .filter((c) => c.items.length > 0)
    .map((c) => (c.tabs && c.items.length < 2 ? { ...c, tabs: undefined } : c))
  if (cells.length === 0) return null
  const xs = [...new Set(cells.map((c) => c.x))].sort((a, b) => a - b)
  const ys = [...new Set(cells.map((c) => c.y))].sort((a, b) => a - b)
  const out: BoardLayout = { cols: xs.length, cells: cells.map((c) => ({ ...c, x: xs.indexOf(c.x), y: ys.indexOf(c.y), w: 1 })) }
  if (l.colWeights) out.colWeights = xs.map((x) => l.colWeights![x] ?? 1)
  for (const c of out.cells) if (c.tabs === undefined) delete c.tabs
  return out
}

/** One width class's canvas with the extras ticked on: in the last column's first cell. The callsign card stands
 *  ALONE in a cell of its own at the top of its column, and the cells beside it span its row, so every cell keeps
 *  the same first widget (its React identity, boardGrid `cellKey`) at every width class: the roster and Band
 *  Activity are not remounted, and keep their sorts and filters, when the window crosses a class. At md the card,
 *  one line there (FtWidgets), heads the FIRST column (the operator's pick, 2026-11-22): at 1366×768 the last
 *  column's Band Activity has exactly six rows, and the card there took them; one line over the roster leaves both
 *  at least six. A tabbed cell (the narrow classes) takes the card as one more tab, as before. */
function withExtras(l: BoardLayout, extras: readonly string[], tier?: BoardTier): BoardLayout {
  if (extras.length === 0) return l
  const firstCell = (x: number) => l.cells.filter((c) => c.x === x).sort((a, b) => a.y - b.y)[0]
  // The extras join the last column: the decode windows'.
  const lastX = Math.max(...l.cells.map((c) => c.x))
  const target = firstCell(lastX)
  const cardX = tier === 'md' ? Math.min(...l.cells.map((c) => c.x)) : lastX
  const ownCell = extras.includes('recall') && l.cells.every((c) => c.y === 0 && c.h === 1) && !firstCell(cardX).tabs
  const top = extras.filter((e) => CONTENT_EXTRAS.has(e) && !(e === 'recall' && ownCell)).map((e) => item(e))
  const foot = extras.filter((e) => !CONTENT_EXTRAS.has(e)).map((e) => item(e))
  const cells = l.cells.map((c) => (c === target ? { ...c, items: c.tabs ? [...c.items, ...top, ...foot] : [...top, ...c.items, ...foot] } : c))
  if (!ownCell) return { ...l, cells }
  return {
    ...l,
    cells: [cell(cardX, 0, [tier === 'md' ? { key: CARD_LINE_KEY, widget: 'recall' } : item('recall')]), ...cells.map((c) => (c.x === cardX ? { ...c, y: 1 } : { ...c, h: 2 }))],
  }
}

/** The factory board as the operator's ⊞ Panels list has it: every widget it unticked (or closed with its ✕) left
 *  out, and every one it ticked that the board lacks put in (the RF scope beside the waterfall, the rest in the last
 *  column). The list is the window's own panel record, which the operator's FT layout already kept; the factory board
 *  itself is never written. `ticked` says which of `FT_SOME_WIDTHS` the operator ticked on (the record names it shown),
 *  rather than leaving it to the board. */
export function ftBoardShown(base: Board, shown: (widget: string) => boolean, ticked: (widget: string) => boolean = () => false): Board {
  const on = new Set([...Object.values(base.layouts), ...Object.values(base.head ?? {})].flatMap((l) => l?.cells.flatMap((c) => c.items.map((i) => i.widget)) ?? []))
  const keep = (w: string) => !FT_TOGGLED.includes(w) || shown(w)
  const extras = FT_TOGGLED.filter((w) => w !== 'waterfall' && w !== 'rfScope' && !on.has(w) && shown(w) && !FT_SOME_WIDTHS.includes(w))
  const forced = FT_SOME_WIDTHS.filter((w) => shown(w) && ticked(w))
  const layouts: Board['layouts'] = {}
  for (const [tier, l] of Object.entries(base.layouts) as [BoardTier, BoardLayout][]) {
    const kept = keepOnly(l, keep)
    const here = new Set(kept?.cells.flatMap((c) => c.items.map((i) => i.widget)) ?? [])
    const all = [...extras, ...forced.filter((w) => !here.has(w))]
    const next = kept ? withExtras(kept, all, tier) : all.length ? { cols: 1, cells: [cell(0, 0, all.map((e) => item(e)))] } : null
    if (next) layouts[tier] = next
  }
  const head: NonNullable<Board['head']> = {}
  for (const [tier, l] of Object.entries(base.head ?? {}) as [BoardTier, BoardLayout][]) {
    let h = keepOnly(l, keep)
    if (h && shown('rfScope') && !on.has('rfScope')) {
      const wf = h.cells.find((c) => c.items.some((i) => i.widget === 'waterfall'))
      // Beside the waterfall, in its row; with no waterfall, in that row alone.
      h = wf
        ? { cols: 2, cells: [...h.cells.map((c) => (c === wf ? c : { ...c, w: 2 })), cell(1, wf.y, [item('rfScope')])] }
        : { ...h, cells: [...h.cells, cell(0, Math.max(...h.cells.map((c) => c.y)) + 1, [item('rfScope')])] }
    }
    if (h) head[tier] = h
  }
  return { ...base, layouts: Object.keys(layouts).length ? layouts : { xs: { cols: 1, cells: [] } }, head }
}

/** The board as drawn with one widget left out of its head, its emptied rows closed up, exactly as `ftBoardShown`
 *  leaves out an unticked one. The board itself is never written: this is what is drawn while the waterfall is out in
 *  its own window (#604), on a factory board and on one of the operator's own alike. */
export function ftHeadWithout(board: Board, widget: string): Board {
  if (!board.head) return board
  const head: NonNullable<Board['head']> = {}
  for (const [tier, l] of Object.entries(board.head) as [BoardTier, BoardLayout][]) {
    const h = l ? keepOnly(l, (w) => w !== widget) : null
    if (h) head[tier] = h
  }
  return { ...board, head }
}

/** One widget as FT's frame draws it (see the header). `instance` is the widget's place on this screen. */
export function renderFtWidget({ item, settings }: BoardItemContext, scope = 'ft'): ReactNode {
  const entry = widgetById(item.widget)
  if (!entry) return null
  // A box the operator kept on FT (ftMigrate): the shared widget, in the frame the box draws everywhere.
  if (entry.source === 'box') return <FtBoxWidget box={item.key} id={item.widget} instance={`${scope}.${item.key}`} settings={settings ?? {}} />
  const Widget = entry.component
  // What the board stores for this placement (its declared options: the panel's form) goes to the panel itself.
  const body = <Widget instance={`${scope}.${item.key}`} settings={settings} />
  return entry.ownFrame ? (
    body
  ) : (
    <div className="board-pane panel" data-pane={item.widget}>
      {body}
    </div>
  )
}

/** A shared widget on FT's board. Kept from one of FT's six boxes (its key is that box's): the frame's own box where
 *  it gives one (its title, picker and ✕). Under any other key (a panel placed on the board), and where the frame
 *  gives no box: the widget in its box frame, over what the window lends. Its body asks the Conditions feeds while
 *  it is mounted, so it is drawn only while FT is the screen on screen (a hidden FT must not keep them asking); its
 *  place on the board stays, so nothing beside it moves or remounts when FT is shown again. */
function FtBoxWidget({ box, id, instance, settings }: { box: string; id: string; instance: string; settings: BoardSettings }) {
  const frame = useFtFrame()
  if (frame.active === false) return null
  return frame.renderBox && isBoxId(box) ? <>{frame.renderBox(box, id)}</> : <WidgetView id={id} instance={instance} settings={settings} />
}

/** A tabbed cell's tab: the widget's title. */
export function ftTabLabel(item: ResolvedItem): ReactNode {
  return widgetById(item.widget)?.title ?? item.key
}
