// @vitest-environment jsdom
//
// THE FRAME'S HEAD (features/boards: boardSchema `head`/`headFill`, boardGrid `HEAD_FILL_ROW`, BoardCanvas
// `BoardHead`, BoardFrame) and the frame's own width class and fold:
//   · the gate reads a head as it reads the canvas: unknown and disallowed widgets dropped, a transmit
//     control refused whole, ONE KEY ONE WIDGET and a widget once per tier ACROSS BOTH REGIONS, a free
//     frame has none; the fill heights are clamped; all of it round-trips, and a board without one reads
//     as before;
//   · the head's sharing rows are one height, the sheet's clamped fill height, never a share;
//   · the frame draws the head first, the strip right under it; an empty head draws nothing;
//   · the head's divider stores em for the frame's width class, clamped to the window;
//   · the frame publishes its OWN width class, and folds its dock by size alone.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { BoardPane, headFillCap, headFillRange, headRoom, type BoardItemContext } from './BoardCanvas'
import { BoardFrame, FOLD_SLACK_EM, dockFolds } from './BoardFrame'
import { HEAD_FILL_ROW, resolveLayout } from './boardGrid'
import { HEAD_FILL_FACTORY_EM, HEAD_FILL_MAX_EM, HEAD_FILL_MIN_EM, coerceBoard, headFillEm, headFillValue, sizingOf, type Board } from './boardSchema'
import { CATALOG, FILL_IDS, STRIP_IDS, cell } from './boards.testkit'

/** The window's size class, as useViewport publishes it on <html>: what an unmeasured head reads. */
const windowClass = (tier: string) => {
  document.documentElement.dataset.viewport = tier
}

