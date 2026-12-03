// @vitest-environment jsdom
//
// THE CANVAS CLOSES UP ROUND A PANEL THAT HAS NOTHING TO SHOW (#596), AND AN EMPTY PANEL HAS A CAP IN EDIT MODE (#598)
// (features/boards/BoardCanvas `closeUp`, features/boards/boardItemEmpty):
//   · a cell every widget of which says it draws nothing, and that is no tab group, is left out of the arrangement
//     drawn: its column goes and the neighbours share the room; it comes back at its place and width when it has
//     something to show again;
//   · it stays mounted, hidden, in its place among the canvas's children: nothing is remounted or moved in the DOM;
//   · the board is never written: it is the same, byte for byte, through a close and a return;
//   · a tab group with an empty panel in it, or a stack with another panel, does not close;
//   · in edit mode nothing closes, and the empty panel's frame has a cap line's room with its name and its ✕.
// jsdom lays nothing out: what is asserted is the arrangement the canvas hands the sheet (its column template, which
// cells it draws) and the DOM; the widths on screen are the desktop probe's (ui/probe/cardcell-probe.mjs).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useEffect, useSyncExternalStore } from 'react'
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { BoardCanvas, EMPTY_IN_EDIT, closeUp } from './BoardCanvas'
import { useBoardItemEmpty } from './boardItemEmpty'
import type { BoardEditApi, PanelGestures } from './boardEditMode'
import type { PanelSize } from './boardEdit'
import { resolveLayout, type BoardLayout } from './boardGrid'
import { boardCatalog, coerceBoard, sizingOf, type Board } from './boardSchema'
import { SENDER_SPECS, SHARED_SPECS, FILL_IDS } from './boards.testkit'

afterEach(() => {
  cleanup()
  delete document.documentElement.dataset.viewport
})
beforeEach(() => {
  // The window's size class, which a board's tier (and so its edit layer) is read from where nothing is measured.
  document.documentElement.dataset.viewport = 'lg'
})

const [F1, F2] = FILL_IDS
const CATALOG = boardCatalog([...SHARED_SPECS, ...SENDER_SPECS, { id: 'card', role: 'content', frames: 'any', transmits: 'never', minWidthEm: 16 }])
const SIZING = sizingOf(CATALOG)
const one = (...widgets: string[]) => widgets.map((widget) => ({ widget }))

function board(lg: unknown): Board {
  const res = coerceBoard({ v: 1, id: 'mine', name: 'Mine', frame: 'ft', layouts: { lg } }, CATALOG, { home: 'ft' })
  if (!res.ok) throw new Error(res.reason)
  return res.board
}
/** The reporter's board: Band Activity, the card in a column of its own, Rx Frequency. */
const MIDDLE = () => board({ cols: 3, colWeights: [3, 2, 3], cells: [{ x: 0, y: 0, items: one('bandActivity') }, { x: 1, y: 0, items: one('card') }, { x: 2, y: 0, items: one('rxfreq') }] })

// The card's station, as a store a test sets (the real card's is the selection, the QSO or the log form).
let call: string | null = null
const subs = new Set<() => void>()
const setCall = (c: string | null) => act(() => ((call = c), subs.forEach((f) => f())))
const useCall = () => useSyncExternalStore((f) => (subs.add(f), () => void subs.delete(f)), () => call)
let mounts: Record<string, number> = {}
function Card() {
  const c = useCall()
  useEffect(() => void (mounts.card = (mounts.card ?? 0) + 1), [])
  useBoardItemEmpty(!c)
  return c ? <div data-content="card">{c}</div> : null
}
function Feed({ id }: { id: string }) {
  useEffect(() => void (mounts[id] = (mounts[id] ?? 0) + 1), [])
  return <div data-content={id}>{id}</div>
}
const renderWidget = ({ item }: { item: { widget: string } }) => (item.widget === 'card' ? <Card /> : <Feed id={item.widget} />)

