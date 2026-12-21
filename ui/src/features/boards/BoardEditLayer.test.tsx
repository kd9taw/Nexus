// @vitest-environment jsdom
//
// THE EDIT LAYER OVER A BOARD (features/boards/BoardEditLayer, BoardCanvas, BoardFrame, boardEditMode):
//   · entering and leaving edit mode changes nothing of the transmit strip or the dock, adds no child to the frame
//     and remounts no widget;
//   · every widget of the head and the canvas gets a cap; the strip and the dock get none;
//   · a widget under its cap is inert;
//   · the cap's keys ask for the edits of the keyboard model and bind nothing that operates the radio: no key is
//     stopped, and Space, Enter, Esc, the F-keys, PgUp and PgDn are not even prevented;
//   · what is part of the screen has no ✕ and Delete does nothing on it; paused, no cap offers a ✕.
import { PALETTE_BESIDE } from './BoardCanvas'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useEffect } from 'react'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { BoardFrame } from './BoardFrame'
import { neighbourOf, optionItems, placeWords, placesFor } from './BoardEditLayer'
import type { MoveTarget } from './boardEdit'
import { BoardPalette } from './BoardPalette'
import { setBoardEditApi, type BoardEditApi } from './boardEditMode'
import { resolveLayout } from './boardGrid'
import { boardCatalog, coerceBoard, sizingOf, type Board } from './boardSchema'
import { FILL_IDS, SENDER_SPECS, SHARED_SPECS, STRIP_IDS } from './boards.testkit'

const [F1, F2, F3, F4] = FILL_IDS
const [S1] = STRIP_IDS
const CATALOG = boardCatalog([...SHARED_SPECS, ...SENDER_SPECS, { id: 'line', role: 'content', frames: ['ft'], transmits: 'never', head: true, permanent: true }])
const one = (...widgets: string[]) => widgets.map((widget) => ({ widget }))
function board(): Board {
  const res = coerceBoard(
    {
      v: 1,
      id: 'mine',
      name: 'Mine',
      frame: 'ft',
      head: { lg: { cols: 1, cells: [{ x: 0, y: 0, items: one('line') }, { x: 0, y: 1, items: one(F4) }] } },
      layouts: { lg: { cols: 3, colWeights: [3, 3, 2], cells: [{ x: 0, y: 0, h: 2, items: one('callRoster') }, { x: 1, y: 0, h: 2, items: one(S1, F1) }, { x: 2, y: 0, items: one(F2) }, { x: 2, y: 1, items: one(F3) }] } },
    },
    CATALOG,
    { home: 'ft' },
  )
  if (!res.ok) throw new Error(res.reason)
  return res.board
}

const calls = () => ({ select: vi.fn(), remove: vi.fn(), widen: vi.fn(), heighten: vi.fn(), headFill: vi.fn(), undo: vi.fn(), redo: vi.fn(), arranging: vi.fn() })
const editApi = (fns: ReturnType<typeof calls>, over: Partial<BoardEditApi> = {}): BoardEditApi => ({ frame: 'ft', place: 'ft', paused: false, selected: null, reveal: null, nameOf: (w) => `<${w}>`, palette: { open: false, entries: [], close: () => {}, add: () => {}, find: () => {} }, optionsOf: () => [], setOption: () => {}, resize: () => null, sizeOf: () => null, move: () => false, announce: () => {}, ...fns, ...over })

let mounts = 0
const Counted = ({ id }: { id: string }) => {
  useEffect(() => void mounts++, [])
  return (
    <div data-content={id}>
      <button type="button">row of {id}</button>
    </div>
  )
}
const strip = (
  <div className="cockpit-txstrip" data-testid="strip">
    <button type="button">TX On</button>
    <button type="button">Stop TX</button>
  </div>
)
const dock = (
  <div className="cockpit-txdock" data-testid="dock">
    <button type="button">Tx1</button>
  </div>
)
const frame = () => <BoardFrame frame="ft" strip={strip} dock={dock} board={board()} catalog={CATALOG} renderWidget={({ item }) => <Counted id={item.key} />} headDivider />
const cap = (c: HTMLElement, key: string) => c.querySelector<HTMLElement>(`.board-edit-cap[data-edit-item="${key}"]`)!

afterEach(() => {
  setBoardEditApi(null)
  delete document.documentElement.dataset.viewport
  cleanup()
  mounts = 0
})

describe('entering and leaving edit mode', () => {
  it('changes nothing of the strip or the dock, adds no child to the frame, and remounts no widget', () => {
    document.documentElement.dataset.viewport = 'lg'
    const { container, getByTestId } = render(frame())
    const main = container.querySelector<HTMLElement>('.board-frame')!
    const kids = () => [...main.children].map((el) => el.getAttribute('data-testid') ?? el.className.split(' ')[0])
    const [stripEl, dockEl] = [getByTestId('strip'), getByTestId('dock')]
    const before = { kids: kids(), strip: stripEl.outerHTML, dock: dockEl.outerHTML, mounts }
    expect(before.mounts, 'the case is vacuous: nothing was drawn').toBe(7)
    expect(main.querySelector('.board-edit-cap, .board-edit-guide')).toBeNull()

    act(() => setBoardEditApi(editApi(calls())))
    expect(main.hasAttribute('data-board-editing')).toBe(true)
    expect(kids()).toEqual(before.kids)
    // The same elements, not equal ones: nothing of the strip or the dock was drawn again.
    expect([getByTestId('strip'), getByTestId('dock')]).toEqual([stripEl, dockEl])
    expect([stripEl.outerHTML, dockEl.outerHTML]).toEqual([before.strip, before.dock])
    expect(mounts, 'a widget was remounted on the way into edit mode').toBe(before.mounts)
    // A cap for every widget of the head and of the canvas; none anywhere else in the frame.
    const caps = [...main.querySelectorAll<HTMLElement>('.board-edit-cap')]
    expect(caps.map((c) => c.dataset.editItem).sort()).toEqual(['line', F4, 'callRoster', S1, F1, F2, F3].sort())
    for (const c of caps) expect(c.parentElement!.classList.contains('board-widget') && c.closest('.board-head, .board-canvas') != null, c.dataset.editItem).toBe(true)
    expect(stripEl.querySelector('[class*="board-edit"]') ?? dockEl.querySelector('[class*="board-edit"]')).toBeNull()
    expect(main.querySelector('.board-canvas > .board-edit-guide')).not.toBeNull()
    expect(main.querySelector('.board-head .board-edit-guide')).toBeNull()

    act(() => setBoardEditApi(null))
    expect(main.querySelector('.board-edit-cap, .board-edit-guide')).toBeNull()
    expect(main.hasAttribute('data-board-editing')).toBe(false)
    expect([kids(), stripEl.outerHTML, dockEl.outerHTML, mounts]).toEqual([before.kids, before.strip, before.dock, before.mounts])
  })

  it('a widget under its cap is inert, and is itself again when edit mode ends; the strip’s and the dock’s controls never are', () => {
    document.documentElement.dataset.viewport = 'lg'
    const { container, getByTestId } = render(frame())
    const content = () => [...container.querySelectorAll<HTMLElement>('[data-content]')]
    expect(content().some((el) => el.hasAttribute('inert'))).toBe(false)
    act(() => setBoardEditApi(editApi(calls())))
    expect(content().map((el) => el.hasAttribute('inert'))).toEqual(content().map(() => true))
    expect(container.querySelector('.cockpit-txstrip [inert], .cockpit-txdock [inert]')).toBeNull()
    expect(getByTestId('strip').closest('[inert]') ?? getByTestId('dock').closest('[inert]')).toBeNull()
    act(() => setBoardEditApi(null))
    expect(content().some((el) => el.hasAttribute('inert'))).toBe(false)
  })

  it('a cap says what it is and where: its name, its role, its column and its width on the guide', () => {
    document.documentElement.dataset.viewport = 'lg'
    const { container } = render(frame())
    act(() => setBoardEditApi(editApi(calls(), { selected: F2 })))
    const roster = cap(container, 'callRoster')
    expect([roster.getAttribute('role'), roster.getAttribute('aria-roledescription'), roster.tabIndex]).toEqual(['group', 'panel', 0])
    expect(roster.getAttribute('aria-label')).toBe('<callRoster>, feed, column 1 of 3, 9 of 24 wide')
    expect(cap(container, S1).getAttribute('aria-label')).toBe(`<${S1}>, strip, column 2 of 3, 9 of 24 wide`)
    expect(cap(container, F2).getAttribute('aria-label')).toBe(`<${F2}>, feed, column 3 of 3, 6 of 24 wide`)
    // The selection is said by an attribute and a size badge, not by colour alone.
    expect(cap(container, F2).hasAttribute('data-selected')).toBe(true)
    expect(cap(container, F2).querySelector('.be-size')?.textContent).toBe('6 of 24')
    expect(roster.hasAttribute('data-selected') || roster.querySelector('.be-size') != null).toBe(false)
  })
})

