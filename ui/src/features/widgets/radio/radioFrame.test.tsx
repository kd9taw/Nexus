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
import { CW_BOARD, PHONE_BOARD, RADIO_ARRANGEMENTS, effectiveArrangement, phoneBoardFreedv, radioBoardArranged, radioBoardShown, renderRadioWidget } from './radioBoards'
import type { BoardItemContext } from '../../boards/BoardCanvas'

afterEach(cleanup)

/** The frame panes this module registers (the three self-fed widgets it may replace are registered elsewhere). */
const OWN = RADIO_FRAME_PANES.filter((id) => !['recent', 'stats', 'txMetersPane'].includes(id))
const PHONE_ONLY = ['rigscope', 'freedv']
/** The band control's widget and the mode's: the head's first two, in this order. */
const BAND_FIRST = ['bandGrid', 'vfoA']
const CW_ONLY = ['decode', 'sent', 'copilot']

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
    const Pane = framePane('filterDsp')
    const { getAllByTestId } = render(
      <RadioFrameProvider panes={{ filterDsp: <div data-testid="rx">the cockpit's Filter and DSP</div> }}>
        <Pane instance="t" />
      </RadioFrameProvider>,
    )
    expect(getAllByTestId('rx')).toHaveLength(1)
  })

  it('a pane the frame provides as not shown draws nothing', () => {
    const { container } = render(<RadioFrameProvider panes={{ filterDsp: null }}>{renderRadioWidget(ctx('filterDsp'), 'phone')}</RadioFrameProvider>)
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

    for (const arrangement of RADIO_ARRANGEMENTS) {
      const arranged = radioBoardArranged(board, arrangement)

      it(`${board.frame}, ${arrangement}: passes the board gate whole`, () => {
        const res = coerceBoard(arranged, WIDGET_CATALOG)
        expect(res.ok).toBe(true)
        if (res.ok) expect([res.dropped, res.droppedKeys]).toEqual([[], []])
      })

      it(`${board.frame}, ${arrangement}: band first, then mode, at the head's top left; the scope alone on its last row, at every width class`, () => {
        for (const tier of BOARD_TIERS) {
          const head = layoutForTier(arranged.head!, tier)!
          const rows = headRows(head)
          // Reading order: the head's widgets by row, then column, then place in their stack.
          const order = [...head.cells].sort((a, b) => a.y - b.y || a.x - b.x).flatMap((c) => c.items.map((i) => i.widget))
          const lead = head.cells.find((c) => c.x === 0 && c.y === rows[0])!
          expect(BAND_FIRST, `${tier}: the top-left cell opens with the band control`).toContain(lead.items[0].widget)
          // The mode is the next group: the band's own cell's second widget, or the next cell's first. (Below
          // 1100 px the dial's own band menu is the band control, and the mode buttons are the next cell.)
          expect(order.indexOf('modeGrid'), `${tier}: the mode follows the band`).toBe(order.indexOf(lead.items[0].widget) + 1)
          const last = head.cells.filter((c) => c.y === rows[rows.length - 1] && c.h === 1)
          expect(last.map((c) => c.items.map((i) => i.widget)), tier).toEqual([['radioScope']])
        }
      })

      it(`${board.frame}, ${arrangement}: the same widgets at every width class from 1100 px, so a pick or a resize loses none`, () => {
        const at = (tier: 'md' | 'lg') => new Set([...layoutForTier(arranged.head!, tier)!.cells, ...layoutForTier(arranged.layouts, tier)!.cells].flatMap((c) => c.items.map((i) => i.widget)))
        const md = at('md')
        const lg = at('lg')
        // The needle is the one widget a width class adds.
        lg.delete('meterNeedle')
        md.delete('meterNeedle')
        expect([...lg].sort()).toEqual([...md].sort())
        expect([...at('md')].sort().filter((w) => w !== 'meterNeedle')).toEqual([...new Set([...layoutForTier(board.head!, 'md')!.cells, ...layoutForTier(board.layouts, 'md')!.cells].flatMap((c) => c.items.map((i) => i.widget)))].sort())
      })
    }

    it(`${board.frame}: the needle only from 1600 px (the Console) and from 2400 px in the Strip`, () => {
      for (const arrangement of RADIO_ARRANGEMENTS)
        for (const tier of BOARD_TIERS) {
          const head = layoutForTier(radioBoardArranged(board, arrangement).head!, tier)!
          const needle = head.cells.some((c) => c.items.some((i) => i.widget === 'meterNeedle'))
          const from = arrangement === 'strip' ? ['xl', 'xxl', 'xxxl'] : ['lg', 'xl', 'xxl', 'xxxl']
          expect(needle, `${arrangement} ${tier}`).toBe(from.includes(tier))
        }
    })

    it(`${board.frame}: the Strip is one layout from 1100 px to 2400 px, so a frame right at 1600 px keeps its head's height`, () => {
      const strip = radioBoardArranged(board, 'strip')
      expect(layoutForTier(strip.head!, 'lg')).toEqual(layoutForTier(strip.head!, 'md'))
      expect(layoutForTier(strip.layouts, 'lg')).toEqual(layoutForTier(strip.layouts, 'md'))
    })

    it(`${board.frame}: on Auto a window too short for the Console keeps the Strip whatever its width`, () => {
      expect(effectiveArrangement('auto', false)).toBe('strip')
      expect(effectiveArrangement('auto', true)).toBe('auto')
      for (const picked of ['console', 'strip'] as const) for (const tall of [true, false]) expect(effectiveArrangement(picked, tall)).toBe(picked)
    })

    it(`${board.frame}: by the window's width it is the Strip below 1600 px and the Console from it`, () => {
      expect(layoutForTier(board.head!, 'md')).toEqual(layoutForTier(radioBoardArranged(board, 'strip').head!, 'md'))
      expect(layoutForTier(board.head!, 'lg')).toEqual(layoutForTier(radioBoardArranged(board, 'console').head!, 'lg'))
      // The Console's side columns are the head's whole height: each spans every row.
      const lg = layoutForTier(board.head!, 'lg')!
      const rows = headRows(lg).length
      // (CW's Levels is two controls: it has no column of its own, see below.)
      for (const side of board.frame === 'cw' ? ['bandGrid'] : ['bandGrid', 'levels']) expect(lg.cells.find((c) => c.items[0].widget === side)!.h, side).toBe(rows)
    })
  }

  // CW, from 1100 px, in every arrangement and at every width class.
  const cwLayouts = () =>
    RADIO_ARRANGEMENTS.flatMap((arrangement) =>
      (['md', 'lg', 'xl', 'xxl', 'xxxl'] as const).map((tier) => {
        const b = radioBoardArranged(CW_BOARD, arrangement)
        return { name: `${arrangement} ${tier}`, head: layoutForTier(b.head!, tier)!, canvas: layoutForTier(b.layouts, tier)! }
      }),
    )
  const cellOf = (l: BoardLayout, widget: string) => l.cells.find((c) => c.items.some((i) => i.widget === widget))

  it('cw: Levels (a speed and a pitch) has no column of its own in the head: it shares the Filter and DSP column, at no more than a third of its spare height', () => {
    for (const { name, head } of cwLayouts()) {
      const cell = cellOf(head, 'levels')
      if (!cell) continue // the Strip: Levels is a tab of the canvas, not a box of its own
      expect(cell.items.map((i) => i.widget), name).toContain('filterDsp')
      const weight = (w: string) => cell.items.find((i) => i.widget === w)!.weight ?? (widgetById(w) as { weight?: number }).weight ?? 1
      expect(weight('levels') / (weight('levels') + weight('filterDsp')), `${name}: its share`).toBeLessThanOrEqual(1 / 3)
    }
    // The Console is the arrangement that had the column: it holds Levels in the head, and no cell there is Levels alone.
    const lg = layoutForTier(radioBoardArranged(CW_BOARD, 'console').head!, 'lg')!
    expect(cellOf(lg, 'levels'), 'the Console keeps Levels in the head').toBeDefined()
    for (const { name, head } of cwLayouts()) expect(head.cells.filter((c) => c.items.every((i) => i.widget === 'levels')), name).toEqual([])
  })

  it('cw: the Copilot stands in the decode’s own column, under the decode', () => {
    for (const { name, canvas } of cwLayouts()) {
      const cell = cellOf(canvas, 'decode')!
      const stack = cell.items.map((i) => i.widget)
      expect(stack[0], `${name}: the decode leads its cell (never remounted)`).toBe('decode')
      expect(stack, name).toContain('copilot')
      expect(cell.tabs, `${name}: on screen with the decode, not a tab behind it`).toBeUndefined()
    }
  })

  it('cw: the Spots list stands in the column right beside the decode, always on screen, never a tab', () => {
    for (const { name, canvas } of cwLayouts()) {
      const decode = cellOf(canvas, 'decode')!
      const cell = cellOf(canvas, 'spots')!
      expect(cell.x, `${name}: beside the decode`).toBe(decode.x + decode.w)
      expect(cell.items[0].widget, `${name}: it leads its column`).toBe('spots')
      expect(cell.tabs, `${name}: never a tab`).toBeUndefined()
    }
  })

  it('no board places a Band activity pane, on either screen, in any arrangement, at any width class: it is on the dials', () => {
    for (const base of [PHONE_BOARD, CW_BOARD])
      for (const arrangement of RADIO_ARRANGEMENTS) {
        const b = radioBoardArranged(base, arrangement)
        for (const [tier, l] of [...Object.entries(b.layouts), ...Object.entries(b.head ?? {})])
          expect(l!.cells.flatMap((c) => c.items.map((i) => i.widget)), `${base.frame} ${arrangement} ${tier}`).not.toContain('bandSpots')
      }
  })

  it('phone: its head and canvas are as they were (Levels keeps its column: it is a column of levels there)', () => {
    const lg = layoutForTier(PHONE_BOARD.head!, 'lg')!
    expect(lg.cells.find((c) => c.items[0].widget === 'levels')!.items.map((i) => i.widget)).toEqual(['levels'])
    const canvas = layoutForTier(PHONE_BOARD.layouts, 'lg')!
    expect([...canvas.cells].sort((a, b) => a.x - b.x || a.y - b.y).map((c) => c.items.map((i) => i.widget))).toEqual([
      ['txMetersPane'],
      ['rigscope', 'stats', 'contact'],
      ['freedv', 'spots'],
      ['lastContacts', 'needed', 'cockpitBoxes'],
    ])
  })

  it('keep only what the ⊞ Panels list shows, closing up the tracks', () => {
    const shown = new Set(['bandGrid', 'modeGrid', 'vfoA', 'tuning', 'meterBars', 'meterNeedle', 'levels', 'spots'])
    const b = radioBoardShown(PHONE_BOARD, (w) => shown.has(w))
    for (const l of [...Object.values(b.layouts), ...Object.values(b.head ?? {})]) {
      for (const c of l!.cells) for (const i of c.items) expect(shown.has(i.widget), i.widget).toBe(true)
      for (const c of l!.cells) expect(c.x + c.w, 'a cell inside the tracks').toBeLessThanOrEqual(l!.cols)
    }
    // The scope and VFO B hidden: the band and the mode still open the head, and the tuning row spans what is left.
    const md = layoutForTier(b.head!, 'md')!
    expect(md.cells[0].items.map((i) => i.widget)).toEqual(['bandGrid', 'modeGrid'])
    expect(md.cells.find((c) => c.items[0].widget === 'tuning')!.w).toBe(md.cols)
    expect(coerceBoard(b, WIDGET_CATALOG).ok).toBe(true)
  })
})

