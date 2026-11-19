// @vitest-environment jsdom
import { useEffect } from 'react'
import { describe, it, expect, afterEach, vi } from 'vitest'
import { act, cleanup, render, screen, within } from '@testing-library/react'
import { BoardCanvas, BoardPane, type BoardItemContext } from './BoardCanvas'
import { BoardFrame } from './BoardFrame'
import { MAX_ITEMS } from './boardGrid'
import { coerceBoard, type Board } from './boardSchema'
import { FRAMES, OPERATING_FRAME_IDS, type OperatingFrameId } from './frames'
import { CATALOG, FILL_IDS, STRIP_IDS, rng, stacked } from './boards.testkit'

// THE FRAME AND THE CANVAS, RENDERED. What is asserted is structure and wiring: which boxes exist,
// whose children they are, what a widget is handed. Geometry (nothing clipped, Stop TX's rectangle)
// is a real browser's to measure and belongs to the desktop probes.

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

const [F1, F2, F3, F4] = FILL_IDS
const [S1] = STRIP_IDS

function board(frame: string, cells: Array<Record<string, unknown>>, cols = 4, over: Record<string, unknown> = {}): Board {
  const res = coerceBoard(stacked({ v: 1, id: 'b', name: 'Test board', frame, layouts: { lg: { cols, cells } }, ...over }), CATALOG)
  if (!res.ok) throw new Error(res.reason)
  return res.board
}

const renderWidget = ({ item }: BoardItemContext) => (
  <BoardPane item={item} title={`pane ${item.key}`}>
    <p>{item.widget}</p>
  </BoardPane>
)

/** The section's own chrome, as its cockpit draws it: the strip carries Stop TX, the dock the keys. */
const radio = <div data-testid="radio">radio</div>
const scope = <div data-testid="scope">scope</div>
const stripEl = (
  <div className="cockpit-txstrip" data-testid="strip">
    <button type="button">TX On</button>
    <button type="button">Stop TX</button>
  </div>
)
const dockEl = (
  <div className="cockpit-txdock" data-testid="dock">
    <button type="button">PTT</button>
  </div>
)

function renderOperating(frame: OperatingFrameId, b: Board) {
  return render(<BoardFrame frame={frame} radio={radio} scope={scope} strip={stripEl} dock={dockEl} board={b} catalog={CATALOG} renderWidget={renderWidget} />)
}

const frameEl = (c: HTMLElement) => c.querySelector('.board-frame') as HTMLElement
const canvasEl = (c: HTMLElement) => c.querySelector('.board-canvas') as HTMLElement

describe('an operating frame: radio, scope, transmit strip, canvas, dock, in that order', () => {
  it('draws its parts as direct children of the frame, in the order the frame table gives', () => {
    const { container } = renderOperating('ft', board('ft', [{ widget: F1, x: 0, y: 0 }]))
    const kids = [...frameEl(container).children].map((el) => el.getAttribute('data-testid') ?? el.className)
    expect(kids).toEqual(['radio', 'scope', 'strip', 'board-canvas', 'dock'])
    expect(FRAMES.ft.parts).toEqual(['radio', 'scope', 'strip', 'canvas', 'dock'])
  })

  it('the strip and the dock are the frame’s own children: no wrapper stands between them and the box they park in', () => {
    const { container } = renderOperating('cw', board('cw', [{ widget: F1, x: 0, y: 0 }]))
    expect(screen.getByTestId('strip').parentElement).toBe(frameEl(container))
    expect(screen.getByTestId('dock').parentElement).toBe(frameEl(container))
  })

  it('a frame with no scope draws none, whatever it is handed', () => {
    const { container } = renderOperating('aprs', board('aprs', [{ widget: F1, x: 0, y: 0 }]))
    expect(screen.queryByTestId('scope')).toBeNull()
    expect([...frameEl(container).children].map((el) => el.getAttribute('data-testid') ?? el.className)).toEqual(['radio', 'strip', 'board-canvas', 'dock'])
  })

  it('there is exactly one canvas, between the strip and the dock', () => {
    for (const frame of OPERATING_FRAME_IDS) {
      const { container, unmount } = renderOperating(frame, board(frame, [{ widget: F1, x: 0, y: 0 }]))
      const kids = [...frameEl(container).children]
      expect(container.querySelectorAll('.board-canvas').length).toBe(1)
      const at = kids.indexOf(canvasEl(container))
      expect(kids[at - 1]).toBe(screen.getByTestId('strip'))
      expect(kids[at + 1]).toBe(screen.getByTestId('dock'))
      unmount()
    }
  })

  it('the frame is the section’s <main>: the element the strips and the panels menu address as the box that scrolls', () => {
    const { container } = renderOperating('rtty', board('rtty', [{ widget: F1, x: 0, y: 0 }]))
    expect(frameEl(container).tagName).toBe('MAIN')
    for (const id of ['strip', 'dock']) expect(screen.getByTestId(id).closest('main')).toBe(frameEl(container))
    expect(canvasEl(container).closest('main')).toBe(frameEl(container))
    expect(container.querySelectorAll('main').length).toBe(1)
  })

  it('the frame names itself and its kind, from the frame table', () => {
    const { container } = renderOperating('phone', board('phone', []))
    expect(frameEl(container).getAttribute('data-frame')).toBe('phone')
    expect(frameEl(container).getAttribute('data-frame-kind')).toBe('operating')
  })
})

