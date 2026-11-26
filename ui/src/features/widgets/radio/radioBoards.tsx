// THE PHONE AND CW FACTORY BOARDS AND HOW THEIR FRAMES DRAW A WIDGET — the board each of the two screens ships
// with, and the one way a widget is drawn in their frames (the cockpit's own pane where the frame hands one over,
// radioFrame; else the widget's self-fed form).
//
// WHAT IT GUARANTEES
//   · BAND FIRST, THEN MODE, AT THE TOP LEFT. At every width class the head's first cell opens with the band
//     control and the mode comes next: the band grid, then the mode buttons, from 1100 px; below it the dial, whose
//     first control is the band menu, then the mode buttons. The scope stands alone in the head's last row, so it
//     leads its cell at every width class and a reflow never remounts it.
//   · TWO ARRANGEMENTS OF THE SAME WIDGETS: the Console (the controls in two side columns, the meters, the dials
//     and the scope between them; the needle beside the bars from 1600 px) and the Strip (one row across the top,
//     the scope at the window's width). By the window (Console from 1600 px wide and a 1080-class height, Strip on
//     a laptop) until the operator picks one (`radioBoardArranged`, `effectiveArrangement`).
//   · CW'S OWN PLACES. CW's Levels is a speed and a pitch, so in the Console it has no column of its own: it stands
//     at the foot of the Filter and DSP column, at a small share. The Copilot stands under the decode, in the
//     decode's own column (the decode's live edge is its last line, so that is where the eyes are), and Band
//     activity leads the column right beside the decode, over the Spots list it summarises: always on screen from
//     1100 px, never a tab, never the last column.
//   · NO TRANSMIT CONTROL IS HERE. A board names widgets, and no widget id names a transmit control (the
//     registry's guard): PTT, Lock, the voice keyer, the CW keys and send line, the log line, VOX, Tune and
//     Stop TX are the frame's own strip and dock, never a board's. Split (where the rig transmits; it keys nothing)
//     is no widget either: the cockpit draws it inside the tuning row, which every head here holds at every width
//     class and in every arrangement (components/radioScreen.test.tsx holds that), so no board can drop it.
//   · ONE FRAME PER WIDGET (`renderRadioWidget`): a frame pane and a widget that draws its own frame are drawn bare;
//     every other one is given the one box it stands in, `.board-pane`.
//   · The boards are DATA in code: their ids are `factory:` ids, which nothing stored or imported can take.
import type { ComponentType, ReactNode } from 'react'
import type { BoardItemContext } from '../../boards/BoardCanvas'
import type { BoardCell, BoardItem, BoardLayout, BoardTier, ResolvedItem } from '../../boards/boardGrid'
import type { Board } from '../../boards/boardSchema'
import { widgetById } from '../registry'
import type { CockpitWidgetProps } from '../cockpitWidgets'
import { isFramePane, useRadioFramePanes } from './radioFrame'

const item = (widget: string | BoardItem): BoardItem => (typeof widget === 'string' ? { key: widget, widget } : widget)
const cell = (x: number, y: number, widgets: Array<string | BoardItem>, w = 1, h = 1, tabs = false): BoardCell => ({ x, y, w, h, items: widgets.map(item), ...(tabs ? { tabs: true as const } : {}) })
const layout = (cols: number, cells: BoardCell[], colWeights?: number[], rowWeights?: number[]): BoardLayout => ({ cols, cells, ...(colWeights ? { colWeights } : {}), ...(rowWeights ? { rowWeights } : {}) })
type Tiers = Partial<Record<BoardTier, BoardLayout>>

/** How a screen's board is arranged from 1100 px: by the window's width (Console from 1600 px, Strip below), or
 *  the one the operator picked. Below 1100 px there is one arrangement. */
export type RadioArrangement = 'auto' | 'console' | 'strip'
export const RADIO_ARRANGEMENTS: readonly RadioArrangement[] = ['auto', 'console', 'strip']

