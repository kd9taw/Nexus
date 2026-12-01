// @vitest-environment jsdom
//
// MOVING A PANEL WITH THE POINTER (features/boards/BoardDrag): the zones of a panel, the canvas's edges, and a drag from
// press to release. jsdom lays nothing out, so the boxes and what is under the pointer are given here; that the ghost
// is inside its region and never over the strip in a real window is Chrome's to hold (the boardedit probe).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DRAG_START_PX, edgeOf, placeAt, targetOf, watchBoardDrag, zoneOf } from './BoardDrag'
import { setBoardEditApi, type BoardEditApi } from './boardEditMode'

const R = { left: 100, top: 200, width: 400, height: 200 }

describe('the zones of a panel', () => {
  it('its left and right quarters split its column, its top and bottom are places in its stack, its middle swaps the two, its title bar makes a tab pair', () => {
    expect(zoneOf(R, 110, 300).zone).toBe('left')
    expect(zoneOf(R, 490, 300).zone).toBe('right')
    expect(zoneOf(R, 300, 210).zone).toBe('top')
    expect(zoneOf(R, 300, 390).zone).toBe('bottom')
    expect(zoneOf(R, 300, 300).zone).toBe('centre')
    // The ghost shows the half the panel would take, or the whole panel for a swap.
    expect(zoneOf(R, 110, 300).box).toEqual({ left: 100, top: 200, width: 200, height: 200 })
    expect(zoneOf(R, 490, 300).box).toEqual({ left: 300, top: 200, width: 200, height: 200 })
    expect(zoneOf(R, 300, 390).box).toEqual({ left: 100, top: 300, width: 400, height: 100 })
    expect(zoneOf(R, 300, 300).box).toEqual(R)
    expect(targetOf('left', 'k')).toEqual({ to: 'split', anchor: 'k', side: 'left' })
    expect(targetOf('right', 'k')).toEqual({ to: 'split', anchor: 'k', side: 'right' })
    expect(targetOf('top', 'k')).toEqual({ to: 'stack', anchor: 'k', where: 'before' })
    expect(targetOf('bottom', 'k')).toEqual({ to: 'stack', anchor: 'k', where: 'after' })
    expect(targetOf('centre', 'k')).toEqual({ to: 'swap', anchor: 'k' })
    expect(targetOf('title', 'k')).toEqual({ to: 'tab', anchor: 'k' })
  })

  it('the canvas’s own edge is a few pixels wide, and nothing outside the canvas is an edge', () => {
    expect(edgeOf(R, 105, 300)?.side).toBe('left')
    expect(edgeOf(R, 495, 300)?.side).toBe('right')
    expect(edgeOf(R, 300, 205)?.side).toBe('top')
    expect(edgeOf(R, 300, 395)?.side).toBe('bottom')
    expect(edgeOf(R, 300, 300)).toBeNull()
    expect(edgeOf(R, 90, 300)).toBeNull()
    expect(edgeOf(R, 300, 410)).toBeNull()
  })
})

