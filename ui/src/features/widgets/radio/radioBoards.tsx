// THE PHONE AND CW FACTORY BOARDS AND HOW THEIR FRAMES DRAW A WIDGET — the board each of the two screens ships
// with, and the one way a widget is drawn in their frames (the cockpit's own pane where the frame hands one over,
// radioFrame; else the widget's self-fed form).
//
// WHAT IT GUARANTEES
//   · BAND FIRST, THEN MODE, AT THE TOP LEFT. Both boards' heads open with the radio's own controls (`radioHead`:
//     the band, then the mode, then the dial) alone on the first row, full width, at every width class. The scope
//     stands alone in the head's last row, so it leads its cell at every width class and a reflow never remounts it.
//   · ONE BOARD, TWO ARRANGEMENTS BY WIDTH: the Strip arrangement below 1600 px (bars only) and the Console
//     arrangement from 1600 px (the needle beside the bars), the operator's "Console from 1600, Strip on a laptop".
//   · NO TRANSMIT CONTROL IS HERE. A board names widgets, and no widget id names a transmit control (the
//     registry's guard): PTT, Lock, the voice keyer, the CW keys and send line, the log line, VOX, Split, Tune and
//     Stop TX are the frame's own strip and dock, never a board's.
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

const item = (widget: string): BoardItem => ({ key: widget, widget })
const cell = (x: number, y: number, widgets: string[], w = 1, tabs = false): BoardCell => ({ x, y, w, h: 1, items: widgets.map(item), ...(tabs ? { tabs: true as const } : {}) })
const layout = (cols: number, cells: BoardCell[], colWeights?: number[]): BoardLayout => ({ cols, cells, ...(colWeights ? { colWeights } : {}) })

/** The head of both screens' board: the radio's controls, the readouts, the scope. */
const RADIO_HEAD: Partial<Record<BoardTier, BoardLayout>> = {
  // Strip (below 1600 px): bars only.
  xs: layout(1, [cell(0, 0, ['radioHead']), cell(0, 1, ['radioScope'])]),
  md: layout(2, [cell(0, 0, ['radioHead'], 2), cell(0, 1, ['meterBars']), cell(1, 1, ['bandPlan', 'filterShape']), cell(0, 2, ['radioScope'], 2)], [1, 1]),
  // Console (from 1600 px): the needle beside the bars.
  lg: layout(3, [cell(0, 0, ['radioHead'], 3), cell(0, 1, ['meterNeedle']), cell(1, 1, ['meterBars']), cell(2, 1, ['bandPlan', 'filterShape']), cell(0, 2, ['radioScope'], 3)], [0.8, 1.4, 1]),
}

/** Phone's canvas: band activity and the feeds, the receive and transmit chains, the contact readouts. */
const PHONE_CANVAS: Partial<Record<BoardTier, BoardLayout>> = {
  xs: layout(1, [cell(0, 0, ['bandSpots', 'receiver', 'transmitter', 'rigscope', 'spots', 'needed', 'freedv', 'txMetersPane', 'stats', 'recent', 'cockpitBoxes'], 1, true)]),
  sm: layout(2, [cell(0, 0, ['bandSpots', 'spots', 'needed', 'freedv']), cell(1, 0, ['receiver', 'transmitter', 'rigscope', 'txMetersPane', 'stats', 'recent', 'cockpitBoxes'])], [1.2, 1]),
  md: layout(3, [cell(0, 0, ['bandSpots', 'spots']), cell(1, 0, ['receiver', 'transmitter', 'rigscope', 'needed', 'txMetersPane']), cell(2, 0, ['stats', 'recent', 'freedv', 'cockpitBoxes'])], [1.3, 1, 0.9]),
}

/** CW's canvas: the decode first, the sent echo, band activity, the rig controls and the copilot, the feeds. */
const CW_CANVAS: Partial<Record<BoardTier, BoardLayout>> = {
  xs: layout(1, [cell(0, 0, ['decode', 'sent', 'rigControls', 'bandSpots', 'copilot', 'spots', 'needed', 'txMetersPane', 'stats', 'recent', 'cockpitBoxes'], 1, true)]),
  sm: layout(2, [cell(0, 0, ['decode', 'sent']), cell(1, 0, ['rigControls', 'bandSpots', 'copilot', 'spots', 'needed', 'txMetersPane', 'stats', 'recent', 'cockpitBoxes'])], [1.3, 1]),
  md: layout(3, [cell(0, 0, ['decode', 'sent']), cell(1, 0, ['rigControls', 'bandSpots', 'copilot', 'needed', 'txMetersPane']), cell(2, 0, ['stats', 'recent', 'spots', 'cockpitBoxes'])], [1.4, 1, 0.9]),
}

/** The head's height at md, above the engine's stock: the scope's picture at 1366×768. */
const RADIO_HEAD_FILL: Board['headFill'] = { md: 12 }

export const PHONE_BOARD: Board = { v: 1, id: 'factory:phone', name: '', frame: 'phone', head: RADIO_HEAD, headFill: RADIO_HEAD_FILL, layouts: PHONE_CANVAS }
export const CW_BOARD: Board = { v: 1, id: 'factory:cw', name: '', frame: 'cw', head: RADIO_HEAD, headFill: RADIO_HEAD_FILL, layouts: CW_CANVAS }

/** A layout with only the widgets `keep` keeps, its emptied cells gone and its tracks closed up. */
function keepOnly(l: BoardLayout, keep: (widget: string) => boolean): BoardLayout | null {
  const cells = l.cells
    .map((c) => ({ ...c, items: c.items.filter((i) => keep(i.widget)) }))
    .filter((c) => c.items.length > 0)
    .map((c) => (c.tabs && c.items.length < 2 ? { ...c, tabs: undefined } : c))
  if (cells.length === 0) return null
  const xs = [...new Set(cells.flatMap((c) => Array.from({ length: c.w }, (_, i) => c.x + i)))].sort((a, b) => a - b)
  const ys = [...new Set(cells.map((c) => c.y))].sort((a, b) => a - b)
  const out: BoardLayout = {
    cols: xs.length,
    cells: cells.map((c) => {
      const x = xs.indexOf(c.x)
      const w = xs.filter((v) => v >= c.x && v < c.x + c.w).length
      const next: BoardCell = { ...c, x, y: ys.indexOf(c.y), w }
      if (next.tabs === undefined) delete next.tabs
      return next
    }),
  }
  if (l.colWeights) out.colWeights = xs.map((x) => l.colWeights![x] ?? 1)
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