const canvas = () => document.querySelector<HTMLElement>('.board-canvas')!
const cols = () => canvas().style.getPropertyValue('--board-cols')
const cellOf = (key: string) => document.querySelector<HTMLElement>(`.board-cell[data-cell="${key}"]`)!
const order = () => [...canvas().querySelectorAll(':scope > .board-cell')].map((c) => c.getAttribute('data-cell'))

const editApi = (): BoardEditApi =>
  ({ frame: 'ft', place: 'ft', paused: false, selected: null, reveal: null, nameOf: (w: string) => `<${w}>`, palette: { open: false, entries: [], close: () => {}, add: () => {}, find: () => {} }, optionsOf: () => [], setOption: () => {}, resize: () => null, sizeOf: () => null, move: () => false, announce: () => {}, select: vi.fn(), remove: vi.fn(), widen: vi.fn(), heighten: vi.fn(), headFill: vi.fn(), undo: vi.fn(), redo: vi.fn(), arranging: vi.fn() }) as unknown as BoardEditApi

describe('closeUp, the arrangement drawn', () => {
  const lg = (b: Board) => b.layouts.lg as BoardLayout
  it('leaves out a cell whose every widget is empty; the engine then drops its column, and the weights left are the neighbours’ own', () => {
    const shown = closeUp(MIDDLE().layouts, new Set(['card']), SIZING)
    const r = resolveLayout(shown, { width: null, fontPx: 16, tier: 'lg' }, SIZING)
    expect(r.cells.map((c) => [c.key, c.x])).toEqual([['bandActivity', 0], ['rxfreq', 1]])
    expect(r.cols).toBe(2)
    expect(r.layout.colWeights).toEqual([3, 3])
  })

  it('keeps a tab group, and a stack with a panel that has something to show, whole', () => {
    const tabs = board({ cols: 2, cells: [{ x: 0, y: 0, items: one(F1) }, { x: 1, y: 0, tabs: true, items: one('card', F2) }] })
    expect(closeUp(tabs.layouts, new Set(['card']), SIZING)).toBe(tabs.layouts)
    const stack = board({ cols: 2, cells: [{ x: 0, y: 0, items: one(F1) }, { x: 1, y: 0, items: one('card', F2) }] })
    expect(closeUp(stack.layouts, new Set(['card']), SIZING)).toBe(stack.layouts)
    // Every widget of a tab group empty: still a feed's cell, still whole.
    expect(closeUp(tabs.layouts, new Set(['card', F2]), SIZING)).toBe(tabs.layouts)
  })

  it('never draws nothing: a tier whose every cell would go is drawn as it is', () => {
    const alone = board({ cols: 1, cells: [{ x: 0, y: 0, items: one('card') }] })
    expect(closeUp(alone.layouts, new Set(['card']), SIZING)).toBe(alone.layouts)
  })

  it('a row track nothing stands in takes its weight with it', () => {
    const rows = board({ cols: 1, rowWeights: [1, 2, 3], cells: [{ x: 0, y: 0, items: one(F1) }, { x: 0, y: 1, items: one('card') }, { x: 0, y: 2, items: one(F2) }] })
    const shown = closeUp(rows.layouts, new Set(['card']), SIZING)
    expect(lg({ ...rows, layouts: shown }).rowWeights).toEqual([1, 3])
  })

  it('a stack under the card rises into its row and keeps its own rows’ weights (the narrowest panel in a row names the row it came from)', () => {
    // Band Activity the whole height on the left; on the right the card, then three feeds stacked one under another.
    const b = board({ cols: 2, rowWeights: [2, 3, 4, 5], cells: [{ x: 0, y: 0, h: 4, items: one('bandActivity') }, { x: 1, y: 0, items: one('card') }, { x: 1, y: 1, items: one(F1) }, { x: 1, y: 2, items: one(F2) }, { x: 1, y: 3, items: one('rxfreq') }] })
    const r = resolveLayout(closeUp(b.layouts, new Set(['card']), SIZING), { width: null, fontPx: 16, tier: 'lg' }, SIZING)
    expect(r.cells.map((c) => [c.key, c.y, c.h])).toEqual([['bandActivity', 0, 4], [F1, 0, 1], [F2, 1, 1], ['rxfreq', 2, 2]])
    // Each feed keeps its own row's weight; the last takes the row the card gave back as well, as the engine grows it.
    const w = r.layout.rowWeights!
    expect([w[0], w[1], w[2]]).toEqual([3, 4, 5])
  })

  it('touches no board: the record is the same, byte for byte', () => {
    const b = MIDDLE()
    const before = JSON.stringify(b)
    closeUp(b.layouts, new Set(['card']), SIZING)
    expect(JSON.stringify(b)).toBe(before)
  })
})

