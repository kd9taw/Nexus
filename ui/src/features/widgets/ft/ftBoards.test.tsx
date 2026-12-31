// @vitest-environment jsdom
//
// FT'S FACTORY BOARDS AND THE ONE WAY FT DRAWS A WIDGET (features/widgets/ft/ftBoards):
//   · both boards pass the real registry's gate whole, as factory boards, for the FT frame only;
//   · every column of every width class ends in a feed (the engine's own column check, and the bottom widget);
//   · BAND FIRST, THEN MODE, AT THE TOP LEFT: the head's first cell is the radio line, alone and full width, at
//     every width class, and in the line the band picker is the first control and the mode group the next
//     group (on the band's line from md; leading the second line, after More ▾, below md);
//   · the waterfall leads its cell at every width class (a tier switch never remounts it);
//   · ONE FRAME PER WIDGET: a widget that draws its own frame is drawn bare, every other one in one pane box,
//     and no title bar is drawn over a pane's own head.
import { CARD_LINE_KEY } from './FtWidgets'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render } from '@testing-library/react'

vi.mock('../../../api', async (importOriginal) => (await import('../widgets.api.testkit')).widgetApi(await importOriginal<Record<string, unknown>>()))

import { FT_CLASSIC_BOARD, FT_EME_BOARD, FT_ROSTER_BOARD, FT_TOGGLED, ftBoardShown, ftFactoryBoard, ftFactoryHas, renderFtWidget } from './ftBoards'
import { RadioLineWidget } from './RadioLine'
import { FtFrameProvider } from './ftFrame'
import { FrameInfoProvider } from '../../boards/BoardFrame'
import { BOARD_TIERS, columnsWithNoFeed, layoutForTier, resolveLayout, type BoardLayout, type BoardTier } from '../../boards/boardGrid'
import { coerceBoard, sizingOf, type Board } from '../../boards/boardSchema'
import { boardHas, removeWidget } from '../../boards/boardEdit'
import { WIDGET_CATALOG, widgetById } from '../registry'
import { FULL_FEEDS, FULL_FT, FULL_LENT, resetWidgetStores } from '../widgets.testkit'

const BOARDS: Array<[string, Board]> = [
  ['Roster', FT_ROSTER_BOARD],
  ['Classic', FT_CLASSIC_BOARD],
  ['EME', FT_EME_BOARD],
]
const sizing = sizingOf(WIDGET_CATALOG)
const at = (layouts: Partial<Record<BoardTier, BoardLayout>> | undefined, tier: BoardTier) => layoutForTier(layouts ?? {}, tier)!

beforeEach(() => {
  localStorage.clear()
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
  HTMLCanvasElement.prototype.getContext = (() => null) as unknown as HTMLCanvasElement['getContext']
  resetWidgetStores(FULL_LENT, FULL_FEEDS, FULL_FT)
})
afterEach(() => {
  cleanup()
  resetWidgetStores(null)
})

describe('the gate takes both boards whole', () => {
  it.each(BOARDS)('%s: a factory board of the FT frame, nothing dropped, nothing renamed', (_, board) => {
    const res = coerceBoard(board, WIDGET_CATALOG, { factory: true })
    expect(res.ok).toBe(true)
    const r = res as Extract<typeof res, { ok: true }>
    expect([r.board.id, r.board.frame, r.dropped, r.droppedKeys]).toEqual([board.id, 'ft', [], []])
    expect(r.board.layouts).toEqual(board.layouts)
    expect(r.board.head).toEqual(board.head)
  })

  it('a layout pick names its board in the language on screen', () => {
    expect(ftFactoryBoard('roster').id).toBe(FT_ROSTER_BOARD.id)
    expect(ftFactoryBoard('classic').id).toBe(FT_CLASSIC_BOARD.id)
    expect(ftFactoryBoard('roster').name).toBe('Roster')
  })
})

describe('every column ends in a feed, at every width class', () => {
  it.each(BOARDS)('%s', (_, board) => {
    for (const tier of BOARD_TIERS) {
      const layout = at(board.layouts, tier)
      expect(columnsWithNoFeed(layout, sizing), `${tier}`).toEqual([])
      for (let x = 0; x < layout.cols; x++) {
        const bottom = layout.cells.filter((c) => c.x === x).sort((a, b) => b.y + b.h - (a.y + a.h))[0]
        const last = bottom.items[bottom.items.length - 1]
        if (!bottom.tabs) expect(WIDGET_CATALOG.get(last.widget)?.role, `${tier} column ${x} ends in ${last.widget}`).toBe('fill')
      }
    }
  })

  it('the check bites: a column that ends in the card is seen (control)', () => {
    const lg = at(FT_CLASSIC_BOARD.layouts, 'lg')
    const flipped: BoardLayout = { ...lg, cells: lg.cells.map((c) => (c.x === 2 ? { ...c, items: [...c.items].reverse() } : c)) }
    const bottom = flipped.cells.find((c) => c.x === 2)!
    expect(WIDGET_CATALOG.get(bottom.items[bottom.items.length - 1].widget)?.role).toBe('content')
  })
})

