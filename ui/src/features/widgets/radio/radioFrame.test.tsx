// @vitest-environment jsdom
//
// THE PHONE AND CW FRAME PANES AND FACTORY BOARDS (radioFrame, radioBoards): each frame pane is registered, never a
// sender and only in the Phone and CW frames; it draws the element its frame hands over and nothing outside a frame;
// the factory boards pass the board gate whole, open with the radio's controls (band, then mode) at every width class,
// and keep only what the window's ⊞ Panels list shows.
import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render } from '@testing-library/react'
import { WIDGET_CATALOG, excludedWidgetIds, widgetById } from '../registry'
import { coerceBoard, widgetAllowed } from '../../boards/boardSchema'
import { BOARD_TIERS, layoutForTier, type BoardLayout } from '../../boards/boardGrid'
import { OPERATING_FRAME_IDS } from '../../boards/frames'
import { RADIO_FRAME_PANES, RadioFrameProvider, framePane, isFramePane } from './radioFrame'
import { CW_BOARD, PHONE_BOARD, radioBoardShown, renderRadioWidget } from './radioBoards'
import type { BoardItemContext } from '../../boards/BoardCanvas'

afterEach(cleanup)

/** The frame panes this module registers (the three self-fed widgets it may replace are registered elsewhere). */
const OWN = RADIO_FRAME_PANES.filter((id) => !['recent', 'stats', 'txMetersPane'].includes(id))
const PHONE_ONLY = ['receiver', 'transmitter', 'rigscope', 'freedv']
const CW_ONLY = ['decode', 'sent', 'copilot', 'rigControls']

const ctx = (widget: string): BoardItemContext =>
  ({ item: { key: widget, widget, role: 'content', weight: 1, stretch: false, floor: null }, cell: {} as never, settings: undefined }) as BoardItemContext

describe('the frame panes are registered', () => {
  it('every one, none left out, none a sender, each drawn in its own frame', () => {
    expect(excludedWidgetIds()).toEqual([])
    for (const id of RADIO_FRAME_PANES) {
      const e = widgetById(id)
      expect(e, id).toBeDefined()
      expect(e!.transmits, id).toBe('never')
      expect(e!.title.length, `${id} has a title`).toBeGreaterThan(0)
    }
    for (const id of OWN) {
      const e = widgetById(id)!
      expect(e.source === 'cockpit' && e.ownFrame === true, id).toBe(true)
    }
  })

  it('stand in the Phone and CW frames only, each in its own screen', () => {
    for (const id of OWN) {
      const spec = WIDGET_CATALOG.get(id)!
      for (const f of OPERATING_FRAME_IDS) {
        const own = f === 'phone' ? !CW_ONLY.includes(id) : f === 'cw' ? !PHONE_ONLY.includes(id) : false
        expect(widgetAllowed(spec, f), `${id} in ${f}`).toBe(own)
      }
      expect(widgetAllowed(spec, 'free'), `${id} on a free board`).toBe(false)
    }
  })
})

describe('a frame pane draws what its frame hands over, and nothing else', () => {
  it('outside a frame it draws nothing', () => {
    for (const id of OWN) {
      const Pane = framePane(id)
      const { container } = render(<Pane instance="t" />)
      expect(container.innerHTML, id).toBe('')
      cleanup()
    }
  })

  it('inside a frame it draws the frame’s own element, once', () => {
    const Pane = framePane('receiver')
    const { getAllByTestId } = render(
      <RadioFrameProvider panes={{ receiver: <div data-testid="rx">the cockpit's receiver</div> }}>
        <Pane instance="t" />
      </RadioFrameProvider>,
    )
    expect(getAllByTestId('rx')).toHaveLength(1)
  })

  it('a pane the frame provides as not shown draws nothing', () => {
    const { container } = render(<RadioFrameProvider panes={{ receiver: null }}>{renderRadioWidget(ctx('receiver'), 'phone')}</RadioFrameProvider>)
    expect(container.innerHTML).toBe('')
  })

  it('the frame’s recent contacts replace the self-fed widget, which draws where the frame hands none', () => {
    const own = render(<RadioFrameProvider panes={{ recent: <div data-testid="mine">mine</div> }}>{renderRadioWidget(ctx('recent'), 'phone')}</RadioFrameProvider>)
    expect(own.getAllByTestId('mine')).toHaveLength(1)
    cleanup()
    expect(isFramePane('meterBars')).toBe(false)
    // A readout the frame never hands over is drawn in the one pane box, by its own component.
    const { container } = render(<RadioFrameProvider panes={{}}>{renderRadioWidget(ctx('meterBars'), 'phone')}</RadioFrameProvider>)
    expect(container.querySelector('.board-pane[data-pane="meterBars"]')).not.toBeNull()
  })
})

const headRows = (l: BoardLayout) => [...new Set(l.cells.map((c) => c.y))].sort((a, b) => a - b)

describe('the factory boards', () => {
  for (const board of [PHONE_BOARD, CW_BOARD]) {
    it(`${board.frame}: pass the board gate whole`, () => {
      const res = coerceBoard(board, WIDGET_CATALOG)
      expect(res.ok).toBe(true)
      if (!res.ok) return
      expect(res.dropped).toEqual([])
      expect(res.droppedKeys).toEqual([])
    })

    it(`${board.frame}: band first, then mode — the radio's controls alone on the head's first row, the scope alone on its last, at every width class`, () => {
      for (const tier of BOARD_TIERS) {
        const head = layoutForTier(board.head!, tier)!
        const rows = headRows(head)
        const first = head.cells.filter((c) => c.y === rows[0])
        expect(first.map((c) => c.items.map((i) => i.widget)), tier).toEqual([['radioHead']])
        expect(first[0].x === 0 && first[0].w === head.cols, `${tier}: full width`).toBe(true)
        const last = head.cells.filter((c) => c.y === rows[rows.length - 1])
        expect(last.map((c) => c.items.map((i) => i.widget)), tier).toEqual([['radioScope']])
      }
    })

    it(`${board.frame}: the needle only from 1600 px (the Console arrangement)`, () => {
      for (const tier of BOARD_TIERS) {
        const head = layoutForTier(board.head!, tier)!
        const needle = head.cells.some((c) => c.items.some((i) => i.widget === 'meterNeedle'))
        expect(needle, tier).toBe(['lg', 'xl', 'xxl', 'xxxl'].includes(tier))
      }
    })
  }

  it('keep only what the ⊞ Panels list shows, closing up the tracks', () => {
    const shown = new Set(['radioHead', 'meterBars', 'bandPlan', 'meterNeedle', 'receiver', 'bandSpots'])
    const b = radioBoardShown(PHONE_BOARD, (w) => shown.has(w))
    for (const l of [...Object.values(b.layouts), ...Object.values(b.head ?? {})]) {
      for (const c of l!.cells) for (const i of c.items) expect(shown.has(i.widget), i.widget).toBe(true)
      for (const c of l!.cells) expect(c.x + c.w, 'a cell inside the tracks').toBeLessThanOrEqual(l!.cols)
    }
    // The scope hidden: the head ends with the readouts, the radio's controls still first and full width.
    const md = layoutForTier(b.head!, 'md')!
    expect(md.cells.find((c) => c.items[0].widget === 'radioHead')!.w).toBe(md.cols)
    expect(coerceBoard(b, WIDGET_CATALOG).ok).toBe(true)
  })
})
