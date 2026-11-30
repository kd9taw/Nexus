// HOW THE DIGITAL FRAMES DRAW A WIDGET, AND THEIR BOARDS AS THE ⊞ PANELS LIST HAS THEM — the one way a widget is
// drawn in a keyboard or image cockpit's board frame (RTTY, PSK, JTTY, JS8, Tempo, SSTV, APRS), and the factory board
// with the panes the operator unticked left out.
//
// WHAT IT GUARANTEES
//   · ONE FRAME PER WIDGET (`renderDigitalWidget`): the cockpit's own pane where the frame hands one over
//     (digitalFrame), drawn bare, since the cockpit's pane frame draws its title bar and box (the waterfall and RTTY's
//     tuning scope, which draw no frame, in a pane box as FT's waterfall is, `.digital-pane-box`); a shared panel (a
//     Conditions box) the frame hands no element for in the box frame it has everywhere, over what the window lends
//     (features/widgets/WidgetView); a frame-only cockpit widget the frame does not hand over draws nothing (never
//     FT's self-fed radio line or waterfall on another mode's screen); any other widget in its own frame or the one
//     box it stands in, `.board-pane`.
//   · NO TRANSMIT CONTROL IS HERE. A board names widgets, and no widget id names a transmit control (the registry's
//     guard): TX On, Tune, ATU, Stop TX, the mode's arming switches and abort, the keys, the send line, the latches,
//     Esc Stop and the log box are the frame's own strip and dock, never a board's.
//   · A HIDDEN WIDGET LEAVES NO HOLE (`digitalBoardShown`): its cell goes, the cells left close up, and a tabbed cell
//     down to one widget is a plain cell. The factory board itself is never written; the list is the cockpit's own
//     panel record.
import type { ReactNode } from 'react'
import type { BoardItemContext } from '../../boards/BoardCanvas'
import type { BoardCell, BoardLayout, BoardTier, ResolvedItem } from '../../boards/boardGrid'
import type { Board, BoardSettings } from '../../boards/boardSchema'
import { widgetById } from '../registry'
import { WidgetView } from '../WidgetView'
import { TX_METERS_PANE_WEIGHT } from '../../../components/TxMeters'
import { isDigitalFramePane, useDigitalFramePanes } from './digitalFrame'

/** A layout with only the widgets `keep` keeps, its emptied cells gone and its tracks closed up. A column is kept where
 *  some cell starts in it (so a cell beside a hidden one takes its row's width); a row where some cell stands in it
 *  alone. */
function keepOnly(l: BoardLayout, keep: (widget: string) => boolean): BoardLayout | null {
  const cells = l.cells
    .map((c) => ({ ...c, items: c.items.filter((i) => keep(i.widget)) }))
    .filter((c) => c.items.length > 0)
    .map((c) => (c.tabs && c.items.length < 2 ? { ...c, tabs: undefined } : c))
  if (cells.length === 0) return null
  const xs = [...new Set(cells.map((c) => c.x))].sort((a, b) => a - b)
  const rows = [...new Set(cells.flatMap((c) => Array.from({ length: c.h }, (_, i) => c.y + i)))].sort((a, b) => a - b)
  const own = rows.filter((r) => cells.some((c) => c.h === 1 && c.y === r))
  const ys = own.length > 0 ? own : rows.slice(0, 1)
  const out: BoardLayout = {
    cols: xs.length,
    cells: cells.map((c) => {
      const x = xs.indexOf(c.x)
      const w = xs.filter((v) => v >= c.x && v < c.x + c.w).length
      const span = ys.filter((v) => v >= c.y && v < c.y + c.h)
      const next: BoardCell = { ...c, x, y: Math.max(0, ys.indexOf(span[0] ?? ys[0])), w: Math.max(1, w), h: Math.max(1, span.length) }
      if (next.tabs === undefined) delete next.tabs
      return next
    }),
  }
  if (l.colWeights) out.colWeights = xs.map((x) => l.colWeights![x] ?? 1)
  if (l.rowWeights && ys.length > 1) out.rowWeights = ys.map((y) => l.rowWeights![y] ?? 1)
  return out
}