// ── THE HEAD ──────────────────────────────────────────────────────────────────────────────────────────────────
// THE CONSOLE: a column of Band, Mode and Filter and DSP on the left, Levels on the right, both the head's whole
// height; between them the meters, VFO A and VFO B, the tuning row and the scope, top to bottom.
const HEAD_CONSOLE_LG = layout(
  5,
  [
    cell(0, 0, ['bandGrid', 'modeGrid', 'filterDsp'], 1, 4),
    cell(1, 0, ['meterNeedle']),
    cell(2, 0, ['meterBars'], 2),
    cell(4, 0, ['levels'], 1, 4),
    cell(1, 1, ['vfoA'], 2),
    cell(3, 1, ['vfoB']),
    cell(1, 2, ['tuning'], 3),
    cell(1, 3, ['radioScope'], 3),
  ],
  // The needle's column is 22 % of the head, which is its 25 em at 1600 px; a side column 13 to 14 %.
  [1.4, 2.3, 2, 3, 1.3],
)
/** The Console below 1600 px, where the operator picks it: the same, bars only. */
const HEAD_CONSOLE_MD = layout(
  4,
  [
    cell(0, 0, ['bandGrid', 'modeGrid', 'filterDsp'], 1, 4),
    cell(1, 0, ['meterBars'], 2),
    cell(3, 0, ['levels'], 1, 4),
    cell(1, 1, ['vfoA']),
    cell(2, 1, ['vfoB']),
    cell(1, 2, ['tuning'], 2),
    cell(1, 3, ['radioScope'], 2),
  ],
  [1, 1.75, 1.35, 0.95],
)
// THE STRIP: band and mode, the meters and the two VFOs in one row across the top, the tuning row, then the scope
// at the window's whole width. Filter and DSP and Levels stand in the canvas.
const HEAD_STRIP_MD = layout(
  4,
  [cell(0, 0, ['bandGrid', 'modeGrid']), cell(1, 0, ['meterBars']), cell(2, 0, ['vfoA']), cell(3, 0, ['vfoB']), cell(0, 1, ['tuning'], 4), cell(0, 2, ['radioScope'], 4)],
  [1, 1.2, 1.45, 1.05],
)
/** The Strip from 2400 px: the needle beside the bars. Below it the Strip is one layout (bars only), so a frame
 *  that stands right at 1600 px (a 1366 px laptop at the app's 85 % fit is 1607) does not change its head's height
 *  when its own scrollbar comes and goes. */
const HEAD_STRIP_XL = layout(
  5,
  [cell(0, 0, ['bandGrid', 'modeGrid']), cell(1, 0, ['meterNeedle']), cell(2, 0, ['meterBars']), cell(3, 0, ['vfoA']), cell(4, 0, ['vfoB']), cell(0, 1, ['tuning'], 5), cell(0, 2, ['radioScope'], 5)],
  [1, 1.15, 1.3, 1.6, 1.2],
)
/** Below 1100 px: the dial (its band menu first), the mode buttons, the tuning row, the scope. */
const HEAD_SM = layout(2, [cell(0, 0, ['vfoA']), cell(1, 0, ['modeGrid', 'meterBars']), cell(0, 1, ['tuning'], 2), cell(0, 2, ['radioScope'], 2)], [1.2, 1])
const HEAD_XS = layout(1, [cell(0, 0, ['vfoA']), cell(0, 1, ['modeGrid']), cell(0, 2, ['tuning']), cell(0, 3, ['radioScope'])])

// CW'S CONSOLE: the same, less the Levels column. CW's Levels is a speed and a pitch, which a column the head's
// whole height held as two controls over a blank; it stands at the foot of the Filter and DSP column, at a share
// that is its two controls' (a third of the filter's), and the meters, the dials and the scope take the width.
const CW_LEVELS: BoardItem = { key: 'levels', widget: 'levels', weight: 0.45 }
const HEAD_CW_CONSOLE_LG = layout(
  4,
  [
    cell(0, 0, ['bandGrid', 'modeGrid', 'filterDsp', CW_LEVELS], 1, 4),
    cell(1, 0, ['meterNeedle']),
    cell(2, 0, ['meterBars'], 2),
    cell(1, 1, ['vfoA'], 2),
    cell(3, 1, ['vfoB']),
    cell(1, 2, ['tuning'], 3),
    cell(1, 3, ['radioScope'], 3),
  ],
  [1.4, 2.3, 2, 3],
)
const HEAD_CW_CONSOLE_MD = layout(
  3,
  [
    cell(0, 0, ['bandGrid', 'modeGrid', 'filterDsp', CW_LEVELS], 1, 4),
    cell(1, 0, ['meterBars'], 2),
    cell(1, 1, ['vfoA']),
    cell(2, 1, ['vfoB']),
    cell(1, 2, ['tuning'], 2),
    cell(1, 3, ['radioScope'], 2),
  ],
  [1, 1.75, 1.35],
)