describe('the canvas closes up round the empty card, and gives the room back', () => {
  it('no station: the card’s cell is out of the layout, its column gone; a station: back at its place and width; cleared: gone again — remounting nothing, moving no node, writing nothing', () => {
    mounts = {}
    call = null
    const b = MIDDLE()
    const before = JSON.stringify(b)
    render(<BoardCanvas frame="ft" board={b} catalog={CATALOG} renderWidget={renderWidget} />)
    const whole = cols()
    const nodes = order().map((k) => cellOf(k!))
    expect(order()).toEqual(['bandActivity', 'card', 'rxfreq'])
    // Empty: closed.
    expect(cellOf('card').hasAttribute('data-closed')).toBe(true)
    expect(cellOf('card').hidden).toBe(true)
    expect(cellOf('card').style.display).toBe('none')
    expect(canvas().getAttribute('data-board-cols')).toBe('2')
    expect(cellOf('rxfreq').style.getPropertyValue('--board-cell-col')).toBe('2 / span 1')
    // A station: back, at its place and its width (the template it had with the card drawn).
    setCall('K1ABC')
    expect(cellOf('card').hasAttribute('data-closed')).toBe(false)
    expect(cellOf('card').hidden).toBe(false)
    expect(canvas().getAttribute('data-board-cols')).toBe('3')
    expect(cellOf('card').style.getPropertyValue('--board-cell-col')).toBe('2 / span 1')
    expect(cellOf('rxfreq').style.getPropertyValue('--board-cell-col')).toBe('3 / span 1')
    const open = cols()
    expect(open).not.toBe('')
    // Cleared: closed again, and the template is the closed one.
    setCall(null)
    expect(cellOf('card').hasAttribute('data-closed')).toBe(true)
    expect(cols()).toBe(whole)
    setCall('K1ABC')
    expect(cols()).toBe(open)
    // Nothing remounted, no node replaced, the order never changed, and the board is as it was.
    expect(mounts).toEqual({ bandActivity: 1, card: 1, rxfreq: 1 })
    expect(order().map((k) => cellOf(k!))).toEqual(nodes)
    expect(JSON.stringify(b)).toBe(before)
  })

  it('a tab group with the empty card in it stays whole', () => {
    call = null
    const b = board({ cols: 2, cells: [{ x: 0, y: 0, items: one(F1) }, { x: 1, y: 0, tabs: true, items: one('card', F2) }] })
    render(<BoardCanvas frame="ft" board={b} catalog={CATALOG} renderWidget={renderWidget} />)
    expect(canvas().getAttribute('data-board-cols')).toBe('2')
    expect(document.querySelector('[data-closed]')).toBeNull()
  })

  it('in edit mode nothing closes, and the empty card’s frame has a cap line’s room, its name and its ✕', () => {
    call = null
    render(<BoardCanvas frame="ft" board={MIDDLE()} catalog={CATALOG} renderWidget={renderWidget} edit={editApi()} />)
    expect(document.querySelector('[data-closed]')).toBeNull()
    expect(canvas().getAttribute('data-board-cols')).toBe('3')
    const frame = document.querySelector<HTMLElement>('.board-widget[data-item="card"]')!
    expect(frame.style.minHeight).toBe(EMPTY_IN_EDIT)
    const cap = frame.querySelector('.board-edit-cap')!
    expect(cap.textContent).toContain('<card>')
    expect(cap.querySelector('.be-x')).not.toBeNull()
    expect(cap.querySelector('.be-grip')).not.toBeNull()
    // A panel with something to show keeps its own placement in edit mode, as before.
    expect(document.querySelector<HTMLElement>('.board-widget[data-item="bandActivity"]')!.style.minHeight).not.toBe(EMPTY_IN_EDIT)
    // With a station the card is its own height again.
    setCall('K1ABC')
    expect(frame.style.minHeight).toBe('')
    expect(frame.hasAttribute('data-empty')).toBe(false)
  })
})

