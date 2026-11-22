// @vitest-environment jsdom
//
// THE TABBED CELL (features/boards/boardGrid `BoardCell.tabs`, BoardCanvas, features/boards/boardTabs):
//   · the engine keeps `tabs` on a stack of two or more through every pass (normalise, reflow, resolve)
//     and the gate keeps it through a read and a round trip; a tabbed cell is a feed's cell, so its
//     height never depends on which tab is shown;
//   · the canvas draws ONE item at a time under a tab strip, and keeps EVERY item mounted: a hidden
//     tab's widget is the same element, with its own scroll, when it is shown again, and a re-render
//     remounts nothing;
//   · the strip is a real tab list: roving tabindex, arrow keys, Home and End;
//   · the tab shown is the window's (UI state, never board data), and a stale one falls back to the first.
import { useEffect } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, within } from '@testing-library/react'
import { BoardCanvas, type BoardItemContext } from './BoardCanvas'
import { cellRole, columnsWithNoFeed, normalizeLayout, reflowLayout, resolveLayout, rowKinds, type BoardLayout } from './boardGrid'
import { coerceBoard, sizingOf, type Board } from './boardSchema'
import { CATALOG, FILL_IDS, STRIP_IDS, cell } from './boards.testkit'

const sizing = sizingOf(CATALOG)
const [F1, F2, F3, F4] = FILL_IDS
const [S1, S2] = STRIP_IDS
const tabbed = (widgets: string[], x: number, y: number, w = 1, h = 1) => ({ ...cell(widgets, x, y, w, h), tabs: true as const })

beforeEach(() => localStorage.clear())
afterEach(cleanup)

describe('the engine keeps a tabbed cell', () => {
  it('normalising keeps `tabs` on a stack of two or more, drops it from a single widget, and is idempotent', () => {
    const out = normalizeLayout({ cols: 2, cells: [tabbed([F1, F2, F3], 0, 0), tabbed([F4], 1, 0)] }, sizing)
    expect(out.cells.map((c) => c.tabs)).toEqual([true, undefined])
    expect(normalizeLayout(out, sizing)).toEqual(out)
  })

  it('a tabbed cell is a feed’s cell even when it holds only strips: its row shares, so its height is not the shown tab’s', () => {
    const layout = normalizeLayout({ cols: 2, cells: [tabbed([S1, S2], 0, 0), cell(F1, 1, 0)] }, sizing)
    expect(cellRole(layout.cells[0], sizing)).toBe('fill')
    expect(rowKinds(layout, sizing).kinds).toEqual(['fr'])
    // CONTROL: the same stack untabbed is a cell of strips, and its row is its content.
    const plain = normalizeLayout({ cols: 2, cells: [cell([S1, S2], 0, 0), cell(F1, 1, 0)] }, sizing)
    expect(cellRole(plain.cells[0], sizing)).toBe('content')
    // …so it may span rows, and a column of it is not a column with no feed.
    const tall = normalizeLayout({ cols: 2, cells: [tabbed([S1, S2], 0, 0, 1, 2), cell(F1, 1, 0), cell(F2, 1, 1)] }, sizing)
    expect(tall.cells[0].h).toBe(2)
    expect(columnsWithNoFeed(tall, sizing)).toEqual([])
  })

  it('a reflow moves a tabbed cell whole, tabs and all', () => {
    const layout = normalizeLayout({ cols: 3, cells: [cell(F1, 0, 0), tabbed([F2, F3], 1, 0), cell(F4, 2, 0)] }, sizing)
    const one = reflowLayout(layout, 1, sizing)
    const t = one.cells.find((c) => c.items[0].widget === F2)!
    expect(t.tabs).toBe(true)
    expect(t.items.map((i) => i.widget)).toEqual([F2, F3])
  })

  it('resolving says which cells are tabbed, and gives each item of one the whole cell', () => {
    const res = resolveLayout({ lg: { cols: 2, cells: [tabbed([F1, S1], 0, 0), cell(F2, 1, 0)] } }, { tier: 'lg', width: null, fontPx: 16 }, sizing)
    expect(res.cells.map((c) => c.tabs)).toEqual([true, false])
    expect(res.cells[0].role).toBe('fill')
    expect(res.cells[0].items.map((i) => i.stretch)).toEqual([false, false])
  })
})