const PHONE_HEADS: Record<RadioArrangement, Tiers> = {
  auto: { xs: HEAD_XS, sm: HEAD_SM, md: HEAD_STRIP_MD, lg: HEAD_CONSOLE_LG },
  console: { xs: HEAD_XS, sm: HEAD_SM, md: HEAD_CONSOLE_MD, lg: HEAD_CONSOLE_LG },
  strip: { xs: HEAD_XS, sm: HEAD_SM, md: HEAD_STRIP_MD, lg: HEAD_STRIP_MD, xl: HEAD_STRIP_XL },
}
const CW_HEADS: Record<RadioArrangement, Tiers> = {
  ...PHONE_HEADS,
  auto: { ...PHONE_HEADS.auto, lg: HEAD_CW_CONSOLE_LG },
  console: { ...PHONE_HEADS.console, md: HEAD_CW_CONSOLE_MD, lg: HEAD_CW_CONSOLE_LG },
}

// ── THE CANVAS ────────────────────────────────────────────────────────────────────────────────────────────────
// PHONE: three columns under the strip: who you are working, what is on the band, what you have logged. Each column
// ends in a pane that takes its spare height (the contact card, the spots feed, the last pane of the third), so a
// tall window leaves no blank under a column of strips. Under the Strip a fourth column leads: Filter and DSP and
// Levels, one shown at a time.
// CW: the decode leads, with the Copilot under it; then what is on the band (the Band activity strip over the Spots
// list it summarises), who you are working, what you have logged.
const who = (screen: 'phone' | 'cw') => (screen === 'phone' ? ['rigscope', 'stats', 'contact'] : ['stats', 'contact'])
// Phone: the band strip stands over the last contacts (two short panes), so the Spots feed keeps its column's height.
const band = (screen: 'phone' | 'cw') => (screen === 'phone' ? ['freedv', 'spots'] : ['bandSpots', 'spots'])
// The last contacts are the column's feed (`lastContacts`, the cockpit's Recent contacts pane): a column of strips
// alone could not span the meters' row.
const logged = (screen: 'phone' | 'cw') => (screen === 'phone' ? ['bandSpots', 'lastContacts', 'needed', 'cockpitBoxes'] : ['lastContacts', 'needed', 'cockpitBoxes'])
// The decode leads its cell at every width class (it is never remounted); the Copilot is the cell's foot.
const copy = (screen: 'phone' | 'cw') => (screen === 'cw' ? [cell(0, 0, ['decode', 'sent', 'copilot'], 1, 2)] : [])
// THE LARGE TX METERS PANE, ticked on purpose (the operator's ruling): one row over the "who" and "band" columns, two
// columns wide, so its dials have the width their size needs. Its row stands at the pane's own floor (the frame's
// knob, components/radioScreen.css: a share of the window's width), never more: the least row weight, so the two
// columns under it give up that height and no more, and only while it is ticked. Hidden, its row closes up
// (`radioBoardShown`) and the columns are the canvas's whole height again.
const METER_ROWS = [0.15, 1]
const meters = (x: number) => cell(x, 0, ['txMetersPane'], 2)

function canvasPlain(screen: 'phone' | 'cw'): BoardLayout {
  const lead = copy(screen)
  const x = lead.length
  // CW: the band's column stands beside the decode and is the wider of the two.
  if (x) return layout(4, [...lead, meters(1), cell(3, 0, logged(screen), 1, 2), cell(1, 1, band(screen)), cell(2, 1, who(screen))], [1.5, 1.35, 1, 0.9], METER_ROWS)
  return layout(3, [meters(0), cell(2, 0, logged(screen), 1, 2), cell(0, 1, who(screen)), cell(1, 1, band(screen))], [1, 1.25, 1], METER_ROWS)
}
function canvasWithLevels(screen: 'phone' | 'cw'): BoardLayout {
  const lead = copy(screen)
  const x = lead.length
  // CW: the band's column beside the decode, always on screen; Filter and DSP and Levels one at a time; the contact
  // over what is logged.
  if (x) return layout(4, [...lead, meters(1), cell(3, 0, [...who(screen), ...logged(screen)], 1, 2), cell(1, 1, band(screen)), cell(2, 1, ['filterDsp', 'levels'], 1, 1, true)], [1.5, 1.15, 1, 0.9], METER_ROWS)
  return layout(4, [cell(0, 0, ['filterDsp', 'levels'], 1, 2, true), meters(1), cell(3, 0, logged(screen), 1, 2), cell(1, 1, who(screen)), cell(2, 1, band(screen))], [1, 1, 1.2, 0.95], METER_ROWS)
}
function canvasSm(screen: 'phone' | 'cw'): BoardLayout {
  const first = screen === 'cw' ? ['decode', 'sent', 'copilot', 'bandSpots', 'spots', 'contact', 'needed'] : ['contact', 'spots', 'bandSpots', 'needed', 'freedv']
  const rest = ['filterDsp', 'levels', 'bandGrid', 'lastContacts', 'stats', ...(screen === 'phone' ? ['rigscope'] : []), 'txMetersPane', 'cockpitBoxes']
  return layout(2, [cell(0, 0, first, 1, 1, true), cell(1, 0, rest, 1, 1, true)], [1.2, 1])
}
function canvasXs(screen: 'phone' | 'cw'): BoardLayout {
  const all = [
    ...(screen === 'cw' ? ['decode', 'sent', 'copilot', 'bandSpots'] : []),
    'contact', 'spots', 'filterDsp', 'levels', 'bandGrid', 'meterBars',
    ...(screen === 'phone' ? ['bandSpots'] : []),
    'needed', 'lastContacts', 'stats',
    ...(screen === 'phone' ? ['rigscope', 'freedv'] : []),
    'txMetersPane', 'cockpitBoxes',
  ]
  return layout(1, [cell(0, 0, all, 1, 1, true)])
}
const canvases = (screen: 'phone' | 'cw'): Record<RadioArrangement, Tiers> => ({
  auto: { xs: canvasXs(screen), sm: canvasSm(screen), md: canvasWithLevels(screen), lg: canvasPlain(screen) },
  console: { xs: canvasXs(screen), sm: canvasSm(screen), md: canvasPlain(screen) },
  strip: { xs: canvasXs(screen), sm: canvasSm(screen), md: canvasWithLevels(screen) },
})
const PHONE_CANVASES = canvases('phone')
const CW_CANVASES = canvases('cw')