describe('a free board is edited at its place, and only there', () => {
  const free = (): Board => {
    const res = coerceBoard({ v: 1, id: 'mine-free', name: 'Free', frame: 'free', layouts: { lg: { cols: 2, cells: [{ x: 0, y: 0, items: one(F1) }, { x: 1, y: 0, items: one(F2) }] } } }, CATALOG, { home: 'free' })
    if (!res.ok) throw new Error(res.reason)
    return res.board
  }
  const draw = ({ item }: { item: { key: string } }) => <Counted id={item.key} />

  it('two free frames on screen: the one at the place being edited gets its caps, the other (another place, or none) is untouched', () => {
    document.documentElement.dataset.viewport = 'lg'
    const { container } = render(
      <>
        <div data-testid="conditions">
          <BoardFrame frame="free" nested place="conditions" board={free()} catalog={CATALOG} renderWidget={draw} />
        </div>
        <div data-testid="stage">
          <BoardFrame frame="free" nested place="stage" board={free()} catalog={CATALOG} renderWidget={draw} />
        </div>
        <div data-testid="section">
          <BoardFrame frame="free" nested board={free()} catalog={CATALOG} renderWidget={draw} />
        </div>
      </>,
    )
    const caps = (id: string) => container.querySelectorAll(`[data-testid="${id}"] .board-edit-cap`).length
    act(() => setBoardEditApi(editApi(calls(), { frame: 'free', place: 'conditions' })))
    expect([caps('conditions'), caps('stage'), caps('section')]).toEqual([2, 0, 0])
    expect(container.querySelector('[data-testid="conditions"] .board-frame')!.hasAttribute('data-board-editing')).toBe(true)
    act(() => setBoardEditApi(editApi(calls(), { frame: 'free', place: 'stage' })))
    expect([caps('conditions'), caps('stage'), caps('section')]).toEqual([0, 2, 0])
    // An operating screen being edited is no free place's business.
    act(() => setBoardEditApi(editApi(calls())))
    expect([caps('conditions'), caps('stage'), caps('section')]).toEqual([0, 0, 0])
  })

  it('a free frame has no head, no strip and no dock in edit mode either: its children are its canvas alone', () => {
    document.documentElement.dataset.viewport = 'lg'
    const { container } = render(<BoardFrame frame="free" nested place="conditions" board={free()} catalog={CATALOG} renderWidget={draw} />)
    act(() => setBoardEditApi(editApi(calls(), { frame: 'free', place: 'conditions' })))
    expect([...container.querySelector('.board-frame')!.children].map((k) => k.className.split(' ')[0])).toEqual(['board-canvas'])
    expect(container.querySelector('.cockpit-txstrip, .cockpit-txdock, .board-head, .board-head-seam')).toBeNull()
  })
})

describe('the screen’s own table gets no cap', () => {
  it('a fixed widget has no cap and is never inert in edit mode: what is in it (a section’s own stop) stays live; the panels beside it are edited as usual', () => {
    document.documentElement.dataset.viewport = 'lg'
    const cat = boardCatalog([...SHARED_SPECS, { id: 'table', role: 'fill', frames: ['free'], transmits: 'never', fixed: true }])
    const res = coerceBoard({ v: 1, id: 'sect', name: 'S', frame: 'free', layouts: { lg: { cols: 2, cells: [{ x: 0, y: 0, items: [{ widget: 'table' }] }, { x: 1, y: 0, items: one(F1, F2) }] } } }, cat, { home: 'free' })
    if (!res.ok) throw new Error(res.reason)
    const stop = vi.fn()
    const { container } = render(
      <BoardFrame
        frame="free"
        nested
        place="section-sats"
        board={res.board}
        catalog={cat}
        renderWidget={({ item }) =>
          item.widget === 'table' ? (
            <div data-content="table">
              <button type="button" onClick={stop}>
                ■ Stop tracking
              </button>
            </div>
          ) : (
            <Counted id={item.key} />
          )
        }
      />,
    )
    act(() => setBoardEditApi(editApi(calls(), { frame: 'free', place: 'section-sats' })))
    const table = container.querySelector<HTMLElement>('.board-widget[data-widget="table"]')!
    expect(table.querySelector('.board-edit-cap')).toBeNull()
    expect(table.querySelector('[inert]')).toBeNull()
    fireEvent.click(table.querySelector('button')!)
    expect(stop).toHaveBeenCalledTimes(1)
    expect([...container.querySelectorAll<HTMLElement>('.board-edit-cap')].map((c) => c.dataset.editItem)).toEqual([F1, F2])
    expect(container.querySelector<HTMLElement>(`[data-content="${F1}"]`)!.hasAttribute('inert')).toBe(true)
  })
})