describe('band first, then mode, at the top left of the head', () => {
  it.each(BOARDS)('%s: the head’s first cell is the radio line, alone and full width, at every width class', (_, board) => {
    for (const tier of BOARD_TIERS) {
      const head = resolveLayout(board.head ?? {}, { tier, width: null, fontPx: 16 }, sizing)
      const first = head.cells[0]
      expect([first.x, first.y, first.w], tier).toEqual([0, 0, head.cols])
      expect(first.items.map((i) => i.widget), tier).toEqual(['radioLine'])
    }
  })

  it('in the line the band picker is the first control and the mode group the next group, at every width class', () => {
    for (const tier of BOARD_TIERS) {
      const { container, unmount } = render(
        <FrameInfoProvider value={{ tier, widgets: new Set(['radioLine', 'waterfall']) }}>
          <FtFrameProvider actions={{ onCall: () => {} }}>
            <RadioLineWidget instance="t" />
          </FtFrameProvider>
        </FrameInfoProvider>,
      )
      const rows = [...container.querySelectorAll<HTMLElement>('.radio-line > .rl-row')]
      const kids = (row: HTMLElement) => [...row.children].filter((k) => !k.classList.contains('rl-more'))
      expect(kids(rows[0])[0].classList.contains('rl-band'), `${tier}: the band leads the line`).toBe(true)
      const modeRow = rows.length === 1 ? kids(rows[0]).slice(1) : kids(rows[1])
      expect(modeRow[0].classList.contains('rl-tiers'), `${tier}: the mode group comes next`).toBe(true)
      unmount()
    }
  })

  it('both boards stand under one head, so a layout pick (live on the air) moves nothing above the strip', () => {
    expect(FT_CLASSIC_BOARD.head).toEqual(FT_ROSTER_BOARD.head)
    expect(FT_CLASSIC_BOARD.headFill).toEqual(FT_ROSTER_BOARD.headFill)
  })

  it.each(BOARDS)('%s: the waterfall leads its cell at every width class', (_, board) => {
    for (const tier of BOARD_TIERS) {
      const cell = at(board.head, tier).cells.find((c) => c.items.some((i) => i.widget === 'waterfall'))!
      expect(cell.items[0].widget, tier).toBe('waterfall')
    }
  })
})

describe('one frame per widget', () => {
  const draw = (widget: string) => {
    const item = { key: widget, widget, role: WIDGET_CATALOG.get(widget)!.role, weight: 1 } as never
    return render(
      <FrameInfoProvider value={{ tier: 'lg', widgets: new Set([widget]) }}>
        <FtFrameProvider actions={{ onCall: () => {} }}>{renderFtWidget({ item, cell: {} as never, settings: undefined })}</FtFrameProvider>
      </FrameInfoProvider>,
    )
  }

  it('a feed is drawn in exactly one box, with its own head and no frame title over it', () => {
    for (const widget of ['callRoster', 'bandActivity', 'rxfreq', 'stations', 'waterfall']) {
      const { container, unmount } = draw(widget)
      expect(container.querySelectorAll('.board-pane').length, widget).toBe(1)
      expect(container.querySelector('.board-pane .pane-frame, .pane-frame .board-pane'), `${widget}: a frame inside or around the box`).toBeNull()
      unmount()
    }
  })

  it('a widget that draws its own frame is drawn bare: one frame, no box around it', () => {
    for (const widget of ['stats', 'recent', 'txMetersPane', 'rfScope']) {
      const entry = widgetById(widget)
      expect(entry?.source === 'cockpit' && entry.ownFrame, widget).toBe(true)
      const { container, unmount } = draw(widget)
      expect(container.querySelector('.board-pane'), widget).toBeNull()
      expect(container.querySelectorAll('.pane-frame').length, widget).toBe(1)
      unmount()
    }
  })

  it('the radio line stands in no frame at all', () => {
    const { container } = draw('radioLine')
    expect(container.querySelector('.radio-line')).not.toBeNull()
    expect(container.querySelector('.board-pane, .pane-frame')).toBeNull()
  })
})