describe('THE STOP LINE: whatever the board, Stop TX is outside the canvas and as live as it was', () => {
  /** Stop TX and the dock's key, by accessible name: in the document, enabled, not in the canvas. */
  function expectStopLine(container: HTMLElement) {
    for (const name of ['Stop TX', 'TX On', 'PTT']) {
      const btn = screen.getByRole('button', { name })
      expect(btn.hasAttribute('disabled'), `${name} is enabled`).toBe(false)
      expect(canvasEl(container).contains(btn), `${name} is outside the canvas`).toBe(false)
      expect(btn.closest('.board-cell, .board-widget'), `${name} is in no cell`).toBeNull()
    }
    // …and nothing the canvas holds answers to those names.
    for (const name of ['Stop TX', 'PTT']) expect(within(canvasEl(container)).queryByRole('button', { name })).toBeNull()
  }

  it('the empty board', () => {
    const { container } = renderOperating('ft', board('ft', []))
    expect(canvasEl(container).children.length).toBe(0)
    expectStopLine(container)
  })

  it('the fullest board: every widget the frame may host', () => {
    const cells = CATALOG.ids.map((widget, i) => ({ widget, x: i % 6, y: Math.floor(i / 6), w: 1, h: 3 }))
    const { container } = renderOperating('ft', board('ft', cells, 6))
    expect(canvasEl(container).children.length).toBeGreaterThan(30)
    expect(canvasEl(container).querySelectorAll('.board-widget').length).toBeLessThanOrEqual(MAX_ITEMS)
    expectStopLine(container)
  })

  it('60 generated boards across every operating frame', () => {
    for (let seed = 1; seed <= 60; seed++) {
      const next = rng(seed)
      const frame = OPERATING_FRAME_IDS[seed % OPERATING_FRAME_IDS.length]
      const ids = [...CATALOG.ids].sort(() => next() - 0.5).slice(0, Math.floor(next() * 16))
      const cells = ids.map((widget) => ({ widget, x: Math.floor(next() * 8), y: Math.floor(next() * 8), w: 1 + Math.floor(next() * 3), h: 1 + Math.floor(next() * 4) }))
      const { container, unmount } = renderOperating(frame, board(frame, cells, 1 + Math.floor(next() * 8)))
      expectStopLine(container)
      // The canvas holds cells and nothing else, and each cell exactly one widget frame.
      for (const child of [...canvasEl(container).children]) {
        expect(child.className).toBe('board-cell')
        expect(child.children.length).toBeGreaterThan(0)
        for (const w of [...child.children]) expect(w.className).toBe('board-widget')
      }
      unmount()
    }
  })

  it('a board handed in raw that names a transmit control draws nothing: the canvas runs the gate itself', () => {
    const forged = { v: 1, id: 'b', name: 'forged', frame: 'ft', layouts: { lg: { cols: 2, cells: [{ x: 0, y: 0, w: 1, h: 1, items: [{ key: 'a', widget: F1 }, { key: 'x', widget: 'stopTx' }] }] } } } as unknown as Board
    const { container } = renderOperating('ft', forged)
    expect(canvasEl(container).children.length).toBe(0)
    expectStopLine(container)
  })

  it('the frame takes no id for the strip or the dock, and hands the board neither (the types say so)', () => {
    const b = board('ft', [])
    // @ts-expect-error an operating frame cannot be drawn without its dock
    const noDock = <BoardFrame frame="ft" radio={radio} strip={stripEl} board={b} catalog={CATALOG} renderWidget={renderWidget} />
    // @ts-expect-error …or without its transmit strip
    const noStrip = <BoardFrame frame="ft" radio={radio} dock={dockEl} board={b} catalog={CATALOG} renderWidget={renderWidget} />
    // @ts-expect-error a free frame cannot be given a dock
    const freeDock = <BoardFrame frame="free" dock={dockEl} board={b} catalog={CATALOG} renderWidget={renderWidget} />
    // @ts-expect-error …or a transmit strip
    const freeStrip = <BoardFrame frame="free" strip={stripEl} board={b} catalog={CATALOG} renderWidget={renderWidget} />
    expect([noDock, noStrip, freeDock, freeStrip].length).toBe(4)
  })
})