describe('the cap’s keys', () => {
  const setup = (over: Partial<BoardEditApi> = {}) => {
    document.documentElement.dataset.viewport = 'lg'
    const fns = calls()
    const r = render(frame())
    act(() => setBoardEditApi(editApi(fns, over)))
    return { ...r, fns }
  }
  const at = { region: 'canvas', tier: 'lg', canvas: undefined }

  it('Shift with an arrow asks for a width or a height step; Delete and Backspace ask to remove; Ctrl+Z and Ctrl+Shift+Z undo and redo', () => {
    const { container, fns } = setup()
    const c = cap(container, F1)
    fireEvent.keyDown(c, { key: 'ArrowRight', shiftKey: true })
    fireEvent.keyDown(c, { key: 'ArrowLeft', shiftKey: true })
    expect(fns.widen.mock.calls).toEqual([[F1, 1, at], [F1, -1, at]])
    fireEvent.keyDown(c, { key: 'ArrowDown', shiftKey: true })
    fireEvent.keyDown(c, { key: 'ArrowUp', shiftKey: true })
    expect(fns.heighten.mock.calls).toEqual([[F1, 1, at], [F1, -1, at]])
    fireEvent.keyDown(c, { key: 'Delete' })
    fireEvent.keyDown(c, { key: 'Backspace' })
    expect(fns.remove.mock.calls).toEqual([[F1], [F1]])
    fireEvent.keyDown(c, { key: 'z', ctrlKey: true })
    fireEvent.keyDown(c, { key: 'Z', ctrlKey: true, shiftKey: true })
    fireEvent.keyDown(c, { key: 'z', metaKey: true })
    expect([fns.undo.mock.calls.length, fns.redo.mock.calls.length]).toEqual([2, 1])
    // A head widget's steps are asked for in the head.
    fireEvent.keyDown(cap(container, F4), { key: 'ArrowRight', shiftKey: true })
    expect(fns.widen).toHaveBeenLastCalledWith(F4, 1, { region: 'head', tier: 'lg', canvas: undefined })
  })

  it('a step asked for in the head carries the HEAD’S OWN measured width, as the canvas’s carries its own: the engine holds a panel at its minimum there only on the window in hand (#587 at its limit)', () => {
    const width = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(2194)
    try {
      const { container, fns } = setup()
      fireEvent.keyDown(cap(container, F4), { key: 'ArrowRight', shiftKey: true })
      expect(fns.widen).toHaveBeenLastCalledWith(expect.anything(), 1, expect.objectContaining({ region: 'head', tier: 'lg', canvas: expect.objectContaining({ widthPx: 2194 }) }))
      fireEvent.keyDown(cap(container, F1), { key: 'ArrowRight', shiftKey: true })
      expect(fns.widen).toHaveBeenLastCalledWith(expect.anything(), 1, expect.objectContaining({ region: 'canvas', tier: 'lg', canvas: expect.objectContaining({ widthPx: 2194 }) }))
    } finally {
      width.mockRestore()
    }
  })

  it('a plain arrow moves the keyboard to the widget that way, by position, and asks for no edit', () => {
    const { container, fns } = setup()
    cap(container, 'callRoster').focus()
    expect(fns.select).toHaveBeenLastCalledWith('callRoster')
    fireEvent.keyDown(cap(container, 'callRoster'), { key: 'ArrowRight' })
    expect(document.activeElement).toBe(cap(container, S1))
    fireEvent.keyDown(cap(container, S1), { key: 'ArrowDown' })
    expect(document.activeElement).toBe(cap(container, F1))
    fireEvent.keyDown(cap(container, F1), { key: 'ArrowRight' })
    expect(document.activeElement).toBe(cap(container, F2))
    fireEvent.keyDown(cap(container, F2), { key: 'ArrowDown' })
    expect(document.activeElement).toBe(cap(container, F3))
    fireEvent.keyDown(cap(container, F3), { key: 'ArrowLeft' })
    expect(document.activeElement).toBe(cap(container, S1))
    // No neighbour that way: the keyboard stays.
    fireEvent.keyDown(cap(container, 'callRoster'), { key: 'ArrowLeft' })
    expect(document.activeElement).toBe(cap(container, S1))
    expect([fns.widen, fns.heighten, fns.remove, fns.undo, fns.redo].some((f) => f.mock.calls.length > 0)).toBe(false)
  })

  it('binds nothing that operates the radio: Space, Esc, the F-keys, PgUp, PgDn, Ctrl+Y, a modified Enter and the letters are not prevented and ask for nothing', () => {
    const { container, fns } = setup()
    const c = cap(container, F1)
    const keys: Array<Partial<KeyboardEventInit>> = [
      { key: ' ' }, { key: 'Escape' }, { key: 'Enter', ctrlKey: true }, { key: 'Enter', shiftKey: true }, { key: 'PageUp' }, { key: 'PageDown' }, { key: 'Tab' },
      ...Array.from({ length: 12 }, (_, i) => ({ key: `F${i + 1}` })),
      { key: 'y', ctrlKey: true }, { key: 'd', ctrlKey: true }, { key: 'o', ctrlKey: true }, { key: 'w', altKey: true }, { key: '1', ctrlKey: true }, { key: 'z' }, { key: 'a' },
      { key: 'ArrowLeft', altKey: true }, { key: 'ArrowUp', ctrlKey: true }, { key: 'Delete', ctrlKey: true },
    ]
    for (const k of keys) expect(fireEvent.keyDown(c, k), `the cap prevented ${JSON.stringify(k)}`).toBe(true)
    for (const [name, f] of Object.entries(fns)) if (name !== 'arranging') expect(f.mock.calls, `${name} was asked for`).toEqual([])
  })

  it('stops no key: every key pressed on a cap still reaches the window’s own handlers, Esc first of all', () => {
    const { container } = setup()
    const seen: string[] = []
    const onKey = (e: KeyboardEvent) => seen.push(e.key)
    window.addEventListener('keydown', onKey)
    try {
      const pressed = ['Escape', ' ', 'ArrowLeft', 'Delete', 'Backspace', 'F1', 'Enter']
      for (const key of pressed) fireEvent.keyDown(cap(container, F1), { key })
      fireEvent.keyDown(cap(container, F1), { key: 'z', ctrlKey: true })
      fireEvent.keyDown(cap(container, F1), { key: 'ArrowRight', shiftKey: true })
      expect(seen).toEqual([...pressed, 'z', 'ArrowRight'])
    } finally {
      window.removeEventListener('keydown', onKey)
    }
  })

  it('what is part of the screen has no ✕, and Delete does nothing on it; every other widget has a ✕ that asks to remove it', () => {
    const { container, fns } = setup()
    // (Its ⋯ is there, with no Remove in it: the ✕ is the button that is not.)
    expect(cap(container, 'line').querySelector('.be-x')).toBeNull()
    expect(cap(container, 'line').querySelector('.be-more')).not.toBeNull()
    fireEvent.keyDown(cap(container, 'line'), { key: 'Delete' })
    fireEvent.keyDown(cap(container, 'line'), { key: 'Backspace' })
    expect(fns.remove).not.toHaveBeenCalled()
    const x = cap(container, F2).querySelector<HTMLButtonElement>('button.be-x')!
    expect(x.getAttribute('aria-label')).toBe(`Remove <${F2}>`)
    fireEvent.click(x)
    expect(fns.remove.mock.calls).toEqual([[F2]])
    // A key pressed on the ✕ is the button's, not the cap's.
    fireEvent.keyDown(x, { key: 'Delete' })
    expect(fns.remove).toHaveBeenCalledTimes(1)
  })

  it('paused (a transmission began): no cap offers a ✕, and says so', () => {
    const { container } = setup({ paused: true })
    expect(container.querySelector('.board-edit-cap button')).toBeNull()
    expect(cap(container, F1).hasAttribute('data-paused')).toBe(true)
  })
})