/** The scope row's height, in em, by width class. At 1366×768 and at 1920×1080 it is what the frame has left once
 *  the canvas stands at its floor, so neither window scrolls; from 2400 px it is the sheet's cap (a share of the
 *  window), which clamps every one of these on every resize. */
const RADIO_HEAD_FILL: Board['headFill'] = { md: 12, lg: 19.2, xl: 30, xxl: 30, xxxl: 30 }
/** The Strip's, where it stands at 1600 px or more: what a 1607×903 frame (that laptop) has left. */
const STRIP_HEAD_FILL: Board['headFill'] = { md: 12, lg: 18.5, xl: 30, xxl: 30, xxxl: 30 }
/** The Console's below 1600 px, where the operator picks it: its three rows over the scope leave it little, and
 *  the frame scrolls for the rest. */
const CONSOLE_HEAD_FILL: Board['headFill'] = { md: 8, lg: 19.2, xl: 30, xxl: 30, xxxl: 30 }
const FILLS: Record<RadioArrangement, Board['headFill']> = { auto: RADIO_HEAD_FILL, console: CONSOLE_HEAD_FILL, strip: STRIP_HEAD_FILL }
/** …and CW's once a radio scope is seen: its scope is two pictures (the radio's sweep over the audio), so its row is
 *  taller, as the cockpit's scope strip is (40 % against 25 %). At exactly 1366×768 and 1920×1080 the frame then
 *  scrolls by the difference, the strip and the dock parked. */
const RADIO_HEAD_FILL_RIG_SCOPE: Board['headFill'] = { md: 14, lg: 22, xl: 30, xxl: 30, xxxl: 30 }

export const PHONE_BOARD: Board = { v: 1, id: 'factory:phone', name: '', frame: 'phone', head: PHONE_HEADS.auto, headFill: RADIO_HEAD_FILL, layouts: PHONE_CANVASES.auto }
export const CW_BOARD: Board = { v: 1, id: 'factory:cw', name: '', frame: 'cw', head: CW_HEADS.auto, headFill: RADIO_HEAD_FILL, layouts: CW_CANVASES.auto }
/** CW's board with a radio scope's head height: the same board in every other respect. */
export const CW_BOARD_RIG_SCOPE: Board = { ...CW_BOARD, headFill: RADIO_HEAD_FILL_RIG_SCOPE }

/** A screen's factory board in the arrangement the operator picked (`auto`: the board itself). The same widgets
 *  in each; only where they stand differs, so a pick loses nothing. */
export function radioBoardArranged(base: Board, arrangement: RadioArrangement): Board {
  if (arrangement === 'auto') return base
  // A head height the base carries on purpose (CW's with a radio scope) is kept; the stock one is the arrangement's.
  const headFill = base.headFill === RADIO_HEAD_FILL ? FILLS[arrangement] : base.headFill
  const cw = base.frame === 'cw'
  return { ...base, head: (cw ? CW_HEADS : PHONE_HEADS)[arrangement], headFill, layouts: (cw ? CW_CANVASES : PHONE_CANVASES)[arrangement] }
}

/** The least effective window height at which `auto` stands the Console: its head and the canvas's floor need a
 *  1080-class window. A wide window shorter than this (a laptop at the app's fit) keeps the Strip. */