describe('a free frame is a canvas and nothing else', () => {
  it('draws the canvas alone', () => {
    const { container } = render(<BoardFrame frame="free" board={board('free', [{ widget: F1, x: 0, y: 0 }])} catalog={CATALOG} renderWidget={renderWidget} />)
    expect([...frameEl(container).children].map((el) => el.className)).toEqual(['board-canvas'])
    expect(frameEl(container).getAttribute('data-frame-kind')).toBe('free')
  })

  it('a board made for another frame is not drawn in it: a sender’s board shows nothing on a free frame', () => {
    const ft = board('ft', [{ widget: 'txmsgs', x: 0, y: 0 }, { widget: F1, x: 1, y: 0 }])
    const { container } = render(<BoardFrame frame="free" board={ft} catalog={CATALOG} renderWidget={renderWidget} />)
    expect(canvasEl(container).children.length).toBe(0)
  })

  it('…and neither is one operating section’s board in another’s frame', () => {
    const { container } = renderOperating('phone', board('ft', [{ widget: 'txmsgs', x: 0, y: 0 }]))
    expect(canvasEl(container).children.length).toBe(0)
  })
})

describe('the canvas: cells, widget frames and the two roles', () => {
  const two = () => board('free', [{ widget: S1, x: 0, y: 0 }, { widget: F1, x: 0, y: 1 }, { widget: F2, x: 1, y: 0, h: 2 }], 2, { settings: { [F1]: { filter: 'needed' } } })

  it('carries the engine’s two track templates and each cell its placement, as custom properties', () => {
    const { container } = render(<BoardCanvas frame="free" board={two()} catalog={CATALOG} renderWidget={renderWidget} />)
    const canvas = canvasEl(container)
    expect(canvas.style.getPropertyValue('--board-cols')).toContain('minmax(')
    expect(canvas.style.getPropertyValue('--board-rows')).toBe('max-content minmax(var(--board-row-min, 0px), 1fr)')
    const feed = canvas.querySelector(`[data-cell="${F2}"]`) as HTMLElement
    expect(feed.style.getPropertyValue('--board-cell-col')).toBe('2 / span 1')
    expect(feed.style.getPropertyValue('--board-cell-row')).toBe('1 / span 2')
  })

  it('a widget frame’s role is the pane frame’s inline placement: a strip is 0 0 auto, a feed grows', () => {
    const { container } = render(<BoardCanvas frame="free" board={two()} catalog={CATALOG} renderWidget={renderWidget} />)
    const strip = container.querySelector(`[data-widget="${S1}"]`) as HTMLElement
    const feed = container.querySelector(`[data-widget="${F1}"]`) as HTMLElement
    // The one strip of a cell of strips: its own height and its cell's spare, never under its content.
    expect(strip.style.flex).toBe('1 0 auto')
    expect(strip.getAttribute('data-fit')).toBe('content')
    expect(feed.style.flex).toContain('1 1 0')
    expect(feed.getAttribute('data-fit')).toBe('fill')
  })

  it('a cell carries its two placements and no size at all; a rigid strip’s cell is marked for the probes', () => {
    const { container } = render(<BoardCanvas frame="free" board={two()} catalog={CATALOG} renderWidget={renderWidget} />)
    const cells = [...container.querySelectorAll<HTMLElement>('.board-cell')]
    for (const c of cells) {
      expect([...c.style].sort()).toEqual(['--board-cell-col', '--board-cell-row'])
      expect(c.className).toBe('board-cell')
    }
    expect(cells.filter((c) => c.dataset.rigid === 'true').map((c) => c.dataset.cell)).toEqual([S1])
  })

  it('a widget drawn in the shared pane frame has that frame’s role too, and no class of its own on it', () => {
    const { container } = render(<BoardCanvas frame="free" board={two()} catalog={CATALOG} renderWidget={renderWidget} />)
    const strip = screen.getByLabelText(`pane ${S1}`)
    const feed = screen.getByLabelText(`pane ${F1}`)
    expect(strip.className).toBe('pane-frame')
    expect(strip.getAttribute('data-fit')).toBe('content')
    expect(feed.getAttribute('data-fit')).toBe('fill')
    expect(strip.parentElement!.className).toBe('board-widget')
    expect(container.querySelectorAll('.pane-frame').length).toBe(3)
  })

  it('a widget is handed its cell and its own settings, never a size', () => {
    const seen: BoardItemContext[] = []
    render(<BoardCanvas frame="free" board={two()} catalog={CATALOG} renderWidget={(ctx) => (seen.push(ctx), null)} />)
    const feed = seen.find((c) => c.item.key === F1)!
    expect(feed.settings).toEqual({ filter: 'needed' })
    expect(Object.keys(feed).sort()).toEqual(['cell', 'item', 'settings'])
    expect(Object.keys(feed.item).sort()).toEqual(['floor', 'key', 'role', 'stretch', 'weight', 'widget'])
    expect(Object.keys(feed.cell).sort()).toEqual(['h', 'items', 'key', 'rigid', 'role', 'w', 'x', 'y'])
  })

  it('a widget the catalogue lacks is never rendered, even from a board handed in raw', () => {
    const raw = { v: 1, id: 'b', name: '', frame: 'free', layouts: { lg: { cols: 2, cells: [{ x: 0, y: 0, w: 1, h: 1, items: [{ key: 'ghost', widget: 'noSuchWidget' }] }, { x: 1, y: 0, w: 1, h: 1, items: [{ key: F1, widget: F1 }] }] } } } as unknown as Board
    const { container } = render(<BoardCanvas frame="free" board={raw} catalog={CATALOG} renderWidget={renderWidget} />)
    expect([...container.querySelectorAll<HTMLElement>('.board-cell')].map((c) => c.dataset.cell)).toEqual([F1])
  })
})