describe('the keyboard’s pick-up', () => {
  const setup = (takes: (target: MoveTarget) => boolean = () => true, over: Partial<BoardEditApi> = {}) => {
    document.documentElement.dataset.viewport = 'lg'
    const move = vi.fn((_s: unknown, target: MoveTarget, _at: unknown, _dry?: boolean) => takes(target))
    const announce = vi.fn()
    const r = render(frame())
    act(() => setBoardEditApi(editApi(calls(), { move, announce, ...over })))
    const applied = () => move.mock.calls.filter((c) => c[3] !== true).map((c) => [c[0], c[1]])
    return { ...r, move, announce, applied }
  }

  it('the places are around every other panel of the region, in reading order, and the canvas’s four edges; none around the panel itself', () => {
    const cells = resolveLayout(board().layouts, { tier: 'lg', width: null, fontPx: 13 }, sizingOf(CATALOG)).cells
    const places = placesFor(cells, F3, 'canvas')
    expect(places.filter((p) => 'anchor' in p && p.anchor === F3)).toEqual([])
    expect(places.length).toBe(4 * 6 + 4)
    expect(places.slice(0, 6)).toEqual([{ to: 'stack', anchor: 'callRoster', where: 'before' }, { to: 'stack', anchor: 'callRoster', where: 'after' }, { to: 'swap', anchor: 'callRoster' }, { to: 'tab', anchor: 'callRoster' }, { to: 'split', anchor: 'callRoster', side: 'left' }, { to: 'split', anchor: 'callRoster', side: 'right' }])
    expect(places.slice(-4).map((p) => p.to)).toEqual(['edge', 'edge', 'edge', 'edge'])
    expect(placesFor(cells, F3, 'head').some((p) => p.to === 'edge')).toBe(false)
    expect(placeWords({ to: 'stack', anchor: 'x', where: 'before' }, () => 'Roster')).toBe('Above Roster')
    expect(placeWords({ to: 'split', anchor: 'x', side: 'right' }, () => 'Roster')).toBe('Right of Roster')
    expect(placeWords({ to: 'edge', side: 'top' }, () => '')).toBe('A row of its own across the top')
  })

  it('Enter picks the panel up among the places the engine would take, the arrows step through them (each said), Enter drops it there: the board is asked to change once', () => {
    // The engine takes tabs and edges only, here.
    const { container, announce, applied, move } = setup((t) => t.to === 'tab' || t.to === 'edge')
    const c = cap(container, F3)
    expect(fireEvent.keyDown(c, { key: 'Enter' }), 'Enter was not taken').toBe(false)
    expect(c.hasAttribute('data-picked')).toBe(true)
    expect(move.mock.calls.every((x) => x[3] === true), 'the board was asked to change on the pick-up').toBe(true)
    expect(announce).toHaveBeenLastCalledWith(`Picked up <${F3}>. In a tab with <callRoster>. Arrows choose among 8 places, Enter drops, Esc puts it back.`)
    fireEvent.keyDown(c, { key: 'ArrowRight' })
    expect(announce).toHaveBeenLastCalledWith(`In a tab with <${S1}>, 2 of 8`)
    fireEvent.keyDown(c, { key: 'ArrowLeft' })
    fireEvent.keyDown(c, { key: 'ArrowUp' })
    expect(announce).toHaveBeenLastCalledWith('A row of its own across the foot, 8 of 8')
    expect(applied()).toEqual([])
    expect(fireEvent.keyDown(c, { key: 'Enter' })).toBe(false)
    expect(applied()).toEqual([[{ kind: 'panel', key: F3 }, { to: 'edge', side: 'bottom' }]])
    expect(c.hasAttribute('data-picked')).toBe(false)
    // While it was picked up the arrows did not move the keyboard to another panel.
    expect(document.activeElement === cap(container, F2)).toBe(false)
  })

  it('Esc puts the panel back and is not swallowed: not prevented, it reaches the window, and nothing is asked of the board', () => {
    const { container, announce, applied } = setup()
    const c = cap(container, F3)
    fireEvent.keyDown(c, { key: 'Enter' })
    fireEvent.keyDown(c, { key: 'ArrowRight' })
    const seen: boolean[] = []
    const onKey = (e: KeyboardEvent) => seen.push(e.defaultPrevented)
    window.addEventListener('keydown', onKey)
    try {
      expect(fireEvent.keyDown(c, { key: 'Escape' }), 'Esc was prevented').toBe(true)
    } finally {
      window.removeEventListener('keydown', onKey)
    }
    expect(seen).toEqual([false])
    expect(c.hasAttribute('data-picked')).toBe(false)
    expect(announce).toHaveBeenLastCalledWith(`<${F3}> is back where it was`)
    expect(applied()).toEqual([])
    // The arrows are the selection's again.
    c.focus()
    fireEvent.keyDown(c, { key: 'ArrowUp' })
    expect(document.activeElement).toBe(cap(container, F2))
  })

  it('a panel with no other place says so; paused, Enter picks nothing up; the keyboard leaving the panel puts it back', () => {
    const none = setup(() => false)
    fireEvent.keyDown(cap(none.container, F3), { key: 'Enter' })
    expect(cap(none.container, F3).hasAttribute('data-picked')).toBe(false)
    expect(none.announce).toHaveBeenLastCalledWith(`There is no other place for <${F3}>`)
    cleanup()
    const paused = setup(() => true, { paused: true })
    fireEvent.keyDown(cap(paused.container, F3), { key: 'Enter' })
    expect([cap(paused.container, F3).hasAttribute('data-picked'), paused.move.mock.calls.length]).toEqual([false, 0])
    cleanup()
    const left = setup()
    const c = cap(left.container, F3)
    c.focus()
    fireEvent.keyDown(c, { key: 'Enter' })
    expect(c.hasAttribute('data-picked')).toBe(true)
    fireEvent.blur(c)
    expect(c.hasAttribute('data-picked')).toBe(false)
    expect(left.applied()).toEqual([])
  })
})

