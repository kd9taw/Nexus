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
import { act, cleanup, render } from '@testing-library/react'
import { BoardCanvas, EMPTY_IN_EDIT, closeUp } from './BoardCanvas'
import { useBoardItemEmpty } from './boardItemEmpty'
import type { BoardEditApi } from './boardEditMode'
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
    const shown = closeUp(MIDDLE().layouts, new Set(['card']))
    const r = resolveLayout(shown, { width: null, fontPx: 16, tier: 'lg' }, SIZING)
    expect(r.cells.map((c) => [c.key, c.x])).toEqual([['bandActivity', 0], ['rxfreq', 1]])
    expect(r.cols).toBe(2)
    expect(r.layout.colWeights).toEqual([3, 3])
  })

  it('keeps a tab group, and a stack with a panel that has something to show, whole', () => {
    const tabs = board({ cols: 2, cells: [{ x: 0, y: 0, items: one(F1) }, { x: 1, y: 0, tabs: true, items: one('card', F2) }] })
    expect(closeUp(tabs.layouts, new Set(['card']))).toBe(tabs.layouts)
    const stack = board({ cols: 2, cells: [{ x: 0, y: 0, items: one(F1) }, { x: 1, y: 0, items: one('card', F2) }] })
    expect(closeUp(stack.layouts, new Set(['card']))).toBe(stack.layouts)
    // Every widget of a tab group empty: still a feed's cell, still whole.
    expect(closeUp(tabs.layouts, new Set(['card', F2]))).toBe(tabs.layouts)
  })

  it('never draws nothing: a tier whose every cell would go is drawn as it is', () => {
    const alone = board({ cols: 1, cells: [{ x: 0, y: 0, items: one('card') }] })
    expect(closeUp(alone.layouts, new Set(['card']))).toBe(alone.layouts)
  })

  it('a row track nothing stands in takes its weight with it', () => {
    const rows = board({ cols: 1, rowWeights: [1, 2, 3], cells: [{ x: 0, y: 0, items: one(F1) }, { x: 0, y: 1, items: one('card') }, { x: 0, y: 2, items: one(F2) }] })
    const shown = closeUp(rows.layouts, new Set(['card']))
    expect(lg({ ...rows, layouts: shown }).rowWeights).toEqual([1, 3])
  })

  it('touches no board: the record is the same, byte for byte', () => {
    const b = MIDDLE()
    const before = JSON.stringify(b)
    closeUp(b.layouts, new Set(['card']))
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