describe('a cell is a stack: one widget frame per widget, each in its own role', () => {
  const stack = () => {
    const res = coerceBoard({ v: 1, id: 'b', name: 'Stacks', frame: 'ft', layouts: { lg: { cols: 2, cells: [
      { x: 0, y: 0, w: 1, h: 1, items: [{ widget: S1 }, { widget: F1, weight: 3 }, { widget: 'rxfreq' }] },
      { x: 1, y: 0, w: 1, h: 1, items: [{ widget: F2 }] },
    ] } } }, CATALOG)
    if (!res.ok) throw new Error(res.reason)
    return res.board
  }

  it('the widgets of a stack are the cell’s children, in order, and the canvas is still cells only', () => {
    const { container } = render(<BoardCanvas frame="ft" board={stack()} catalog={CATALOG} renderWidget={renderWidget} />)
    const cells = [...canvasEl(container).children] as HTMLElement[]
    expect(cells.map((c) => c.className)).toEqual(['board-cell', 'board-cell'])
    expect([...cells[0].children].map((w) => [w.className, (w as HTMLElement).dataset.item])).toEqual([['board-widget', S1], ['board-widget', F1], ['board-widget', 'rxfreq']])
    expect(canvasEl(container).style.getPropertyValue('--board-rows'), 'one sharing row: the strip is the stack’s business').toBe('minmax(max(calc(var(--board-row-min, 0px) + 8em), var(--board-row-min, 0px)), 1fr)')
  })

  it('in a stack with feeds a strip is its own height, and each feed grows by its weight over its own floor', () => {
    const { container } = render(<BoardCanvas frame="ft" board={stack()} catalog={CATALOG} renderWidget={renderWidget} />)
    const w = (id: string) => container.querySelector(`[data-item="${id}"]`) as HTMLElement
    expect(w(S1).style.flex).toBe('0 0 auto')
    expect(w(F1).style.flex).toContain('3 1 0')
    expect(w(F1).style.getPropertyValue('--board-item-min')).toBe('var(--board-row-min, 0px)')
    expect(w('rxfreq').style.flex).toContain('1 1 0')
    expect(w('rxfreq').style.getPropertyValue('--board-item-min')).toBe('8em')
    // The floor is read through the pane frame's own named-knob spelling, over the canvas's reset stock floor.
    expect(w('rxfreq').style.minHeight).toBe('max(var(--cockpit-fill-min, 0px), var(--board-item-min, 0px))')
    expect(w(S1).style.minHeight).toBe('')
  })

  it('the pane inside fills its widget frame: a feed grows into it, a strip stretches to it and never under its content', () => {
    render(<BoardCanvas frame="ft" board={stack()} catalog={CATALOG} renderWidget={renderWidget} />)
    expect(screen.getByLabelText(`pane ${S1}`).style.flex).toBe('1 0 auto')
    expect(screen.getByLabelText(`pane ${F1}`).style.flex).toContain('1 1 0')
  })
})