/** A frame as the board draws one in edit mode: a head and a canvas with a cap each, a strip and a dock between and after. */
function frame(parked = false) {
  document.body.innerHTML = `
    <main class="board-frame">
      <div class="board-head" data-edit-tier="lg"><div class="board-widget" data-item="headItem" data-widget="headItem"><div class="board-edit-cap" data-edit-item="headItem"></div></div></div>
      <div class="cockpit-txstrip"><button>Stop TX</button></div>
      <div class="board-canvas" data-edit-tier="lg">
        <div class="board-widget" data-item="a" data-widget="a"><div class="board-edit-cap" data-edit-item="a"><div class="board-edit-tag"></div></div></div>
        <div class="board-widget" data-item="b" data-widget="b"><div class="board-edit-cap" data-edit-item="b"><div class="board-edit-tag"></div></div></div>
        <aside class="board-palette"></aside>
      </div>
      <div class="cockpit-txdock"><button>Tx1</button></div>
    </main>`
  const main = document.querySelector<HTMLElement>('.board-frame')!
  const q = (sel: string) => main.querySelector<HTMLElement>(sel)!
  const rect = (el: HTMLElement, left: number, top: number, width: number, height: number) => {
    el.getBoundingClientRect = () => ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top, toJSON: () => ({}) })
    // A cap covers its widget frame: the frame is the same box.
    if (el.classList.contains('board-edit-cap') && el.parentElement) el.parentElement.getBoundingClientRect = el.getBoundingClientRect
  }
  rect(q('.board-head'), 0, 0, 1000, 100)
  rect(q('[data-edit-item="headItem"]'), 0, 0, 1000, 100)
  rect(q('.cockpit-txstrip'), 0, 100, 1000, 60)
  // `parked`: a short frame that scrolls, its dock parked at the foot OVER the canvas (the canvas and its panels run
  // on under it), and its strip parked over the canvas's top.
  rect(q('.board-canvas'), 0, parked ? 110 : 160, 1000, parked ? 530 : 400)
  rect(q('[data-edit-item="a"]'), 20, parked ? 120 : 180, 460, parked ? 500 : 360)
  rect(q('[data-edit-item="b"]'), 520, parked ? 120 : 180, 460, parked ? 500 : 360)
  rect(q('.cockpit-txdock'), 0, 560, 1000, 80)
  // What is under a point: innermost first, as the browser answers.
  const inside = (el: HTMLElement, x: number, y: number) => {
    const r = el.getBoundingClientRect()
    return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom
  }
  // The strip and the dock are above the canvas in the frame's stacking: where they park over it, they are on top.
  document.elementsFromPoint = (x: number, y: number) => ['.cockpit-txstrip', '.cockpit-txdock', '[data-edit-item="headItem"]', '.board-head', '[data-edit-item="a"]', '[data-edit-item="b"]', '.board-canvas'].map(q).filter((el) => inside(el, x, y))
  document.elementFromPoint = (x: number, y: number) => document.elementsFromPoint(x, y)[0] ?? null
  return { main, q }
}

describe('the place under the pointer', () => {
  it('a zone of a panel in the canvas or the head, an edge of the canvas; nothing over the strip, the dock or the panel carried', () => {
    const { main } = frame()
    expect(placeAt(main, 250, 360, null)).toMatchObject({ target: { to: 'swap', anchor: 'a' }, at: { region: 'canvas', tier: 'lg' } })
    expect(placeAt(main, 960, 360, null)?.target).toEqual({ to: 'split', anchor: 'b', side: 'right' })
    expect(placeAt(main, 5, 360, null)?.target).toEqual({ to: 'edge', side: 'left' })
    expect(placeAt(main, 500, 50, null)).toMatchObject({ target: { to: 'swap', anchor: 'headItem' }, at: { region: 'head', tier: 'lg' } })
    expect(placeAt(main, 500, 130, null), 'the transmit strip is a place').toBeNull()
    expect(placeAt(main, 500, 600, null), 'the dock is a place').toBeNull()
    expect(placeAt(main, 250, 360, 'a'), 'a panel is a place for itself').toBeNull()
    expect(placeAt(main, 2000, 2000, null)).toBeNull()
  })
})