/** The factory board with only the widgets the window's ⊞ Panels list shows (see the header). */
export function digitalBoardShown(base: Board, shown: (widget: string) => boolean): Board {
  const layouts: Board['layouts'] = {}
  for (const [tier, l] of Object.entries(base.layouts) as [BoardTier, BoardLayout][]) {
    layouts[tier] = keepOnly(l, shown) ?? { cols: 1, cells: [] }
  }
  const head: NonNullable<Board['head']> = {}
  for (const [tier, l] of Object.entries(base.head ?? {}) as [BoardTier, BoardLayout][]) {
    const kept = keepOnly(l, shown)
    if (kept) head[tier] = kept
  }
  return { ...base, layouts, head }
}

/** The handed-over panes that draw no frame of their own: the frame draws their box (`.digital-pane-box`). */
const UNFRAMED: readonly string[] = ['waterfall', 'rttyTuning']

/** One widget where a digital frame stands (see the header). */
function DigitalFrameItem({ widget, instance, settings }: { widget: string; instance: string; settings: BoardSettings }) {
  const panes = useDigitalFramePanes()
  // The frame's own element wherever it hands one over (its panes, and a shared id it fills itself, as SSTV's large
  // TX meters pane on its own record); a frame-only id it does not hand over draws nothing.
  if (widget in panes) {
    const own = panes[widget]
    // A pane the cockpit hands over with a head and a body but no frame of its own (the waterfall, RTTY's tuning
    // scope) stands in a pane box, as FT's waterfall does (`.digital-pane-box`, cockpit-panes.css).
    return own != null && UNFRAMED.includes(widget) ? (
      <div className="digital-pane-box panel" data-pane={widget}>
        {own}
      </div>
    ) : (
      <>{own}</>
    )
  }
  const entry = widgetById(widget)
  if (!entry) return null
  // A shared panel (a Conditions box) the frame hands no element of its own for: the box, over what the window lends,
  // as on every other board. Spots and Needed are the two a frame may fill itself (opened on the screen's own mode).
  if (entry.source === 'box') return <WidgetView id={widget} instance={instance} settings={settings} />
  if (isDigitalFramePane(widget)) return null
  const Widget = entry.component
  const body = <Widget instance={instance} />
  return entry.ownFrame ? (
    body
  ) : (
    <div className="board-pane panel" data-pane={widget}>
      {body}
    </div>
  )
}

/** One widget as a digital frame draws it. `scope` is the screen, for the widget's instance key. */
export function renderDigitalWidget({ item, settings }: BoardItemContext, scope: string): ReactNode {
  if (!widgetById(item.widget)) return null
  return <DigitalFrameItem widget={item.widget} instance={`${scope}.${item.key}`} settings={settings ?? {}} />
}

/** A tabbed cell's tab: the widget's title. */
export function digitalTabLabel(item: ResolvedItem): ReactNode {
  return widgetById(item.widget)?.title ?? item.key
}

// ── THE FACTORY BOARDS ────────────────────────────────────────────────────────────────────────────────────────────
// Data in code: their ids are `factory:` ids, which nothing stored or imported can take. Each holds every pane its
// cockpit's ⊞ Panels list can show, so a tick only shows or hides (`digitalBoardShown`), and every column ends in a
// feed, so no column leaves a blank under its last pane. Band first, then mode, at the top left: the radio line
// alone on the head's first row.
const item = (widget: string): { key: string; widget: string } => ({ key: widget, widget })
const cell = (x: number, y: number, widgets: string[], w = 1, h = 1, tabs = false): BoardCell => ({ x, y, w, h, items: widgets.map(item), ...(tabs ? { tabs: true as const } : {}) })
const layout = (cols: number, cells: BoardCell[], colWeights?: number[]): BoardLayout => ({ cols, cells, ...(colWeights ? { colWeights } : {}) })