export const CONSOLE_MIN_HEIGHT_PX = 1060

/** The arrangement a screen draws: the operator's pick, or, on `auto`, the Strip on a window too short for the
 *  Console whatever its width (`tall`: the window is at least CONSOLE_MIN_HEIGHT_PX). */
export function effectiveArrangement(picked: RadioArrangement, tall: boolean): RadioArrangement {
  return picked === 'auto' && !tall ? 'strip' : picked
}

/** A layout with only the widgets `keep` keeps, its emptied cells gone and its tracks closed up. */
function keepOnly(l: BoardLayout, keep: (widget: string) => boolean): BoardLayout | null {
  const cells = l.cells
    .map((c) => ({ ...c, items: c.items.filter((i) => keep(i.widget)) }))
    .filter((c) => c.items.length > 0)
    .map((c) => (c.tabs && c.items.length < 2 ? { ...c, tabs: undefined } : c))
  if (cells.length === 0) return null
  const xs = [...new Set(cells.flatMap((c) => Array.from({ length: c.w }, (_, i) => c.x + i)))].sort((a, b) => a - b)
  // A row is kept where some cell stands in it alone: a row only cells taller than one row cross (the meters' row
  // with the meters hidden) holds nothing of its own, and closes up.
  const rows = [...new Set(cells.flatMap((c) => Array.from({ length: c.h }, (_, i) => c.y + i)))].sort((a, b) => a - b)
  const own = rows.filter((r) => cells.some((c) => c.h === 1 && c.y === r))
  const ys = own.length > 0 ? own : rows.slice(0, 1)
  const out: BoardLayout = {
    cols: xs.length,
    cells: cells.map((c) => {
      const x = xs.indexOf(c.x)
      const w = xs.filter((v) => v >= c.x && v < c.x + c.w).length
      const span = ys.filter((v) => v >= c.y && v < c.y + c.h)
      const next: BoardCell = { ...c, x, y: Math.max(0, ys.indexOf(span[0] ?? ys[0])), w, h: Math.max(1, span.length) }
      if (next.tabs === undefined) delete next.tabs
      return next
    }),
  }
  if (l.colWeights) out.colWeights = xs.map((x) => l.colWeights![x] ?? 1)
  if (l.rowWeights && ys.length > 1) out.rowWeights = ys.map((y) => l.rowWeights![y] ?? 1)
  return out
}

/** The factory board with only the widgets the window's ⊞ Panels list shows. The list is the cockpit's own panel
 *  record (what the operator unticked or closed with a pane's ✕); the factory board itself is never written. */
export function radioBoardShown(base: Board, shown: (widget: string) => boolean): Board {
  const layouts: Board['layouts'] = {}
  for (const [tier, l] of Object.entries(base.layouts) as [BoardTier, BoardLayout][]) {
    const kept = keepOnly(l, shown)
    layouts[tier] = kept ?? { cols: 1, cells: [] }
  }
  const head: NonNullable<Board['head']> = {}
  for (const [tier, l] of Object.entries(base.head ?? {}) as [BoardTier, BoardLayout][]) {
    const kept = keepOnly(l, shown)
    if (kept) head[tier] = kept
  }
  return { ...base, layouts, head }
}

/** One widget where a Phone or CW frame stands: the frame's own pane where it hands one over, else the widget's
 *  self-fed form, drawn bare when it draws its own frame and in the one pane box otherwise. */
function RadioFrameItem({ widget, instance, Widget, ownFrame }: { widget: string; instance: string; Widget: ComponentType<CockpitWidgetProps>; ownFrame: boolean }) {
  const panes = useRadioFramePanes()
  if (isFramePane(widget) && panes[widget] !== undefined) return <>{panes[widget]}</>
  const body = <Widget instance={instance} />
  return ownFrame ? (
    body
  ) : (
    <div className="board-pane panel" data-pane={widget}>
      {body}
    </div>
  )
}

/** One widget as the Phone and CW frames draw it. `scope` is the screen, for the widget's instance key. */
export function renderRadioWidget({ item }: BoardItemContext, scope: 'phone' | 'cw'): ReactNode {
  const entry = widgetById(item.widget)
  if (!entry || entry.source !== 'cockpit') return null
  return <RadioFrameItem widget={item.widget} instance={`${scope}.${item.key}`} Widget={entry.component} ownFrame={entry.ownFrame === true} />
}

/** A tabbed cell's tab: the widget's title. */
export function radioTabLabel(item: ResolvedItem): ReactNode {
  return widgetById(item.widget)?.title ?? item.key
}