describe('a panel’s title bar, and a board outside edit mode', () => {
  it('a drop on a panel’s title bar is a tab with it, wherever on the bar; the rest of the panel keeps its zones', () => {
    const { main, q } = frame()
    const tag = q('[data-edit-item="a"] .board-edit-tag')
    const under = document.elementFromPoint
    // The pointer on the title bar of `a`, near its left end (which would be the left quarter of the panel).
    document.elementFromPoint = (x: number, y: number) => (y < 200 && x < 480 && x > 20 ? tag : under.call(document, x, y))
    expect(placeAt(main, 30, 190, null)).toMatchObject({ target: { to: 'tab', anchor: 'a' }, box: { left: 20, top: 180, width: 460, height: 360 } })
    expect(placeAt(main, 250, 190, null)?.target).toEqual({ to: 'tab', anchor: 'a' })
    expect(placeAt(main, 250, 360, null)?.target).toEqual({ to: 'swap', anchor: 'a' })
  })

  it('outside edit mode a panel is a place by its own frame (it has no cap), and ONLY in the canvas: the head says nothing of where it is, so it is no place', () => {
    const { main, q } = frame()
    for (const cap of main.querySelectorAll('.board-edit-cap')) {
      const frameEl = cap.parentElement!
      const r = cap.getBoundingClientRect()
      frameEl.getBoundingClientRect = () => r
      cap.remove()
    }
    document.elementsFromPoint = (x: number, y: number) =>
      ['.cockpit-txstrip', '.cockpit-txdock', '[data-item="headItem"]', '.board-head', '[data-item="a"]', '[data-item="b"]', '.board-canvas'].map(q).filter((el) => {
        const r = el.getBoundingClientRect()
        return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom
      })
    document.elementFromPoint = (x: number, y: number) => document.elementsFromPoint(x, y)[0] ?? null
    // With no cap and no word that the board takes gestures, nothing is a place (a stock board outside edit mode).
    expect(placeAt(main, 250, 360, null)).toBeNull()
    // The canvas of a board of the operator's own says so; its head does not say where it is at all.
    q('.board-canvas').setAttribute('data-board-live', '')
    q('.board-head').removeAttribute('data-edit-tier')
    expect(placeAt(main, 250, 360, null)?.target).toEqual({ to: 'swap', anchor: 'a' })
    expect(placeAt(main, 960, 360, null)?.target).toEqual({ to: 'split', anchor: 'b', side: 'right' })
    expect(placeAt(main, 500, 50, null), 'the head is a place outside edit mode').toBeNull()
    expect(placeAt(main, 500, 130, null), 'the transmit strip is a place').toBeNull()
    expect(placeAt(main, 500, 600, null), 'the dock is a place').toBeNull()
  })
})

describe('a strip or a dock parked over the canvas', () => {
  it('is no place, though the canvas and a panel lie under it: only what is TOPMOST at the point counts', () => {
    const { main } = frame(true)
    // On the dock, with panel "a" and the canvas beneath it.
    expect(document.elementsFromPoint(250, 600).length, 'the case is vacuous: nothing lies under the dock here').toBeGreaterThan(1)
    expect(placeAt(main, 250, 600, null), 'a point on the parked dock is a place').toBeNull()
    // On the strip, parked over the canvas's top edge and the panel under it.
    expect(placeAt(main, 250, 130, null), 'a point on the parked strip is a place').toBeNull()
    // The canvas's own edge under the dock is no edge either.
    expect(placeAt(main, 5, 600, null)).toBeNull()
    // Clear of both, the same panel is a place.
    expect(placeAt(main, 250, 360, null)?.target).toEqual({ to: 'swap', anchor: 'a' })
  })

  it('a panel carried onto the parked dock and let go there drops nothing and draws no ghost', () => {
    const move = vi.fn(() => true)
    setBoardEditApi({ frame: 'ft', place: 'ft', paused: false, nameOf: (w: string) => w, move } as unknown as BoardEditApi)
    const { main } = frame(true)
    const pointer = (type: string, x: number, y: number) => window.dispatchEvent(Object.assign(new Event(type), { clientX: x, clientY: y, pointerId: 1 }))
    watchBoardDrag({ button: 0, clientX: 750, clientY: 130 + 60, currentTarget: null }, { kind: 'panel', key: 'b' }, main)
    pointer('pointermove', 250, 360)
    expect(main.querySelector('.board-edit-ghost'), 'the case is vacuous: no ghost over a panel clear of the dock').not.toBeNull()
    pointer('pointermove', 250, 600)
    expect(main.querySelector('.board-edit-ghost')).toBeNull()
    pointer('pointerup', 250, 600)
    expect(move.mock.calls.filter((c: unknown[]) => c[3] !== true)).toEqual([])
    setBoardEditApi(null)
  })
})