describe('the board as the ⊞ Panels list has it', () => {
  const ids = (b: Board, tier: BoardTier, region: 'layouts' | 'head' = 'layouts') =>
    (layoutForTier(b[region] ?? {}, tier)?.cells ?? []).flatMap((c) => c.items.map((i) => i.widget))
  const all = (b: Board) => new Set([...Object.values(b.layouts), ...Object.values(b.head ?? {})].flatMap((l) => l!.cells.flatMap((c) => c.items.map((i) => i.widget))))
  const stock = (b: Board) => (id: string) => all(b).has(id)

  it('everything ticked that the board holds, and nothing else: the factory board itself', () => {
    for (const [, b] of BOARDS) expect(ftBoardShown(b, stock(b))).toEqual({ ...b, head: b.head })
  })

  it('an unticked widget leaves every width class, its column closed up, and the gate still takes the board whole', () => {
    const off = ftBoardShown(FT_ROSTER_BOARD, (id) => id !== 'callRoster' && stock(FT_ROSTER_BOARD)(id))
    for (const tier of BOARD_TIERS) {
      expect(ids(off, tier), tier).not.toContain('callRoster')
      const l = layoutForTier(off.layouts, tier)!
      expect(l.cells.every((c) => c.x < l.cols), tier).toBe(true)
    }
    const res = coerceBoard(off, WIDGET_CATALOG, { factory: true })
    expect(res.ok && res.dropped).toEqual([])
  })

  it('a ticked widget the board lacks joins: the card at the top of the decode windows\' column (the last), a feed at its foot, the scope beside the waterfall', () => {
    const on = ftBoardShown(FT_ROSTER_BOARD, (id) => stock(FT_ROSTER_BOARD)(id) || ['recall', 'stations', 'rfScope'].includes(id))
    const lg = layoutForTier(on.layouts, 'lg')!
    const last = lg.cells.filter((c) => c.x === lg.cols - 1).sort((a, b) => a.y - b.y)
    expect(last[0].items.map((i) => i.widget)).toEqual(['recall'])
    expect(last[last.length - 1].items[last[last.length - 1].items.length - 1].widget).toBe('stations')
    const head = layoutForTier(on.head!, 'lg')!
    const wf = head.cells.find((c) => c.items[0].widget === 'waterfall')!
    const rf = head.cells.find((c) => c.items[0].widget === 'rfScope')!
    expect([rf.y, rf.x]).toEqual([wf.y, wf.x + 1])
    expect(head.cells.find((c) => c.items[0].widget === 'radioLine')!.w).toBe(head.cols)
    expect(coerceBoard(on, WIDGET_CATALOG, { factory: true }).ok).toBe(true)
  })

  it('every panel an own board made from one holds comes off it at every width, by the id its tick and its ✕ give', () => {
    for (const [name, base] of BOARDS) {
      const all = ftBoardShown(base, () => true, () => true)
      const res = coerceBoard({ ...all, id: 'mine', name: 'Mine', base: base.id }, WIDGET_CATALOG, { home: 'ft' })
      if (!res.ok) throw new Error(res.reason)
      const here = FT_TOGGLED.filter((w) => boardHas(res.board, w))
      expect(here, name).toContain('recall')
      const left = here.filter((w) => {
        const off = removeWidget(res.board, w, { catalog: WIDGET_CATALOG, home: 'ft' })
        return !off.ok || boardHas(off.board, w)
      })
      expect(left, name).toEqual([])
    }
  })

  it('at md the card stands at the top of the roster\'s column, so Band Activity keeps its rows; from lg it heads the decode windows\' column', () => {
    const on = ftBoardShown(FT_ROSTER_BOARD, (id) => stock(FT_ROSTER_BOARD)(id) || id === 'recall')
    const md = layoutForTier(on.layouts, 'md')!
    const at = (l: typeof md, w: string) => l.cells.find((c) => c.items[0].widget === w)!
    expect([at(md, 'recall').x, at(md, 'recall').y]).toEqual([0, 0])
    // The board says the card is one line there (the card reads its instance): only at md, only over the roster.
    expect(at(md, 'recall').items[0].key).toBe(CARD_LINE_KEY)
    expect([at(md, 'callRoster').x, at(md, 'callRoster').y]).toEqual([0, 1])
    expect(at(md, 'bandActivity').items.map((i) => i.widget)).toEqual(['bandActivity', 'rxfreq'])
    expect(at(md, 'bandActivity').h).toBe(2)
    const lg = layoutForTier(on.layouts, 'lg')!
    expect([at(lg, 'recall').x, at(lg, 'recall').y]).toEqual([1, 0])
    expect(at(lg, 'recall').items[0].key).toBe('recall')
    // The card alone in its cell: every other cell leads with the same widget at every class (no remount across).
    expect(md.cells.map((c) => c.items[0].widget).sort()).toEqual(['bandActivity', 'callRoster', 'recall'])
    expect(lg.cells.map((c) => c.items[0].widget).sort()).toEqual(['bandActivity', 'callRoster', 'recall'])
    expect(coerceBoard(on, WIDGET_CATALOG, { factory: true }).ok).toBe(true)
  })

  it('the factory boards do not hold Needed on this band: the Needed board, the roster and the decode colours already say it', () => {
    const has = (b: Board, tier: BoardTier) => at(b.layouts, tier).cells.some((c) => c.items.some((i) => i.widget === 'neededBand'))
    for (const base of [FT_ROSTER_BOARD, FT_CLASSIC_BOARD]) {
      expect(BOARD_TIERS.filter((tier) => ftFactoryHas(base, tier, 'neededBand')), base.id).toEqual([])
      // With no choice made it is the factory board's: nowhere.
      expect(BOARD_TIERS.filter((tier) => has(ftBoardShown(base, stock(base)), tier)), base.id).toEqual([])
    }
    // The Roster board is its two columns at every wide class: the roster, and the decode windows.
    for (const tier of ['md', 'lg', 'xl', 'xxl', 'xxxl'] as const) expect(at(ftBoardShown(FT_ROSTER_BOARD, stock(FT_ROSTER_BOARD)).layouts, tier).cols, tier).toBe(2)
  })

  it('an operator who ticked Needed on this band on keeps it, at every width; unticked it is nowhere', () => {
    const has = (b: Board, tier: BoardTier) => at(b.layouts, tier).cells.some((c) => c.items.some((i) => i.widget === 'neededBand'))
    const ticked = (w: string) => w === 'neededBand'
    // The list shows it (the record names it shown), which no factory board does on its own.
    const withNeeded = (b: Board) => (id: string) => id === 'neededBand' || stock(b)(id)
    const roster = ftBoardShown(FT_ROSTER_BOARD, withNeeded(FT_ROSTER_BOARD), ticked)
    expect(BOARD_TIERS.filter((tier) => has(roster, tier))).toEqual([...BOARD_TIERS])
    // Shown but never ticked (a record that does not name it): the board's, so nowhere.
    expect(BOARD_TIERS.filter((tier) => has(ftBoardShown(FT_ROSTER_BOARD, withNeeded(FT_ROSTER_BOARD)), tier))).toEqual([])
    // At the foot of the decode windows' column (a tab of the tabbed cell on a narrow frame).
    for (const tier of ['md', 'lg', 'xl', 'xxl', 'xxxl'] as const) {
      expect(at(roster.layouts, tier).cells.find((c) => c.x === 1)!.items.map((i) => i.widget), tier).toEqual(['bandActivity', 'rxfreq', 'neededBand'])
    }
    expect(BOARD_TIERS.filter((tier) => has(ftBoardShown(FT_CLASSIC_BOARD, () => true, ticked), tier))).toEqual([...BOARD_TIERS])
    // The other extras ticked on stand in the same column, over it.
    const extras = ['recall', 'stats', 'recent', 'txMetersPane', 'stations']
    const more = ftBoardShown(FT_ROSTER_BOARD, (id) => withNeeded(FT_ROSTER_BOARD)(id) || extras.includes(id), ticked)
    for (const tier of ['lg', 'xl', 'xxl', 'xxxl'] as const) {
      for (const e of [...extras, 'neededBand']) expect(at(more.layouts, tier).cells.find((c) => c.items.some((i) => i.widget === e))!.x, `${e} at ${tier}`).toBe(1)
    }
    // Unticked: nowhere, whatever `ticked` says.
    const off = ftBoardShown(FT_ROSTER_BOARD, (w) => w !== 'neededBand' && stock(FT_ROSTER_BOARD)(w), ticked)
    expect(BOARD_TIERS.filter((tier) => has(off, tier))).toEqual([])
    for (const b of [roster, more, off]) expect(coerceBoard(b, WIDGET_CATALOG, { factory: true }).ok).toBe(true)
  })

  it('the list it reads is the panes the old ⊞ Panels menu listed, less the Tx messages (always in the dock)', () => {
    expect(FT_TOGGLED).not.toContain('txmsgs')
    for (const id of FT_TOGGLED) expect(WIDGET_CATALOG.get(id), id).toBeDefined()
  })
})