describe('a press on a cap’s own button never carries the panel', () => {
  it('⋯, ✕ and ⚙ pressed and moved far past the threshold carry nothing; the cap line’s own empty space does', () => {
    document.documentElement.dataset.viewport = 'lg'
    const move = vi.fn((_s: unknown, _t: MoveTarget, _at: unknown, _dry?: boolean) => true)
    // A panel with options, so its cap has a ⚙ as well as ⋯ and ✕.
    const size = { key: 'textScale', kind: 'scale' as const, default: 1, min: 0.8, max: 1.6, step: 0.1, portable: true, label: 'Text size', value: 1.2 }
    const optionsOf = (key: string) => (key === F2 ? [size] : [])
    const { container } = render(frame())
    act(() => setBoardEditApi(editApi(calls(), { move, optionsOf })))
    const main = container.querySelector<HTMLElement>('.board-frame')!
    const drags = () => main.hasAttribute('data-board-dragging')
    const pointer = (type: string, x: number, y: number) => act(() => void window.dispatchEvent(Object.assign(new Event(type), { clientX: x, clientY: y, pointerId: 1, buttons: type === 'pointerup' ? 0 : 1 })))
    const c = cap(container, F2)
    const buttons = [...c.querySelectorAll<HTMLElement>('.board-edit-tag button')]
    expect(buttons.length, 'the case is vacuous: the cap has no buttons').toBeGreaterThanOrEqual(2)
    expect(c.querySelector('.be-gear'), 'the case is vacuous: no ⚙').not.toBeNull()
    for (const b of buttons) {
      fireEvent.pointerDown(b, { button: 0, clientX: 100, clientY: 100 })
      pointer('pointermove', 160, 140)
      expect(drags(), `a press on ${b.className} carried the panel`).toBe(false)
      pointer('pointerup', 160, 140)
      // (A menu the press opened is shut again: Esc, as a person would.)
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    }
    expect(move.mock.calls.filter((call) => call[3] !== true), 'a press on a cap’s button moved the panel').toEqual([])
    // The control: the same press and move on the cap line's own empty space does carry the panel.
    fireEvent.pointerDown(c.querySelector('.be-name')!, { button: 0, clientX: 100, clientY: 100 })
    pointer('pointermove', 160, 140)
    expect(drags(), 'the case is vacuous: the cap line itself does not carry either').toBe(true)
    pointer('pointerup', 160, 140)
  })
})

describe('what a pause takes away, and what the editor never takes', () => {
  /** jsdom lays nothing out: every box is given a size, so the canvas has cells to stand bars between. */
  const sized = () => {
    const was = HTMLElement.prototype.getBoundingClientRect
    HTMLElement.prototype.getBoundingClientRect = function () {
      return { x: 0, y: 0, left: 0, top: 0, right: 100, bottom: 100, width: 100, height: 100, toJSON: () => ({}) }
    }
    return () => void (HTMLElement.prototype.getBoundingClientRect = was)
  }

  it('the selected panel’s handles are drawn while a board is edited, and not while editing is paused (on the air) or over', () => {
    const restore = sized()
    try {
      document.documentElement.dataset.viewport = 'lg'
      const { container } = render(frame())
      const handles = () => container.querySelectorAll('.board-canvas > .board-edit-handle').length
      // A feed with a panel on each side of it and one under it: every edge can move.
      const size = { units: 8, of: 24, strip: false, left: true, right: true, top: true, bottom: true, twelfths: 6 }
      const editing = (over: Partial<BoardEditApi> = {}) => editApi(calls(), { selected: F1, sizeOf: () => size, ...over })
      expect(handles()).toBe(0)
      act(() => setBoardEditApi(editApi(calls(), { sizeOf: () => size })))
      expect(handles(), 'a handle is drawn with no panel selected').toBe(0)
      act(() => setBoardEditApi(editing()))
      expect(handles(), 'the case is vacuous: no handle is drawn for the selected panel').toBeGreaterThanOrEqual(4)
      expect([...container.querySelectorAll<HTMLElement>('.board-edit-handle')].every((h) => h.dataset.handleOf === F1)).toBe(true)
      act(() => setBoardEditApi(editing({ paused: true })))
      expect(handles(), 'a handle is drawn while editing is paused').toBe(0)
      act(() => setBoardEditApi(editing()))
      expect(handles()).toBeGreaterThanOrEqual(4)
      act(() => setBoardEditApi(null))
      expect(handles()).toBe(0)
      expect(container.querySelector('.cockpit-txstrip .board-edit-handle, .cockpit-txdock .board-edit-handle')).toBeNull()
    } finally {
      restore()
    }
  })

  it('a pick-up does not outlive a pause: the panel is put back, its ghost is gone, and Enter then drops nothing', () => {
    document.documentElement.dataset.viewport = 'lg'
    const move = vi.fn(() => true)
    const { container } = render(frame())
    act(() => setBoardEditApi(editApi(calls(), { move })))
    const c = cap(container, F3)
    fireEvent.keyDown(c, { key: 'Enter' })
    expect([c.hasAttribute('data-picked'), container.querySelector('.board-edit-ghost') != null]).toEqual([true, true])
    act(() => setBoardEditApi(editApi(calls(), { move, paused: true })))
    expect([c.hasAttribute('data-picked'), container.querySelector('.board-edit-ghost')]).toEqual([false, null])
    fireEvent.keyDown(c, { key: 'Enter' })
    fireEvent.keyDown(c, { key: 'ArrowRight' })
    expect(move.mock.calls.filter((x: unknown[]) => x[3] !== true)).toEqual([])
  })

  it('Enter belongs to whatever has the keyboard: with a panel selected, Enter on a key of the dock, on Stop TX and on the page is not prevented, reaches the control first and asks the editor for nothing', () => {
    document.documentElement.dataset.viewport = 'lg'
    const fns = calls()
    const move = vi.fn(() => true)
    const { container, getByTestId } = render(frame())
    act(() => setBoardEditApi(editApi(fns, { move, selected: F3 })))
    expect(cap(container, F3).hasAttribute('data-selected')).toBe(true)
    for (const target of [getByTestId('dock').querySelector('button')!, getByTestId('strip').querySelectorAll('button')[1], document.body]) {
      const order: string[] = []
      const own = () => order.push('control')
      const win = (e: Event) => order.push(`window:${e.defaultPrevented}`)
      target.addEventListener('keydown', own)
      window.addEventListener('keydown', win)
      try {
        expect(fireEvent.keyDown(target, { key: 'Enter' }), 'Enter was prevented away from the control').toBe(true)
      } finally {
        target.removeEventListener('keydown', own)
        window.removeEventListener('keydown', win)
      }
      // The control hears it before the window does (nothing took it on the way down), and nobody prevented it.
      expect(order).toEqual(['control', 'window:false'])
    }
    expect(move).not.toHaveBeenCalled()
    for (const [name, f] of Object.entries(fns)) if (name !== 'arranging') expect(f.mock.calls, `${name} was asked for`).toEqual([])
    expect(container.querySelector('[data-picked]')).toBeNull()
  })
})