describe('a drag, from press to release', () => {
  const move = vi.fn((_source: unknown, _target: unknown, _at: unknown, _dry?: boolean) => true)
  const api = (over: Partial<BoardEditApi> = {}) => ({ frame: 'ft', place: 'ft', paused: false, nameOf: (w: string) => `<${w}>`, move, ...over }) as unknown as BoardEditApi
  const pointer = (type: string, x: number, y: number) => window.dispatchEvent(Object.assign(new Event(type), { clientX: x, clientY: y, pointerId: 1 }))
  const applied = () => move.mock.calls.filter((c) => c[3] !== true)
  beforeEach(() => {
    move.mockClear()
    move.mockImplementation(() => true)
    setBoardEditApi(api())
  })
  afterEach(() => {
    pointer('pointerup', 0, 0)
    setBoardEditApi(null)
    document.body.innerHTML = ''
    document.body.className = ''
  })
  const press = (main: HTMLElement, x = 250, y = 190) => watchBoardDrag({ button: 0, clientX: x, clientY: y, currentTarget: null }, { kind: 'panel', key: 'a' }, main)

  it('a press that does not move is no drag: no ghost, nothing asked', () => {
    const { main } = frame()
    const wasDrag = press(main)
    pointer('pointermove', 250 + DRAG_START_PX - 2, 190)
    pointer('pointerup', 252, 190)
    expect([wasDrag(), main.querySelector('.board-edit-ghost'), move.mock.calls.length]).toEqual([false, null, 0])
  })

  it('carried over another panel, the ghost stands in that panel’s region over the place; the release asks the board to change once', () => {
    const { main, q } = frame()
    const wasDrag = press(main)
    pointer('pointermove', 750, 360)
    expect(wasDrag()).toBe(true)
    const ghost = main.querySelector<HTMLElement>('.board-edit-ghost')!
    expect(ghost.parentElement).toBe(q('.board-canvas'))
    expect([ghost.style.left, ghost.style.top, ghost.style.width, ghost.style.height]).toEqual(['520px', '20px', '460px', '360px'])
    expect(ghost.hasAttribute('data-refused')).toBe(false)
    expect(applied(), 'the board was asked to change during the drag').toEqual([])
    // The drawer is tucked away for the drag.
    expect(q('.board-palette').style.visibility).toBe('hidden')
    pointer('pointerup', 750, 360)
    expect(applied().map((c) => [c[0], c[1]])).toEqual([[{ kind: 'panel', key: 'a' }, { to: 'swap', anchor: 'b' }]])
    expect(main.querySelector('.board-edit-ghost')).toBeNull()
    expect([q('.board-palette').style.visibility, main.hasAttribute('data-board-dragging'), document.body.classList.contains('resizing')]).toEqual(['', false, false])
  })

  it('carried across the transmit strip and the dock there is no ghost and no place: a release there drops nothing, and nothing was ever drawn in either', () => {
    const { main, q } = frame()
    press(main)
    for (const [x, y] of [[750, 360], [500, 130], [500, 600]] as const) {
      pointer('pointermove', x, y)
      expect(q('.cockpit-txstrip').children.length + q('.cockpit-txdock').children.length, 'something was drawn in the strip or the dock').toBe(2)
      expect(main.querySelector('.cockpit-txstrip .board-edit-ghost, .cockpit-txdock .board-edit-ghost')).toBeNull()
    }
    expect(main.querySelector('.board-edit-ghost')).toBeNull()
    pointer('pointerup', 500, 600)
    expect(applied()).toEqual([])
  })

  it('a place the engine refuses is shown as refused, in words, and drops nothing', () => {
    move.mockImplementation(() => false)
    const { main } = frame()
    press(main)
    pointer('pointermove', 500, 50)
    const ghost = main.querySelector<HTMLElement>('.board-edit-ghost')!
    expect(ghost.parentElement!.classList.contains('board-head')).toBe(true)
    expect(ghost.hasAttribute('data-refused')).toBe(true)
    expect(ghost.textContent!.length).toBeGreaterThan(10)
    pointer('pointerup', 500, 50)
    expect(applied()).toEqual([])
  })

  it('Esc cancels the drag and is not swallowed; a transmission that begins under it ends it too', () => {
    const { main } = frame()
    press(main)
    pointer('pointermove', 750, 360)
    const seen: boolean[] = []
    const onKey = (e: KeyboardEvent) => seen.push(e.defaultPrevented)
    window.addEventListener('keydown', onKey)
    const esc = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    document.body.dispatchEvent(esc)
    window.removeEventListener('keydown', onKey)
    expect([esc.defaultPrevented, seen]).toEqual([false, [false]])
    expect(main.querySelector('.board-edit-ghost')).toBeNull()
    pointer('pointerup', 750, 360)
    expect(applied()).toEqual([])
  })

  it('edit mode pausing (a transmission began) ends the drag AT ONCE, with no move: the ghost, the frame’s mark and the tucked-away drawer are gone, and the release asks for nothing', () => {
    const { main, q } = frame()
    press(main)
    pointer('pointermove', 750, 360)
    expect([main.querySelector('.board-edit-ghost') != null, main.hasAttribute('data-board-dragging'), q('.board-palette').style.visibility]).toEqual([true, true, 'hidden'])
    setBoardEditApi(api({ paused: true }))
    expect([main.querySelector('.board-edit-ghost'), main.hasAttribute('data-board-dragging'), q('.board-palette').style.visibility]).toEqual([null, false, ''])
    pointer('pointerup', 750, 360)
    expect(applied()).toEqual([])
    // …and so does edit mode ending under it.
    setBoardEditApi(api())
    press(main)
    pointer('pointermove', 750, 360)
    setBoardEditApi(null)
    expect(main.querySelector('.board-edit-ghost')).toBeNull()
    pointer('pointerup', 750, 360)
    expect(applied()).toEqual([])
  })

  it('a drag does not stay armed: the window losing the keyboard, and a move with no button held, end it and drop nothing', () => {
    const { main } = frame()
    press(main)
    pointer('pointermove', 750, 360)
    window.dispatchEvent(new Event('blur'))
    expect([main.querySelector('.board-edit-ghost'), main.hasAttribute('data-board-dragging')]).toEqual([null, false])
    pointer('pointermove', 760, 360)
    pointer('pointerup', 760, 360)
    expect(applied()).toEqual([])
    press(main)
    pointer('pointermove', 750, 360)
    expect(main.querySelector('.board-edit-ghost')).not.toBeNull()
    window.dispatchEvent(Object.assign(new Event('pointermove'), { clientX: 760, clientY: 360, pointerId: 1, buttons: 0 }))
    expect(main.querySelector('.board-edit-ghost')).toBeNull()
    pointer('pointerup', 760, 360)
    expect(applied()).toEqual([])
  })

  it('not the left button, and no frame: no drag', () => {
    const { main } = frame()
    const a = watchBoardDrag({ button: 2, clientX: 250, clientY: 190, currentTarget: null }, { kind: 'panel', key: 'a' }, main)
    pointer('pointermove', 750, 360)
    expect([a(), main.querySelector('.board-edit-ghost')]).toEqual([false, null])
    expect(watchBoardDrag({ button: 0, clientX: 0, clientY: 0, currentTarget: null }, { kind: 'panel', key: 'a' }, null)()).toBe(false)
  })
})