/** RTTY's head: the radio line; then the waterfall, the radio's scope (ticked on) and the tuning scope at its right
 *  (the operator placed it there, 2026-10-26), one row. The waterfall leads its cell at every width class, so a
 *  reflow never remounts it. */
const RTTY_HEAD = layout(3, [cell(0, 0, ['radioLine'], 3), cell(0, 1, ['waterfall']), cell(1, 1, ['rfScope']), cell(2, 1, ['rttyTuning'])], [4, 3, 1])

/** RTTY'S FACTORY BOARD: the decoded text first, the callsign card over Spots beside it, Needed from lg; the Stats
 *  pane and the last contacts (both ticked on) over Spots, and from xl the last contacts over Needed, so each column
 *  still ends in a feed. Below md the second column is one tabbed cell, and at xs the whole canvas is.
 *  THE HEAD AT sm, 8.5em: under md the app hides every divider, so the operator cannot drag the head taller, and the
 *  waterfall's header wraps to two lines there (70 px); the factory 6em left an 11.5 px picture (the operator's ruling:
 *  never a waterfall with no picture). 8.5em leaves at least 46.5 px in every language (rttyfit-probe). */
export const RTTY_BOARD: Board = {
  v: 1,
  id: 'factory:rtty',
  name: '',
  frame: 'rtty',
  head: { xs: RTTY_HEAD },
  headFill: { sm: 8.5, md: 8, lg: 10.7, xl: 13, xxl: 13, xxxl: 13 },
  layouts: {
    xs: layout(1, [cell(0, 0, ['rttyStream', 'recall', 'spotsBoard', 'neededBoard', 'stats', 'recent'], 1, 1, true)]),
    sm: layout(2, [cell(0, 0, ['rttyStream']), cell(1, 0, ['recall', 'spotsBoard', 'neededBoard', 'stats', 'recent'], 1, 1, true)], [1.4, 1]),
    md: layout(2, [cell(0, 0, ['rttyStream']), cell(1, 0, ['recall', 'stats', 'recent', 'spotsBoard'])], [1.7, 1]),
    lg: layout(3, [cell(0, 0, ['rttyStream']), cell(1, 0, ['recall', 'stats', 'recent', 'spotsBoard']), cell(2, 0, ['neededBoard'])], [1.6, 1, 0.75]),
    xl: layout(3, [cell(0, 0, ['rttyStream']), cell(1, 0, ['recall', 'stats', 'spotsBoard']), cell(2, 0, ['recent', 'neededBoard'])], [1.6, 1, 0.8]),
  },
}

/** PSK's head: the radio line; then the waterfall and the radio's scope (ticked on), one row. */
const PSK_HEAD = layout(2, [cell(0, 0, ['radioLine'], 2), cell(0, 1, ['waterfall']), cell(1, 1, ['rfScope'])], [2, 1])

/** PSK'S FACTORY BOARD: RTTY's, with PSK's decoded text and no tuning scope. */
export const PSK_BOARD: Board = {
  ...RTTY_BOARD,
  id: 'factory:psk',
  frame: 'psk',
  head: { xs: PSK_HEAD },
  layouts: Object.fromEntries(
    Object.entries(RTTY_BOARD.layouts).map(([tier, l]) => [tier, { ...l!, cells: l!.cells.map((c) => ({ ...c, items: c.items.map((i) => (i.widget === 'rttyStream' ? { key: 'pskStream', widget: 'pskStream' } : i)) })) }]),
  ),
}

/** JTTY'S FACTORY BOARD: WSJT-X's two panes side by side (All decodes, QSO frequency), the callsign card over Spots
 *  from lg, Needed from xl. JTTY has no tuning scope; the radio's scope stands beside the waterfall when ticked. */