describe('the gate keeps a tabbed cell', () => {
  const raw = (tabs: unknown) => ({ v: 1, id: 'b', name: 'B', frame: 'ft', layouts: { sm: { cols: 1, cells: [{ x: 0, y: 0, w: 1, h: 1, tabs, items: [{ widget: F1 }, { widget: F2 }] }] } } })

  it('reads `tabs: true` and round-trips it; any other value is no tabs', () => {
    const res = coerceBoard(raw(true), CATALOG)
    expect(res.ok && res.board.layouts.sm!.cells[0].tabs).toBe(true)
    const again = coerceBoard(JSON.parse(JSON.stringify((res as { board: Board }).board)), CATALOG)
    expect(again).toEqual(res)
    for (const junk of ['yes', 1, {}, null, false]) {
      const r = coerceBoard(raw(junk), CATALOG)
      expect(r.ok && 'tabs' in r.board.layouts.sm!.cells[0], String(junk)).toBe(false)
    }
  })
})

// ── RENDERED ──────────────────────────────────────────────────────────────────────────────────────

function board(cells: Array<Record<string, unknown>>, id = 'b'): Board {
  const res = coerceBoard({ v: 1, id, name: 'Tabs', frame: 'ft', layouts: { lg: { cols: 2, cells } } }, CATALOG)
  if (!res.ok) throw new Error(res.reason)
  return res.board
}

const mounts: Record<string, number> = {}
function Feed({ id }: { id: string }) {
  useEffect(() => {
    mounts[id] = (mounts[id] ?? 0) + 1
  }, [id])
  return (
    <div className="feed-scroll" data-feed={id}>
      {id}
    </div>
  )
}
const draw = ({ item }: BoardItemContext) => <Feed id={item.key} />
const label = (key: string) => `Tab ${key}`

const TABS = [{ x: 0, y: 0, w: 1, h: 1, tabs: true, items: [{ widget: F1 }, { widget: F2 }, { widget: F3 }] }, { x: 1, y: 0, w: 1, h: 1, items: [{ widget: F4 }] }]

function renderBoard(b: Board = board(TABS)) {
  for (const k of Object.keys(mounts)) delete mounts[k]
  return render(<BoardCanvas frame="ft" board={b} catalog={CATALOG} renderWidget={draw} tabLabel={(item) => label(item.key)} />)
}

const panels = (c: HTMLElement) => [...c.querySelectorAll<HTMLElement>('.board-cell[data-tabs] > .board-widget')]
const shown = (c: HTMLElement) => panels(c).filter((p) => !p.hidden && p.style.display !== 'none').map((p) => p.dataset.item)