describe('Phone’s factory board while FreeDV is its mode', () => {
  const ids = (l: BoardLayout) => l.cells.flatMap((c) => c.items.map((i) => i.widget)).sort()
  const cellWith = (l: BoardLayout, id: string) => l.cells.find((c) => c.items.some((i) => i.widget === id))!

  it('is a board like the others: the same head and the same panes, FreeDV once, in every arrangement and width class', () => {
    for (const { id: a } of RADIO_ARRANGEMENTS.map((x) => (typeof x === 'string' ? { id: x } : x))) {
      const base = radioBoardArranged(PHONE_BOARD, a)
      const board = phoneBoardFreedv(a)
      expect([board.head, board.headFill, board.id]).toEqual([base.head, base.headFill, base.id])
      for (const tier of BOARD_TIERS) {
        const [was, now] = [layoutForTier(base.layouts, tier)!, layoutForTier(board.layouts, tier)!]
        expect(ids(now).filter((x) => x === 'freedv'), `${a} ${tier}`).toHaveLength(1)
        // Nothing the board holds in SSB is lost in FreeDV.
        for (const w of ids(was)) expect(ids(now), `${a} ${tier}: ${w}`).toContain(w)
      }
    }
  })

  it('on a laptop FreeDV and Spots are two tabs, FreeDV in front; on a wide board FreeDV has a column of its own', () => {
    const md = cellWith(layoutForTier(phoneBoardFreedv('auto').layouts, 'md')!, 'freedv')
    expect(md.tabs).toBe(true)
    expect(md.items.map((i) => i.widget).filter((w) => ['freedv', 'spots'].includes(w))).toEqual(['freedv', 'spots'])
    expect(md.items[0].widget).toBe('freedv')
    const lg = cellWith(layoutForTier(phoneBoardFreedv('auto').layouts, 'lg')!, 'freedv')
    expect(lg.items.map((i) => i.widget)).toEqual(['freedv'])
  })
})