afterEach(() => {
  delete document.documentElement.dataset.viewport
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const [F1, F2, F3] = FILL_IDS
const [S1, S2] = STRIP_IDS
const one = (widget: string, x = 0, y = 0, key?: string) => ({ x, y, w: 1, h: 1, items: [key ? { key, widget } : { widget }] })
const raw = (over: Record<string, unknown> = {}) => ({ v: 1, id: 'b', name: 'B', frame: 'ft', layouts: { lg: { cols: 1, cells: [one(F1)] } }, ...over })

describe('the gate reads a head as it reads the canvas', () => {
  it('a well-formed head and its fill heights load as written, and round-trip', () => {
    const res = coerceBoard(raw({ head: { lg: { cols: 1, cells: [one(S1), one(F2, 0, 1)] }, sm: { cols: 1, cells: [one(S1)] } }, headFill: { lg: 12.5, xs: 7 } }), CATALOG)
    expect(res.ok).toBe(true)
    const b = (res as { board: Board }).board
    expect(b.head!.lg!.cells.map((c) => c.items.map((i) => i.widget))).toEqual([[S1], [F2]])
    expect(Object.keys(b.head!)).toEqual(['sm', 'lg'])
    expect(b.headFill).toEqual({ xs: 7, lg: 12.5 })
    expect(coerceBoard(JSON.parse(JSON.stringify(b)), CATALOG)).toEqual(res)
  })

  it('a board with no head reads exactly as before: no head, no fill heights', () => {
    const res = coerceBoard(raw(), CATALOG)
    expect(res.ok && ['head' in res.board, 'headFill' in res.board]).toEqual([false, false])
  })

  it('unknown widgets in the head are dropped and named; a widget stands once per tier across both regions, the head’s copy kept', () => {
    const res = coerceBoard(raw({ head: { lg: { cols: 2, cells: [one('noSuchWidget'), one(F1, 1)] } } }), CATALOG)
    expect(res.ok).toBe(true)
    const r = res as { board: Board; dropped: string[] }
    expect(r.dropped).toEqual([F1, 'noSuchWidget'].sort())
    expect(r.board.head!.lg!.cells.map((c) => c.items[0].widget)).toEqual([F1])
    // …the canvas lost its copy and keeps nothing else, so it reads as the empty board at that tier.
    expect(r.board.layouts.lg!.cells).toEqual([])
    // The same widget in the head at one tier and the canvas at another is fine: once PER TIER.
    const split = coerceBoard(raw({ head: { sm: { cols: 1, cells: [one(F1)] } } }), CATALOG)
    expect(split.ok && [split.board.head!.sm!.cells.length, split.board.layouts.lg!.cells.length]).toEqual([1, 1])
  })

  it('one key is one widget across both regions: a head key naming another canvas widget is renumbered', () => {
    const res = coerceBoard(raw({ head: { lg: { cols: 1, cells: [one(F2, 0, 0, 'k')] } }, layouts: { lg: { cols: 1, cells: [one(F3, 0, 0, 'k')] } } }), CATALOG)
    expect(res.ok).toBe(true)
    const b = (res as { board: Board }).board
    const keys = [...b.head!.lg!.cells, ...b.layouts.lg!.cells].flatMap((c) => c.items.map((i) => i.key))
    expect(new Set(keys).size).toBe(keys.length)
    expect(b.head!.lg!.cells[0].items[0].key).toBe('k')
  })

  it('THE STOP LINE: a head that asks for a transmit control is refused whole', () => {
    for (const word of ['stopTx', 'ptt', 'txDock', 'strip']) {
      expect(coerceBoard(raw({ head: { lg: { cols: 1, cells: [one(word)] } } }), CATALOG), word).toEqual({ ok: false, reason: 'names-tx-control' })
    }
  })

  it('a sender stands in a head only where it may stand at all: in its own section’s frame', () => {
    const ft = coerceBoard(raw({ head: { lg: { cols: 1, cells: [one('rxfreq')] } } }), CATALOG)
    expect(ft.ok && ft.board.head!.lg!.cells[0].items[0].widget).toBe('rxfreq')
    const phone = coerceBoard(raw({ frame: 'phone', head: { lg: { cols: 1, cells: [one('rxfreq')] } } }), CATALOG)
    expect(phone.ok && [phone.board.head, phone.dropped]).toEqual([undefined, ['rxfreq']])
  })

  it('a free frame has no head and no fill height: what it names there is dropped and said', () => {
    const res = coerceBoard(raw({ frame: 'free', head: { lg: { cols: 1, cells: [one(S1)] } }, headFill: { lg: 9 } }), CATALOG)
    expect(res.ok && [res.board.head, res.board.headFill, res.dropped]).toEqual([undefined, undefined, [S1]])
  })

  it('fill heights are clamped into range, and junk is no value', () => {
    const res = coerceBoard(raw({ headFill: { xs: 1, sm: 999, md: -3, lg: 'x', xl: Number.NaN, xxl: 8.123, xxxl: null, bogus: 9 } }), CATALOG)
    expect(res.ok && res.board.headFill).toEqual({ xs: HEAD_FILL_MIN_EM, sm: HEAD_FILL_MAX_EM, xxl: 8.12 })
  })

  it('the fill height read at a tier is the board’s own, else the factory value (the mocks’ waterfall)', () => {
    expect(HEAD_FILL_FACTORY_EM).toEqual({ xs: 6, sm: 6, md: 8.5, lg: 11, xl: 14, xxl: 14, xxxl: 14 })
    expect(headFillEm({ headFill: { lg: 9 } }, 'lg')).toBe(9)
    expect(headFillEm({ headFill: { lg: 9 } }, 'md')).toBe(8.5)
    expect(headFillEm({}, null)).toBe(11)
  })
})

describe('the head’s rows', () => {
  it('a sharing row is the head’s one fill height; a strip’s row is its content; the canvas still shares', () => {
    const layouts = { lg: { cols: 2, cells: [cell(S1, 0, 0), cell(S2, 1, 0), cell(F1, 0, 1, 2)] } }
    const win = { tier: 'lg' as const, width: null, fontPx: 16 }
    const head = resolveLayout(layouts, win, sizingOf(CATALOG), HEAD_FILL_ROW)
    expect(head.rowTemplate).toBe(`max-content ${HEAD_FILL_ROW}`)
    const canvas = resolveLayout(layouts, win, sizingOf(CATALOG))
    expect(canvas.rowTemplate).toMatch(/^max-content minmax\(.*fr\)$/)
  })
})

// ── RENDERED ──────────────────────────────────────────────────────────────────────────────────────
const renderWidget = ({ item }: BoardItemContext) => (
  <BoardPane item={item} title={item.key}>
    <p>{item.widget}</p>
  </BoardPane>
)
const stripEl = (
  <div className="cockpit-txstrip" data-testid="strip">
    <button type="button">Stop TX</button>
  </div>
)
const dockEl = <div className="cockpit-txdock" data-testid="dock" />

function board(over: Record<string, unknown> = {}): Board {
  const res = coerceBoard(raw({ head: { lg: { cols: 1, cells: [one(S1), one(F2, 0, 1)] } }, ...over }), CATALOG)
  if (!res.ok) throw new Error(res.reason)
  return res.board
}

const kids = (c: HTMLElement) => [...c.querySelector('.board-frame')!.children].map((el) => el.getAttribute('data-testid') ?? el.className.split(' ')[0])

describe('the frame draws its head above the strip', () => {
  it('head first, the strip right under it; the head is a grid of the board’s head cells, fill rows its one height', () => {
    windowClass('lg')
    const { container } = render(<BoardFrame frame="ft" strip={stripEl} dock={dockEl} board={board()} catalog={CATALOG} renderWidget={renderWidget} />)
    expect(kids(container)).toEqual(['board-head', 'strip', 'board-canvas', 'dock'])
    const head = container.querySelector<HTMLElement>('.board-head')!
    expect([...head.querySelectorAll('.board-widget')].map((w) => (w as HTMLElement).dataset.widget)).toEqual([S1, F2])
    expect(head.style.getPropertyValue('--board-rows')).toBe(`max-content ${HEAD_FILL_ROW}`)
    // The board's fill height for the width class (the factory's at lg), and the window share it may take.
    expect(head.style.getPropertyValue('--board-head-fill')).toBe('11em')
    expect(head.style.getPropertyValue('--board-head-fill-cap')).toBe('0.3')
  })

  it('a stored fill height is the one written; a narrow frame takes a smaller share of the window', () => {
    // jsdom measures nothing, so the head's width class is the window's (useViewport's on <html>).
    windowClass('sm')
    const { container } = render(<BoardFrame frame="ft" strip={stripEl} dock={dockEl} board={board({ head: { sm: { cols: 1, cells: [one(F2)] } }, headFill: { sm: 7.5 } })} catalog={CATALOG} renderWidget={renderWidget} />)
    const head = container.querySelector<HTMLElement>('.board-head')!
    expect(head.style.getPropertyValue('--board-head-fill')).toBe('7.5em')
    expect(head.style.getPropertyValue('--board-head-fill-cap')).toBe('0.22')
  })

  it('no divider without a host to store it; with one, a key step stores em for the tier, and a reset the factory value', () => {
    windowClass('lg')
    const plain = render(<BoardFrame frame="ft" strip={stripEl} dock={dockEl} board={board()} catalog={CATALOG} renderWidget={renderWidget} />)
    expect(plain.container.querySelector('[role="separator"]')).toBeNull()
    plain.unmount()
    const onHeadFill = vi.fn()
    const withHost = render(<BoardFrame frame="ft" strip={stripEl} dock={dockEl} board={board()} catalog={CATALOG} renderWidget={renderWidget} onHeadFill={onHeadFill} />)
    const seam = screen.getByRole('separator')
    expect(kids(withHost.container)).toEqual(['board-head', 'pane-splitter', 'strip', 'board-canvas', 'dock'])
    // A height divider's box (styles.css `.pane-splitter.horizontal`: full width, 8 px high, a row-resize cursor).
    // Without it the bare `.pane-splitter` is a column divider's 8 px wide box, which in the frame's column stood 0 px
    // high: nothing to grab with a pointer.
    expect(seam.classList.contains('horizontal')).toBe(true)
    act(() => void fireEvent.keyDown(seam, { key: 'ArrowDown' }))
    expect(onHeadFill).toHaveBeenCalledTimes(1)
    const [tier, em] = onHeadFill.mock.calls[0]
    expect(tier).toBe('lg')
    expect(em).toBeGreaterThanOrEqual(HEAD_FILL_MIN_EM)
    act(() => void fireEvent.keyDown(seam, { key: 'Backspace' }))
    expect(onHeadFill).toHaveBeenLastCalledWith(tier, null)
  })

  it('a head of strips only has no fill row and no divider', () => {
    windowClass('lg')
    const onHeadFill = vi.fn()
    const { container } = render(<BoardFrame frame="ft" strip={stripEl} dock={dockEl} board={board({ head: { lg: { cols: 1, cells: [one(S1)] } } })} catalog={CATALOG} renderWidget={renderWidget} onHeadFill={onHeadFill} />)
    expect(container.querySelector('[role="separator"]')).toBeNull()
  })

  it('by type: an operating frame takes no radio or scope prop any more', () => {
    // @ts-expect-error the radio line is a widget in the head, not a frame prop
    const r = <BoardFrame frame="ft" radio={<div />} strip={stripEl} dock={dockEl} board={board()} catalog={CATALOG} renderWidget={renderWidget} />
    // @ts-expect-error …and so is the scope
    const s = <BoardFrame frame="ft" scope={<div />} strip={stripEl} dock={dockEl} board={board()} catalog={CATALOG} renderWidget={renderWidget} />
    expect([r, s].length).toBe(2)
  })
})

describe('Tempo’s head may be dragged tall, and yields to the canvas’s floor', () => {
  // The three-pane Tempo screen let its waterfall drag to 65 % of the window, the panes under it held by a floor of
  // their own; in the frame the waterfall is in the head, whose fill height every other frame caps at 30 %.
  const tempo = (over: Record<string, unknown> = {}) => board({ frame: 'tempo', ...over })

  it('Tempo’s head takes up to 65 % of the window at every width class; every other frame keeps its cap', () => {
    for (const tier of ['sm', 'lg'] as const) {
      windowClass(tier)
      const t = render(<BoardFrame frame="tempo" strip={stripEl} dock={dockEl} board={tempo({ head: { [tier]: { cols: 1, cells: [one(S1), one(F2, 0, 1)] } } })} catalog={CATALOG} renderWidget={renderWidget} />)
      const head = t.container.querySelector<HTMLElement>('.board-head')!
      expect(head.style.getPropertyValue('--board-head-fill-cap'), tier).toBe('0.65')
      t.unmount()
      const f = render(<BoardFrame frame="ft" strip={stripEl} dock={dockEl} board={board({ head: { [tier]: { cols: 1, cells: [one(S1), one(F2, 0, 1)] } } })} catalog={CATALOG} renderWidget={renderWidget} />)
      const ftHead = f.container.querySelector<HTMLElement>('.board-head')!
      expect(ftHead.style.getPropertyValue('--board-head-fill-cap'), tier).toBe(tier === 'sm' ? '0.22' : '0.3')
      f.unmount()
    }
  })

  it('the divider announces 65 % of the window as Tempo’s ceiling where nothing is measured', () => {
    windowClass('lg')
    render(<BoardFrame frame="tempo" strip={stripEl} dock={dockEl} board={tempo()} catalog={CATALOG} renderWidget={renderWidget} onHeadFill={vi.fn()} />)
    expect(Number(screen.getByRole('separator').getAttribute('aria-valuemax'))).toBe(Math.round(0.65 * window.innerHeight))
  })

  it('the range: the cap’s share of the window, and no more than the room the canvas leaves above its floor', () => {
    const font = 16
    // 1920×1080, nothing measured: 65 % of the window, 702 px; a stored 60 em (960 px) is drawn at that.
    expect(headFillRange({ em: 60, fontPx: font, cap: 0.65, vh: 1080, room: null })).toEqual({ min: 80, max: 702, value: 702 })
    // The canvas leaves the fill row 560 px: the divider stops there, and a stored height past it is drawn there.
    expect(headFillRange({ em: 60, fontPx: font, cap: 0.65, vh: 1080, room: 560 })).toEqual({ min: 80, max: 560, value: 560 })
    // Room to spare: the cap is the ceiling, the stored height where it stands.
    expect(headFillRange({ em: 11, fontPx: font, cap: 0.65, vh: 1080, room: 900 })).toEqual({ min: 80, max: 702, value: 176 })
    // No room at all: the 5 em floor wins, as the sheet's clamp lets it.
    expect(headFillRange({ em: 11, fontPx: font, cap: 0.65, vh: 1080, room: 40 })).toEqual({ min: 80, max: 80, value: 80 })
  })

  it('the stored range reaches Tempo’s 65 % on the tallest windows, and the divider never announces past it', () => {
    // 65 % of a 4K window at 100 % (2160 px) in the head's 14 px is 100.29 em; of a 5K one (2880 px), 133.71 em. The
    // gate keeps either whole, so the waterfall reaches the cap there instead of stopping at a fixed em.
    const cap = headFillCap('xl', 'tempo')
    for (const vh of [1440, 2160, 2880]) {
      const em = Math.round(((cap * vh) / 14) * 100) / 100
      expect(headFillValue(em), `${vh} px`).toBe(em)
    }
    // The divider's ceiling is never past the gate's: what it paints on a drag is what the release can store.
    const tiny = headFillRange({ em: 999, fontPx: 8, cap, vh: 2160, room: null })
    expect(tiny.max).toBe(Math.min(cap * 2160, HEAD_FILL_MAX_EM * 8))
    expect(tiny.value).toBe(tiny.max)
  })

  it('the room: the row as drawn, plus the canvas’s spare above its floor, less what the frame overflows by', () => {
    // 1920×1080, the default row (150 px) with the canvas 390 px above its floor: the row may take 540.
    expect(headRoom({ drawn: 150, spare: 390, overflow: 0, fills: 1 })).toBe(540)
    // A stored 60 em drawn at the 65 % cap (702 px), the canvas at its floor and the frame 162 px over: 540 again, so
    // the clamp is stable — drawn at 540 the canvas stands at its floor and the frame fits.
    expect(headRoom({ drawn: 702, spare: 0, overflow: 162, fills: 1 })).toBe(540)
    expect(headRoom({ drawn: 540, spare: 0, overflow: 0, fills: 1 })).toBe(540)
    // Two fill rows share it; nothing laid out (jsdom) is nothing measured.
    expect(headRoom({ drawn: 100, spare: 200, overflow: 0, fills: 2 })).toBe(200)
    expect(headRoom({ drawn: NaN, spare: 0, overflow: 0, fills: 1 })).toBeNull()
    expect(headRoom({ drawn: 0, spare: 0, overflow: 0, fills: 1 })).toBeNull()
  })
})

describe('the frame’s own width class and its fold', () => {
  it('publishes the size class of its OWN width, not the window’s', () => {
    // A frame 1000 px wide in a wider window (a side column beside it): sm, whatever the window says.
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1000)
    const { container } = render(<BoardFrame frame="ft" strip={stripEl} dock={dockEl} board={board()} catalog={CATALOG} renderWidget={renderWidget} />)
    expect(container.querySelector('.board-frame')!.getAttribute('data-frame-tier')).toBe('sm')
  })

  it('the fold, by size alone: xs and sm always fold; wider, only when the frame cannot hold strip, dock, floor and slack', () => {
    const m = { frameH: 1000, stripH: 44, dockH: 89, canvasFloorPx: 288, emPx: 16 }
    for (const tier of ['xs', 'sm'] as const) expect(dockFolds({ ...m, tier }), tier).toBe(true)
    for (const tier of ['md', 'lg', 'xl', 'xxl', 'xxxl'] as const) expect(dockFolds({ ...m, tier }), tier).toBe(false)
    const need = m.stripH + m.dockH + m.canvasFloorPx + FOLD_SLACK_EM * m.emPx
    expect(dockFolds({ ...m, tier: 'lg', frameH: need })).toBe(false)
    expect(dockFolds({ ...m, tier: 'lg', frameH: need - 1 })).toBe(true)
  })

  it('writes the fold on the frame from what it measures, and a free frame never folds', () => {
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1800)
    // jsdom lays nothing out: the strip, the dock and the canvas floor measure 0, so the need is the slack, 6em.
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(90)
    const short = render(<BoardFrame frame="ft" strip={stripEl} dock={dockEl} board={board()} catalog={CATALOG} renderWidget={renderWidget} />)
    expect(short.container.querySelector('.board-frame')!.getAttribute('data-fold'), 'a 90 px frame keeps no dock').toBe('on')
    short.unmount()
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(2000)
    const tall = render(<BoardFrame frame="ft" strip={stripEl} dock={dockEl} board={board()} catalog={CATALOG} renderWidget={renderWidget} />)
    expect(tall.container.querySelector('.board-frame')!.getAttribute('data-fold')).toBeNull()
    tall.unmount()
    vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(100)
    const free = render(<BoardFrame frame="free" board={board({ frame: 'free', head: undefined })} catalog={CATALOG} renderWidget={renderWidget} />)
    expect(free.container.querySelector('.board-frame')!.getAttribute('data-fold')).toBeNull()
  })
})