describe('the palette stands beside the board, never over it', () => {
  const entries = [{ id: 'a', name: 'Alpha', describe: 'The first one', group: 'radio', groupLabel: 'Radio and scope', role: 'fill' as const, on: false, minWidthEm: 24 }]
  const palette = (open: boolean) => ({ open, entries, close: () => {}, add: () => {}, find: () => {} })
  const cat = boardCatalog([...SHARED_SPECS, { id: 'table', role: 'fill', frames: ['free'], transmits: 'never', fixed: true }])
  const drawn = (cells: unknown[]) => {
    document.documentElement.dataset.viewport = 'lg'
    const res = coerceBoard({ v: 1, id: 'sect', name: 'S', frame: 'free', layouts: { lg: { cols: 2, cells } } }, cat, { home: 'free' })
    if (!res.ok) throw new Error(res.reason)
    return render(<BoardFrame frame="free" nested place="section-sats" board={res.board} catalog={cat} renderWidget={({ item }) => <Counted id={item.key} />} />)
  }
  const cols = (c: HTMLElement) => c.querySelector<HTMLElement>('.board-canvas')!.style.getPropertyValue('--board-cols')
  const width = (c: HTMLElement) => c.querySelector<HTMLElement>('.board-canvas')!.style.getPropertyValue('--board-palette-width')
  const room = (c: HTMLElement) => c.querySelector<HTMLElement>('.board-canvas')!.style.getPropertyValue('--board-room')

  it('the board keeps its columns and gives the open palette a column of its own at the right, as wide as the palette; shut, the board has its room back', () => {
    const { container } = drawn([{ x: 0, y: 0, items: [{ widget: 'table' }] }, { x: 1, y: 0, items: one(F1, F2) }])
    act(() => setBoardEditApi(editApi(calls(), { frame: 'free', place: 'section-sats', palette: palette(false) })))
    const shut = cols(container)
    expect(shut.trim().split(/\s+(?=minmax)/).length, 'control: two column tracks').toBe(2)
    expect(width(container)).toBe('')
    act(() => setBoardEditApi(editApi(calls(), { frame: 'free', place: 'section-sats', palette: palette(true) })))
    expect(container.querySelector('.board-palette')).not.toBeNull()
    // The same two tracks, then the palette's: the same width the palette is told to be, and never more than half.
    expect(cols(container)).toBe(`${shut} ${PALETTE_BESIDE}`)
    expect(width(container)).toBe(PALETTE_BESIDE)
    expect(PALETTE_BESIDE).toMatch(/^min\(.+, 50%\)$/)
    // No cell is placed in that track: each still names its own column by number.
    expect([...container.querySelectorAll<HTMLElement>('.board-cell')].map((c) => c.style.getPropertyValue('--board-cell-col'))).toEqual(['1 / span 1', '2 / span 1'])
    // The guide's 24 units are the board's own width, which the columns no longer are: it is not drawn meanwhile.
    expect(container.querySelector('.board-edit-guide')).toBeNull()
    act(() => setBoardEditApi(editApi(calls(), { frame: 'free', place: 'section-sats', palette: palette(false) })))
    expect([cols(container), width(container)]).toEqual([shut, ''])
    expect(container.querySelector('.board-edit-guide')).not.toBeNull()
  })

  // #717: a drawer laid over the board's right edge hid the ✕ of the panel there, so it stands beside every board.
  it('a board with no table of its screen’s own gives the drawer its column too: it never lies over a panel', () => {
    const { container } = drawn([{ x: 0, y: 0, items: one(F1) }, { x: 1, y: 0, items: one(F2) }])
    act(() => setBoardEditApi(editApi(calls(), { frame: 'free', place: 'section-sats', palette: palette(false) })))
    const shut = cols(container)
    act(() => setBoardEditApi(editApi(calls(), { frame: 'free', place: 'section-sats', palette: palette(true) })))
    expect(container.querySelector('.board-palette')).not.toBeNull()
    expect([cols(container), width(container)]).toEqual([`${shut} ${PALETTE_BESIDE}`, PALETTE_BESIDE])
    // The columns' floors share the room the palette leaves, not the whole canvas: a narrow canvas never overflows.
    expect(room(container)).toBe(`calc(100% - ${PALETTE_BESIDE} - var(--board-gap, 0px))`)
    expect(shut).toContain('var(--board-room, 100%)')
    expect(container.querySelector('.board-edit-guide')).toBeNull()
    act(() => setBoardEditApi(editApi(calls(), { frame: 'free', place: 'section-sats', palette: palette(false) })))
    expect([cols(container), width(container), room(container)]).toEqual([shut, '', ''])
  })
})

