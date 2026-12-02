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
import { useEffect } from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { BoardPane, headFillCap, headFillRange, headRoom, type BoardItemContext } from './BoardCanvas'
import { BoardFrame, FOLD_SLACK_EM, dockFolds } from './BoardFrame'
import { setBoardEditApi, type BoardEditApi } from './boardEditMode'
import { HEAD_FILL_ROW, resolveLayout } from './boardGrid'
import { HEAD_FILL_FACTORY_EM, HEAD_FILL_MAX_EM, HEAD_FILL_MIN_EM, boardCatalog, coerceBoard, headFillEm, headFillValue, sizingOf, type Board } from './boardSchema'
import { FILL_IDS, SENDER_SPECS, SHARED_SPECS, STRIP_IDS, cell } from './boards.testkit'

/** The fixtures' catalogue, with its first two strips saying they may stand above the transmit strip (a strip
 *  that does not is moved out of a head: boardSchema.test.ts holds that rule; this file is about the head itself). */
const CATALOG = boardCatalog([...SHARED_SPECS.map((s) => ((STRIP_IDS.slice(0, 2) as string[]).includes(s.id) ? { ...s, head: true } : s)), ...SENDER_SPECS])

/** The window's size class, as useViewport publishes it on <html>: what an unmeasured head reads. */
const windowClass = (tier: string) => {
  document.documentElement.dataset.viewport = tier
}

/** Edit mode as a frame sees it, with nothing behind it. */
const editApi = (over: Partial<BoardEditApi>): BoardEditApi => ({ frame: 'ft', place: 'ft', paused: false, selected: null, reveal: null, nameOf: (w) => w, select: () => {}, remove: () => {}, widen: () => {}, heighten: () => {}, headFill: () => {}, undo: () => {}, redo: () => {}, arranging: () => {}, palette: { open: false, entries: [], close: () => {}, add: () => {}, find: () => {} }, optionsOf: () => [], setOption: () => {}, resize: () => null, sizeOf: () => null, move: () => false, announce: () => {}, ...over })