describe('the canvas draws one tab at a time and keeps every one mounted', () => {
  it('draws a tab list in the cell’s head, one tab per widget, the first shown, every panel mounted', () => {
    const { container } = renderBoard()
    const cellEl = container.querySelector<HTMLElement>('.board-cell[data-tabs]')!
    const list = within(cellEl).getByRole('tablist')
    expect(cellEl.firstElementChild, 'the tab strip is the cell’s head').toBe(list)
    const tabs = within(list).getAllByRole('tab')
    expect(tabs.map((t) => t.textContent)).toEqual([label(F1), label(F2), label(F3)])
    expect(tabs.map((t) => t.getAttribute('aria-selected'))).toEqual(['true', 'false', 'false'])
    expect(shown(container)).toEqual([F1])
    expect(panels(container).length).toBe(3)
    expect(Object.keys(mounts).sort(), 'a hidden tab was not mounted').toEqual([F1, F2, F3, F4].sort())
    // A hidden panel is hidden to assistive technology too, and named by its tab.
    for (const p of panels(container)) {
      expect(p.getAttribute('role')).toBe('tabpanel')
      expect(document.getElementById(p.getAttribute('aria-labelledby')!)?.getAttribute('role')).toBe('tab')
    }
    expect(panels(container).filter((p) => p.hidden).length).toBe(2)
    // CONTROL: an untabbed cell has no tab list and hides nothing.
    const plain = container.querySelector<HTMLElement>('.board-cell:not([data-tabs])')!
    expect(within(plain).queryByRole('tablist')).toBeNull()
    expect(plain.querySelector<HTMLElement>('.board-widget')!.hidden).toBe(false)
  })

  it('a click shows that tab; the hidden widget is the SAME element, with its scroll, when shown again', () => {
    const { container, getByRole } = renderBoard()
    const before = panels(container)
    const scroller = container.querySelector<HTMLElement>(`[data-feed="${F1}"]`)!
    scroller.scrollTop = 240
    fireEvent.click(getByRole('tab', { name: label(F2) }))
    expect(shown(container)).toEqual([F2])
    expect(getByRole('tab', { name: label(F2) }).getAttribute('aria-selected')).toBe('true')
    fireEvent.click(getByRole('tab', { name: label(F1) }))
    expect(shown(container)).toEqual([F1])
    expect(container.querySelector(`[data-feed="${F1}"]`), 'the widget was remounted').toBe(scroller)
    expect(scroller.scrollTop, 'the feed lost its scroll').toBe(240)
    expect(panels(container)).toEqual(before)
    expect(Object.values(mounts).every((n) => n === 1), JSON.stringify(mounts)).toBe(true)
  })

  it('a re-render with the board changed around it (weights, the other cell) remounts nothing', () => {
    const r = renderBoard()
    fireEvent.click(r.getByRole('tab', { name: label(F3) }))
    const next = board([{ ...TABS[0], items: [{ widget: F1, weight: 2 }, { widget: F2 }, { widget: F3 }] }, { x: 1, y: 0, w: 1, h: 1, items: [{ widget: F4 }, { widget: S1 }] }])
    r.rerender(<BoardCanvas frame="ft" board={next} catalog={CATALOG} renderWidget={draw} tabLabel={(item) => label(item.key)} />)
    expect(shown(r.container)).toEqual([F3])
    expect([F1, F2, F3, F4].map((k) => mounts[k])).toEqual([1, 1, 1, 1])
  })
})

describe('a tier switch between a tabbed cell and a stack of the same widgets remounts none of them', () => {
  // The factory boards tab a column at the narrow widths and stack it at the wide ones (FT's Band Activity and Rx
  // Frequency), so resizing the window across the line must keep the feeds, their scroll and their sorts.
  const shaped = (): Board => {
    const res = coerceBoard(
      {
        v: 1,
        id: 'b',
        name: 'Shapes',
        frame: 'ft',
        layouts: {
          sm: { cols: 2, cells: [{ x: 0, y: 0, w: 1, h: 1, items: [{ widget: F4 }] }, { x: 1, y: 0, w: 1, h: 1, tabs: true, items: [{ widget: F1 }, { widget: F2 }] }] },
          lg: { cols: 2, cells: [{ x: 0, y: 0, w: 1, h: 1, items: [{ widget: F4 }] }, { x: 1, y: 0, w: 1, h: 1, items: [{ widget: F1 }, { widget: F2 }] }] },
        },
      },
      CATALOG,
    )
    if (!res.ok) throw new Error(res.reason)
    return res.board
  }
  afterEach(() => {
    delete document.documentElement.dataset.viewport
  })

  it('sm (tabs) → lg (stack) → sm: every widget mounted once, the scrolled feed the same element', () => {
    document.documentElement.dataset.viewport = 'sm'
    for (const k of Object.keys(mounts)) delete mounts[k]
    const b = shaped()
    const r = render(<BoardCanvas frame="ft" board={b} catalog={CATALOG} renderWidget={draw} tabLabel={(item) => label(item.key)} />)
    expect(r.container.querySelector('.board-cell[data-tabs]'), 'sm draws the tabbed cell').not.toBeNull()
    const scroller = r.container.querySelector<HTMLElement>(`[data-feed="${F1}"]`)!
    scroller.scrollTop = 120
    act(() => {
      document.documentElement.dataset.viewport = 'lg'
    })
    r.rerender(<BoardCanvas frame="ft" board={{ ...b }} catalog={CATALOG} renderWidget={draw} tabLabel={(item) => label(item.key)} />)
    expect(r.container.querySelector('.board-cell[data-tabs]'), 'lg draws the plain stack').toBeNull()
    act(() => {
      document.documentElement.dataset.viewport = 'sm'
    })
    r.rerender(<BoardCanvas frame="ft" board={{ ...b }} catalog={CATALOG} renderWidget={draw} tabLabel={(item) => label(item.key)} />)
    expect(r.container.querySelector('.board-cell[data-tabs]')).not.toBeNull()
    expect(r.container.querySelector(`[data-feed="${F1}"]`), 'the feed was remounted').toBe(scroller)
    expect([F1, F2, F4].map((k) => mounts[k]), JSON.stringify(mounts)).toEqual([1, 1, 1])
  })
})