describe('the palette and a panel’s options', () => {
  const entries = [
    { id: 'a', name: 'Alpha', describe: 'The first one', group: 'radio', groupLabel: 'Radio and scope', role: 'fill' as const, on: false, minWidthEm: 24 },
    { id: 'b', name: 'Bravo', describe: 'On it already', group: 'radio', groupLabel: 'Radio and scope', role: 'content' as const, on: true, minWidthEm: 16 },
    { id: 'c', name: 'Charlie', describe: 'Weather numbers', group: 'conditions', groupLabel: 'Conditions', role: 'content' as const, on: false, minWidthEm: 16 },
  ]
  const open = (over: Partial<BoardEditApi['palette']> = {}) => {
    document.documentElement.dataset.viewport = 'lg'
    const fns = { close: vi.fn(), add: vi.fn(), find: vi.fn() }
    const r = render(frame())
    act(() => setBoardEditApi(editApi(calls(), { palette: { open: true, entries, ...fns, ...over } })))
    return { ...r, fns }
  }

  it('is drawn inside the canvas and nowhere else, only while it is open; the strip and the dock are untouched', () => {
    document.documentElement.dataset.viewport = 'lg'
    const { container, getByTestId } = render(frame())
    const [stripHtml, dockHtml] = [getByTestId('strip').outerHTML, getByTestId('dock').outerHTML]
    act(() => setBoardEditApi(editApi(calls())))
    expect(container.querySelector('.board-palette')).toBeNull()
    act(() => setBoardEditApi(editApi(calls(), { palette: { open: true, entries, close: () => {}, add: () => {}, find: () => {} } })))
    const drawer = container.querySelector('.board-palette')!
    expect(drawer.parentElement!.classList.contains('board-canvas')).toBe(true)
    expect(container.querySelectorAll('.board-palette').length).toBe(1)
    expect([getByTestId('strip').outerHTML, getByTestId('dock').outerHTML]).toEqual([stripHtml, dockHtml])
    expect([...container.querySelector('.board-frame')!.children].some((k) => k.classList.contains('board-palette'))).toBe(false)
  })

  it('lists what it is given, in its groups; a row adds its widget, on a click and on Enter as any button; a widget on the board says so and its row finds it', () => {
    const { container, fns } = open()
    const groups = [...container.querySelectorAll('.board-palette [role="group"]')].map((g) => [g.getAttribute('aria-label'), [...g.querySelectorAll('[role="option"]')].map((o) => (o as HTMLElement).dataset.widget)])
    expect(groups).toEqual([['Radio and scope', ['a', 'b']], ['Conditions', ['c']]])
    const row = (id: string) => container.querySelector<HTMLButtonElement>(`.board-palette [data-widget="${id}"]`)!
    expect(row('a').tagName).toBe('BUTTON')
    expect(row('a').getAttribute('aria-label')).toBe('Add Alpha, feed. The first one')
    expect(row('b').getAttribute('aria-label')).toBe('Bravo, strip, on this board. On it already')
    fireEvent.click(row('a'))
    expect(fns.add.mock.calls).toEqual([['a']])
    fireEvent.click(row('b'))
    expect(fns.find.mock.calls).toEqual([['b']])
    expect(fns.add).toHaveBeenCalledTimes(1)
  })

  it('the list is one stop after the search box: down from the box enters it, the arrows walk its rows, up from the first goes back, Home and End jump; no key is stopped', () => {
    const { container } = open()
    const search = container.querySelector<HTMLInputElement>('.board-palette input[type="search"]')!
    const rows = [...container.querySelectorAll<HTMLElement>('.board-palette [role="option"]')]
    expect(rows.map((r) => r.tabIndex)).toEqual([0, -1, -1])
    const seen: string[] = []
    const onKey = (e: KeyboardEvent) => seen.push(e.key)
    window.addEventListener('keydown', onKey)
    try {
      search.focus()
      fireEvent.keyDown(search, { key: 'ArrowDown' })
      expect(document.activeElement).toBe(rows[0])
      fireEvent.keyDown(rows[0], { key: 'ArrowDown' })
      fireEvent.keyDown(rows[1], { key: 'ArrowDown' })
      fireEvent.keyDown(rows[2], { key: 'ArrowDown' })
      expect(document.activeElement).toBe(rows[2])
      fireEvent.keyDown(rows[2], { key: 'Home' })
      expect(document.activeElement).toBe(rows[0])
      fireEvent.keyDown(rows[0], { key: 'End' })
      expect(document.activeElement).toBe(rows[2])
      fireEvent.keyDown(rows[2], { key: 'ArrowUp' })
      fireEvent.keyDown(rows[1], { key: 'ArrowUp' })
      fireEvent.keyDown(rows[0], { key: 'ArrowUp' })
      expect(document.activeElement).toBe(search)
      // In the search box Home, End and a modified arrow are the caret's: not prevented.
      expect(fireEvent.keyDown(search, { key: 'Home' })).toBe(true)
      expect(fireEvent.keyDown(search, { key: 'ArrowDown', shiftKey: true })).toBe(true)
      expect(document.activeElement).toBe(search)
      expect(seen.length, 'a key pressed in the palette did not reach the window').toBe(11)
    } finally {
      window.removeEventListener('keydown', onKey)
    }
  })

  it('a row says the least width its panel is useful at, in the guide’s units, where the canvas is measured', () => {
    // jsdom measures nothing: no unit, so no claim.
    const { container } = open()
    expect(container.querySelector('.be-palette-min')).toBeNull()
    cleanup()
    // One unit of a 1248 px canvas at 13 px is 4 em: 24 em is 6 units, 16 em is 4.
    const fns = { close: () => {}, add: () => {}, find: () => {} }
    const r = render(<BoardPalette palette={{ open: true, entries, ...fns }} unitEm={4} />)
    const row = (id: string) => r.container.querySelector<HTMLElement>(`[data-widget="${id}"]`)!
    expect(row('a').querySelector('.be-palette-min')!.textContent).toContain('at least 6 of 24 wide')
    expect(row('a').getAttribute('aria-label')).toBe('Add Alpha, feed. The first one at least 6 of 24 wide')
    expect(row('c').querySelector('.be-palette-min')!.textContent).toContain('at least 4 of 24 wide')
  })

  it('a panel the owner asks to reveal gets the keyboard on its cap, each time it is asked', () => {
    document.documentElement.dataset.viewport = 'lg'
    const { container } = render(frame())
    act(() => setBoardEditApi(editApi(calls())))
    expect(document.activeElement).not.toBe(cap(container, F3))
    act(() => setBoardEditApi(editApi(calls(), { reveal: { key: F3, n: 1 } })))
    expect(document.activeElement).toBe(cap(container, F3))
    cap(container, F1).focus()
    // The same request again is not a new one; a new count is.
    act(() => setBoardEditApi(editApi(calls(), { reveal: { key: F3, n: 1 } })))
    expect(document.activeElement).toBe(cap(container, F1))
    act(() => setBoardEditApi(editApi(calls(), { reveal: { key: F3, n: 2 } })))
    expect(document.activeElement).toBe(cap(container, F3))
  })

  it('a panel revealed in a tab that is not shown has its tab shown, and then the keyboard', async () => {
    document.documentElement.dataset.viewport = 'lg'
    const res = coerceBoard({ v: 1, id: 'tabbed', name: 'T', frame: 'ft', layouts: { lg: { cols: 1, cells: [{ x: 0, y: 0, tabs: true, items: one(F1, F2, F3) }] } } }, CATALOG, { home: 'ft' })
    if (!res.ok) throw new Error(res.reason)
    const { container } = render(<BoardFrame frame="ft" strip={strip} dock={dock} board={res.board} catalog={CATALOG} renderWidget={({ item }) => <Counted id={item.key} />} />)
    act(() => setBoardEditApi(editApi(calls())))
    const shown = () => [...container.querySelectorAll<HTMLElement>('.board-widget')].filter((w) => !w.hidden).map((w) => w.dataset.item)
    expect(shown()).toEqual([F1])
    act(() => setBoardEditApi(editApi(calls(), { reveal: { key: F3, n: 1 } })))
    expect(shown()).toEqual([F3])
    await act(async () => void (await new Promise((r) => setTimeout(r, 5))))
    expect(document.activeElement).toBe(cap(container, F3))
  })

  it('the search box narrows the list by name or by line, and says when nothing matches', () => {
    const { container } = open()
    const shown = () => [...container.querySelectorAll<HTMLElement>('.board-palette [role="option"]')].map((o) => o.dataset.widget)
    const search = container.querySelector<HTMLInputElement>('.board-palette input[type="search"]')!
    fireEvent.change(search, { target: { value: 'weather' } })
    expect(shown()).toEqual(['c'])
    fireEvent.change(search, { target: { value: 'BRAV' } })
    expect(shown()).toEqual(['b'])
    fireEvent.change(search, { target: { value: 'zzz' } })
    expect(shown()).toEqual([])
    expect(container.querySelector('.board-palette')!.textContent).toContain('No panel matches')
  })

  it('Esc in the drawer closes it and is not swallowed: it is not prevented and still reaches the window; Space and Enter in the search box are the box’s own', () => {
    const { container, fns } = open()
    const search = container.querySelector<HTMLInputElement>('.board-palette input[type="search"]')!
    const seen: string[] = []
    const onKey = (e: KeyboardEvent) => seen.push(`${e.key}:${e.defaultPrevented}`)
    window.addEventListener('keydown', onKey)
    try {
      expect(fireEvent.keyDown(search, { key: ' ' })).toBe(true)
      expect(fns.close).not.toHaveBeenCalled()
      expect(fireEvent.keyDown(search, { key: 'Escape' })).toBe(true)
      expect(fns.close).toHaveBeenCalledTimes(1)
      expect(seen).toEqual([' :false', 'Escape:false'])
    } finally {
      window.removeEventListener('keydown', onKey)
    }
  })

  it('a panel has a ⚙ only where its widget declares options, and none while paused; its menu’s entries are generated from the declaration', () => {
    document.documentElement.dataset.viewport = 'lg'
    const setOption = vi.fn()
    const size = { key: 'textScale', kind: 'scale' as const, default: 1, min: 0.8, max: 1.6, step: 0.1, portable: true, label: 'Text size', value: 1.2 }
    const { container } = render(frame())
    const api = (over: Partial<BoardEditApi> = {}) => editApi(calls(), { optionsOf: (key) => (key === F2 ? [size] : []), setOption, ...over })
    act(() => setBoardEditApi(api()))
    expect(cap(container, F2).querySelector('.be-gear')!.getAttribute('aria-label')).toBe(`Options for <${F2}>`)
    expect(cap(container, F1).querySelector('.be-gear')).toBeNull()
    act(() => setBoardEditApi(api({ paused: true })))
    expect(container.querySelector('.be-gear')).toBeNull()
    // The entries, as the menu would list them.
    const set = vi.fn()
    const items = optionItems([size, { key: 'compact', kind: 'bool', default: false, portable: true, label: 'Compact', value: true }, { key: 'sort', kind: 'choice', default: 'time', choices: ['time', 'snr'], portable: true, label: 'Sort', value: 'snr' }], set)
    expect(items.map((i) => [i.label, 'icon' in i ? i.icon : undefined, i.disabled === true])).toEqual([
      ['Text size: larger', undefined, false],
      ['Text size: smaller', undefined, false],
      ['Text size: default', undefined, false],
      ['Compact', '✓', false],
      ['Sort: time', undefined, false],
      ['Sort: snr', '✓', false],
    ])
    for (const i of items) if ('onSelect' in i) i.onSelect?.()
    expect(set.mock.calls).toEqual([['textScale', 1.3], ['textScale', 1.1], ['textScale', null], ['compact', false], ['sort', 'time'], ['sort', 'snr']])
    // At an end of its range a step is off, and says so to the keyboard too.
    const top = optionItems([{ ...size, value: 1.6 }], set)
    expect([top[0].disabled, top[1].disabled]).toEqual([true, false])
  })
})