afterEach(() => {
  setBoardEditApi(null)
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

  it('the head’s height changes only in edit mode: at every other time the divider’s box is there and does nothing; while the board is edited a key step ASKS for em at the tier, a reset for the factory value; paused on the air it does nothing again', () => {
    windowClass('lg')
    const plain = render(<BoardFrame frame="ft" strip={stripEl} dock={dockEl} board={board()} catalog={CATALOG} renderWidget={renderWidget} />)
    expect(kids(plain.container), 'a frame that asks for no divider has no box for one').toEqual(['board-head', 'strip', 'board-canvas', 'dock'])
    plain.unmount()
    const headFill = vi.fn()
    const frame = <BoardFrame frame="ft" strip={stripEl} dock={dockEl} board={board()} catalog={CATALOG} renderWidget={renderWidget} headDivider />
    const { container, rerender } = render(frame)
    // Not edited: the same box in the same place, no separator, nothing to focus, nothing a pointer or a key reaches.
    const rest = container.querySelector<HTMLElement>('.board-head-seam')!
    expect(kids(container)).toEqual(['board-head', 'pane-splitter', 'strip', 'board-canvas', 'dock'])
    expect(screen.queryByRole('separator')).toBeNull()
    expect(rest.classList.contains('horizontal')).toBe(true)
    expect([rest.getAttribute('aria-hidden'), rest.tabIndex, rest.style.pointerEvents]).toEqual(['true', -1, 'none'])
    act(() => void fireEvent.keyDown(rest, { key: 'ArrowDown' }))
    act(() => void fireEvent.doubleClick(rest))
    expect(container.querySelector<HTMLElement>('.board-head')!.style.getPropertyValue('--board-head-fill')).toBe('11em')
    // Edited: the divider, in the same place among the frame's children.
    act(() => setBoardEditApi(editApi({ headFill })))
    rerender(frame)
    const seam = screen.getByRole('separator')
    expect(kids(container)).toEqual(['board-head', 'pane-splitter', 'strip', 'board-canvas', 'dock'])
    // A height divider's box (styles.css `.pane-splitter.horizontal`: full width, 8 px high, a row-resize cursor).
    expect(seam.classList.contains('horizontal')).toBe(true)
    act(() => void fireEvent.keyDown(seam, { key: 'ArrowDown' }))
    expect(headFill).toHaveBeenCalledTimes(1)
    const [tier, em] = headFill.mock.calls[0]
    expect(tier).toBe('lg')
    expect(em).toBeGreaterThanOrEqual(HEAD_FILL_MIN_EM)
    // The step moved nothing: the head is the height the board says until the owner changes the board.
    expect(container.querySelector<HTMLElement>('.board-head')!.style.getPropertyValue('--board-head-fill')).toBe('11em')
    act(() => void fireEvent.keyDown(seam, { key: 'Backspace' }))
    expect(headFill).toHaveBeenLastCalledWith(tier, null)
    // Paused (a transmission began): the box again, and nothing more is asked.
    act(() => setBoardEditApi(editApi({ headFill, paused: true })))
    expect(screen.queryByRole('separator')).toBeNull()
    expect(kids(container)).toEqual(['board-head', 'pane-splitter', 'strip', 'board-canvas', 'dock'])
    expect(headFill).toHaveBeenCalledTimes(2)
    // Another frame's board being edited is not this frame's.
    act(() => setBoardEditApi(editApi({ headFill, frame: 'cw', place: 'cw' })))
    expect(screen.queryByRole('separator')).toBeNull()
  })

  it('Esc cancels a drag of the head’s divider in flight, and is not swallowed: the release after it asks for nothing', () => {
    windowClass('lg')
    const headFill = vi.fn()
    render(<BoardFrame frame="ft" strip={stripEl} dock={dockEl} board={board()} catalog={CATALOG} renderWidget={renderWidget} headDivider />)
    act(() => setBoardEditApi(editApi({ headFill })))
    const seam = screen.getByRole('separator')
    // jsdom lays nothing out: the divider's box is given a size so there is something to drag.
    seam.getBoundingClientRect = () => ({ x: 0, y: 200, left: 0, top: 200, right: 800, bottom: 208, width: 800, height: 8, toJSON: () => ({}) })
    const drag = () => {
      fireEvent.pointerDown(seam, { button: 0, clientX: 100, clientY: 204, pointerId: 1 })
      fireEvent.pointerMove(window, { clientX: 100, clientY: 260, pointerId: 1 })
    }
    // The control: a drag released asks for a height. While it is dragged the divider alone follows the pointer, as a
    // preview (a transform, which moves nothing else), and the head is the height the board says.
    const head = document.querySelector<HTMLElement>('.board-head')!
    drag()
    expect(seam.style.transform, 'the divider did not follow the pointer').toMatch(/^translateY\([1-9][0-9.]*px\)$/)
    expect(head.style.getPropertyValue('--board-head-fill')).toBe('11em')
    fireEvent.pointerUp(window, { clientX: 100, clientY: 260, pointerId: 1 })
    expect(headFill, 'the case is vacuous: a released drag asked for nothing').toHaveBeenCalledTimes(1)
    headFill.mockClear()
    drag()
    expect(seam.style.transform, 'the divider did not follow the pointer').toMatch(/^translateY\([1-9][0-9.]*px\)$/)
    const seen: boolean[] = []
    const onKey = (e: KeyboardEvent) => seen.push(e.defaultPrevented)
    window.addEventListener('keydown', onKey)
    try {
      expect(fireEvent.keyDown(document.body, { key: 'Escape' }), 'Esc was prevented').toBe(true)
    } finally {
      window.removeEventListener('keydown', onKey)
    }
    expect(seen, 'Esc did not reach the window’s own handlers').toEqual([false])
    // The preview went back as the drag was cancelled.
    expect(seam.style.transform).toBe('')
    fireEvent.pointerUp(window, { clientX: 100, clientY: 260, pointerId: 1 })
    expect(headFill).not.toHaveBeenCalled()
    expect(document.body.classList.contains('resizing')).toBe(false)
  })

  it('a stored height above what the window allows: the divider announces the height the head is held to, and a drag starts from there (it does not jump on the first move)', () => {
    windowClass('lg')
    // The window allows 30 % of 400 px = 120 px; the board asks for 40 em (520 px at 13 px).
    document.documentElement.style.setProperty('--vh-eff', '400')
    try {
      render(<BoardFrame frame="ft" strip={stripEl} dock={dockEl} board={board({ headFill: { lg: 40 } })} catalog={CATALOG} renderWidget={renderWidget} headDivider />)
      act(() => setBoardEditApi(editApi({})))
      const seam = screen.getByRole('separator')
      expect(seam.getAttribute('aria-valuenow'), 'the divider announces the stored height, not the one on screen').toBe('120')
      expect(seam.getAttribute('aria-valuemax')).toBe('120')
      seam.getBoundingClientRect = () => ({ x: 0, y: 200, left: 0, top: 200, right: 800, bottom: 208, width: 800, height: 8, toJSON: () => ({}) })
      fireEvent.pointerDown(seam, { button: 0, clientX: 100, clientY: 204, pointerId: 1 })
      // One pixel up is one pixel of preview: the drag is relative to the clamped height.
      fireEvent.pointerMove(window, { clientX: 100, clientY: 203, pointerId: 1 })
      expect(seam.style.transform).toBe('translateY(-1px)')
      fireEvent.pointerMove(window, { clientX: 100, clientY: 194, pointerId: 1 })
      expect(seam.style.transform).toBe('translateY(-10px)')
      // Down is past the ceiling: it stays where it is.
      fireEvent.pointerMove(window, { clientX: 100, clientY: 260, pointerId: 1 })
      expect(seam.style.transform).toBe('translateY(0px)')
      fireEvent.keyDown(document.body, { key: 'Escape' })
    } finally {
      document.documentElement.style.removeProperty('--vh-eff')
    }
  })

  it('a lock that arrives while the divider is dragged (a transmission began) drops the drag: the release asks for nothing, the preview is gone, nothing is left resizing', () => {
    windowClass('lg')
    const headFill = vi.fn()
    const { container } = render(<BoardFrame frame="ft" strip={stripEl} dock={dockEl} board={board()} catalog={CATALOG} renderWidget={renderWidget} headDivider />)
    act(() => setBoardEditApi(editApi({ headFill })))
    const seam = screen.getByRole('separator')
    seam.getBoundingClientRect = () => ({ x: 0, y: 200, left: 0, top: 200, right: 800, bottom: 208, width: 800, height: 8, toJSON: () => ({}) })
    fireEvent.pointerDown(seam, { button: 0, clientX: 100, clientY: 204, pointerId: 1 })
    fireEvent.pointerMove(window, { clientX: 100, clientY: 230, pointerId: 1 })
    expect(seam.style.transform).not.toBe('')
    expect(document.body.classList.contains('resizing')).toBe(true)
    act(() => setBoardEditApi(editApi({ headFill, paused: true })))
    fireEvent.pointerMove(window, { clientX: 100, clientY: 250, pointerId: 1 })
    fireEvent.pointerUp(window, { clientX: 100, clientY: 250, pointerId: 1 })
    expect(headFill).not.toHaveBeenCalled()
    expect(document.body.classList.contains('resizing')).toBe(false)
    const box = container.querySelector<HTMLElement>('.board-head-seam')!
    expect([box.getAttribute('role'), box.style.transform]).toEqual([null, ''])
  })

  it('a head of strips only has no fill row and no divider, edited or not', () => {
    windowClass('lg')
    const strips = <BoardFrame frame="ft" strip={stripEl} dock={dockEl} board={board({ head: { lg: { cols: 1, cells: [one(S1)] } } })} catalog={CATALOG} renderWidget={renderWidget} headDivider />
    const { container } = render(strips)
    expect(container.querySelector('.board-head-seam')).toBeNull()
    act(() => setBoardEditApi(editApi({})))
    expect(container.querySelector('.board-head-seam')).toBeNull()
  })

  it('a copy keeps its factory board’s head mounted: the first change to a factory board remounts nothing above the transmit strip', () => {
    windowClass('lg')
    let mounts = 0
    const Counted = () => {
      useEffect(() => void mounts++, [])
      return <i />
    }
    const draw = () => <Counted />
    const factory: Board = { ...board(), id: 'factory:ft-x' }
    const { rerender } = render(<BoardFrame frame="ft" strip={stripEl} dock={dockEl} board={factory} factory catalog={CATALOG} renderWidget={draw} />)
    const before = mounts
    expect(before, 'the case is vacuous: the factory board drew nothing').toBe(3)
    rerender(<BoardFrame frame="ft" strip={stripEl} dock={dockEl} board={{ ...factory, id: 'my-x', name: 'My X', base: 'factory:ft-x' }} catalog={CATALOG} renderWidget={draw} />)
    expect(mounts, 'the head’s or the canvas’s widgets were remounted across the copy').toBe(before)
    // A different board altogether is a different head.
    rerender(<BoardFrame frame="ft" strip={stripEl} dock={dockEl} board={{ ...factory, id: 'other' }} catalog={CATALOG} renderWidget={draw} />)
    expect(mounts).toBeGreaterThan(before)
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
    render(<BoardFrame frame="tempo" strip={stripEl} dock={dockEl} board={tempo()} catalog={CATALOG} renderWidget={renderWidget} headDivider onHeadFill={vi.fn()} />)
    expect(Number(screen.getByRole('separator').getAttribute('aria-valuemax'))).toBe(Math.round(0.65 * window.innerHeight))
  })

  it('THE ONE EXCEPTION: Tempo’s divider is live outside edit mode, in the same box; edited, it is edit mode’s; without the drag (on the air) the box does nothing', () => {
    windowClass('lg')
    const live = vi.fn()
    const headFill = vi.fn()
    const frame = (onHeadFill?: typeof live) => <BoardFrame frame="tempo" strip={stripEl} dock={dockEl} board={tempo()} catalog={CATALOG} renderWidget={renderWidget} headDivider onHeadFill={onHeadFill} />
    const { container, rerender } = render(frame(live))
    // Not edited: a divider, where the box stands, and a step asks the frame (the window's record) for em at the tier.
    expect(kids(container)).toEqual(['board-head', 'pane-splitter', 'strip', 'board-canvas', 'dock'])
    act(() => void fireEvent.keyDown(screen.getByRole('separator'), { key: 'ArrowDown' }))
    expect(live).toHaveBeenCalledTimes(1)
    expect(live.mock.calls[0][0]).toBe('lg')
    // Edited: the same divider asks edit mode, and the frame's own drag is not asked.
    act(() => setBoardEditApi(editApi({ headFill, frame: 'tempo', place: 'tempo' })))
    rerender(frame(live))
    act(() => void fireEvent.keyDown(screen.getByRole('separator'), { key: 'ArrowDown' }))
    expect(headFill).toHaveBeenCalledTimes(1)
    expect(live).toHaveBeenCalledTimes(1)
    // Edited and paused (a transmission began): the box, not the frame's drag.
    act(() => setBoardEditApi(editApi({ headFill, frame: 'tempo', place: 'tempo', paused: true })))
    rerender(frame(live))
    expect(screen.queryByRole('separator')).toBeNull()
    act(() => setBoardEditApi(null))
    // The frame withholds the drag (on the air): the box in the same place, and nothing to focus.
    rerender(frame(undefined))
    expect(screen.queryByRole('separator')).toBeNull()
    expect(kids(container)).toEqual(['board-head', 'pane-splitter', 'strip', 'board-canvas', 'dock'])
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

  it('a measured picture floor (`floor`) is the range’s least: the divider never announces under the row it stands on', () => {
    const font = 16
    // A waterfall's two-line header and 40 px of picture need a 112 px row; the stored 6em (96 px) is drawn at 112.
    expect(headFillRange({ em: 6, fontPx: font, cap: 0.22, vh: 614, room: null, floor: 112 })).toEqual({ min: 112, max: 135.08, value: 112 })
    // Over the cap's share the floor still wins, as the sheet's max() lets it.
    expect(headFillRange({ em: 6, fontPx: font, cap: 0.22, vh: 300, room: null, floor: 112 })).toEqual({ min: 112, max: 112, value: 112 })
    // Under the 5em floor, 5em stands, as before.
    expect(headFillRange({ em: 6, fontPx: font, cap: 0.22, vh: 614, room: null, floor: 50 }).min).toBe(80)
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

// THE PICTURE'S FLOOR IN A HEAD ROW (BoardCanvas `useHeadFloor`, cockpit-panes.css `.board-head`). The old RTTY cockpit's
// waterfall row floored at its header's measured height plus 40 px of picture (styles.css `.rtty-wf-row`); the board
// engine's fill row is a stored em clamped to the window, so at sm, where the app hides the divider and the waterfall's
// header wraps to two lines, the factory 6em left an 11.5 px picture. A widget marks its picture `data-board-picture`;
// the head measures what of its cell is not picture and writes the fill row's least height, `--board-head-floor`, so
// the picture is never under 40 px. jsdom lays nothing out: the boxes are stubbed as Chrome would draw them.
describe('a head row keeps 40 px of picture under a widget’s header', () => {
  const box = (top: number, height: number) => ({ x: 0, y: top, left: 0, right: 100, top, bottom: top + height, width: 100, height, toJSON() {} }) as DOMRect
  const pictureWidget = ({ item }: BoardItemContext) =>
    item.widget === F2 ? (
      <div className="pic-wrap">
        <div className="panel-header">a header on two lines</div>
        <div className="pic" data-board-picture="" />
      </div>
    ) : (
      <p>{item.widget}</p>
    )
  /** The fill row's cell 100 px (rendered `z` times that), its picture's top `picTop` px under the cell's top. */
  const stub = (picTop: number, z = 1) => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      if (this.classList.contains('board-cell') && this.querySelector('[data-board-picture]')) return box(200 * z, 100 * z)
      if (this.classList.contains('pic-wrap')) return box(200 * z, 98 * z)
      if (this.classList.contains('pic')) return box((200 + picTop) * z, Math.max(0, 98 - picTop) * z)
      return box(0, 0)
    })
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return this.classList.contains('board-cell') && this.querySelector('[data-board-picture]') ? 100 : 0
    })
  }
  const floorOf = (c: HTMLElement) => c.querySelector<HTMLElement>('.board-head')!.style.getPropertyValue('--board-head-floor')

  it('a picture of 18 px (its header took 80 of the 98) asks the row for the 22 px more it needs: 122 px', () => {
    windowClass('sm')
    stub(80)
    const { container } = render(<BoardFrame frame="ft" strip={stripEl} dock={dockEl} board={board()} catalog={CATALOG} renderWidget={pictureWidget} />)
    expect(floorOf(container), 'the row is drawn at its stored height whatever is left of the picture').toBe('122px')
  })

  it('in layout px at a UI zoom: drawn at 150 %, the same row asks the same 122', () => {
    windowClass('sm')
    stub(80, 1.5)
    const { container } = render(<BoardFrame frame="ft" strip={stripEl} dock={dockEl} board={board()} catalog={CATALOG} renderWidget={pictureWidget} />)
    expect(floorOf(container)).toBe('122px')
  })

  it('a header taller than its box (the picture pushed out of it) asks for all of the header and the 40', () => {
    windowClass('sm')
    stub(130)
    const { container } = render(<BoardFrame frame="ft" strip={stripEl} dock={dockEl} board={board()} catalog={CATALOG} renderWidget={pictureWidget} />)
    expect(floorOf(container)).toBe('172px')
  })

  it('a picture handed over after the head mounted (a digital cockpit hands its panes in later) is measured when it lands', async () => {
    windowClass('sm')
    stub(80)
    const late = ({ item }: BoardItemContext) => (item.widget === F2 ? <div className="late-host" /> : <p>{item.widget}</p>)
    const { container } = render(<BoardFrame frame="ft" strip={stripEl} dock={dockEl} board={board()} catalog={CATALOG} renderWidget={late} />)
    expect(floorOf(container), 'nothing to measure yet').toBe('')
    await act(async () => {
      container.querySelector('.late-host')!.innerHTML = '<div class="pic-wrap"><div class="panel-header">h</div><div class="pic" data-board-picture=""></div></div>'
      await new Promise((r) => setTimeout(r, 0))
    })
    expect(floorOf(container), 'the picture that landed late was never measured').toBe('122px')
  })

  it('the control: a head with no picture writes no floor', () => {
    windowClass('sm')
    stub(80)
    const { container } = render(<BoardFrame frame="ft" strip={stripEl} dock={dockEl} board={board()} catalog={CATALOG} renderWidget={renderWidget} />)
    expect(floorOf(container)).toBe('')
  })
})