export const JTTY_BOARD: Board = {
  v: 1,
  id: 'factory:jtty',
  name: '',
  frame: 'jtty',
  head: { xs: PSK_HEAD },
  headFill: RTTY_BOARD.headFill,
  layouts: {
    xs: layout(1, [cell(0, 0, ['jttyAll', 'jttyQso', 'recall', 'spotsBoard', 'neededBoard'], 1, 1, true)]),
    sm: layout(2, [cell(0, 0, ['jttyAll']), cell(1, 0, ['jttyQso', 'recall', 'spotsBoard', 'neededBoard'], 1, 1, true)], [1.3, 1]),
    md: layout(2, [cell(0, 0, ['jttyAll']), cell(1, 0, ['jttyQso'])], [1.3, 1]),
    lg: layout(3, [cell(0, 0, ['jttyAll']), cell(1, 0, ['jttyQso']), cell(2, 0, ['recall', 'spotsBoard'])], [1.3, 1, 0.9]),
    xl: layout(4, [cell(0, 0, ['jttyAll']), cell(1, 0, ['jttyQso']), cell(2, 0, ['recall', 'spotsBoard']), cell(3, 0, ['neededBoard'])], [1.3, 1, 0.9, 0.75]),
  },
}

/** Tempo's head: the radio line, then the waterfall, one row each. */
const TEMPO_HEAD = layout(1, [cell(0, 0, ['radioLine']), cell(0, 1, ['waterfall'])])

/** TEMPO'S FACTORY BOARD: the stations, the conversation, band activity, as the three-pane screen stood. Below md the
 *  conversation and band activity share a tabbed cell; at xs all three do. */
export const TEMPO_BOARD: Board = {
  v: 1,
  id: 'factory:tempo',
  name: '',
  frame: 'tempo',
  head: { xs: TEMPO_HEAD },
  headFill: RTTY_BOARD.headFill,
  layouts: {
    xs: layout(1, [cell(0, 0, ['tempoConversation', 'tempoStations', 'tempoBandActivity'], 1, 1, true)]),
    sm: layout(2, [cell(0, 0, ['tempoStations']), cell(1, 0, ['tempoConversation', 'tempoBandActivity'], 1, 1, true)], [0.8, 1.4]),
    md: layout(3, [cell(0, 0, ['tempoStations']), cell(1, 0, ['tempoConversation']), cell(2, 0, ['tempoBandActivity'])], [0.85, 1.4, 1]),
  },
}

/** SSTV's stack over the composer: the large TX meters pane at the view's own share against the gallery (it gives up
 *  what the cockpit's column gave it, TxMeters `TX_METERS_PANE_WEIGHT.sstv`), then the gallery, then the composer. */
const SSTV_STACK = (lead: string[]): { key: string; widget: string; weight?: number }[] => [
  ...lead.map(item),
  { key: 'txMetersPane', widget: 'txMetersPane', weight: TX_METERS_PANE_WEIGHT.sstv },
  item('sstvGallery'),
  item('sstvComposer'),
]

/** SSTV'S FACTORY BOARD: the picture being received first, the gallery over the composer beside it, the large TX
 *  meters pane (ticked on) over the gallery; the radio's scope (ticked on) beside the waterfall in the head. The waterfall stays in the
 *  head while a picture arrives. */
export const SSTV_BOARD: Board = {
  v: 1,
  id: 'factory:sstv',
  name: '',
  frame: 'sstv',
  head: { xs: PSK_HEAD },
  headFill: RTTY_BOARD.headFill,
  layouts: {
    // Below md the composer is never a tab: its warnings must be reachable by scrolling, not behind a tab.
    xs: layout(1, [{ ...cell(0, 0, ['sstvReceive', 'txMetersPane', 'sstvGallery', 'sstvComposer']), items: SSTV_STACK(['sstvReceive']) }]),
    sm: layout(2, [cell(0, 0, ['sstvReceive']), { ...cell(1, 0, []), items: SSTV_STACK([]) }], [1.2, 1]),
    md: layout(2, [cell(0, 0, ['sstvReceive']), { ...cell(1, 0, []), items: SSTV_STACK([]) }], [1.2, 1]),
  },
}