describe('outside edit mode, a board closed up takes no live gesture: the board on screen is not the board saved', () => {
  const size = (): PanelSize => ({ units: 8, of: 24, strip: false, left: true, right: true, top: true, bottom: true, twelfths: 6 })
  const pointer = (type: string, x: number, y: number) => act(() => void window.dispatchEvent(Object.assign(new Event(type), { clientX: x, clientY: y, pointerId: 1, buttons: 1 })))
  const handles = () => [...document.querySelectorAll<HTMLElement>('.board-edit-handle')]
  const over = (key: string) => fireEvent.pointerOver(document.querySelector(`.board-widget[data-item="${key}"] [data-content]`)!)
  let was: typeof HTMLElement.prototype.getBoundingClientRect
  beforeEach(() => {
    was = HTMLElement.prototype.getBoundingClientRect
    HTMLElement.prototype.getBoundingClientRect = function () {
      return { x: 0, y: 0, left: 0, top: 0, right: 400, bottom: 300, width: 400, height: 300, toJSON: () => ({}) }
    }
  })
  afterEach(() => {
    HTMLElement.prototype.getBoundingClientRect = was
  })

  it('no station: no handle on any panel, no place for a carried panel, nothing asked of the board; a station: the gestures are back; the card closing mid-drag drops it and changes nothing', () => {
    call = null
    const resize = vi.fn((_k: string, by: Record<string, number>, _at: unknown, _o?: { dry?: boolean }) => ({ size: { ...size(), units: 8 + (by.right ?? 0) }, across: null }))
    const g: PanelGestures = { place: 'ft', paused: false, nameOf: (w) => `<${w}>`, move: vi.fn(() => true), resize, sizeOf: () => size() }
    render(<BoardCanvas frame="ft" board={MIDDLE()} catalog={CATALOG} renderWidget={renderWidget} live={g} />)
    expect(cellOf('card').hasAttribute('data-closed')).toBe(true)
    // Closed: a drag of the edge between the two panels drawn would land on the card's border in the saved board.
    expect(canvas().hasAttribute('data-board-live'), 'a carried panel has a place on a closed-up canvas').toBe(false)
    over('bandActivity')
    expect(handles(), 'a live handle on a closed-up canvas').toEqual([])
    over('rxfreq')
    expect(handles()).toEqual([])
    expect(resize).not.toHaveBeenCalled()
    // A station: the board on screen is the board saved again, and the panel under the pointer has its handles.
    setCall('K1ABC')
    expect(canvas().hasAttribute('data-board-live')).toBe(true)
    over('bandActivity')
    const right = document.querySelector<HTMLElement>('.board-edit-handle[data-handle-of="bandActivity"][data-handle="right"]')
    expect(right, 'the control is vacuous: no handle with the card drawn').not.toBeNull()
    // The card goes while its neighbour's edge is held: the drag goes with the handle, and the release asks nothing.
    fireEvent.pointerDown(right!, { button: 0, clientX: 100, clientY: 100 })
    pointer('pointermove', 200, 100)
    setCall(null)
    expect(handles()).toEqual([])
    pointer('pointerup', 200, 100)
    expect(resize.mock.calls.filter((c) => c[3]?.dry !== true), 'a resize reached the saved board while the card was closed').toEqual([])
  })
})