describe('neighbourOf', () => {
  it('walks a stack before it leaves the cell, and lands on the last widget of a stack entered from below', () => {
    const cells = resolveLayout(board().layouts, { tier: 'lg', width: null, fontPx: 13 }, sizingOf(CATALOG)).cells
    expect(neighbourOf(cells, F1, 'up')).toBe(S1)
    expect(neighbourOf(cells, S1, 'down')).toBe(F1)
    expect(neighbourOf(cells, F3, 'up')).toBe(F2)
    expect(neighbourOf(cells, F2, 'left')).toBe(S1)
    expect(neighbourOf(cells, 'callRoster', 'right')).toBe(S1)
    expect(neighbourOf(cells, 'callRoster', 'up')).toBeNull()
    expect(neighbourOf(cells, 'nope', 'up')).toBeNull()
  })
})

describe('a cap’s ⋯: every pointer gesture has a menu twin', () => {
  const setup = (over: Partial<BoardEditApi> = {}) => {
    document.documentElement.dataset.viewport = 'lg'
    const fns = calls()
    const move = vi.fn((_s: unknown, _t: MoveTarget, _at: unknown, _dry?: boolean) => true)
    const announce = vi.fn()
    const r = render(frame())
    act(() => setBoardEditApi(editApi(fns, { move, announce, sizeOf: () => ({ units: 8, of: 24, strip: false, left: true, right: true, top: false, bottom: true, twelfths: 6 }), ...over })))
    const open = (key: string) => fireEvent.pointerDown(cap(r.container, key).querySelector('.be-more')!, { button: 0, pointerType: 'mouse' })
    return { ...r, fns, move, announce, open }
  }
  const names = () => screen.getAllByRole('menuitem').map((i) => i.textContent ?? '')

  it('lists Move…, Swap with, Size… and Remove; what is part of the screen has no Remove; paused, there is no ⋯', () => {
    const { container, open, fns } = setup()
    expect(cap(container, F2).querySelector('.be-more')!.getAttribute('aria-label')).toBe(`More for <${F2}>`)
    open(F2)
    expect(names()).toEqual(['Move…Enter', 'Swap with▸', 'Size…', 'RemoveDel'])
    act(() => void fireEvent.click(screen.getByRole('menuitem', { name: /^Remove/ })))
    expect(fns.remove.mock.calls).toEqual([[F2]])
    open('line')
    expect(names().some((n) => n.startsWith('Remove')), 'the radio line can be removed from its menu').toBe(false)
    cleanup()
    const paused = setup({ paused: true })
    expect(paused.container.querySelector('.be-more')).toBeNull()
  })

  it('Move… is the keyboard’s pick-up: the cap takes the keyboard and the first place is said and shown', () => {
    vi.useFakeTimers()
    try {
      const { container, open, announce } = setup()
      open(F2)
      act(() => void fireEvent.click(screen.getByRole('menuitem', { name: /^Move/ })))
      act(() => void vi.runAllTimers())
      expect(cap(container, F2).hasAttribute('data-picked')).toBe(true)
      expect(document.activeElement).toBe(cap(container, F2))
      expect(announce).toHaveBeenCalled()
      // The pick-up's places include the swap, said in words.
      fireEvent.keyDown(cap(container, F2), { key: 'ArrowRight' })
      fireEvent.keyDown(cap(container, F2), { key: 'ArrowRight' })
      expect(String(announce.mock.calls[announce.mock.calls.length - 1][0])).toContain('Swap with <callRoster>')
    } finally {
      vi.useRealTimers()
    }
  })

  it('Size… opens the dialog with numbers for that panel; Swap with lists the other panels of the region by name, never the panel itself', () => {
    const { open, move } = setup()
    open(F2)
    act(() => void fireEvent.click(screen.getByRole('menuitem', { name: /^Size/ })))
    expect(screen.getByRole('dialog').textContent).toContain(`Size of <${F2}>`)
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' })
    open(F2)
    const sub = screen.getByRole('menuitem', { name: /^Swap with/ })
    act(() => void fireEvent.keyDown(sub, { key: 'ArrowRight' }))
    const others = screen.getAllByRole('menuitem').map((i) => i.textContent ?? '').filter((n) => n.startsWith('<'))
    expect(others.sort()).toEqual(['callRoster', S1, F1, F3].map((k) => `<${k}>`).sort())
    act(() => void fireEvent.click(screen.getByRole('menuitem', { name: `<${F3}>` })))
    expect(move.mock.calls.filter((c) => c[3] !== true).map((c) => [c[0], c[1]])).toEqual([[{ kind: 'panel', key: F2 }, { to: 'swap', anchor: F3 }]])
  })
})