/** APRS's head: the radio line alone (APRS has no waterfall). */
const APRS_HEAD = layout(1, [cell(0, 0, ['radioLine'])])

/** APRS'S FACTORY BOARD, map on the left: the map, the stations beside it, the selected station's card over the
 *  messages heard (from lg a column of their own). Below md the stations, the card and the messages share a tabbed
 *  cell; at xs the map does too. The card is on the board at every width class, so the map never draws it over itself
 *  in the frame. */
export const APRS_BOARD: Board = {
  v: 1,
  id: 'factory:aprs',
  name: '',
  frame: 'aprs',
  head: { xs: APRS_HEAD },
  layouts: {
    xs: layout(1, [cell(0, 0, ['aprsMap', 'aprsStations', 'aprsStationCard', 'aprsMessages'], 1, 1, true)]),
    sm: layout(2, [cell(0, 0, ['aprsMap']), cell(1, 0, ['aprsStations', 'aprsStationCard', 'aprsMessages'], 1, 1, true)], [1.3, 1]),
    md: layout(2, [cell(0, 0, ['aprsMap'], 1, 2), cell(1, 0, ['aprsStations']), cell(1, 1, ['aprsStationCard', 'aprsMessages'], 1, 1, true)], [1.3, 1]),
    lg: layout(3, [cell(0, 0, ['aprsMap']), cell(1, 0, ['aprsStations']), cell(2, 0, ['aprsStationCard', 'aprsMessages'])], [1.6, 1.2, 0.8]),
  },
}

/** The same board with the map on the right (the map toolbar's side switch, stored per window). */
export const APRS_BOARD_MAP_RIGHT: Board = {
  ...APRS_BOARD,
  layouts: Object.fromEntries(
    Object.entries(APRS_BOARD.layouts).map(([tier, l]) => [
      tier,
      { ...l!, cells: l!.cells.map((c) => ({ ...c, x: l!.cols - c.x - c.w })), ...(l!.colWeights ? { colWeights: [...l!.colWeights].reverse() } : {}) },
    ]),
  ),
}

/** JS8'S FACTORY BOARD: RX over Band activity, the stations over the inbox beside them (1.3 : 1); from lg the callsign
 *  card, the Stats pane (ticked on) and Needed in a third column; the last contacts (ticked on) under the inbox, from
 *  xl in the third column. Below md the stations, the inbox and the rest share a tabbed cell; at xs everything does.
 *  The radio's scope (ticked on) stands beside the waterfall in the head. */
export const JS8_BOARD: Board = {
  v: 1,
  id: 'factory:js8',
  name: '',
  frame: 'js8',
  head: { xs: PSK_HEAD },
  headFill: RTTY_BOARD.headFill,
  layouts: {
    xs: layout(1, [cell(0, 0, ['js8Rx', 'js8Band', 'js8Stations', 'js8Inbox', 'recall', 'stats', 'recent', 'neededBoard'], 1, 1, true)]),
    sm: layout(2, [cell(0, 0, ['js8Rx', 'js8Band']), cell(1, 0, ['js8Stations', 'js8Inbox', 'recall', 'stats', 'recent', 'neededBoard'], 1, 1, true)], [1.3, 1]),
    md: layout(2, [cell(0, 0, ['js8Rx', 'js8Band']), cell(1, 0, ['js8Stations', 'js8Inbox', 'stats', 'recent'])], [1.3, 1]),
    lg: layout(3, [cell(0, 0, ['js8Rx', 'js8Band']), cell(1, 0, ['js8Stations', 'js8Inbox', 'recent']), cell(2, 0, ['recall', 'stats', 'neededBoard'])], [1.3, 1, 0.8]),
    xl: layout(3, [cell(0, 0, ['js8Rx', 'js8Band']), cell(1, 0, ['js8Stations', 'js8Inbox']), cell(2, 0, ['recall', 'stats', 'recent', 'neededBoard'])], [1.3, 1, 0.8]),
  },
}