describe('the tab strip is a real tab list', () => {
  it('roving tabindex: the shown tab is the one stop in the tab order', () => {
    const { getAllByRole } = renderBoard()
    expect(getAllByRole('tab').map((t) => t.tabIndex)).toEqual([0, -1, -1])
  })

  it('arrow keys, Home and End move the shown tab and the focus, wrapping at the ends', () => {
    const { container, getAllByRole } = renderBoard()
    const tabs = () => getAllByRole('tab')
    const press = (key: string) => act(() => void fireEvent.keyDown(document.activeElement!, { key }))
    act(() => tabs()[0].focus())
    press('ArrowRight')
    expect([shown(container), document.activeElement]).toEqual([[F2], tabs()[1]])
    press('End')
    expect([shown(container), document.activeElement]).toEqual([[F3], tabs()[2]])
    press('ArrowRight')
    expect(shown(container), 'ArrowRight wraps to the first').toEqual([F1])
    press('ArrowLeft')
    expect(shown(container), 'ArrowLeft wraps to the last').toEqual([F3])
    press('Home')
    expect([shown(container), document.activeElement]).toEqual([[F1], tabs()[0]])
    expect(tabs().map((t) => t.tabIndex)).toEqual([0, -1, -1])
    // Any other key does nothing.
    press('a')
    expect(shown(container)).toEqual([F1])
  })

  it('a key that moves the focus brings the tab into view with the least scroll (preventScroll, then nearest)', () => {
    const into = vi.fn()
    const focus = vi.spyOn(HTMLElement.prototype, 'focus')
    HTMLElement.prototype.scrollIntoView = into
    const { getAllByRole } = renderBoard()
    act(() => getAllByRole('tab')[0].focus())
    focus.mockClear()
    act(() => void fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' }))
    expect(focus).toHaveBeenLastCalledWith({ preventScroll: true })
    expect(into).toHaveBeenCalledWith({ block: 'nearest' })
    expect(into.mock.instances[0]).toBe(getAllByRole('tab')[1])
    focus.mockRestore()
  })
})

describe('the tab shown is the window’s, never the board’s', () => {
  it('survives the canvas being drawn again, per board and cell, and never touches the board', () => {
    const b = board(TABS)
    const json = JSON.stringify(b)
    const r = renderBoard(b)
    fireEvent.click(r.getByRole('tab', { name: label(F2) }))
    r.unmount()
    expect(JSON.stringify(b), 'the board was written').toBe(json)
    expect(shown(renderBoard(b).container)).toEqual([F2])
    cleanup()
    // Another board with the same cell shows its own first tab.
    expect(shown(renderBoard(board(TABS, 'other')).container)).toEqual([F1])
  })

  it('a stored tab no longer in the cell falls back to the first', () => {
    const r = renderBoard()
    fireEvent.click(r.getByRole('tab', { name: label(F3) }))
    cleanup()
    const fewer = board([{ ...TABS[0], items: [{ widget: F1 }, { widget: F2 }] }, TABS[1]])
    expect(shown(renderBoard(fewer).container)).toEqual([F1])
  })

  it('junk in storage reads as nothing stored', () => {
    for (const junk of ['{', '[]', '"x"', '{"b|' + F1 + '":7}']) {
      localStorage.setItem('nexus.boards.tabs', junk)
      expect(shown(renderBoard().container), junk).toEqual([F1])
      cleanup()
    }
  })
})

/** A layout the type-checker holds to the format: `tabs` is `true` or absent, nothing else. */
const typed: BoardLayout = { cols: 1, cells: [{ x: 0, y: 0, w: 1, h: 1, tabs: true, items: [{ key: F1, widget: F1 }] }] }
// @ts-expect-error `tabs` is true or absent
const notTrue: BoardLayout = { cols: 1, cells: [{ x: 0, y: 0, w: 1, h: 1, tabs: false, items: [] }] }
void [typed, notTrue]