describe('whether a board ships in code is said by its host, never read off its id', () => {
  const named = (id: string) => ({ ...board('free', [{ widget: F1, x: 0, y: 0 }]), id }) as Board

  it('a board whose id merely looks like a factory one is held to a stored id', () => {
    const { container } = render(<BoardCanvas frame="free" board={named('factory:ft-roster')} catalog={CATALOG} renderWidget={renderWidget} />)
    expect(canvasEl(container).getAttribute('data-board')).toBe('board')
  })

  it('a board its host says is a factory board keeps its factory id', () => {
    const { container } = render(<BoardFrame frame="free" factory board={named('factory:ft-roster')} catalog={CATALOG} renderWidget={renderWidget} />)
    expect(canvasEl(container).getAttribute('data-board')).toBe('factory:ft-roster')
  })
})

describe('reflow: the window narrows, the boxes move, and nothing is remounted', () => {
  it('four columns become one when the canvas measures narrow, with every widget mounted once', async () => {
    const mounts: Record<string, number> = {}
    function Probe({ id }: { id: string }) {
      useEffect(() => {
        mounts[id] = (mounts[id] ?? 0) + 1
      }, [id])
      return <p>{id}</p>
    }
    let width = 3000
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockImplementation(() => width)
    let notify: () => void = () => {}
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(cb: () => void) {
          notify = cb
        }
        observe() {}
        disconnect() {}
      },
    )
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => (cb(0), 0))
    vi.stubGlobal('cancelAnimationFrame', () => {})
    const b = board('free', [{ widget: F1, x: 0, y: 0 }, { widget: F2, x: 1, y: 0 }, { widget: F3, x: 2, y: 0 }, { widget: F4, x: 3, y: 0 }])
    const { container } = render(<BoardCanvas frame="free" board={b} catalog={CATALOG} renderWidget={({ item }) => <Probe id={item.key} />} />)
    const canvas = canvasEl(container)
    expect(canvas.getAttribute('data-board-cols')).toBe('4')
    const boxes = [...canvas.querySelectorAll('.board-cell')]

    width = 300
    await act(async () => notify())
    expect(canvas.getAttribute('data-board-cols')).toBe('1')
    expect([...canvas.querySelectorAll<HTMLElement>('.board-cell')].map((c) => c.style.getPropertyValue('--board-cell-row'))).toEqual(['1 / span 1', '2 / span 1', '3 / span 1', '4 / span 1'])
    // The same four DOM nodes, and each widget's effect ran once.
    expect([...canvas.querySelectorAll('.board-cell')]).toEqual(boxes)
    expect(mounts).toEqual({ [F1]: 1, [F2]: 1, [F3]: 1, [F4]: 1 })

    // A hidden canvas (0×0) keeps the layout it had; a wide one gets the four columns back.
    width = 0
    await act(async () => notify())
    expect(canvas.getAttribute('data-board-cols')).toBe('1')
    width = 3000
    await act(async () => notify())
    expect(canvas.getAttribute('data-board-cols')).toBe('4')
    expect(mounts).toEqual({ [F1]: 1, [F2]: 1, [F3]: 1, [F4]: 1 })
  })
})
